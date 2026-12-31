/**
 * The timeline contract — THE SWAP (merge round): the two validators
 * are now a RE-EXPORT of the real generated barrel
 * (`validateTimelineRow` / `validateTimelineBlock` from
 * `web/validators.mjs`, generated from
 * `browser/schemas/timeline-{row,block}.jtd.json`). The local fictional
 * hand-written copy retires to `.tmp/retired-timeline-contract-local.mjs`
 * — the seam pattern's fiction gives way to the landed contract, same
 * error-pair shape, same call sites, nothing else moves.
 *
 * What stays HERE: the fixture perimeter (`readTimelineBlocks` — parse,
 * validate every envelope and every ROW through the barrel, freeze,
 * fail closed naming `timeline block N, row M`), the step law's source
 * (`factRowTimes` — non-tick instants, ascending, distinct), and the
 * closed-set constants the batteries pin (four row kinds, six draw
 * kinds, the contract word).
 *
 * THE SWAP (merge round 2): the local fictional v3 validator RETIRES —
 * preserved at `.tmp/retired-timeline-contract-v3-local.mjs` (moved,
 * never removed). The story perimeter now validates through the REAL
 * generated barrel, which carries `timeline/2` (`at` = display ms,
 * `src_at` on put/take/move, the FOUR envelope coordinates): one
 * contract, one validator, both fixtures.
 *
 * Carried under the RaftScope port's ISC carriage law (decision-log
 * entry 19), <https://github.com/ongardie/raftscope>: this file sits in
 * the ported set's directory and the set carries the notice whole.
 *
 * Copyright (c) 2014 Stanford University
 *
 * Permission to use, copy, modify, and distribute this software for any
 * purpose with or without fee is hereby granted, provided that the above
 * copyright notice and this permission notice appear in all copies.
 *
 * THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR(S) DISCLAIM ALL WARRANTIES
 * WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF
 * MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL AUTHORS BE LIABLE FOR
 * ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
 * WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
 * ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF
 * OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.
 */
import { structuralFreeze } from "../structural-freeze.mjs";
import { validateTimelineBlock, validateTimelineRow } from "../validators.mjs";

export { validateTimelineBlock, validateTimelineRow };

/** The four row kinds: the closed `_type` union (design §2). */
export const TIMELINE_ROW_TYPES = Object.freeze(["tick", "put", "take", "move"]);

/** The six draw kinds: the closed nested `put.draw` union (design §2). */
export const TIMELINE_DRAW_KINDS = Object.freeze(["server", "lead", "ball", "drop", "cell", "words"]);

/** The block envelope's contract word (design §1.2). */
export const TIMELINE_CONTRACT = "timeline/2";

/**
 * One timeline block (the landed envelope).
 *
 * @typedef {object} TimelineBlock
 * @property {string} contract
 * @property {number} index
 * @property {number} logical_from
 * @property {number} logical_to
 * @property {number} display_from
 * @property {number} display_to
 * @property {number} first_seq
 * @property {number} last_seq
 * @property {unknown[]} rows
 */

/**
 * A `put` row's nested draw state — the landed schema's transcription
 * (JTD carries no types; the schemas stay canonical).
 *
 * @typedef {{ kind: "server", node: number, label: string, role: "primary" | "follower", down: boolean, view: number, tint: number }
 *   | { kind: "lead", node: number, window: number }
 *   | { kind: "ball", from: number, to: number }
 *   | { kind: "drop", from: number, to: number }
 *   | { kind: "cell", node: number, slot: number, view: number, tint: number, committed: boolean, applied: boolean }
 *   | { kind: "words", text: string }} TimelineDraw
 */

/**
 * One row of the landed union (`timeline/2`): FACT rows (put, take,
 * move) carry `src_at` — the tape instant the fact came from — and
 * tick rows never do (R6 delta b).
 *
 * @typedef {{ _type: "tick", at: number, seq: number }
 *   | { _type: "put", at: number, seq: number, src_at: number, subject: string, draw: any }
 *   | { _type: "take", at: number, seq: number, src_at: number, subject: string }
 *   | { _type: "move", at: number, seq: number, src_at: number, subject: string, keys: Array<{ at: number, v: number }> }} TimelineRow
 */

/**
 * The fixture perimeter: parse a decoded timeline file into frozen
 * blocks — every envelope validated, every ROW validated through the
 * REAL barrel, fail closed naming `timeline block N, row M` (the
 * kernel law, design §1.2).
 *
 * @param {unknown} parsed the decoded file (a JSON array of blocks)
 * @returns {TimelineBlock[]} the validated, frozen blocks
 */
export function readTimelineBlocks(parsed) {
  if (!Array.isArray(parsed)) {
    throw new Error("timeline fixture must be a JSON array of block envelopes");
  }
  /** @type {TimelineBlock[]} */
  const blocks = [];
  parsed.forEach((row, index) => {
    const blockErrors = validateTimelineBlock(row);
    if (blockErrors.length > 0) {
      throw new Error(`timeline block ${String(index)} is invalid: ${JSON.stringify(blockErrors[0])}`);
    }
    const block = /** @type {TimelineBlock} */ (row);
    block.rows.forEach((timelineRow, position) => {
      const rowErrors = validateTimelineRow(timelineRow);
      if (rowErrors.length > 0) {
        throw new Error(
          `timeline block ${String(index)}, row ${String(position)} is invalid: ${JSON.stringify(rowErrors[0])}`,
        );
      }
    });
    blocks.push(structuralFreeze(block));
  });
  if (blocks.length === 0) {
    throw new Error("timeline fixture carries no blocks");
  }
  return blocks;
}

/**
 * The FACT-row instants of a block list: every row's `at` whose kind
 * is NOT `tick`, de-duplicated and ascending — what the player's step
 * walks (design §5: `tick` rows are never stepped to).
 *
 * @param {Array<{ rows: unknown[] }>} blocks
 * @returns {number[]} the fact instants, ascending and distinct
 */
export function factRowTimes(blocks) {
  /** @type {Set<number>} */
  const times = new Set();
  for (const block of blocks) {
    for (const row of block.rows) {
      const typed = /** @type {{ _type: string, at: number }} */ (row);
      if (typed._type !== "tick") {
        times.add(typed.at);
      }
    }
  }
  return [...times].sort((left, right) => left - right);
}


/**
 * One v3 (display-axis) story block.
 *
 * @typedef {object} TimelineBlockV3
 * @property {string} contract
 * @property {number} index
 * @property {number} logical_from
 * @property {number} logical_to
 * @property {number} display_from
 * @property {number} display_to
 * @property {number} first_seq
 * @property {number} last_seq
 * @property {unknown[]} rows
 */

/**
 * The block's display end across BOTH envelope generations: the v3
 * story extent, falling back to the v1 `to` for the conformance
 * corpus — what the player's buffer, slider and refill read.
 *
 * @param {{ display_to?: number, to?: number }} block
 * @returns {number}
 */
export function displayEnd(block) {
  const end = block.display_to ?? block.to;
  if (typeof end !== "number" || !Number.isFinite(end)) {
    throw new Error("displayEnd: the block carries neither display_to nor to");
  }
  return end;
}

/**
 * The STORY fixture's perimeter: v3 envelopes and v3 rows through the
 * REAL barrel, fail closed naming `story block N` / `story block
 * N, row M`, frozen — the same kernel law as `readTimelineBlocks`.
 *
 * @param {unknown} parsed the decoded file (a JSON array of blocks)
 * @returns {TimelineBlockV3[]} the validated, frozen blocks
 */
export function readStoryTimelineBlocks(parsed) {
  if (!Array.isArray(parsed)) {
    throw new Error("story fixture must be a JSON array of block envelopes");
  }
  /** @type {TimelineBlockV3[]} */
  const blocks = [];
  parsed.forEach((row, index) => {
    const blockErrors = validateTimelineBlock(row);
    if (blockErrors.length > 0) {
      throw new Error(`story block ${String(index)} is invalid: ${JSON.stringify(blockErrors[0])}`);
    }
    const block = /** @type {TimelineBlockV3} */ (row);
    block.rows.forEach((timelineRow, position) => {
      const rowErrors = validateTimelineRow(timelineRow);
      if (rowErrors.length > 0) {
        throw new Error(
          `story block ${String(index)}, row ${String(position)} is invalid: ${JSON.stringify(rowErrors[0])}`,
        );
      }
    });
    blocks.push(structuralFreeze(block));
  });
  if (blocks.length === 0) {
    throw new Error("story fixture carries no blocks");
  }
  return blocks;
}
