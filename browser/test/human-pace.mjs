/**
 * The human-pace laws (ticket 1626; `docs/decision-log.md` entry 7's
 * revision): the run clock drives the SAME queue in three consumption
 * modes — a launch, a hold, and event-by-event stepping — and all the
 * pacing lives here, in the view's consumption of the queue, never in
 * the protocol's timings. What this battery pins:
 *
 * 1. `pace.boot-is-quiet-and-assembled` — construction dispatches
 *    nothing and arms no timer: the page loads quiet, provisioned, the
 *    run button awaiting the operator.
 * 2. `pace.step-dispatches-exactly-one-head-per-activation` — one step
 *    activation dispatches exactly the queue's `(due, seq)` head (one
 *    `onChange`, whatever the chains re-arm behind it), holds the loop
 *    with no timer armed, reports `paused`, sits the held clock at that
 *    record's own logical time, and leaves exactly one activity
 *    footprint — the node it touched, what happened — for the views to
 *    emphasise.
 * 3. `pace.step-from-a-running-loop-holds-with-its-checkpoint` —
 *    stepping a running loop first takes the pause's journal checkpoint
 *    (the paused-run accounting), then steps exactly once.
 * 4. `pace.start-after-steps-resumes-from-the-stepped-time` — resuming
 *    continues from the last stepped record's logical time: no stall
 *    back to where the clock was held before the steps (the re-anchor
 *    law that keeps stepping and launching composable).
 *
 * The fake wallclock carries a `warp` — a signed offset on `now()`, the
 * injected clock's own affordance. The run clock re-anchors a held
 * scheduler by warping the clock to the popped record's `due` and pausing
 * to sample it; protocol times are untouched, because every dispatch
 * still carries the record's own `due`.
 *
 * Plain assertions: the same module runs under bun and in the browser.
 */
import { assembleCluster } from "../web/main.mjs";
import { createRunClock } from "../web/run-clock.mjs";
import { uvrWasmBytes } from "./artifact.mjs";
import { pageStorage } from "./wrapper-driver.mjs";
import { assert, assertEqual, test } from "./harness.mjs";

/**
 * A fake wallclock with the warp affordance and a deterministic timer
 * drain: `advance` fires every armed timer whose moment has come, in
 * moment order, including timers the wake arms as it goes.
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
        if (due === null) {
          break;
        }
        real = Math.max(real, due.at);
        timers.delete(due.id);
        due.fn();
      }
      real = target;
    },
  };
}

/**
 * One assembled cluster behind one run clock over a fresh fake: the
 * dispatch and fault spies closed over.
 *
 * @param {Uint8Array<ArrayBuffer>} bytes the compiled module bytes
 * @param {string} runId the run's distinct id inside the storage keys
 * @returns {Promise<{ assembly: import("../web/main.mjs").Assembly,
 *   run: import("../web/run-clock.mjs").RunClock,
 *   clock: ReturnType<typeof fakeClock>,
 *   dispatches: () => number, faults: () => unknown[] }>}
 */
async function staged(bytes, runId) {
  const assembly = await assembleCluster({ bytes, storage: pageStorage(), runId });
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
  return { assembly, run, clock, dispatches: () => count, faults: () => named };
}

/**
 * Registers the human-pace batteries.
 *
 * @returns {void}
 */
export function registerHumanPaceTests() {
  test("pace.boot-is-quiet-and-assembled", async () => {
    const bytes = await uvrWasmBytes();
    const { assembly, run, clock, dispatches } = await staged(bytes, "pace-quiet");
    try {
      assertEqual(run.phase(), "assembled", "the clock reports the assembled phase");
      assertEqual(assembly.queue.size, 0, "nothing is scheduled: the page loads quiet");
      assertEqual(clock.armed(), 0, "construction arms no timer: nothing can dispatch");
      assertEqual(run.simNow(), 0, "sim time starts at zero");
      assertEqual(dispatches(), 0, "no dispatch happened without the operator");
    } finally {
      run.stop();
      assembly.free();
    }
  });

  test("pace.step-dispatches-exactly-one-head-per-activation", async () => {
    const bytes = await uvrWasmBytes();
    const { assembly, run, clock, dispatches, faults } = await staged(bytes, "pace-step");
    try {
      // The first step primes the chains (three ticks at base + 1 and
      // the first client message) and dispatches exactly their head.
      // The queue afterwards: the prime's four, minus the popped head,
      // plus the chain re-arm, plus whatever the step released (the
      // genesis primary's promotion rides its sends back onto the queue).
      run.step();
      assertEqual(dispatches(), 1, "one activation dispatched exactly one record");
      assert(
        assembly.queue.size >= 4,
        `the chains primed and the step's release rides the queue: ${assembly.queue.size} >= 4`,
      );
      assertEqual(run.phase(), "paused", "a stepped run is held");
      assertEqual(clock.armed(), 0, "no timer is armed while held: only the operator drives");
      assertEqual(run.simNow(), 1, "the held clock sits at the dispatched record's own time");
      const first = assembly.activitySince();
      assertEqual(first.length, 1, "the step left exactly one activity footprint");
      assertEqual(first[0]?.kind, "tick", "the footprint says what happened");
      assertEqual(
        first[0]?.host,
        assembly.wrappers[0].host,
        "the footprint names the node it touched — the genesis primary leads",
      );

      // The second activation dispatches the second head and nothing else.
      run.step();
      assertEqual(dispatches(), 2, "the second activation dispatched exactly one more");
      assertEqual(run.simNow(), 1, "the second head is the record queued at the same time");
      const second = assembly.activitySince();
      assertEqual(second.length, 1, "each step leaves its own footprint for the views to emphasise");
      assertEqual(
        second[0]?.host,
        assembly.wrappers[1].host,
        "the second tick touched the second node",
      );

      run.step();
      assertEqual(dispatches(), 3, "the third activation dispatched exactly one more again");
      assertEqual(faults().length, 0, "no fault was named along the way");
    } finally {
      run.stop();
      assembly.free();
    }
  });

  test("pace.step-from-a-running-loop-holds-with-its-checkpoint", async () => {
    const bytes = await uvrWasmBytes();
    const { assembly, run, clock, dispatches, faults } = await staged(bytes, "pace-runstep");
    try {
      run.start();
      assertEqual(run.phase(), "running", "the launch is running");
      assert(assembly.queue.size > 0, "the launch primed the chains");
      assertEqual(dispatches(), 0, "the launch itself dispatches nothing before its timer fires");
      run.step();
      assertEqual(run.phase(), "paused", "stepping a running loop holds it");
      assertEqual(dispatches(), 1, "the step dispatched exactly one record on top of the launch");
      assertEqual(run.simNow(), 1, "the hold sits at the dispatched record's own time");
      assertEqual(clock.armed(), 0, "the hold cancelled every timer");
      const checkpoints = assembly.journal.readAll(assembly.wrappers[0].host);
      assertEqual(
        checkpoints.length,
        1,
        "the running-to-held transition took its journal checkpoint (the paused-run accounting)",
      );
      assertEqual(faults().length, 0, "no fault was named along the way");
    } finally {
      run.stop();
      assembly.free();
    }
  });

  test("pace.start-after-steps-resumes-from-the-stepped-time", async () => {
    const bytes = await uvrWasmBytes();
    const { assembly, run, clock, faults } = await staged(bytes, "pace-resume");
    try {
      // Three steps land on the same instant (the primed ticks), the
      // fourth steps into its chain's drawn delay — the held clock is
      // now past where it was first held.
      run.step();
      run.step();
      run.step();
      run.step();
      const stepped = run.simNow();
      assert(stepped > 1, `the fourth step reached a chain delay: t = ${stepped}`);
      run.start();
      assertEqual(run.phase(), "running", "the launch resumes the held run");
      clock.advance(100);
      assertEqual(
        run.simNow(),
        stepped + 100,
        "sim time continues from the stepped record: no stall back to the earlier hold",
      );
      assertEqual(faults().length, 0, "no fault was named along the way");
    } finally {
      run.stop();
      assembly.free();
    }
  });
}
