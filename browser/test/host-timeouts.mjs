/**
 * Host-owned election alarms through the public tape boundary, plus the real
 * core effects released by an eligible timeout.
 */
import { assert, assertEqual, test } from "./harness.mjs";
import { uvrWasmBytes } from "./artifact.mjs";
import { pageStorage } from "./wrapper-driver.mjs";
import { createTapeBackend } from "../web/tape/backend.mjs";
import { createStream } from "../web/tape/rng.mjs";
import { assembleCluster } from "../web/main.mjs";
import { createTimeoutHost } from "../web/timeouts.mjs";
import { hex32 } from "../web/bytes.mjs";
import { timeoutArcFraction } from "../web/uvrscope/renderer.mjs";


const topology = {
  members: [1, 2, 3].map((node) => ({ system: hex32(node), node: hex32(node), weight: 1 })),
};

/**
 * @param {string} seed
 * @param {{ cut_at: number, fault_arm_at: number, heal_at: number }} scenario
 * @returns {Promise<any>}
 */
async function open(seed, scenario) {
  const backend = await createTapeBackend({ bytes: await uvrWasmBytes(), storage: pageStorage() });
  try {
    const slab = await backend.handle({ _type: "tape_open", seed, topology, scenario });
    assertEqual(slab._type, "slab", `open returns a slab: ${JSON.stringify(slab).slice(0, 160)}`);
    return slab;
  } finally {
    backend.close();
  }
}

/** @param {any} slab @returns {any[]} */
function ticks(slab) {
  return slab.events.filter((/** @type {any} */ event) => event._type === "tick");
}

export function registerHostTimeoutTests() {
  test("host-timeout.seeded-alarm-is-visible-from-genesis", async () => {
    const slab = await open("alarm-seed", { cut_at: 1_000, fault_arm_at: 1_000, heal_at: 1_000 });
    const initial = ticks(slab).filter((/** @type {any} */ event) => event.at === 0);
    assertEqual(initial.length, 3, "each replica records its genesis alarm");
    for (const alarm of initial) {
      if (alarm.host === hex32(1)) {
        assertEqual(alarm.next_due, 0xffffffff, "the primary records the infinite-alarm display sentinel");
        continue;
      }
      assert(Number(alarm.next_due) >= 100 && Number(alarm.next_due) <= 200,
        `alarm is 100–200 logical ms ahead: ${JSON.stringify(alarm)}`);
    }
  });

  test("host-timeout.current-primary-commit-supersedes-old-timeout", async () => {
    const slab = await open("cancel-seed", { cut_at: 1_000, fault_arm_at: 1_000, heal_at: 1_000 });
    const initial = ticks(slab).filter((/** @type {any} */ event) => event.at === 0);
    assertEqual(initial.length, 3, "genesis alarms exist");
    for (const alarm of initial) {
      if (alarm.host === hex32(1)) continue;
      const superseding = ticks(slab).find((/** @type {any} */ event) => event.host === alarm.host && event.at > 0);
      assert(superseding !== undefined, `a Commit receive records a replacement alarm for ${alarm.host}`);
      assert(Number(superseding.next_due) >= Number(superseding.at) + 100
        && Number(superseding.next_due) <= Number(superseding.at) + 200,
      "the replacement is a fresh 100–200 ms alarm at the Commit receive");
      const staleAt = Number(alarm.next_due);
      assertEqual(slab.events.some((/** @type {any} */ event) => event.at === staleAt && event._type === "frontier"
        && event.host === alarm.host && Number(event.view) > 0), false,
      `the stale timeout at ${staleAt} causes no view change for ${alarm.host}`);
      assertEqual(slab.events.some((/** @type {any} */ event) => event.at === staleAt && event._type === "msg_send"
        && event.from === alarm.host && event.bytes === 21), false,
      `the stale timeout at ${staleAt} releases no StartViewChange for ${alarm.host}`);
    }
  });

  test("host-timeout.eligible-timeout-drives-real-core-view-change", async () => {
    const slab = await open("timeout-seed", { cut_at: 20, fault_arm_at: 1_000, heal_at: 1_000 });
    const alarms = ticks(slab).filter((/** @type {any} */ event) => event.host === hex32(2) && Number(event.at) <= 20);
    const timeoutHost = alarms.at(-1);
    assert(timeoutHost !== undefined, "the cut replica has a live alarm");
    const due = Number(timeoutHost.next_due);
    const transition = slab.events.find((/** @type {any} */ event) => event._type === "frontier"
      && event.host === timeoutHost.host && Number(event.view) > 0);
    assert(transition !== undefined && Number(transition.at) >= due && Number(transition.at) < 300,
      `the real core advances the cut replica at its alarm: ${JSON.stringify(transition)}`);
    assert(slab.events.some((/** @type {any} */ event) => event._type === "msg_send" && event.from === timeoutHost.host
      && Number(event.at) >= due && event.bytes === 21),
    "the core releases a real empty-body StartViewChange datagram");
  });

  test("host-timeout.eligible-timeout-releases-an-actual-startviewchange-effect", async () => {
    /** @type {Array<{ at: number, from: string, tag: number }>} */
    const sends = [];
    const rng = createStream("effect-seed").draw;
    const assembly = await assembleCluster({
      bytes: await uvrWasmBytes(), storage: pageStorage(), rng,
      onSend: (wrapper, effect, at) => {
        if (effect.kind === 0 && effect.message.length >= 4) {
          sends.push({ at, from: wrapper.host, tag: new DataView(effect.message.buffer).getUint32(0, false) });
        }
      },
    });
    try {
      assembly.network.cut(1, 2);
      assembly.network.cut(1, 3);
      const host = createTimeoutHost({ assembly, rng, onEvent: () => {} });
      host.prime(0);
      while (assembly.queue.size > 0) {
        const head = assembly.queue.popNext();
        if (head === null || head.due >= 300) break;
        host.dispatch(head.event, head.due);
      }
      assert(sends.some((send) => send.from === hex32(2) && send.tag === 5),
        "the real core releases the StartViewChange wire tag 5");
      assert(assembly.wrappers[1]?.progress().view > 0, "the same core replica's frontier advanced");
    } finally {
      assembly.free();
    }
  });

  test("host-timeout.heartbeat-is-one-way-commit-every-fifty-logical-ms", async () => {
    const slab = await open("heartbeat-seed", { cut_at: 1_000, fault_arm_at: 1_000, heal_at: 1_000 });
    const sends = slab.events.filter((/** @type {any} */ event) => event._type === "msg_send" && event.from === hex32(1) && event.bytes === 29);
    assert(sends.some((/** @type {any} */ event) => event.sent === 1), "the core's initial Commit is sent");
    assert(sends.some((/** @type {any} */ event) => event.sent === 51), "the exact core Commit bytes are replayed at logical 51 ms");
    assertEqual(sends.filter((/** @type {any} */ event) => event.sent === 51).length, 2, "both replicas receive the one-way heartbeat");
  });

  test("host-timeout.event-order-is-deterministic", async () => {
    const scenario = { cut_at: 20, fault_arm_at: 1_000, heal_at: 1_000 };
    const first = await open("ordered-seed", scenario);
    const second = await open("ordered-seed", scenario);
    assertEqual(JSON.stringify(first), JSON.stringify(second), "the global (due, seq) order is byte-deterministic");
  });

  test("host-timeout.primary-full-and-stopped-empty-arcs", () => {
    assertEqual(timeoutArcFraction(Number.POSITIVE_INFINITY, 100, true, false, 200), 1, "the primary arc is full");
    assertEqual(timeoutArcFraction(0, 100, false, true, 200), 0, "the stopped arc is empty");
    assertEqual(timeoutArcFraction(150, 100, false, false, 200), 0.25, "the configured window is the denominator");
  });
}
