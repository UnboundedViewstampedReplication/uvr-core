/**
 * The rings 4 and 5: three replicas stepping through the one global event
 * queue — the assembled system as a check, and the pump's own bounds.
 *
 * `cluster.progress-law-agreement-quiescence` is the non-adversarial
 * progress law as a battery (`docs/decision-log.md` entry 5): with the
 * leader ticking and two proposals in flight, the queue drains empty
 * inside the nested bounds, the replicas agree on the current view's
 * primary, and no input is refused. `cluster.replay-two-runs-one-trace`
 * runs the same script twice and demands the same drained trace — the
 * observable failure of the "the core never arms a timer" doctrine would
 * be a run that differs on wall-clock noise. The bounds battery pins the
 * pump itself: the cap and the stall threshold stop a run that never goes
 * quiet. No protocol logic is re-proved: the assertions are of agreement,
 * progress and quiescence only.
 *
 * The script's queue records extend the machinery's generic alphabet (the
 * queue stays generic; the demo pins its own closed set at its dispatch
 * boundary): the battery ring's kinds are `tick` (step the leader),
 * `propose`, and `deliver` (a message's logical arrival).
 */
import { createEventQueue } from "../web/scheduler.mjs";
import { EFFECT_KIND, INPUT_KIND } from "../web/marshaller.mjs";
import { uvrWasmBytes } from "./artifact.mjs";
import {
  drainEffects,
  freeCluster,
  lastRefusalOf,
  provisionCluster,
  readProgressOf,
  stepInput,
} from "./driver.mjs";
import { runToQuiescence } from "./pump.mjs";
import { assert, assertEqual, test } from "./harness.mjs";

/** The one-way delivery latency the fixed schedule adds to every send. */
const LATENCY_MS = 5;

/**
 * One queued cluster record, as the script's handlers read it.
 *
 * @typedef {object} ClusterEvent
 * @property {string} kind
 * @property {number} at the logical time the record fires
 * @property {import("./driver.mjs").SeamReplica} [replica]
 * @property {number} [from]
 * @property {number} [msb]
 * @property {number} [lsb]
 * @property {string} [payload]
 * @property {Uint8Array} [message]
 */

/**
 * @typedef {object} ClusterScript
 * @property {() => Promise<import("./pump.mjs").PumpOutcome>} run
 * @property {string[]} trace
 * @property {{ refusals: number, applies: number }} counts
 * @property {import("./driver.mjs").SeamReplica[]} cluster the replicas, ready once run() resolved
 */

/**
 * Builds one scripted cluster exchange: the leader ticks, then two
 * proposals travel the full round — sends, peer deliveries, acceptances,
 * commits — with every send scheduled for `LATENCY_MS` later in the one
 * global queue.
 *
 * @param {Uint8Array<ArrayBuffer>} bytes the compiled module bytes
 * @returns {ClusterScript}
 */
function clusterScript(bytes) {
  /** @type {import("./driver.mjs").SeamReplica[]} */
  const cluster = [];
  /** @type {import("../web/scheduler.mjs").EventQueue<ClusterEvent>} */
  const queue = createEventQueue();
  /** @type {string[]} */
  const trace = [];
  const counts = { refusals: 0, applies: 0 };
  /** @type {bigint} */
  let lastMovement = -1n;

  /** The replica's driver tick: strictly increasing, anchored to the event. */
  const bump = (/** @type {import("./driver.mjs").SeamReplica} */ replica, /** @type {number} */ at) => {
    replica.tick = Math.max(replica.tick + 1, at);
    return replica.tick;
  };

  /** @type {(event: ClusterEvent) => void} */
  const handle = (event) => {
    const replica = /** @type {import("./driver.mjs").SeamReplica} */ (event.replica);
    let spec;
    if (event.kind === "tick") {
      spec = { kind: INPUT_KIND.TICK, tick: bump(replica, event.at) };
    } else if (event.kind === "propose") {
      spec = {
        kind: INPUT_KIND.PROPOSE,
        tick: bump(replica, event.at),
        msb: /** @type {number} */ (event.msb),
        lsb: /** @type {number} */ (event.lsb),
        payload: new TextEncoder().encode(/** @type {string} */ (event.payload)),
      };
    } else {
      spec = {
        kind: INPUT_KIND.PEER,
        tick: bump(replica, event.at),
        from: /** @type {number} */ (event.from),
        payload: /** @type {Uint8Array} */ (event.message),
      };
    }
    const code = stepInput(replica, spec);
    trace.push(`${event.kind}@${event.at} on=${replica.id} code=${code}`);
    if (code === 2) {
      counts.refusals += 1;
    }
    for (const effect of drainEffects(replica)) {
      if (effect.kind === EFFECT_KIND.APPLY) {
        counts.applies += 1;
        trace.push(
          `apply@${event.at} on=${replica.id} slot=${effect.slot} op=${effect.operationId.msb},${effect.operationId.lsb}`,
        );
      } else if (effect.kind === EFFECT_KIND.SEND) {
        const target = cluster.find((entry) => entry.id === Number(effect.to));
        if (target === undefined) {
          trace.push(`unroutable@${event.at} on=${replica.id} to=${effect.to}`);
        } else {
          const due = event.at + LATENCY_MS;
          queue.schedule({ kind: "deliver", at: due, replica: target, from: replica.id, message: effect.message }, due);
        }
      }
    }
  };

  const run = async () => {
    cluster.push(...(await provisionCluster(bytes, 3, 25)));
    const leader = cluster[0];
    queue.schedule({ kind: "tick", at: 10, replica: leader }, 10);
    queue.schedule(
      { kind: "propose", at: 20, replica: leader, msb: 7, lsb: 9, payload: "hello, cluster" },
      20,
    );
    queue.schedule(
      { kind: "propose", at: 30, replica: leader, msb: 8, lsb: 10, payload: "second" },
      30,
    );
    const revisionSum = () =>
      cluster.reduce((sum, entry) => sum + readProgressOf(entry).revision, 0n) +
      BigInt(counts.applies);
    lastMovement = revisionSum();
    return runToQuiescence({
      queue,
      handle,
      progress: () => {
        const movement = revisionSum();
        const moved = movement !== lastMovement;
        lastMovement = movement;
        return moved;
      },
      eventCap: 512,
      stallThreshold: 64,
    });
  };

  return { run, trace, counts, cluster };
}

/**
 * Registers the rings 4 and 5 batteries.
 *
 * @returns {void}
 */
export function registerClusterRunTests() {
  test("cluster.progress-law-agreement-quiescence", async () => {
    const script = clusterScript(await uvrWasmBytes());
    const outcome = await script.run();
    const cluster = script.cluster;
    try {
      assertEqual(outcome.drained, true, "the queue drains empty inside the nested bounds");
      assertEqual(outcome.capped, false, "the event cap was not reached");
      assertEqual(outcome.stalled, false, "the stall threshold was not reached");
      assertEqual(script.counts.refusals, 0, "no input was refused");
      assert(
        script.counts.applies >= 2,
        `the proposals landed as commits (applies=${script.counts.applies})`,
      );
      assert(script.trace.join("\n").includes("unroutable") === false, "every send named a member");
      // Agreement: one view word, one primary, exactly one serving replica.
      const words = cluster.map((replica) => replica.exports.uvr_replica_ballot(replica.handle));
      assertEqual(
        words.map((word) => word.toString()).join(","),
        Array(cluster.length).fill(words[0].toString()).join(","),
        "all replicas report the same ballot word",
      );
      const serving = cluster.map(
        (replica) => replica.exports.uvr_replica_is_primary(replica.handle),
      );
      assertEqual(
        serving.filter((flag) => flag === 1).length,
        1,
        "exactly one replica is the serving primary",
      );
      assertEqual(serving[0], 1, "the serving primary is the leader");
      // Progress: the leader's frontier advanced by both proposals.
      const leaderProgress = readProgressOf(cluster[0]);
      assert(leaderProgress.committed >= 4n, "the leader's committed frontier advanced past both proposals");
      for (const replica of cluster.slice(1)) {
        assert(
          readProgressOf(replica).committed >= 4n,
          `the consensus reached the peer (${replica.id})`,
        );
      }
      assertEqual(lastRefusalOf(cluster[0]), null, "the leader recorded no refusal");
    } finally {
      freeCluster(cluster);
    }
  });

  test("cluster.replay-two-runs-one-trace", async () => {
    const bytes = await uvrWasmBytes();
    const first = clusterScript(bytes);
    const second = clusterScript(bytes);
    const firstOutcome = await first.run();
    const secondOutcome = await second.run();
    try {
      assertEqual(first.trace.join("\n"), second.trace.join("\n"), "two runs drain the same trace");
      assertEqual(firstOutcome.events, secondOutcome.events, "the runs handled the same event count");
      assertEqual(firstOutcome.passes, secondOutcome.passes, "the runs took the same passes");
      for (let index = 0; index < first.cluster.length; index += 1) {
        const left = readProgressOf(first.cluster[index]);
        const right = readProgressOf(second.cluster[index]);
        assertEqual(
          `${left.committed},${left.applied},${left.revision}`,
          `${right.committed},${right.applied},${right.revision}`,
          `the runs left the same frontier on replica ${first.cluster[index].id}`,
        );
      }
    } finally {
      freeCluster(first.cluster);
      freeCluster(second.cluster);
    }
  });

  test("cluster.pump-stops-at-the-bounds", () => {
    // The cap: an event that reschedules itself forever burns to the cap.
    {
      /** @type {import("../web/scheduler.mjs").EventQueue<{ kind: string, at: number }>} */
      const queue = createEventQueue();
      queue.schedule({ kind: "again", at: 1 }, 1);
      const outcome = runToQuiescence({
        queue,
        handle: (event) => {
          const at = (event.at ?? 1) + 1;
          queue.schedule({ kind: "again", at }, at);
        },
        eventCap: 50,
        stallThreshold: 4096,
      });
      assertEqual(outcome.capped, true, "the hard event cap stops a chattering run");
      assertEqual(outcome.events, 50, "the run handled exactly the cap's worth of events");
      assertEqual(outcome.stalled, false, "the cap came first");
      assertEqual(outcome.drained, false, "a capped run is not a quiescent run");
    }
    // The stall: rescheduling forever, never marking progress.
    {
      /** @type {import("../web/scheduler.mjs").EventQueue<{ kind: string, at: number }>} */
      const queue = createEventQueue();
      queue.schedule({ kind: "again", at: 1 }, 1);
      const outcome = runToQuiescence({
        queue,
        handle: (event) => {
          const at = (event.at ?? 1) + 1;
          queue.schedule({ kind: "again", at }, at);
        },
        eventCap: 4096,
        stallThreshold: 8,
        progress: () => false,
      });
      assertEqual(outcome.stalled, true, "the no-progress threshold stops a quiet-but-busy run");
      assertEqual(outcome.events, 8, "the stall fired exactly at the threshold");
      assertEqual(outcome.capped, false, "the stall came first");
      assertEqual(outcome.drained, false, "a stalled run is not a quiescent run");
    }
    // A queue that simply drains quiesces normally.
    {
      /** @type {import("../web/scheduler.mjs").EventQueue<{ kind: string, at: number }>} */
      const queue = createEventQueue();
      queue.schedule({ kind: "once", at: 1 }, 1);
      const outcome = runToQuiescence({ queue, handle: () => {} });
      assertEqual(outcome.drained, true, "a finite queue drains");
      assertEqual(outcome.capped, false, "no cap was hit");
      assertEqual(outcome.stalled, false, "no stall was hit");
      assertEqual(outcome.events, 1, "the single event ran");
    }
  });
}
