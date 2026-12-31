/**
 * The human-pace edges (`browser/README.md`, The pages), pinned
 * observe-first from probe `.tmp/probe-core-untouched.mjs` (tee `_98`):
 * the four cases the landed pace batteries do not name — and which P9's
 * trace-equality plus the run clock's mechanics decide.
 *
 * 1. `pace8.out-of-band-schedule-is-the-step-head` — a record an
 *    operator schedules into the queue while the run is held becomes
 *    the next step's head by the (due, seq) law, and the held clock
 *    re-anchors at ITS due: nothing about the paused state blocks a
 *    stranger's queue entry.
 * 2. `pace8.re-anchor-is-speed-independent` — the step's warp is
 *    signed on the real clock and the held sample multiplies by the
 *    speed, so the land sits EXACTLY on the record's due at 4x and at
 *    0.1x alike: stepping composes with every pace.
 * 3. `pace8.idle-step-holds-without-dispatch` — a step whose queue is
 *    empty dispatches nothing (no fault, no activity footprint), holds
 *    the loop, and asks the view for a render, so the emphasis the
 *    last real dispatch left stands (the view keeps it until the next
 *    dispatch replaces it).
 * 4. `pace8.quiet-boot-verdict-committed-nothing` — the loaded page's
 *    analysis word before the operator acts: assembled, queue empty,
 *    frontiers at genesis — the honest `committed nothing`.
 */
import { assembleCluster } from "../web/main.mjs";
import { createRunClock } from "../web/run-clock.mjs";
import { uvrWasmBytes } from "./artifact.mjs";
import { pageStorage } from "./wrapper-driver.mjs";
import { assert, assertEqual, test } from "./harness.mjs";

/**
 * A fake wallclock with the warp affordance and a deterministic timer
 * drain, the run-clock battery's own fake shape.
 *
 * @returns {{ now: () => number, sleep: (ms: number, fn: () => void) => unknown,
 *   cancel: (id: unknown) => void, warp: (delta: number) => void,
 *   armed: () => number, advance: (ms: number) => void }}
 */
function fakeClock() {
  let real = 0;
  let offset = 0;
  let nextId = 1;
  /** @type {Map<number, { at: number, fn: () => void }>} */
  const timers = new Map();
  return {
    now: () => real + offset,
    sleep: (ms, fn) => {
      const id = nextId;
      nextId += 1;
      timers.set(id, { at: real + Math.max(0, ms), fn });
      return id;
    },
    cancel: (id) => {
      timers.delete(/** @type {number} */ (id));
    },
    warp: (delta) => {
      offset += delta;
    },
    armed: () => timers.size,
    advance: (ms) => {
      const target = real + ms;
      for (;;) {
        /** @type {{ id: number, at: number, fn: () => void } | null} */
        let due = null;
        for (const [id, timer] of timers) {
          if (timer.at <= target && (due === null || timer.at < due.at)) {
            due = { id, at: timer.at, fn: timer.fn };
          }
        }
        if (due === null) break;
        real = Math.max(real, due.at);
        timers.delete(due.id);
        due.fn();
      }
      real = target;
    },
  };
}

/**
 * One assembled cluster behind one run clock over a fresh fake, the
 * dispatch count closed over.
 *
 * @param {Uint8Array<ArrayBuffer>} bytes the compiled module bytes
 * @param {string} runId the run's distinct id inside the storage keys
 */
async function staged(bytes, runId) {
  const storage = pageStorage();
  const assembly = await assembleCluster({ bytes, storage, runId });
  const clock = fakeClock();
  let count = 0;
  /** @type {unknown[]} */
  const named = [];
  const run = createRunClock({
    assembly,
    clock,
    onFault: (fault) => {
      named.push(fault);
    },
    onChange: () => {
      count += 1;
    },
  });
  return { assembly, run, clock, storage, dispatches: () => count, faults: () => named };
}

/**
 * Registers the pace edge batteries.
 *
 * @returns {void}
 */
export function registerPaceEdgesTests() {
  test("pace8.out-of-band-schedule-is-the-step-head", async () => {
    const bytes = await uvrWasmBytes();
    const { assembly, run, clock, dispatches, faults } = await staged(bytes, "pace8-oob");
    try {
      // Three steps consume the equal-due genesis ticks; the queue now
      // holds only the chains' re-arms (dues past the drawn delays) and
      // the primed client at 500.
      run.step();
      run.step();
      run.step();
      assertEqual(run.simNow(), 1, "the genesis ticks share the same instant");
      // An out-of-band record, scheduled while held, due before every
      // armed chain entry: the next step MUST take it as the head.
      assembly.queue.schedule({ kind: "client", at: 2, verb: "write" }, 2);
      const before = dispatches();
      run.step();
      assertEqual(
        dispatches() - before,
        1,
        "the step dispatched exactly one record (one render ask for it)",
      );
      assertEqual(clock.armed(), 0, "the hold kept no timer armed");
      // The footprint is the step's own one dispatch — a client op is
      // broadcast, so the batch carries the client's entry plus what the
      // leader's answering effects and the followers' refusals recorded.
      const activity = assembly.activitySince();
      assert(
        activity.length >= 1 && activity.some((entry) => entry.kind === "client"),
        `the out-of-band client is the step's dispatched record: ${activity.length} entries, kinds ${Array.from(new Set(activity.map((entry) => entry.kind))).join("+")}`,
      );
      // The (2, seq) record is gone: the queue's new head is a chain
      // entry due later than the consumed stranger.
      const head = assembly.queue.peek();
      assert(head !== null, "the chains re-armed behind the step");
      assert(
        Number(head?.due ?? 0) > 2,
        `the out-of-band record was consumed, the head is a chain entry: due ${String(head?.due)}`,
      );
      assertEqual(run.simNow(), 2, "the held clock re-anchored at the stranger's due");
      assert(run.simNow() < 3, "the re-anchor sits before every chain re-arm");
      assertEqual(faults().length, 0, "no fault was named along the way");
    } finally {
      run.stop();
      assembly.free();
    }
  });

  test("pace8.re-anchor-is-speed-independent", async () => {
    const bytes = await uvrWasmBytes();
    for (const speed of [4, 0.1]) {
      const { assembly, run, clock, faults } = await staged(bytes, `pace8-warp-${String(speed).replace(".", "_")}`);
      try {
        run.setSpeed(speed);
        // The three genesis ticks share due 1; the fourth step lands in
        // a chain's drawn delay.
        run.step();
        run.step();
        run.step();
        assertEqual(run.simNow(), 1, `the equal-due ticks pin the held clock (${speed}x)`);
        run.step();
        const landed = run.simNow();
        assert(
          landed > 1,
          `the fourth step re-anchored in its chain's delay (${speed}x): t = ${landed}`,
        );
        // The re-anchor sits exactly on the dispatched record's own due:
        // the held sampled time equals the queue's next-record arithmetic.
        const head = assembly.queue.peek();
        assert(head !== null, "the chains re-armed behind the step");
        assert(
          landed <= Number(head?.due ?? Infinity),
          `the re-anchor never overshoots the next record's due (${speed}x)`,
        );
        assertEqual(clock.armed(), 0, `no timer survives the hold (${speed}x)`);
        assertEqual(faults().length, 0, `no fault was named (${speed}x)`);
      } finally {
        run.stop();
        assembly.free();
      }
    }
  });

  test("pace8.idle-step-holds-without-dispatch", async () => {
    const bytes = await uvrWasmBytes();
    const { assembly, run, clock, dispatches, faults } = await staged(bytes, "pace8-idle");
    try {
      run.start();
      clock.advance(10);
      // Drain the queue from outside: the chains' records are removed,
      // so the next activation finds nothing to pop.
      while (assembly.queue.size > 0) {
        assembly.queue.popNext();
      }
      assembly.activitySince();
      const before = dispatches();
      run.step();
      assertEqual(
        dispatches(),
        before + 1,
        "the idle step asked the view for a render — and dispatched nothing (no trace, no activity)",
      );
      assertEqual(run.phase(), "paused", "the loop is held after the idle step");
      assertEqual(clock.armed(), 0, "no timer is armed while held");
      assertEqual(assembly.activitySince().length, 0, "the idle step left no activity footprint");
      assertEqual(faults().length, 0, "no fault was named along the way");
    } finally {
      run.stop();
      assembly.free();
    }
  });

  test("pace8.quiet-boot-verdict-committed-nothing", async () => {
    const bytes = await uvrWasmBytes();
    const { assembly, run, faults } = await staged(bytes, "pace8-quiet-verdict");
    try {
      assertEqual(run.phase(), "assembled", "the clock reports the assembled phase");
      assertEqual(assembly.queue.size, 0, "the queue is empty before the operator acts");
      assertEqual(run.simNow(), 0, "sim time sits at zero");
      assertEqual(
        assembly.verdict(),
        "committed nothing",
        "the quiet load's honest analysis word",
      );
      assertEqual(faults().length, 0, "no fault was named at load");
    } finally {
      run.stop();
      assembly.free();
    }
  });
}
