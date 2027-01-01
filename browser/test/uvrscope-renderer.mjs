/**
 * The renderer battery, RE-BASED onto the timeline renderer (design v2
 * §4/§7): the renderer consumes ROWS — subjects upserted in place, the
 * key lerp per frame — over the unchanged ported geometry. The old
 * plan/signature rows retired with the plan; their meanings live in
 * `uvrscope-timeline.mjs` (display bytes, roll-back identity) and the
 * browser rows (DOM identity, gliding).
 */
import { test, assert, assertEqual, assertThrows } from "./harness.mjs";
import {
  parseSubject,
  ballPosition,
  leadArcPath,
  lerpKeys,
} from "../web/uvrscope/renderer.mjs";
import {
  RING,
  SERVER_RADIUS,
  MESSAGE_RADIUS,
  serverSpec,
  messageSpec,
} from "../web/uvrscope/geometry.mjs";

/**
 * Two floats agree within epsilon.
 *
 * @param {number} actual
 * @param {number} expected
 * @param {string} message
 * @param {number} [epsilon]
 * @returns {void}
 */
function near(actual, expected, message, epsilon = 1e-6) {
  assert(Math.abs(actual - expected) <= epsilon, `${message}: expected ${expected}, got ${actual}`);
}

/**
 * Registers the renderer battery.
 *
 * @returns {void}
 */
export function registerUvrscopeRendererTests() {
  test("uvrscope.renderer.subjects-parse-and-fail-closed", () => {
    assertEqual(parseSubject("server:2").kind, "server", "server subjects parse by prefix");
    assertEqual(parseSubject("server:2").node, 2, "the server's ordinal rides along");
    assertEqual(parseSubject("lead:2").kind, "lead", "lead subjects parse");
    assertEqual(parseSubject("ball:41").id, 41, "ball ids parse");
    assertEqual(parseSubject("drop:7").id, 7, "drop ids parse");
    assertEqual(parseSubject("cell:2:7").node, 2, "cell node parses");
    assertEqual(parseSubject("cell:2:7").slot, 7, "cell slot parses");
    assertEqual(parseSubject("words").kind, "words", "the words subject is a kind of its own");
    const message = assertThrows(() => parseSubject("what:1"), "an unknown subject prefix fails closed");
    assert(/what/.test(message), `the refusal names the prefix, got: ${message}`);
    assertThrows(() => parseSubject("ball:41:7"), "a ball subject carries exactly one ordinal");
  });

  test("uvrscope.renderer.ball-positions-gl-along-the-rim-to-rim-chord", () => {
    const from = serverSpec(1, 3);
    const to = serverSpec(2, 3);
    const total = Math.sqrt((to.cx - from.cx) ** 2 + (to.cy - from.cy) ** 2);
    const travel = total - from.r - to.r;

    const start = ballPosition(from, to, 0);
    const sx = start.cx - from.cx;
    const sy = start.cy - from.cy;
    near(Math.sqrt(sx * sx + sy * sy), from.r, "v = 0 sits on the sender's rim");

    const end = ballPosition(from, to, 1);
    const ex = end.cx - to.cx;
    const ey = end.cy - to.cy;
    near(Math.sqrt(ex * ex + ey * ey), to.r, "v = 1 sits on the target's rim");

    const middle = ballPosition(from, to, 0.5);
    const mx = middle.cx - from.cx;
    const my = middle.cy - from.cy;
    near(Math.sqrt(mx * mx + my * my), from.r + travel / 2, "v = 0.5 is midway between the rims");
    assertEqual(start.r, MESSAGE_RADIUS, "the dot carries the ported radius");
    assertEqual(serverSpec(1, 3).r, SERVER_RADIUS, "over the ported server radius");
    assertEqual(RING.r, 150, "over the ported ring");
  });

  test("uvrscope.renderer.lead-arc-follows-the-lerped-fraction", () => {
    const circle = serverSpec(1, 5);
    const keys = [{ at: 0, v: 1 }, { at: 100, v: 0 }];
    const at25 = lerpKeys(keys, 25) ?? 0;
    assertEqual(at25, 0.75, "the lead's drain is linear between keys");
    const path = leadArcPath(circle, at25);
    assert(path.includes("A"), "the lead is drawn as an arc");
    assertEqual(path.split(/\s+/).filter((token) => token === "A").length, 2, "a lead past half draws the split arc (the ported law)");
    const spent = leadArcPath(circle, 0);
    assertEqual(spent.split(/\s+/).filter((token) => token === "A").length, 1, "a spent lead draws the single-arc end");
    assertEqual(leadArcPath(circle, 1).split(/\s+/).filter((token) => token === "M").length, 2, "a full lead draws the whole circle");
    const spec = messageSpec(serverSpec(1, 3), serverSpec(2, 3), 0.5);
    assert(spec.cx !== undefined && spec.cy !== undefined, "the ported message geometry still stands");
  });
}
