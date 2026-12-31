/**
 * The middle module (`docs/decision-log.md` entry 2): one isolated wrapper
 * per replica, driving its own WASM instance, with the host obligations
 * inside — the journal write-through under the host's key, the
 * UVR_APPLY → UVR_APPLIED cascade (the pattern `route()` implements in
 * `src/maelstrom-host/mod.rs`), and the per-node log — and a
 * message-passing boundary to the page. The core never arms timers: every
 * input the wrapper steps carries the decision's own logical time (the
 * caller stamps `tick` from the scheduler's dispatch `at`). Pure
 * orchestration over the codec family in `./marshaller.mjs`; no DOM, no
 * queue, no timers of its own.
 */

import { hex32, toHex } from "./bytes.mjs";
import { SIM_CONFIG } from "./config.mjs";
import { INPUT_KIND } from "./marshaller.mjs";
import { provisionReplica } from "./replica.mjs";
import {
  drainEffects,
  lastRefusalOf,
  readJournal,
  readPrimaryOf,
  readProgressOf,
  stepInput,
} from "./seam.mjs";

/**
 * The write-through cadence's floor (`browser/README.md`, Replicas): a
 * wrapper's first eight persisted writes land unconditionally; from then
 * on a write lands only when the packed journal's bytes diverge from the
 * stored copy (ticket 1622's bound — `test/write-cadence.mjs` states the
 * same number as the law it pins).
 */
const WRITE_CADENCE_FLOOR = 8;

/**
 * A Web-Storage-shaped journal substrate: `localStorage` in the page, a
 * fake in the batteries. The wrapper writes through it; it never reads a
 * value back into protocol state — the journal is observation
 * (`browser/README.md`, the storage seam).
 *
 * @typedef {object} HostStore
 * @property {(key: string) => string | null} get
 * @property {(key: string, value: string) => void} set
 */

/**
 * The pinned row alphabet of the per-node log: the wrapper's five
 * (`tick`, `deliver`, `send`, `apply`, `refuse`). Extend the union only
 * by editing it here; rows are frozen and JSON-safe (identities 32-hex,
 * u64s decimal strings) because they cross into `localStorage` and
 * `CustomEvent` details.
 *
 * @typedef {"tick" | "deliver" | "send" | "apply" | "refuse"} RowKind
 */

/**
 * One emitted tape fact (decision-log 21): the schema's `_type`, the
 * fact's logical time `at`, and the fact fields in the B0 schema's field
 * order — no `seq`, which the collector stamps in emission order. Every
 * seam module speaks this shape to its injected sink.
 *
 * @typedef {{ _type: string, at: number } & Record<string, unknown>} TapeFact
 */

/**
 * One frozen flight-recorder row.
 *
 * @typedef {object} LogRow
 * @property {RowKind} row
 * @property {number} at the decision's logical time
 * @property {string} [from] the sender's 32-hex identity (deliver)
 * @property {string} [to] the target's 32-hex identity (send)
 * @property {number} [bytes] the packed message's length (send)
 * @property {string} [slot] the applied slot, decimal (apply)
 * @property {string} [msb] the operation's high word, decimal (apply)
 * @property {string} [lsb] the operation's low word, decimal (apply)
 * @property {number} [input] the refused input kind (refuse)
 * @property {string} [reason] the refusal's reason (refuse)
 */

/**
 * The wrapper: the page's whole view of one replica. Nothing of the seam
 * crosses this boundary — no exports, no handle.
 *
 * @typedef {object} ReplicaWrapper
 * @property {bigint} own the replica's own identity
 * @property {string} host its 32-hex identity: the page's address and the log's key
 * @property {(input: import("./marshaller.mjs").InputSpec, tape?: { id?: number }) => { code: number, effects: import("./marshaller.mjs").CopiedEffect[] }} step one input in (`tape.id` correlates its PEER receive); routed effects and a named refusal out
 * @property {() => Uint8Array} journal the packed journal, as a fresh copy
 * @property {() => string} journalKey the storage key the write-through uses
 * @property {() => bigint} ballot the packed ballot word
 * @property {() => bigint} primary the current primary's identity
 * @property {() => boolean} isPrimary whether this wrapper serves as primary
 * @property {() => number} status the progress status word
 * @property {() => import("./marshaller.mjs").ProgressSnapshot} progress the full frontier snapshot
 * @property {() => string | null} lastRefusal why the most recent step refused
 * @property {() => LogRow[]} log the per-node log, as a fresh copy of frozen rows
 * @property {() => void} free releases the replica; idempotent, and every live call is refused by name afterwards
 */

/**
 * An in-memory substrate for runs that name no storage: the write-through
 * law still runs; nothing claims durability (`browser/README.md`, the
 * storage seam's honesty note).
 *
 * @returns {HostStore}
 */
export function inMemoryStore() {
  const map = new Map();
  return {
    get: (key) => map.get(key) ?? null,
    set: (key, value) => {
      map.set(key, value);
    },
  };
}

/**
 * The local clock's one draw: `tickMeanMs ± tickJitterMs`, a single
 * random draw — never a draw plus another jitter. The host turns the
 * returned duration into the next `tick` decision's logical time.
 *
 * @param {() => number} [rng] returns a number in [0, 1]; defaults to `Math.random`
 * @returns {number} whole milliseconds in `[tickMeanMs - tickJitterMs, tickMeanMs + tickJitterMs]`
 */
export function nextTickDelay(rng = Math.random) {
  const draw = rng();
  if (!(draw >= 0 && draw <= 1)) {
    throw new Error(`the draw must be in [0, 1], got ${String(draw)}`);
  }
  return Math.round(SIM_CONFIG.tickMeanMs + (draw * 2 - 1) * SIM_CONFIG.tickJitterMs);
}

/**
 * Stamps out one wrapper: a fresh instance of the module, provisioned
 * with `own` over `roster`, behind the message-passing boundary. The knob
 * arrives in host ticks and defaults to the frozen config's conversion
 * (`primaryTimeoutTicks × tickMeanMs`): the host's tick unit here IS the
 * logical millisecond.
 *
 * @param {object} spec
 * @param {import("./replica.mjs").UvrRuntime} spec.module one fresh instance per replica
 * @param {number | bigint} spec.own the replica's identity
 * @param {import("./marshaller.mjs").MemberSpec[]} spec.roster the genesis roster
 * @param {string} [spec.run] the run id inside the storage key
 * @param {HostStore} [spec.storage] the journal substrate; defaults to an in-memory store
 * @param {number} [spec.primaryTimeout] primary silence, in logical ticks
 * @param {(event: TapeFact) => void} [spec.onEvent] the tape sink: each host-obligation fact is emitted where it happens; no sink, no change
 * @returns {ReplicaWrapper}
 */
export function stampOut({ module, own, roster, run = "default", storage, primaryTimeout, onEvent }) {
  const timeout = primaryTimeout ?? SIM_CONFIG.primaryTimeoutTicks * SIM_CONFIG.tickMeanMs;
  const seam = provisionReplica({ module, own, roster, primaryTimeout: timeout });
  const exports = module.exports;
  /** The seam handle the shared orchestration in `./seam.mjs` drives. */
  const abi = { exports, handle: seam.handle };
  const host = hex32(seam.own);
  const key = `${SIM_CONFIG.runNamespace}:${run}:${host}`;
  const store = storage ?? inMemoryStore();
  /** @type {LogRow[]} */
  const rows = [];
  let freed = false;

  /** Refuses a live call on a freed wrapper, by name. */
  const assertLive = (/** @type {string} */ call) => {
    if (freed) {
      throw new Error(`the wrapper is freed: ${call} is refused (${host})`);
    }
  };

  /** Appends one frozen row. */
  const row = (/** @type {LogRow} */ entry) => {
    rows.push(Object.freeze(entry));
  };

  /** The packed journal's hex as last written through: the cadence's memory. */
  /** @type {string | null} */
  let persisted = null;
  /** How many writes have landed: the floor counts down the fresh-wrapper era. */
  let landed = 0;
  /** The last emitted frontier's key and committed word (the on-change law). */
  let frontierKey = "";
  let frontierCommitted = 0n;

  /**
   * The frontier facts as the schema pins them (snake fields, boolean
   * words, decimal strings, 32-hex primary), read from the live seam.
   *
   * @returns {{ snap: import("./marshaller.mjs").ProgressSnapshot, facts: Record<string, unknown> }}
   */
  const frontierFacts = () => {
    const snap = readProgressOf(abi);
    return {
      snap,
      facts: {
        era: snap.era,
        view: snap.view,
        retained_era: snap.retainedEra,
        retained_view: snap.retainedView,
        status: snap.status,
        faulted: snap.faulted === 1,
        is_primary: exports.uvr_replica_is_primary(seam.handle) === 1,
        primary: hex32(readPrimaryOf(abi)),
        accepted: snap.accepted.toString(),
        committed: snap.committed.toString(),
        applied: snap.applied.toString(),
        checkpoint: snap.checkpoint.toString(),
        revision: snap.revision.toString(),
      },
    };
  };
  if (onEvent !== undefined) {
    const seeded = frontierFacts();
    frontierKey = JSON.stringify(seeded.facts);
    frontierCommitted = seeded.snap.committed;
  }

  /**
   * The write-through barrier: published state lands before effects
   * release — and a barrier that throws AFTER the seam step already
   * published must not let that step's effects out (they were never
   * persisted) and must not leave them queued, where a later step would
   * silently re-attribute them. On a fault the queued effects are taken
   * and dropped here — the caller gets the throw, never the effects —
   * the fault is named on the node's log at the input's own logical time,
   * and the fault is thrown by name.
   *
   * The cadence (`browser/README.md`, Replicas): the wrapper's first
   * `WRITE_CADENCE_FLOOR` writes land unconditionally — first
   * persistence, poison overwrite, every pinned count and fault index —
   * and from then on a write lands only when the packed journal's bytes
   * diverge from the stored copy. A skip is not a lag: it means storage
   * already holds the live journal exactly, so no effect ever releases
   * unpersisted and stored ≡ live holds after every barrier, while a
   * blindly-fast run stops rewriting identical bytes (ticket 1622).
   *
   * @param {number} at the faulted input's logical time
   * @param {number} inputKind the faulted input's kind
   * @returns {void}
   */
  const barrier = (at, inputKind) => {
    /** The landed write's byte count, or −1 when the cadence skipped. */
    let bytes = -1;
    try {
      const packed = toHex(readJournal(abi));
      if (landed >= WRITE_CADENCE_FLOOR && packed === persisted) {
        return;
      }
      store.set(key, packed);
      persisted = packed;
      landed += 1;
      bytes = packed.length / 2;
    } catch (cause) {
      drainEffects(abi);
      const detail = cause instanceof Error ? cause.message : String(cause);
      const reason = `the journal write-through failed: ${detail}`;
      row({ row: "refuse", at, input: inputKind, reason });
      onEvent?.({ _type: "refuse", at, host, input: inputKind, reason });
      throw new Error(`${reason} (${host})`);
    }
    // The landed write-through, byte for byte (the cadence's skip above
    // returns before this line: a skip emits nothing).
    onEvent?.({ _type: "journal_write", at, host, bytes });
  };

  /**
   * The message boundary: one input in; routed effects and a named
   * refusal out. The write-through runs after a published step and before
   * any effect is released; each APPLY effect feeds UVR_APPLIED back
   * inside the wrapper, its own released effects joining the route ahead
   * of the siblings still pending — the cascade order the host law states.
   * A PEER input carries the message's tape `id` so its receive shares the
   * send's correlation word (decision-log 22).
   *
   * @param {import("./marshaller.mjs").InputSpec} input
   * @param {object} [tape] the tape correlation the dispatcher holds
   * @param {number} [tape.id] the message's per-run monotone id
   * @returns {{ code: number, effects: import("./marshaller.mjs").CopiedEffect[] }}
   */
  const step = (input, tape) => {
    assertLive("step");
    const at = input.tick ?? 0;
    const code = stepInput(abi, input);
    if (code !== 0) {
      const reason = lastRefusalOf(abi) ?? `the step refused with code ${code}`;
      row({
        row: "refuse",
        at,
        input: input.kind,
        reason,
      });
      onEvent?.({ _type: "refuse", at, host, input: input.kind, reason });
      if (input.kind === INPUT_KIND.PEER) {
        // A refused landing released nothing: the receive is `ignored`.
        onEvent?.({
          _type: "msg_recv",
          at,
          id: Number(tape?.id ?? 0),
          from: hex32(input.from ?? 0),
          to: host,
          outcome: "ignored",
        });
      }
      return { code, effects: [] };
    }
    barrier(at, input.kind);
    if (input.kind === INPUT_KIND.TICK) {
      row({ row: "tick", at });
    } else if (input.kind === INPUT_KIND.PEER) {
      row({ row: "deliver", at, from: hex32(input.from ?? 0) });
    }
    /** @type {import("./marshaller.mjs").CopiedEffect[]} */
    const out = [];
    let pending = drainEffects(abi);
    while (pending.length > 0) {
      const effect = pending.shift();
      if (effect === undefined) {
        continue;
      }
      if (effect.kind === 0) {
        row({ row: "send", at, to: hex32(effect.to), bytes: effect.message.length });
        out.push(effect);
        continue;
      }
      row({
        row: "apply",
        at,
        slot: effect.slot.toString(),
        msb: effect.operationId.msb.toString(),
        lsb: effect.operationId.lsb.toString(),
      });
      {
        // Entry 23: the slot's era and view are stamped AT the apply
        // moment — the live seam read here, not the caller's knowledge.
        const applied = readProgressOf(abi);
        onEvent?.({
          _type: "log_write",
          at,
          host,
          slot: Number(effect.slot),
          era: applied.era,
          view: applied.view,
          msb: effect.operationId.msb.toString(),
          lsb: effect.operationId.lsb.toString(),
        });
      }
      out.push(effect);
      // The cascade: UVR_APPLY feeds UVR_APPLIED back, and what that step
      // releases joins the route immediately (route()'s push-front law).
      // The wrapper feeds the core its own just-released slot, so the core
      // cannot refuse the acknowledgement — there is no refusal branch.
      stepInput(abi, { kind: INPUT_KIND.APPLIED, tick: at, slot: effect.slot });
      barrier(at, INPUT_KIND.APPLIED);
      pending = [...drainEffects(abi), ...pending];
    }
    if (input.kind === INPUT_KIND.PEER) {
      // ONE receive, `outcome` from this step's own effect count
      // (decision-log 22): answered released at least one effect.
      onEvent?.({
        _type: "msg_recv",
        at,
        id: Number(tape?.id ?? 0),
        from: hex32(input.from ?? 0),
        to: host,
        outcome: out.length > 0 ? "answered" : "ignored",
      });
    }
    if (onEvent !== undefined) {
      // Post-step, on change only: a commit is immediately accompanied by
      // the frontier whose `committed` equals it.
      const { snap, facts } = frontierFacts();
      const key = JSON.stringify(facts);
      if (key !== frontierKey) {
        if (snap.committed > frontierCommitted) {
          onEvent({
            _type: "commit",
            at,
            host,
            view: snap.view,
            committed: snap.committed.toString(),
          });
        }
        onEvent({ _type: "frontier", at, host, ...facts });
        frontierKey = key;
        frontierCommitted = snap.committed;
      }
    }
    return { code, effects: out };
  };

  return {
    own: seam.own,
    host,
    step,
    journal: () => {
      assertLive("journal");
      return readJournal(abi);
    },
    journalKey: () => key,
    ballot: () => {
      assertLive("ballot");
      return exports.uvr_replica_ballot(seam.handle);
    },
    primary: () => {
      assertLive("primary");
      return readPrimaryOf(abi);
    },
    isPrimary: () => {
      assertLive("isPrimary");
      return exports.uvr_replica_is_primary(seam.handle) === 1;
    },
    status: () => {
      assertLive("status");
      return exports.uvr_replica_status(seam.handle);
    },
    progress: () => {
      assertLive("progress");
      return readProgressOf(abi);
    },
    lastRefusal: () => {
      assertLive("lastRefusal");
      return lastRefusalOf(abi);
    },
    log: () => rows.slice(),
    free: () => {
      if (freed) {
        return;
      }
      freed = true;
      seam.free();
    },
  };
}
