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
 */
import { journalB64 } from "./bytes.mjs";
import { nextTickDelay } from "./middle.mjs";
import { createScheduler } from "./scheduler.mjs";

/** The gentle client rate: one spontaneous message every this many sim ms. */
const CLIENT_INTERVAL_MS = 500;

/**
 * The run's clock chains, as the view and the controller read them.
 *
 * @typedef {object} RunClock
 * @property {() => void} start begin the run (or resume from a pause)
 * @property {() => void} pause hold sim time and checkpoint the journals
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
 * under test).
 *
 * @param {object} spec
 * @param {import("./main.mjs").Assembly} spec.assembly the assembled cluster the chains drive
 * @param {{ now: () => number, sleep: (ms: number, fn: () => void) => unknown, cancel: (id: unknown) => void }} spec.clock the wallclock the scheduler paces against
 * @param {(fault: unknown) => void} spec.onFault name a fault; the loop survives it
 * @param {() => void} spec.onChange ask the view for a render
 * @param {number} [spec.speed] the initial speed, sim ms per real ms
 * @returns {RunClock}
 */
export function createRunClock({ assembly, clock, onFault, onChange, speed: initialSpeed = 1 }) {
  let started = false;
  let paused = false;
  let speed = initialSpeed;
  let checkpointSeq = 0;

  const scheduler = createScheduler({
    queue: assembly.queue,
    clock,
    speed,
    handler: (event, at) => {
      try {
        assembly.handle(event, at);
      } catch (fault) {
        onFault(fault);
      } finally {
        // The chains: every dispatched tick arms its replica's next tick
        // at one drawn delay; every dispatched client arms the next
        // spontaneous message at the gentle rate. While paused no record
        // dispatches, so both chains hold their sim time.
        if (event.kind === "tick") {
          const due = at + nextTickDelay();
          assembly.queue.schedule({ kind: "tick", at: due, wrapper: event.wrapper }, due);
        } else if (event.kind === "client") {
          const due = at + CLIENT_INTERVAL_MS;
          assembly.queue.schedule({ kind: "client", at: due, verb: "write" }, due);
        }
        onChange();
      }
    },
  });

  return {
    /**
     * The first start schedules each replica's first tick (the genesis
     * primary's first, so its promotion leads) and the first client
     * message; a later start resumes a paused run.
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
      const base = scheduler.simNow();
      for (const wrapper of assembly.wrappers) {
        const due = base + 1;
        assembly.queue.schedule({ kind: "tick", at: due, wrapper }, due);
      }
      const firstClient = base + CLIENT_INTERVAL_MS;
      assembly.queue.schedule({ kind: "client", at: firstClient, verb: "write" }, firstClient);
    },

    /**
     * Pausing holds sim time (speed zero is not a speed), and each paused
     * run checkpoints its journals (`browser/README.md`, the storage seam).
     *
     * @returns {void}
     */
    pause: () => {
      if (!started || paused) {
        return;
      }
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
