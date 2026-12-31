/**
 * The STORY fixture's library (merge round 2 — THE REAL RE-CUT owns
 * the rows): this module keeps what the fail-closed story GATE needs —
 * the warp's beat footprints, the named windows and floors, and
 * `refuseStoryFixture`, which the cut runs BEFORE it prints (R4: "a
 * thin story can never ship silently again"). The hand-authored
 * cutter's corpse retired with the mocked seam; the real story tape
 * and the real transform author the rows now.
 */
/** The warp's calibration (design v3, R2): one retune re-pins the goldens. */
export const STORY_BEATS = Object.freeze({
  glideMs: 400,
  tickMs: 120,
  timeoutMs: 300,
  dropHoldMs: 200,
});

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

  // 2. The drop: a drop subject put in the opening, held, then taken.
  //    (The EXACT hold footprint is the transform's schedule law — the
  //    warp rides the glyph through the whole nemesis beat, H+Θ+T —
  //    pinned by the crate's own drop-beat row; R4's beat is: the drop
  //    appears and is removed.)
  const dropPuts = typed.filter((row) => row._type === "put" && typeof row.subject === "string" && row.subject.startsWith("drop:"));
  const hasDrop = dropPuts.some((put) =>
    typed.some((row) =>
      row._type === "take" && row.subject === put.subject
      && /** @type {number} */ (row.at) > /** @type {number} */ (put.at)));
  if (!hasDrop || dropPuts.every((row) => /** @type {number} */ (row.at) >= STORY_OPENING_MS)) {
    throw new Error(`story check: no drop in the first ${String(STORY_OPENING_MS)} display ms`);
  }

  // 3. The timeout fire, as the REAL warp draws it in the opening: the
  //    drop glyph's take lands exactly H + Θ + T after its put — hold,
  //    breath, tick-space, fire — the crate's schedule law (the warp
  //    rides the whole nemesis beat on the glyph; a standalone Θ-long
  //    lead move only appears where a lease expires alone, far outside
  //    the opening). Re-pinned red-first against the real re-cut.
  const nemesisBeatMs = STORY_BEATS.dropHoldMs + STORY_BEATS.timeoutMs + STORY_BEATS.tickMs;
  const hasTimeout = typed.some((row) => {
    if (
      row._type !== "put"
      || typeof row.subject !== "string"
      || !row.subject.startsWith("drop:")
      || /** @type {number} */ (row.at) >= STORY_OPENING_MS
    ) {
      return false;
    }
    return typed.some(
      (take) =>
        take._type === "take"
        && take.subject === row.subject
        && /** @type {number} */ (take.at) === /** @type {number} */ (row.at) + nemesisBeatMs,
    );
  });
  if (!hasTimeout) {
    throw new Error(
      `story check: no timeout fire (the ${String(nemesisBeatMs)} ms nemesis beat) in the first ${String(STORY_OPENING_MS)} display ms`,
    );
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
