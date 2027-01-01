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
 * `contract: "timeline/2"`) — through the REAL generated barrel
 * (`validateTimelineRow` / `validateTimelineBlock`, re-exported by
 * `timeline-contract.mjs`; the local fictional copy is gone from the
 * import graph) and cut from the real story tape through the REAL wasm
 * transform.
 */
import { test, assert, assertEqual, assertThrows } from "./harness.mjs";
import {
  STORY_BEATS,
  STORY_DENSITY_WINDOW_MS,
  STORY_MIN_FACT_GROUPS,
  STORY_MIN_FLIGHT_BEATS,
  STORY_MIN_VOLLEYS,
  STORY_OPENING_MS,
  STORY_SPAN_BUDGET_MS,
  refuseStoryFixture,
} from "./uvrscope-story-lib.mjs";
import {
  displayEnd,
  readStoryTimelineBlocks,
  validateTimelineBlock,
  validateTimelineRow,
} from "../web/uvrscope/timeline-contract.mjs";
import { createRowResolver, displayBytes, resolveDisplay } from "../web/uvrscope/renderer.mjs";

/** The committed story fixture's SHA-256 — pinned from the cut. */
const STORY_FIXTURE_SHA256 = "5989295f1f680f2abb4bb673f9b4731c3ae2c4686f9b420ceb70ddcd7f079e6a";

/**
 * The golden frames at the story's DISPLAY playheads — the playheads
 * DERIVE from the real fixture's own beats (drop hold, timeout breath,
 * vote volley, commit cascade, mid-glide); the BYTES are pinned from
 * the observed real re-cut (canonical serialisation law: literal
 * keys, schema field order, integral-as-integer) and re-pinned
 * red-first if the warp's output drifts.
 *
 * @type {[string, string, string, string, string]}
 */
const STORY_GOLDENS = [
  `[["server:1",{"subject":"server:1","draw":{"kind":"server","node":1,"label":"n1 primary","role":"primary","down":false,"view":0,"tint":0},"keys":null}],["server:2",{"subject":"server:2","draw":{"kind":"server","node":2,"label":"n2 follower","role":"follower","down":false,"view":0,"tint":0},"keys":null}],["server:3",{"subject":"server:3","draw":{"kind":"server","node":3,"label":"n3 follower","role":"follower","down":false,"view":0,"tint":0},"keys":null}],["ball:1",{"subject":"ball:1","draw":{"kind":"ball","from":1,"to":2},"keys":[{"at":0,"v":0},{"at":307,"v":1}]}],["ball:2",{"subject":"ball:2","draw":{"kind":"ball","from":1,"to":3},"keys":[{"at":0,"v":0},{"at":400,"v":1}]}],["lead:1",{"subject":"lead:1","draw":{"kind":"lead","node":1,"window":2500},"keys":[{"at":0,"v":0.04},{"at":400,"v":0}]}],["lead:2",{"subject":"lead:2","draw":{"kind":"lead","node":2,"window":2500},"keys":[{"at":0,"v":0.0412},{"at":400,"v":0}]}],["lead:3",{"subject":"lead:3","draw":{"kind":"lead","node":3,"window":2500},"keys":[{"at":0,"v":0.0424},{"at":400,"v":0}]}]]`,
  `[["server:1",{"subject":"server:1","draw":{"kind":"server","node":1,"label":"n1 primary","role":"primary","down":false,"view":0,"tint":0},"keys":null}],["server:2",{"subject":"server:2","draw":{"kind":"server","node":2,"label":"n2 follower","role":"follower","down":false,"view":0,"tint":0},"keys":null}],["server:3",{"subject":"server:3","draw":{"kind":"server","node":3,"label":"n3 follower","role":"follower","down":false,"view":0,"tint":0},"keys":null}],["lead:1",{"subject":"lead:1","draw":{"kind":"lead","node":1,"window":2500},"keys":[{"at":2781,"v":0.04},{"at":2841,"v":0}]}],["lead:2",{"subject":"lead:2","draw":{"kind":"lead","node":2,"window":2500},"keys":[{"at":2770,"v":0.0316},{"at":2818,"v":0}]}],["lead:3",{"subject":"lead:3","draw":{"kind":"lead","node":3,"window":2500},"keys":[{"at":2791,"v":0.0384},{"at":2848,"v":0}]}],["words",{"subject":"words","draw":{"kind":"words","text":"playing · playhead 2.500 s of 0.000–36.600 s buffered · n1 primary view 0 era 1 · n2 follower view 0 era 1 · n3 follower view 0 era 1 · n1 lead 210 ms of window 750 ms · n2 lead 225 ms of window 765 ms · n3 lead 217 ms of window 757 ms · n2 refused at 1.560 s: NotPrimary { view: Ballot(4294967296), primary: Some(NodeId(1)) } · n3 refused at 1.560 s: NotPrimary { view: Ballot(4294967296), primary: Some(NodeId(1)) } · last client write at 1.560 s"},"keys":null}],["cell:1:3",{"subject":"cell:1:3","draw":{"kind":"cell","node":1,"slot":3,"view":0,"tint":0,"committed":true,"applied":true},"keys":null}],["cell:2:3",{"subject":"cell:2:3","draw":{"kind":"cell","node":2,"slot":3,"view":0,"tint":0,"committed":true,"applied":true},"keys":null}],["cell:3:3",{"subject":"cell:3:3","draw":{"kind":"cell","node":3,"slot":3,"view":0,"tint":0,"committed":true,"applied":true},"keys":null}],["cell:1:4",{"subject":"cell:1:4","draw":{"kind":"cell","node":1,"slot":4,"view":0,"tint":0,"committed":true,"applied":true},"keys":null}],["cell:2:4",{"subject":"cell:2:4","draw":{"kind":"cell","node":2,"slot":4,"view":0,"tint":0,"committed":true,"applied":true},"keys":null}],["cell:3:4",{"subject":"cell:3:4","draw":{"kind":"cell","node":3,"slot":4,"view":0,"tint":0,"committed":true,"applied":true},"keys":null}],["cell:1:5",{"subject":"cell:1:5","draw":{"kind":"cell","node":1,"slot":5,"view":0,"tint":0,"committed":true,"applied":true},"keys":null}],["cell:2:5",{"subject":"cell:2:5","draw":{"kind":"cell","node":2,"slot":5,"view":0,"tint":0,"committed":true,"applied":true},"keys":null}],["cell:3:5",{"subject":"cell:3:5","draw":{"kind":"cell","node":3,"slot":5,"view":0,"tint":0,"committed":true,"applied":true},"keys":null}],["drop:21",{"subject":"drop:21","draw":{"kind":"drop","from":1,"to":2},"keys":null}],["drop:22",{"subject":"drop:22","draw":{"kind":"drop","from":1,"to":3},"keys":null}]]`,
  `[["server:1",{"subject":"server:1","draw":{"kind":"server","node":1,"label":"n1 primary","role":"primary","down":false,"view":0,"tint":0},"keys":null}],["server:2",{"subject":"server:2","draw":{"kind":"server","node":2,"label":"n2 follower","role":"follower","down":false,"view":0,"tint":0},"keys":null}],["server:3",{"subject":"server:3","draw":{"kind":"server","node":3,"label":"n3 follower","role":"follower","down":false,"view":0,"tint":0},"keys":null}],["lead:1",{"subject":"lead:1","draw":{"kind":"lead","node":1,"window":2500},"keys":[{"at":2942,"v":0.046},{"at":3951,"v":0}]}],["lead:2",{"subject":"lead:2","draw":{"kind":"lead","node":2,"window":2500},"keys":[{"at":2977,"v":0.036},{"at":3971,"v":0}]}],["lead:3",{"subject":"lead:3","draw":{"kind":"lead","node":3,"window":2500},"keys":[{"at":2970,"v":0.0456},{"at":3979,"v":0}]}],["words",{"subject":"words","draw":{"kind":"words","text":"playing · playhead 2.500 s of 0.000–36.600 s buffered · n1 primary view 0 era 1 · n2 follower view 0 era 1 · n3 follower view 0 era 1 · n1 lead 210 ms of window 750 ms · n2 lead 225 ms of window 765 ms · n3 lead 217 ms of window 757 ms · n2 refused at 1.560 s: NotPrimary { view: Ballot(4294967296), primary: Some(NodeId(1)) } · n3 refused at 1.560 s: NotPrimary { view: Ballot(4294967296), primary: Some(NodeId(1)) } · last client write at 1.560 s"},"keys":null}],["cell:1:3",{"subject":"cell:1:3","draw":{"kind":"cell","node":1,"slot":3,"view":0,"tint":0,"committed":true,"applied":true},"keys":null}],["cell:2:3",{"subject":"cell:2:3","draw":{"kind":"cell","node":2,"slot":3,"view":0,"tint":0,"committed":true,"applied":true},"keys":null}],["cell:3:3",{"subject":"cell:3:3","draw":{"kind":"cell","node":3,"slot":3,"view":0,"tint":0,"committed":true,"applied":true},"keys":null}],["cell:1:4",{"subject":"cell:1:4","draw":{"kind":"cell","node":1,"slot":4,"view":0,"tint":0,"committed":true,"applied":true},"keys":null}],["cell:2:4",{"subject":"cell:2:4","draw":{"kind":"cell","node":2,"slot":4,"view":0,"tint":0,"committed":true,"applied":true},"keys":null}],["cell:3:4",{"subject":"cell:3:4","draw":{"kind":"cell","node":3,"slot":4,"view":0,"tint":0,"committed":true,"applied":true},"keys":null}],["cell:1:5",{"subject":"cell:1:5","draw":{"kind":"cell","node":1,"slot":5,"view":0,"tint":0,"committed":true,"applied":true},"keys":null}],["cell:2:5",{"subject":"cell:2:5","draw":{"kind":"cell","node":2,"slot":5,"view":0,"tint":0,"committed":true,"applied":true},"keys":null}],["cell:3:5",{"subject":"cell:3:5","draw":{"kind":"cell","node":3,"slot":5,"view":0,"tint":0,"committed":true,"applied":true},"keys":null}],["drop:21",{"subject":"drop:21","draw":{"kind":"drop","from":1,"to":2},"keys":null}],["drop:22",{"subject":"drop:22","draw":{"kind":"drop","from":1,"to":3},"keys":null}]]`,
  `[["server:1",{"subject":"server:1","draw":{"kind":"server","node":1,"label":"n1 primary","role":"primary","down":false,"view":0,"tint":0},"keys":null}],["server:2",{"subject":"server:2","draw":{"kind":"server","node":2,"label":"n2 follower","role":"follower","down":false,"view":0,"tint":0},"keys":null}],["server:3",{"subject":"server:3","draw":{"kind":"server","node":3,"label":"n3 follower","role":"follower","down":false,"view":1,"tint":1},"keys":null}],["lead:1",{"subject":"lead:1","draw":{"kind":"lead","node":1,"window":2500},"keys":[{"at":6708,"v":0.0492},{"at":11700,"v":0}]}],["lead:2",{"subject":"lead:2","draw":{"kind":"lead","node":2,"window":2500},"keys":[{"at":7825,"v":0.0416},{"at":12851,"v":0}]}],["lead:3",{"subject":"lead:3","draw":{"kind":"lead","node":3,"window":2500},"keys":[{"at":8800,"v":0.0388},{"at":12858,"v":0}]}],["words",{"subject":"words","draw":{"kind":"words","text":"playing · playhead 8.800 s of 0.000–36.600 s buffered · n1 primary view 0 era 1 · n2 follower view 0 era 1 · n3 follower view 0 era 1 · n1 lead 2900 ms of window 4992 ms · n2 lead 4051 ms of window 5026 ms · n2 refused at 7.660 s: NotPrimary { view: Ballot(4294967296), primary: Some(NodeId(1)) } · n3 refused at 7.660 s: NotPrimary { view: Ballot(4294967296), primary: Some(NodeId(1)) } · last client write at 7.660 s"},"keys":null}],["cell:1:3",{"subject":"cell:1:3","draw":{"kind":"cell","node":1,"slot":3,"view":0,"tint":0,"committed":true,"applied":true},"keys":null}],["cell:2:3",{"subject":"cell:2:3","draw":{"kind":"cell","node":2,"slot":3,"view":0,"tint":0,"committed":true,"applied":true},"keys":null}],["cell:3:3",{"subject":"cell:3:3","draw":{"kind":"cell","node":3,"slot":3,"view":0,"tint":0,"committed":true,"applied":true},"keys":null}],["cell:1:4",{"subject":"cell:1:4","draw":{"kind":"cell","node":1,"slot":4,"view":0,"tint":0,"committed":true,"applied":true},"keys":null}],["cell:2:4",{"subject":"cell:2:4","draw":{"kind":"cell","node":2,"slot":4,"view":0,"tint":0,"committed":true,"applied":true},"keys":null}],["cell:3:4",{"subject":"cell:3:4","draw":{"kind":"cell","node":3,"slot":4,"view":0,"tint":0,"committed":true,"applied":true},"keys":null}],["cell:1:5",{"subject":"cell:1:5","draw":{"kind":"cell","node":1,"slot":5,"view":0,"tint":0,"committed":true,"applied":true},"keys":null}],["cell:2:5",{"subject":"cell:2:5","draw":{"kind":"cell","node":2,"slot":5,"view":0,"tint":0,"committed":true,"applied":true},"keys":null}],["cell:3:5",{"subject":"cell:3:5","draw":{"kind":"cell","node":3,"slot":5,"view":0,"tint":0,"committed":true,"applied":true},"keys":null}],["drop:31",{"subject":"drop:31","draw":{"kind":"drop","from":3,"to":1},"keys":null}]]`,
  `[["server:1",{"subject":"server:1","draw":{"kind":"server","node":1,"label":"n1 primary","role":"primary","down":false,"view":0,"tint":0},"keys":null}],["server:2",{"subject":"server:2","draw":{"kind":"server","node":2,"label":"n2 follower","role":"follower","down":false,"view":0,"tint":0},"keys":null}],["server:3",{"subject":"server:3","draw":{"kind":"server","node":3,"label":"n3 follower","role":"follower","down":false,"view":0,"tint":0},"keys":null}],["lead:1",{"subject":"lead:1","draw":{"kind":"lead","node":1,"window":2500},"keys":[{"at":741,"v":0.0488},{"at":920,"v":0}]}],["lead:2",{"subject":"lead:2","draw":{"kind":"lead","node":2,"window":2500},"keys":[{"at":400,"v":0.0396},{"at":920,"v":0}]}],["lead:3",{"subject":"lead:3","draw":{"kind":"lead","node":3,"window":2500},"keys":[{"at":400,"v":0.0336},{"at":920,"v":0}]}],["words",{"subject":"words","draw":{"kind":"words","text":"playing · playhead 0.520 s of 0.000–36.600 s buffered · n1 primary view 0 era 1 · n2 follower view 0 era 1 · n3 follower view 0 era 1 · n1 lead 221 ms of window 341 ms · n2 lead 400 ms of window 520 ms · n3 lead 400 ms of window 520 ms"},"keys":null}],["ball:6",{"subject":"ball:6","draw":{"kind":"ball","from":2,"to":1},"keys":[{"at":688,"v":0},{"at":793,"v":1}]}],["ball:7",{"subject":"ball:7","draw":{"kind":"ball","from":1,"to":2},"keys":[{"at":741,"v":0},{"at":825,"v":1}]}],["ball:8",{"subject":"ball:8","draw":{"kind":"ball","from":1,"to":3},"keys":[{"at":741,"v":0},{"at":920,"v":1}]}],["cell:1:3",{"subject":"cell:1:3","draw":{"kind":"cell","node":1,"slot":3,"view":0,"tint":0,"committed":true,"applied":true},"keys":null}]]`
];

/**
 * Loads the committed story fixture through the REAL barrel perimeter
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
    let previousAt = -1;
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
      // The crate's numbering law: rows are stably sorted by display
      // `at` inside the block; `seq` is contiguous and BLOCK-LOCAL
      // (0..len-1, the seam reboots it). The global claim: `at` never
      // decreases across the whole stream.
      for (const [index, row] of block.rows.entries()) {
        const typed = /** @type {any} */ (row);
        assert(
          typed.at >= previousAt,
          `display at never decreases across the story: ${JSON.stringify(typed)}`,
        );
        assertEqual(
          typed.seq,
          index,
          `seq is the block-local row index: ${JSON.stringify({ at: typed.at, seq: typed.seq })}`,
        );
        previousAt = typed.at;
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

  test("uvrscope.story.every-fixture-row-passes-the-real-barrel", async () => {
    // THE SWAP (merge round 2): the contract reads the generated
    // barrel, the fictional local copy's symbols are gone from the
    // import graph, and every fixture row validates against the REAL
    // validators.
    const contractResponse = await fetch(new URL("../web/uvrscope/timeline-contract.mjs", import.meta.url));
    assert(contractResponse.ok, "the contract module exists");
    const source = await contractResponse.text();
    assert(
      !/validateTimelineRowV3|validateTimelineBlockV3|isUint32V3|drawV3/.test(source),
      "the local fictional v3 validator's symbols are gone from the contract",
    );
    assert(
      /from "\..*validators\.mjs"/.test(source),
      "the contract imports the real generated barrel",
    );
    const blocks = await loadStory();
    for (const [index, block] of blocks.entries()) {
      assertEqual(validateTimelineBlock(block).length, 0, `story block ${String(index)} passes the real barrel`);
      for (const [position, row] of block.rows.entries()) {
        const errors = validateTimelineRow(row);
        assertEqual(
          errors.length,
          0,
          `story block ${String(index)}, row ${String(position)} passes the real barrel: ${JSON.stringify(errors[0] ?? null)}`,
        );
      }
    }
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
    // The REAL warp draws the fire as the drop glyph's take landing on
    // the H+Θ+T beat — slide every take one millisecond off its beat
    // and the opening carries drops with no timeout fire at all.
    const gutted = blocks.map((block) => ({
      ...block,
      rows: block.rows.map((row) => {
        const typed = /** @type {any} */ (row);
        if (typed._type === "take" && typeof typed.subject === "string" && typed.subject.startsWith("drop:")) {
          return { ...typed, at: typed.at + 1 };
        }
        return row;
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
    const window = STORY_DENSITY_WINDOW_MS;
    const rows = rowsOf(blocks);

    // The REAL story's beat rows alone hold 15+ distinct instants
    // inside the density window (the drop glyphs' puts and takes, the
    // election, EIGHT commit-flip instants), so gutting everything
    // else can never reach the floor: the surgery keeps ONLY one whole
    // drop pair short, the first cascade's instant, and the election —
    // clauses 1-5 all survive, the groups land under the floor.
    /** @type {Map<string, { put: number, take: number }>} */
    const pairs = new Map();
    for (const row of rows) {
      if (
        typeof row.subject !== "string" || !row.subject.startsWith("drop:")
        || row.at >= window
      ) {
        continue;
      }
      const entry = pairs.get(row.subject) ?? { put: Number.MAX_SAFE_INTEGER, take: -1 };
      if (row._type === "put") entry.put = Math.min(entry.put, row.at);
      if (row._type === "take") entry.take = Math.max(entry.take, row.at);
      pairs.set(row.subject, entry);
    }
    // The victim: the LATEST drop pair complete inside the window.
    let victim = "";
    let victimPut = -1;
    for (const [subject, entry] of pairs) {
      if (entry.take < window && entry.put < window && entry.put > victimPut) {
        victim = subject;
        victimPut = entry.put;
      }
    }
    assert(victim !== "", "the density window carries a complete drop pair to sacrifice");

    // The cascade's home instant: the first false→true cell flip.
    /** @type {Map<string, boolean>} */
    const cellState = new Map();
    let cascadeAt = -1;
    for (const row of rows) {
      if (row._type !== "put" || row.draw?.kind !== "cell" || typeof row.subject !== "string") continue;
      const committed = row.draw.committed === true;
      const was = cellState.get(row.subject);
      if (was === false && committed && cascadeAt < 0 && row.at < window) cascadeAt = row.at;
      cellState.set(row.subject, committed);
    }
    assert(cascadeAt >= 0, "the cascade lives inside the density window");

    const kept = new Set();
    for (const row of rows) {
      if (row.at >= window) continue;
      const isDrop = typeof row.subject === "string" && row.subject.startsWith("drop:");
      const isElection = row._type === "put" && row.draw?.kind === "server" && (row.draw?.view ?? 0) > 0;
      const isCascade = row._type === "put" && row.draw?.kind === "cell" && row.at === cascadeAt;
      if ((isDrop && row.subject !== victim) || isElection || isCascade) kept.add(row.at);
    }
    assertEqual(kept.size, STORY_MIN_FACT_GROUPS - 1, "the gut lands exactly one instant under the floor");

    const gutted = blocks.map((block) => ({
      ...block,
      rows: block.rows.filter((row) => {
        const typed = /** @type {any} */ (row);
        if (typeof typed.subject === "string" && typed.subject === victim) {
          return false; // the sacrificed pair goes entirely
        }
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
    const rows = /** @type {import("../web/uvrscope/timeline-contract.mjs").TimelineRow[]} */ (
      /** @type {unknown} */ (rowsOf(blocks))
    );

    // The playheads DERIVE from the real story's own beats: the first
    // volley's mid-glide, the drop's hold, the timeout's breath, the
    // vote volley, the commit cascade — display instants, always.
    const firstBallPut = rows.find((row) => row._type === "put" && row.draw?.kind === "ball");
    const dropPut = rows.find(
      (row) => row._type === "put" && typeof row.subject === "string" && row.subject.startsWith("drop:"),
    );
    const electionPut = rows.find(
      (row) => row._type === "put" && row.draw?.kind === "server" && (row.draw?.view ?? 0) > 0,
    );
    let cascadeAt = -1;
    /** @type {Map<string, boolean>} */
    const cellState = new Map();
    for (const row of rows) {
      if (row._type !== "put" || row.draw?.kind !== "cell" || typeof row.subject !== "string") continue;
      const committed = row.draw?.committed === true;
      const was = cellState.get(row.subject);
      if (was === false && committed && cascadeAt < 0) cascadeAt = row.at;
      cellState.set(row.subject, committed);
    }
    const missing = [];
    if (firstBallPut === undefined) missing.push("a volley");
    if (dropPut === undefined) missing.push("a drop");
    if (electionPut === undefined) missing.push("an election");
    if (cascadeAt < 0) missing.push("a commit cascade");
    assertEqual(missing.length, 0, `the real story carries its beats: missing ${missing.join(", ")}`);

    const dropAt = /** @type {{ at: number }} */ (dropPut).at;
    const playheads = [
      /** @type {{ at: number }} */ (firstBallPut).at + STORY_BEATS.glideMs / 2,
      dropAt + STORY_BEATS.dropHoldMs / 2,
      dropAt + STORY_BEATS.dropHoldMs + STORY_BEATS.timeoutMs / 2,
      /** @type {{ at: number }} */ (electionPut).at,
      cascadeAt,
    ];
    const goldens = playheads.map((playhead) => displayBytes(resolveDisplay(rows, playhead)));
    for (let index = 0; index < goldens.length; index += 1) {
      assertEqual(
        goldens[index],
        STORY_GOLDENS[index],
        `the display golden #${String(index)} at playhead ${String(playheads[index])} is pinned (re-pinned from the real re-cut)`,
      );
    }
    // Roll-back replays byte-identically at every golden (I6).
    const resolver = createRowResolver(rows);
    const sweep = [...playheads, ...[...playheads].reverse(), playheads[0]];
    for (const playhead of sweep) {
      assertEqual(
        displayBytes(resolver.at(playhead)),
        goldens[playheads.indexOf(playhead)] ?? displayBytes(resolveDisplay(rows, playhead)),
        `scrub back to ${String(playhead)} display ms reproduces its golden bytes`,
      );
    }
  });
}
