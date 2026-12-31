/**
 * The transport seam, MOCKED this pass (the Worker service of ticket
 * 1641 is still landing): an in-page adapter that speaks the SAME
 * contract — `tape_open` / `tape_next` request frames in, `tape-slab`
 * union replies out — validated with the barrel validators BOTH ways.
 * Requests are checked before anything happens (a frame failing the
 * JTD contract is refused by name, never half-interpreted), replies
 * are checked and frozen before they leave, and `acceptTapeReply` is
 * the client-side gate the page re-checks every reply with. At
 * integration the real Worker swaps in behind this one seam and
 * nothing else in the front end changes.
 *
 * Carried under the RaftScope port's ISC carriage law (decision-log
 * entry 19), <https://github.com/ongardie/raftscope>: this file is the
 * page's tape seam, part of the ported set's carriage.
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
import { validateTapeRequest, validateTapeSlab } from "../validators.mjs";

/**
 * One refusal frame (the union's `tape_refusal` variant).
 *
 * @typedef {{ _type: "tape_refusal", run_id: string, reason: string }} TapeRefusal
 */

/**
 * The reply union, exactly B0's discriminated tape-slab union.
 *
 * @typedef {import("../tape/generator.mjs").TapeSlab | TapeRefusal} TapeReply
 */

/**
 * The mocked adapter: one universe over the committed fixture slabs,
 * forward-only, holding by name past the last one.
 *
 * @typedef {object} FixtureTransport
 * @property {(request: unknown) => Promise<TapeReply>} send answer one request frame
 * @property {() => void} close drop the live universe
 */

/**
 * The client-side gate: validate and freeze every reply before the
 * page uses it — the second check, because anything can construct a
 * message. An invalid reply throws with its diagnostics and never
 * reaches application code.
 *
 * @param {unknown} reply one reply frame off the seam
 * @returns {TapeReply} the validated, frozen reply
 */
export function acceptTapeReply(reply) {
  const errors = validateTapeSlab(reply);
  if (errors.length > 0) {
    throw new Error(`invalid tape reply: ${JSON.stringify(errors[0])}`);
  }
  return structuralFreeze(/** @type {TapeReply} */ (reply));
}

/**
 * Parses fixture bytes (or any decoded JSON) into the frozen slab
 * array the adapter serves: every envelope validated against the B0
 * union, zero rows refused, fail closed and name the row. The page and
 * the batteries share this perimeter.
 *
 * @param {unknown} parsed the decoded fixture file (a JSON array)
 * @returns {import("../tape/generator.mjs").TapeSlab[]} the validated, frozen slabs
 */
export function readFixtureSlabs(parsed) {
  if (!Array.isArray(parsed)) {
    throw new Error("fixture tape must be a JSON array of slab envelopes");
  }
  /** @type {import("../tape/generator.mjs").TapeSlab[]} */
  const slabs = [];
  parsed.forEach((row, index) => {
    const errors = validateTapeSlab(row);
    if (errors.length > 0) {
      throw new Error(`fixture slab ${String(index)} is invalid: ${JSON.stringify(errors)}`);
    }
    slabs.push(structuralFreeze(/** @type {import("../tape/generator.mjs").TapeSlab} */ (row)));
  });
  if (slabs.length === 0) {
    throw new Error("fixture tape carries no slabs");
  }
  return slabs;
}

/**
 * Constructs the mocked adapter over the fixture slabs. `tape_open`
 * starts (or RESTARTS — regeneration is restart at t=0, decision-log
 * entry 25) the one live universe at slab zero; `tape_next` walks it
 * forward by exact index and, past the last fixture, HOLDs with a
 * named refusal — the page decides whether to loop (re-open) or hold
 * at the buffer's end on that refusal.
 *
 * @param {object} spec
 * @param {import("../tape/generator.mjs").TapeSlab[]} spec.slabs the fixture slabs, in buffer order
 * @returns {FixtureTransport}
 */
export function createFixtureTransport({ slabs }) {
  if (!Array.isArray(slabs) || slabs.length === 0) {
    throw new Error("createFixtureTransport: the adapter needs at least one fixture slab");
  }
  /** The live universe: the fixture run and the index it expects next. */
  let live = { runId: "", nextIndex: 0 };

  /**
   * A refusal, validated against the union before it leaves.
   *
   * @param {string} runId
   * @param {string} reason
   * @returns {TapeReply}
   */
  const refuse = (runId, reason) => {
    const frame = /** @type {TapeRefusal} */ ({ _type: "tape_refusal", run_id: runId, reason });
    const errors = validateTapeSlab(frame);
    if (errors.length > 0) {
      throw new Error(`the adapter built an invalid refusal: ${JSON.stringify(errors)}`);
    }
    return structuralFreeze(frame);
  };

  /**
   * A slab reply, validated and frozen before it leaves.
   *
   * @param {import("../tape/generator.mjs").TapeSlab} envelope
   * @returns {TapeReply}
   */
  const answer = (envelope) => {
    const errors = validateTapeSlab(envelope);
    if (errors.length > 0) {
      throw new Error(`the adapter built an invalid slab: ${JSON.stringify(errors)}`);
    }
    return structuralFreeze(envelope);
  };

  return {
    send: async (request) => {
      if (typeof request !== "object" || request === null || Array.isArray(request)) {
        return refuse("", "tape_request: not a tape frame");
      }
      const requestErrors = validateTapeRequest(request);
      if (requestErrors.length > 0) {
        return refuse("", `tape_request: ${JSON.stringify(requestErrors[0])}`);
      }
      const frame = /** @type {{ _type: string, seed?: string, topology?: { members: Array<{ system: string, node: string, weight: number }> }, run_id?: string, index?: number }} */ (request);
      if (frame._type === "tape_open") {
        const topology = frame.topology;
        if (topology === undefined || topology.members.length === 0) {
          return refuse("", "tape_open: the roster is empty");
        }
        // Restart at t=0: the walk's index resets with the universe.
        const first = slabs[0];
        if (first === undefined) {
          return refuse("", "tape_open: the fixture tape carries no slab zero");
        }
        live = { runId: first.run_id, nextIndex: 1 };
        return answer(first);
      }
      if (frame.run_id !== live.runId) {
        return refuse(frame.run_id ?? "", "tape_next: unknown or stale run_id");
      }
      const wanted = frame.index ?? -1;
      if (wanted !== live.nextIndex) {
        return refuse(
          live.runId,
          `tape_next: expected index ${String(live.nextIndex)}, got ${String(wanted)}`,
        );
      }
      const next = slabs[wanted];
      if (next === undefined) {
        return refuse(
          live.runId,
          `tape_next: the fixture buffer is held at slab ${String(slabs.length - 1)} (no more fixture slabs)`,
        );
      }
      live = { runId: live.runId, nextIndex: wanted + 1 };
      return answer(next);
    },

    close: () => {
      live = { runId: "", nextIndex: 0 };
    },
  };
}
