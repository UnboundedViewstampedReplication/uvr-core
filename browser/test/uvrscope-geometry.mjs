/**
 * The geometry battery: RaftScope's scene layout, re-homed on our
 * roster (`browser/web/uvrscope/geometry.mjs`). Exact coordinates, the
 * ring's five-server layout, rim-to-rim message fractions, the arc's
 * half-turn split, the log window and its refusals.
 */
import { test, assert, assertEqual, assertThrows } from "./harness.mjs";
import {
  RING,
  LOGS,
  SERVER_RADIUS,
  LABEL_RADIUS_OFFSET,
  MESSAGE_RADIUS,
  ARC_WIDTH,
  LOG_COLUMNS,
  circleCoord,
  clamp,
  serverSpec,
  serverLabelSpec,
  messageSpec,
  messageArrowSpec,
  arcSpec,
  logsFrameSpec,
  logRowSpec,
  logCellSpec,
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
 * Registers this battery's tests with the shared harness.
 *
 * @returns {void}
 */
export function registerUvrscopeGeometryTests() {
  test("uvrscope-geometry.circle-coord-frac-zero-is-top-and-turns-clockwise", () => {
    const top = circleCoord(0, 210, 210, 150);
    near(top.x, 210, "frac 0 sits on the vertical");
    near(top.y, 60, "frac 0 is the top of the circle");
    const right = circleCoord(0.25, 210, 210, 150);
    near(right.x, 360, "frac 0.25 is the right of the circle");
    near(right.y, 210, "frac 0.25 sits on the horizontal");
    const bottom = circleCoord(0.5, 210, 210, 150);
    near(bottom.x, 210, "frac 0.5 sits on the vertical");
    near(bottom.y, 360, "frac 0.5 is the bottom of the circle");
    const left = circleCoord(0.75, 210, 210, 150);
    near(left.x, 60, "frac 0.75 is the left of the circle");
    near(left.y, 210, "frac 0.75 sits on the horizontal");
  });

  test("uvrscope-geometry.clamp-bounds", () => {
    assertEqual(clamp(-1, 0, 5), 0, "values below the floor clamp up");
    assertEqual(clamp(9, 0, 5), 5, "values above the ceiling clamp down");
    assertEqual(clamp(3, 0, 5), 3, "values inside pass through");
    assertEqual(clamp(0.25, 0, 1), 0.25, "unit intervals pass through");
  });

  // R6 — the five-server layout is geometry's RENDERING HERITAGE: this
  // proof stays, roster-parameterised; tapes carry the genesis three.
  test("uvrscope-geometry.server-spec-lays-out-five-servers-as-raftscope", () => {
    const specs = [];
    for (let id = 1; id <= 5; id += 1) {
      const spec = serverSpec(id, 5);
      specs.push(spec);
      const dx = spec.cx - RING.cx;
      const dy = spec.cy - RING.cy;
      near(Math.sqrt(dx * dx + dy * dy), RING.r, `server ${String(id)} sits on the ring`);
      assertEqual(spec.r, SERVER_RADIUS, `server ${String(id)} carries the ported radius`);
    }
    const first = specs[0];
    assert(first !== undefined, "five specs were produced");
    near(first.cx, RING.cx, "server 1 sits on the vertical");
    near(first.cy, RING.cy - RING.r, "server 1 starts at the top, as RaftScope does");
    // Clockwise order: each successive position vector turns past the
    // previous one (screen coordinates, y down, so a positive cross is a
    // clockwise turn).
    for (let index = 1; index < specs.length; index += 1) {
      const previous = specs[index - 1];
      const current = specs[index];
      if (previous === undefined || current === undefined) continue;
      const ax = previous.cx - RING.cx;
      const ay = previous.cy - RING.cy;
      const bx = current.cx - RING.cx;
      const by = current.cy - RING.cy;
      assert(ax * by - ay * bx > 0, `servers ${String(index)} to ${String(index + 1)} turn clockwise`);
    }
    const label = serverLabelSpec(3, 5);
    const ldx = label.x - RING.cx;
    const ldy = label.y - RING.cy;
    near(Math.sqrt(ldx * ldx + ldy * ldy), RING.r + LABEL_RADIUS_OFFSET, "the label rides at r + 50");
    assertThrows(() => serverSpec(0, 5), "index 0 is refused");
    assertThrows(() => serverSpec(6, 5), "an index past the roster is refused");
  });

  test("uvrscope-geometry.message-spec-is-rim-to-rim", () => {
    const from = serverSpec(1, 5);
    const to = serverSpec(2, 5);
    const dx = to.cx - from.cx;
    const dy = to.cy - from.cy;
    const total = Math.sqrt(dx * dx + dy * dy);
    const travel = total - from.r - to.r;

    const start = messageSpec(from, to, 0);
    const sx = start.cx - from.cx;
    const sy = start.cy - from.cy;
    near(Math.sqrt(sx * sx + sy * sy), from.r, "frac 0 sits on the sender's rim");

    const end = messageSpec(from, to, 1);
    const ex = end.cx - to.cx;
    const ey = end.cy - to.cy;
    near(Math.sqrt(ex * ex + ey * ey), to.r, "frac 1 sits on the target's rim");

    const middle = messageSpec(from, to, 0.5);
    const mx = middle.cx - from.cx;
    const my = middle.cy - from.cy;
    near(Math.sqrt(mx * mx + my * my), from.r + travel / 2, "frac 0.5 is midway between the rims");
    assertEqual(start.r, MESSAGE_RADIUS, "the dot carries the ported radius");
  });

  test("uvrscope-geometry.arrow-spec-shaft-and-head-window", () => {
    const from = serverSpec(1, 3);
    const to = serverSpec(2, 3);
    const d = messageArrowSpec(from, to, 0.5);
    const tokens = d.split(/\s+/);
    assertEqual(tokens[0], "M", "the path opens with a move");
    assert(tokens.includes("L"), "the path draws a line to the head");
    const numbers = tokens.filter((token) => /^-?\d+(\.\d+)?(e[-+]?\d+)?$/.test(token)).map(Number);
    assert(numbers.length >= 4, "the path carries shaft and head coordinates");
    const shaftX = numbers[0] ?? 0;
    const shaftY = numbers[1] ?? 0;
    const headX = numbers[2] ?? 0;
    const headY = numbers[3] ?? 0;
    const shaftToSender = Math.sqrt((shaftX - from.cx) ** 2 + (shaftY - from.cy) ** 2);
    const headToSender = Math.sqrt((headX - from.cx) ** 2 + (headY - from.cy) ** 2);
    const total = Math.sqrt((to.cx - from.cx) ** 2 + (to.cy - from.cy) ** 2);
    const travel = total - from.r - to.r;
    // The ported law: the rim offsets PLUS the flight's own travel
    // share — the shaft rides one dot's width ahead of the dot, the
    // head one dot's width ahead of the shaft, at every fraction.
    near(shaftToSender, from.r + MESSAGE_RADIUS + 0.5 * travel, "the shaft rides a dot's width ahead along the flight");
    near(headToSender, from.r + 2 * MESSAGE_RADIUS + 0.5 * travel, "the head rides a further dot's width along");
    near(headToSender - shaftToSender, MESSAGE_RADIUS, "shaft and head keep exactly one dot's gap");
    assert(shaftToSender > from.r, "the shaft never sits inside the sender's body");
    assert(headToSender < total, "the head stops before the target's centre");
  });

  test("uvrscope-geometry.arc-spec-splits-past-half", () => {
    const spec = serverSpec(1, 5);
    const radius = spec.r + ARC_WIDTH / 2;
    const short = arcSpec(spec, 0.3);
    const shortTokens = short.split(/\s+/);
    assertEqual(shortTokens.filter((token) => token === "A").length, 1, "a lead within one turn draws one arc");
    assertEqual(shortTokens.filter((token) => token === "M").length, 1, "a lead within one turn has one move");
    assertEqual(shortTokens[0], "M", "the arc starts with a move");
    near(Number(shortTokens[1]), spec.cx, "the arc starts at the centre's x");
    near(Number(shortTokens[3]), spec.cy - radius, "the arc starts at the circle's top");

    const long = arcSpec(spec, 0.7);
    const longTokens = long.split(/\s+/);
    assertEqual(longTokens.filter((token) => token === "A").length, 2, "a lead past half draws the split's second arc");
    assertEqual(longTokens.filter((token) => token === "M").length, 2, "a lead past half restarts at the bottom");
    const end = circleCoord(0.7, spec.cx, spec.cy, radius);
    const tail = longTokens.slice(-2).map(Number);
    near(tail[0] ?? 0, end.x, "the arc ends at the fraction's coordinate x");
    near(tail[1] ?? 0, end.y, "the arc ends at the fraction's coordinate y");

    const clamped = arcSpec(spec, 1.4);
    assertEqual(clamped.split(/\s+/).filter((token) => token === "A").length, 2, "an oversized fraction clamps, never throws");
  });

  test("uvrscope-geometry.log-window-layout", () => {
    assertEqual(LOG_COLUMNS, 10, "the ported grid keeps ten columns");
    const frame = logsFrameSpec(3);
    near(frame.gridX, LOGS.x + 25 + LOGS.width * 0.05, "the grid starts past the label and inset");
    near(frame.gridX, 471, "the ported grid's exact left edge");
    near(frame.gridWidth, LOGS.width * 0.9, "the grid spans nine tenths of the window");
    near(frame.gridWidth, 288, "the ported grid's exact width (upstream's nominal row overhangs its background by design)");
    near(frame.rowHeight, (LOGS.height - 25) / 3, "three rows share the index-stripped height");
    const row = logRowSpec(frame, 3);
    assert(row.x >= LOGS.x, "the row starts inside the window's left edge");
    assert(row.y + row.height <= LOGS.y + LOGS.height, "the last row stays inside the window's bottom edge");
    const cells = [];
    for (let column = 1; column <= LOG_COLUMNS; column += 1) {
      const cell = logCellSpec(row, column);
      cells.push(cell);
      near(cell.width, row.width / 11, "every cell keeps the ported eleventh-width");
      assert(cell.x >= row.x, "the cell starts inside its row");
      assert(cell.x + cell.width <= row.x + row.width + 1e-9, "the cell ends inside its row");
      assert(cell.x + cell.width <= LOGS.x + LOGS.width, "the visible cell ends inside the window's right edge");
    }
    const first = cells[0];
    const second = cells[1];
    if (first !== undefined && second !== undefined) {
      near(second.x - first.x, row.width / 11, "cells abut in the ported column rhythm");
    }
    const five = logsFrameSpec(5);
    near(five.rowHeight, (LOGS.height - 25) / 5, "five rows share the same stripped height");
  });

  test("uvrscope-geometry.log-window-refuses-zero-and-oversized-extents", () => {
    assertThrows(() => logsFrameSpec(0), "a zero row count is refused");
    const frame = logsFrameSpec(3);
    assertThrows(() => logRowSpec(frame, 0), "a zero row extent is refused");
    assertThrows(() => logRowSpec(frame, 4), "an oversized row extent is refused");
    const row = logRowSpec(frame, 1);
    assertThrows(() => logCellSpec(row, 0), "a zero cell extent is refused");
    assertThrows(() => logCellSpec(row, 11), "an oversized cell extent is refused");
  });

}
