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
import { SIM_CONFIG } from "./config.mjs";
import {
  INPUT_KIND,
  LAYOUT,
  alloc,
  free,
  freeInput,
  readEffect,
  readId,
  readProgress,
  writeInput,
} from "./marshaller.mjs";
import { provisionReplica } from "./replica.mjs";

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
 * @property {(input: import("./marshaller.mjs").InputSpec) => { code: number, effects: import("./marshaller.mjs").CopiedEffect[] }} step one input in; routed effects and a named refusal out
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
 * The 32-hex text of an identity.
 *
 * @param {number | bigint} value
 * @returns {string}
 */
function hex32(value) {
  return BigInt(value).toString(16).padStart(32, "0");
}

/**
 * Hex-encodes bytes: the journal's storage form (JSON-safe, no ambient
 * API, identical under bun and the browser).
 *
 * @param {Uint8Array} bytes
 * @returns {string}
 */
function toHex(bytes) {
  let text = "";
  for (const byte of bytes) {
    text += byte.toString(16).padStart(2, "0");
  }
  return text;
}

/**
 * An in-memory substrate for runs that name no storage: the write-through
 * law still runs; nothing claims durability (`browser/README.md`, the
 * storage seam's honesty note).
 *
 * @returns {HostStore}
 */
function inMemoryStore() {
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
 * @returns {ReplicaWrapper}
 */
export function stampOut({ module, own, roster, run = "default", storage, primaryTimeout }) {
  const timeout = primaryTimeout ?? SIM_CONFIG.primaryTimeoutTicks * SIM_CONFIG.tickMeanMs;
  const seam = provisionReplica({ module, own, roster, primaryTimeout: timeout });
  const exports = module.exports;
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

  /** Why the last seam step refused, read and released exactly once. */
  const refusalText = () => {
    const textPtr = exports.uvr_replica_last_refusal(seam.handle);
    if (textPtr === 0) {
      return null;
    }
    try {
      const bytes = new Uint8Array(exports.memory.buffer);
      let end = textPtr;
      while (bytes[end] !== 0) {
        end += 1;
      }
      return new TextDecoder().decode(bytes.slice(textPtr, end));
    } finally {
      exports.uvr_string_free(textPtr);
    }
  };

  /** The packed journal, copied out before the seam's buffer is freed. */
  const journalBytes = () => {
    const bytesPtr = exports.uvr_replica_journal(seam.handle);
    if (bytesPtr === 0) {
      return new Uint8Array(0);
    }
    try {
      const view = new DataView(new Uint8Array(exports.memory.buffer).buffer);
      const data = view.getUint32(bytesPtr, true);
      const length = view.getUint32(bytesPtr + 4, true);
      return length > 0
        ? new Uint8Array(exports.memory.buffer).slice(data, data + length)
        : new Uint8Array(0);
    } finally {
      exports.uvr_journal_free(bytesPtr);
    }
  };

  /** The write-through barrier: published state lands before effects release. */
  const persist = () => {
    store.set(key, toHex(journalBytes()));
  };

  /** One raw seam step: struct in, call, struct out. No bookkeeping. */
  const rawStep = (/** @type {import("./marshaller.mjs").InputSpec} */ input) => {
    const borrowed = writeInput(exports, input);
    try {
      return exports.uvr_replica_step(seam.handle, borrowed.structPtr);
    } finally {
      freeInput(exports, borrowed);
    }
  };

  /** Drains every queued effect, each read and released exactly once. */
  const drain = () => {
    /** @type {import("./marshaller.mjs").CopiedEffect[]} */
    const out = [];
    for (;;) {
      const effectPtr = exports.uvr_replica_next_effect(seam.handle);
      if (effectPtr === 0) {
        return out;
      }
      out.push(readEffect(exports, effectPtr));
    }
  };

  /**
   * The message boundary: one input in; routed effects and a named
   * refusal out. The write-through runs after a published step and before
   * any effect is released; each APPLY effect feeds UVR_APPLIED back
   * inside the wrapper, its own released effects joining the route ahead
   * of the siblings still pending — the cascade order the host law states.
   *
   * @param {import("./marshaller.mjs").InputSpec} input
   * @returns {{ code: number, effects: import("./marshaller.mjs").CopiedEffect[] }}
   */
  const step = (input) => {
    assertLive("step");
    const at = input.tick ?? 0;
    const code = rawStep(input);
    if (code !== 0) {
      row({
        row: "refuse",
        at,
        input: input.kind,
        reason: refusalText() ?? `the step refused with code ${code}`,
      });
      return { code, effects: [] };
    }
    persist();
    if (input.kind === INPUT_KIND.TICK) {
      row({ row: "tick", at });
    } else if (input.kind === INPUT_KIND.PEER) {
      row({ row: "deliver", at, from: hex32(input.from ?? 0) });
    }
    /** @type {import("./marshaller.mjs").CopiedEffect[]} */
    const out = [];
    let pending = drain();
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
      out.push(effect);
      // The cascade: UVR_APPLY feeds UVR_APPLIED back, and what that step
      // releases joins the route immediately (route()'s push-front law).
      const cascade = rawStep({ kind: INPUT_KIND.APPLIED, tick: at, slot: effect.slot });
      if (cascade === 0) {
        persist();
        pending = [...drain(), ...pending];
      } else {
        row({
          row: "refuse",
          at,
          input: INPUT_KIND.APPLIED,
          reason: refusalText() ?? `the applied acknowledgement refused with code ${cascade}`,
        });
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
      return journalBytes();
    },
    journalKey: () => key,
    ballot: () => {
      assertLive("ballot");
      return exports.uvr_replica_ballot(seam.handle);
    },
    primary: () => {
      assertLive("primary");
      const outPtr = alloc(exports, LAYOUT.CId.size);
      try {
        exports.uvr_replica_primary(outPtr, seam.handle);
        return readId(new Uint8Array(exports.memory.buffer), outPtr);
      } finally {
        free(exports, outPtr, LAYOUT.CId.size);
      }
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
      return readProgress(exports, seam.handle);
    },
    lastRefusal: () => {
      assertLive("lastRefusal");
      return refusalText();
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
