/**
 * The storage-seam batteries (`browser/README.md`, the storage seam): the
 * journal boundary as checked law — round-trip through an injected
 * Web-Storage fake, fail-closed reads that name the bad record, run-scoped
 * clear — and the flight recorder's persistence policy at blindly-fast
 * speed (ticket 1619): a bounded ring per node, so 10,000-event runs hold
 * a fixed footprint under a hard quota ceiling and evict oldest-first
 * while the newest records stand. Black box through `web/store.mjs`'s own
 * surface. Plain assertions: the same module runs under bun and in the
 * browser.
 */
import { SIM_CONFIG } from "../web/config.mjs";
import { createJournal, createRowLog } from "../web/store.mjs";
import { assert, assertEqual, assertThrows, test } from "./harness.mjs";

const HOST_1 = "00000000000000000000000000000001";
const HOST_2 = "00000000000000000000000000000002";
const HOST_3 = "00000000000000000000000000000003";
const NS = SIM_CONFIG.runNamespace;

/**
 * A Web-Storage-shaped in-memory fake (the batteries' injected storage):
 * `length` and `key(i)` enumerate; `setItem` throws past a byte ceiling
 * when one is given.
 *
 * @param {number} [quotaBytes] a hard ceiling on stored key+value bytes
 * @returns {import("../web/store.mjs").HostStorage & { bytes: () => number, throws: () => number }}
 */
function fakeStorage(quotaBytes) {
  /** @type {Map<string, string>} */
  const entries = new Map();
  let thrown = 0;
  const bytesOf = (/** @type {string} */ key, /** @type {string} */ value) => key.length + value.length;
  return {
    get length() {
      return entries.size;
    },
    key(index) {
      let position = 0;
      for (const key of entries.keys()) {
        if (position === index) {
          return key;
        }
        position += 1;
      }
      return null;
    },
    getItem(key) {
      return entries.get(key) ?? null;
    },
    setItem(key, value) {
      if (quotaBytes !== undefined) {
        let total = 0;
        for (const [existingKey, existingValue] of entries) {
          total += existingKey === key ? 0 : bytesOf(existingKey, existingValue);
        }
        if (total + bytesOf(key, value) > quotaBytes) {
          thrown += 1;
          throw new Error("QuotaExceededError: the storage ceiling");
        }
      }
      entries.set(key, value);
    },
    removeItem(key) {
      entries.delete(key);
    },
    bytes() {
      let total = 0;
      for (const [key, value] of entries) {
        total += bytesOf(key, value);
      }
      return total;
    },
    throws() {
      return thrown;
    },
  };
}

/**
 * One schema-conforming journal checkpoint of a given seq.
 *
 * @param {number} seq
 * @param {number} appliedSlot
 * @returns {Record<string, unknown>}
 */
function checkpoint(seq, appliedSlot) {
  return {
    host: HOST_1,
    seq,
    applied_slot: appliedSlot,
    saved_at: seq * 10,
    journal_b64: "A".repeat(100),
  };
}

/**
 * One schema-conforming pinned row, stamped with `at` for identity.
 *
 * @param {number} at
 * @returns {Record<string, unknown>}
 */
function rowAt(at) {
  return { kind: "tick", host: HOST_1, at };
}

/**
 * The run's keys currently in storage, in enumeration order.
 *
 * @param {import("../web/store.mjs").HostStorage} storage
 * @param {string} runId
 * @returns {string[]}
 */
function runKeys(storage, runId) {
  /** @type {string[]} */
  const keys = [];
  for (let index = 0; index < storage.length; index += 1) {
    const key = storage.key(index);
    if (key !== null && key.startsWith(`${NS}:${runId}:`)) {
      keys.push(key);
    }
  }
  return keys;
}

/**
 * Registers the storage-seam and persistence-policy batteries.
 *
 * @returns {void}
 */
export function registerStoreTests() {
  test("store.journal-round-trip-in-key-order", () => {
    const storage = fakeStorage();
    const journal = createJournal({ storage, runId: "rt" });
    for (const seq of [1, 2, 3, 5]) {
      journal.append(HOST_1, checkpoint(seq, seq));
    }
    // append validates, freezes, then writes — the caller's record is frozen.
    const probe = checkpoint(6, 6);
    journal.append(HOST_1, probe);
    assert(Object.isFrozen(probe), "append froze the caller's record before writing it");
    const records = journal.readAll(HOST_1);
    assertEqual(records.length, 5, "readAll returns every record");
    assertEqual(
      records.map((record) => record.seq).join(","),
      "1,2,3,5,6",
      "records parse in key order (numeric seq, gaps respected)",
    );
    assertEqual(
      storage.getItem(`${NS}:rt:${HOST_1}:3`),
      JSON.stringify(records[2]),
      "the stored JSON is the frozen record",
    );
    for (const record of records) {
      assert(Object.isFrozen(record), `the read record is frozen (seq ${record.seq})`);
    }
    // A schema-invalid append fails closed without touching storage.
    const before = storage.length;
    const refused = assertThrows(
      () => journal.append(HOST_1, { ...checkpoint(7, 7), seq: "seven" }),
      "a schema-invalid append is refused",
    );
    assert(refused.includes("instancePath"), `the refusal carries the error pairs: ${refused}`);
    assertEqual(storage.length, before, "the refused append wrote nothing");
  });

  test("store.corrupt-records-fail-closed-naming-the-row", () => {
    // Corrupt JSON under a journal key: the read names the key and says malformed.
    const journalStorage = fakeStorage();
    journalStorage.setItem(`${NS}:corruptj:${HOST_1}:4`, "not-json{");
    const journal = createJournal({ storage: journalStorage, runId: "corruptj" });
    const malformed = assertThrows(
      () => journal.readAll(HOST_1),
      "a corrupt JSON journal record fails closed",
    );
    assert(
      malformed.includes(`${NS}:corruptj:${HOST_1}:4`),
      `the refusal names the row: ${malformed}`,
    );
    assert(malformed.toLowerCase().includes("malformed"), `the refusal says malformed: ${malformed}`);
    // Schema-invalid JSON under a row key: the read names the key and its error pairs.
    const rowStorage = fakeStorage();
    rowStorage.setItem(
      `${NS}:corruptr:${HOST_2}:row:1`,
      JSON.stringify({ kind: "tick", host: HOST_2, at: "ten" }),
    );
    const rows = createRowLog({ storage: rowStorage, runId: "corruptr" });
    const invalid = assertThrows(
      () => rows.readAll(HOST_2),
      "a schema-invalid row fails closed",
    );
    assert(
      invalid.includes(`${NS}:corruptr:${HOST_2}:row:1`),
      `the refusal names the row: ${invalid}`,
    );
    assert(invalid.includes("instancePath"), `the refusal carries the error pairs: ${invalid}`);
  });

  test("store.clear-empties-the-run-keys-only", () => {
    const storage = fakeStorage();
    // This run: the wrapper's write-through key, journal records, row records.
    storage.setItem(`${NS}:runA:${HOST_1}`, "deadbeef");
    storage.setItem(`${NS}:runA:${HOST_1}:1`, "{}");
    storage.setItem(`${NS}:runA:${HOST_1}:row:1`, "{}");
    storage.setItem(`${NS}:runA:${HOST_2}:row:1`, "{}");
    // Not this run: another run's keys and an unrelated namespace.
    storage.setItem(`${NS}:runB:${HOST_1}:1`, "{}");
    storage.setItem(`unrelated:thing`, "{}");
    const journal = createJournal({ storage, runId: "runA" });
    journal.clear();
    assertEqual(runKeys(storage, "runA").length, 0, "every key of the run is gone");
    assertEqual(storage.getItem(`${NS}:runB:${HOST_1}:1`), "{}", "another run's key stands");
    assertEqual(storage.getItem("unrelated:thing"), "{}", "an unrelated key stands");
    // The row log's clear obeys the same run scoping.
    storage.setItem(`${NS}:runC:${HOST_1}:row:1`, "{}");
    const rows = createRowLog({ storage, runId: "runC" });
    rows.clear();
    assertEqual(runKeys(storage, "runC").length, 0, "the row log clears its run too");
    assertEqual(storage.getItem(`${NS}:runB:${HOST_1}:1`), "{}", "the other run still stands");
  });

  test("store.row-log-round-trip-frozen-pinned-kinds", () => {
    const storage = fakeStorage();
    const rows = createRowLog({ storage, runId: "rows" });
    rows.append(HOST_1, rowAt(10));
    rows.append(HOST_1, { kind: "drop", from: HOST_1, to: HOST_2, at: 20 });
    rows.append(HOST_1, { kind: "apply", host: HOST_1, slot: 3, at: 30, msb: "7", lsb: "9" });
    const read = rows.readAll(HOST_1);
    assertEqual(read.length, 3, "readAll returns every row");
    assertEqual(
      read.map((row) => `${row.kind}@${row.at}`).join(","),
      "tick@10,drop@20,apply@30",
      "rows parse in key order (store-assigned seq)",
    );
    assert(Object.isFrozen(read[0]), "the read row is frozen");
    assertEqual(
      storage.getItem(`${NS}:rows:${HOST_1}:row:2`),
      JSON.stringify(read[1]),
      "the stored key carries the store-assigned seq",
    );
    // An unknown kind refuses at append too (the boundary on write).
    const refused = assertThrows(
      () => rows.append(HOST_1, { kind: "frobnicate", at: 40 }),
      "an unknown kind is refused at append",
    );
    assert(refused.includes("instancePath"), `the refusal carries the error pairs: ${refused}`);
  });

  test("store.ring-evicts-oldest-keeping-the-newest", () => {
    const storage = fakeStorage();
    const rows = createRowLog({ storage, runId: "ring", maxRecords: 8, byteBudget: 1_000_000 });
    for (let at = 1; at <= 20; at += 1) {
      rows.append(HOST_1, rowAt(at));
    }
    const read = rows.readAll(HOST_1);
    assertEqual(read.length, 8, "the ring holds exactly maxRecords rows");
    assertEqual(
      read.map((row) => row.at).join(","),
      "13,14,15,16,17,18,19,20",
      "the oldest rows were evicted and the newest stand",
    );
    assertEqual(runKeys(storage, "ring").length, 8, "evicted rows are removed from storage");
    // A second host's ring is independent.
    rows.append(HOST_2, rowAt(99));
    assertEqual(rows.readAll(HOST_2).length, 1, "each host's ring is its own");
    assertEqual(rows.readAll(HOST_1).length, 8, "the other host's ring is untouched");
  });

  test("store.quota-ceiling-holds-at-speed", () => {
    // 10,000 events across three nodes under a hard ceiling: the rings keep
    // the run's footprint fixed, so storage never sees the quota.
    const ceiling = 64 * 1024;
    const storage = fakeStorage(ceiling);
    const hosts = [HOST_1, HOST_2, HOST_3];
    const rows = createRowLog({
      storage,
      runId: "fast",
      maxRecords: 64,
      byteBudget: 8 * 1024,
    });
    for (let event = 1; event <= 10_000; event += 1) {
      const host = hosts[event % 3];
      rows.append(host, { kind: "send", host, to: HOST_1, at: event, bytes: 67 });
    }
    assertEqual(storage.throws(), 0, "10,000 events never touched the storage ceiling");
    assert(
      storage.bytes() <= ceiling,
      `the run's footprint stays inside the ceiling: ${storage.bytes()} <= ${ceiling}`,
    );
    for (const host of hosts) {
      const read = rows.readAll(host);
      assert(read.length <= 64, `each host's ring stayed bounded (${host}): ${read.length}`);
      assertEqual(read[read.length - 1]?.at !== undefined, true, "the newest row stands");
    }
    const first = rows.readAll(HOST_1);
    assert(
      first[first.length - 1] !== undefined && Number(first[first.length - 1].at) > 9_900,
      "the standing rows are the run's newest",
    );
  });

  test("store.journal-byte-budget-evicts-old-checkpoints", () => {
    const storage = fakeStorage();
    const journal = createJournal({ storage, runId: "budget", maxRecords: 64, byteBudget: 300 });
    for (let seq = 1; seq <= 10; seq += 1) {
      journal.append(HOST_1, checkpoint(seq, seq));
    }
    const read = journal.readAll(HOST_1);
    assertEqual(read.length, 1, "two records never fit the budget, so one stands");
    assertEqual(read[0]?.seq, 10, "the newest checkpoint stands");
    // A record larger than the whole budget still stands alone: the
    // observation is kept rather than dropped to zero.
    const tiny = createJournal({ storage: fakeStorage(), runId: "solo", byteBudget: 50 });
    tiny.append(HOST_1, checkpoint(1, 1));
    const solo = tiny.readAll(HOST_1);
    assertEqual(solo.length, 1, "a single oversized record stands alone");
    assertEqual(solo[0]?.seq, 1, "the oversized record is the observation itself");
  });

  test("store.vanished-record-fails-closed-naming-the-row", () => {
    // Suspect 1 (the read path's naming gap): a record the scan listed is
    // gone by the get — a concurrent writer (another tab shares the
    // substrate) removed it. The read is the authority; it may not report
    // a partial truth silently.
    const storage = fakeStorage();
    const rows = createRowLog({ storage, runId: "vanish" });
    rows.append(HOST_1, rowAt(10));
    rows.append(HOST_1, rowAt(20));
    const victim = `${NS}:vanish:${HOST_1}:row:1`;
    const get = storage.getItem.bind(storage);
    storage.getItem = (key) => (key === victim ? null : get(key));
    const refusal = assertThrows(
      () => rows.readAll(HOST_1),
      "the vanished record fails the read closed instead of being skipped",
    );
    assert(
      refusal.includes(victim),
      `the refusal names the vanished row: ${refusal}`,
    );
    assert(
      refusal.includes("vanished"),
      `the refusal says what happened: ${refusal}`,
    );
  });

  test("store.crashing-substrate-is-named-on-the-read-path", () => {
    // Suspect 2 (the read path's naming gap): a substrate fault on the
    // read path surfaces with the write path's naming law —
    // `[class] <subject>: storage refused the read: <detail>` mirroring
    // `[class] <key>: storage refused the write: <detail>` — never as a
    // raw exception.
    const named = (/** @type {Error} */ fault, /** @type {string} */ subject) => {
      assert(fault.message.includes("[sim-event]"), `the fault names its class: ${fault.message}`);
      assert(
        fault.message.includes("storage refused the read"),
        `the fault matches the write path's naming law: ${fault.message}`,
      );
      assert(fault.message.includes(subject), `the fault names what refused: ${fault.message}`);
      assert(
        fault.message.includes("the substrate is broken"),
        `the fault carries the detail: ${fault.message}`,
      );
    };

    // (a) a throwing getItem.
    const getStorage = fakeStorage();
    const getRows = createRowLog({ storage: getStorage, runId: "crashget" });
    getRows.append(HOST_1, rowAt(10));
    const rowKey = `${NS}:crashget:${HOST_1}:row:1`;
    getStorage.getItem = (key) => {
      if (key === rowKey) {
        throw new Error("the substrate is broken");
      }
      return null;
    };
    const getFault = assertThrows(
      () => getRows.readAll(HOST_1),
      "a throwing get fails the read closed by name",
    );
    named(new Error(getFault), rowKey);

    // (b) a throwing key() enumeration.
    const keyStorage = fakeStorage();
    const keyRows = createRowLog({ storage: keyStorage, runId: "crashkey" });
    keyRows.append(HOST_1, rowAt(10));
    keyStorage.key = () => {
      throw new Error("the substrate is broken");
    };
    const keyFault = assertThrows(
      () => keyRows.readAll(HOST_1),
      "a throwing enumeration fails the read closed by name",
    );
    named(new Error(keyFault), "the key enumeration");

    // (c) a throwing length enumeration.
    const lengthStorage = fakeStorage();
    const lengthRows = createRowLog({ storage: lengthStorage, runId: "crashlen" });
    lengthRows.append(HOST_1, rowAt(10));
    Object.defineProperty(lengthStorage, "length", {
      get() {
        throw new Error("the substrate is broken");
      },
    });
    const lengthFault = assertThrows(
      () => lengthRows.readAll(HOST_1),
      "a throwing length fails the read closed by name",
    );
    named(new Error(lengthFault), "the key enumeration");
  });

  test("store.clear-and-eviction-faults-name-themselves", () => {
    // Suspect 3 of the naming law (ticket 1624): `clear()` and the ring's
    // eviction propagate substrate faults raw, where the read and write
    // paths name theirs. The shape is the family's:
    // `[class] <subject>: storage refused <op>: <detail>`.
    const named = (/** @type {Error} */ fault, /** @type {string} */ op) => {
      assert(
        fault.message.includes("[sim-event]") || fault.message.includes("[journal-record]"),
        `the fault names its class: ${fault.message}`,
      );
      assert(
        fault.message.includes(`storage refused ${op}`),
        `the fault names the operation: ${fault.message}`,
      );
      assert(
        fault.message.includes("the substrate is broken"),
        `the fault carries the detail: ${fault.message}`,
      );
    };

    // (a) clear(): a throwing removeItem names the key it was removing.
    const removeStorage = fakeStorage();
    removeStorage.setItem(`${NS}:clr1:${HOST_1}:1`, "{}");
    removeStorage.setItem(`${NS}:clr1:${HOST_1}:row:1`, "{}");
    const removeJournal = createJournal({ storage: removeStorage, runId: "clr1" });
    removeStorage.removeItem = () => {
      throw new Error("the substrate is broken");
    };
    const removeFault = assertThrows(
      () => removeJournal.clear(),
      "a crashing removeItem fails the clear closed by name",
    );
    named(new Error(removeFault), "the clear");
    assert(
      removeFault.includes(`${NS}:clr1:`),
      `the fault names the subject key: ${removeFault}`,
    );

    // (b) clear(): a throwing key() enumeration names the enumeration.
    const enumStorage = fakeStorage();
    enumStorage.setItem(`${NS}:clr2:${HOST_1}:1`, "{}");
    const enumRows = createRowLog({ storage: enumStorage, runId: "clr2" });
    enumStorage.key = () => {
      throw new Error("the substrate is broken");
    };
    const enumFault = assertThrows(
      () => enumRows.clear(),
      "a crashing enumeration fails the clear closed by name",
    );
    named(new Error(enumFault), "the clear");
    assert(
      enumFault.includes("the key enumeration"),
      `the fault names the enumeration: ${enumFault}`,
    );

    // (c) clear(): a throwing length getter, the enumeration's first read.
    const lenStorage = fakeStorage();
    lenStorage.setItem(`${NS}:clr3:${HOST_1}:1`, "{}");
    const lenRows = createRowLog({ storage: lenStorage, runId: "clr3" });
    Object.defineProperty(lenStorage, "length", {
      get() {
        throw new Error("the substrate is broken");
      },
    });
    const lenFault = assertThrows(
      () => lenRows.clear(),
      "a throwing length fails the clear closed by name",
    );
    named(new Error(lenFault), "the clear");

    // (d) the ring's eviction: append past the bound with a crashing
    // removeItem — the eviction names the key it could not drop.
    const evictStorage = fakeStorage();
    const rows = createRowLog({ storage: evictStorage, runId: "evictf", maxRecords: 2, byteBudget: 1_000_000 });
    rows.append(HOST_1, rowAt(1));
    rows.append(HOST_1, rowAt(2));
    evictStorage.removeItem = () => {
      throw new Error("the substrate is broken");
    };
    const evictFault = assertThrows(
      () => rows.append(HOST_1, rowAt(3)),
      "a crashing eviction is named instead of propagating raw",
    );
    named(new Error(evictFault), "the eviction");
    assert(
      evictFault.includes(`${NS}:evictf:${HOST_1}:row:1`),
      `the fault names the evicted key: ${evictFault}`,
    );
  });
}
