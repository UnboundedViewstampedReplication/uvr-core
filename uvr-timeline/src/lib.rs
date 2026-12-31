//! The tape-to-timeline transformer (design v2 + v3 revision R1–R7):
//! a block of tape bytes in, the generated Rust barrel validates it
//! (contract IN), the twelve fold transitions run over the
//! content-driven TIME WARP (beats only; dead logical time collapses —
//! invariant I13), the timeline block is serialised in canonical field
//! order and self-checked in tests and debug builds (contract OUT).
//! `transform(slab, display_from)` is pure over `(bytes, cursor)` (I1,
//! I2 restated, I7 prime): the caller's next cursor is the block's
//! `display_to`, so appending a slab can change no earlier row.
//!
//! Contract word `timeline/2`, ABI word 2 (the version law: a timeline
//! fixture already exists, so nothing merges across the version — old
//! blocks refuse by name at the JS barrel and at the Rust one).

#![deny(missing_docs)]
#![deny(unsafe_code)]

use std::cell::RefCell;
use std::collections::{BTreeMap, BTreeSet, HashMap};

use serde_json::{json, Value};

pub mod generated;
pub mod warp;

use warp::{Warp, BEAT_MS, HOLD_MS, TIMEOUT_MS};

/// The version word crossing the WASM seam (invariant I11): the JS side
/// checks it at load, before the first transform.
pub const UVR_TIMELINE_ABI_VERSION: u32 = 2;

/// The timeline contract word every block carries (the human-readable
/// twin of the version word).
pub const CONTRACT: &str = "timeline/2";

/// One tape block (a `tape-slab` envelope, JSON) in, ONE cursor in, one
/// timeline block out — `at` and `move.keys[].at` are DISPLAY ms,
/// `src_at` on fact rows carries the tape instant (dual coordinates,
/// R6). A refusal names the offending input record with its error
/// pairs (I10/I12).
///
/// # Errors
///
/// A named refusal: the parse failure ("tape block parse: …"), an
/// envelope or event the generated barrel rejects ("tape slab 3,
/// event 41: <instance-path / schema-path pairs>"), a roster or extent
/// the tape breaks, or an internal self-check miss.
pub fn transform(input: &str, display_from: u32) -> Result<String, String> {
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
    let logical_from = envelope["from"].as_u64().unwrap_or(0);
    let logical_to = envelope["to"].as_u64().unwrap_or(0);
    let config = &envelope["config"];
    let tick_window = (config["primary_timeout_ticks"].as_f64().unwrap_or(0.0)
        * config["tick_mean_ms"].as_f64().unwrap_or(0.0)) as u32;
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

    let mut roster: Vec<String> = Vec::new();
    if let Some(members) = envelope["topology"]["members"].as_array() {
        for member in members {
            roster.push(member["node"].as_str().unwrap_or_default().to_string());
        }
    }
    if roster.is_empty() {
        return Err(ctx.err("the envelope carries no roster"));
    }

    // THE WARP: beats and W for this (slab, cursor) — pure (I7 prime).
    let warp = Warp::new(events, logical_from, logical_to, display_from);

    let mut world = World {
        slab: slab_index,
        display_from,
        display_to: warp.display_to,
        tick_window,
        roster,
        positions: HashMap::new(),
        servers: HashMap::new(),
        last_client: None,
        lead_puts: BTreeSet::new(),
        fact_rows: Vec::new(),
        warp,
        last_caption: None,
    };
    world.reindex();

    // Caption flush boundaries: caption_i speaks after every fact with
    // `W(x) <= end_i` is applied — i.e. before the NEXT beat's window
    // opens. Flush lazily, in beat order, from the fact walk.
    let boundaries: Vec<u64> = world
        .warp
        .beats
        .iter()
        .enumerate()
        .map(|(index, beat)| {
            world
                .warp
                .beats
                .get(index + 1)
                .map(|next| next.lf())
                .unwrap_or(u64::MAX)
                .max(beat.lf())
        })
        .collect();
    let mut flushed: Vec<bool> = vec![false; world.warp.beats.len()];
    let mut last_fact_at: u64 = logical_from;

    for event in events {
        let at = event["at"].as_u64().unwrap_or(0);
        // Flush every caption whose boundary this fact has crossed.
        for index in 0..world.warp.beats.len() {
            if !flushed[index] && boundaries[index] <= at {
                let beat = world.warp.beats[index].clone();
                let position = world.warp.caption_at(&beat);
                world.caption(position, last_fact_at)?;
                flushed[index] = true;
            }
        }
        world.apply(event)?;
        last_fact_at = at;
    }
    // Tail flush: every anchor derives from a fact, so only the LAST
    // beat can remain unflushed; its caption carries every trailing
    // fact (no facts remain between boundaries — the state is exact).
    for index in 0..world.warp.beats.len() {
        if !flushed[index] {
            let beat = world.warp.beats[index].clone();
            let position = world.warp.caption_at(&beat);
            world.caption(position, last_fact_at)?;
            flushed[index] = true;
        }
    }
    if world.warp.beats.is_empty() && !events.is_empty() {
        // Facts but no beats (an eventless-story slab): one caption at
        // the cursor so the status is still spoken.
        world.caption(display_from, last_fact_at)?;
    }

    // Display tick furniture: filled at multiples of T inside beats
    // only (I4 prime — collapsed time cannot tick).
    let grid = world.warp.grid_ticks();

    // Assemble: stable sort by display `at` (facts in emission order,
    // captions and ticks appended), then the contiguous block-local
    // `seq`.
    world.fact_rows.sort_by_key(|row| row.at());
    let mut merged: Vec<Row> = world.fact_rows;
    for at in grid {
        merged.push(Row::Tick { at });
    }
    merged.sort_by_key(|row| row.at());
    let rows: Vec<Value> = merged
        .iter()
        .enumerate()
        .map(|(seq, row)| row.to_value(seq as u32))
        .collect();

    let first_seq = 0u32;
    let last_seq = if rows.is_empty() { 0 } else { rows.len() as u32 - 1 };
    let block = json!({
        "contract": CONTRACT,
        "index": slab_index as u32,
        "logical_from": logical_from as u32,
        "logical_to": logical_to as u32,
        "display_from": display_from,
        "display_to": world.display_to,
        "first_seq": first_seq,
        "last_seq": last_seq,
        "rows": rows,
    });

    // Contract OUT (tests and debug builds always) — the v2 barrels.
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

/// The slab an error happens at (envelope-level refusals).
struct Ctx {
    slab: u64,
}

impl Ctx {
    /// Names an envelope-level message with its slab.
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
            self.slab, self.event, message.into()
        )
    }
}

/// One cell's last EMITTED visible state (piecewise constant between
/// puts — I5 prime).
#[derive(Clone, PartialEq, Eq)]
struct Cell {
    view: u32,
    tint: u32,
    committed: bool,
    applied: bool,
}

/// One server's accumulator.
struct Server {
    base: String,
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
    fn new(base: String) -> Server {
        Server {
            base,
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

    /// The role words: "primary" / "follower" — the put's `label` carries
    /// them ("n1 primary"), the flagged role-words fix.
    fn role(&self) -> &'static str {
        if self.primary { "primary" } else { "follower" }
    }
}

/// One row under construction; serialised with `seq` at the end.
enum Row {
    /// A `put`: display `at`, `src_at` the tape instant.
    Put {
        at: u32,
        src_at: u64,
        subject: String,
        draw: Draw,
    },
    /// A subject's death (scheduled by its beat, not by `msg_recv`).
    Take {
        at: u32,
        src_at: u64,
        subject: String,
    },
    /// Linear motion ON THE DISPLAY AXIS (keys re-timed through W).
    Move {
        at: u32,
        src_at: u64,
        subject: String,
        keys: Vec<(u32, f64)>,
    },
    /// Display tick furniture (no `src_at` — I4 prime).
    Tick {
        at: u32,
    },
}

impl Row {
    /// The row's display instant (the stable sort key).
    fn at(&self) -> u32 {
        match self {
            Row::Put { at, .. } | Row::Take { at, .. } | Row::Move { at, .. } | Row::Tick { at } => {
                *at
            }
        }
    }

    /// The row as a schema-ordered value (the v2 field law).
    fn to_value(&self, seq: u32) -> Value {
        match self {
            Row::Tick { at } => json!({ "_type": "tick", "at": at, "seq": seq }),
            Row::Take { at, src_at, subject } => json!({
                "_type": "take", "at": at, "seq": seq, "src_at": src_at, "subject": subject,
            }),
            Row::Move { at, src_at, subject, keys } => {
                let keys: Vec<Value> = keys
                    .iter()
                    .map(|(key_at, v)| {
                        // Canonical number spelling across languages: an
                        // integral f64 crosses as an integer (serde_json
                        // would print `0.0`, ECMAScript `0`).
                        let v_value = if v.fract() == 0.0 && v.abs() < 9.0e15 {
                            Value::from(*v as i64)
                        } else {
                            Value::from(*v)
                        };
                        json!({ "at": key_at, "v": v_value })
                    })
                    .collect();
                json!({
                    "_type": "move", "at": at, "seq": seq, "src_at": src_at,
                    "subject": subject, "keys": keys,
                })
            }
            Row::Put { at, src_at, subject, draw } => json!({
                "_type": "put", "at": at, "seq": seq, "src_at": src_at,
                "subject": subject, "draw": draw.to_value(),
            }),
        }
    }
}

/// The six draw states, in the renderer's vocabulary.
enum Draw {
    /// A server circle: `label` carries the ROLE WORDS ("n1 primary" —
    /// the flagged divergence fix, mirrored in `role`).
    Server {
        node: u32,
        label: String,
        role: &'static str,
        down: bool,
        view: u32,
        tint: u32,
    },
    /// The lead arc's identity and (logical) timeout window.
    Lead {
        node: u32,
        window: u32,
    },
    /// A message ball's chord (ordinals).
    Ball {
        from: u32,
        to: u32,
    },
    /// A dropped send's chord.
    Drop {
        from: u32,
        to: u32,
    },
    /// A log cell's complete visible state.
    Cell {
        node: u32,
        slot: u32,
        view: u32,
        tint: u32,
        committed: bool,
        applied: bool,
    },
    /// The spoken status line, ready formatted in DISPLAY units.
    Words {
        text: String,
    },
}

impl Draw {
    /// The draw as a schema-ordered value (`kind` first).
    fn to_value(&self) -> Value {
        match self {
            Draw::Server { node, label, role, down, view, tint } => json!({
                "kind": "server", "node": node, "label": label, "role": role,
                "down": down, "view": view, "tint": tint,
            }),
            Draw::Lead { node, window } => {
                json!({ "kind": "lead", "node": node, "window": window })
            }
            Draw::Ball { from, to } => json!({ "kind": "ball", "from": from, "to": to }),
            Draw::Drop { from, to } => json!({ "kind": "drop", "from": from, "to": to }),
            Draw::Cell { node, slot, view, tint, committed, applied } => json!({
                "kind": "cell", "node": node, "slot": slot, "view": view,
                "tint": tint, "committed": committed, "applied": applied,
            }),
            Draw::Words { text } => json!({ "kind": "words", "text": text }),
        }
    }
}

/// The fold's world over one (slab, cursor) call — built and dropped
/// per call (stateless — I1).
struct World {
    slab: u64,
    display_from: u32,
    display_to: u32,
    tick_window: u32,
    roster: Vec<String>,
    positions: HashMap<String, usize>,
    servers: HashMap<String, Server>,
    last_client: Option<(u32, u64, String)>,
    lead_puts: BTreeSet<u32>,
    fact_rows: Vec<Row>,
    warp: Warp,
    last_caption: Option<String>,
}

impl World {
    /// Rebuilds the roster positions after a membership.
    fn reindex(&mut self) {
        self.positions.clear();
        for (position, hex) in self.roster.iter().enumerate() {
            self.positions.insert(hex.clone(), position);
        }
        for (hex, server) in self.servers.iter_mut() {
            let position = self.positions.get(hex).copied().unwrap_or(0);
            server.base = format!("n{}", position + 1);
        }
    }

    /// The node ordinal behind a 32-hex identity (fails closed by name).
    fn ordinal(&self, hex: &str, ctx: &EventCtx) -> Result<u32, String> {
        let wide = u128::from_str_radix(hex, 16)
            .map_err(|_| ctx.err(format!("identity {hex} is not 32-hex")))?;
        u32::try_from(wide)
            .map_err(|_| ctx.err(format!("identity {hex} does not fit a node ordinal")))
    }

    /// The fold's `serverFor` with the roster law.
    fn server_for(
        &mut self,
        hex: &str,
        what: &str,
        ctx: &EventCtx,
    ) -> Result<&mut Server, String> {
        if !self.servers.contains_key(hex) {
            if !self.positions.contains_key(hex) {
                return Err(ctx.err(format!(
                    "{what} names host {hex}, who is not in the roster"
                )));
            }
            let base = self.label(hex);
            self.servers.insert(hex.to_string(), Server::new(base));
        }
        Ok(self.servers.get_mut(hex).expect("just inserted"))
    }

    /// The label BASE law: n1..nN by roster position (the put's label
    /// appends the role word).
    fn label(&self, hex: &str) -> String {
        let position = self.positions.get(hex).copied().unwrap_or(0);
        format!("n{}", position + 1)
    }

    /// Emits a server `put` on visible change; `label` = base + role.
    fn put_server(&mut self, hex: &str, at: u32, src_at: u64, ctx: &EventCtx) -> Result<(), String> {
        let node = self.ordinal(hex, ctx)?;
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
        let (primary, down, era, view) = tuple;
        let role = if primary { "primary" } else { "follower" };
        let base = match self.servers.get(hex) {
            Some(server) => server.base.clone(),
            None => self.label(hex),
        };
        if let Some(server) = self.servers.get_mut(hex) {
            server.last_server_put = Some(tuple);
        }
        self.fact_rows.push(Row::Put {
            at,
            src_at,
            subject: format!("server:{node}"),
            draw: Draw::Server {
                node,
                label: format!("{base} {role}"),
                role,
                down,
                view,
                tint: tint(view),
            },
        });
        let _ = era;
        Ok(())
    }

    /// The word caption at a display instant: composed AFTER every fact
    /// it covers (the role-words fix — a caption can never disagree with
    /// a `put` at or before its instant), text in DISPLAY units.
    fn caption(&mut self, position: u32, src_at: u64) -> Result<(), String> {
        let text = self.compose_words(position)?;
        let duplicate = self.last_caption.as_deref() == Some(text.as_str());
        if duplicate {
            return Ok(());
        }
        self.last_caption = Some(text.clone());
        self.fact_rows.push(Row::Put {
            at: position,
            src_at,
            subject: "words".to_string(),
            draw: Draw::Words { text },
        });
        Ok(())
    }

    /// Composes the spoken status line (`statusText`'s shape) with every
    /// number in DISPLAY units: playhead = the caption instant, window =
    /// the block's display extent, lead = the active arc's remaining
    /// display ms (omitted when the arc is flat — the fold's null-tick
    /// parity).
    fn compose_words(&self, position: u32) -> Result<String, String> {
        let mut parts: Vec<String> = Vec::new();
        parts.push("playing".to_string());
        parts.push(format!(
            "playhead {} s of {}–{} s buffered",
            seconds(position),
            seconds(self.display_from),
            seconds(self.display_to)
        ));
        for hex in &self.roster {
            // Fold parity: every roster member speaks, stateless ones at
            // their defaults (the scene's roster is the tape's roster).
            let (base, role, down, view, era, armed) = match self.servers.get(hex) {
                Some(server) => (
                    server.base.clone(),
                    server.role(),
                    server.down,
                    server.view,
                    server.era,
                    server.armed,
                ),
                None => (self.label(hex), "follower", false, 0, 0, false),
            };
            parts.push(format!(
                "{base} {role}{} view {view} era {era}",
                if down { " faulted" } else { "" }
            ));
            let _ = armed;
        }
        // Lead words from the ACTIVE arc on the display axis.
        for hex in &self.roster {
            let Some(server) = self.servers.get(hex) else {
                continue;
            };
            if !server.armed {
                continue;
            }
            let node = self.ordinal(hex, &EventCtx { slab: self.slab, event: 0 })?;
            let Some((first, last)) = self.active_lead_window(node, position) else {
                continue; // flat or absent arc: no lead sentence
            };
            if last > first && last > position {
                parts.push(format!(
                    "{} lead {} ms of window {} ms",
                    server.base,
                    spoken_ms(last - position),
                    spoken_ms(last - first)
                ));
            }
        }
        for hex in &self.roster {
            if let Some(server) = self.servers.get(hex) {
                if let Some((refusal_at, reason)) = &server.last_refusal {
                    parts.push(format!(
                        "{} refused at {} s: {reason}",
                        server.base,
                        seconds(self.warp.w(u64::from(*refusal_at)))
                    ));
                }
            }
        }
        if let Some((_, client_at, verb)) = &self.last_client {
            parts.push(format!(
                "last client {verb} at {} s",
                seconds(self.warp.w(u64::from(*client_at)))
            ));
        }
        Ok(parts.join(" · "))
    }

    /// The active lead move's display window `(first, last)` at a
    /// position, from the emitted lead moves of this block.
    fn active_lead_window(&self, node: u32, position: u32) -> Option<(u32, u32)> {
        let subject = format!("lead:{node}");
        let mut best: Option<(u32, u32)> = None;
        for row in &self.fact_rows {
            if let Row::Move { at: _, subject: row_subject, keys, .. } = row {
                if *row_subject != subject || keys.is_empty() {
                    continue;
                }
                let first = keys[0].0;
                let last = keys[keys.len() - 1].0;
                if first <= position && position <= last {
                    best = Some((first, last));
                }
            }
        }
        best
    }

    /// Recomputes known cells' flags against new extents and emits the
    /// changed ones (at the warp of the fact's instant).
    fn flip_cells(&mut self, hex: &str, at: u32, src_at: u64, ctx: &EventCtx) -> Result<(), String> {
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
            let state = cell.clone();
            self.fact_rows.push(Row::Put {
                at,
                src_at,
                subject: format!("cell:{node}:{slot}"),
                draw: Draw::Cell {
                    node,
                    slot,
                    view: state.view,
                    tint: tint(state.view),
                    committed: state.committed,
                    applied: state.applied,
                },
            });
        }
        Ok(())
    }

    /// Re-times move keys through W and collapses keys that land on one
    /// display instant to the LATER value (I5 prime's degenerate law).
    fn rekey(&self, keys: &[(u64, f64)]) -> Vec<(u32, f64)> {
        let mut out: Vec<(u32, f64)> = Vec::with_capacity(keys.len());
        for (logical, v) in keys {
            let display = self.warp.w(*logical);
            match out.last_mut() {
                Some((last_at, _)) if *last_at == display => *out.last_mut().unwrap() = (display, *v),
                _ => out.push((display, *v)),
            }
        }
        out
    }

    /// The twelve transitions: one arm per tape `_type`.
    fn apply(&mut self, event: &Value) -> Result<(), String> {
        let ctx = EventCtx {
            slab: self.slab,
            event: event["seq"].as_u64().unwrap_or(0) as usize,
        };
        let logical = event["at"].as_u64().unwrap_or(0);
        let at = self.warp.w(logical);
        let kind = event["_type"].as_str().unwrap_or_default();
        match kind {
            // 1. membership: the roster, every server PLACED at the
            //    cursor with its initial role words in the label.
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
                    let base = self.label(&hex);
                    self.servers
                        .insert(hex.clone(), Server::new(base.clone()));
                    if let Some(server) = self.servers.get_mut(&hex) {
                        server.last_server_put = Some((false, false, 0, 0));
                    }
                    self.fact_rows.push(Row::Put {
                        at,
                        src_at: logical,
                        subject: format!("server:{node}"),
                        draw: Draw::Server {
                            node,
                            label: format!("{base} follower"),
                            role: "follower",
                            down: false,
                            view: 0,
                            tint: 0,
                        },
                    });
                }
            }
            // 2. tick: arm the lead (one put per block) and re-key its
            //    motion through W — flat across collapsed time (I13).
            "tick" => {
                let hex = event["host"].as_str().unwrap_or_default().to_string();
                let next_due = event["next_due"].as_u64().unwrap_or(0);
                let window = self.tick_window;
                {
                    let server = self.server_for(&hex, "a tick", &ctx)?;
                    server.armed = true;
                    server.next_due = next_due as u32;
                }
                let node = self.ordinal(&hex, &ctx)?;
                if !self.lead_puts.contains(&node) {
                    self.lead_puts.insert(node);
                    self.fact_rows.push(Row::Put {
                        at,
                        src_at: logical,
                        subject: format!("lead:{node}"),
                        draw: Draw::Lead { node, window },
                    });
                }
                let armed = if window == 0 {
                    0.0
                } else {
                    ((next_due.saturating_sub(logical)) as f64 / f64::from(window)).clamp(0.0, 1.0)
                };
                let keys = self.rekey(&[(logical, armed), (next_due, 0.0)]);
                self.fact_rows.push(Row::Move {
                    at,
                    src_at: logical,
                    subject: format!("lead:{node}"),
                    keys,
                });
            }
            // 3. client: the last client speaks through a caption only.
            "client" => {
                let verb = event["verb"].as_str().unwrap_or_default().to_string();
                self.last_client = Some((at, logical, verb));
            }
            // 4. msg_send: the ball, its linear display motion, its
            //    take scheduled by the BEAT from `arrive` (not by any
            //    recv fact — R3); a self-send is dropped from the
            //    drawing.
            "msg_send" => {
                let sent = event["sent"].as_u64().unwrap_or(0);
                let arrive = event["arrive"].as_u64().unwrap_or(0);
                if sent != arrive {
                    let from = self.ordinal(event["from"].as_str().unwrap_or_default(), &ctx)?;
                    let to = self.ordinal(event["to"].as_str().unwrap_or_default(), &ctx)?;
                    let id = event["id"].as_u64().unwrap_or(0);
                    // Re-key inside the flight's OWN glide beat: a
                    // touching neighbour beat must never steal the
                    // ball's end (the take rides its own arrive).
                    let keys = match self.warp.glide_for(sent) {
                        Some(own) => vec![
                            (self.warp.w_in_beat(own, sent), 0.0),
                            (self.warp.w_in_beat(own, arrive), 1.0),
                        ],
                        None => self.rekey(&[(sent, 0.0), (arrive, 1.0)]),
                    };
                    let first = keys.first().map(|(at, _)| *at).unwrap_or(at);
                    let last = keys.last().map(|(at, _)| *at).unwrap_or(at);
                    self.fact_rows.push(Row::Put {
                        at: first,
                        src_at: sent,
                        subject: format!("ball:{id}"),
                        draw: Draw::Ball { from, to },
                    });
                    self.fact_rows.push(Row::Move {
                        at: first,
                        src_at: sent,
                        subject: format!("ball:{id}"),
                        keys,
                    });
                    self.fact_rows.push(Row::Take {
                        at: last,
                        src_at: arrive,
                        subject: format!("ball:{id}"),
                    });
                }
            }
            // 5. msg_drop: the glyph is placed at its beat's start and
            //    taken at the hold's end (start + Θ + T + H), src_at the
            //    tape instant.
            "msg_drop" => {
                let from = self.ordinal(event["from"].as_str().unwrap_or_default(), &ctx)?;
                let to = self.ordinal(event["to"].as_str().unwrap_or_default(), &ctx)?;
                let id = event["id"].as_u64().unwrap_or(0);
                self.fact_rows.push(Row::Put {
                    at,
                    src_at: logical,
                    subject: format!("drop:{id}"),
                    draw: Draw::Drop { from, to },
                });
                let hold_end = at
                    .saturating_add(TIMEOUT_MS)
                    .saturating_add(BEAT_MS)
                    .saturating_add(HOLD_MS);
                self.fact_rows.push(Row::Take {
                    at: hold_end,
                    src_at: logical,
                    subject: format!("drop:{id}"),
                });
            }
            // 6. msg_recv: no row — the send's beat already scheduled
            //    the take (R3); the receive counts through the words.
            "msg_recv" => {}
            // 7. log_write: the cell is stamped; dedupe on change.
            "log_write" => {
                let hex = event["host"].as_str().unwrap_or_default().to_string();
                let slot = event["slot"].as_u64().unwrap_or(0) as u32;
                let view = event["view"].as_u64().unwrap_or(0) as u32;
                {
                    let server = self.server_for(&hex, "a log write", &ctx)?;
                    let committed = u64::from(slot) <= server.committed;
                    let applied = u64::from(slot) <= server.applied;
                    let want = Cell { view, tint: tint(view), committed, applied };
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
                    src_at: logical,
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
            // 8. journal_write: the host's own ledger — roster check
            //    only, no row.
            "journal_write" => {
                let hex = event["host"].as_str().unwrap_or_default().to_string();
                self.server_for(&hex, "a journal write", &ctx)?;
            }
            // 9. frontier: role, down, era, view + the extents that flip
            //    the cells.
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
                self.put_server(&hex, at, logical, &ctx)?;
                self.flip_cells(&hex, at, logical, &ctx)?;
            }
            // 10. commit: the commit point advances — cells flip solid.
            "commit" => {
                let hex = event["host"].as_str().unwrap_or_default().to_string();
                let committed = extent(&event["committed"], "committed", &ctx)?;
                {
                    let server = self.server_for(&hex, "a commit", &ctx)?;
                    server.committed = server.committed.max(committed);
                }
                self.flip_cells(&hex, at, logical, &ctx)?;
            }
            // 11. refuse: the named refusal speaks through the words.
            "refuse" => {
                let hex = event["host"].as_str().unwrap_or_default().to_string();
                let reason = event["reason"].as_str().unwrap_or_default().to_string();
                let server = self.server_for(&hex, "a refusal", &ctx)?;
                server.last_refusal = Some((logical as u32, reason));
            }
            // 12. fault: the server greys; the words caption follows at
            //     the beat (the timeout breath's caption covers it).
            "fault" => {
                let hex = event["host"].as_str().unwrap_or_default().to_string();
                {
                    let server = self.server_for(&hex, "a fault", &ctx)?;
                    server.down = true;
                }
                self.put_server(&hex, at, logical, &ctx)?;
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

/// The tint index: `view % 6`, translated out of the view arithmetic.
fn tint(view: u32) -> u32 {
    view.rem_euclid(6)
}

/// Logical (here: DISPLAY) ms as seconds with millisecond precision —
/// the status line's unit (`seconds` in `renderer.mjs`).
fn seconds(ms: u32) -> String {
    format!("{:.3}", f64::from(ms) / 1000.0)
}

/// A SPOKEN millisecond value: bounded to three decimals and trimmed
/// (`spokenMs` in `renderer.mjs`).
fn spoken_ms(value: u32) -> String {
    let bounded = format!("{:.3}", f64::from(value));
    bounded
        .trim_end_matches('0')
        .trim_end_matches('.')
        .to_string()
}

// ---------------------------------------------------------------------------
// The WASM seam: six exports mirroring the core's family (design 0.3),
// now with the threaded cursor: JSON bytes + display_from in, JSON bytes
// out. Stateless per call (I7 prime).

thread_local! {
    /// The named refusal awaiting `uvr_timeline_last_error` (I12):
    /// TAKEN on read, so the string is freed exactly once and a second
    /// read answers 0.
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

/// Where JS writes the input bytes: `len` bytes, borrowed until freed.
/// A `Box<[u8]>` — exact length, so the free reconstructs the same
/// shape it forgot (a `Vec` carries an unknown capacity; freeing by
/// `len` would be undefined behaviour).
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

/// One pure transform call with the threaded cursor: packed
/// `(out_ptr << 32) | out_len`; `0` means refused —
/// `uvr_timeline_last_error()` then names the record.
#[allow(unsafe_code)]
#[unsafe(no_mangle)]
pub extern "C" fn uvr_timeline_transform(in_ptr: u32, in_len: u32, display_from: u32) -> i64 {
    let slice = unsafe { std::slice::from_raw_parts(in_ptr as *const u8, in_len as usize) };
    let result = match std::str::from_utf8(slice) {
        Ok(input) => transform(input, display_from),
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
