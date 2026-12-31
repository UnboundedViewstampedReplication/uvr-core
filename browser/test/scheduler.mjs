/**
 * The scheduler batteries, over a clock the test drives: the sleep duration
 * is `(due - simNow) / speed` exactly; a speed change rebases the epochs
 * without losing sim time (and recomputes the pending sleep); pause holds
 * sim time and resume re-arms; an event the handler schedules during a
 * drain lands in the same pass if and only if it is due. One case covers
 * the frozen `SIM_CONFIG` — a frozen constant cannot go red before it
 * exists, so it is asserted once, after creation.
 * Plain assertions, so the same module runs under bun and in the browser.
 */
import { assert, assertEqual, assertThrows, test } from "./harness.mjs";
import { SIM_CONFIG } from "../web/config.mjs";
import { createEventQueue, createScheduler } from "../web/scheduler.mjs";

/**
 * A clock the test drives: time moves only when the test moves it, sleeps
 * record their requested delay, and `advance` fires every timer due within
 * the step, in time order, re-scanning after each firing so a re-armed
 * timer inside a callback is seen.
 *
 * @returns {import("../web/scheduler.mjs").SimClock & {
 *   advance: (ms: number) => void,
 *   pendingDelays: () => number[],
 * }}
 */
function fakeClock() {
  let time = 0;
  let nextId = 1;
  const timers = new Map();
  return {
    now: () => time,
    sleep: (ms, fn) => {
      const id = nextId;
      nextId += 1;
      timers.set(id, { at: time + ms, fn });
      return id;
    },
    cancel: (id) => {
      timers.delete(id);
    },
    advance(ms) {
      const target = time + ms;
      for (;;) {
        const due = [...timers.entries()]
          .filter(([, timer]) => timer.at <= target)
          .sort((left, right) => left[1].at - right[1].at);
        if (due.length === 0) {
          break;
        }
        const [id, timer] = due[0];
        timers.delete(id);
        time = timer.at;
        timer.fn();
      }
      time = target;
    },
    pendingDelays() {
      return [...timers.values()].map((timer) => timer.at - time);
    },
  };
}

/**
 * Registers the scheduler batteries, including the frozen-config case.
 *
 * @returns {void}
 */
export function registerSchedulerTests() {
  test("config.sim-config-is-frozen", () => {
    assert(Object.isFrozen(SIM_CONFIG), "the configuration is frozen");
    // The cast is the attack: the runtime freeze, not the type checker, is
    // what must make the write refuse (`refusals.frozen-constants`' shape).
    const mutable = /** @type {{ replicaCount: number }} */ (
      /** @type {unknown} */ (SIM_CONFIG)
    );
    assertThrows(() => {
      mutable.replicaCount = 5;
    }, "an assignment to a frozen constant refuses");
    assertEqual(SIM_CONFIG.replicaCount, 3, "the cluster is three nodes");
    assertEqual(SIM_CONFIG.tickMeanMs, 100, "the tick mean");
    assertEqual(SIM_CONFIG.tickJitterMs, 25, "the tick jitter");
    assertEqual(SIM_CONFIG.primaryTimeoutTicks, 25, "the primary timeout, in ticks");
    assertEqual(SIM_CONFIG.latencyBaseMs, 12, "the base latency");
    assertEqual(SIM_CONFIG.latencyJitterMs, 6, "the latency jitter");
    assertEqual(SIM_CONFIG.runNamespace, "uvr-sim", "the run namespace");
  });

  test("scheduler.sleep-duration-is-due-minus-sim-now-over-speed", () => {
    const one = fakeClock();
    const queueOne = createEventQueue();
    queueOne.schedule({ kind: "test" }, 100);
    createScheduler({ queue: queueOne, clock: one, speed: 1, handler: () => {} });
    assertEqual(one.pendingDelays().length, 1, "one timer is armed");
    assertEqual(one.pendingDelays()[0], 100, "sleep = (100 - 0) / 1");

    const two = fakeClock();
    const queueTwo = createEventQueue();
    queueTwo.schedule({ kind: "test" }, 100);
    createScheduler({ queue: queueTwo, clock: two, speed: 2, handler: () => {} });
    assertEqual(two.pendingDelays()[0], 50, "sleep = (100 - 0) / 2");

    const message = assertThrows(
      () =>
        createScheduler({
          queue: createEventQueue(),
          clock: fakeClock(),
          speed: 0,
          handler: () => {},
        }),
      "a construction at speed 0 is refused",
    );
    assert(message.includes("greater than 0"), `the refusal states the law: ${message}`);
  });

  test("scheduler.sim-now-scales-with-speed", () => {
    const clock = fakeClock();
    const scheduler = createScheduler({
      queue: createEventQueue(),
      clock,
      speed: 4,
      handler: () => {},
    });
    assertEqual(scheduler.simNow(), 0, "sim time starts at 0");
    clock.advance(10);
    assertEqual(scheduler.simNow(), 40, "10 real ms at speed 4 are 40 sim ms");
  });

  test("scheduler.speed-change-rebases-without-time-loss", () => {
    const clock = fakeClock();
    const queue = createEventQueue();
    queue.schedule({ kind: "test" }, 1000);
    const scheduler = createScheduler({ queue, clock, speed: 1, handler: () => {} });
    assertEqual(clock.pendingDelays()[0], 1000, "the initial sleep");
    clock.advance(100);
    assertEqual(scheduler.simNow(), 100, "100 sim ms at speed 1");
    scheduler.setSpeed(2);
    assertEqual(scheduler.simNow(), 100, "the rebase loses no sim time");
    assertEqual(clock.pendingDelays().length, 1, "exactly one timer after the rebase");
    assertEqual(clock.pendingDelays()[0], 450, "900 sim ms remain at speed 2: 450 real");
    clock.advance(50);
    assertEqual(scheduler.simNow(), 200, "50 real ms at speed 2 are 100 sim ms");
    assertThrows(() => scheduler.setSpeed(0), "a speed of zero is refused");
    assertThrows(() => scheduler.setSpeed(-1), "a negative speed is refused");
    assertThrows(() => scheduler.setSpeed(Number.NaN), "a non-finite speed is refused");
  });

  test("scheduler.pause-holds-and-resume-re-arms", () => {
    const clock = fakeClock();
    const queue = createEventQueue();
    queue.schedule({ kind: "test" }, 1000);
    /** @type {string[]} */
    const seen = [];
    const scheduler = createScheduler({
      queue,
      clock,
      speed: 1,
      handler: (event) => {
        seen.push(event.kind);
      },
    });
    clock.advance(200);
    assertEqual(scheduler.simNow(), 200, "200 sim ms before the pause");
    scheduler.pause();
    assertEqual(clock.pendingDelays().length, 0, "pause cancels the timer");
    clock.advance(500);
    assertEqual(scheduler.simNow(), 200, "sim time holds across 500 real ms");
    scheduler.resume();
    assertEqual(scheduler.simNow(), 200, "resume continues from the hold");
    assertEqual(clock.pendingDelays().length, 1, "resume re-arms");
    assertEqual(clock.pendingDelays()[0], 800, "800 sim ms remain");
    clock.advance(800);
    assertEqual(seen.join(","), "test", "the held event fires after the resume");
    assertEqual(clock.pendingDelays().length, 0, "drained, the loop idles");
  });

  test("scheduler.handler-scheduled-events-drain-in-the-same-pass", () => {
    const clock = fakeClock();
    const queue = createEventQueue();
    queue.schedule({ kind: "first" }, 100);
    /** @type {string[]} */
    const seen = [];
    createScheduler({
      queue,
      clock,
      speed: 1,
      handler: (event) => {
        seen.push(event.kind);
        if (event.kind === "first") {
          queue.schedule({ kind: "same-pass" }, clock.now());
          queue.schedule({ kind: "later" }, 1000);
        }
      },
    });
    clock.advance(100);
    assertEqual(
      seen.join(","),
      "first,same-pass",
      "the due schedule drains in the same pass",
    );
    assertEqual(queue.size, 1, "the future event stays queued");
    assertEqual(clock.pendingDelays()[0], 900, "the loop re-arms for it");
    clock.advance(900);
    assertEqual(seen.join(","), "first,same-pass,later", "it fires on its own wake");
    assertEqual(clock.pendingDelays().length, 0, "drained, the loop idles");
  });

  test("scheduler.empty-queue-idles", () => {
    const clock = fakeClock();
    createScheduler({
      queue: createEventQueue(),
      clock,
      speed: 1,
      handler: () => {
        throw new Error("an idle loop handles nothing");
      },
    });
    assertEqual(clock.pendingDelays().length, 0, "an empty queue arms no timer");
  });

  // Reproduction: a decision taken outside the handler pass, due long before
  // the armed head, must dispatch at its own due time — the queue's `(due,
  // seq)` order is the law, not the armed sleep.
  test("scheduler.out-of-band-schedule-dispatches-at-its-own-logical-time", () => {
    const clock = fakeClock();
    const queue = createEventQueue();
    queue.schedule({ kind: "armed-head" }, 1000);
    /** @type {string[]} */
    const seen = [];
    createScheduler({
      queue,
      clock,
      speed: 1,
      handler: (event) => {
        seen.push(`${event.kind}@${clock.now()}`);
      },
    });
    queue.schedule({ kind: "early" }, 10);
    clock.advance(10);
    assertEqual(seen.join(","), "early@10", "the early decision dispatches at its own due time");
    clock.advance(990);
    assertEqual(
      seen.join(","),
      "early@10,armed-head@1000",
      "the armed head still dispatches at its own due time",
    );
  });

  // Reproduction: a decision scheduled into an idle loop must wake it.
  test("scheduler.schedule-into-idle-wakes-the-loop", () => {
    const clock = fakeClock();
    const queue = createEventQueue();
    /** @type {string[]} */
    const seen = [];
    createScheduler({
      queue,
      clock,
      speed: 1,
      handler: (event) => {
        seen.push(event.kind);
      },
    });
    assertEqual(clock.pendingDelays().length, 0, "an empty queue starts idle");
    queue.schedule({ kind: "solo" }, 5);
    clock.advance(5);
    assertEqual(seen.join(","), "solo", "the loop wakes for the decision");
  });

  // Reproduction: a decision taken during a dispatch and due before a queued
  // one dispatches first — the global `(due, seq)` order holds across the
  // whole drain, not within one pop. The multi-event batch is forced by
  // stamping dues inside a drain window wider than one due gap (the shape a
  // late wake or a fast run produces routinely).
  test("scheduler.mid-dispatch-decision-joins-the-global-order", () => {
    const clock = fakeClock();
    const queue = createEventQueue();
    queue.schedule({ kind: "root" }, 250);
    /** @type {string[]} */
    const seen = [];
    createScheduler({
      queue,
      clock,
      speed: 1,
      handler: (event) => {
        seen.push(event.kind);
        if (event.kind === "root") {
          queue.schedule({ kind: "early" }, 100);
          queue.schedule({ kind: "late" }, 200);
        }
        if (event.kind === "early") {
          queue.schedule({ kind: "middle" }, 150);
        }
      },
    });
    clock.advance(250);
    assertEqual(
      seen.join(","),
      "root,early,middle,late",
      "a decision due at 150 dispatches before one due at 200",
    );
  });

  // Contract F4: the handler receives the event's LOGICAL time — its own
  // `due` — so the dispatcher stamps the decision (`TimedInput.at`) with
  // the decision's time, never the wallclock moment of the wake. The late
  // record below dispatches at simNow 250 and must still carry 200.
  test("scheduler.handler-receives-the-logical-time", () => {
    const clock = fakeClock();
    const queue = createEventQueue();
    queue.schedule({ kind: "root" }, 250);
    /** @type {string[]} */
    const seen = [];
    createScheduler({
      queue,
      clock,
      speed: 1,
      handler: (event, at) => {
        seen.push(`${event.kind}@${at}`);
        if (event.kind === "root") {
          queue.schedule({ kind: "late" }, 200);
        }
      },
    });
    clock.advance(250);
    assertEqual(
      seen.join(","),
      "root@250,late@200",
      "the stamp is the decision's own logical time, not the wake's moment",
    );
  });

  // New machinery, red first: popNext removes and returns exactly the head,
  // carrying its due — the pop-one drain law the wake re-peeks between.
  test("scheduler.queue-pop-next-takes-exactly-the-head", () => {
    const queue = createEventQueue();
    assertEqual(queue.popNext(), null, "an empty queue pops nothing");
    queue.schedule({ kind: "a" }, 20);
    queue.schedule({ kind: "b" }, 10);
    const first = queue.popNext();
    assertEqual(first?.event.kind, "b", "the earliest due goes first");
    assertEqual(first?.due, 10, "the popped record carries its due");
    assertEqual(queue.size, 1, "exactly one left");
    const second = queue.popNext();
    assertEqual(second?.event.kind, "a", "then the next");
    assertEqual(queue.popNext(), null, "drained, pops nothing");
  });
}
