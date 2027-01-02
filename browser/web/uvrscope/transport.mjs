/**
 * The transport seam — ONE shape, two factories (the swap is done:
 * the page runs `createWorkerTransport` over the real Worker service,
 * and the fixture mock `createFixtureTransport` stays injectable for
 * the batteries): `tape_open` / `tape_next` request frames in,
 * `tape-slab` union replies out, validated with the barrel validators
 * BOTH ways. Requests are checked before anything happens (a frame
 * failing the JTD contract is refused by name, never
 * half-interpreted), replies are checked and frozen before they
 * leave, and `acceptTapeReply` is the client-side gate every reply is
 * re-checked with. The seam shape never changes: both factories
 * return `{ send, close }` with `send(request) -> Promise<TapeReply>`.
 *
 * R5 — the `fetchUvr` path split (recorded here so the swap cannot
 * lose it): the in-page transport calls `fetchUvr()` (its relative
 * path resolves against the page — correct); the Worker keeps
 * `worker.mjs`'s site-root anchor (`../../wasm/uvr.wasm`). If one
 * shared path is ever wanted, give `fetchUvr` an optional base
 * parameter (`fetchUvr(base = "")` with
 * `new URL(`wasm/uvr.wasm`, base || location.href)`) — a `main.mjs`
 * change for a future ticket; nothing in `web/tape/**` needs it today.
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
import { hex32 } from "../bytes.mjs";
import { SIM_CONFIG } from "../config.mjs";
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
 * The seam's one shape: both factories return this.
 *
 * @typedef {{ send: (request: unknown) => Promise<TapeReply>, close: () => void }} TapeTransport
 */

/**
 * The Worker surface the page transport needs — satisfied by a real
 * `Worker` and by the batteries' stand-in alike.
 *
 * @typedef {object} WorkerLike
 * @property {(data: unknown) => void} postMessage
 * @property {(type: string, listener: (event: { data: unknown }) => void) => void} addEventListener
 * @property {() => void} [terminate]
 */

/**
 * The SCENARIO an open frame may carry (the nemesis script's three
 * instants — the backend's story channel): ordered `cut_at <=
 * fault_arm_at <= heal_at` by the service's semantic law.
 *
 * @typedef {{ cut_at: number, fault_arm_at: number, heal_at: number }} TapeScenario
 */

/**
 * One `tape_open` frame: seed + genesis roster, plus — on the live
 * story pipe — the scenario the backend spools THE story from, plus
 * the four HTML-author host timeout values the generator's
 * `createTimeoutHost` arms alarms with. Both optional in the schema,
 * so the fixture corpora open without them; BOTH transports validate
 * the same shape through the barrel request validator (the mock gains
 * this shape for free).
 *
 * @typedef {{ _type: "tape_open", seed: string, topology: { members: Array<{ system: string, node: string, weight: number }> }, scenario?: TapeScenario, timeouts?: TapeTimeouts }} TapeOpenFrame
 */

/**
 * The four host timeout values as they ride the wire: canonical
 * uint32 milliseconds, validated by the same JTD contract at the
 * page edge, the worker seam and the generator.
 *
 * @typedef {{ heartbeat_interval_ms: number, election_timeout_unit_ms: number, election_alarm_min_ms: number, election_alarm_max_ms: number }} TapeTimeouts
 */

/**
 * Builds one `tape_open` frame — the page's open law in ONE place, so
 * the page and the batteries cannot drift on the shape.
 *
 * @param {object} spec
 * @param {string} spec.seed the universe's seed
 * @param {{ members: Array<{ system: string, node: string, weight: number }> }} spec.topology the genesis roster
 * @param {TapeScenario} [spec.scenario] the scripted nemesis — the live story pipe only
 * @param {TapeTimeouts} [spec.timeouts] the HTML-author host timeout configuration
 * @returns {TapeOpenFrame}
 */
export function tapeOpenFrame({ seed, topology, scenario, timeouts }) {
  /** @type {TapeOpenFrame} */
  const frame = { _type: "tape_open", seed, topology };
  if (scenario !== undefined) {
    frame.scenario = scenario;
  }
  if (timeouts !== undefined) {
    frame.timeouts = timeouts;
  }
  return frame;
}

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
 * The genesis roster the page derives BEFORE any frame is exchanged
 * (R3): the engine's own law — `SIM_CONFIG.replicaCount` members,
 * `hex32` identities, weight 1. "Until a Worker handshake exists, the
 * page derives the roster from the genesis law it already renders …
 * reading the fixture envelope is the mock's shortcut. The backend
 * validates either way and refuses by name."
 *
 * @returns {Array<{ system: string, node: string, weight: number }>}
 */
export function genesisMembers() {
  /** @type {Array<{ system: string, node: string, weight: number }>} */
  const members = [];
  for (let index = 1; index <= SIM_CONFIG.replicaCount; index += 1) {
    members.push({ system: hex32(index), node: hex32(index), weight: 1 });
  }
  return members;
}

/**
 * One refusal frame, validated against the union and frozen before it
 * leaves — the same seal in both factories.
 *
 * @param {string} runId
 * @param {string} reason
 * @returns {TapeReply}
 */
function sealRefusal(runId, reason) {
  const frame = /** @type {TapeRefusal} */ ({ _type: "tape_refusal", run_id: runId, reason });
  const errors = validateTapeSlab(frame);
  if (errors.length > 0) {
    throw new Error(`the transport built an invalid refusal: ${JSON.stringify(errors)}`);
  }
  return structuralFreeze(frame);
}

/**
 * One slab reply, validated against the union and frozen before it
 * leaves — the same seal in both factories.
 *
 * @param {import("../tape/generator.mjs").TapeSlab} envelope
 * @returns {TapeReply}
 */
function sealSlab(envelope) {
  const errors = validateTapeSlab(envelope);
  if (errors.length > 0) {
    throw new Error(`the transport built an invalid slab: ${JSON.stringify(errors)}`);
  }
  return structuralFreeze(envelope);
}

/**
 * The engine's roster law, mirrored BY NAME (R1) — the refusal strings
 * are `browser/web/tape/backend.mjs` `checkRoster`'s, byte for byte, so
 * the mock cannot accept a roster the real service refuses.
 *
 * @param {ReadonlyArray<{ system: string, node: string, weight: number }>} members
 * @returns {string | null} the named refusal, or null when the roster is the genesis one
 */
function checkRoster(members) {
  if (members.length === 0) {
    return "tape_open: the roster is empty";
  }
  if (members.length !== SIM_CONFIG.replicaCount) {
    const plural = members.length === 1 ? "member" : "members";
    return `tape_open: the topology names ${String(members.length)} ${plural}; this engine provisions ${String(SIM_CONFIG.replicaCount)}`;
  }
  for (let position = 0; position < members.length; position += 1) {
    const member = members[position];
    const genesis = hex32(position + 1);
    if (member === undefined || member.system !== genesis || member.node !== genesis || member.weight !== 1) {
      return `tape_open: member ${String(position + 1)} is not the genesis roster entry ${genesis} with weight 1`;
    }
  }
  return null;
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
  const refuse = sealRefusal;

  /**
   * A slab reply, validated and frozen before it leaves.
   *
   * @param {import("../tape/generator.mjs").TapeSlab} envelope
   * @returns {TapeReply}
   */
  const answer = sealSlab;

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
        if (topology === undefined) {
          // Unreachable for a contract-valid frame (the validator
          // requires topology); kept so the branch cannot rot.
          return refuse("", "tape_open: the roster is empty");
        }
        // R1 — mirror the roster law in the mock: "a `tape_open` whose
        // `topology.members` is not exactly the engine's genesis roster
        // (three members, `system`/`node` = hex32 identity, `weight` 1)
        // is refused by name … so a swap cannot change what the page
        // sees." The wording is `checkRoster`'s, byte for byte.
        const roster = checkRoster(topology.members);
        if (roster !== null) {
          return refuse("", roster);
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
        // R2 — the hold line is fixture-only: "the real backend never
        // refuses past an end (it generates forever):
        // `tape_next: the fixture buffer is held at slab N` must not be
        // treated as contract behaviour. `onBufferEnd: hold` stays a
        // page policy that holds WITHOUT needing the refusal; `loop`
        // re-opens explicitly."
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

/**
 * The page's transport: the REAL Worker service behind the same seam
 * (the swap). The contract carries no correlation id, so frames are
 * POSTED ONE AT A TIME — exactly one request in flight, replies
 * resolve in post order. Every outgoing frame is gated by the same
 * client-side JTD refusal lines as the mock, and every reply passes
 * `acceptTapeReply` before the page sees it: the gap probe's 22/22
 * compat, enforced here (all 22 answers already pass this gate).
 *
 * @param {object} spec
 * @param {WorkerLike} spec.worker the Worker running `web/tape/worker.mjs`
 * @returns {TapeTransport}
 */
export function createWorkerTransport({ worker }) {
  /** The frames whose replies are outstanding, in post order. */
  /** @type {Array<{ request: unknown, resolve: (reply: TapeReply) => void, reject: (fault: Error) => void }>} */
  const posted = [];
  /** The frames waiting to post: one request in flight at a time. */
  /** @type {typeof posted} */
  const queued = [];
  let inFlight = false;
  let closed = false;

  const pump = () => {
    if (closed || inFlight) {
      return;
    }
    const next = queued.shift();
    if (next === undefined) {
      return;
    }
    inFlight = true;
    posted.push(next);
    worker.postMessage(next.request);
  };

  worker.addEventListener("message", (event) => {
    inFlight = false;
    const settled = posted.shift();
    if (settled !== undefined) {
      try {
        settled.resolve(acceptTapeReply(event.data));
      } catch (fault) {
        settled.reject(fault instanceof Error ? fault : new Error(String(fault)));
      }
    }
    pump();
  });

  return {
    send: async (request) => {
      if (typeof request !== "object" || request === null || Array.isArray(request)) {
        return sealRefusal("", "tape_request: not a tape frame");
      }
      const requestErrors = validateTapeRequest(request);
      if (requestErrors.length > 0) {
        return sealRefusal("", `tape_request: ${JSON.stringify(requestErrors[0])}`);
      }
      return new Promise((resolve, reject) => {
        queued.push({ request, resolve, reject });
        pump();
      });
    },

    close: () => {
      closed = true;
      queued.length = 0;
      worker.terminate?.();
    },
  };
}
