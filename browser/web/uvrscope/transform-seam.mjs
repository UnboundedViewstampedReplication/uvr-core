/**
 * The transform seam, FIXTURE side (design v2 §5/§6 — the
 * transport-mock pattern again): `transform(tapeBlocks) ->
 * timelineBlocks` behind one shape, so page, player and renderer cannot
 * tell this from the WASM seam that lands at the merge. The fixture
 * mode SERVES the ONE committed pre-recorded timeline fixture by index
 * — the front end runs and tests WITHOUT the backend and WITHOUT the
 * transformer. Every tape block in is validated (`validateTapeSlab`)
 * before anything is served (contract IN), every timeline block out is
 * the frozen, perimeter-validated fixture object (contract OUT) —
 * and because the SAME objects are served every call, the grown
 * buffer's prefix is byte-identical by construction (I7).
 *
 * The seam's shape is fixed for the merge: the WASM loader joins beside
 * `createFixtureTransform` behind the identical `{ transform }` object;
 * the page's `options.transform` swaps them with no other change.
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
import { validateTapeSlab } from "../validators.mjs";
import { validateTimelineBlock } from "./timeline-contract.mjs";

/**
 * The seam's one shape (design §5): the same object the WASM seam
 * returns at the merge.
 *
 * @typedef {object} TransformSeam
 * @property {(tapeBlocks: unknown[]) => import("./timeline-contract.mjs").TimelineBlock[]} transform turn the buffered tape blocks into the timeline blocks to splice
 */

/**
 * Constructs the fixture-backed transform: by tape-block index into the
 * pre-recorded timeline blocks.
 *
 * @param {object} spec
 * @param {import("./timeline-contract.mjs").TimelineBlock[]} spec.blocks the committed timeline fixture, in block order
 * @returns {TransformSeam}
 */
export function createFixtureTransform({ blocks }) {
  if (!Array.isArray(blocks) || blocks.length === 0) {
    throw new Error("createFixtureTransform: the seam needs at least one timeline block");
  }
  for (let index = 0; index < blocks.length; index += 1) {
    const errors = validateTimelineBlock(blocks[index]);
    if (errors.length > 0) {
      throw new Error(`timeline block ${String(index)} is invalid at the seam: ${JSON.stringify(errors[0])}`);
    }
  }

  return {
    transform: (tapeBlocks) => {
      if (!Array.isArray(tapeBlocks)) {
        throw new Error("transform: the tape blocks must be an array");
      }
      // Contract IN: every tape block must be a valid slab envelope
      // before the seam will serve anything (I10), named by index.
      tapeBlocks.forEach((row, index) => {
        const errors = validateTapeSlab(row);
        if (errors.length > 0) {
          throw new Error(`tape block ${String(index)} is invalid: ${JSON.stringify(errors[0])}`);
        }
      });
      if (tapeBlocks.length > blocks.length) {
        throw new Error(
          `no timeline block for tape block ${String(tapeBlocks.length - 1)}: the fixture carries ${String(blocks.length)}`,
        );
      }
      // Contract OUT: the served blocks are the perimeter-validated,
      // frozen fixture objects — the SAME references every call, so the
      // splice prefix is byte-identical by construction (I7).
      return blocks.slice(0, tapeBlocks.length);
    },
  };
}
