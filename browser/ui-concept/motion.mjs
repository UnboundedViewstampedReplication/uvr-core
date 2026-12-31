/**
 * Motion for the concept canvas: pure time math, no canvas, no easing.
 * The law the page animates is the demo's own time model: a message
 * carries a logical sent time and a logical arrive time; an envelope's
 * position is the linear interpolation of its own two times; a timeout is
 * an event with a due time, and its ring drains linearly from armed to
 * due. Nothing eases, nothing bounces — every visual quantity is a
 * function of the logical clock alone, which is what makes pause, step
 * and scrub lossless.
 */

/**
 * The fraction of a message's flight at logical time `now`, clamped to
 * [0, 1]. Before the window the envelope has not left; after it, it has
 * arrived.
 *
 * @param {number} sentTime logical send time, ms
 * @param {number} arriveTime logical arrive time, ms
 * @param {number} now the logical clock, ms
 * @returns {number} the flight fraction in [0, 1]
 * @throws {Error} when the window is empty or reversed, or any value is
 *   not a finite number.
 */
export function travelFraction(sentTime, arriveTime, now) {
  for (const [name, value] of [["sent", sentTime], ["arrive", arriveTime], ["now", now]]) {
    if (!Number.isFinite(value)) {
      throw new Error(`travelFraction: ${name} must be a finite number`);
    }
  }
  if (arriveTime <= sentTime) {
    throw new Error("travelFraction: the window is empty or reversed (arrive must be after sent)");
  }
  const fraction = (now - sentTime) / (arriveTime - sentTime);
  return Math.min(1, Math.max(0, fraction));
}

/**
 * Interpolates a point along the segment from `from` to `to` at
 * `fraction` in [0, 1].
 *
 * @param {{ x: number, y: number }} from
 * @param {{ x: number, y: number }} to
 * @param {number} fraction
 * @returns {{ x: number, y: number }}
 * @throws {Error} when the fraction is not a finite number.
 */
export function pointAlong(from, to, fraction) {
  if (!Number.isFinite(fraction)) {
    throw new Error("pointAlong: fraction must be a finite number");
  }
  return {
    x: from.x + (to.x - from.x) * fraction,
    y: from.y + (to.y - from.y) * fraction,
  };
}

/**
 * The fraction of a timeout ring's drain at logical time `now`, clamped to
 * [0, 1]. The ring is full at arming and empty at due: it drains as the
 * firing decision approaches. Zero before arming, one at and after due.
 *
 * @param {number} armedTime logical arming time, ms
 * @param {number} dueTime logical due time, ms
 * @param {number} now the logical clock, ms
 * @returns {number} the drain fraction in [0, 1] (1 = drained, about to fire)
 * @throws {Error} when `dueTime` is not strictly after `armedTime`, or any
 *   value is not a finite number.
 */
export function ringDrainFraction(armedTime, dueTime, now) {
  for (const [name, value] of [["armed", armedTime], ["due", dueTime], ["now", now]]) {
    if (!Number.isFinite(value)) {
      throw new Error(`ringDrainFraction: ${name} must be a finite number`);
    }
  }
  if (dueTime <= armedTime) {
    throw new Error("ringDrainFraction: the window is empty or reversed (due must be after armed)");
  }
  const remaining = (dueTime - now) / (dueTime - armedTime);
  return 1 - Math.min(1, Math.max(0, remaining));
}

/**
 * Speaks a queue entry's lead time the way the operator's example does:
 * "this is going to happen in 300 milliseconds". Past or exact dues speak
 * "now", because they are being handled this pass.
 *
 * @param {number} dueTime logical due time, ms
 * @param {number} now the logical clock, ms
 * @returns {string} e.g. "300 ms" or "now"
 */
export function formatLead(dueTime, now) {
  if (!Number.isFinite(dueTime) || !Number.isFinite(now)) {
    throw new Error("formatLead: due and now must be finite numbers");
  }
  if (dueTime <= now) {
    return "now";
  }
  return `${Math.round(dueTime - now)} ms`;
}
