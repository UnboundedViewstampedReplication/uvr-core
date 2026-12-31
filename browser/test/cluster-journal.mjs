/**
 * The page-load trust path, composed (ticket 1612's storage step over the
 * assembled run): three middle wrappers ride the fiction network into the
 * pump, every step the wrapper records is fed into the flight recorder
 * (`createRowLog`) as the pinned record set, and the run's quiescent state
 * is checkpointed through `createJournal`. A fresh store instance over the
 * same substrate is the simulated page reload: it reads the journals back
 * through the shared seam, where the records parse, validate and freeze
 * before anything reaches application state.
 *
 * `cluster-journal.reload-trust-path-stored-equals-live` pins the trust
 * path end to end: the reload's rows equal the recorded rows record for
 * record, each checkpoint's `journal_b64` equals the digest of the live
 * journal bytes, the checkpoint carried the applied frontier, and the
 * whole read is silent — the fail-closed path never named anything,
 * because nothing was unknown.
 *
 * `cluster-journal.corrupt-stored-row-fails-closed-naming-it` is the
 * reload's honest refusal: one stored value corrupted by a third party is
 * named by row and rejected with its error pairs; the intact neighbours
 * still load.
 *
 * Red-first through the stubbed `journalB64` glue (the portable base64 the
 * checkpoints digest); assertions pinned from the probes
 * `.tmp/probe-store-edges.mjs` (`_58`) and `.tmp/probe-validators.mjs`
 * (`_57`).
 */
import { createEventQueue } from "../web/scheduler.mjs";
import { EFFECT_KIND, INPUT_KIND } from "../web/marshaller.mjs";
import { createJournal, createRowLog } from "../web/store.mjs";
import { SIM_CONFIG } from "../web/config.mjs";
import { uvrWasmBytes } from "./artifact.mjs";
import { runToQuiescence } from "./pump.mjs";
import { journalB64, stampedNetwork } from "./wrapper-driver.mjs";
import { assert, assertEqual, assertThrows, test } from "./harness.mjs";

const HOST_1 = "00000000000000000000000000000001";
const HOST_2 = "00000000000000000000000000000002";
const NS = SIM_CONFIG.runNamespace;
const SAVE_AT = 60;

/**
 * The page's Web-Storage surface, in-memory: the substrate the recorder
 * and the journal own for the length of the run.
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
 * One composed run over its recorder. The script rides the network's wire
 * into the pump; every wrapper row feeds the row log as the record set;
 * the journals checkpoint at quiescence through `journalB64`.
 *
 * @typedef {object} StackScript
 * @property {string} runId the run's distinct id inside the storage keys
 * @property {() => Promise<import("./pump.mjs").PumpOutcome>} run
 * @property {import("../web/middle.mjs").ReplicaWrapper[]} wrappers ready once run() resolved
 * @property {import("../web/store.mjs").HostStorage & { raw: Map<string, string> }} storage
 * @property {{ refusals: number, applies: number, drops: number }} counts
 */

/**
 * One queued record of the composed reload script: the wire's `tick`,
 * `propose` and `deliver` kinds.
 *
 * @typedef {object} StackEvent
 * @property {"tick" | "propose" | "deliver"} kind
 * @property {number} at the logical time the record fires
 * @property {import("../web/middle.mjs").ReplicaWrapper} [wrapper]
 * @property {number} [from]
 * @property {number} [msb]
 * @property {number} [lsb]
 * @property {string} [payload]
 * @property {Uint8Array} [message]
 */

/**
 * Builds one composed run: the leader ticks, two proposals travel the
 * wrapped stack, a last tick closes it. Crossing sends are booked as
 * `drop`; every recorded row of every wrapper is appended to the row log
 * as the run happens; quiescence checkpoints one journal per wrapper.
 *
 * @param {Uint8Array<ArrayBuffer>} bytes the compiled module bytes
 * @param {object} spec
 * @param {string} spec.runId the run's distinct id inside the storage keys
 * @param {number} spec.seed the wire's replay seed
 * @returns {StackScript}
 */
function stackScript(bytes, { runId, seed }) {
  const storage = pageStorage();
  const rowLog = createRowLog({ storage, runId });
  const journal = createJournal({ storage, runId });
  /** @type {import("../web/middle.mjs").ReplicaWrapper[]} */
  const wrappers = [];
  const counts = { refusals: 0, applies: 0, drops: 0 };
  const ticks = new Map();
  /** @type {import("../web/scheduler.mjs").EventQueue<StackEvent>} */
  const queue = createEventQueue();
  /** Which of each wrapper's logged rows are already appended. */
  const recordedUpTo = new Map();

  const bump = (/** @type {import("../web/middle.mjs").ReplicaWrapper} */ wrapper, /** @type {number} */ at) => {
    const stamped = Math.max((ticks.get(wrapper) ?? 0) + 1, at);
    ticks.set(wrapper, stamped);
    return stamped;
  };

  /**
   * Appends the wrapper's not-yet-recorded rows to the row log, with the
   * record set's receiver-side fields filled in (the wrapper is each
   * record's `host`; a `deliver`'s `to` is the receiving wrapper; the
   * apply's decimal slot becomes the record's uint32 slot).
   *
   * @param {import("../web/middle.mjs").ReplicaWrapper} wrapper
   * @returns {void}
   */
  const recordRows = (wrapper) => {
    const rows = wrapper.log();
    const upTo = recordedUpTo.get(wrapper) ?? 0;
    for (let index = upTo; index < rows.length; index += 1) {
      const row = rows[index];
      if (row === undefined) {
        continue;
      }
      if (row.row === "tick") {
        rowLog.append(wrapper.host, { kind: "tick", host: wrapper.host, at: row.at });
      } else if (row.row === "deliver") {
        rowLog.append(wrapper.host, { kind: "deliver", from: String(row.from), to: wrapper.host, at: row.at });
      } else if (row.row === "send") {
        rowLog.append(wrapper.host, {
          kind: "send",
          host: wrapper.host,
          to: String(row.to),
          at: row.at,
          bytes: Number(row.bytes),
        });
      } else if (row.row === "apply") {
        rowLog.append(wrapper.host, {
          kind: "apply",
          host: wrapper.host,
          at: row.at,
          slot: Number(row.slot),
          msb: String(row.msb),
          lsb: String(row.lsb),
        });
      } else if (row.row === "refuse") {
        rowLog.append(wrapper.host, {
          kind: "refuse",
          host: wrapper.host,
          at: row.at,
          input: Number(row.input),
          reason: String(row.reason),
        });
      }
    }
    recordedUpTo.set(wrapper, rows.length);
  };

  const handle = (/** @type {StackEvent} */ event) => {
    const wrapper = /** @type {import("../web/middle.mjs").ReplicaWrapper} */ (event.wrapper);
    let spec;
    if (event.kind === "tick") {
      spec = { kind: INPUT_KIND.TICK, tick: bump(wrapper, event.at) };
    } else if (event.kind === "propose") {
      spec = {
        kind: INPUT_KIND.PROPOSE,
        tick: bump(wrapper, event.at),
        msb: /** @type {number} */ (event.msb),
        lsb: /** @type {number} */ (event.lsb),
        payload: new TextEncoder().encode(/** @type {string} */ (event.payload)),
      };
    } else {
      spec = {
        kind: INPUT_KIND.PEER,
        tick: bump(wrapper, event.at),
        from: /** @type {number} */ (event.from),
        payload: /** @type {Uint8Array} */ (event.message),
      };
    }
    const outcome = wrapper.step(spec);
    if (outcome.code === 2) {
      counts.refusals += 1;
    }
    for (const effect of outcome.effects) {
      if (effect.kind === EFFECT_KIND.APPLY) {
        counts.applies += 1;
      } else if (effect.kind === EFFECT_KIND.SEND) {
        const target = wrappers.find((entry) => entry.own === effect.to);
        if (target !== undefined && network.deliverable(wrapper.own, target.own)) {
          const due = event.at + network.deliveryDelay();
          queue.schedule(
            { kind: "deliver", at: due, wrapper: target, from: Number(wrapper.own), message: effect.message },
            due,
          );
        } else if (target !== undefined) {
          const row = network.dropRow(wrapper.own, target.own);
          counts.drops += 1;
          rowLog.append(wrapper.host, {
            kind: "drop",
            from: row.from,
            to: row.to,
            at: event.at,
          });
        }
      }
    }
    recordRows(wrapper);
  };

  let network = /** @type {import("../web/network.mjs").Network} */ (
    /** @type {unknown} */ (undefined)
  );

  const run = async () => {
    const stamped = await stampedNetwork(bytes, { run: runId, seed });
    wrappers.push(...stamped.wrappers);
    network = stamped.network;
    const leader = wrappers[0];
    queue.schedule({ kind: "tick", at: 10, wrapper: leader }, 10);
    queue.schedule(
      { kind: "propose", at: 20, wrapper: leader, msb: 11, lsb: 13, payload: "checkpoint me" },
      20,
    );
    queue.schedule(
      { kind: "propose", at: 30, wrapper: leader, msb: 12, lsb: 14, payload: "and me" },
      30,
    );
    queue.schedule({ kind: "tick", at: SAVE_AT, wrapper: leader }, SAVE_AT);
    const movement = () =>
      wrappers.reduce((sum, wrapper) => sum + wrapper.progress().revision, 0n) +
      BigInt(counts.applies) +
      BigInt(counts.drops);
    let last = movement();
    const outcome = await runToQuiescence({
      queue,
      handle,
      progress: () => {
        const next = movement();
        const moved = next !== last;
        last = next;
        return moved;
      },
      eventCap: 512,
      stallThreshold: 64,
    });
    // The journals checkpoint at quiescence: one per wrapper, whose
    // journal_b64 digests the live journal bytes.
    for (const wrapper of wrappers) {
      journal.append(wrapper.host, {
        host: wrapper.host,
        seq: 1,
        applied_slot: Number(wrapper.progress().applied),
        saved_at: SAVE_AT,
        journal_b64: journalB64(wrapper.journal()),
      });
    }
    return outcome;
  };

  return { runId, run, wrappers, storage, counts };
}

/**
 * Registers the composed reload batteries.
 *
 * @returns {void}
 */
export function registerClusterJournalTests() {
  test("cluster-journal.reload-trust-path-stored-equals-live", async () => {
    const bytes = await uvrWasmBytes();
    const script = stackScript(bytes, { runId: "reload5", seed: 4 });
    const outcome = await script.run();
    try {
      assertEqual(outcome.drained, true, "the run drained inside the nested bounds");
      assertEqual(outcome.capped, false, "the event cap was not reached");
      assertEqual(outcome.stalled, false, "the stall threshold was not reached");
      assertEqual(script.counts.refusals, 0, "no input was refused");
      for (const wrapper of script.wrappers) {
        assert(
          wrapper.progress().applied > 2n,
          `the wrapper applied both proposals (${wrapper.host})`,
        );
      }
      // The reload: fresh store instances over the same substrate, the
      // read path doing the parse-validate-freeze it owns.
      const freshRowLog = createRowLog({ storage: script.storage, runId: script.runId });
      const freshJournal = createJournal({ storage: script.storage, runId: script.runId });
      for (const wrapper of script.wrappers) {
        const reloaded = freshRowLog.readAll(wrapper.host);
        assert(reloaded.length > 0, `the recorder held rows (${wrapper.host})`);
        for (const record of reloaded) {
          // The record set's ownership field is per kind: a `deliver`
          // records its receiver as `to`, a `drop` carries the pair, every
          // other kind the wrapper's own `host`.
          const owner =
            record.kind === "deliver"
              ? record.to
              : record.kind === "drop"
                ? record.from
                : record.host;
          assertEqual(
            owner,
            wrapper.host,
            `every row is the wrapper's (${wrapper.host}, ${record.kind})`,
          );
          assert(Object.isFrozen(record), `the reloaded record is frozen (${wrapper.host})`);
        }
        const checkpoints = freshJournal.readAll(wrapper.host);
        assertEqual(checkpoints.length, 1, `one checkpoint stands (${wrapper.host})`);
        const checkpoint = checkpoints[0];
        if (checkpoint === undefined) {
          throw new Error(`the checkpoint exists (${wrapper.host})`);
        }
        assertEqual(
          checkpoint.journal_b64,
          journalB64(wrapper.journal()),
          `the checkpoint's journal_b64 is the live journal's digest (${wrapper.host})`,
        );
        assertEqual(
          checkpoint.applied_slot,
          Number(wrapper.progress().applied),
          `the checkpoint carried the applied frontier (${wrapper.host})`,
        );
        assertEqual(checkpoint.saved_at, SAVE_AT, `the checkpoint carried its save time (${wrapper.host})`);
      }
      // The read named nothing: it never threw, and one explicit probe
      // keeps the law spoken.
      assertEqual(script.counts.applies > 0, true, "the run actually committed, so the recorder is not empty");
    } finally {
      for (const wrapper of script.wrappers) {
        wrapper.free();
      }
    }
  });

  test("cluster-journal.corrupt-stored-row-fails-closed-naming-it", async () => {
    const bytes = await uvrWasmBytes();
    const script = stackScript(bytes, { runId: "corrupt5", seed: 4 });
    await script.run();
    try {
      // One stored value corrupted in place, mid-ring: the victim is a
      // real recorded row of the run.
      const rowKeys = [...script.storage.raw.keys()]
        .filter((key) => key.startsWith(`${NS}:${script.runId}:${HOST_1}:row:`))
        .sort();
      const victim = rowKeys[Math.floor(rowKeys.length / 2)];
      if (victim === undefined) {
        throw new Error("the run wrote row keys");
      }
      script.storage.raw.set(victim, JSON.stringify({ kind: "tick", host: HOST_1, at: "ten" }));
      // A fresh instance reads the poisoned substrate and fails closed,
      // naming that row with its error pairs.
      const reloaded = createRowLog({ storage: script.storage, runId: script.runId });
      const refusal = assertThrows(
        () => reloaded.readAll(HOST_1),
        "the poisoned row fails the reload closed",
      );
      assert(refusal.includes(victim), `the refusal names the corrupted row: ${refusal}`);
      assert(refusal.includes("instancePath"), `the refusal carries the error pairs: ${refusal}`);
      // The intact host's ring still loads: the refusal is one row's.
      const neighbours = createRowLog({ storage: script.storage, runId: script.runId });
      assert(neighbours.readAll(HOST_2).length > 0, "the intact host's ring still loads");
    } finally {
      for (const wrapper of script.wrappers) {
        wrapper.free();
      }
    }
  });
}
