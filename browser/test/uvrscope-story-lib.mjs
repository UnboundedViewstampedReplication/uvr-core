/**
 * The STORY fixture's library (design v3, R2/R4 — the
 * content-driven time warp, MOCKED side): the beat constants, the
 * hand-authored story cut, and `refuseStoryFixture` — the fail-closed
 * check the cut runs BEFORE it prints (R4: "a thin story can never
 * ship silently again").
 *
 * The story is authored on the DISPLAY axis exactly as the warp would
 * emit it: `at` in display ms, every display instant inside a beat
 * (nothing dead occupies screen time), `src_at` carrying an invented
 * tape instant for traceability (the crate lane's real warp + story
 * tape replace this hand cut at the orchestrator's merge round; the
 * shape and the check do not change). Footprints: G = 400 glide,
 * T = 120 tick-space beat (the display tick grid), Θ = 300 timeout
 * breath, H = 200 drop hold — one plain exchange beat is G + T = 520
 * display ms.
 *
 * The opening, inside the first 15 display seconds (R4): S1 three-plus
 * exchange volleys with cells filling, S2 the drop at
 * `STORY_DROP_AT` — hold H, breath Θ + T, timer fire — then the
 * election volley at `STORY_ELECTION_AT` (view 0 → 1, tint change, vote
 * balls), S3 recovery with the commit cascade at `STORY_CASCADE_AT`
 * (a cell flipping committed, then applied).
 */

/** The warp's calibration (design v3, R2): one retune re-pins the goldens. */
export const STORY_BEATS = Object.freeze({
  glideMs: 400,
  tickMs: 120,
  timeoutMs: 300,
  dropHoldMs: 200,
});

/** One plain exchange beat: glide + tick-space beat. */
export const STORY_BEAT_MS = STORY_BEATS.glideMs + STORY_BEATS.tickMs; // 520

/** The story block target display span (R3): about 20 exchanges a block. */
export const STORY_BLOCK_MS = 10_000;

/** The opening window every story beat must appear inside (R4). */
export const STORY_OPENING_MS = 15_000;

/** The density window (R4): floors per 10 display seconds. */
export const STORY_DENSITY_WINDOW_MS = 10_000;

/** The fail-closed floors (R4). */
export const STORY_MIN_VOLLEYS = 3;
export const STORY_MIN_FLIGHT_BEATS = 12;
export const STORY_MIN_FACT_GROUPS = 15;

/** The whole tape's display-span budget, re-pinned with the fixture (R4). */
export const STORY_SPAN_BUDGET_MS = 135_000;

/** The authored story's named instants (the goldens' homes). */
export const STORY_DROP_AT = 3_120; // drop beat: hold 3120-3320, breath 3320-3620, tick beat to 3740
export const STORY_ELECTION_AT = 3_740; // the vote volley (view 0 -> 1)
export const STORY_CASCADE_AT = 4_660; // the commit cascade's flip instant

/** The golden frames, at DISPLAY playheads (R4). */
export const STORY_GOLDEN_MS = [200, 3_220, 3_470, 3_740, 4_660];

/** How many exchange beats the tail runs to (span ≈ 29.2 s, inside budget). */
const STORY_PLAIN_BEATS = 57;

/** The three nodes, as the renderer's ordinals. */
const NODES = [1, 2, 3];

/**
 * A spoken millisecond: bounded, trimmed (the T0 law, wherever words
 * are authored).
 *
 * @param {number} value
 * @returns {string}
 */
function spoken(value) {
  const bounded = Math.max(0, value).toFixed(3);
  return bounded.includes(".") ? bounded.replace(/0+$/, "").replace(/\.$/, "") : bounded;
}

/**
 * The spoken status line at one beat boundary — READY FORMATTED, with
 * the tape instant shown as the fact's stamp (`src_at` never drives
 * pacing; it is spoken as provenance).
 *
 * @param {number} displayAt
 * @param {number} srcAt
 * @param {number} view the current view index
 * @param {boolean} n2Primary
 * @param {string} [extra]
 * @returns {string}
 */
function words(displayAt, srcAt, view, n2Primary, extra) {
  const lead2 = `${String((displayAt % 120) + 8)} ms`;
  const base =
    `playing · playhead ${spoken(displayAt / 1000)} s of 0.000–29.740 s buffered`
    + ` · n1 ${n2Primary ? "follower" : "primary"} view ${String(view)} era 1`
    + ` · n2 ${n2Primary ? "primary" : "follower"} view ${String(view)} era 1`
    + ` · n3 follower view ${String(view)} era 1`
    + ` · n2 lead ${lead2} of window ${String(STORY_BEATS.timeoutMs)} ms`
    + ` · tape ${String(srcAt)} ms`;
  return extra === undefined ? base : `${base} · ${extra}`;
}

/**
 * Builds the whole story: beats walked on a sequential display cursor
 * (every instant belongs to a beat — dead logical time collapsed to
 * nothing), rows sorted stably by display `at`, `seq` assigned
 * globally, blocks cut at BEAT ends near the 10 000-ms target
 * (beat-complete: a beat's motion never straddles a boundary), the
 * four-coordinate envelope stamped, and `refuseStoryFixture` run by
 * the CUT before anything prints.
 *
 * @returns {Array<import("../web/uvrscope/timeline-contract.mjs").TimelineBlockV3>}
 */
export function buildStoryFixture() {
  /** @type {Array<Record<string, unknown>>} */
  const rows = [];
  /** @type {Record<number, number>} */
  let slotCounter = { 1: 0, 2: 0, 3: 0 };

  /** The display beat windows, for the tick grid (R2: ticks at multiples of T inside beats). */
  /** @type {Array<{ start: number, end: number }>} */
  const beats = [];

  /**
   * The opening's roster and arcs at display zero (instant facts).
   */
  const initialLogical = 500;
  for (const node of NODES) {
    rows.push({
      _type: "put", at: 0, seq: 0, src_at: initialLogical, subject: `server:${String(node)}`,
      draw: {
        kind: "server", node,
        label: node === 1 ? "n1 primary" : `n${String(node)} follower`,
        role: node === 1 ? "primary" : "follower",
        down: false, view: 0, tint: 0,
      },
    });
    rows.push({
      _type: "put", at: 0, seq: 0, src_at: initialLogical, subject: `lead:${String(node)}`,
      draw: { kind: "lead", node, window: STORY_BEATS.timeoutMs },
    });
  }
  rows.push({
    _type: "put", at: 0, seq: 0, src_at: initialLogical, subject: "words",
    draw: { kind: "words", text: words(0, initialLogical, 0, false, "story opens") },
  });

  let cursor = 0;
  let beatIndex = 0;
  let ballId = 1_000;

  /**
   * One plain exchange beat: volley out over G, instant facts at G,
   * tick-space beat T.
   *
   * @param {number} view the current view index for the beat's cells
   * @param {[number, number] | undefined} cascade an optional [node, slot] commit cascade landing at STORY_CASCADE_AT
   * @returns {void}
   */
  const plainBeat = (view, cascade) => {
    const start = cursor;
    const logical = 600 + beatIndex * 508; // the tape's client-round spacing, invented per beat
    const flightLogical = logical + 8;
    // The volley: two balls (a fleet shares the beat), rim to rim over G.
    const pairs = [[1, 2], [1, 3]];
    for (const [from, to] of pairs) {
      ballId += 1;
      rows.push({ _type: "put", at: start, seq: 0, src_at: logical, subject: `ball:${String(ballId)}`, draw: { kind: "ball", from, to } });
      rows.push({
        _type: "move", at: start, seq: 0, src_at: logical, subject: `ball:${String(ballId)}`,
        keys: [{ at: start, v: 0 }, { at: start + STORY_BEATS.glideMs, v: 1 }],
      });
      rows.push({ _type: "take", at: start + STORY_BEATS.glideMs, seq: 0, src_at: flightLogical, subject: `ball:${String(ballId)}` });
    }
    // The countdown drains across the glide, then re-arms (arc lives).
    for (const node of NODES) {
      rows.push({
        _type: "move", at: start, seq: 0, src_at: logical, subject: `lead:${String(node)}`,
        keys: [{ at: start, v: 1 }, { at: start + STORY_BEATS.glideMs, v: 0 }],
      });
    }
    // Instant facts at the glide's end: a cell fills (S1's log writes).
    const node = (beatIndex % 3) + 1;
    slotCounter[node] += 1;
    const slot = slotCounter[node];
    rows.push({
      _type: "put", at: start + STORY_BEATS.glideMs, seq: 0, src_at: logical + 12, subject: `cell:${String(node)}:${String(slot)}`,
      draw: {
        kind: "cell", node, slot, view, tint: view % 6,
        committed: slot % 3 === 0, applied: slot % 5 === 0,
      },
    });
    if (cascade !== undefined) {
      // S3's commit cascade: the cell flips committed, then applied.
      const [flipNode, flipSlot] = cascade;
      rows.push({
        _type: "put", at: STORY_CASCADE_AT, seq: 0, src_at: logical + 12, subject: `cell:${String(flipNode)}:${String(flipSlot)}`,
        draw: { kind: "cell", node: flipNode, slot: flipSlot, view, tint: view % 6, committed: true, applied: false },
      });
      rows.push({
        _type: "put", at: STORY_CASCADE_AT + STORY_BEAT_MS, seq: 0, src_at: logical + 24, subject: `cell:${String(flipNode)}:${String(flipSlot)}`,
        draw: { kind: "cell", node: flipNode, slot: flipSlot, view, tint: view % 6, committed: true, applied: true },
      });
    }
    cursor += STORY_BEAT_MS;
    beats.push({ start, end: cursor });
    rows.push({
      _type: "put", at: cursor, seq: 0, src_at: logical + 12, subject: "words",
      draw: { kind: "words", text: words(cursor, logical + 12, view, view === 1) },
    });
    beatIndex += 1;
  };

  // --- S1: three-plus exchange volleys before the drop ---
  for (let k = 0; k < 6; k += 1) {
    plainBeat(0, undefined);
  }

  // --- S2: the drop, its hold (H), the timer's breath (Theta + T),
  //     then the election volley (view 0 -> 1, tint change, votes). ---
  const dropAt = cursor; // STORY_DROP_AT by construction (6 * 520 = 3120)
  const faultLogical = 4_100;
  rows.push({ _type: "put", at: dropAt, seq: 0, src_at: faultLogical, subject: "drop:9", draw: { kind: "drop", from: 2, to: 3 } });
  rows.push({ _type: "take", at: dropAt + STORY_BEATS.dropHoldMs, seq: 0, src_at: faultLogical, subject: "drop:9" });
  // The countdown breathes: Theta = 300 ms of arc, compressed to keys.
  rows.push({
    _type: "move", at: dropAt + STORY_BEATS.dropHoldMs, seq: 0, src_at: faultLogical, subject: "lead:2",
    keys: [
      { at: dropAt + STORY_BEATS.dropHoldMs, v: 1 },
      { at: dropAt + STORY_BEATS.dropHoldMs + 150, v: 0.5 },
      { at: dropAt + STORY_BEATS.timeoutMs + STORY_BEATS.dropHoldMs, v: 0 },
    ],
  });
  const specialEnd = dropAt + STORY_BEATS.dropHoldMs + STORY_BEATS.timeoutMs + STORY_BEATS.tickMs; // +620
  beats.push({ start: dropAt, end: specialEnd });
  rows.push({
    _type: "put", at: specialEnd, seq: 0, src_at: faultLogical + 12, subject: "words",
    draw: { kind: "words", text: words(specialEnd, faultLogical + 12, 0, false, "n2 timeout fired") },
  });
  cursor = specialEnd; // 3_740
  beatIndex += 1;

  // The election volley AT the cursor (the golden's home).
  const electionAt = cursor;
  for (const node of NODES) {
    rows.push({
      _type: "put", at: electionAt, seq: 0, src_at: faultLogical + 24, subject: `server:${String(node)}`,
      draw: {
        kind: "server", node,
        label: node === 2 ? "n2 primary" : `n${String(node)} follower`,
        role: node === 2 ? "primary" : "follower",
        down: false, view: 1, tint: 1,
      },
    });
  }
  // vote balls share the beat (FLEET), then recovery: plain beats at view 1.
  const votePairs = [[2, 1], [2, 3]];
  for (const [from, to] of votePairs) {
    ballId += 1;
    rows.push({ _type: "put", at: electionAt, seq: 0, src_at: faultLogical + 24, subject: `ball:${String(ballId)}`, draw: { kind: "ball", from, to } });
    rows.push({
      _type: "move", at: electionAt, seq: 0, src_at: faultLogical + 24, subject: `ball:${String(ballId)}`,
      keys: [{ at: electionAt, v: 0 }, { at: electionAt + STORY_BEATS.glideMs, v: 1 }],
    });
    rows.push({ _type: "take", at: electionAt + STORY_BEATS.glideMs, seq: 0, src_at: faultLogical + 32, subject: `ball:${String(ballId)}` });
  }
  for (const node of NODES) {
    rows.push({
      _type: "move", at: electionAt, seq: 0, src_at: faultLogical + 24, subject: `lead:${String(node)}`,
      keys: [{ at: electionAt, v: 1 }, { at: electionAt + STORY_BEATS.glideMs, v: 0 }],
    });
  }
  slotCounter[2] += 1;
  rows.push({
    _type: "put", at: electionAt + STORY_BEATS.glideMs, seq: 0, src_at: faultLogical + 36, subject: `cell:2:${String(slotCounter[2])}`,
    draw: { kind: "cell", node: 2, slot: slotCounter[2], view: 1, tint: 1, committed: true, applied: false },
  });
  cursor += STORY_BEAT_MS;
  beats.push({ start: electionAt, end: cursor });
  rows.push({
    _type: "put", at: cursor, seq: 0, src_at: faultLogical + 36, subject: "words",
    draw: { kind: "words", text: words(cursor, faultLogical + 36, 1, true, "view change: n2 stands") },
  });
  beatIndex += 1;

  // --- S3 onward: recovery volleys at view 1; the cascade flips land
  //     on the beat whose instant is STORY_CASCADE_AT (4 660). ---
  let cascadeArmed = true;
  while (cursor < STORY_PLAIN_BEATS * STORY_BEAT_MS) {
    const atInstant = cursor + STORY_BEATS.glideMs;
    if (cascadeArmed && atInstant >= STORY_CASCADE_AT) {
      plainBeat(1, [2, 1]);
      cascadeArmed = false;
    } else {
      plainBeat(1, undefined);
    }
  }

  // The display tick grid: every multiple of T (R2/I4 prime).
  const span = cursor;
  for (let t = STORY_BEATS.tickMs; t < span; t += STORY_BEATS.tickMs) {
    rows.push({ _type: "tick", at: t });
  }

  // Stable sort by display instant, then stamp seq globally.
  rows.sort((left, right) => /** @type {{ at: number }} */ (left).at - /** @type {{ at: number }} */ (right).at);
  rows.forEach((row, index) => {
    row.seq = index + 1;
  });

  // Beat-complete block cuts near the 10 000-ms target: walk beat ends.
  /** @type {number[]} */
  const cuts = [0];
  for (const beat of beats) {
    if (beat.end >= cuts.length * STORY_BLOCK_MS && cuts.length < 3) {
      cuts.push(beat.end);
    }
  }
  cuts.push(span);
  // The final row sits exactly at `span` (the last words): the last
  // block includes its closing instant.
  /** @type {Array<{ index: number, from: number, to: number }>} */
  const windows = [];
  for (let index = 0; index + 1 < cuts.length; index += 1) {
    const from = cuts[index] ?? 0;
    const to = cuts[index + 1] ?? span;
    if (to > from) {
      windows.push({ index: windows.length, from, to });
    }
  }

  return windows.map((window) => {
    const isLast = window.index === windows.length - 1;
    const blockRows = rows.filter((row) => {
      const at = /** @type {{ at: number }} */ (row).at;
      return at >= window.from && (isLast ? at <= window.to : at < window.to);
    });
    const sources = blockRows
      .map((row) => /** @type {{ src_at?: number }} */ (row).src_at)
      .filter((value) => typeof value === "number");
    const logicalFrom = sources.length > 0 ? Math.min(...sources) : 0;
    const logicalTo = sources.length > 0 ? Math.max(...sources) : 0;
    const firstRow = /** @type {{ seq?: number }} */ (blockRows[0] ?? {});
    const lastRow = /** @type {{ seq?: number }} */ (blockRows[blockRows.length - 1] ?? {});
    return {
      contract: "timeline/2",
      index: window.index,
      logical_from: logicalFrom,
      logical_to: logicalTo,
      display_from: window.from,
      display_to: window.to,
      first_seq: typeof firstRow.seq === "number" ? firstRow.seq : 1,
      last_seq: typeof lastRow.seq === "number" ? lastRow.seq : 1,
      rows: blockRows,
    };
  });
}

/**
 * THE FAIL-CLOSED STORY CHECK (design v3, R4): every named beat must
 * exist inside the opening, the density floors must hold, the display
 * span must sit inside its pinned budget, and every row/draw kind must
 * be present. Each violation throws with the missing thing IN THE
 * MESSAGE — the cut never prints a thin story, and the battery proves
 * each refusal by name.
 *
 * @param {Array<{ rows: unknown[], display_from: number, display_to: number }>} blocks
 * @returns {void} nothing when the story ships
 */
export function refuseStoryFixture(blocks) {
  const rows = blocks.flatMap((block) => block.rows);
  /** @type {Array<Record<string, unknown>>} */
  const typed = /** @type {any} */ (rows);

  // 1. Exchange volleys in the opening: distinct ball-put instants.
  const volleys = new Set();
  for (const row of typed) {
    const draw = /** @type {{ kind?: string } | undefined} */ (row.draw);
    if (row._type === "put" && draw?.kind === "ball" && /** @type {number} */ (row.at) < STORY_OPENING_MS) {
      volleys.add(row.at);
    }
  }
  if (volleys.size < STORY_MIN_VOLLEYS) {
    throw new Error(
      `story check: only ${String(volleys.size)} exchange volleys in the first ${String(STORY_OPENING_MS)} display ms (need ${String(STORY_MIN_VOLLEYS)})`,
    );
  }

  // 2. The drop: a drop subject put with its take exactly H later.
  const dropPuts = typed.filter((row) => row._type === "put" && typeof row.subject === "string" && row.subject.startsWith("drop:"));
  const hasDrop = dropPuts.some((put) =>
    typed.some((row) =>
      row._type === "take" && row.subject === put.subject
      && /** @type {number} */ (row.at) === /** @type {number} */ (put.at) + STORY_BEATS.dropHoldMs));
  if (!hasDrop || dropPuts.every((row) => /** @type {number} */ (row.at) >= STORY_OPENING_MS)) {
    throw new Error(`story check: no drop in the first ${String(STORY_OPENING_MS)} display ms`);
  }

  // 3. The timeout fire: a lead move spanning exactly Theta (the breath).
  const hasTimeout = typed.some((row) => {
    if (row._type !== "move" || typeof row.subject !== "string" || !row.subject.startsWith("lead:")) {
      return false;
    }
    const keys = /** @type {Array<{ at: number }> } */ (row.keys ?? []);
    if (keys.length < 2) {
      return false;
    }
    const first = keys[0];
    const last = keys[keys.length - 1];
    if (first === undefined || last === undefined) {
      return false;
    }
    return last.at - first.at === STORY_BEATS.timeoutMs && first.at < STORY_OPENING_MS;
  });
  if (!hasTimeout) {
    throw new Error(`story check: no timeout fire in the first ${String(STORY_OPENING_MS)} display ms`);
  }

  // 4. The election: a server put that raises the view (the tint change).
  const hasElection = typed.some((row) => {
    const draw = /** @type {{ kind?: string, view?: number } | undefined} */ (row.draw);
    return row._type === "put" && draw?.kind === "server" && typeof draw.view === "number" && draw.view > 0
      && /** @type {number} */ (row.at) < STORY_OPENING_MS;
  });
  if (!hasElection) {
    throw new Error(`story check: no election or view change in the first ${String(STORY_OPENING_MS)} display ms`);
  }

  // 5. The commit cascade: a cell re-put that flips committed to true.
  const cellStates = new Map();
  let hasCascade = false;
  for (const row of typed) {
    const draw = /** @type {{ kind?: string, committed?: boolean } | undefined} */ (row.draw);
    if (row._type !== "put" || draw?.kind !== "cell" || typeof row.subject !== "string") {
      continue;
    }
    const was = cellStates.get(row.subject);
    if (was === false && draw.committed === true && /** @type {number} */ (row.at) < STORY_OPENING_MS) {
      hasCascade = true;
    }
    cellStates.set(row.subject, draw.committed ?? false);
  }
  if (!hasCascade) {
    throw new Error(`story check: no commit cascade in the first ${String(STORY_OPENING_MS)} display ms`);
  }

  // 6+7. Density floors (order matters: groups before flights so each
  // refusal names its own floor).
  const openingGroups = new Set(
    typed
      .filter((row) => row._type !== "tick" && /** @type {number} */ (row.at) < STORY_DENSITY_WINDOW_MS)
      .map((row) => /** @type {number} */ (row.at)),
  );
  if (openingGroups.size < STORY_MIN_FACT_GROUPS) {
    throw new Error(
      `story check: only ${String(openingGroups.size)} fact-row groups in the first ${String(STORY_DENSITY_WINDOW_MS)} display ms (need ${String(STORY_MIN_FACT_GROUPS)})`,
    );
  }
  const flightBeats = new Set(
    typed
      .filter((row) => {
        const draw = /** @type {{ kind?: string } | undefined} */ (row.draw);
        return row._type === "put" && draw?.kind === "ball"
          && /** @type {number} */ (row.at) < STORY_DENSITY_WINDOW_MS;
      })
      .map((row) => /** @type {number} */ (row.at)),
  );
  if (flightBeats.size < STORY_MIN_FLIGHT_BEATS) {
    throw new Error(
      `story check: only ${String(flightBeats.size)} flight beats in the first ${String(STORY_DENSITY_WINDOW_MS)} display ms (need ${String(STORY_MIN_FLIGHT_BEATS)})`,
    );
  }

  // 8. The span budget.
  const displayFrom = Math.min(...blocks.map((block) => block.display_from));
  const displayTo = Math.max(...blocks.map((block) => block.display_to));
  const spanMs = displayTo - displayFrom;
  if (spanMs > STORY_SPAN_BUDGET_MS) {
    throw new Error(
      `story check: display span ${String(spanMs)} ms exceeds the ${String(STORY_SPAN_BUDGET_MS)} ms budget`,
    );
  }

  // 9. Coverage: four row kinds, six draw kinds (checked LAST so the
  // beat refusals above always name their beat first).
  const kinds = new Set(typed.map((row) => String(row._type)));
  const missingKinds = ["tick", "put", "take", "move"].filter((kind) => !kinds.has(kind));
  /** @type {Set<string>} */
  const draws = new Set();
  for (const row of typed) {
    if (row._type !== "put") {
      continue;
    }
    const draw = row.draw;
    if (draw !== null && typeof draw === "object" && "kind" in draw && typeof /** @type {{ kind: unknown }} */ (draw).kind === "string") {
      draws.add(String(/** @type {{ kind: unknown }} */ (draw).kind));
    }
  }
  const missingDraws = ["server", "lead", "ball", "drop", "cell", "words"].filter((kind) => !draws.has(kind));
  if (missingKinds.length > 0 || missingDraws.length > 0) {
    throw new Error(
      `story check: missing row kinds [${missingKinds.join(", ")}] / draw kinds [${missingDraws.join(", ")}]`,
    );
  }
}
