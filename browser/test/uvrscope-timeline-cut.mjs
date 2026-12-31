/**
 * The timeline fixture's cut command (design v2 §6): the ONE
 * pre-recorded timeline fixture, HAND-DESIGNED row by row — four row
 * kinds, six draw kinds, the worked example's rows verbatim (modulo
 * `seq`, which this fixture's own allocator assigns), a bounded-words
 * status line refreshed at UI moments, and the tick grid at the
 * measured 50 model-ms quantise step. No transformer runs here: until
 * the `uvr-timeline` crate lands, this script IS the transform's
 * published face for the front end's conformance fixture (I9's
 * byte-reproduction is the crate's golden to pin at the merge; this
 * command pins THIS file's bytes).
 *
 * Stdout is the JSON array of `timeline-block` envelopes, logs go to
 * stderr, so the one command that produces the committed fixture is a
 * plain redirect:
 *
 *     bun browser/test/uvrscope-timeline-cut.mjs \
 *       > browser/web/uvrscope/fixtures/timeline-fixture-uvr-default.json
 */
import { readTimelineBlocks } from "../web/uvrscope/timeline-contract.mjs";

/** The three blocks' windows — the tape fixture's windows (contiguous). */
const WINDOWS = [
  { index: 0, from: 0, to: 10_000 },
  { index: 1, from: 10_000, to: 20_000 },
  { index: 2, from: 20_000, to: 30_000 },
];

/** The tick grid: the measured quantise step (design §3.3). */
const TICK_STEP_MS = 50;

/** The lead window spoken everywhere: the measured timeout window. */
const LEAD_WINDOW_MS = 2_500;

/** The three nodes: ordinals and worded labels (status never by colour). */
const NODES = [
  { node: 1, label: "n1 primary", role: "primary" },
  { node: 2, label: "n2 follower", role: "follower" },
  { node: 3, label: "n3 follower", role: "follower" },
];

/**
 * A spoken millisecond value: bounded to three decimals, trimmed —
 * the T0 law, applied where the fixture authors its words.
 *
 * @param {number} value
 * @returns {string}
 */
function spokenMs(value) {
  const bounded = Math.max(0, value).toFixed(3);
  return bounded.includes(".") ? bounded.replace(/0+$/, "").replace(/\.$/, "") : bounded;
}

/**
 * The spoken status line for one UI moment — READY FORMATTED (design
 * §2: Rust will own this at the merge; the shape is pinned here).
 *
 * @param {number} at
 * @param {number} view the current view index
 * @param {number} lead1 n1's lead at this instant
 * @param {boolean} n3Down
 * @returns {string}
 */
function wordsAt(at, view, lead1, n3Down) {
  const phase = "playing";
  const n3Label = n3Down ? "n3 follower (faulted)" : "n3 follower";
  return (
    `${phase} · playhead ${(at / 1000).toFixed(3)} s of 0.000–30.000 s buffered` +
    ` · n1 primary view ${String(view)} era 0 · n2 follower view ${String(view)} era 0` +
    ` · ${n3Label} view ${String(view)} era 0` +
    ` · n1 lead ${spokenMs(lead1)} ms of window ${String(LEAD_WINDOW_MS)} ms`
  );
}

/**
 * Builds one block's rows in emission order; `seq` is assigned after
 * the stable `(at, ...)` sort.
 *
 * @param {{ index: number, from: number, to: number }} window
 * @returns {Array<Record<string, unknown>>}
 */
function blockRows(window) {
  /** @type {Array<Record<string, unknown>>} */
  const rows = [];
  const view = window.index;

  // --- the roster's complete draw state at the window's head ---
  if (window.index === 0) {
    for (const entry of NODES) {
      rows.push({
        _type: "put", at: 0, subject: `server:${String(entry.node)}`,
        draw: { kind: "server", node: entry.node, label: entry.label, role: entry.role, down: false, view: 0, tint: 0 },
      });
      rows.push({ _type: "put", at: 0, subject: `lead:${String(entry.node)}`, draw: { kind: "lead", node: entry.node, window: LEAD_WINDOW_MS } });
    }
    rows.push({ _type: "put", at: 0, subject: "words", draw: { kind: "words", text: wordsAt(0, 0, 100, false) } });
  } else {
    // The state step: each block's head re-puts the roster at the new
    // view (epoch identity through the tint index).
    const n3Down = window.index === 2;
    for (const entry of NODES) {
      rows.push({
        _type: "put", at: window.from, subject: `server:${String(entry.node)}`,
        draw: {
          kind: "server", node: entry.node, label: entry.label, role: entry.role,
          down: entry.node === 3 ? n3Down : false, view, tint: view % 6,
        },
      });
    }
    rows.push({ _type: "put", at: window.from, subject: "words", draw: { kind: "words", text: wordsAt(window.from, view, 100, n3Down) } });
  }

  // --- lead drains: a sawtooth of moves (1 -> 0 over 100 model-ms,
  //     each node with its own phase; the arc's motion) ---
  const phase = [0, 37, 71];
  for (const entry of NODES) {
    const start = window.from + phase[entry.node - 1];
    for (let c = start; c < window.to; c += 100) {
      rows.push({
        _type: "move", at: c, subject: `lead:${String(entry.node)}`,
        keys: [{ at: c, v: 1 }, { at: Math.min(c + 100, window.to + 100), v: 0 }],
      });
    }
  }

  // --- message flights: put + linear move + take (the worked example
  //     is emitted verbatim in block 0 at its own instants) ---
  /** @type {Array<{ id: number, from: number, to: number, sent: number, arrive: number, kind: "worked" | "intermediate" | "plain" }>} */
  const flights = [];
  if (window.index === 0) {
    // The worked example, verbatim (design §2.1), plus its neighbour.
    flights.push({ id: 41, from: 1, to: 2, sent: 5_712, arrive: 5_719, kind: "worked" });
    flights.push({ id: 42, from: 1, to: 3, sent: 5_712, arrive: 5_717, kind: "intermediate" });
  }
  let nextId = window.index === 0 ? 1 : 100 + window.index * 100;
  for (let t = window.from + 125; t < window.to; t += 500) {
    if (window.index === 0 && t >= 5_500 && t <= 5_800) continue; // keep the worked example clean
    const from = 1 + (nextId % 2);
    const to = from === 1 ? 2 + (nextId % 2) : 1;
    flights.push({ id: nextId, from, to, sent: t, arrive: t + 7 + (nextId % 6), kind: "plain" });
    nextId += 1;
  }
  for (const flight of flights) {
    rows.push({ _type: "put", at: flight.sent, subject: `ball:${String(flight.id)}`, draw: { kind: "ball", from: flight.from, to: flight.to } });
    if (flight.kind === "intermediate") {
      // The intermediate-keys capability, verbatim from design §2.1.
      rows.push({
        _type: "move", at: flight.sent, subject: `ball:${String(flight.id)}`,
        keys: [{ at: flight.sent, v: 0 }, { at: flight.sent + 3, v: 0.43 }, { at: flight.sent + 5, v: 0.78 }, { at: flight.arrive, v: 1 }],
      });
    } else {
      rows.push({
        _type: "move", at: flight.sent, subject: `ball:${String(flight.id)}`,
        keys: [{ at: flight.sent, v: 0 }, { at: flight.arrive, v: 1 }],
      });
    }
    rows.push({ _type: "take", at: flight.arrive, subject: `ball:${String(flight.id)}` });
  }

  // --- log cells: put per write; the worked example's cell lands at
  //     its own instant, and its commit flip is a re-put later (the
  //     upsert's identity law) ---
  if (window.index === 0) {
    for (let slot = 1; slot <= 6; slot += 1) {
      rows.push({
        _type: "put", at: 500 + slot * 400, subject: `cell:1:${String(slot)}`,
        draw: { kind: "cell", node: 1, slot, view: 0, tint: 0, committed: slot <= 3, applied: slot <= 2 },
      });
      rows.push({
        _type: "put", at: 600 + slot * 400, subject: `cell:2:${String(slot)}`,
        draw: { kind: "cell", node: 2, slot, view: 0, tint: 0, committed: slot <= 3, applied: slot <= 2 },
      });
    }
    // The worked example's cell row, verbatim at 5 720 …
    rows.push({
      _type: "put", at: 5_720, subject: "cell:2:7",
      draw: { kind: "cell", node: 2, slot: 7, view: 1, tint: 1, committed: false, applied: false },
    });
    // … and its commit flip as a re-put (same subject, new state).
    rows.push({
      _type: "put", at: 6_000, subject: "cell:2:7",
      draw: { kind: "cell", node: 2, slot: 7, view: 1, tint: 1, committed: true, applied: false },
    });
    rows.push({
      _type: "put", at: 7_500, subject: "cell:2:7",
      draw: { kind: "cell", node: 2, slot: 7, view: 1, tint: 1, committed: true, applied: true },
    });
  } else {
    for (let slot = 8; slot <= 13; slot += 1) {
      rows.push({
        _type: "put", at: window.from + (slot - 7) * 400, subject: `cell:2:${String(slot)}`,
        draw: { kind: "cell", node: 2, slot, view, tint: view % 6, committed: slot <= 10, applied: slot <= 9 },
      });
    }
  }

  // --- a drop glyph held for one window, then taken (the hold policy
  //     becomes a tested Rust constant at the merge) ---
  const dropAt = window.from + 7_000;
  rows.push({ _type: "put", at: dropAt, subject: `drop:${String(9 + window.index)}`, draw: { kind: "drop", from: 2, to: 3 } });
  rows.push({ _type: "take", at: dropAt + LEAD_WINDOW_MS, subject: `drop:${String(9 + window.index)}` });

  // --- UI ticks on the measured grid, and words refreshed every
  //     500 model-ms at those moments (I4: ticks change nothing) ---
  for (let t = window.from; t < window.to; t += TICK_STEP_MS) {
    rows.push({ _type: "tick", at: t });
    if (t % 500 === 0) {
      const lead = ((t % 100) + 1) * 10;
      rows.push({
        _type: "put", at: t, subject: "words",
        draw: { kind: "words", text: wordsAt(t, view, lead, window.index === 2) },
      });
    }
  }

  return rows;
}

/**
 * Builds the whole fixture: blocks in order, rows stably sorted by
 * `at`, `seq` assigned globally and contiguously, then
 * first_seq/last_seq stamped (the tape fixture's seam law).
 *
 * @returns {unknown[]}
 */
export function buildTimelineFixture() {
  let seq = 0;
  return WINDOWS.map((window) => {
    const rows = blockRows(window)
      .map((row) => (
        row._type === "tick"
          ? row
          : { src_at: /** @type {number} */ (row.at), ...row }
      ))
      .sort((left, right) => /** @type {{ at: number }} */ (left).at - /** @type {{ at: number }} */ (right).at);
    rows.forEach((row, position) => {
      row.seq = seq + position + 1;
    });
    const firstSeq = seq + 1;
    seq += rows.length;
    const lastRow = rows[rows.length - 1];
    return {
      contract: "timeline/2",
      index: window.index,
      // The legacy rendering corpus is UNWARPED: its `at` never moved,
      // so logical and display coordinates coincide (the story fixture
      // and the real seam carry genuinely warped pairs).
      logical_from: window.from,
      logical_to: window.to,
      display_from: window.from,
      display_to: window.to,
      first_seq: firstSeq,
      last_seq: seq,
      rows,
    };
  });
}

// The command-line entry (nothing imports this script): validate
// through the local perimeter before printing — it cannot emit a file
// the loader would refuse.
const blocks = buildTimelineFixture();
const checked = readTimelineBlocks(blocks);
const rowCount = checked.reduce((total, block) => total + block.rows.length, 0);
console.error(`timeline fixture: ${String(checked.length)} blocks, ${String(rowCount)} rows`);
console.log(JSON.stringify(blocks, null, 1));
