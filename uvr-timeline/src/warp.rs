//! The content-driven time warp (design v3, R2; invariant I13): display
//! time accrues ONLY at beats, logic is instantaneous, dead logical time
//! collapses. `W` is constant on every maximal beat-window-free
//! interval, affine on each beat window onto that beat's footprint, and
//! every footprint is fixed at its anchor by the anchor's own data.
//!
//! Beat arithmetic, decided (v3 R2's calibration): GLIDE G = 400 display
//! ms of motion + T = 120 ms of tick-space (words speak once) = 520 per
//! exchange; TIMEOUT Θ = 300 ms of arc breath + T = 120 = 420, plus
//! DROP HOLD H = 200 for a `msg_drop` (the glyph holds, then its take at
//! the hold's end) = 620 total; a fault with no open drop window breathes
//! a timeout with no hold. Fleets merge on STRICT overlap (parallel
//! packets in the air at once); sequential hops touch and stay separate,
//! which is what makes 59 client rounds read as 150-250 beats.
//!
//! Landing law for instant facts: a fact inside a beat window maps
//! affine; a fact in the dead interval AFTER a beat lands at that beat's
//! window END (the worked example's cell at 400); a fact before the
//! first beat lands at `display_from`. Dead zones contribute zero
//! cursor movement — the collapse. Word captions speak once per beat in
//! the T slot, composed from every fact landing at or before the
//! window end (this is the role-words fix: the caption can never
//! disagree with a `put` it covers, because it is composed after them).
//! Display tick rows are furniture: filled at multiples of T strictly
//! inside each beat's occupied span, never in collapsed time (I4 prime).

use std::collections::BTreeSet;

/// GLIDE: one exchange's motion footprint, display ms.
pub const GLIDE_MS: u32 = 400;
/// TICK-SPACE: the display beat T — words speak once, and the display
/// tick grid lands on its multiples inside beats.
pub const BEAT_MS: u32 = 120;
/// TIMEOUT: one story wait's arc breath, display ms.
pub const TIMEOUT_MS: u32 = 300;
/// DROP HOLD: how long the drop glyph holds before its take, display ms.
pub const HOLD_MS: u32 = 200;

/// One beat: a logical window and the display span it consumes.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Beat {
    /// A glide: window `[lf, rf]` (closed right — the take at `arrive`
    /// belongs to the motion), affine onto `[start, start + GLIDE_MS]`,
    /// then the T jump; consumes `G + T`.
    Glide {
        /// The window's left edge (the fleet's earliest send).
        lf: u64,
        /// The window's right edge (the fleet's last arrive), inclusive.
        rf: u64,
        /// The display instant the window starts at.
        start: u32,
    },
    /// A timeout: window `[lf, rf)` affine onto
    /// `[start, start + TIMEOUT_MS]`, then T; a drop's timeout then
    /// consumes the hold as well (`hold`), so the drop's take lands at
    /// `start + Θ + T + H`. `rf` is the NEXT beat's left edge (or the
    /// slab's `logical_to`).
    Timeout {
        /// The wait's anchor instant (the drop or fault).
        lf: u64,
        /// The window's right edge: the next anchor (exclusive) or the
        /// slab's `logical_to`.
        rf: u64,
        /// The display instant the window starts at.
        start: u32,
        /// True for a `msg_drop`: the glyph's hold consumes H after T.
        hold: bool,
    },
}

impl Beat {
    /// The beat's left edge (sweep order).
    pub fn lf(&self) -> u64 {
        match self {
            Beat::Glide { lf, .. } => *lf,
            Beat::Timeout { lf, .. } => *lf,
        }
    }

    /// The beat's right edge: closed for a glide (the take rides it),
    /// exclusive for a timeout (the next anchor owns its own instant).
    pub fn contains(&self, x: u64) -> bool {
        match self {
            Beat::Glide { lf, rf, .. } => x >= *lf && x <= *rf,
            Beat::Timeout { lf, rf, .. } => x >= *lf && x < *rf,
        }
    }

    /// The affine window's length in logical ms (0-safe).
    pub fn window(&self) -> u64 {
        match self {
            Beat::Glide { lf, rf, .. } => rf - lf,
            Beat::Timeout { lf, rf, .. } => rf - lf,
        }
    }

    /// The display value at the window's end (where dead facts land).
    pub fn end_value(&self) -> u32 {
        match self {
            Beat::Glide { start, .. } => start + GLIDE_MS,
            Beat::Timeout { start, .. } => start + TIMEOUT_MS,
        }
    }

    /// The beat's start.
    pub fn start(&self) -> u32 {
        match self {
            Beat::Glide { start, .. } | Beat::Timeout { start, .. } => *start,
        }
    }

    /// The display cursor AFTER the beat is fully consumed (motion + T
    /// jump, plus the hold for a drop).
    pub fn consumes(&self) -> u32 {
        match self {
            Beat::Glide { .. } => GLIDE_MS + BEAT_MS,
            Beat::Timeout { hold, .. } => {
                TIMEOUT_MS + BEAT_MS + if *hold { HOLD_MS } else { 0 }
            }
        }
    }

    /// The affine part's length (glide motion / timeout breath).
    pub fn affine_len(&self) -> u32 {
        match self {
            Beat::Glide { .. } => GLIDE_MS,
            Beat::Timeout { .. } => TIMEOUT_MS,
        }
    }
}

/// One anchor before footprints are assigned: glide windows (already
/// fleet-merged) and point anchors (a `msg_drop` or a `fault`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Anchor {
    /// A fleet's merged logical window.
    Glide {
        /// The fleet's earliest send.
        lf: u64,
        /// The fleet's last arrive.
        rf: u64,
    },
    /// One story wait: `hold` is true for a `msg_drop` (the glyph beat).
    Wait {
        /// The anchoring fact's instant.
        at: u64,
        /// Whether the wait is a drop (the glyph beat consumes H too).
        hold: bool,
    },
}

impl Anchor {
    /// The anchor's left edge.
    pub fn lf(&self) -> u64 {
        match self {
            Anchor::Glide { lf, .. } => *lf,
            Anchor::Wait { at, .. } => *at,
        }
    }
}

/// Extracts and merges the beats of one slab: fleets on STRICT overlap,
/// waits anchored at their instant, a `fault` folded into an open drop
/// window (ONE timeout beat per story wait — the ticket's law), a lone
/// fault breathing the wait that precedes it. Windows and footprints use
/// only the anchor's own data and the next anchor's edge (I13: never
/// anything later than the next anchor; footprints never move).
///
/// `events` is the slab's tape facts in emission order; `slab_from` /
/// `slab_to` are the tape extent.
pub fn extract_beats(
    events: &[serde_json::Value],
    slab_from: u64,
    slab_to: u64,
    display_from: u32,
) -> Vec<Beat> {
    // 1. Glide anchors: msg_send windows (sent != arrive), fleet-merged
    //    on strict overlap (parallel packets only; touching hops stay
    //    separate — that is what 59 rounds read as 150-250 beats).
    let mut flights: Vec<(u64, u64)> = events
        .iter()
        .filter(|event| event["_type"] == "msg_send")
        .filter_map(|event| {
            let sent = event["sent"].as_u64()?;
            let arrive = event["arrive"].as_u64()?;
            (sent != arrive).then_some((sent, arrive))
        })
        .collect();
    flights.sort();
    let mut glides: Vec<(u64, u64)> = Vec::new();
    for (sent, arrive) in flights {
        match glides.last_mut() {
            Some((_, max_arrive)) if sent < *max_arrive => {
                if arrive > *max_arrive {
                    *max_arrive = arrive;
                }
            }
            _ => glides.push((sent, arrive)),
        }
    }

    // 2. Point anchors: every msg_drop and every fault.
    let mut points: Vec<(u64, bool)> = Vec::new(); // (at, is_drop)
    for event in events {
        match event["_type"].as_str() {
            Some("msg_drop") => {
                if let Some(at) = event["at"].as_u64() {
                    points.push((at, true));
                }
            }
            Some("fault") => {
                if let Some(at) = event["at"].as_u64() {
                    points.push((at, false));
                }
            }
            _ => {}
        }
    }

    // 3. The sweep: anchors in logical order; a fault inside an open
    //    drop window folds into it (one timeout beat per wait); a drop's
    //    window runs to the NEXT non-fault anchor (or the slab's end).
    let mut raw: Vec<Anchor> = glides
        .into_iter()
        .map(|(lf, rf)| Anchor::Glide { lf, rf })
        .chain(points.into_iter().map(|(at, is_drop)| Anchor::Wait {
            at,
            hold: is_drop,
        }))
        .collect();
    raw.sort_by_key(|anchor| anchor.lf());

    // Fold faults that sit inside a drop's wait: a drop's window end is
    // the next NON-FAULT anchor; faults between never open their own beat.
    let mut anchors: Vec<Anchor> = Vec::with_capacity(raw.len());
    let mut open_drop: Option<u64> = None; // the drop instant whose window is open
    for anchor in raw {
        match anchor {
            Anchor::Wait { at, hold: true } => {
                anchors.push(anchor);
                open_drop = Some(at);
            }
            Anchor::Wait { at, hold: false } => {
                // A fault: fold into an open drop window when inside it.
                let folded = matches!(open_drop, Some(drop_at) if at >= drop_at);
                if !folded {
                    anchors.push(anchor);
                }
            }
            Anchor::Glide { .. } => {
                anchors.push(anchor);
                open_drop = None;
            }
        }
    }

    // 4. Assign display windows and footprints, walking in order.
    let mut beats: Vec<Beat> = Vec::with_capacity(anchors.len());
    let mut cursor = display_from;
    let mut index = 0usize;
    while index < anchors.len() {
        let anchor = anchors[index];
        match anchor {
            Anchor::Glide { lf, rf } => {
                beats.push(Beat::Glide { lf, rf, start: cursor });
                cursor = cursor.saturating_add(GLIDE_MS + BEAT_MS);
                index += 1;
            }
            Anchor::Wait { at, hold } => {
                // The window runs to the next anchor (skipping folded
                // faults: find the next anchor AFTER this one — its own
                // left edge; a fold already removed interior faults).
                let rf = anchors
                    .get(index + 1)
                    .map(|next| next.lf())
                    .unwrap_or(slab_to)
                    .max(at + 1);
                beats.push(Beat::Timeout { lf: at, rf, start: cursor, hold });
                cursor = cursor.saturating_add(TIMEOUT_MS + BEAT_MS + if hold { HOLD_MS } else { 0 });
                index += 1;
            }
        }
    }
    let _ = slab_from;
    beats
}

/// The warp `W`: logical ms → display ms over the beat list, with the
/// landing law (inside affine; dead-after a beat at that beat's window
/// end; dead-before everything at `display_from`).
pub struct Warp {
    /// The cursor every call starts from (the threaded `display_from`).
    pub display_from: u32,
    /// The slab's beats, in logical order.
    pub beats: Vec<Beat>,
    /// The tape extent (for the envelope).
    pub logical_from: u64,
    /// The tape extent (for the envelope).
    pub logical_to: u64,
    /// The final cursor: the block's `display_to`.
    pub display_to: u32,
}

impl Warp {
    /// Builds the warp for one slab at one cursor (the seam's pure call,
    /// invariant I7 prime).
    pub fn new(
        events: &[serde_json::Value],
        logical_from: u64,
        logical_to: u64,
        display_from: u32,
    ) -> Warp {
        let beats = extract_beats(events, logical_from, logical_to, display_from);
        let display_to = beats
            .last()
            .map(|beat| beat.start().saturating_add(beat.consumes()))
            .unwrap_or(display_from);
        Warp { display_from, beats, logical_from, logical_to, display_to }
    }

    /// The glide beat a send OWNS: the LAST glide with `lf <= sent`
    /// whose window contains the send (touching beats resolve to the
    /// beat the send created), so a ball's keys and take are re-timed
    /// inside its OWN beat, never the neighbour's.
    pub fn glide_for(&self, sent: u64) -> Option<&Beat> {
        self.beats
            .iter()
            .rev()
            .find(|beat| matches!(beat, Beat::Glide { .. }) && beat.lf() <= sent && beat.contains(sent))
    }

    /// `W` evaluated INSIDE one given beat (affine; the glide's right
    /// edge lands exactly on `start + GLIDE_MS`).
    pub fn w_in_beat(&self, beat: &Beat, x: u64) -> u32 {
        let window = beat.window();
        if window == 0 {
            return beat.start();
        }
        let offset = x.saturating_sub(beat.lf());
        beat.start()
            .saturating_add((offset * u64::from(beat.affine_len()) / window) as u32)
    }

    /// `W(x)`: the landing law above.
    pub fn w(&self, x: u64) -> u32 {
        // Find the last beat whose left edge is <= x.
        let candidate = match self.beats.iter().rposition(|beat| beat.lf() <= x) {
            Some(index) => index,
            None => return self.display_from, // dead-before the first beat
        };
        let beat = &self.beats[candidate];
        if beat.contains(x) {
            let window = beat.window();
            if window == 0 {
                return beat.start();
            }
            let offset = x - beat.lf();
            let affine = (offset * u64::from(beat.affine_len()) / window) as u32;
            return beat.start().saturating_add(affine);
        }
        // Dead after this beat (before the next anchor): land at this
        // beat's window end — the worked example's cell at 400.
        beat.end_value()
    }

    /// True when `x` sits inside a beat's window (tick furniture and
    /// fact classification use this).
    pub fn in_beat(&self, x: u64) -> bool {
        self.beats.iter().any(|beat| beat.contains(x))
    }

    /// The display tick furniture: multiples of T strictly inside each
    /// beat's OCCUPIED span `(start, start + consumes)` (I4 prime:
    /// collapsed time cannot tick).
    pub fn grid_ticks(&self) -> BTreeSet<u32> {
        let mut ticks = BTreeSet::new();
        for beat in &self.beats {
            let start = beat.start();
            let end = start.saturating_add(beat.consumes());
            let mut grid = start.div_ceil(BEAT_MS).saturating_mul(BEAT_MS);
            if grid == start {
                grid = grid.saturating_add(BEAT_MS);
            }
            while grid < end {
                ticks.insert(grid);
                grid = grid.saturating_add(BEAT_MS);
            }
        }
        ticks
    }

    /// Where a beat's word caption speaks: the T slot at the window
    /// end's beat position — glide: `start + G + T`; timeout:
    /// `start + Θ + T` (the hold follows the words).
    pub fn caption_at(&self, beat: &Beat) -> u32 {
        match beat {
            Beat::Glide { start, .. } => start + GLIDE_MS + BEAT_MS,
            Beat::Timeout { start, .. } => start + TIMEOUT_MS + BEAT_MS,
        }
    }
}
