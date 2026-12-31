/**
 * The STORY fixture's cut command (design v3, R4/R6): builds the
 * hand-authored story (the MOCK cut — the crate lane's warp + story
 * tape replace the authoring, not the check), runs the LOCAL v3
 * perimeter and then THE FAIL-CLOSED STORY CHECK, and prints only if
 * both pass — a thin story can never ship silently.
 *
 *     bun browser/test/uvrscope-story-cut.mjs \
 *       > browser/web/uvrscope/fixtures/story-fixture-uvr-default.json
 *
 * Stdout is the JSON array of `timeline/2` envelopes; logs go to
 * stderr.
 */
import { readStoryTimelineBlocks } from "../web/uvrscope/timeline-contract.mjs";
import { buildStoryFixture, refuseStoryFixture, STORY_DROP_AT, STORY_ELECTION_AT } from "./uvrscope-story-lib.mjs";

const blocks = buildStoryFixture();
const checked = readStoryTimelineBlocks(blocks);
refuseStoryFixture(checked); // throws by name — nothing prints on a thin story
const rows = checked.reduce((total, block) => total + block.rows.length, 0);
const span = checked.reduce((max, block) => Math.max(max, block.display_to), 0);
console.error(
  `story fixture: ${String(checked.length)} blocks, ${String(rows)} rows, display span ${String(span)} ms `
  + `(drop ${String(STORY_DROP_AT)}, election ${String(STORY_ELECTION_AT)})`,
);
console.log(JSON.stringify(checked, null, 1));
