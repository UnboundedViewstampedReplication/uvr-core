/**
 * The storage seam (`browser/README.md`, the storage seam): the journal
 * boundary behind which every persisted record lives. Two record classes
 * share one law — parse, validate with the generated JTD validator,
 * structuralFreeze, and only then application state; a read fails closed
 * on the first bad record, naming it and its error pairs
 * (`vanilla-pod-js`, comment 2716).
 *
 * - `createJournal` writes journal checkpoints under
 *   `uvr-sim:<run>:<host>:<seq>` (the record carries its own `seq`).
 * - `createRowLog` writes flight-recorder rows under
 *   `uvr-sim:<run>:<host>:row:<n>` with a store-assigned `n`, over the
 *   record set pinned by `schemas/sim-event.jtd.json`.
 *
 * The read path carries the write path's naming law: every substrate
 * fault surfaces as `[class] <subject>: storage refused the read:
 * <detail>` — never a raw exception — and a record the scan listed but
 * the get no longer finds fails the read closed by name rather than being
 * silently omitted (the read is the authority; a partial truth may not
 * stand unnamed).
 *
 * Persistence policy at blindly-fast speed (ticket 1619): a bounded RING
 * per node. Every append evicts the oldest records until the node is back
 * inside its record-count and byte bounds, so a 10,000-event run holds a
 * fixed footprint — neither quota nor write cost grows with run length —
 * while the newest records stand. A single record larger than the whole
 * budget still stands alone: the observation is kept rather than dropped
 * to zero.
 */
import { SIM_CONFIG } from "./config.mjs";
import { structuralFreeze } from "./structural-freeze.mjs";
import { validateJournalRecord, validateSimEvent } from "./validators.mjs";

/**
 * The injected substrate: the Web-Storage surface this seam uses —
 * `localStorage` injects directly, a Map fake stands in the batteries.
 *
 * @typedef {object} HostStorage
 * @property {number} length how many keys the substrate holds
 * @property {(index: number) => string | null} key the key at an enumeration index
 * @property {(key: string) => string | null} getItem the value under a key, or null
 * @property {(key: string, value: string) => void} setItem store a value under a key
 * @property {(key: string) => void} removeItem drop a key if present
 */

/**
 * One persisted journal checkpoint, exactly as
 * `schemas/journal-record.jtd.json` pins it.
 *
 * @typedef {object} JournalRecord
 * @property {string} host the node's 32-hex identity
 * @property {number} seq the checkpoint's per-host sequence
 * @property {number} applied_slot the applied frontier — the state-sync accounting a paused run reports
 * @property {number} saved_at the logical time of the save
 * @property {string} journal_b64 the packed journal, base64
 */

/**
 * The flight-recorder row: one member of the pinned `kind`-discriminated
 * record set (each variant's fields exactly as `schemas/sim-event.jtd.json`
 * pins them; `at` is stamped by the dispatcher at append).
 *
 * @typedef {{ kind: "tick", host: string, at: number }
 *   | { kind: "deliver", from: string, to: string, at: number }
 *   | { kind: "send", host: string, to: string, at: number, bytes: number }
 *   | { kind: "apply", host: string, slot: number, at: number, msb: string, lsb: string }
 *   | { kind: "refuse", host: string, at: number, input: number, reason: string }
 *   | { kind: "client", host: string, verb: string, at: number }
 *   | { kind: "fault", host: string, action: string, at: number }
 *   | { kind: "drop", from: string, to: string, at: number }} SimEvent
 */

/** The ring's default record-count bound: journal checkpoints per node. */
const JOURNAL_MAX_RECORDS = 64;
/** The ring's default byte budget per node: journal checkpoints. */
const JOURNAL_BYTE_BUDGET = 1_048_576;
/** The ring's default record-count bound: flight-recorder rows per node. */
const ROW_MAX_RECORDS = 512;
/** The ring's default byte budget per node: flight-recorder rows. */
const ROW_BYTE_BUDGET = 65_536;

/**
 * One key's place in a record class: its owning host and its sequence.
 *
 * @typedef {object} Slot
 * @property {string} host
 * @property {number} seq
 */

/**
 * One stored record's accounting: where it lives and what it weighs.
 *
 * @typedef {object} Entry
 * @property {string} key
 * @property {number} seq
 * @property {number} bytes key length plus value length
 */

/**
 * The run prefix every key of a run shares.
 *
 * @param {string} runId
 * @returns {string}
 */
function runPrefix(runId) {
  return `${SIM_CONFIG.runNamespace}:${runId}:`;
}

/**
 * Parses a key of the journal class: exactly `<run-prefix><host>:<seq>`.
 * Row keys and the wrapper's bare write-through key are not this class.
 *
 * @param {string} prefix
 * @param {string} key
 * @returns {Slot | null}
 */
function journalSlot(prefix, key) {
  if (!key.startsWith(prefix)) {
    return null;
  }
  const parts = key.slice(prefix.length).split(":");
  if (parts.length !== 2) {
    return null;
  }
  const [host, seqText] = parts;
  if (host === undefined || host === "" || seqText === undefined || !/^[0-9]+$/.test(seqText)) {
    return null;
  }
  return { host, seq: Number(seqText) };
}

/**
 * Parses a key of the row class: exactly `<run-prefix><host>:row:<n>`.
 *
 * @param {string} prefix
 * @param {string} key
 * @returns {Slot | null}
 */
function rowSlot(prefix, key) {
  if (!key.startsWith(prefix)) {
    return null;
  }
  const parts = key.slice(prefix.length).split(":");
  if (parts.length !== 3 || parts[1] !== "row") {
    return null;
  }
  const [host, , seqText] = parts;
  if (host === undefined || host === "" || seqText === undefined || !/^[0-9]+$/.test(seqText)) {
    return null;
  }
  return { host, seq: Number(seqText) };
}

/**
 * Builds one bounded store: the shared ring machinery over an injected
 * substrate, parameterised by the record class (key shape, validator,
 * label, bounds) and by where a new record's sequence comes from (the
 * record itself for journal checkpoints, the store for rows — the pinned
 * row record has no `seq` field to spare).
 *
 * @param {object} spec
 * @param {HostStorage} spec.storage the injected substrate
 * @param {string} spec.runId the run whose keys this store owns
 * @param {number} spec.maxRecords the ring's record-count bound per node
 * @param {number} spec.byteBudget the ring's byte bound per node (key + value)
 * @param {string} spec.label the record class's name in every refusal
 * @param {(prefix: string, key: string) => Slot | null} spec.slotOf parses one of this class's keys
 * @param {(instance: unknown) => { instancePath: string, schemaPath: string }[]} spec.validate the generated validator
 * @param {"record" | "store"} spec.sequence where a new record's seq comes from
 * @returns {{ append: (host: string, record: unknown) => void, readAll: (host: string) => unknown[], clear: () => void }}
 */
function createBoundedStore({
  storage,
  runId,
  maxRecords,
  byteBudget,
  label,
  slotOf,
  validate,
  sequence,
}) {
  const prefix = runPrefix(runId);
  /** @type {Map<string, Entry[]>} */
  let index = new Map();
  let ready = false;

  /**
   * Names a substrate fault with the family's shape:
   * `[class] <subject>: storage refused <op>: <detail>` — the read, the
   * write, the clear and the eviction all speak it.
   *
   * @param {string} op the operation that refused (`the read`, `the write`, `the clear`, `the eviction`)
   * @param {string} subject what refused: the key, or `the key enumeration`
   * @param {unknown} cause the substrate's own fault
   * @returns {Error}
   */
  const substrateFault = (op, subject, cause) => {
    const detail = cause instanceof Error ? cause.message : String(cause);
    return new Error(`[${label}] ${subject}: storage refused ${op}: ${detail}`);
  };

  /**
   * Names a substrate fault on the read path with the write path's
   * naming law (`storage refused the write` ↔ `storage refused the read`).
   *
   * @param {string} subject what refused: the key, or `the key enumeration`
   * @param {unknown} cause the substrate's own fault
   * @returns {Error}
   */
  const readFault = (subject, cause) => substrateFault("the read", subject, cause);

  /** The substrate's key count; a throwing enumeration is named. */
  const keyCount = () => {
    try {
      return storage.length;
    } catch (cause) {
      throw readFault("the key enumeration", cause);
    }
  };

  /** The key at an enumeration index; a throwing enumeration is named. */
  const keyAt = (/** @type {number} */ index) => {
    try {
      return storage.key(index);
    } catch (cause) {
      throw readFault("the key enumeration", cause);
    }
  };

  /** One key's value; a throwing get is named with its key. */
  const valueOf = (/** @type {string} */ key) => {
    try {
      return storage.getItem(key);
    } catch (cause) {
      throw readFault(key, cause);
    }
  };

  /** Scans the substrate, rebuilding the index for this record class. */
  const scan = () => {
    /** @type {Map<string, Entry[]>} */
    const next = new Map();
    for (let position = 0; position < keyCount(); position += 1) {
      const key = keyAt(position);
      if (key === null) {
        continue;
      }
      const slot = slotOf(prefix, key);
      if (slot === null) {
        continue;
      }
      const value = valueOf(key) ?? "";
      const entry = { key, seq: slot.seq, bytes: key.length + value.length };
      const list = next.get(slot.host);
      if (list === undefined) {
        next.set(slot.host, [entry]);
      } else {
        list.push(entry);
      }
    }
    for (const list of next.values()) {
      list.sort((left, right) => left.seq - right.seq);
    }
    index = next;
    ready = true;
  };

  /** The host's ring (scanning once, on first use). */
  const ringOf = (/** @type {string} */ host) => {
    if (!ready) {
      scan();
    }
    let list = index.get(host);
    if (list === undefined) {
      list = [];
      index.set(host, list);
    }
    return list;
  };

  /** The ring's current bytes. */
  const bytesOf = (/** @type {Entry[]} */ list) =>
    list.reduce((sum, entry) => sum + entry.bytes, 0);

  /**
   * Evicts oldest-first until the incoming record fits both bounds. The
   * loop stops with the ring empty if the incoming record alone exceeds
   * the whole budget: the observation stands rather than dropping to zero.
   *
   * @param {Entry[]} list the host's ring, incoming record not yet inserted
   * @param {number} incomingBytes the incoming record's bytes
   * @returns {void}
   */
  const evictToFit = (list, incomingBytes) => {
    while (
      list.length > 0 &&
      (list.length + 1 > maxRecords || bytesOf(list) + incomingBytes > byteBudget)
    ) {
      const oldest = list.shift();
      if (oldest !== undefined) {
        try {
          storage.removeItem(oldest.key);
        } catch (cause) {
          throw substrateFault("the eviction", oldest.key, cause);
        }
      }
    }
  };

  /**
   * Validates, freezes, writes, and rings one record.
   *
   * @param {string} host
   * @param {unknown} record the validated record
   * @param {number} seq the new record's sequence
   * @param {(seq: number) => string} keyAt builds the record's key from its seq
   * @returns {void}
   */
  const write = (host, record, seq, keyAt) => {
    const frozen = structuralFreeze(record);
    const key = keyAt(seq);
    const value = JSON.stringify(frozen);
    const bytes = key.length + value.length;
    const list = ringOf(host);
    // An overwritten sequence replaces its own entry before fitting.
    const existingIndex = list.findIndex((entry) => entry.key === key);
    if (existingIndex >= 0) {
      list.splice(existingIndex, 1);
    }
    evictToFit(list, bytes);
    try {
      storage.setItem(key, value);
    } catch (cause) {
      const detail = cause instanceof Error ? cause.message : String(cause);
      // A refused write names its record; the ring's evictions already
      // stand, and this record simply does not exist in storage.
      throw new Error(`[${label}] ${key}: storage refused the write: ${detail}`);
    }
    const entry = { key, seq, bytes };
    let position = list.length;
    while (position > 0 && (list[position - 1]?.seq ?? 0) > seq) {
      position -= 1;
    }
    list.splice(position, 0, entry);
  };

  return {
    append(host, record) {
      const errors = validate(record);
      if (errors.length > 0) {
        throw new Error(`[${label}] the record is refused: ${JSON.stringify(errors)}`);
      }
      if (sequence === "record") {
        const seq = /** @type {JournalRecord} */ (record).seq;
        write(host, record, seq, () => `${prefix}${host}:${seq}`);
        return;
      }
      const list = ringOf(host);
      const next = list.length > 0 ? (list[list.length - 1]?.seq ?? 0) + 1 : 1;
      write(host, record, next, (seq) => `${prefix}${host}:row:${seq}`);
    },

    readAll(host) {
      // The read path re-scans: it is the authority, and the substrate may
      // hold bytes this instance never wrote.
      scan();
      const list = index.get(host) ?? [];
      /** @type {unknown[]} */
      const records = [];
      for (const entry of list) {
        const raw = valueOf(entry.key);
        if (raw === null) {
          // The scan listed this key; the get no longer finds it (a
          // concurrent writer shares the substrate). The authority does
          // not report a partial truth silently: fail closed, named.
          throw new Error(`[${label}] ${entry.key}: vanished between the scan and the read`);
        }
        let instance;
        try {
          instance = JSON.parse(raw);
        } catch (cause) {
          const detail = cause instanceof Error ? cause.message : String(cause);
          throw new Error(`[${label}] ${entry.key}: malformed JSON: ${detail}`);
        }
        const errors = validate(instance);
        if (errors.length > 0) {
          throw new Error(`[${label}] ${entry.key}: ${JSON.stringify(errors)}`);
        }
        records.push(structuralFreeze(instance));
      }
      return records;
    },

    clear() {
      // Every key of the run — this class, the sibling class, and the
      // wrapper's bare write-through key — and nothing outside the run.
      // Every substrate call on the way names its fault, like the read
      // and write paths do.
      let count;
      try {
        count = storage.length;
      } catch (cause) {
        throw substrateFault("the clear", "the key enumeration", cause);
      }
      for (let position = count - 1; position >= 0; position -= 1) {
        let key;
        try {
          key = storage.key(position);
        } catch (cause) {
          throw substrateFault("the clear", "the key enumeration", cause);
        }
        if (key !== null && key.startsWith(prefix)) {
          try {
            storage.removeItem(key);
          } catch (cause) {
            throw substrateFault("the clear", key, cause);
          }
        }
      }
      index = new Map();
      ready = false;
    },
  };
}

/**
 * The journal checkpoint store: `append` validates, freezes and writes
 * `uvr-sim:<run>:<host>:<seq>`; `readAll` parses in key order, failing
 * closed on the first bad record; `clear` empties the run's keys only.
 *
 * @param {object} spec
 * @param {HostStorage} spec.storage the injected substrate
 * @param {string} spec.runId the run whose keys this store owns
 * @param {number} [spec.maxRecords] the ring's record-count bound per node
 * @param {number} [spec.byteBudget] the ring's byte bound per node
 * @returns {{ append: (host: string, record: unknown) => void, readAll: (host: string) => JournalRecord[], clear: () => void }}
 */
export function createJournal({ storage, runId, maxRecords, byteBudget }) {
  return /** @type {any} */ (
    createBoundedStore({
      storage,
      runId,
      maxRecords: maxRecords ?? JOURNAL_MAX_RECORDS,
      byteBudget: byteBudget ?? JOURNAL_BYTE_BUDGET,
      label: "journal-record",
      slotOf: journalSlot,
      validate: validateJournalRecord,
      sequence: "record",
    })
  );
}

/**
 * The flight-recorder row log: `append` validates, freezes and writes
 * `uvr-sim:<run>:<host>:row:<n>` with a store-assigned `n`; `readAll`
 * parses in key order, failing closed on the first bad record; `clear`
 * empties the run's keys only. The bounded ring is its persistence policy
 * at blindly-fast speed.
 *
 * @param {object} spec
 * @param {HostStorage} spec.storage the injected substrate
 * @param {string} spec.runId the run whose keys this store owns
 * @param {number} [spec.maxRecords] the ring's record-count bound per node
 * @param {number} [spec.byteBudget] the ring's byte bound per node
 * @returns {{ append: (host: string, record: unknown) => void, readAll: (host: string) => SimEvent[], clear: () => void }}
 */
export function createRowLog({ storage, runId, maxRecords, byteBudget }) {
  return /** @type {any} */ (
    createBoundedStore({
      storage,
      runId,
      maxRecords: maxRecords ?? ROW_MAX_RECORDS,
      byteBudget: byteBudget ?? ROW_BYTE_BUDGET,
      label: "sim-event",
      slotOf: rowSlot,
      validate: validateSimEvent,
      sequence: "store",
    })
  );
}
