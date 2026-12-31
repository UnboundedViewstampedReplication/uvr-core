/**
 * Ring 4 over the real middle wrappers: three isolated wrappers stamped by
 * `stampOut`, stepping through the one global event queue by way of the
 * run-to-quiescence pump — the assembled system's check, elevated one ring
 * above the raw seam driver. The wrapper boundary is the page's whole view
 * of one replica, so the pump handler drives `wrapper.step` and routes the
 * effects it releases; the host obligations (the journal write-through and
 * the `UVR_APPLY → UVR_APPLIED` cascade) run inside the wrappers.
 *
 * `cluster-middle.progress-law-agreement-quiescence` is the non-adversarial
 * progress law at this ring (`docs/decision-log.md` entry 5): three
 * wrappers (`SIM_CONFIG.replicaCount`), fixed dues, zero jitter — the queue
 * drains empty inside the nested bounds, both proposals land at every
 * wrapper (the cascade's observable: an applied frontier no raw-seam run
 * could move, because it alone feeds the acknowledgement back), the
 * replicas agree on the ballot word and on exactly one serving primary, and
 * the end state is written through to the substrate.
 *
 * `cluster-middle.replay-two-runs-one-trace` runs the same script twice and
 * demands the same drained trace and the same end frontiers — the
 * observable failure of the "the core never arms a timer" doctrine would
 * be a run that differs on wall-clock noise. No protocol logic is
 * re-proved: the assertions are of agreement, progress, quiescence and the
 * obligations only.
 */
import { createEventQueue } from "../web/scheduler.mjs";
import { EFFECT_KIND, INPUT_KIND } from "../web/marshaller.mjs";
import { uvrWasmBytes } from "./artifact.mjs";
import { stampedCluster, toHex } from "./wrapper-driver.mjs";
import { runToQuiescence } from "./pump.mjs";
import { assert, assertEqual, test } from "./harness.mjs";

/** The one-way delivery latency the fixed schedule adds to every send. */
const LATENCY_MS = 5;

/**
 * One queued cluster record, as the script's handler reads it. The record
 * set is pinned per boundary entry 3: the dispatch alphabet here is the
 * battery ring's `tick`, `propose` and `deliver` kinds.
 *
 * @typedef {object} ClusterEvent
 * @property {string} kind
 * @property {number} at the logical time the record fires
 * @property {import("../web/middle.mjs").ReplicaWrapper} [wrapper]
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
 * @property {import("../web/middle.mjs").ReplicaWrapper[]} wrappers ready once run() resolved
 * @property {import("../web/middle.mjs").HostStore} store the wrappers' shared substrate
 */

/**
 * Builds one scripted cluster exchange over the real wrappers: the leader
 * ticks, then two proposals travel the full round — sends, peer
 * deliveries, acceptances, commits — with every send scheduled for
 * `LATENCY_MS` later in the one global queue.
 *
 * @param {Uint8Array<ArrayBuffer>} bytes the compiled module bytes
 * @param {string} runId the run id inside the storage keys
 * @returns {ClusterScript}
 */
function clusterScript(bytes, runId) {
  /** @type {import("../web/middle.mjs").ReplicaWrapper[]} */
  const wrappers = [];
  /** @type {import("../web/middle.mjs").HostStore | undefined} */
  let store = undefined;
  /** @type {import("../web/scheduler.mjs").EventQueue<ClusterEvent>} */
  const queue = createEventQueue();
  /** @type {string[]} */
  const trace = [];
  const counts = { refusals: 0, applies: 0 };
  /** @type {Map<import("../web/middle.mjs").ReplicaWrapper, number>} */
  const ticks = new Map();
  /** @type {bigint} */
  let lastMovement = -1n;

  /** The wrapper's driver tick: strictly increasing, anchored to the event. */
  const bump = (/** @type {import("../web/middle.mjs").ReplicaWrapper} */ wrapper, /** @type {number} */ at) => {
    const tick = Math.max(ticks.get(wrapper) ?? 0, 0) + 1;
    const stamped = Math.max(tick, at);
    ticks.set(wrapper, stamped);
    return stamped;
  };

  /** @type {(event: ClusterEvent) => void} */
  const handle = (event) => {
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
    trace.push(`${event.kind}@${event.at} on=${Number(wrapper.own)} code=${outcome.code}`);
    if (outcome.code === 2) {
      counts.refusals += 1;
    }
    for (const effect of outcome.effects) {
      if (effect.kind === EFFECT_KIND.APPLY) {
        counts.applies += 1;
        trace.push(
          `apply@${event.at} on=${Number(wrapper.own)} slot=${effect.slot} op=${effect.operationId.msb},${effect.operationId.lsb}`,
        );
      } else if (effect.kind === EFFECT_KIND.SEND) {
        const target = wrappers.find((entry) => entry.own === effect.to);
        if (target === undefined) {
          trace.push(`unroutable@${event.at} on=${Number(wrapper.own)} to=${effect.to}`);
        } else {
          const due = event.at + LATENCY_MS;
          queue.schedule({ kind: "deliver", at: due, wrapper: target, from: Number(wrapper.own), message: effect.message }, due);
        }
      }
    }
  };

  const run = async () => {
    const stamped = await stampedCluster(bytes, { run: runId });
    wrappers.push(...stamped.wrappers);
    store = stamped.store;
    const leader = wrappers[0];
    queue.schedule({ kind: "tick", at: 10, wrapper: leader }, 10);
    queue.schedule(
      { kind: "propose", at: 20, wrapper: leader, msb: 7, lsb: 9, payload: "hello, cluster" },
      20,
    );
    queue.schedule(
      { kind: "propose", at: 30, wrapper: leader, msb: 8, lsb: 10, payload: "second" },
      30,
    );
    const movement = () =>
      wrappers.reduce((sum, wrapper) => sum + wrapper.progress().revision, 0n) +
      BigInt(counts.applies);
    lastMovement = movement();
    return runToQuiescence({
      queue,
      handle,
      progress: () => {
        const next = movement();
        const moved = next !== lastMovement;
        lastMovement = next;
        return moved;
      },
      eventCap: 512,
      stallThreshold: 64,
    });
  };

  return { run, trace, counts, wrappers, get store() { return /** @type {import("../web/middle.mjs").HostStore} */ (store); } };
}

/**
 * Registers the ring-4-over-wrappers batteries.
 *
 * @returns {void}
 */
export function registerClusterMiddleTests() {
  test("cluster-middle.progress-law-agreement-quiescence", async () => {
    const script = clusterScript(await uvrWasmBytes(), "ring4");
    const outcome = await script.run();
    const wrappers = script.wrappers;
    try {
      assertEqual(outcome.drained, true, "the queue drains empty inside the nested bounds");
      assertEqual(outcome.capped, false, "the event cap was not reached");
      assertEqual(outcome.stalled, false, "the stall threshold was not reached");
      assertEqual(script.counts.refusals, 0, "no input was refused");
      assert(
        script.counts.applies >= 3,
        `the proposals landed as applies across the cluster (applies=${script.counts.applies})`,
      );
      assert(script.trace.join("\n").includes("unroutable") === false, "every send named a wrapper");
      // Agreement: one ballot word across the ring, one serving primary.
      const words = wrappers.map((wrapper) => wrapper.ballot());
      assertEqual(
        words.map((word) => word.toString()).join(","),
        Array(wrappers.length).fill(words[0].toString()).join(","),
        "all wrappers report the same ballot word",
      );
      const serving = wrappers.filter((wrapper) => wrapper.isPrimary());
      assertEqual(serving.length, 1, "exactly one wrapper is the serving primary");
      assertEqual(serving[0], wrappers[0], "the serving primary is the leader");
      // Progress: both proposals reached every wrapper and were applied
      // there — the frontier no raw-seam run could move, moved by the
      // wrapper's own cascade.
      for (const wrapper of wrappers) {
        const snapshot = wrapper.progress();
        assert(
          snapshot.committed >= 4n,
          `the committed frontier advanced past both proposals (${Number(wrapper.own)}): ${snapshot.committed}`,
        );
        assert(
          snapshot.applied >= 4n,
          `the applied frontier advanced past both proposals (${Number(wrapper.own)}): ${snapshot.applied}`,
        );
        assertEqual(wrapper.lastRefusal(), null, `no refusal was recorded (${Number(wrapper.own)})`);
      }
      // The obligation reaches the assembled ring: every wrapper's journal
      // is written through to the substrate at quiescence.
      for (const wrapper of wrappers) {
        assertEqual(
          script.store.get(wrapper.journalKey()),
          toHex(wrapper.journal()),
          `the end journal is written through to the substrate (${wrapper.journalKey()})`,
        );
      }
    } finally {
      for (const wrapper of wrappers) {
        wrapper.free();
      }
    }
  });

  test("cluster-middle.replay-two-runs-one-trace", async () => {
    const bytes = await uvrWasmBytes();
    const first = clusterScript(bytes, "replay");
    const second = clusterScript(bytes, "replay");
    const firstOutcome = await first.run();
    const secondOutcome = await second.run();
    try {
      assertEqual(first.trace.join("\n"), second.trace.join("\n"), "two runs drain the same trace");
      assertEqual(firstOutcome.events, secondOutcome.events, "the runs handled the same record count");
      assertEqual(firstOutcome.passes, secondOutcome.passes, "the runs took the same passes");
      assertEqual(first.counts.applies, second.counts.applies, "the runs released the same applies");
      for (let index = 0; index < first.wrappers.length; index += 1) {
        const left = first.wrappers[index].progress();
        const right = second.wrappers[index].progress();
        assertEqual(
          `${left.committed},${left.applied},${left.revision}`,
          `${right.committed},${right.applied},${right.revision}`,
          `the runs left the same frontier on replica ${Number(first.wrappers[index].own)}`,
        );
      }
      for (const script of [first, second]) {
        for (const wrapper of script.wrappers) {
          assertEqual(
            script.store.get(wrapper.journalKey()),
            toHex(wrapper.journal()),
            `each run's end journal is written through (${wrapper.journalKey()})`,
          );
        }
      }
    } finally {
      for (const script of [first, second]) {
        for (const wrapper of script.wrappers) {
          wrapper.free();
        }
      }
    }
  });
}
