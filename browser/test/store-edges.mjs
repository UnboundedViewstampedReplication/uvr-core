/**
 * The storage seam's edge batteries (`browser/README.md`, the storage
 * seam), pinned observe-first from the probe `.tmp/probe-store-edges.mjs`
 * (tee `_58`): the laws the landed batteries do not yet name.
 *
 * 1. `store.mid-journal-corruption-names-the-row` — corruption BETWEEN
 *    valid neighbours fails closed naming that row: valid records beyond
 *    it never rescue it, and the refusal carries the error pairs (a
 *    malformed JSON record says malformed; a schema-invalid one carries
 *    its pairs).
 * 2. `store.eviction-holds-the-exact-bounds` — exactly `maxRecords`
 *    records stand, one more evicts the oldest; at an exact byte budget
 *    each append evicts its predecessor to admit the next, leaving the
 *    newest; a re-appended seq overwrites in place without growing the
 *    ring.
 * 3. `store.clear-prefix-collision-keeps-the-neighbour-runs` — clearing a
 *    run never touches a prefix-colliding run (`rt` vs `rt-row`, `rt2`,
 *    `trt`), and a run id that itself carries colons keys, reads and
 *    clears exactly its own keys.
 * 4. `store.write-fault-names-itself-in-the-family-shape` — the family's
 *    fourth op (`storage refused the write`) named in the family's
 *    shape, the one op the landed fault batteries did not pin.
 *
 * Plain assertions: the same module runs under bun and in the browser.
 */
import { SIM_CONFIG } from "../web/config.mjs";
import { createJournal, createRowLog } from "../web/store.mjs";
import { assert, assertEqual, test } from "./harness.mjs";

const NS = SIM_CONFIG.runNamespace;
const HOST = "00000000000000000000000000000001";
const HOST2 = "00000000000000000000000000000002";

/**
 * A plain in-memory Web-Storage fake with direct access for third-party
 * tampering.
 *
 * @returns {import("../web/store.mjs").HostStorage & { raw: Map<string, string> }}
 */
function pageStorage() {
  const raw = new Map();
  return {
    get length() {
      return raw.size;
    },
    key(index) {
      return [...raw.keys()][index] ?? null;
    },
    getItem(key) {
      return raw.get(key) ?? null;
    },
    setItem(key, value) {
      raw.set(key, value);
    },
    removeItem(key) {
      raw.delete(key);
    },
    raw,
  };
}

/**
 * One schema-conforming journal checkpoint.
 *
 * @param {number} seq
 * @returns {Record<string, unknown>}
 */
function checkpoint(seq) {
  return {
    host: HOST,
    seq,
    applied_slot: seq * 2,
    saved_at: seq * 10,
    journal_b64: "cQ".padEnd(12, "q"),
  };
}

/**
 * Registers the storage seam's edge batteries.
 *
 * @returns {void}
 */
export function registerStoreEdgesTests() {
  test("store.mid-journal-corruption-names-the-row", () => {
    const storage = pageStorage();
    const journal = createJournal({ storage, runId: "midcorr" });
    for (const seq of [1, 2, 3, 4, 5]) {
      journal.append(HOST, checkpoint(seq));
    }
    // A third-party write leaves a truncated record at seq 3, between two
    // healthy neighbours.
    storage.raw.set(`${NS}:midcorr:${HOST}:3`, JSON.stringify({ host: HOST, seq: 3 }));
    const malformed = /** @type {Error | undefined} */ (
      /** @type {unknown} */ (safeThrow(() => journal.readAll(HOST)))
    );
    if (malformed === undefined) {
      throw new Error("the corrupt sandwich fails the read closed");
    }
    assert(
      malformed.message.includes(`${NS}:midcorr:${HOST}:3`),
      `the refusal names the corrupt row: ${malformed.message}`,
    );
    // The neighbours' valid bytes never rescue the bad row: the read is
    // one instance, and a fresh one refuses again (the substrate stays).
    const fresh = createJournal({ storage, runId: "midcorr" });
    fresh.append(HOST2, checkpoint(1));
    const second = /** @type {Error | undefined} */ (
      /** @type {unknown} */ (safeThrow(() => fresh.readAll(HOST)))
    );
    assert(second !== undefined && second.message.includes(`${NS}:midcorr:${HOST}:3`), "the fresh instance refuses the corrupt row again");
    assertEqual(fresh.readAll(HOST2).length, 1, "the foreign host's ring is untouched by the refusal");
    // A schema-invalid record between valid ones carries its error pairs.
    const invalidStorage = pageStorage();
    const invalidJournal = createJournal({ storage: invalidStorage, runId: "midinvalid" });
    for (const seq of [1, 2, 3]) {
      invalidJournal.append(HOST, checkpoint(seq));
    }
    invalidStorage.raw.set(
      `${NS}:midinvalid:${HOST}:2`,
      JSON.stringify({ ...checkpoint(2), seq: "two" }),
    );
    const invalid = /** @type {Error | undefined} */ (
      /** @type {unknown} */ (safeThrow(() => invalidJournal.readAll(HOST)))
    );
    if (invalid === undefined) {
      throw new Error("the schema-invalid sandwich fails the read closed");
    }
    assert(
      invalid.message.includes(`${NS}:midinvalid:${HOST}:2`),
      `the refusal names the invalid row: ${invalid.message}`,
    );
    assert(
      invalid.message.includes("instancePath"),
      `the refusal carries the error pairs: ${invalid.message}`,
    );
  });

  test("store.eviction-holds-the-exact-bounds", () => {
    // The count bound: exactly maxRecords stand; one more evicts the
    // oldest and nothing else.
    const countStore = pageStorage();
    const rows = createRowLog({ storage: countStore, runId: "exactn", maxRecords: 4, byteBudget: 1_000_000 });
    for (let at = 1; at <= 4; at += 1) {
      rows.append(HOST, { kind: "tick", host: HOST, at });
    }
    assertEqual(rows.readAll(HOST).length, 4, "exactly maxRecords stand at the bound");
    rows.append(HOST, { kind: "tick", host: HOST, at: 5 });
    assertEqual(
      rows.readAll(HOST).map((row) => row.at).join(","),
      "2,3,4,5",
      "the oldest evicted and the newest stand",
    );
    // The byte bound: one measured row weighs one unit; a budget of one
    // unit evicts each predecessor to admit the next, leaving exactly the
    // newest.
    const measureStorage = pageStorage();
    const measure = createRowLog({ storage: measureStorage, runId: "measb", maxRecords: 64, byteBudget: 1_000_000 });
    measure.append(HOST, { kind: "tick", host: HOST, at: 1 });
    const rowKey = `${NS}:measb:${HOST}:row:1`;
    const stored = measureStorage.raw.get(rowKey);
    if (stored === undefined) {
      throw new Error("the measured row exists");
    }
    const unit = rowKey.length + stored.length;
    const byteStore = pageStorage();
    const squeezed = createRowLog({ storage: byteStore, runId: "squeez", maxRecords: 64, byteBudget: unit });
    for (let at = 1; at <= 3; at += 1) {
      squeezed.append(HOST, { kind: "tick", host: HOST, at });
    }
    const read = squeezed.readAll(HOST);
    assertEqual(read.length, 1, "one record fits a one-unit budget");
    assertEqual(read[0]?.at, 3, "the newest stands, not the first");
    // A re-appended seq overwrites in place and grows nothing.
    const overwriteStore = pageStorage();
    const journal = createJournal({ storage: overwriteStore, runId: "overwr" });
    journal.append(HOST, checkpoint(1));
    journal.append(HOST, checkpoint(2));
    const before = overwriteStore.raw.get(`${NS}:overwr:${HOST}:2`);
    journal.append(HOST, { ...checkpoint(2), applied_slot: 999 });
    assert(
      overwriteStore.raw.get(`${NS}:overwr:${HOST}:2`) !== before,
      "the re-appended seq replaced its stored value",
    );
    assertEqual(
      overwriteStore.raw.size,
      2,
      "the overwrite grew nothing",
    );
    assertEqual(
      journal.readAll(HOST).map((record) => record.seq).join(","),
      "1,2",
      "the overwrite's read order is by seq",
    );
  });

  test("store.clear-prefix-collision-keeps-the-neighbour-runs", () => {
    // Clearing "rt" must not touch "rt-row", "rt2" or "trt": the key
    // prefix is `uvr-sim:<run>:` and the colon is part of it.
    const storage = pageStorage();
    storage.raw.set(`${NS}:rt:${HOST}:1`, "a");
    storage.raw.set(`${NS}:rt:${HOST}:row:1`, "b");
    storage.raw.set(`${NS}:rt-row:${HOST}:1`, "c");
    storage.raw.set(`${NS}:rt-row:${HOST}:row:1`, "d");
    storage.raw.set(`${NS}:rt2:${HOST}:1`, "e");
    storage.raw.set(`${NS}:trt:${HOST}:1`, "f");
    const journal = createJournal({ storage, runId: "rt" });
    journal.clear();
    for (const key of [
      `${NS}:rt-row:${HOST}:1`,
      `${NS}:rt-row:${HOST}:row:1`,
      `${NS}:rt2:${HOST}:1`,
      `${NS}:trt:${HOST}:1`,
    ]) {
      assert(storage.raw.has(key), `the neighbour run's key stands: ${key}`);
    }
    assertEqual(storage.raw.size, 4, "only the run's own keys were removed");
    // A run id that itself carries colons keys, reads and clears exactly
    // its own keys.
    const colonStorage = pageStorage();
    const colonJournal = createJournal({ storage: colonStorage, runId: "a:b" });
    colonJournal.append(HOST, checkpoint(1));
    colonJournal.append(HOST2, checkpoint(1));
    assert(
      colonStorage.raw.has(`${NS}:a:b:${HOST}:1`),
      "the colon run's key holds the full run id",
    );
    assertEqual(colonJournal.readAll(HOST).length, 1, "the colon run's records parse");
    colonJournal.clear();
    assertEqual(colonStorage.raw.size, 0, "the colon run cleared exactly its own keys");
  });

  test("store.write-fault-names-itself-in-the-family-shape", () => {
    // The family's fourth op (probe `.tmp/probe-write-fault.mjs`, tee
    // `_77`): a throwing setItem is named in the family's shape —
    // `[class] <key>: storage refused the write: <detail>` — the read,
    // clear and eviction laws' own shape, over the row log.
    const raw = new Map();
    const broken = {
      get length() {
        return raw.size;
      },
      key: (/** @type {number} */ index) => [...raw.keys()][index] ?? null,
      getItem: (/** @type {string} */ key) => raw.get(key) ?? null,
      setItem: () => {
        throw new Error("the substrate is broken");
      },
      removeItem: (/** @type {string} */ key) => {
        raw.delete(key);
      },
    };
    const rows = createRowLog({ storage: broken, runId: "writefault" });
    const fault = safeThrow(() => rows.append(HOST, { kind: "tick", host: HOST, at: 1 }));
    if (fault === undefined) {
      throw new Error("a throwing setItem must fail the append closed");
    }
    const message = fault.message;
    assert(message.includes("[sim-event]"), `the fault names its class: ${message}`);
    assert(
      message.includes("storage refused the write"),
      `the fault names the write: ${message}`,
    );
    assert(
      message.includes(`${NS}:writefault:${HOST}:row:1`),
      `the fault names its key: ${message}`,
    );
    assert(
      message.includes("the substrate is broken"),
      `the fault carries the detail: ${message}`,
    );
  });
}

/**
 * Runs one call and returns its error, undefined when it did not throw —
 * the shape the fail-closed asserts ride.
 *
 * @template {() => unknown} T
 * @param {T} call
 * @returns {Error | undefined}
 */
function safeThrow(call) {
  try {
    call();
    return undefined;
  } catch (error) {
    return error instanceof Error ? error : new Error(String(error));
  }
}
