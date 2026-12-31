/**
 * The tape generator (`.tmp/report-plan-tape.md` section 2's B3 row;
 * decision-log entries 20–26): the slab runner over the existing engine.
 * One universe per generator — `assembleCluster` and `createRunClock`
 * composed over an INERT clock (no timer is ever armed; the core stays
 * timer-free, entry 3) and ONE seeded stream (entry 20) feeding both draw
 * sites, so the whole run is a deterministic function of
 * `(seed, topology)`.
 *
 * The generator drives `run.step()` — the pop-one drain law — while the
 * queue's head is due strictly before the window's `to`, stamps `seq` in
 * emission order (`(at, seq)` is the tape's total order), validates and
 * `structuralFreeze`s every event against the B0 schemas (fail closed,
 * naming the slab and the event index), and cuts the slab at the
 * half-open window `[n * slab_ms, (n + 1) * slab_ms)`: an event at
 * exactly `to` is still queued and belongs to the NEXT slab.
 *
 * The genesis `membership` leads slab 0 (seq 0, at 0). Slab n+1 continues
 * the SAME universe object — never re-seeded, never replayed:
 * `first_seq` = `last_seq` + 1 of the slab before, `from` = `to`, and a
 * flight crossing the seam keeps its message `id` (the emitters own the
 * correlation, ticket B2). The dispatch guard is the run-clock's
 * `onFault`: a fault thrown inside a dispatch is recorded as a `fault`
 * fact stamped with that dispatch's logical time, and the run survives.
 *
 * `slab_ms` is a parameter (entry 26; default 100 logical ms — ONE SLAB
 * IS ABOUT TEN SECONDS OF PLAYBACK: report-pace section 6's measured
 * two-clock law advances the model at 1 logical-ms per 100 wall-ms
 * ("1/100x"), so 10 000 wall-ms of play spans 100 logical ms). The
 * seed is an arbitrary string (entry 25: the default seed starts every
 * run and every test).
 */
import { hex32 } from "../bytes.mjs";
import { SIM_CONFIG } from "../config.mjs";
import { assembleCluster } from "../main.mjs";
import { createRunClock } from "../run-clock.mjs";
import { structuralFreeze } from "../structural-freeze.mjs";
import { validateTapeEvent, validateTapeSlab } from "../validators.mjs";
import { DEFAULT_SEED, createStream, hash64 } from "./rng.mjs";

/** The gentle client rate — `run-clock.mjs`'s one spontaneous message per this many sim ms. */
const CLIENT_INTERVAL_MS = 500;

/** The documented prime: the chains' first ticks land at `base + 1`, base held at zero. */
const PRIME_LEAD_MS = 1;

/** The default slab window: ten seconds of PLAYBACK at the 1/100 pace — 10 000 wall-ms / 100 (entry 26; report-pace section 6). */
const DEFAULT_SLAB_MS = 100;

/**
 * One stamped tape event: the B0 schema's `_type`, `at` and `seq` first,
 * the fact fields after them (keys in schema field order — the
 * determinism law compares `JSON.stringify`).
 *
 * @typedef {{ _type: string, at: number, seq: number } & Record<string, unknown>} TapeEvent
 */

/**
 * The slab envelope's config block, exactly the B0 schema's fields.
 *
 * @typedef {object} SlabConfig
 * @property {number} slab_ms
 * @property {number} replica_count
 * @property {number} tick_mean_ms
 * @property {number} tick_jitter_ms
 * @property {number} primary_timeout_ticks
 * @property {number} latency_base_ms
 * @property {number} latency_jitter_ms
 * @property {number} client_interval_ms
 */

/**
 * One slab envelope: the B0 `slab` variant, literal keys in schema field
 * order, validated and frozen before it leaves this module.
 *
 * @typedef {object} TapeSlab
 * @property {string} _type
 * @property {string} run_id
 * @property {number} index
 * @property {number} from
 * @property {number} to
 * @property {number} first_seq
 * @property {number} last_seq
 * @property {string} seed
 * @property {string} seed_hash
 * @property {{ members: Array<{ system: string, node: string, weight: number }> }} topology
 * @property {SlabConfig} config
 * @property {TapeEvent[]} events
 */

/**
 * The generator: one live universe, cut into slabs, forward-only.
 *
 * @typedef {object} TapeGenerator
 * @property {() => TapeSlab} generate cut the NEXT slab from the one live universe
 * @property {() => void} free release every wrapper
 * @property {string} runId the run id stamped into every envelope
 * @property {string} seed the seed string this universe draws from
 * @property {number} slabMs the slab window, logical ms
 */

/**
 * Assembles one universe: the seeded stream feeds BOTH draw sites (the
 * network's delay and the chain's re-arm), the collector stamps `seq`
 * where the facts are emitted, and the run-clock's dispatch guard records
 * `fault`s — all over a clock that arms nothing.
 *
 * @param {object} spec
 * @param {Uint8Array<ArrayBuffer>} spec.bytes the compiled module bytes
 * @param {import("../store.mjs").HostStorage} spec.storage the Web-Storage substrate this universe writes through
 * @param {string} [spec.seed] the arbitrary seed string; defaults to `DEFAULT_SEED`
 * @param {string} [spec.runId] the run id stamped into every envelope
 * @param {number} [spec.slabMs] the slab window, logical ms; defaults to the standing 100 (about 10 s of play)
 * @returns {Promise<TapeGenerator>}
 */
export async function createTapeGenerator({ bytes, storage, seed = DEFAULT_SEED, runId = "tape", slabMs = DEFAULT_SLAB_MS }) {
  if (!Number.isInteger(slabMs) || slabMs < 1 || slabMs > 0xffffffff) {
    throw new Error(`slab_ms must be a uint32 of at least 1, got ${String(slabMs)}`);
  }

  /** The roster as the tape speaks it: 32-hex identities, unit weights. */
  /** @type {Array<{ system: string, node: string, weight: number }>} */
  const members = [];
  for (let index = 1; index <= SIM_CONFIG.replicaCount; index += 1) {
    members.push({ system: hex32(index), node: hex32(index), weight: 1 });
  }

  /** The seed's 64-bit hash as 16 zero-padded hex digits: the envelope's `seed_hash`. */
  const seedHash = hash64(seed).toString(16).padStart(16, "0");

  /** The emission counter: global, monotone, continuing across slabs. */
  let nextSeq = 0;
  /** The slab being cut: its index (for naming) and its stamped events. */
  let index = 0;
  /** @type {TapeEvent[]} */
  let current = [];
  /** The dispatch the guard is inside: its logical time and host. */
  let currentAt = 0;
  let currentHost = "";

  /**
   * Stamps one raw fact: insert `seq` in emission order, validate against
   * the B0 event schema (fail closed, naming the slab and the event
   * index), freeze, and append.
   *
   * @param {{ _type: string, at: number } & Record<string, unknown>} raw the fact as its emitter held it
   * @returns {void}
   */
  const stamp = (raw) => {
    const { _type, at, ...rest } = raw;
    const event = { _type, at, seq: nextSeq, ...rest };
    const errors = validateTapeEvent(event);
    if (errors.length > 0) {
      throw new Error(
        `tape-slab slab ${String(index)}, event ${String(current.length)}: ${JSON.stringify(errors)}`,
      );
    }
    structuralFreeze(event);
    current.push(event);
    nextSeq += 1;
  };

  /** The emitters' sink: every host-obligation fact, stamped where it happens. */
  const collect = (/** @type {{ _type: string, at: number } & Record<string, unknown>} */ raw) => {
    stamp(raw);
  };

  /** The dispatch guard (plan §1.1): a fault escaping a dispatch is a `fault` fact at that dispatch's own logical time. */
  const recordFault = (/** @type {unknown} */ cause) => {
    const action = cause instanceof Error ? cause.message : String(cause);
    stamp({ _type: "fault", at: currentAt, host: currentHost, action });
  };

  /** The inert clock: `now` reads the warp accumulation, `sleep` arms NOTHING — the callback never runs, so no timer exists anywhere in the universe (entries 3 and 7). */
  let warped = 0;
  const clock = {
    now: () => warped,
    sleep: () => 0,
    cancel: () => {},
    warp: (/** @type {number} */ delta) => {
      warped += delta;
    },
  };

  /** ONE stream for the whole universe: the network's delay draws and the chain's re-arms consume the same position (the documented order, entry 20). */
  const rng = createStream(seed).draw;

  const assembly = await assembleCluster({ bytes, storage, runId, rng, onEvent: collect });
  const run = createRunClock({
    assembly,
    clock,
    onFault: recordFault,
    onChange: () => {},
    rng,
    // The run-clock's seam: every tick dispatch re-arms its chain and
    // stamps `{host, next_due}` — without this sink the tick facts were
    // silently lost between emitter and slab (the gap check's defect).
    onEvent: collect,
  });

  return Object.freeze({
    runId,
    seed,
    slabMs,

    generate: () => {
      const from = index * slabMs;
      const to = (index + 1) * slabMs;
      if (to > 0xffffffff) {
        throw new Error(`the slab window overflows uint32 at index ${String(index)}`);
      }
      const firstSeq = nextSeq;
      current = [];
      if (index === 0) {
        // The genesis membership: the roster the universe boots with.
        stamp({ _type: "membership", at: 0, members });
      }
      // The pop-one drain: while the head is due before `to`, one
      // activation dispatches exactly that head (the run-clock's law).
      for (;;) {
        const head = assembly.queue.peek();
        if (head === null) {
          if (run.phase() !== "assembled") {
            break;
          }
          // Never primed: the documented prime arms the first ticks at
          // `simNow() + 1`, sim time held at zero until then. If that
          // head would not be due before `to`, this slab closes without
          // priming — the half-open law holds and the next slab primes.
          const primeDue = run.simNow() + PRIME_LEAD_MS;
          if (!(primeDue < to)) {
            break;
          }
          currentAt = primeDue;
          const first = assembly.wrappers[0];
          currentHost = first === undefined ? "" : first.host;
          run.step();
          continue;
        }
        if (!(head.due < to)) {
          break;
        }
        currentAt = head.due;
        currentHost = head.event.kind === "client" ? "" : head.event.wrapper.host;
        run.step();
      }
      /** @type {TapeSlab} */
      const envelope = {
        _type: "slab",
        run_id: runId,
        index,
        from,
        to,
        first_seq: firstSeq,
        last_seq: nextSeq - 1,
        seed,
        seed_hash: seedHash,
        topology: { members },
        config: {
          slab_ms: slabMs,
          replica_count: SIM_CONFIG.replicaCount,
          tick_mean_ms: SIM_CONFIG.tickMeanMs,
          tick_jitter_ms: SIM_CONFIG.tickJitterMs,
          primary_timeout_ticks: SIM_CONFIG.primaryTimeoutTicks,
          latency_base_ms: SIM_CONFIG.latencyBaseMs,
          latency_jitter_ms: SIM_CONFIG.latencyJitterMs,
          client_interval_ms: CLIENT_INTERVAL_MS,
        },
        events: current,
      };
      const envelopeErrors = validateTapeSlab(envelope);
      if (envelopeErrors.length > 0) {
        throw new Error(`tape-slab slab ${String(index)}: ${JSON.stringify(envelopeErrors)}`);
      }
      structuralFreeze(envelope);
      index += 1;
      return envelope;
    },

    free: () => {
      run.stop();
      assembly.free();
    },
  });
}
