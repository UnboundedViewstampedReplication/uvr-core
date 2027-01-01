/**
 * The emulation machinery: one event queue ordered by `(due, seq)` and the
 * wallclock-paced loop that dispatches it through an injected clock
 * (`browser/README.md`, "The emulation"). A timeout is an event, a message
 * is an event: the queue orders them, the handler consumes each with its
 * logical time — the record's own `due`, never the wallclock moment of the
 * wake. The page passes `setTimeout` wrappers as its clock and the
 * batteries pass a fake, so the same module runs both ways. Pure — no WASM,
 * no DOM.
 *
 * The machinery is generic over the event record (`AnyEvent`): the queue
 * and the loop order records without owning their alphabet. The emulation
 * pins the CLOSED set `SimEvent` at its dispatch boundary
 * (`docs/decision-log.md` entries 3 and 5; vanilla-pod-js §6).
 */

/**
 * The closed decision alphabet: a timeout is a `tick`, a message arrival a
 * `deliver`, a spontaneous client message a `client` — exactly the kinds
 * that enter the global sorted queue. Extend the union only by editing it
 * here, and dispatch it exhaustively with a throwing default; never accept
 * a free string at the boundary.
 *
 * @typedef {"tick" | "deliver" | "client"} DecisionKind
 */

/**
 * One emulated decision: a member of the closed alphabet. Annotate the
 * demo's queue as `EventQueue<SimEvent>` and the closed set flows into
 * schedule and handler; the machinery itself stays generic.
 *
 * @typedef {{ kind: DecisionKind }} SimEvent
 */

/**
 * The machinery's own view of a record: `kind` is all the queue and the
 * loop read; every other field travels untouched.
 *
 * @typedef {{ kind: string }} AnyEvent
 */

/**
 * One queued record with its position in the order.
 *
 * @template {AnyEvent} E
 * @typedef {object} QueuedEvent
 * @property {E} event the record itself
 * @property {number} due the logical time, in ms, it becomes due
 * @property {number} seq the monotone schedule order: the tie-break at equal dues
 */

/**
 * The event queue: schedule (subscribers hear every schedule), peek,
 * drain what is due, pop exactly the head, report the size.
 *
 * @template {AnyEvent} E
 * @typedef {object} EventQueue
 * @property {(event: E, due: number) => void} schedule enqueue at `due`, assigning the next `seq`, then notify subscribers
 * @property {(listener: () => void) => void} subscribe hear each schedule — how an out-of-band decision re-arms the loop
 * @property {() => QueuedEvent<E> | null} peek the head, or null when empty
 * @property {(now: number) => E[]} popDue every record with `due <= now`, in `(due, seq)` order
 * @property {() => QueuedEvent<E> | null} popNext remove and return exactly the head — the pop-one drain law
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
 * re-scheduled record can never overtake one already queued at the same
 * due time. Every schedule notifies the subscribers, which is how a
 * decision taken outside a dispatch (a spontaneous client message) re-arms
 * a loop that is already running — or wakes one that idled.
 *
 * @template {AnyEvent} E
 * @returns {EventQueue<E>}
 */
export function createEventQueue() {
  /** @type {QueuedEvent<E>[]} */
  const entries = [];
  /** @type {Array<() => void>} */
  const listeners = [];
  let nextSeq = 0;
  return {
    schedule(event, due) {
      /** @type {QueuedEvent<E>} */
      const entry = { event, due, seq: nextSeq };
      nextSeq += 1;
      let index = entries.length;
      while (index > 0 && entries[index - 1].due > due) {
        index -= 1;
      }
      entries.splice(index, 0, entry);
      for (const listener of listeners) {
        listener();
      }
    },
    subscribe(listener) {
      listeners.push(listener);
    },
    peek() {
      return entries.length > 0 ? entries[0] : null;
    },
    popDue(now) {
      /** @type {E[]} */
      const out = [];
      while (entries.length > 0 && entries[0].due <= now) {
        out.push(entries[0].event);
        entries.shift();
      }
      return out;
    },
    popNext() {
      if (entries.length === 0) {
        return null;
      }
      const head = entries[0];
      entries.shift();
      return head;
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
 * `max(0, (due - simNow) / speed)` real ms, and on wake dispatch — ONE
 * record at a time: pop the head, hand it to the handler with its logical
 * time (`at = the record's own due`), re-peek, repeat while the head is
 * due, then re-arm. Popping one at a time is the global `(due, seq)` law:
 * a record the handler schedules mid-dispatch, due before a still-queued
 * sibling, dispatches before that sibling. An empty queue idles with no
 * timer; a schedule heard while idle or between dispatches cancels the
 * stale sleep and re-arms at once, so an out-of-band decision always waits
 * only for its own logical time. A schedule heard DURING a dispatch leaves
 * the drain's own re-arm to cover it; while paused, `resume` arms.
 *
 * Sim time runs from two epochs: `simNow() = epochSim + (now() -
 * epochReal) * speed`. `setSpeed` moves both epochs together so sim time
 * is continuous across the change; `pause` holds sim time at the pause and
 * cancels the timer; `resume` rebases at the hold and re-arms.
 *
 * @template {AnyEvent} E
 * @param {object} spec
 * @param {EventQueue<E>} spec.queue the queue to dispatch
 * @param {SimClock} spec.clock real time and a cancelable sleep
 * @param {number} spec.speed sim ms per real ms; greater than 0
 * @param {(event: E, at: number) => void} spec.handler consumes each dispatched record with its logical time
 * @returns {Scheduler}
 */
export function createScheduler({ queue, clock, speed: initialSpeed, handler }) {
  requireSpeed(initialSpeed);
  let speed = initialSpeed;
  let epochReal = clock.now();
  let epochSim = 0;
  let paused = false;
  let pausedAt = 0;
  let draining = false;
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
    draining = true;
    for (;;) {
      const head = queue.peek();
      if (head === null || head.due > simNow()) {
        break;
      }
      const popped = queue.popNext();
      if (popped === null) {
        break;
      }
      handler(popped.event, popped.due);
    }
    draining = false;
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

  // An out-of-band decision: cancel the stale sleep and re-arm at the new
  // head. During a dispatch the drain re-arms at its end; while paused,
  // resume does.
  queue.subscribe(() => {
    if (draining || paused) {
      return;
    }
    if (timerId !== undefined) {
      clock.cancel(timerId);
      timerId = undefined;
    }
    arm();
  });

  arm();
  return { simNow, setSpeed, pause, resume };
}
