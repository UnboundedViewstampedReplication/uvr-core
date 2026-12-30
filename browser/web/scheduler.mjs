/**
 * The emulation machinery: one event queue ordered by `(due, seq)` and the
 * wallclock-paced loop that drains it through an injected clock
 * (`browser/README.md`, "The emulation"). A timeout is an event, a message
 * is an event: the queue orders them, the handler consumes them. The page
 * passes `setTimeout` wrappers as its clock and the batteries pass a fake,
 * so the same module runs both ways. Pure — no WASM, no DOM.
 */

/**
 * One emulated event. `kind` is what the handler dispatches on; every
 * other field is the kind's own payload, opaque to the queue, which
 * orders by `(due, seq)` alone.
 *
 * @typedef {{ kind: string } & Record<string, unknown>} SimEvent
 */

/**
 * One queued event with its position in the order.
 *
 * @typedef {object} QueuedEvent
 * @property {SimEvent} event the event itself
 * @property {number} due the sim time, in ms, it becomes due
 * @property {number} seq the monotone schedule order: the tie-break at equal dues
 */

/**
 * The event queue: schedule, peek, drain what is due, report the size.
 *
 * @typedef {object} EventQueue
 * @property {(event: SimEvent, due: number) => void} schedule enqueue at `due`, assigning the next `seq`
 * @property {() => QueuedEvent | null} peek the head, or null when empty
 * @property {(now: number) => SimEvent[]} popDue every event with `due <= now`, in `(due, seq)` order
 * @property {number} size the queued count
 */

/**
 * The clock the scheduler is handed: real time and a cancelable sleep. The
 * page passes `setTimeout`/`clearTimeout` wrappers; a test passes a fake.
 * `cancel` is absolute: after it, the armed function never runs.
 *
 * @typedef {object} SimClock
 * @property {() => number} now real time, in ms
 * @property {(ms: number, fn: () => void) => unknown} sleep arm a timer for `ms`; returns its id
 * @property {(id: unknown) => void} cancel drop the timer by its id
 */

/**
 * The running loop, in the page's hands.
 *
 * @typedef {object} Scheduler
 * @property {() => number} simNow current sim time: `epochSim + (now - epochReal) * speed`
 * @property {(next: number) => void} setSpeed rebase the epochs without losing sim time; refuses a speed below or at zero
 * @property {() => void} pause cancel the timer and hold sim time
 * @property {() => void} resume rebase at the hold and re-arm
 */

/**
 * The queue: one list kept ordered by `(due, seq)`. `seq` is assigned
 * here, monotone per queue, so equal dues drain in insertion order and a
 * re-scheduled event can never overtake one already queued at the same
 * due time.
 *
 * @returns {EventQueue}
 */
export function createEventQueue() {
  /** @type {QueuedEvent[]} */
  const entries = [];
  let nextSeq = 0;
  return {
    schedule(event, due) {
      /** @type {QueuedEvent} */
      const entry = { event, due, seq: nextSeq };
      nextSeq += 1;
      let index = entries.length;
      while (index > 0 && entries[index - 1].due > due) {
        index -= 1;
      }
      entries.splice(index, 0, entry);
    },
    peek() {
      return entries.length > 0 ? entries[0] : null;
    },
    popDue(now) {
      /** @type {SimEvent[]} */
      const out = [];
      while (entries.length > 0 && entries[0].due <= now) {
        out.push(entries[0].event);
        entries.shift();
      }
      return out;
    },
    get size() {
      return entries.length;
    },
  };
}

/**
 * The speed law: a finite number greater than zero, so the sleep division
 * is total and `pause` is the only hold.
 *
 * @param {number} value
 * @returns {void}
 */
function requireSpeed(value) {
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`speed must be a finite number greater than 0, got ${String(value)}`);
  }
}

/**
 * The wallclock-paced loop. Construction arms it: peek the head, sleep
 * `max(0, (due - simNow) / speed)` real ms, and on wake drain every due
 * event through the handler in `(due, seq)` order — including anything
 * the handler schedules that is already due, which joins the same pass —
 * then re-arm. An empty queue idles with no timer.
 *
 * Sim time runs from two epochs: `simNow() = epochSim + (now() -
 * epochReal) * speed`. `setSpeed` moves both epochs together so sim time
 * is continuous across the change; `pause` holds sim time at the pause and
 * cancels the timer; `resume` rebases at the hold and re-arms.
 *
 * Everything outside the handler pass schedules into an armed loop, so the
 * boot's first events belong in the queue before construction; later
 * events arrive through the handler, whose drain re-arms.
 *
 * @param {object} spec
 * @param {EventQueue} spec.queue the queue to drain
 * @param {SimClock} spec.clock real time and a cancelable sleep
 * @param {number} spec.speed sim ms per real ms; greater than 0
 * @param {(event: SimEvent) => void} spec.handler consumes each drained event
 * @returns {Scheduler}
 */
export function createScheduler({ queue, clock, speed: initialSpeed, handler }) {
  requireSpeed(initialSpeed);
  let speed = initialSpeed;
  let epochReal = clock.now();
  let epochSim = 0;
  let paused = false;
  let pausedAt = 0;
  /** @type {unknown} */
  let timerId = undefined;

  function simNow() {
    if (paused) {
      return pausedAt;
    }
    return epochSim + (clock.now() - epochReal) * speed;
  }

  function arm() {
    const head = queue.peek();
    if (head === null) {
      timerId = undefined;
      return;
    }
    const delay = Math.max(0, (head.due - simNow()) / speed);
    timerId = clock.sleep(delay, wake);
  }

  function wake() {
    timerId = undefined;
    for (;;) {
      const batch = queue.popDue(simNow());
      if (batch.length === 0) {
        break;
      }
      for (const event of batch) {
        handler(event);
      }
    }
    arm();
  }

  /**
   * Rebases the epochs so sim time is continuous across the speed change,
   * then recomputes the pending sleep for the new speed; a held loop keeps
   * its hold and takes the new speed on resume.
   *
   * @param {number} next
   * @returns {void}
   */
  function setSpeed(next) {
    requireSpeed(next);
    if (paused) {
      speed = next;
      return;
    }
    const realNow = clock.now();
    epochSim = epochSim + (realNow - epochReal) * speed;
    epochReal = realNow;
    speed = next;
    if (timerId !== undefined) {
      clock.cancel(timerId);
      timerId = undefined;
      arm();
    }
  }

  function pause() {
    if (paused) {
      return;
    }
    pausedAt = simNow();
    paused = true;
    if (timerId !== undefined) {
      clock.cancel(timerId);
      timerId = undefined;
    }
  }

  function resume() {
    if (!paused) {
      return;
    }
    paused = false;
    epochSim = pausedAt;
    epochReal = clock.now();
    arm();
  }

  arm();
  return { simNow, setSpeed, pause, resume };
}
