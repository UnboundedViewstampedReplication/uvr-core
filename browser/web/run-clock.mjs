/**
 * The demo's clock chains (`browser/README.md`, The pages): every dispatched
 * tick arms its replica's next tick at one drawn delay, every dispatched
 * client arms the next spontaneous message at the gentle rate, and a paused
 * run holds sim time and checkpoints its journals — the state-sync
 * accounting a paused run reports. The chains only ever schedule records on
 * the one global queue (the core never arms timers), and they hold their sim
 * time while paused because no record dispatches then. A fault from the
 * barrier is named through `onFault` instead of killing the loop, and every
 * dispatch asks the view for a render through `onChange`.
 *
 * Three consumption modes of that same queue (decision-log entry 7's
 * revision) — all pacing lives here, in the view's consumption, never in
 * the protocol's timings:
 *
 * - **launch** (`start`): the chains prime and the scheduler dispatches at
 *   each record's logical time times the chosen speed;
 * - **hold** (`pause`): sim time stops at the hold and the journals
 *   checkpoint;
 * - **step** (`step`): ONE activation dispatches exactly the queue's
 *   `(due, seq)` head — whatever the chains re-arm behind it — and the held
 *   clock re-anchors at that record's own logical time, by warping the
 *   injected clock to the popped `due` and pausing to sample it. That
 *   re-anchor is what makes stepping and launching composable: a later
 *   `start` resumes from the stepped record, never stalling back to where
 *   the clock was first held.
 *
 * The clock is constructed held: sim time sits at zero while the page is
 * quiet, nothing is armed, and only an operator's launch, step or slow
 * drive moves it.
 *
 * The injected `rng` draws every chain re-arm (closing the ambient draw —
 * decision-log 25; it defaults to the default seed's stream), and the
 * injected `onEvent` sink takes the `tick` fact with its `next_due`
 * immediately after that draw (decision-log 21); no sink, no change.
 */
import { journalB64 } from "./bytes.mjs";
import { nextTickDelay } from "./middle.mjs";
import { createScheduler } from "./scheduler.mjs";
import { createStream } from "./tape/rng.mjs";

/** The gentle client rate: one spontaneous message every this many sim ms — it scales with the pace, because the pace is sim ms per real ms. */
const CLIENT_INTERVAL_MS = 500;

/**
 * The run's clock chains, as the view and the controller read them.
 *
 * @typedef {object} RunClock
 * @property {() => void} start begin the run (or resume from a pause)
 * @property {() => void} pause hold sim time and checkpoint the journals
 * @property {() => void} step dispatch exactly one queued record and hold
 * @property {(speed: number) => void} setSpeed rebase the run's speed
 * @property {() => number} simNow the run's sim time, in logical ms
 * @property {() => number} speed the current speed, sim ms per real ms
 * @property {() => "assembled" | "paused" | "running"} phase the run's phase word
 * @property {() => void} stop halt the loop without checkpointing
 */

/**
 * Starts the chains over the assembled cluster: the scheduler dispatches
 * each record through `assembly.handle` and re-arms the record's own chain,
 * against the injected wallclock (`setTimeout` wrappers in the page, a fake
 * under test). The clock carries one affordance beyond the scheduler's —
 * `warp(delta)`, a signed offset on `now()` — used only by `step` to
 * re-anchor the held clock; dispatches always carry the record's own `due`,
 * so protocol times never depend on it.
 *
 * @param {object} spec
 * @param {import("./main.mjs").Assembly} spec.assembly the assembled cluster the chains drive
 * @param {{ now: () => number, sleep: (ms: number, fn: () => void) => unknown, cancel: (id: unknown) => void, warp: (delta: number) => void }} spec.clock the wallclock the scheduler paces against, with the warp affordance
 * @param {(fault: unknown) => void} spec.onFault name a fault; the loop survives it
 * @param {() => void} spec.onChange ask the view for a render
 * @param {number} [spec.speed] the initial speed, sim ms per real ms
 * @param {() => number} [spec.rng] the re-arm draw, `Math.random` shaped; defaults to the default seed's stream
 * @param {(event: import("./middle.mjs").TapeFact) => void} [spec.onEvent] the tape sink: the `tick` fact with its `next_due`; no sink, no change
 * @param {ReturnType<typeof import("./timeouts.mjs").createTimeoutHost>} [spec.timeouts] the Raft-timed alarm and Commit-heartbeat host
 * @returns {RunClock}
 */
export function createRunClock({ assembly, clock, onFault, onChange, speed: initialSpeed = 1, rng = createStream().draw, onEvent, timeouts }) {
  let started = false;
  let paused = true;
  let speed = initialSpeed;
  let checkpointSeq = 0;

  /**
   * One dispatch — the scheduler's handler and the step's, one code path:
   * the record steps through `assembly.handle`, the chains re-arm behind
   * it (while paused, no record dispatches, so both chains hold their sim
   * time), and the view is asked for a render.
   *
   * @param {import("./main.mjs").PageEvent} event
   * @param {number} at the record's own logical time
   * @returns {void}
   */
  const dispatch = (event, at) => {
    try {
      if (timeouts !== undefined) {
        timeouts.dispatch(/** @type {any} */ (event), at);
      } else {
        assembly.handle(event, at);
      }
    } catch (fault) {
      onFault(fault);
    } finally {
      // The chains: every dispatched tick arms its replica's next tick
      // at one drawn delay; every dispatched client arms the next
      // spontaneous message at the gentle rate. The tick draw comes from
      // the injected stream, and the fact is emitted immediately after
      // its own draw — one stream, one documented order.
      if (timeouts === undefined && event.kind === "tick") {
        const due = at + nextTickDelay(rng);
        onEvent?.({ _type: "tick", at, host: event.wrapper.host, next_due: due });
        assembly.queue.schedule({ kind: "tick", at: due, wrapper: event.wrapper }, due);
      } else if (event.kind === "client") {
        const due = at + CLIENT_INTERVAL_MS;
        assembly.queue.schedule({ kind: "client", at: due, verb: "write" }, due);
      }
      onChange();
    }
  };

  const scheduler = createScheduler({
    queue: assembly.queue,
    clock,
    speed,
    handler: dispatch,
  });
  // The clock is constructed held: sim time sits at zero while the page
  // is quiet, and a prime can never dispatch before the operator asks.
  scheduler.pause();

  /**
   * The first start's scheduling: each replica's first tick (the genesis
   * primary's first, so its promotion leads) and the first client message.
   *
   * @returns {void}
   */
  const prime = () => {
    const base = scheduler.simNow();
    if (timeouts !== undefined) {
      timeouts.prime(base);
      const firstClient = base + CLIENT_INTERVAL_MS;
      assembly.queue.schedule({ kind: "client", at: firstClient, verb: "write" }, firstClient);
      return;
    }
    for (const wrapper of assembly.wrappers) {
      const due = base + 1;
      assembly.queue.schedule({ kind: "tick", at: due, wrapper }, due);
    }
    const firstClient = base + CLIENT_INTERVAL_MS;
    assembly.queue.schedule({ kind: "client", at: firstClient, verb: "write" }, firstClient);
  };

  /**
   * The pause body: hold sim time (speed zero is not a speed) and
   * checkpoint each journal — a paused run's state-sync accounting.
   *
   * @returns {void}
   */
  const holdWithCheckpoint = () => {
    scheduler.pause();
    paused = true;
    checkpointSeq += 1;
    const savedAt = Math.round(scheduler.simNow());
    for (const wrapper of assembly.wrappers) {
      try {
        assembly.journal.append(wrapper.host, {
          host: wrapper.host,
          seq: checkpointSeq,
          applied_slot: Number(wrapper.progress().applied),
          saved_at: savedAt,
          journal_b64: journalB64(wrapper.journal()),
        });
      } catch (fault) {
        onFault(fault);
      }
    }
  };

  return {
    /**
     * The first start primes the chains and lets the scheduler run; a
     * later start resumes a paused or stepped run from where its held
     * clock sits.
     *
     * @returns {void}
     */
    start: () => {
      if (started) {
        scheduler.resume();
        paused = false;
        return;
      }
      started = true;
      paused = false;
      prime();
      // The clock is constructed held; releasing it arms the head. (A
      // scheduler already running resumes as a no-op.)
      scheduler.resume();
    },

    pause: () => {
      if (!started || paused) {
        return;
      }
      holdWithCheckpoint();
    },

    /**
     * One activation, one dispatch: pop the queue's `(due, seq)` head —
     * priming the chains first when the run has never started — re-anchor
     * the held clock at that record's own logical time (warp, then pause
     * to sample), and dispatch it through the same handler the scheduler
     * uses. A running loop is held first, with its checkpoint. Whole
     * sequence synchronous: no armed timer survives it, so exactly one
     * record lands per activation.
     *
     * @returns {void}
     */
    step: () => {
      if (started && !paused) {
        holdWithCheckpoint();
      }
      if (!started) {
        started = true;
        prime();
      }
      const head = assembly.queue.popNext();
      if (head === null) {
        if (!paused) {
          scheduler.pause();
          paused = true;
        }
        onChange();
        return;
      }
      const delta = (head.due - scheduler.simNow()) / speed;
      if (paused) {
        // Open the sample window: `pause` only samples while unpaused.
        // Its re-armed timer is cancelled below, in this same turn.
        scheduler.resume();
      }
      clock.warp(delta);
      scheduler.pause();
      paused = true;
      dispatch(head.event, head.due);
    },

    setSpeed: (next) => {
      speed = next;
      scheduler.setSpeed(next);
    },
    simNow: () => scheduler.simNow(),
    speed: () => speed,
    phase: () => {
      if (!started) {
        return "assembled";
      }
      return paused ? "paused" : "running";
    },
    stop: () => {
      scheduler.pause();
    },
  };
}
