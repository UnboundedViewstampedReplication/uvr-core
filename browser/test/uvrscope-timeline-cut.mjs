/**
 * The CONFORMANCE fixture's cut command (merge round 2 — the REAL
 * re-cut, likewise): the committed default-seed tape through the REAL
 * `uvr-timeline.wasm` transform (ABI 2, cursor-threaded), validated
 * through the real barrel. The hand-authored authoring retired with
 * the mocked seam; the warp owns the rows now.
 *
 *     bun browser/test/uvrscope-timeline-cut.mjs \
 *       > browser/web/uvrscope/fixtures/timeline-fixture-uvr-default.json
 *
 * Stdout is the JSON array of `timeline/2` envelopes; logs to stderr.
 */
import { loadFixtureSlabs } from "./uvrscope-fixtures.mjs";
import { readTimelineBlocks } from "../web/uvrscope/timeline-contract.mjs";
import { createTimelineTransform } from "../web/uvrscope/transform-seam.mjs";

const tapeSlabs = await loadFixtureSlabs();
const seam = await createTimelineTransform();
const checked = readTimelineBlocks(seam.transform(tapeSlabs));
const rows = checked.reduce((total, block) => total + block.rows.length, 0);
const span = checked.reduce((max, block) => Math.max(max, block.display_to), 0);
console.error(
  `conformance fixture (REAL): ${String(checked.length)} blocks, ${String(rows)} rows, display span ${String(span)} ms`,
);
console.log(JSON.stringify(checked, null, 1));
