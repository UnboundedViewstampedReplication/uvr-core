/**
 * The backend service (`.tmp/report-plan-tape.md` section 2's B4 row;
 * decision-log entries 22–26): `tape_open` / `tape_next` over B3's
 * generator, answering as B0's tape-slab union — a `slab` envelope or a
 * `tape_refusal` BY NAME. Every request frame is validated against
 * `validateTapeRequest` before anything happens (a frame failing the JTD
 * contract is refused, never half-interpreted), every response against
 * `validateTapeSlab` before it leaves (entry 22: the contract holds at
 * EVERY seam, both directions).
 *
 * One `tape_open` starts ONE universe: the seed is hashed into the
 * stream, the roster is provisioned, the genesis `membership` leads slab
 * 0, and the engine behind the minted `run_id` stays alive — WASM
 * instances, the `(due, seq)` queue, the chains, the PRNG position.
 * `tape_next { run_id, index }` continues that same universe,
 * forward-only: an unknown or stale `run_id`, or any index other than the
 * service's next one, is refused by name.
 *
 * REGENERATION IS RESTART AT t=0 (operator ruling, entry 25): every
 * `tape_open` discards every live universe and opens a fresh one at t=0
 * with a fresh `run_id` — no `from`, no fork.
 *
 * The service parameters (entry 26, tunable, named in ONE frozen config
 * object): the default slab window, the buffer's generated and preloaded
 * slab counts, the refill threshold and the worst case.
 */
import { hex32 } from "../bytes.mjs";
import { SIM_CONFIG } from "../config.mjs";
import { fetchUvr } from "../main.mjs";
import { structuralFreeze } from "../structural-freeze.mjs";
import { validateTapeRequest, validateTapeSlab } from "../validators.mjs";
import { createTapeGenerator } from "./generator.mjs";

/**
 * The service's standing parameters (entry 26): one frozen config
 * object, every number tunable at exactly one place. The default slab
 * window is 100 logical ms — ONE SLAB IS ABOUT TEN SECONDS OF PLAYBACK
 * (report-pace section 6: 1 logical-ms = 100 wall-ms, so a
 * 100-logical-ms window plays for 10 wall-s; probe arithmetic in
 * `.tmp/clobber_t8x_03.txt`).
 *
 * @type {Readonly<{ slabMs: number, bufferGeneratedSlabs: number, bufferPreloadedSlabs: number, refillThreshold: number, worstCaseSlabs: number }>}
 */
/** The recorded-story run id: a scenario open carries THE story, and the
 * golden's bytes pin this name (ticket 1670 — one live run at a time by
 * the restart law, so the constant cannot collide). */
export const STORY_RUN_ID = "story";

export const TAPE_SERVICE_CONFIG = Object.freeze({
  slabMs: 100,
  bufferGeneratedSlabs: 1,
  bufferPreloadedSlabs: 1,
  refillThreshold: 0.8,
  worstCaseSlabs: 2,
});

/**
 * One refusal frame (B0's `tape_refusal` variant).
 *
 * @typedef {{ _type: "tape_refusal", run_id: string, reason: string }} TapeRefusal
 */

/**
 * The request union as B0 pins it (narrowed after validation).
 *
 * @typedef {{ _type: "tape_open", seed: string, topology: { members: Array<{ system: string, node: string, weight: number }> }, scenario?: { cut_at: number, fault_arm_at: number, heal_at: number }, timeouts?: { heartbeat_interval_ms: number, election_timeout_unit_ms: number, election_alarm_min_ms: number, election_alarm_max_ms: number } }
 *   | { _type: "tape_next", run_id: string, index: number }} TapeRequest
 */

/**
 * The service's response union.
 *
 * @typedef {import("./generator.mjs").TapeSlab | TapeRefusal} TapeResponse
 */

/**
 * The service: one frame in, one frame out, forward-only.
 *
 * @typedef {object} TapeBackend
 * @property {(request: unknown) => Promise<TapeResponse>} handle answer one request frame
 * @property {() => void} close discard every live universe
 */

/**
 * Constructs the service over the compiled core.
 *
 * @param {object} spec
 * @param {Uint8Array<ArrayBuffer>} [spec.bytes] the compiled module bytes; when omitted, fetched through `fetchBytes`
 * @param {() => Promise<Uint8Array<ArrayBuffer>>} [spec.fetchBytes] the page-layer seam (`fetchUvr`) when no bytes are injected
 * @param {import("../store.mjs").HostStorage} spec.storage the substrate every universe writes through
 * @param {number} [spec.slabMs] the slab window, logical ms; defaults to the standing config
 * @returns {Promise<TapeBackend>}
 */
export async function createTapeBackend({ bytes, fetchBytes = fetchUvr, storage, slabMs = TAPE_SERVICE_CONFIG.slabMs }) {
  const core = bytes ?? (await fetchBytes());
  /** The live universes, by minted run id. */
  /** @type {Map<string, { generator: import("./generator.mjs").TapeGenerator, nextIndex: number }>} */
  const runs = new Map();
  let runCounter = 0;

  /**
   * One refusal, validated against the envelope union before it leaves.
   *
   * @param {string} runId the run the refusal answers (none yet when nothing minted)
   * @param {string} reason the named refusal
   * @returns {TapeRefusal}
   */
  const refuse = (runId, reason) => {
    /** @type {TapeRefusal} */
    const frame = { _type: "tape_refusal", run_id: runId, reason };
    const errors = validateTapeSlab(frame);
    if (errors.length > 0) {
      throw new Error(`the service built an invalid refusal: ${JSON.stringify(errors)}`);
    }
    return structuralFreeze(frame);
  };

  /**
   * A slab response, validated against the envelope union before it
   * leaves (entry 22: both directions).
   *
   * @param {import("./generator.mjs").TapeSlab} envelope
   * @returns {import("./generator.mjs").TapeSlab}
   */
  const answer = (envelope) => {
    const errors = validateTapeSlab(envelope);
    if (errors.length > 0) {
      throw new Error(`the service built an invalid slab: ${JSON.stringify(errors)}`);
    }
    return envelope;
  };

  /**
   * The genesis roster check: the engine provisions exactly
   * `SIM_CONFIG.replicaCount` members with 32-hex identities and unit
   * weights; anything else would make the envelope's topology a lie.
   *
   * @param {ReadonlyArray<{ system: string, node: string, weight: number }>} members
   * @returns {string | null} the named refusal, or null when the roster is the genesis one
   */
  const checkRoster = (members) => {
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
  };

  return {
    /**
     * One request frame in; one response frame out. Every request is
     * validated first (a frame failing the contract is refused by
     * name); every answer is validated before it leaves.
     *
     * @param {unknown} request
     * @returns {Promise<TapeResponse>}
     */
    handle: async (request) => {
      if (typeof request !== "object" || request === null || Array.isArray(request)) {
        return refuse("", "tape_request: not a tape frame");
      }
      const requestErrors = validateTapeRequest(request);
      if (requestErrors.length > 0) {
        return refuse("", `tape_request: ${JSON.stringify(requestErrors[0])}`);
      }
      const frame = /** @type {TapeRequest} */ (request);
      if (frame._type === "tape_open") {
        const roster = checkRoster(frame.topology.members);
        if (roster !== null) {
          return refuse("", roster);
        }
        // The scenario's semantic law (ticket 1670): the script's
        // instants must be ordered — cut, then the arm, then the heal.
        const scenario = frame.scenario;
        if (
          scenario !== undefined &&
          !(
            Number.isInteger(scenario.cut_at) &&
            Number.isInteger(scenario.fault_arm_at) &&
            Number.isInteger(scenario.heal_at) &&
            scenario.cut_at <= scenario.fault_arm_at &&
            scenario.fault_arm_at <= scenario.heal_at
          )
        ) {
          return refuse(
            "",
            "tape_open: scenario instants must satisfy cut_at <= fault_arm_at <= heal_at",
          );
        }
        // The host timeout semantic law: the same election constraints
        // the page's declaration enforces, re-checked at the seam
        // (unit <= min <= max <= 2 × unit, heartbeat < min, the
        // uint32 arc window).
        const timeouts = frame.timeouts;
        if (timeouts !== undefined) {
          const unit = timeouts.election_timeout_unit_ms;
          const min = timeouts.election_alarm_min_ms;
          const max = timeouts.election_alarm_max_ms;
          const heartbeat = timeouts.heartbeat_interval_ms;
          if (
            !(
              Number.isInteger(unit) && Number.isInteger(min) && Number.isInteger(max) && Number.isInteger(heartbeat) &&
              unit >= 1 && unit <= min && min <= max && max <= 2 * unit &&
              heartbeat < min && 2 * unit <= 0xffffffff
            )
          ) {
            return refuse(
              "",
              "tape_open: timeouts must satisfy unit <= min <= max <= 2 × unit, heartbeat < min, 2 × unit <= 4294967295",
            );
          }
        }
        // Restart at t=0 (entry 25): every open discards every live
        // universe — the old run_ids go stale by construction.
        for (const run of runs.values()) {
          run.generator.free();
        }
        runs.clear();
        runCounter += 1;
        // A scenario open carries THE recorded story: its run id is the
        // golden's pinned name (ticket 1670); plain opens mint run-N.
        const runId = scenario !== undefined ? STORY_RUN_ID : `run-${String(runCounter)}`;
        const generator = await createTapeGenerator({
          bytes: core,
          storage,
          seed: frame.seed,
          runId,
          slabMs,
          scenario,
          timeouts: frame.timeouts,
        });
        runs.set(runId, { generator, nextIndex: 1 });
        return answer(generator.generate());
      }
      const run = runs.get(frame.run_id);
      if (run === undefined) {
        return refuse(frame.run_id, "tape_next: unknown or stale run_id");
      }
      if (frame.index !== run.nextIndex) {
        return refuse(
          frame.run_id,
          `tape_next: expected index ${String(run.nextIndex)}, got ${String(frame.index)}`,
        );
      }
      const envelope = run.generator.generate();
      run.nextIndex += 1;
      return answer(envelope);
    },

    close: () => {
      for (const run of runs.values()) {
        run.generator.free();
      }
      runs.clear();
    },
  };
}
