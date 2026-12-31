/**
 * The assembled cluster's laws (`browser/README.md`, The pages): three
 * middle wrappers over one roster, the fictional network, the one global
 * queue and the storage seam, composed by `assembleCluster` and driven
 * through the queue by the run-to-quiescence pump — the page's assembly,
 * headless.
 *
 * `assembly.spontaneous-clients-drive-forward-progress` is the demo path
 * of decision-log entry 5: spontaneous client messages broadcast to every
 * replica; only the leader answers with effects — each follower records a
 * PROPOSE refusal — both operations commit at all three replicas, the
 * flight recorder (the row log) carries the client, refuse and apply rows
 * as evidence, nothing drops on an uncut network, and the drained end
 * state derives `converged`.
 *
 * `assembly.drained-queue-with-work-reports-lockup` is the other side of
 * the same law through the real stack: client operations broadcast into a
 * cluster that never promoted a leader are refused everywhere, the queue
 * drains with the operations outstanding, and the verdict is `locked up —
 * a bug`.
 *
 * Plain assertions: the same module runs under bun and in the browser.
 */
import { SIM_CONFIG } from "../web/config.mjs";
import { INPUT_KIND } from "../web/marshaller.mjs";
import { assembleCluster, deriveVerdict } from "../web/main.mjs";
import { uvrWasmBytes } from "./artifact.mjs";
import { runToQuiescence } from "./pump.mjs";
import { assert, assertEqual, test } from "./harness.mjs";

const NS = SIM_CONFIG.runNamespace;

/**
 * A Web-Storage-shaped in-memory fake: the substrate an assembled run
 * writes through in the batteries.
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
 * One assembled cluster with a finite script over it: each replica ticks
 * on a fixed schedule (the leader's tick first at each round, so the
 * genesis promotion happens before the clients arrive), then two client
 * messages broadcast at their own logical times. The assembly's handler
 * routes the sends back into the queue as `deliver` records; `run` drains
 * it all under the nested bounds.
 *
 * @typedef {object} ScriptedRun
 * @property {import("../web/main.mjs").Assembly} assembly the composed cluster
 * @property {import("../web/store.mjs").HostStorage & { raw: Map<string, string> }} storage the run's substrate
 * @property {import("../web/middle.mjs").ReplicaWrapper[]} wrappers the three wrappers, identity order
 * @property {(tickRounds: number) => import("./pump.mjs").PumpOutcome} run schedule the finite script and drain the queue
 */

/**
 * @param {Uint8Array<ArrayBuffer>} bytes the compiled module bytes
 * @param {string} runId the run's distinct id inside the storage keys
 * @returns {Promise<ScriptedRun>}
 */
async function scriptedRun(bytes, runId) {
  const storage = pageStorage();
  const assembly = await assembleCluster({ bytes, storage, runId });
  const { queue, wrappers } = assembly;
  const movement = () =>
    wrappers.reduce((sum, wrapper) => sum + wrapper.progress().revision, 0n);
  let last = movement();

  /**
   * Schedules the finite script and drains the queue.
   *
   * @param {number} tickRounds rounds of one tick per replica (0 for none)
   * @returns {import("./pump.mjs").PumpOutcome}
   */
  const run = (tickRounds) => {
    for (let round = 1; round <= tickRounds; round += 1) {
      for (const wrapper of wrappers) {
        const due = round * 10;
        queue.schedule({ kind: "tick", at: due, wrapper }, due);
      }
    }
    queue.schedule({ kind: "client", at: 50, verb: "write" }, 50);
    queue.schedule({ kind: "client", at: 70, verb: "write" }, 70);
    return runToQuiescence({
      queue,
      handle: (event) => assembly.handle(event),
      progress: () => {
        const next = movement();
        const moved = next !== last;
        last = next;
        return moved;
      },
      eventCap: 512,
      stallThreshold: 64,
    });
  };
  return { assembly, storage, wrappers, run };
}

/**
 * Registers the assembled-cluster batteries.
 *
 * @returns {void}
 */
export function registerAssemblyTests() {
  test("assembly.spontaneous-clients-drive-forward-progress", async () => {
    const bytes = await uvrWasmBytes();
    const { assembly, storage, wrappers, run } = await scriptedRun(bytes, "asm-law");
    const initial = wrappers.map((wrapper) => wrapper.progress().applied);
    try {
      const outcome = run(6);
      assertEqual(outcome.drained, true, "the queue drains empty inside the nested bounds");
      assertEqual(outcome.capped, false, "the event cap was not reached");
      assertEqual(outcome.stalled, false, "the stall threshold was not reached");
      // Forward progress: both operations applied at every replica, past
      // each replica's starting frontier, and the frontiers agree.
      const finals = wrappers.map((wrapper) => wrapper.progress().applied);
      for (let index = 0; index < wrappers.length; index += 1) {
        const before = initial[index];
        const after = finals[index];
        if (before === undefined || after === undefined) {
          throw new Error(`replica ${index} has a frontier`);
        }
        assert(
          after > before,
          `the applied frontier advanced (${index}): ${before} -> ${after}`,
        );
        assertEqual(
          after,
          finals[0],
          `the frontiers agree at replica ${index}: ${after} vs ${finals[0]}`,
        );
      }
      assert(finals[0] !== undefined && finals[0] > 0n, "the run committed past zero");
      // Exactly one serving primary: the leader.
      assertEqual(
        wrappers.filter((wrapper) => wrapper.isPrimary()).length,
        1,
        "exactly one replica serves as primary",
      );
      // Nothing dropped: the network is uncut.
      assertEqual(assembly.network.dropped, 0, "an uncut network drops nothing");
      // The flight recorder is the evidence: every replica recorded the
      // broadcast (client rows), each follower refused exactly the two
      // PROPOSEs (only the leader responds), and every replica recorded
      // the applies.
      for (const wrapper of wrappers) {
        const rows = assembly.rowLog.readAll(wrapper.host);
        const clientRows = rows.filter((row) => row.kind === "client");
        assertEqual(
          clientRows.length,
          2,
          `the broadcast reached every replica (${wrapper.host})`,
        );
        const proposeRefusals = rows.filter(
          (row) => row.kind === "refuse" && row.input === INPUT_KIND.PROPOSE,
        );
        const otherRefusals = rows.filter(
          (row) => row.kind === "refuse" && row.input !== INPUT_KIND.PROPOSE,
        );
        assertEqual(otherRefusals.length, 0, `no other input was refused (${wrapper.host})`);
        assertEqual(
          proposeRefusals.length,
          wrapper.isPrimary() ? 0 : 2,
          `only the leader answers the client: ${proposeRefusals.length} PROPOSE refusals (${wrapper.host})`,
        );
        const applyRows = rows.filter((row) => row.kind === "apply");
        assert(
          applyRows.length >= 2,
          `both operations applied on this node's recorder (${wrapper.host}): ${applyRows.length}`,
        );
        if (rows.length > 0) {
          assert(Object.isFrozen(rows[0]), `the recorded rows are frozen (${wrapper.host})`);
        }
      }
      // Every stored row key lives under the run's namespace.
      for (const key of storage.raw.keys()) {
        assert(key.startsWith(`${NS}:asm-law:`), `the key belongs to the run: ${key}`);
      }
      // The drained end state derives `converged` — the analysis view's
      // law over a real run, not a crafted input.
      assertEqual(
        deriveVerdict({
          queueSize: assembly.queue.size,
          outstanding: assembly.outstandingCount(),
          applied: assembly.appliedFrontiers(),
          genesis: assembly.genesisFrontiers(),
        }),
        "converged",
        "the drained, agreeing, un-outstanding run reports converged",
      );
      assertEqual(assembly.outstandingCount(), 0, "every issued operation completed");
    } finally {
      assembly.free();
    }
  });

  test("assembly.drained-queue-with-work-reports-lockup", async () => {
    const bytes = await uvrWasmBytes();
    const { assembly, run } = await scriptedRun(bytes, "asm-lock");
    try {
      // No ticks: no replica ever promotes, so every replica refuses the
      // broadcast, the queue drains, and the operations are outstanding.
      const outcome = run(0);
      assertEqual(outcome.drained, true, "the queue drains empty");
      assertEqual(assembly.queue.size, 0, "the drained queue holds nothing");
      assertEqual(assembly.outstandingCount(), 2, "both client operations are outstanding");
      assertEqual(
        deriveVerdict({
          queueSize: assembly.queue.size,
          outstanding: assembly.outstandingCount(),
          applied: assembly.appliedFrontiers(),
          genesis: assembly.genesisFrontiers(),
        }),
        "locked up — a bug",
        "a drained queue with work outstanding reports the lock-up",
      );
    } finally {
      assembly.free();
    }
  });
}
