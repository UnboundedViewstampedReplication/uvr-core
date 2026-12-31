/**
 * The STORY battery (design v3, R4/R6 — `.tmp/report-design-timeline.md`
 *): the story fixture FAILS CLOSED. The cut refuses a fixture missing a
 * story beat — an exchange volley, a drop, a timeout fire, an election
 * or view change, a commit cascade — inside the first 15 display
 * seconds, or below the named density floors, or over the span budget,
 * or missing row/draw coverage. Each row below mutates the committed
 * fixture and proves the refusal NAMES the missing thing.
 *
 * The fixture is the v3 DISPLAY-axis shape (`at` in display ms,
 * `src_at` on fact rows, the envelope's four coordinates,
 * `contract: "timeline/2"`) — through the LOCAL v3 perimeter in
 * `timeline-contract.mjs` (fictional until the schemas regenerate; the
 * swap is the same re-export pattern as before) and the MOCKED seam
 * (the hand-authored cut) until the crate lane's warp + story tape land.
 */
import { test, assert, assertEqual, assertThrows } from "./harness.mjs";
import {
  STORY_BEATS,
  STORY_BLOCK_MS,
  STORY_CASCADE_AT,
  STORY_DENSITY_WINDOW_MS,
  STORY_DROP_AT,
  STORY_ELECTION_AT,
  STORY_GOLDEN_MS,
  STORY_MIN_FACT_GROUPS,
  STORY_MIN_FLIGHT_BEATS,
  STORY_MIN_VOLLEYS,
  STORY_OPENING_MS,
  STORY_SPAN_BUDGET_MS,
  refuseStoryFixture,
} from "./uvrscope-story-lib.mjs";
import { displayEnd, readStoryTimelineBlocks } from "../web/uvrscope/timeline-contract.mjs";
import { createRowResolver, displayBytes, resolveDisplay } from "../web/uvrscope/renderer.mjs";

/** The committed story fixture's SHA-256 — pinned from the cut. */
const STORY_FIXTURE_SHA256 = "7b5ded7c67bd2783f8977c5234ce31635e8237cc0aecf898c35dd31836b7c92b";

/** The golden frames at the story's DISPLAY playheads — pinned from the cut. */
const STORY_GOLDENS = {
  "200": `[["server:1",{"subject":"server:1","draw":{"kind":"server","node":1,"label":"n1 primary","role":"primary","down":false,"view":0,"tint":0},"keys":null}],["lead:1",{"subject":"lead:1","draw":{"kind":"lead","node":1,"window":300},"keys":[{"at":0,"v":1},{"at":400,"v":0}]}],["server:2",{"subject":"server:2","draw":{"kind":"server","node":2,"label":"n2 follower","role":"follower","down":false,"view":0,"tint":0},"keys":null}],["lead:2",{"subject":"lead:2","draw":{"kind":"lead","node":2,"window":300},"keys":[{"at":0,"v":1},{"at":400,"v":0}]}],["server:3",{"subject":"server:3","draw":{"kind":"server","node":3,"label":"n3 follower","role":"follower","down":false,"view":0,"tint":0},"keys":null}],["lead:3",{"subject":"lead:3","draw":{"kind":"lead","node":3,"window":300},"keys":[{"at":0,"v":1},{"at":400,"v":0}]}],["words",{"subject":"words","draw":{"kind":"words","text":"playing · playhead 0 s of 0.000–29.740 s buffered · n1 primary view 0 era 1 · n2 follower view 0 era 1 · n3 follower view 0 era 1 · n2 lead 8 ms of window 300 ms · tape 500 ms · story opens"},"keys":null}],["ball:1001",{"subject":"ball:1001","draw":{"kind":"ball","from":1,"to":2},"keys":[{"at":0,"v":0},{"at":400,"v":1}]}],["ball:1002",{"subject":"ball:1002","draw":{"kind":"ball","from":1,"to":3},"keys":[{"at":0,"v":0},{"at":400,"v":1}]}]]`,
  "3220": `[["server:1",{"subject":"server:1","draw":{"kind":"server","node":1,"label":"n1 primary","role":"primary","down":false,"view":0,"tint":0},"keys":null}],["lead:1",{"subject":"lead:1","draw":{"kind":"lead","node":1,"window":300},"keys":[{"at":2600,"v":1},{"at":3000,"v":0}]}],["server:2",{"subject":"server:2","draw":{"kind":"server","node":2,"label":"n2 follower","role":"follower","down":false,"view":0,"tint":0},"keys":null}],["lead:2",{"subject":"lead:2","draw":{"kind":"lead","node":2,"window":300},"keys":[{"at":2600,"v":1},{"at":3000,"v":0}]}],["server:3",{"subject":"server:3","draw":{"kind":"server","node":3,"label":"n3 follower","role":"follower","down":false,"view":0,"tint":0},"keys":null}],["lead:3",{"subject":"lead:3","draw":{"kind":"lead","node":3,"window":300},"keys":[{"at":2600,"v":1},{"at":3000,"v":0}]}],["words",{"subject":"words","draw":{"kind":"words","text":"playing · playhead 3.12 s of 0.000–29.740 s buffered · n1 primary view 0 era 1 · n2 follower view 0 era 1 · n3 follower view 0 era 1 · n2 lead 8 ms of window 300 ms · tape 3152 ms"},"keys":null}],["cell:1:1",{"subject":"cell:1:1","draw":{"kind":"cell","node":1,"slot":1,"view":0,"tint":0,"committed":false,"applied":false},"keys":null}],["cell:2:1",{"subject":"cell:2:1","draw":{"kind":"cell","node":2,"slot":1,"view":0,"tint":0,"committed":false,"applied":false},"keys":null}],["cell:3:1",{"subject":"cell:3:1","draw":{"kind":"cell","node":3,"slot":1,"view":0,"tint":0,"committed":false,"applied":false},"keys":null}],["cell:1:2",{"subject":"cell:1:2","draw":{"kind":"cell","node":1,"slot":2,"view":0,"tint":0,"committed":false,"applied":false},"keys":null}],["cell:2:2",{"subject":"cell:2:2","draw":{"kind":"cell","node":2,"slot":2,"view":0,"tint":0,"committed":false,"applied":false},"keys":null}],["cell:3:2",{"subject":"cell:3:2","draw":{"kind":"cell","node":3,"slot":2,"view":0,"tint":0,"committed":false,"applied":false},"keys":null}],["drop:9",{"subject":"drop:9","draw":{"kind":"drop","from":2,"to":3},"keys":null}]]`,
  "3470": `[["server:1",{"subject":"server:1","draw":{"kind":"server","node":1,"label":"n1 primary","role":"primary","down":false,"view":0,"tint":0},"keys":null}],["lead:1",{"subject":"lead:1","draw":{"kind":"lead","node":1,"window":300},"keys":[{"at":2600,"v":1},{"at":3000,"v":0}]}],["server:2",{"subject":"server:2","draw":{"kind":"server","node":2,"label":"n2 follower","role":"follower","down":false,"view":0,"tint":0},"keys":null}],["lead:2",{"subject":"lead:2","draw":{"kind":"lead","node":2,"window":300},"keys":[{"at":3320,"v":1},{"at":3470,"v":0.5},{"at":3620,"v":0}]}],["server:3",{"subject":"server:3","draw":{"kind":"server","node":3,"label":"n3 follower","role":"follower","down":false,"view":0,"tint":0},"keys":null}],["lead:3",{"subject":"lead:3","draw":{"kind":"lead","node":3,"window":300},"keys":[{"at":2600,"v":1},{"at":3000,"v":0}]}],["words",{"subject":"words","draw":{"kind":"words","text":"playing · playhead 3.12 s of 0.000–29.740 s buffered · n1 primary view 0 era 1 · n2 follower view 0 era 1 · n3 follower view 0 era 1 · n2 lead 8 ms of window 300 ms · tape 3152 ms"},"keys":null}],["cell:1:1",{"subject":"cell:1:1","draw":{"kind":"cell","node":1,"slot":1,"view":0,"tint":0,"committed":false,"applied":false},"keys":null}],["cell:2:1",{"subject":"cell:2:1","draw":{"kind":"cell","node":2,"slot":1,"view":0,"tint":0,"committed":false,"applied":false},"keys":null}],["cell:3:1",{"subject":"cell:3:1","draw":{"kind":"cell","node":3,"slot":1,"view":0,"tint":0,"committed":false,"applied":false},"keys":null}],["cell:1:2",{"subject":"cell:1:2","draw":{"kind":"cell","node":1,"slot":2,"view":0,"tint":0,"committed":false,"applied":false},"keys":null}],["cell:2:2",{"subject":"cell:2:2","draw":{"kind":"cell","node":2,"slot":2,"view":0,"tint":0,"committed":false,"applied":false},"keys":null}],["cell:3:2",{"subject":"cell:3:2","draw":{"kind":"cell","node":3,"slot":2,"view":0,"tint":0,"committed":false,"applied":false},"keys":null}]]`,
  "3740": `[["server:1",{"subject":"server:1","draw":{"kind":"server","node":1,"label":"n1 follower","role":"follower","down":false,"view":1,"tint":1},"keys":null}],["lead:1",{"subject":"lead:1","draw":{"kind":"lead","node":1,"window":300},"keys":[{"at":3740,"v":1},{"at":4140,"v":0}]}],["server:2",{"subject":"server:2","draw":{"kind":"server","node":2,"label":"n2 primary","role":"primary","down":false,"view":1,"tint":1},"keys":null}],["lead:2",{"subject":"lead:2","draw":{"kind":"lead","node":2,"window":300},"keys":[{"at":3740,"v":1},{"at":4140,"v":0}]}],["server:3",{"subject":"server:3","draw":{"kind":"server","node":3,"label":"n3 follower","role":"follower","down":false,"view":1,"tint":1},"keys":null}],["lead:3",{"subject":"lead:3","draw":{"kind":"lead","node":3,"window":300},"keys":[{"at":3740,"v":1},{"at":4140,"v":0}]}],["words",{"subject":"words","draw":{"kind":"words","text":"playing · playhead 3.74 s of 0.000–29.740 s buffered · n1 primary view 0 era 1 · n2 follower view 0 era 1 · n3 follower view 0 era 1 · n2 lead 28 ms of window 300 ms · tape 4112 ms · n2 timeout fired"},"keys":null}],["cell:1:1",{"subject":"cell:1:1","draw":{"kind":"cell","node":1,"slot":1,"view":0,"tint":0,"committed":false,"applied":false},"keys":null}],["cell:2:1",{"subject":"cell:2:1","draw":{"kind":"cell","node":2,"slot":1,"view":0,"tint":0,"committed":false,"applied":false},"keys":null}],["cell:3:1",{"subject":"cell:3:1","draw":{"kind":"cell","node":3,"slot":1,"view":0,"tint":0,"committed":false,"applied":false},"keys":null}],["cell:1:2",{"subject":"cell:1:2","draw":{"kind":"cell","node":1,"slot":2,"view":0,"tint":0,"committed":false,"applied":false},"keys":null}],["cell:2:2",{"subject":"cell:2:2","draw":{"kind":"cell","node":2,"slot":2,"view":0,"tint":0,"committed":false,"applied":false},"keys":null}],["cell:3:2",{"subject":"cell:3:2","draw":{"kind":"cell","node":3,"slot":2,"view":0,"tint":0,"committed":false,"applied":false},"keys":null}],["ball:1013",{"subject":"ball:1013","draw":{"kind":"ball","from":2,"to":1},"keys":[{"at":3740,"v":0},{"at":4140,"v":1}]}],["ball:1014",{"subject":"ball:1014","draw":{"kind":"ball","from":2,"to":3},"keys":[{"at":3740,"v":0},{"at":4140,"v":1}]}]]`,
  "4660": `[["server:1",{"subject":"server:1","draw":{"kind":"server","node":1,"label":"n1 follower","role":"follower","down":false,"view":1,"tint":1},"keys":null}],["lead:1",{"subject":"lead:1","draw":{"kind":"lead","node":1,"window":300},"keys":[{"at":4260,"v":1},{"at":4660,"v":0}]}],["server:2",{"subject":"server:2","draw":{"kind":"server","node":2,"label":"n2 primary","role":"primary","down":false,"view":1,"tint":1},"keys":null}],["lead:2",{"subject":"lead:2","draw":{"kind":"lead","node":2,"window":300},"keys":[{"at":4260,"v":1},{"at":4660,"v":0}]}],["server:3",{"subject":"server:3","draw":{"kind":"server","node":3,"label":"n3 follower","role":"follower","down":false,"view":1,"tint":1},"keys":null}],["lead:3",{"subject":"lead:3","draw":{"kind":"lead","node":3,"window":300},"keys":[{"at":4260,"v":1},{"at":4660,"v":0}]}],["words",{"subject":"words","draw":{"kind":"words","text":"playing · playhead 4.26 s of 0.000–29.740 s buffered · n1 follower view 1 era 1 · n2 primary view 1 era 1 · n3 follower view 1 era 1 · n2 lead 68 ms of window 300 ms · tape 4136 ms · view change: n2 stands"},"keys":null}],["cell:1:1",{"subject":"cell:1:1","draw":{"kind":"cell","node":1,"slot":1,"view":0,"tint":0,"committed":false,"applied":false},"keys":null}],["cell:2:1",{"subject":"cell:2:1","draw":{"kind":"cell","node":2,"slot":1,"view":1,"tint":1,"committed":true,"applied":false},"keys":null}],["cell:3:1",{"subject":"cell:3:1","draw":{"kind":"cell","node":3,"slot":1,"view":0,"tint":0,"committed":false,"applied":false},"keys":null}],["cell:1:2",{"subject":"cell:1:2","draw":{"kind":"cell","node":1,"slot":2,"view":0,"tint":0,"committed":false,"applied":false},"keys":null}],["cell:2:2",{"subject":"cell:2:2","draw":{"kind":"cell","node":2,"slot":2,"view":0,"tint":0,"committed":false,"applied":false},"keys":null}],["cell:3:2",{"subject":"cell:3:2","draw":{"kind":"cell","node":3,"slot":2,"view":0,"tint":0,"committed":false,"applied":false},"keys":null}],["cell:2:3",{"subject":"cell:2:3","draw":{"kind":"cell","node":2,"slot":3,"view":1,"tint":1,"committed":true,"applied":false},"keys":null}],["cell:3:3",{"subject":"cell:3:3","draw":{"kind":"cell","node":3,"slot":3,"view":1,"tint":1,"committed":true,"applied":false},"keys":null}]]`,
};

/**
 * Loads the committed story fixture through the LOCAL v3 perimeter
 * (fresh each call, so mutations never leak between rows).
 *
 * @returns {Promise<Array<import("../web/uvrscope/timeline-contract.mjs").TimelineBlockV3>>}
 */
async function loadStory() {
  const response = await fetch(new URL("../web/uvrscope/fixtures/story-fixture-uvr-default.json", import.meta.url));
  if (!response.ok) {
    throw new Error(
      `story fixture is missing — run \`bun browser/test/uvrscope-story-cut.mjs\` (HTTP ${String(response.status)})`,
    );
  }
  return readStoryTimelineBlocks(await response.json());
}

/**
 * All rows of a block list, in block order.
 *
 * @param {Array<{ rows: unknown[] }>} blocks
 * @returns {Array<{ _type: string, at: number, seq: number, subject?: string, draw?: { kind: string, committed?: boolean, view?: number }, keys?: Array<{ at: number, v: number }> }>}
 */
function rowsOf(blocks) {
  return /** @type {any} */ (blocks.flatMap((block) => block.rows));
}

/**
 * The exchange-volley count inside the opening: distinct display
 * instants carrying a ball `put` (one volley is one beat of story).
 *
 * @param {Array<{ _type: string, at: number, subject?: string, draw?: { kind: string } }>} rows
 * @returns {number}
 */
function volleysInOpening(rows) {
  const instants = new Set();
  for (const row of rows) {
    if (
      row._type === "put"
      && row.draw?.kind === "ball"
      && typeof row.at === "number"
      && row.at < STORY_OPENING_MS
    ) {
      instants.add(row.at);
    }
  }
  return instants.size;
}

/**
 * Registers the story battery.
 *
 * @returns {void}
 */
export function registerUvrscopeStoryTests() {
  test("uvrscope.story.fixture-carries-the-v3-display-contract", async () => {
    const response = await fetch(new URL("../web/uvrscope/fixtures/story-fixture-uvr-default.json", import.meta.url));
    assert(response.ok, "the committed story fixture exists");
    const digest = await crypto.subtle.digest("SHA-256", await response.arrayBuffer());
    const hex = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
    assertEqual(hex, STORY_FIXTURE_SHA256, "the story fixture is byte-pinned");

    const blocks = await loadStory();
    assert(blocks.length >= 1, "the story fixture carries blocks");
    let previous = { at: -1, seq: -1 };
    let kinds = new Set();
    let draws = new Set();
    let maxDisplay = 0;
    for (const block of blocks) {
      assertEqual(block.contract, "timeline/2", "the v3 contract word is stamped");
      for (const field of ["logical_from", "logical_to", "display_from", "display_to"]) {
        assert(
          typeof /** @type {any} */ (block)[field] === "number",
          `the envelope carries ${field} (R6 delta c)`,
        );
      }
      assert(!("from" in block) && !("to" in block), "the v1 from/to fields are gone (R6 delta c)");
      assertEqual(displayEnd(block), block.display_to, "displayEnd reads the story extent");
      maxDisplay = Math.max(maxDisplay, block.display_to);
      for (const row of block.rows) {
        const typed = /** @type {any} */ (row);
        const after =
          typed.at > previous.at || (typed.at === previous.at && typed.seq > previous.seq);
        assert(after, `rows are monotone in display (at, seq): ${JSON.stringify(typed)}`);
        previous = { at: typed.at, seq: typed.seq };
        kinds.add(typed._type);
        if (typed._type === "tick") {
          assert(
            !("src_at" in typed),
            "tick rows carry no src_at (R6 delta b)",
          );
          assertEqual(
            typed.at % STORY_BEATS.tickMs,
            0,
            "ticks land on the display grid T inside beats (I4 prime)",
          );
        } else {
          assert(
            typeof typed.src_at === "number",
            `${typed._type} rows carry src_at, the tape instant (R6 delta b)`,
          );
          if (typed._type === "put" && typed.draw?.kind !== undefined) {
            draws.add(typed.draw.kind);
          }
        }
      }
    }
    const previousBlock = blocks[0];
    for (let index = 1; index < blocks.length; index += 1) {
      const block = blocks[index];
      const before = blocks[index - 1];
      if (block !== undefined && before !== undefined) {
        assertEqual(
          block.display_from,
          before.display_to,
          "story blocks are contiguous on the display axis (no seam pause)",
        );
      }
    }
    assert(previousBlock !== undefined, "a first block exists");
    assertEqual(previousBlock.display_from, 0, "the story starts at display zero");
    assert(maxDisplay <= STORY_SPAN_BUDGET_MS, `display span ${String(maxDisplay)} is inside the ${String(STORY_SPAN_BUDGET_MS)} ms budget`);
    for (const kind of ["tick", "put", "take", "move"]) {
      assert(kinds.has(kind), `all four row kinds present: ${kind}`);
    }
    for (const kind of ["server", "lead", "ball", "drop", "cell", "words"]) {
      assert(draws.has(kind), `all six draw kinds present: ${kind}`);
    }
    assert(volleysInOpening(rowsOf(blocks)) >= STORY_MIN_VOLLEYS, "the opening carries the volley floor");
  });

  test("uvrscope.story.fixture-passes-the-fail-closed-story-check", async () => {
    const blocks = await loadStory();
    refuseStoryFixture(blocks); // throws nothing = the story ships
  });

  test("uvrscope.story.missing-exchange-volleys-is-refused-by-name", async () => {
    const blocks = await loadStory();
    const gutted = blocks.map((block) => ({
      ...block,
      rows: block.rows.filter((row) => {
        const typed = /** @type {any} */ (row);
        return !(typed._type === "put" && typed.draw?.kind === "ball");
      }),
    }));
    const message = assertThrows(
      () => refuseStoryFixture(gutted),
      "a fixture with no exchange volleys is refused by name",
    );
    assert(/exchange volley/.test(message), `the refusal names the volley, got: ${message}`);
  });

  test("uvrscope.story.missing-drop-is-refused-by-name", async () => {
    const blocks = await loadStory();
    const gutted = blocks.map((block) => ({
      ...block,
      rows: block.rows.filter((row) => {
        const typed = /** @type {any} */ (row);
        return !(typeof typed.subject === "string" && typed.subject.startsWith("drop:"));
      }),
    }));
    const message = assertThrows(
      () => refuseStoryFixture(gutted),
      "a fixture with no drop is refused by name",
    );
    assert(/\bdrop\b/.test(message), `the refusal names the drop, got: ${message}`);
  });

  test("uvrscope.story.missing-timeout-fire-is-refused-by-name", async () => {
    const blocks = await loadStory();
    const gutted = blocks.map((block) => ({
      ...block,
      rows: block.rows.filter((row) => {
        const typed = /** @type {any} */ (row);
        if (typed._type !== "move" || typeof typed.subject !== "string" || !typed.subject.startsWith("lead:")) {
          return true;
        }
        const keys = typed.keys ?? [];
        const span = keys.length >= 2 ? keys[keys.length - 1].at - keys[0].at : -1;
        return span !== STORY_BEATS.timeoutMs; // drop the Theta-breath moves only
      }),
    }));
    const message = assertThrows(
      () => refuseStoryFixture(gutted),
      "a fixture with no timeout fire is refused by name",
    );
    assert(/timeout fire/.test(message), `the refusal names the timeout, got: ${message}`);
  });

  test("uvrscope.story.missing-election-is-refused-by-name", async () => {
    const blocks = await loadStory();
    const gutted = blocks.map((block) => ({
      ...block,
      rows: block.rows.filter((row) => {
        const typed = /** @type {any} */ (row);
        return !(
          typed._type === "put"
          && typed.draw?.kind === "server"
          && typeof typed.draw?.view === "number"
          && typed.draw.view > 0
        );
      }),
    }));
    const message = assertThrows(
      () => refuseStoryFixture(gutted),
      "a fixture with no election or view change is refused by name",
    );
    assert(/election or view change/.test(message), `the refusal names the election, got: ${message}`);
  });

  test("uvrscope.story.missing-commit-cascade-is-refused-by-name", async () => {
    const blocks = await loadStory();
    const gutted = blocks.map((block) => ({
      ...block,
      rows: block.rows.filter((row) => {
        const typed = /** @type {any} */ (row);
        return !(typed._type === "put" && typed.draw?.kind === "cell" && typed.draw?.committed === true);
      }),
    }));
    const message = assertThrows(
      () => refuseStoryFixture(gutted),
      "a fixture with no commit cascade is refused by name",
    );
    assert(/commit cascade/.test(message), `the refusal names the cascade, got: ${message}`);
  });

  test("uvrscope.story.below-the-flight-beat-density-floor-is-refused-by-name", async () => {
    const blocks = await loadStory();
    // Keep 11 flight instants inside the density window; the opening
    // volleys beyond the window keep the volley floor satisfied.
    const window = STORY_DENSITY_WINDOW_MS;
    const keptInstants = new Set();
    for (const row of rowsOf(blocks)) {
      const typed = /** @type {any} */ (row);
      if (
        typed._type === "put" && typed.draw?.kind === "ball" && typed.at < window
        && keptInstants.size < STORY_MIN_FLIGHT_BEATS - 1
      ) {
        keptInstants.add(typed.at);
      }
    }
    const gutted = blocks.map((block) => ({
      ...block,
      rows: block.rows.filter((row) => {
        const typed = /** @type {any} */ (row);
        if (!(typed._type === "put" && typed.draw?.kind === "ball" && typed.at < window)) {
          return true;
        }
        return keptInstants.has(typed.at);
      }),
    }));
    const message = assertThrows(
      () => refuseStoryFixture(gutted),
      "a thin flight density is refused by name",
    );
    assert(/flight beats/.test(message), `the refusal names the flight-beat floor, got: ${message}`);
  });

  test("uvrscope.story.below-the-fact-group-density-floor-is-refused-by-name", async () => {
    const blocks = await loadStory();
    // Gut the density window down to 14 distinct fact instants while
    // PRESERVING every beat-anchored row (drop, timeout, election,
    // cascade) and leaving the opening's later volleys (10-15 s) alone.
    const window = STORY_DENSITY_WINDOW_MS;
    const beatRow = (/** @type {any} */ typed) =>
      (typeof typed.subject === "string" && typed.subject.startsWith("drop:"))
      || (typed._type === "move" && typeof typed.subject === "string" && typed.subject.startsWith("lead:")
        && (typed.keys?.[typed.keys.length - 1]?.at ?? 0) - (typed.keys?.[0]?.at ?? 0) === STORY_BEATS.timeoutMs)
      || (typed._type === "put" && typed.draw?.kind === "server" && (typed.draw?.view ?? 0) > 0)
      || (typed._type === "put" && typed.draw?.kind === "cell" && typed.draw?.committed === true);

    const kept = new Set();
    const beatInstants = new Set();
    for (const row of rowsOf(blocks)) {
      const typed = /** @type {any} */ (row);
      if (typed.at < window && beatRow(typed)) {
        beatInstants.add(typed.at);
      }
    }
    const groupInstants = [...new Set(
      rowsOf(blocks)
        .filter((row) => row._type !== "tick" && row.at < window)
        .map((row) => row.at),
    )].sort((left, right) => left - right);
    const spare = STORY_MIN_FACT_GROUPS - 1 - beatInstants.size;
    let added = 0;
    for (const at of groupInstants) {
      if (beatInstants.has(at)) {
        kept.add(at);
      } else if (added < spare) {
        kept.add(at);
        added += 1;
      }
    }
    const gutted = blocks.map((block) => ({
      ...block,
      rows: block.rows.filter((row) => {
        const typed = /** @type {any} */ (row);
        if (typed.at >= window || typed._type === "tick") {
          return true;
        }
        return kept.has(typed.at);
      }),
    }));
    const message = assertThrows(
      () => refuseStoryFixture(gutted),
      "a thin fact-group density is refused by name",
    );
    assert(/fact-row groups/.test(message), `the refusal names the group floor, got: ${message}`);
  });

  test("uvrscope.story.over-the-display-span-budget-is-refused-by-name", async () => {
    const blocks = await loadStory();
    const last = blocks[blocks.length - 1];
    assert(last !== undefined, "a last block exists");
    const overrun = {
      ...last,
      index: last.index + 1,
      display_from: STORY_SPAN_BUDGET_MS + 1_000,
      display_to: STORY_SPAN_BUDGET_MS + 2_000,
      first_seq: last.last_seq + 1,
      last_seq: last.last_seq + 1,
      rows: [{ _type: "tick", at: STORY_SPAN_BUDGET_MS + 1_000, seq: last.last_seq + 1 }],
    };
    const message = assertThrows(
      () => refuseStoryFixture([...blocks, overrun]),
      "an over-budget display span is refused by name",
    );
    assert(/budget/.test(message), `the refusal names the budget, got: ${message}`);
  });

  test("uvrscope.story.golden-frames-are-pinned-at-display-playheads", async () => {
    const blocks = await loadStory();
    const rows = /** @type {any} */ (blocks.flatMap((block) => block.rows));
    /** @type {Record<string, string>} */
    const goldens = {};
    for (const playhead of STORY_GOLDEN_MS) {
      goldens[String(playhead)] = displayBytes(resolveDisplay(rows, playhead));
    }
    // Pinned from the observed resolution (I6 over the story's beats).
    for (const playhead of STORY_GOLDEN_MS) {
      assertEqual(
        goldens[String(playhead)],
        /** @type {any} */ (STORY_GOLDENS)[String(playhead)],
        `the display golden at ${String(playhead)} ms is pinned`,
      );
    }
    // Roll-back replays byte-identically at every golden (I6).
    const resolver = createRowResolver(rows);
    const sweep = [...STORY_GOLDEN_MS, ...[...STORY_GOLDEN_MS].reverse(), STORY_GOLDEN_MS[0]];
    for (const playhead of sweep) {
      assertEqual(
        displayBytes(resolver.at(playhead)),
        goldens[String(playhead)],
        `scrub back to ${String(playhead)} display ms reproduces the golden bytes`,
      );
    }
    assertEqual(STORY_GOLDEN_MS.includes(STORY_DROP_AT + 100), true, "a golden sits mid drop-hold");
    assertEqual(STORY_GOLDEN_MS.includes(STORY_DROP_AT + 350), true, "a golden sits mid timeout-breath");
    assert(STORY_GOLDEN_MS.includes(STORY_ELECTION_AT), "a golden sits on the vote volley");
    assert(STORY_GOLDEN_MS.includes(STORY_CASCADE_AT), "a golden sits on the commit cascade");
    assert(STORY_BLOCK_MS > 0, "the story block target is named");
  });
}
