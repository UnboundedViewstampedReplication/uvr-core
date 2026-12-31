//! The tape-to-timeline transformer (design v2, slices 1–2): a block of
//! tape bytes in, the generated Rust barrel validates it (contract IN),
//! the twelve fold transitions and the schedule translate it into the
//! renderer's vocabulary, the timeline block is serialised in canonical
//! field order (the B0 literal-key law, made mechanical by serde_json's
//! `preserve_order`) and self-checked against its own generated barrel in
//! tests and debug builds (contract OUT). One stateless, pure, idempotent
//! call (invariants I1/I2), one version word (I11), named refusals (I12).
//!
//! The division of labour (design section 4): this crate owns the frame
//! schedule and the semantics — validation, the twelve transitions,
//! coalesce/quantise/keys/words, the drop hold, serialisation. Geometry,
//! DOM, the per-frame lerp and the player stay in JS.

#![deny(missing_docs)]
#![deny(unsafe_code)]

use std::collections::{BTreeMap, BTreeSet, HashMap};

use serde_json::{Value, json};

pub mod generated;

/// The version word crossing the WASM seam (invariant I11): the JS side
/// checks it at load, before the first transform.
pub const UVR_TIMELINE_ABI_VERSION: u32 = 1;

/// The timeline contract word every block carries (the human-readable
/// twin of the version word).
pub const CONTRACT: &str = "timeline/1";

/// The display-moment grid: UI `tick` rows land on this logical-ms round
/// grid (`PACING.tickSpaceLogicalMs`, design section 3.3 QUANTISE).
pub const TICK_SPACE_LOGICAL_MS: u32 = 50;

/// How long a dropped send stays in view: the `take` for a `drop`
/// subject lands this many logical ms after the cut, bounded by the
/// timeout window (the fold's `DROP_GLYPH_HOLD_MS`, now a tested Rust
/// constant).
pub const DROP_GLYPH_HOLD_MS: u32 = 2500;

/// One tape block (a `tape-slab` envelope, JSON) in; one timeline block
/// (a `timeline-block` envelope, JSON) out. Pure and idempotent: the same
/// input bytes give byte-identical output bytes (I1/I2), and every
/// refusal names the offending input record with its error pairs
/// (I10/I12).
///
/// # Errors
///
/// A named refusal: the parse failure ("tape block parse: …"), an
/// envelope or event the generated barrel rejects ("tape slab 3,
/// event 41: <instance-path / schema-path pairs>"), a roster or extent
/// the tape breaks, or an internal self-check miss.
pub fn transform(input: &str) -> Result<String, String> {
    let envelope: Value =
        serde_json::from_str(input).map_err(|e| format!("tape block parse: {e}"))?;
    let envelope_errors = generated::tape_slab::validate(&envelope);
    if !envelope_errors.is_empty() {
        return Err(format!("tape slab: {}", name_pairs(&envelope_errors)));
    }
    if envelope["_type"].as_str() != Some("slab") {
        return Err("tape slab: expected the slab variant of the tape-slab union".to_string());
    }
    let slab_index = envelope["index"].as_u64().unwrap_or(0);
    let ctx = Ctx { slab: slab_index };
    let from = envelope["from"].as_u64().unwrap_or(0) as u32;
    let to = envelope["to"].as_u64().unwrap_or(0) as u32;
    let config = &envelope["config"];
    let tick_window = config["primary_timeout_ticks"].as_f64().unwrap_or(0.0)
        * config["tick_mean_ms"].as_f64().unwrap_or(0.0);
    let tick_window = tick_window as u32;
    let events = envelope["events"]
        .as_array()
        .ok_or_else(|| ctx.err("the envelope carries no events array"))?;

    // Contract IN: every event through the generated barrel, named by
    // slab and event index with its error pairs (I10).
    for (position, event) in events.iter().enumerate() {
        let errors = generated::tape_event::validate(event);
        if !errors.is_empty() {
            return Err(format!(
                "tape slab {slab_index}, event {position}: {}",
                name_pairs(&errors)
            ));
        }
    }

    // The roster: the envelope's topology is the genesis law; a
    // membership event re-points it (future reconfigurations).
    let mut roster: Vec<String> = Vec::new();
    if let Some(members) = envelope["topology"]["members"].as_array() {
        for member in members {
            let node = member["node"].as_str().unwrap_or_default().to_string();
            roster.push(node);
        }
    }
    if roster.is_empty() {
        return Err(ctx.err("the envelope carries no roster"));
    }

    let mut world = World {
        slab: slab_index,
        from,
        to,
        tick_window,
        roster,
        positions: HashMap::new(),
        servers: HashMap::new(),
        last_client: None,
        last_words: None,
        lead_puts: BTreeSet::new(),
        fact_rows: Vec::new(),
        grid_ticks: BTreeSet::new(),
        mid_ticks: BTreeSet::new(),
    };
    world.reindex();

    // The schedule's grid: display moments on the round grid (QUANTISE).
    let mut grid = from.div_ceil(TICK_SPACE_LOGICAL_MS) * TICK_SPACE_LOGICAL_MS;
    if from == 0 {
        grid = 0;
    }
    while grid < to {
        world.grid_ticks.insert(grid);
        grid += TICK_SPACE_LOGICAL_MS;
    }

    // The fold: twelve transitions in (at, seq) order, grouped by
    // instant, with the words caption composed after each group (I3).
    let mut previous_at: Option<u64> = None;
    let mut peak_at: u64 = 0;
    let mut position = 0usize;
    while position < events.len() {
        let event = &events[position];
        let at = event["at"].as_u64().unwrap_or(0);
        if let Some(previous) = previous_at {
            if at != previous {
                // A dip group's caption is folded forward: emitting it
                // would put an earlier state AFTER a later one once the
                // rows are sorted (never regress the words). The tape's
                // `at` is near-monotone, not strictly so — a bumped
                // per-wrapper input stamp can exceed its dispatch's due
                // (six places in the committed fixture; a backend
                // stamping finding recorded for the tape lane).
                if previous >= peak_at {
                    world.words_at(previous as u32)?;
                }
                peak_at = peak_at.max(previous);
            }
        }
        world.apply(event, position)?;
        previous_at = Some(at);
        position += 1;
    }
    if let Some(previous) = previous_at {
        if previous >= peak_at {
            world.words_at(previous as u32)?;
        }
    }

    // Assemble: stable sort by `at` (insertion order = tape order for
    // facts, then the appended grid and mid-flight ticks), then assign
    // the contiguous block-local `seq` (COALESCE + I2).
    world.fact_rows.sort_by_key(|row| row.at());
    let mut rows: Vec<Value> =
        Vec::with_capacity(world.fact_rows.len() + world.grid_ticks.len() + world.mid_ticks.len());
    let mut tick_at: BTreeSet<u32> = world.grid_ticks;
    tick_at.extend(world.mid_ticks);
    let mut merged: Vec<Row> = world.fact_rows;
    for at in tick_at {
        merged.push(Row::Tick { at });
    }
    merged.sort_by_key(|row| row.at());
    for (seq, row) in merged.iter().enumerate() {
        rows.push(row.to_value(seq as u32));
    }

    let first_seq = 0u32;
    let last_seq = if rows.is_empty() {
        0
    } else {
        rows.len() as u32 - 1
    };
    let block = json!({
        "contract": CONTRACT,
        "index": slab_index as u32,
        "from": from,
        "to": to,
        "first_seq": first_seq,
        "last_seq": last_seq,
        "rows": rows,
    });

    // Contract OUT (tests and debug builds always): the generated
    // timeline barrels check the envelope and every row before the bytes
    // leave (I10).
    if cfg!(any(test, debug_assertions)) {
        let block_errors = generated::timeline_block::validate(&block);
        if !block_errors.is_empty() {
            return Err(format!("timeline block out: {}", name_pairs(&block_errors)));
        }
        if let Some(row_values) = block["rows"].as_array() {
            for (position, row) in row_values.iter().enumerate() {
                let errors = generated::timeline_row::validate(row);
                if !errors.is_empty() {
                    return Err(format!(
                        "timeline block out, row {position}: {}",
                        name_pairs(&errors)
                    ));
                }
            }
        }
    }

    serde_json::to_string(&block).map_err(|e| format!("timeline block out: serialise: {e}"))
}

/// Joins RFC 8927 error pairs into one named line.
fn name_pairs(errors: &[(String, String)]) -> String {
    errors
        .iter()
        .map(|(instance, schema)| format!("{instance} / {schema}"))
        .collect::<Vec<String>>()
        .join("; ")
}

/// The slab and event an error is happening at: every refusal names its
/// record (I10).
struct Ctx {
    slab: u64,
}

impl Ctx {
    /// Names an error at the envelope level.
    fn err(&self, message: impl Into<String>) -> String {
        format!("tape slab {}: {}", self.slab, message.into())
    }
}

/// One event's context: the refusal names slab and event (I10).
struct EventCtx {
    slab: u64,
    event: usize,
}

impl EventCtx {
    /// Names the message with its record coordinates.
    fn err(&self, message: impl Into<String>) -> String {
        format!(
            "tape slab {}, event {}: {}",
            self.slab,
            self.event,
            message.into()
        )
    }
}

/// One cell's last EMITTED visible state (dedupe: a `put` per change,
/// piecewise constant between puts — I5).
#[derive(Clone, PartialEq, Eq)]
struct Cell {
    view: u32,
    tint: u32,
    committed: bool,
    applied: bool,
}

/// One server's accumulator. `label` and `node` are recomputed from the
/// roster at emission (the label law: n1..nN by roster position).
struct Server {
    primary: bool,
    down: bool,
    era: u32,
    view: u32,
    armed: bool,
    next_due: u32,
    committed: u64,
    applied: u64,
    last_server_put: Option<(bool, bool, u32, u32)>,
    last_refusal: Option<(u32, String)>,
    cells: BTreeMap<u32, Cell>,
}

impl Server {
    /// A fresh accumulator: the fold's defaults.
    fn new() -> Server {
        Server {
            primary: false,
            down: false,
            era: 0,
            view: 0,
            armed: false,
            next_due: 0,
            committed: 0,
            applied: 0,
            last_server_put: None,
            last_refusal: None,
            cells: BTreeMap::new(),
        }
    }

    /// The server's visible tuple the dedupe compares.
    fn tuple(&self) -> (bool, bool, u32, u32) {
        (self.primary, self.down, self.era, self.view)
    }
}

/// One row under construction; serialised with `seq` at the end.
enum Row {
    /// A UI tick: `_type/at/seq` only (I4).
    Put {
        at: u32,
        subject: String,
        draw: Draw,
    },
    /// A subject's death.
    Take { at: u32, subject: String },
    /// Linear motion between key points.
    Move {
        at: u32,
        subject: String,
        keys: Vec<(u32, f64)>,
    },
    /// A display moment (materialised from the tick sets at the end).
    Tick { at: u32 },
}

impl Row {
    /// The row's instant (the stable sort key).
    fn at(&self) -> u32 {
        match self {
            Row::Put { at, .. }
            | Row::Take { at, .. }
            | Row::Move { at, .. }
            | Row::Tick { at } => *at,
        }
    }

    /// The row as a schema-ordered value: literal keys, discriminator
    /// first, the nested `draw` with `kind` first (the B0 field law).
    fn to_value(&self, seq: u32) -> Value {
        match self {
            Row::Tick { at } => json!({ "_type": "tick", "at": at, "seq": seq }),
            Row::Take { at, subject } => {
                json!({ "_type": "take", "at": at, "seq": seq, "subject": subject })
            }
            Row::Move { at, subject, keys } => {
                let keys: Vec<Value> = keys
                    .iter()
                    .map(|(key_at, v)| {
                        // Canonical number spelling across languages
                        // (amendment 1): serde_json writes an integral
                        // f64 as `0.0` where ECMAScript writes `0` — the
                        // round trip would drift byte-for-byte. Integral
                        // movement endpoints cross as integers; every
                        // non-integral value here is a terminating
                        // 4-decimal fraction (k / 2500), where ryu's
                        // shortest form and JS's are the same string.
                        let v_value = if v.fract() == 0.0 && v.abs() < 9.0e15 {
                            Value::from(*v as i64)
                        } else {
                            Value::from(*v)
                        };
                        json!({ "at": key_at, "v": v_value })
                    })
                    .collect();
                json!({ "_type": "move", "at": at, "seq": seq, "subject": subject, "keys": keys })
            }
            Row::Put { at, subject, draw } => {
                json!({ "_type": "put", "at": at, "seq": seq, "subject": subject, "draw": draw.to_value() })
            }
        }
    }
}

/// The six draw states, in the renderer's vocabulary (already
/// translated: ordinals, tint indices, ready strings).
enum Draw {
    /// A server circle's complete visible state.
    Server {
        node: u32,
        label: String,
        role: &'static str,
        down: bool,
        view: u32,
        tint: u32,
    },
    /// The lead arc's identity and window.
    Lead { node: u32, window: u32 },
    /// A message ball's chord (ordinals).
    Ball { from: u32, to: u32 },
    /// A dropped send's chord.
    Drop { from: u32, to: u32 },
    /// A log cell's complete visible state.
    Cell {
        node: u32,
        slot: u32,
        view: u32,
        tint: u32,
        committed: bool,
        applied: bool,
    },
    /// The spoken status line, ready formatted.
    Words { text: String },
}

impl Draw {
    /// The draw as a schema-ordered value: `kind` first (the nested
    /// discriminator), then the fields in schema order.
    fn to_value(&self) -> Value {
        match self {
            Draw::Server {
                node,
                label,
                role,
                down,
                view,
                tint,
            } => json!({
                "kind": "server", "node": node, "label": label, "role": role,
                "down": down, "view": view, "tint": tint,
            }),
            Draw::Lead { node, window } => {
                json!({ "kind": "lead", "node": node, "window": window })
            }
            Draw::Ball { from, to } => json!({ "kind": "ball", "from": from, "to": to }),
            Draw::Drop { from, to } => json!({ "kind": "drop", "from": from, "to": to }),
            Draw::Cell {
                node,
                slot,
                view,
                tint,
                committed,
                applied,
            } => json!({
                "kind": "cell", "node": node, "slot": slot, "view": view,
                "tint": tint, "committed": committed, "applied": applied,
            }),
            Draw::Words { text } => json!({ "kind": "words", "text": text }),
        }
    }
}

/// The fold's world: one block's state, built and dropped per call
/// (stateless — I1).
struct World {
    slab: u64,
    from: u32,
    to: u32,
    tick_window: u32,
    roster: Vec<String>,
    positions: HashMap<String, usize>,
    servers: HashMap<String, Server>,
    last_client: Option<(u32, String)>,
    last_words: Option<String>,
    lead_puts: BTreeSet<u32>,
    fact_rows: Vec<Row>,
    grid_ticks: BTreeSet<u32>,
    mid_ticks: BTreeSet<u32>,
}

impl World {
    /// Rebuilds the roster positions after a membership.
    fn reindex(&mut self) {
        self.positions.clear();
        for (position, hex) in self.roster.iter().enumerate() {
            self.positions.insert(hex.clone(), position);
        }
    }

    /// The node ordinal behind a 32-hex identity: the engine's ids are
    /// the ordinals themselves, and anything outside uint32 fails closed
    /// by name.
    fn ordinal(&self, hex: &str, ctx: &EventCtx) -> Result<u32, String> {
        let wide = u128::from_str_radix(hex, 16)
            .map_err(|_| ctx.err(format!("identity {hex} is not 32-hex")))?;
        u32::try_from(wide)
            .map_err(|_| ctx.err(format!("identity {hex} does not fit a node ordinal")))
    }

    /// The fold's `serverFor`: a roster member's accumulator, created on
    /// first sight; a host outside the roster fails closed by name.
    fn server_for(&mut self, hex: &str, what: &str, ctx: &EventCtx) -> Result<&mut Server, String> {
        if !self.servers.contains_key(hex) {
            if !self.positions.contains_key(hex) {
                return Err(ctx.err(format!("{what} names host {hex}, who is not in the roster")));
            }
            self.servers.insert(hex.to_string(), Server::new());
        }
        Ok(self.servers.get_mut(hex).expect("just inserted"))
    }

    /// The label law: n1..nN by roster position.
    fn label(&self, hex: &str) -> String {
        let position = self.positions.get(hex).copied().unwrap_or(0);
        format!("n{}", position + 1)
    }

    /// Emits a server `put` when its visible tuple changed (I5 dedupe).
    fn put_server(&mut self, hex: &str, at: u32, ctx: &EventCtx) -> Result<(), String> {
        let node = self.ordinal(hex, ctx)?;
        let label = self.label(hex);
        let tuple = match self.servers.get(hex) {
            Some(server) => server.tuple(),
            None => (false, false, 0, 0),
        };
        let changed = match self.servers.get(hex) {
            Some(server) => server.last_server_put != Some(tuple),
            None => true,
        };
        if !changed {
            return Ok(());
        }
        if let Some(server) = self.servers.get_mut(hex) {
            server.last_server_put = Some(tuple);
        }
        let (primary, down, _era, view) = tuple;
        let role = if primary { "primary" } else { "follower" };
        self.fact_rows.push(Row::Put {
            at,
            subject: format!("server:{node}"),
            draw: Draw::Server {
                node,
                label,
                role,
                down,
                view,
                tint: tint(view),
            },
        });
        Ok(())
    }

    /// The words caption at an instant: the status port (renderer
    /// `statusText`), phase baked as "playing", playhead = the instant,
    /// window = the block's own.
    fn words_at(&mut self, at: u32) -> Result<(), String> {
        let text = self.compose_words(at)?;
        if self.last_words.as_deref() == Some(text.as_str()) {
            return Ok(());
        }
        self.last_words = Some(text.clone());
        self.fact_rows.push(Row::Put {
            at,
            subject: "words".to_string(),
            draw: Draw::Words { text },
        });
        Ok(())
    }

    /// Composes the spoken status line exactly as `statusText` spells
    /// it: "playing · playhead … s of …–… s buffered · nX … · …".
    fn compose_words(&self, at: u32) -> Result<String, String> {
        let mut parts: Vec<String> = Vec::new();
        parts.push("playing".to_string());
        parts.push(format!(
            "playhead {} s of {}–{} s buffered",
            seconds(at),
            seconds(self.from),
            seconds(self.to)
        ));
        for hex in &self.roster {
            let label = self.label(hex);
            let (primary, down, era, view) = match self.servers.get(hex) {
                Some(server) => (server.primary, server.down, server.era, server.view),
                None => (false, false, 0, 0),
            };
            let role = if primary { "primary" } else { "follower" };
            parts.push(format!(
                "{label} {role}{} view {view} era {era}",
                if down { " faulted" } else { "" }
            ));
        }
        for hex in &self.roster {
            if let Some(server) = self.servers.get(hex) {
                if server.armed {
                    let lead = i64::from(server.next_due) - i64::from(at);
                    let lead = lead.max(0) as u32;
                    parts.push(format!(
                        "{} lead {} ms of window {} ms",
                        self.label(hex),
                        spoken_ms(lead),
                        spoken_ms(self.tick_window)
                    ));
                }
            }
        }
        for hex in &self.roster {
            if let Some(server) = self.servers.get(hex) {
                if let Some((refusal_at, reason)) = &server.last_refusal {
                    parts.push(format!(
                        "{} refused at {} s: {reason}",
                        self.label(hex),
                        seconds(*refusal_at)
                    ));
                }
            }
        }
        if let Some((client_at, verb)) = &self.last_client {
            parts.push(format!("last client {verb} at {} s", seconds(*client_at)));
        }
        Ok(parts.join(" · "))
    }

    /// Recomputes every known cell's flags against the new extents and
    /// emits a `put` per cell whose visible state changed.
    fn flip_cells(&mut self, hex: &str, at: u32, ctx: &EventCtx) -> Result<(), String> {
        let (node, committed, applied, slots) = {
            let server = match self.servers.get(hex) {
                Some(server) => server,
                None => return Ok(()),
            };
            let node = self.ordinal(hex, ctx)?;
            let slots: Vec<u32> = server.cells.keys().copied().collect();
            (node, server.committed, server.applied, slots)
        };
        for slot in slots {
            let want_committed = u64::from(slot) <= committed;
            let want_applied = u64::from(slot) <= applied;
            let server = self.servers.get_mut(hex).expect("checked above");
            let cell = server.cells.get_mut(&slot).expect("listed");
            if cell.committed == want_committed && cell.applied == want_applied {
                continue;
            }
            cell.committed = want_committed;
            cell.applied = want_applied;
            let cell_state = cell.clone();
            self.fact_rows.push(Row::Put {
                at,
                subject: format!("cell:{node}:{slot}"),
                draw: Draw::Cell {
                    node,
                    slot,
                    view: cell_state.view,
                    tint: tint(cell_state.view),
                    committed: cell_state.committed,
                    applied: cell_state.applied,
                },
            });
        }
        Ok(())
    }

    /// The twelve transitions: one arm per tape `_type`, the exhaustive
    /// dispatch with a refusing default (the fold's dictionary, ported).
    fn apply(&mut self, event: &Value, position: usize) -> Result<(), String> {
        let ctx = EventCtx {
            slab: self.slab,
            event: position,
        };
        let at = event["at"].as_u64().unwrap_or(0) as u32;
        let kind = event["_type"].as_str().unwrap_or_default();
        match kind {
            // 1. membership: the roster (genesis), and every server is
            // placed at the origin — followers until a frontier says
            // otherwise.
            "membership" => {
                let members = event["members"]
                    .as_array()
                    .ok_or_else(|| ctx.err("membership carries no members"))?;
                if members.is_empty() {
                    return Err(ctx.err("the roster is empty"));
                }
                let mut roster: Vec<String> = Vec::with_capacity(members.len());
                for member in members {
                    let node = member["node"].as_str().unwrap_or_default();
                    if node.len() != 32 {
                        return Err(ctx.err(format!("member node {node} is not 32-hex")));
                    }
                    roster.push(node.to_string());
                }
                self.roster = roster;
                self.reindex();
                let placed: Vec<String> = self.roster.clone();
                for hex in placed {
                    let node = self.ordinal(&hex, &ctx)?;
                    let label = self.label(&hex);
                    self.servers.insert(hex.clone(), Server::new());
                    if let Some(server) = self.servers.get_mut(&hex) {
                        server.last_server_put = Some((false, false, 0, 0));
                    }
                    self.fact_rows.push(Row::Put {
                        at,
                        subject: format!("server:{node}"),
                        draw: Draw::Server {
                            node,
                            label,
                            role: "follower",
                            down: false,
                            view: 0,
                            tint: 0,
                        },
                    });
                }
            }
            // 2. tick: arm the lead (one put per block) and move it from
            // its armed fraction to zero at next_due — fold's law,
            // (next_due - t) / window, linear.
            "tick" => {
                let hex = event["host"].as_str().unwrap_or_default().to_string();
                let next_due = event["next_due"].as_u64().unwrap_or(0) as u32;
                let window = self.tick_window;
                {
                    let server = self.server_for(&hex, "a tick", &ctx)?;
                    server.armed = true;
                    server.next_due = next_due;
                }
                let node = self.ordinal(&hex, &ctx)?;
                if !self.lead_puts.contains(&node) {
                    self.lead_puts.insert(node);
                    self.fact_rows.push(Row::Put {
                        at,
                        subject: format!("lead:{node}"),
                        draw: Draw::Lead { node, window },
                    });
                }
                let armed = if window == 0 {
                    0.0
                } else {
                    (next_due.saturating_sub(at) as f64 / f64::from(window)).clamp(0.0, 1.0)
                };
                self.fact_rows.push(Row::Move {
                    at,
                    subject: format!("lead:{node}"),
                    keys: vec![(at, armed), (next_due, 0.0)],
                });
            }
            // 3. client: the last client speaks through the words only.
            "client" => {
                let verb = event["verb"].as_str().unwrap_or_default().to_string();
                self.last_client = Some((at, verb));
            }
            // 4. msg_send: a remote flight is a ball placed and moved
            // (linear, no easing — I5); a self-send is dropped from the
            // drawing (sent == arrive); the midpoint adds the
            // intermediate UI tick (the motion-dense knob).
            "msg_send" => {
                let sent = event["sent"].as_u64().unwrap_or(0) as u32;
                let arrive = event["arrive"].as_u64().unwrap_or(0) as u32;
                if sent != arrive {
                    let from = self.ordinal(event["from"].as_str().unwrap_or_default(), &ctx)?;
                    let to = self.ordinal(event["to"].as_str().unwrap_or_default(), &ctx)?;
                    let id = event["id"].as_u64().unwrap_or(0);
                    self.fact_rows.push(Row::Put {
                        at: sent,
                        subject: format!("ball:{id}"),
                        draw: Draw::Ball { from, to },
                    });
                    self.fact_rows.push(Row::Move {
                        at: sent,
                        subject: format!("ball:{id}"),
                        keys: vec![(sent, 0.0), (arrive, 1.0)],
                    });
                    let midpoint = sent / 2 + arrive / 2 + (sent % 2 + arrive % 2) / 2;
                    if midpoint < self.to {
                        self.mid_ticks.insert(midpoint);
                    }
                }
            }
            // 5. msg_drop: the glyph is placed and taken after the hold
            // (the tested Rust constant, bounded by the timeout window).
            "msg_drop" => {
                let from = self.ordinal(event["from"].as_str().unwrap_or_default(), &ctx)?;
                let to = self.ordinal(event["to"].as_str().unwrap_or_default(), &ctx)?;
                let id = event["id"].as_u64().unwrap_or(0);
                self.fact_rows.push(Row::Put {
                    at,
                    subject: format!("drop:{id}"),
                    draw: Draw::Drop { from, to },
                });
                let hold = DROP_GLYPH_HOLD_MS.min(self.tick_window);
                self.fact_rows.push(Row::Take {
                    at: at.saturating_add(hold),
                    subject: format!("drop:{id}"),
                });
            }
            // 6. msg_recv: the flight dies at the receive's own instant
            // (fact fidelity — I3); a receive with no matching put in
            // this block (cross-seam, self-send) is the renderer's
            // no-op, and the fold's counting is words-side only.
            "msg_recv" => {
                let id = event["id"].as_u64().unwrap_or(0);
                self.fact_rows.push(Row::Take {
                    at,
                    subject: format!("ball:{id}"),
                });
            }
            // 7. log_write: the cell is stamped with its view, tint and
            // the extents as they stand; a re-write of equal state emits
            // nothing (I5).
            "log_write" => {
                let hex = event["host"].as_str().unwrap_or_default().to_string();
                let slot = event["slot"].as_u64().unwrap_or(0) as u32;
                let view = event["view"].as_u64().unwrap_or(0) as u32;
                {
                    let server = self.server_for(&hex, "a log write", &ctx)?;
                    let committed = u64::from(slot) <= server.committed;
                    let applied = u64::from(slot) <= server.applied;
                    let want = Cell {
                        view,
                        tint: tint(view),
                        committed,
                        applied,
                    };
                    let changed = server.cells.get(&slot) != Some(&want);
                    server.cells.insert(slot, want.clone());
                    if !changed {
                        return Ok(());
                    }
                }
                let node = self.ordinal(&hex, &ctx)?;
                let server = self.servers.get(&hex).expect("checked above");
                let cell = server.cells.get(&slot).expect("just inserted").clone();
                self.fact_rows.push(Row::Put {
                    at,
                    subject: format!("cell:{node}:{slot}"),
                    draw: Draw::Cell {
                        node,
                        slot,
                        view: cell.view,
                        tint: cell.tint,
                        committed: cell.committed,
                        applied: cell.applied,
                    },
                });
            }
            // 8. journal_write: the host's own ledger — it draws
            // nothing; only the roster check (the fold's law) applies.
            "journal_write" => {
                let hex = event["host"].as_str().unwrap_or_default().to_string();
                self.server_for(&hex, "a journal write", &ctx)?;
            }
            // 9. frontier: role, down, era, view (a server put on
            // change) and the extents that flip the cells' flags.
            "frontier" => {
                let hex = event["host"].as_str().unwrap_or_default().to_string();
                let primary = event["is_primary"].as_bool().unwrap_or(false);
                let down = event["faulted"].as_bool().unwrap_or(false);
                let era = event["era"].as_u64().unwrap_or(0) as u32;
                let view = event["view"].as_u64().unwrap_or(0) as u32;
                let committed = extent(&event["committed"], "committed", &ctx)?;
                let applied = extent(&event["applied"], "applied", &ctx)?;
                let _accepted = extent(&event["accepted"], "accepted", &ctx)?;
                let _checkpoint = extent(&event["checkpoint"], "checkpoint", &ctx)?;
                {
                    let server = self.server_for(&hex, "a frontier", &ctx)?;
                    server.primary = primary;
                    server.down = down;
                    server.era = era;
                    server.view = view;
                    server.committed = committed;
                    server.applied = applied;
                }
                self.put_server(&hex, at, &ctx)?;
                self.flip_cells(&hex, at, &ctx)?;
            }
            // 10. commit: the commit point advances — the cells it
            // crosses flip solid (design section 2.1).
            "commit" => {
                let hex = event["host"].as_str().unwrap_or_default().to_string();
                let committed = extent(&event["committed"], "committed", &ctx)?;
                {
                    let server = self.server_for(&hex, "a commit", &ctx)?;
                    server.committed = server.committed.max(committed);
                }
                self.flip_cells(&hex, at, &ctx)?;
            }
            // 11. refuse: the named refusal speaks through the words.
            "refuse" => {
                let hex = event["host"].as_str().unwrap_or_default().to_string();
                let reason = event["reason"].as_str().unwrap_or_default().to_string();
                let server = self.server_for(&hex, "a refusal", &ctx)?;
                server.last_refusal = Some((at, reason));
            }
            // 12. fault: the server greys (down) and the fault speaks.
            "fault" => {
                let hex = event["host"].as_str().unwrap_or_default().to_string();
                {
                    let server = self.server_for(&hex, "a fault", &ctx)?;
                    server.down = true;
                }
                self.put_server(&hex, at, &ctx)?;
            }
            other => return Err(ctx.err(format!("unknown tape event _type: {other}"))),
        }
        Ok(())
    }
}

/// Parses a frontier's decimal-string extent, failing closed and naming
/// the field (the fold's `parseExtent`, ported with its coordinates).
fn extent(value: &Value, field: &str, ctx: &EventCtx) -> Result<u64, String> {
    let text = value.as_str().unwrap_or_default();
    if text.is_empty() || !text.bytes().all(|byte| byte.is_ascii_digit()) {
        return Err(ctx.err(format!(
            "frontier {field} is not a decimal string: {text:?}"
        )));
    }
    text.parse::<u64>()
        .map_err(|_| ctx.err(format!("frontier {field} overflows: {text:?}")))
}

/// The tint index: `view % 6`, translated out of the view arithmetic
/// (the vocabulary rule — the renderer never does this maths).
fn tint(view: u32) -> u32 {
    view.rem_euclid(6)
}

/// Logical ms as seconds with millisecond precision — the status line's
/// unit (`seconds` in `renderer.mjs`).
fn seconds(ms: u32) -> String {
    format!("{:.3}", f64::from(ms) / 1000.0)
}

/// A SPOKEN millisecond value: bounded to three decimals and trimmed so
/// the words read clean (`spokenMs` in `renderer.mjs`).
fn spoken_ms(value: u32) -> String {
    let bounded = format!("{:.3}", f64::from(value));
    let trimmed = bounded.trim_end_matches('0').trim_end_matches('.');
    trimmed.to_string()
}

// ---------------------------------------------------------------------------
// The WASM seam: six exports mirroring the core's family (design 0.3).
// JSON bytes in, JSON bytes out; one word; named refusals; stateless.

use std::cell::RefCell;

thread_local! {
    /// The named refusal awaiting `uvr_timeline_last_error` (I12):
    /// TAKEN on read, so the string is freed exactly once by
    /// `uvr_timeline_string_free` and a second read answers 0.
    static LAST_ERROR: RefCell<Option<std::ffi::CString>> = const { RefCell::new(None) };
}

/// Records a named refusal for the seam (or clears it on success).
fn set_error(message: Option<&str>) {
    LAST_ERROR.with(|slot| {
        let mut slot = slot.borrow_mut();
        *slot = match message {
            Some(text) => std::ffi::CString::new(text).ok(),
            None => None,
        };
    });
}

/// The version word, checked by the JS side at load (I11).
#[allow(unsafe_code)]
#[unsafe(no_mangle)]
pub extern "C" fn uvr_timeline_abi_version() -> u32 {
    UVR_TIMELINE_ABI_VERSION
}

/// Where JS writes the input bytes: `len` bytes, borrowed until
/// `uvr_timeline_transform` or `uvr_timeline_free` releases them. The
/// buffer is a `Box<[u8]>` — its length is EXACT, so the free reconstructs
/// the same shape it forgot (a `Vec` would carry an unknown capacity and
/// free-ing by `len` would be undefined behaviour).
#[allow(unsafe_code)]
#[unsafe(no_mangle)]
pub extern "C" fn uvr_timeline_alloc(len: u32) -> u32 {
    let mut buffer: Box<[u8]> = vec![0u8; len as usize].into_boxed_slice();
    let pointer = buffer.as_mut_ptr();
    std::mem::forget(buffer);
    pointer as u32
}

/// Releases a buffer this seam allocated (`len` must echo the alloc).
#[allow(unsafe_code)]
#[unsafe(no_mangle)]
pub extern "C" fn uvr_timeline_free(ptr: u32, len: u32) {
    if ptr != 0 && len != 0 {
        let slice = std::ptr::slice_from_raw_parts_mut(ptr as *mut u8, len as usize);
        drop(unsafe { Box::from_raw(slice) });
    }
}

/// One pure transform call: packed `(out_ptr << 32) | out_len`; `0`
/// means refused — `uvr_timeline_last_error()` then names the record.
#[allow(unsafe_code)]
#[unsafe(no_mangle)]
pub extern "C" fn uvr_timeline_transform(in_ptr: u32, in_len: u32) -> i64 {
    let slice = unsafe { std::slice::from_raw_parts(in_ptr as *const u8, in_len as usize) };
    let result = match std::str::from_utf8(slice) {
        Ok(input) => transform(input),
        Err(error) => Err(format!("tape block parse: {error}")),
    };
    match result {
        Ok(json) => {
            set_error(None);
            let mut bytes: Box<[u8]> = json.into_bytes().into_boxed_slice();
            let len = bytes.len();
            let pointer = bytes.as_mut_ptr();
            std::mem::forget(bytes);
            ((pointer as usize as i64) << 32) | (len as i64)
        }
        Err(name) => {
            set_error(Some(&name));
            0
        }
    }
}

/// The pending refusal, NUL-terminated, TAKEN (0 when none or already
/// taken); free it exactly once with `uvr_timeline_string_free` (I12).
#[allow(unsafe_code)]
#[unsafe(no_mangle)]
pub extern "C" fn uvr_timeline_last_error() -> u32 {
    LAST_ERROR
        .with(|slot| slot.borrow_mut().take())
        .map(|cstring| cstring.into_raw() as usize as u32)
        .unwrap_or(0)
}

/// Frees the refusal string exactly once (I12).
#[allow(unsafe_code)]
#[unsafe(no_mangle)]
pub extern "C" fn uvr_timeline_string_free(ptr: u32) {
    if ptr != 0 {
        drop(unsafe { std::ffi::CString::from_raw(ptr as *mut std::ffi::c_char) });
    }
}
