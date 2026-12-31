/**
 * The stranded-effects reproduction (ticket 1621's observed path, pinned as
 * law): a `store.set` that throws inside the write-through barrier lands its
 * effects in the seam queue AFTER the seam step itself has already
 * published. The wrapper must keep its consistency across that fault:
 *
 * 1. `middle.storage-fault-is-named-and-recorded` — the fault is named and
 *    observable: the thrown error names the write-through and the host, the
 *    node's log carries a `refuse` row for it at the input's logical time,
 *    the substrate holds no half-written value, the seam's own refusal
 *    channel stays clean (the seam did not refuse — the fault is host-side),
 *    and the wrapper recovers on the next successful step (the store
 *    catches up to the live journal).
 * 2. `middle.storage-fault-does-not-re-attribute-stranded-effects` — the
 *    landing step's effects never surface out of a later step: the step
 *    after the fault releases exactly the effects a fault-free control run
 *    releases, and logs exactly the rows the control logs at its own
 *    logical time — no stranded send re-attributed, no silent delivery.
 *
 * Black box through the wrapper's own surface over the REAL
 * `browser/wasm/uvr.wasm`. Plain assertions: the same module runs under bun
 * and in the browser.
 */
import { INPUT_KIND } from "../web/marshaller.mjs";
import { stampOut } from "../web/middle.mjs";
import { loadUvr } from "../web/replica.mjs";
import { uvrWasmBytes } from "./artifact.mjs";
import { assert, assertEqual, assertThrows, test } from "./harness.mjs";

/**
 * A Web-Storage-shaped substrate whose `set` throws on exactly the
 * `failAt`-th write and works otherwise — the quota failure at the
 * barrier, injected.
 *
 * @param {number} failAt the one-based write index that throws
 * @returns {import("../web/middle.mjs").HostStore & { entries: Map<string, string> }}
 */
function failingStore(failAt) {
  const entries = new Map();
  let sets = 0;
  return {
    entries,
    get: (key) => entries.get(key) ?? null,
    set: (key, value) => {
      sets += 1;
      if (sets === failAt) {
        throw new Error("storage quota exceeded");
      }
      entries.set(key, value);
    },
  };
}

/**
 * A healthy Web-Storage-shaped substrate: the control run's channel.
 *
 * @returns {import("../web/middle.mjs").HostStore & { entries: Map<string, string> }}
 */
function healthyStore() {
  const entries = new Map();
  return {
    entries,
    get: (key) => entries.get(key) ?? null,
    set: (key, value) => {
      entries.set(key, value);
    },
  };
}

/**
 * Hex-encodes bytes: the wrapper's storage form of a journal, as the
 * write-through writes it.
 *
 * @param {Uint8Array} bytes
 * @returns {string}
 */
function hexOf(bytes) {
  let text = "";
  for (const byte of bytes) {
    text += byte.toString(16).padStart(2, "0");
  }
  return text;
}

/**
 * One leader wrapper over a three-node roster on the given substrate.
 *
 * @param {Uint8Array<ArrayBuffer>} bytes the compiled module bytes
 * @param {import("../web/middle.mjs").HostStore} store the journal substrate
 * @param {string} run the run id inside the storage key
 * @returns {Promise<import("../web/middle.mjs").ReplicaWrapper>}
 */
async function leaderOn(bytes, store, run) {
  const roster = [1, 2, 3].map((index) => ({ system: index, node: index, weight: 1 }));
  const runtime = await loadUvr(bytes);
  return stampOut({ module: runtime, own: 1, roster, run, storage: store });
}

/**
 * The fault-free script both runs execute: open the view with a tick, then
 * propose. The caller decides which run's `set` throws (at the propose's
 * write-through).
 *
 * @param {import("../web/middle.mjs").ReplicaWrapper} leader
 * @returns {{ tick: { code: number }, propose: { code: number, effects: import("../web/marshaller.mjs").CopiedEffect[] } | Error }}
 */
function openAndPropose(leader) {
  const tick = leader.step({ kind: INPUT_KIND.TICK, tick: 10 });
  try {
    const propose = leader.step({
      kind: INPUT_KIND.PROPOSE,
      tick: 20,
      msb: 7,
      lsb: 9,
      payload: new TextEncoder().encode("hello"),
    });
    return { tick, propose };
  } catch (error) {
    return { tick, propose: error instanceof Error ? error : new Error(String(error)) };
  }
}

/**
 * The message bytes of a step's effects, in order: the discriminator
 * between a step's own sends and a stranded predecessor's.
 *
 * @param {import("../web/marshaller.mjs").CopiedEffect[]} effects
 * @returns {string}
 */
function wireOf(effects) {
  return effects
    .map((effect) => `${effect.kind}:${BigInt(effect.to)}:${effect.message.length}`)
    .join("|");
}

/**
 * Registers the stranded-effects batteries.
 *
 * @returns {void}
 */
export function registerMiddleStrandTests() {
  test("middle.storage-fault-is-named-and-recorded", async () => {
    const bytes = await uvrWasmBytes();
    const store = failingStore(2);
    const leader = await leaderOn(bytes, store, "strand");
    try {
      const opened = leader.step({ kind: INPUT_KIND.TICK, tick: 10 });
      assertEqual(opened.code, 0, "the tick publishes (set #1)");
      const persisted = store.get(leader.journalKey());
      if (persisted === null) {
        throw new Error("the tick wrote through under the host's key");
      }
      // The landing step: the seam publishes, then the barrier throws.
      const faulted = assertThrows(
        () =>
          leader.step({
            kind: INPUT_KIND.PROPOSE,
            tick: 20,
            msb: 7,
            lsb: 9,
            payload: new TextEncoder().encode("hello"),
          }),
        "the landing step's barrier fault throws",
      );
      // 1. The fault is NAMED: it states what failed and at which host.
      assert(
        faulted.includes("write-through"),
        `the thrown fault names the write-through: ${faulted}`,
      );
      assert(
        faulted.includes(leader.host),
        `the thrown fault names the host: ${faulted}`,
      );
      // 2. The substrate holds no half-written value: still the tick's.
      assertEqual(
        store.get(leader.journalKey()),
        persisted,
        "the faulted write left the substrate exactly as the last barrier left it",
      );
      // 3. The fault is OBSERVABLE on the node's log: a refuse row at the
      //    input's own logical time, naming the barrier.
      const rows = leader.log();
      const last = rows[rows.length - 1];
      if (last === undefined) {
        throw new Error("the faulted step left a row on the node's log");
      }
      assertEqual(last.row, "refuse", "the fault is recorded as a refuse row");
      assertEqual(last.at, 20, "the row carries the faulted input's logical time");
      assertEqual(last.input, INPUT_KIND.PROPOSE, "the row names the faulted input kind");
      assert(
        typeof last.reason === "string" && last.reason.includes("write-through"),
        `the row's reason names the write-through: ${String(last.reason)}`,
      );
      // 4. The seam's own refusal channel stays clean: the seam did not
      //    refuse — the fault is host-side and must not conflate with it.
      assertEqual(leader.lastRefusal(), null, "the seam recorded no refusal");
      // 5. The wrapper recovers: the next successful step writes through,
      //    and the store catches up to the live journal.
      assertEqual(leader.step({ kind: INPUT_KIND.TICK, tick: 30 }).code, 0, "the next step succeeds");
      assertEqual(
        store.get(leader.journalKey()),
        hexOf(leader.journal()),
        "the next successful barrier catches the store up to the live journal",
      );
    } finally {
      leader.free();
    }
  });

  test("middle.storage-fault-does-not-re-attribute-stranded-effects", async () => {
    const bytes = await uvrWasmBytes();
    // The control: the identical script on a healthy substrate.
    const controlStore = healthyStore();
    const control = await leaderOn(bytes, controlStore, "control");
    // The fault run: the identical script, set #2 (the propose's barrier) throws.
    const faultStore = failingStore(2);
    const faulted = await leaderOn(bytes, faultStore, "faulted");
    try {
      const controlScript = openAndPropose(control);
      assertEqual(controlScript.tick.code, 0, "the control tick publishes");
      if (controlScript.propose instanceof Error) {
        throw new Error("the control propose must not fault");
      }
      assertEqual(controlScript.propose.code, 0, "the control propose publishes");
      assert(controlScript.propose.effects.length > 0, "the control propose releases its sends");

      const faultScript = openAndPropose(faulted);
      assertEqual(faultScript.tick.code, 0, "the faulted tick publishes");
      if (!(faultScript.propose instanceof Error)) {
        throw new Error("the faulted propose's barrier must throw");
      }

      // The next step in each run: the discriminator.
      const controlNext = control.step({ kind: INPUT_KIND.TICK, tick: 30 });
      const faultedNext = faulted.step({ kind: INPUT_KIND.TICK, tick: 30 });
      assertEqual(controlNext.code, 0, "the control's next step succeeds");
      assertEqual(faultedNext.code, 0, "the faulted run's next step succeeds");
      assertEqual(
        wireOf(faultedNext.effects),
        wireOf(controlNext.effects),
        `the step after the fault releases exactly its own effects — no stranded propose send rides along (faulted: [${wireOf(faultedNext.effects)}], control: [${wireOf(controlNext.effects)}])`,
      );
      // And logs exactly what the control logs at that time: no stranded
      // send row re-attributed to the later logical time.
      const rowsAt30 = (/** @type {import("../web/middle.mjs").LogRow[]} */ rows) =>
        rows
          .filter((row) => row.at >= 30)
          .map((row) => JSON.stringify(row))
          .join("\n");
      assertEqual(
        rowsAt30(faulted.log()),
        rowsAt30(control.log()),
        "the rows after the fault are the control's rows — nothing re-attributed",
      );
      // The faulted run's store catches up on the successful step.
      assertEqual(
        faultStore.get(faulted.journalKey()),
        hexOf(faulted.journal()),
        "the successful barrier after the fault writes the live journal through",
      );
    } finally {
      control.free();
      faulted.free();
    }
  });
}
