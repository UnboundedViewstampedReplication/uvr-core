/**
 * The motion batteries: the time model's laws. Positions are linear in
 * logical time — an envelope's fraction of travel is the interpolation of
 * its own sent and arrive times, a timeout ring drains from armed to due,
 * and nothing in between is eased. Exhaustive over an even sweep of the
 * window: a monotone law is checked by sampling at every per-mille.
 */
import { assert, assertEqual, assertThrows, test } from "./harness.mjs";
import { travelFraction, pointAlong, ringDrainFraction, formatLead } from "../motion.mjs";

test("motion.travel-is-linear-in-logical-time-and-clamped", () => {
  for (let tick = 0; tick <= 1024; tick += 1) {
    // A window of 1024 makes every per-tick fraction exact in binary: the
    // law is checked at full precision, no float dust.
    const fraction = travelFraction(0, 1024, tick);
    assertEqual(fraction, tick / 1024, `fraction equals tick/1024 at ${tick}`);
  }
  assertEqual(travelFraction(500, 800, 400), 0, "before the window clamps to zero");
  assertEqual(travelFraction(500, 800, 900), 1, "after the window clamps to one");
});

test("motion.travel-refuses-an-empty-or-reversed-window", () => {
  assertThrows(() => travelFraction(800, 800, 400), "empty window refused");
  assertThrows(() => travelFraction(800, 500, 600), "reversed window refused");
});

test("motion.point-along-lerps-both-axes", () => {
  assertEqual(pointAlong({ x: 0, y: 0 }, { x: 100, y: 40 }, 0).x, 0, "start x");
  assertEqual(pointAlong({ x: 0, y: 0 }, { x: 100, y: 40 }, 0).y, 0, "start y");
  assertEqual(pointAlong({ x: 0, y: 0 }, { x: 100, y: 40 }, 1).x, 100, "end x");
  assertEqual(pointAlong({ x: 0, y: 0 }, { x: 100, y: 40 }, 1).y, 40, "end y");
  assertEqual(pointAlong({ x: 10, y: 10 }, { x: 50, y: 50 }, 0.25).x, 20, "quarter x");
  assertThrows(() => pointAlong({ x: 0, y: 0 }, { x: 1, y: 1 }, Number.NaN), "non-finite fraction refused");
});

test("motion.ring-drains-monotone-from-armed-to-due", () => {
  let previous = 0;
  for (let perMille = 0; perMille <= 1000; perMille += 1) {
    const now = 1000 + (perMille / 1000) * 400;
    const fraction = ringDrainFraction(1000, 1400, now);
    assert(fraction >= previous, `drain is monotone at ${perMille}`);
    assert(fraction <= 1, `drain never exceeds one at ${perMille}`);
    previous = fraction;
  }
  assertEqual(ringDrainFraction(1000, 1400, 800), 0, "before arming clamps to zero");
  assertEqual(ringDrainFraction(1000, 1400, 1400), 1, "at due clamps to one");
  assertEqual(ringDrainFraction(1000, 1400, 2000), 1, "past due clamps to one");
  assertThrows(() => ringDrainFraction(1400, 1000, 1200), "due before arming refused");
  assertThrows(() => ringDrainFraction(1400, 1400, 1200), "empty drain window refused");
});

test("motion.format-lead-speaks-milliseconds-then-now", () => {
  assertEqual(formatLead(1000, 400), "600 ms", "a future due speaks milliseconds");
  assertEqual(formatLead(1000, 1000), "now", "the head of the queue is now");
  assertEqual(formatLead(1000, 1500), "now", "a past due is now");
});
