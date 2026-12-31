/**
 * The STORY fixture's cut command (merge round 2 — THE REAL RE-CUT):
 * the backend lane's scripted story tape, every slab through the REAL
 * `uvr-timeline.wasm` transform (ABI 2, cursor-threaded), validated
 * through the real barrel, then THE FAIL-CLOSED STORY CHECK — nothing
 * prints unless the story is complete.
 *
 *     bun browser/test/uvrscope-story-cut.mjs \
 *       > browser/web/uvrscope/fixtures/story-fixture-uvr-default.json
 *
 * Stdout is the JSON array of `timeline/2` envelopes; the derived beat
 * positions the goldens pin go to stderr.
 */
import { readFixtureSlabs } from "./uvrscope-fixtures.mjs";
import { readTimelineBlocks } from "../web/uvrscope/timeline-contract.mjs";
import { createTimelineTransform } from "../web/uvrscope/transform-seam.mjs";
import { refuseStoryFixture } from "./uvrscope-story-lib.mjs";

const response = await fetch(new URL("../web/tape/story-tape-uvr-default.json", import.meta.url));
if (!response.ok) {
  throw new Error(`story tape is missing (HTTP ${String(response.status)})`);
}
const tapeSlabs = readFixtureSlabs(await response.json());
const seam = await createTimelineTransform();
const checked = readTimelineBlocks(seam.transform(tapeSlabs));
refuseStoryFixture(checked); // throws by name — nothing prints on a thin story

/** @type {Array<any>} */
const rows = /** @type {any} */ (checked.flatMap((block) => block.rows));
const dropPut = rows.find((row) => row._type === "put" && typeof row.subject === "string" && String(row.subject).startsWith("drop:"));
const electionPut = rows.find((row) => row._type === "put" && row.draw?.kind === "server" && (row.draw?.view ?? 0) > 0);
const firstBall = rows.find((row) => row._type === "put" && row.draw?.kind === "ball");
const span = checked.reduce((max, block) => Math.max(max, block.display_to), 0);
console.error(
  `story fixture (REAL): ${String(checked.length)} blocks, ${String(rows.length)} rows, display span ${String(span)} ms;`
  + ` beats: volley ${String(firstBall?.at)}, drop ${String(dropPut?.at)}, election ${String(electionPut?.at)}`,
);
console.log(JSON.stringify(checked, null, 1));
