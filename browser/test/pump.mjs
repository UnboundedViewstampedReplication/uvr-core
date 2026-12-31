/**
 * The run-to-quiescence pump: the demo's nested bounds as one harness
 * capability (`docs/decision-log.md` entry 4 — a no-progress stall
 * threshold inside a hard event cap), shared by every assembled-run
 * battery so the bounds are written once. It dispatches exactly one
 * record per pass — the queue's own pop-one law (`popNext`, the global
 * `(due, seq)` order, the same law the wallclock loop dispatches under) —
 * and stops at an empty queue (quiescence), at the event cap, or at the
 * stall threshold: `progress()` saying that nothing moved for that many
 * consecutive passes.
 */

/**
 * The pump's outcome.
 *
 * @typedef {object} PumpOutcome
 * @property {number} events handled records
 * @property {number} passes the passes taken (one record each)
 * @property {boolean} drained the queue emptied inside the bounds
 * @property {boolean} capped the hard event cap stopped the run
 * @property {boolean} stalled the no-progress threshold stopped the run
 */

/**
 * Runs the queue to quiescence under the nested bounds. A pass counts as
 * movement unless `progress` says otherwise, so a battery decides what
 * movement means (a frontier, a revision sum, anything) and the pump only
 * counts.
 *
 * @template {import("../web/scheduler.mjs").AnyEvent} E
 * @param {object} spec
 * @param {import("../web/scheduler.mjs").EventQueue<E>} spec.queue
 * @param {(event: E) => void} spec.handle
 * @param {() => boolean} [spec.progress] did anything move since the last call
 * @param {number} [spec.eventCap] the hard ceiling on handled records
 * @param {number} [spec.stallThreshold] consecutive no-progress passes allowed
 * @returns {PumpOutcome}
 */
export function runToQuiescence({
  queue,
  handle,
  progress,
  eventCap = 512,
  stallThreshold = 64,
}) {
  if (eventCap < 1) {
    throw new Error(`the event cap is a positive number, got ${String(eventCap)}`);
  }
  if (stallThreshold < 1) {
    throw new Error(`the stall threshold is a positive number, got ${String(stallThreshold)}`);
  }
  let events = 0;
  let passes = 0;
  let quietPasses = 0;
  let capped = false;
  let stalled = false;
  while (queue.size > 0) {
    passes += 1;
    const popped = queue.popNext();
    if (popped === null) {
      break;
    }
    handle(popped.event);
    events += 1;
    if (events >= eventCap) {
      capped = true;
      break;
    }
    if (progress ? progress() : true) {
      quietPasses = 0;
    } else {
      quietPasses += 1;
      if (quietPasses >= stallThreshold) {
        stalled = true;
        break;
      }
    }
  }
  return {
    events,
    passes,
    drained: queue.size === 0 && !capped && !stalled,
    capped,
    stalled,
  };
}
