/**
 * The story tape battery (design v3 R4): THE ONE re-recorded tape —
 * scripted opening (S1 a complete round, S2 the cut and the one-shot
 * fault, S3 recovery), all twelve variants present, contiguous
 * `first_seq`/`last_seq` across the eight slabs, and the cut itself
 * byte-reproducible (a fresh cut equals the committed file, decision-log
 * 20–23's determinism law over the scripted nemesis). Fail closed and
 * name whatever the story loses. Plain assertions: the same module runs
 * under bun and in the browser.
 */
import { cutStoryTape, STORY_SLAB_MS, STORY_TOTAL_MS, SCRIPT } from "./tape-story-cut.mjs";
import { assert, assertEqual, test } from "./harness.mjs";
import { validateTapeSlab } from "../web/validators.mjs";

/** The committed story tape's bytes (the fixture file, read-only). */
const STORY_URL = new URL("../web/tape/story-tape-uvr-default.json", import.meta.url);

/** The twelve-variant union the story must cover (fail closed). */
const TWELVE = Object.freeze([
  "membership", "tick", "client", "msg_send", "msg_drop", "msg_recv",
  "log_write", "journal_write", "frontier", "commit", "refuse", "fault",
]);

/**
 * Loads and validates the committed story.
 *
 * @returns {Promise<Array<Record<string, unknown>>>} the eight envelopes
 */
async function loadStory() {
  const response = await fetch(STORY_URL);
  assert(response.ok, `the story tape fetches (HTTP ${String(response.status)})`);
  const slabs = await response.json();
  assert(Array.isArray(slabs) && slabs.length > 0, "the story is an array of slabs");
  for (const [index, slab] of slabs.entries()) {
    assertEqual(
      validateTapeSlab(slab).length,
      0,
      `story slab ${String(index)} validates against the tape contract`,
    );
  }
  return slabs;
}

/**
 * Registers the story tape batteries.
 *
 * @returns {void}
 */
export function registerTapeStoryTests() {
  test("tape-story.the-cut-reproduces-the-committed-bytes", async () => {
    const response = await fetch(STORY_URL);
    assert(response.ok, `the committed story fetches (HTTP ${String(response.status)})`);
    const committed = await response.text();
    const fresh = await cutStoryTape();
    assertEqual(
      fresh,
      committed,
      "the scripted nemesis run is deterministic: a fresh cut equals the committed tape byte for byte",
    );
  });

  test("tape-story.the-scripted-opening-carries-s1-s2-s3-in-order", async () => {
    const slabs = await loadStory();
    /** @type {Array<Record<string, unknown>>} */
    const flat = slabs.flatMap((slab) => /** @type {Array<Record<string, unknown>>} */ (slab.events));
    /**
     * The first index of a variant (optionally filtered).
     *
     * @param {string} type
     * @param {((event: Record<string, unknown>) => boolean)} [predicate]
     * @returns {number}
     */
    const indexOf = (type, predicate) =>
      flat.findIndex((event) => event._type === type && (predicate === undefined || predicate(event)));
    // S1: a complete round commits BEFORE the nemesis.
    const firstDrop = indexOf("msg_drop");
    assert(firstDrop >= 0, "the story carries a drop (S2)");
    const commitsBefore = flat
      .slice(0, firstDrop)
      .filter((event) => event._type === "commit").length;
    assert(
      commitsBefore >= 1,
      `S1: a full round commits before the drop: ${String(commitsBefore)} commits`,
    );
    // S2: the drop, then the timer fire (fault), then the election.
    const firstFault = indexOf("fault");
    assert(firstFault > firstDrop, "S2: the fault fires after the drop (the timeout beat)");
    const viewChange = flat.findIndex(
      (event) =>
        event._type === "frontier" &&
        Number(event.at ?? -1) > 0 &&
        Number(event.view) >= 1,
    );
    assert(
      viewChange > firstDrop,
      "S2: the election/view change follows the drop (the cut's silence forced it)",
    );
    // S3: fills and commits RESUME after the new view.
    const recoveryCommit = flat.findIndex(
      (event, index) => index > viewChange && event._type === "commit",
    );
    assert(recoveryCommit > viewChange, "S3: a commit resumes after the view change");
    // The script's seams are where they were scripted.
    const dropAt = Number(flat[firstDrop]?.at ?? -1);
    assert(
      typeof dropAt === "number" && dropAt >= SCRIPT.cutAt,
      `the first drop rides the scripted cut instant (>= ${String(SCRIPT.cutAt)}): ${String(dropAt)}`,
    );
  });

  test("tape-story.all_twelve_variants_and_contiguous_slabs", async () => {
    const slabs = await loadStory();
    assertEqual(
      slabs.length * STORY_SLAB_MS,
      STORY_TOTAL_MS,
      "the story spans eight windows of the standing slab",
    );
    /** @type {Set<string>} */
    const seen = new Set();
    /** @type {number | null} */
    let previousLast = null;
    for (const [index, slab] of slabs.entries()) {
      const events = /** @type {Array<Record<string, unknown>>} */ (slab.events);
      for (const event of events) {
        seen.add(String(event._type));
      }
      assertEqual(slab.from, index * STORY_SLAB_MS, `slab ${String(index)} opens on its window`);
      if (previousLast !== null) {
        assertEqual(
          slab.first_seq,
          previousLast + 1,
          `slab ${String(index)} continues the emission sequence without a gap`,
        );
      }
      previousLast = Number(slab.last_seq);
    }
    const missing = TWELVE.filter((variant) => !seen.has(variant));
    assertEqual(
      missing.join(","),
      "",
      `every one of the twelve tape variants is present somewhere: missing ${missing.join(",")}`,
    );
    // The drama density the design measured as absent.
    const all = slabs.flatMap((slab) =>
      /** @type {Array<Record<string, unknown>>} */ (slab.events));
    assert(
      all.filter((event) => event._type === "msg_drop").length >= 10,
      "the story carries a crowd of drops (the cut's traffic)",
    );
    assertEqual(
      all.filter((event) => event._type === "fault").length >= 1,
      true,
      "the story carries the timer fire",
    );
  });
}
