/**
 * The composed ring: three middle wrappers + the fiction network + the
 * run-to-quiescence pump — the assembly as it exists, messages carrying
 * their seeded `deliveryDelay` as logical arrive times into the one global
 * queue, each crossing send dropped and booked when it meets a cut. The
 * batteries are red-first through the stubbed `stampedNetwork` glue; the
 * assertions are pinned from the composed probe
 * (`.tmp/probe-network-run.mjs`, tees `_47`).
 *
 * `cluster-network.progress-law-through-the-network` is the
 * non-adversarial progress law over the full stack: the wire delivers on
 * the seeded draws, both proposals reach and land at every wrapper, the
 * cluster agrees on the view word and on exactly one serving primary, the
 * journals are written through at quiescence, and the run replays itself —
 * the same seed twice draws the same trace, the same counts, the same end
 * frontiers.
 *
 * `cluster-network.cut-window-drops-exactly-and-lags-honestly` runs the
 * ring across the cut window of one pair: every crossing send is dropped
 * at emission, booked once against the cumulative counter, and recorded as
 * one stamped `drop` row — the dispatcher stamps `at` on the row at append
 * (the 1612 schema). The quorum keeps committing through the window; the
 * cut peer's lag is what it is — in view, at its pre-cut frontier, no
 * invented progress; after the heal the wire delivers to it again.
 */
import { createEventQueue } from "../web/scheduler.mjs";
import { EFFECT_KIND, INPUT_KIND } from "../web/marshaller.mjs";
import { uvrWasmBytes } from "./artifact.mjs";
import { runToQuiescence } from "./pump.mjs";
import { stampedNetwork, toHex } from "./wrapper-driver.mjs";
import { assert, assertEqual, test } from "./harness.mjs";

/**
 * One queued record of the composed script: the wire's `tick`, `propose`
 * and `deliver` kinds plus the partition bookkeeping the window needs
 * (`heal`; the initial cut is stamped before the run starts).
 *
 * @typedef {object} StackEvent
 * @property {string} kind
 * @property {number} at the logical time the record fires
 * @property {import("../web/middle.mjs").ReplicaWrapper} [wrapper]
 * @property {number} [from]
 * @property {number} [msb]
 * @property {number} [lsb]
 * @property {string} [payload]
 * @property {Uint8Array} [message]
 * @property {number | bigint} [a] the heal pair's left end
 * @property {number | bigint} [b] the heal pair's right end
 */

/**
 * One stamped `drop` row, as the dispatcher records it: the network's
 * frozen drop row with `at` appended at booking time.
 *
 * @typedef {object} StampDropRow
 * @property {"drop"} row
 * @property {number} at the emission's logical time
 * @property {string} from the sender's 32-hex identity
 * @property {string} to the target's 32-hex identity
 */

/**
 * @typedef {object} StackScript
 * @property {() => Promise<import("./pump.mjs").PumpOutcome>} run
 * @property {string[]} trace
 * @property {{ refusals: number, applies: number, drops: number }} counts
 * @property {StampDropRow[]} dropRows the stamped rows of every booked drop
 * @property {import("../web/middle.mjs").ReplicaWrapper[]} wrappers ready once run() resolved
 * @property {import("../web/middle.mjs").HostStore} store
 * @property {import("../web/network.mjs").Network} network
 */

/**
 * Builds one composed run: the leader ticks, two proposals travel the
 * wrapped stack over the seeded wire, and a last tick closes the run. The
 * caller may cut a pair before the run (`cutPair`) and queue its heal
 * (`healAt`); without a cut the wire is intact. Sends draw their delay at
 * emission; a send that meets a cut is dropped, booked once, and stamped
 * into the script's drop rows.
 *
 * @param {Uint8Array<ArrayBuffer>} bytes the compiled module bytes
 * @param {object} spec
 * @param {number} spec.seed the replay seed of the wire's draws
 * @param {string} spec.runId the run id inside the storage keys
 * @param {[number, number]} [spec.cutPair] the pair cut before the run; omitted, no cut
 * @param {number} [spec.healAt] the logical time the cut pair heals; omitted, it never heals
 * @returns {StackScript}
 */
function stackScript(bytes, { seed, runId, cutPair, healAt }) {
  /** @type {import("../web/middle.mjs").ReplicaWrapper[]} */
  const wrappers = [];
  /** @type {import("../web/middle.mjs").HostStore | undefined} */
  let store = undefined;
  /** @type {import("../web/network.mjs").Network | undefined} */
  let network = undefined;
  /** @type {import("../web/scheduler.mjs").EventQueue<StackEvent>} */
  const queue = createEventQueue();
  /** @type {string[]} */
  const trace = [];
  /** @type {StampDropRow[]} */
  const dropRows = [];
  const counts = { refusals: 0, applies: 0, drops: 0 };
  /** @type {Map<import("../web/middle.mjs").ReplicaWrapper, number>} */
  const ticks = new Map();

  /** The wrapper's driver tick: strictly increasing, anchored to the event. */
  const bump = (/** @type {import("../web/middle.mjs").ReplicaWrapper} */ wrapper, /** @type {number} */ at) => {
    const stamped = Math.max((ticks.get(wrapper) ?? 0) + 1, at);
    ticks.set(wrapper, stamped);
    return stamped;
  };

  const handle = (/** @type {StackEvent} */ event) => {
    const wireNetwork = /** @type {import("../web/network.mjs").Network} */ (network);
    if (event.kind === "heal") {
      wireNetwork.heal(/** @type {number} */ (event.a), /** @type {number} */ (event.b));
      trace.push(`heal@${event.at}`);
      return;
    }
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
        } else if (wireNetwork.deliverable(wrapper.own, target.own)) {
          const delay = wireNetwork.deliveryDelay();
          const due = event.at + delay;
          queue.schedule(
            { kind: "deliver", at: due, wrapper: target, from: Number(wrapper.own), message: effect.message },
            due,
          );
          trace.push(`send@${event.at} ${Number(wrapper.own)}->${Number(target.own)} due=${due}`);
        } else {
          const row = wireNetwork.dropRow(wrapper.own, target.own);
          counts.drops += 1;
          const stamped = Object.freeze({ row: row.row, at: event.at, from: row.from, to: row.to });
          dropRows.push(stamped);
          trace.push(`drop@${event.at} ${row.from.slice(-1)}->${row.to.slice(-1)} booked=${wireNetwork.dropped}`);
        }
      }
    }
  };

  const run = async () => {
    const stamped = await stampedNetwork(bytes, { run: runId, seed });
    wrappers.push(...stamped.wrappers);
    store = stamped.store;
    network = stamped.network;
    if (cutPair !== undefined) {
      network.cut(cutPair[0], cutPair[1]);
    }
    if (healAt !== undefined && cutPair !== undefined) {
      queue.schedule({ kind: "heal", at: healAt, a: cutPair[0], b: cutPair[1] }, healAt);
    }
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
    queue.schedule({ kind: "tick", at: 60, wrapper: leader }, 60);
    const movement = () =>
      wrappers.reduce((sum, wrapper) => sum + wrapper.progress().revision, 0n) +
      BigInt(counts.applies) +
      BigInt(counts.drops);
    let last = movement();
    return runToQuiescence({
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
  };

  return {
    run,
    trace,
    counts,
    dropRows,
    wrappers,
    get store() {
      return /** @type {import("../web/middle.mjs").HostStore} */ (store);
    },
    get network() {
      return /** @type {import("../web/network.mjs").Network} */ (network);
    },
  };
}

/**
 * Asserts the progress, agreement and write-through laws over one stamped
 * script whose run has drained: every wrapper carried both proposals into
 * its committed and applied frontiers, the ballot word agreed, one serving
 * primary, the journals through to the substrate.
 *
 * @param {StackScript} script
 * @returns {void}
 */
function assertClusterLaws(script) {
  const words = script.wrappers.map((wrapper) => wrapper.ballot());
  assertEqual(
    words.map((word) => word.toString()).join(","),
    Array(script.wrappers.length)
      .fill(words[0].toString())
      .join(","),
    "all wrappers stayed in the one view",
  );
  const serving = script.wrappers.filter((wrapper) => wrapper.isPrimary());
  assertEqual(serving.length, 1, "exactly one wrapper is the serving primary");
  assertEqual(serving[0], script.wrappers[0], "the serving primary is the leader");
  for (const wrapper of script.wrappers) {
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
    assertEqual(
      script.store.get(wrapper.journalKey()),
      toHex(wrapper.journal()),
      `the end journal is written through (${wrapper.journalKey()})`,
    );
  }
}

/**
 * Registers the composed-ring batteries.
 *
 * @returns {void}
 */
export function registerClusterNetworkTests() {
  test("cluster-network.progress-law-through-the-network", async () => {
    const bytes = await uvrWasmBytes();
    const first = stackScript(bytes, { seed: 4, runId: "netrun" });
    const firstOutcome = await first.run();
    const second = stackScript(bytes, { seed: 4, runId: "netrun" });
    const secondOutcome = await second.run();
    try {
      assertEqual(firstOutcome.drained, true, "the queue drains empty inside the nested bounds");
      assertEqual(firstOutcome.capped, false, "the event cap was not reached");
      assertEqual(firstOutcome.stalled, false, "the stall threshold was not reached");
      assertEqual(first.counts.refusals, 0, "no input was refused");
      assertEqual(first.counts.drops, 0, "an intact wire drops nothing");
      assertEqual(first.network.dropped, 0, "the counter agrees with the handler");
      assert(
        first.counts.applies >= 3,
        `the proposals landed as applies across the cluster (applies=${first.counts.applies})`,
      );
      assert(first.trace.join("\n").includes("unroutable") === false, "every send named a wrapper");
      // Every send rode a drawn delay: a whole ms inside the frozen band
      // (the floor keeps it at 1 ms when the band dips).
      for (const line of first.trace) {
        const send = line.match(/^send@(\d+) \d+->\d+ due=(\d+)$/);
        if (send === null) {
          continue;
        }
        const at = Number(send[1]);
        const due = Number(send[2]);
        const delay = due - at;
        assert(
          Number.isInteger(delay) && delay >= 1 && delay <= 18,
          `the delay is a whole ms inside the band [1, 18]: ${delay}`,
        );
      }
      assertClusterLaws(first);
      // The replay: the same seed draws the same run.
      assertEqual(
        first.trace.join("\n"),
        second.trace.join("\n"),
        "the same seed replays the same trace",
      );
      assertEqual(firstOutcome.events, secondOutcome.events, "the runs handled the same records");
      assertEqual(firstOutcome.passes, secondOutcome.passes, "the runs took the same passes");
      assertEqual(
        JSON.stringify(first.counts),
        JSON.stringify(second.counts),
        "the runs booked the same refusals, applies and drops",
      );
      for (let index = 0; index < second.wrappers.length; index += 1) {
        const left = first.wrappers[index].progress();
        const right = second.wrappers[index].progress();
        assertEqual(
          `${left.committed},${left.applied},${left.revision}`,
          `${right.committed},${right.applied},${right.revision}`,
          `the runs left the same frontier on replica ${Number(first.wrappers[index].own)}`,
        );
      }
    } finally {
      for (const script of [first, second]) {
        for (const wrapper of script.wrappers) {
          wrapper.free();
        }
      }
    }
  });

  test("cluster-network.cut-window-drops-exactly-and-lags-honestly", async () => {
    const bytes = await uvrWasmBytes();
    const script = stackScript(bytes, { seed: 4, runId: "cutwindow", cutPair: [1, 3], healAt: 35 });
    const outcome = await script.run();
    const [leader, peer2, peer3] = script.wrappers;
    try {
      assertEqual(outcome.drained, true, "the queue drains empty inside the nested bounds");
      assertEqual(outcome.capped, false, "the event cap was not reached");
      assertEqual(outcome.stalled, false, "the stall threshold was not reached");
      assertEqual(script.counts.refusals, 0, "no input was refused");
      // Exactly the crossing sends: the window's three sends from the
      // leader to the cut peer, booked once each.
      assertEqual(script.network.dropped, 3, "the window's crossing sends are the whole booked count");
      assertEqual(script.counts.drops, 3, "the handler booked each crossing send once");
      assertEqual(
        script.dropRows.map((row) => row.at).join(","),
        "10,20,30",
        "the sends dropped at emission, in order",
      );
      for (const row of script.dropRows) {
        assert(Object.isFrozen(row), `the stamped row is frozen (${row.from} -> ${row.to})`);
        assertEqual(row.row, "drop", "the row kind is drop");
        assertEqual(row.from?.length, 32, `the row's sender is 32-hex: ${row.from}`);
        assertEqual(row.to?.length, 32, `the row's target is 32-hex: ${row.to}`);
        assert(Number.isFinite(row.at), "the dispatcher stamped the row at append");
      }
      // The heal delivered again: the cut peer received at least one
      // message after the heal's stamp.
      const afterHeal = peer3.log().filter((row) => row.row === "deliver" && row.at > 35);
      assert(afterHeal.length >= 1, "the healed wire delivered to the cut peer");
      // The quorum kept committing through the window.
      assert(leader.progress().committed >= 4n, "the leader committed both proposals through the window");
      assert(peer2.progress().committed >= 4n, "the intact peer committed both proposals through the window");
      // The cut peer's lag is the honest one: in view, at its pre-cut
      // frontier, applied nothing past it.
      assertEqual(peer3.progress().committed, 2n, "the cut peer holds its pre-cut committed frontier");
      assertEqual(peer3.progress().applied, 2n, "the cut peer applied nothing past its pre-cut frontier");
      assertEqual(peer3.isPrimary(), false, "the cut peer is not the primary");
      // Agreement survived the partition: the same view word everywhere.
      const words = script.wrappers.map((wrapper) => wrapper.ballot());
      assertEqual(
        words.map((word) => word.toString()).join(","),
        Array(script.wrappers.length).fill(words[0].toString()).join(","),
        "all wrappers stayed in the one view across the partition",
      );
      for (const wrapper of script.wrappers) {
        assertEqual(script.store.get(wrapper.journalKey()), toHex(wrapper.journal()), `the end journal is written through (${wrapper.journalKey()})`);
      }
    } finally {
      for (const wrapper of script.wrappers) {
        wrapper.free();
      }
    }
  });
}
