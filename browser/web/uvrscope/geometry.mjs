/**
 * Scene geometry ported from RaftScope, <https://github.com/ongardie/raftscope>
 * (util.js's `circleCoord`/`clamp`, script.js's `ringSpec`, `serverSpec`,
 * `messageSpec`, `messageArrowSpec`, `arcSpec` and the log window),
 * re-homed on our roster: the ring lays out however many members the
 * tape's topology carries, laid out exactly as RaftScope lays out its
 * five.
 *
 * Copyright (c) 2014 Stanford University
 *
 * Permission to use, copy, modify, and distribute this software for any
 * purpose with or without fee is hereby granted, provided that the above
 * copyright notice and this permission notice appear in all copies.
 *
 * THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR(S) DISCLAIM ALL WARRANTIES
 * WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF
 * MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL AUTHORS BE LIABLE FOR
 * ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
 * WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
 * ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF
 * OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.
 *
 * R6 — the roster truth: the tape's topology IS the engine's genesis
 * THREE (`SIM_CONFIG.replicaCount` defines a run; the backend refuses
 * any other by name). The five-server RaftScope layout is this
 * geometry's RENDERING HERITAGE, proven as a layout unit test — this
 * module stays roster-parameterised so a future roster growth moves
 * `SIM_CONFIG` and the genesis law together, needing no seam change,
 * and the programme docs say three for tapes.
 *
 * Pure functions over numbers: no DOM, no tape, no state.
 */

/** The ported SVG canvas (index.html's width and height). */
export const SVG_WIDTH = 745;

/** The ported SVG canvas's height. */
export const SVG_HEIGHT = 400;

/** The ported ring: centre (210, 210), radius 150 (script.js `ringSpec`). */
export const RING = Object.freeze({ cx: 210, cy: 210, r: 150 });

/** The ported log window (script.js `logsSpec`). */
export const LOGS = Object.freeze({ x: 430, y: 50, width: 320, height: 270 });

/** The ported server circle radius (script.js `serverSpec`). */
export const SERVER_RADIUS = 30;

/** The ported label offset: `serverid` rides at ring radius + 50. */
export const LABEL_RADIUS_OFFSET = 50;

/** The ported message dot radius (script.js `MESSAGE_RADIUS`). */
export const MESSAGE_RADIUS = 8;

/** The ported arc stroke width (script.js `ARC_WIDTH`). */
export const ARC_WIDTH = 5;

/** The ported log label gutter (script.js `render.logs` `LABEL_WIDTH`). */
export const LOG_LABEL_WIDTH = 25;

/** The ported log index row height (script.js `render.logs` `INDEX_HEIGHT`). */
export const LOG_INDEX_HEIGHT = 25;

/** The ported grid's column count: ten cells across the window. */
export const LOG_COLUMNS = 10;

/**
 * A point, plain and JSON-safe.
 *
 * @typedef {{ x: number, y: number }} Point
 */

/**
 * A rectangle, plain and JSON-safe: every edge is a real number.
 *
 * @typedef {{ x: number, y: number, width: number, height: number }} Rect
 */

/**
 * A server circle's position and radius.
 *
 * @typedef {{ cx: number, cy: number, r: number }} ServerCircle
 */

/**
 * The ported `util.circleCoord`: frac 0 is the TOP of the circle and
 * the fraction turns clockwise (`2π(0.75 + frac)`).
 *
 * @param {number} frac the fraction around the circle, [0, 1]
 * @param {number} cx the centre's x
 * @param {number} cy the centre's y
 * @param {number} r the radius
 * @returns {Point} the point
 */
export function circleCoord(frac, cx, cy, r) {
  const radians = 2 * Math.PI * (0.75 + frac);
  return {
    x: cx + r * Math.cos(radians),
    y: cy + r * Math.sin(radians),
  };
}

/**
 * The ported `util.clamp`.
 *
 * @param {number} value
 * @param {number} low
 * @param {number} high
 * @returns {number} the value, bounded
 */
export function clamp(value, low, high) {
  if (value < low) {
    return low;
  }
  if (value > high) {
    return high;
  }
  return value;
}

/**
 * The ported `script.js serverSpec`: one roster position on the ring,
 * frac `(id - 1) / count`, radius 30. Ids are ONE-BASED as RaftScope's
 * are; our roster maps its positions 1..N here.
 *
 * @param {number} id the one-based roster position
 * @param {number} count the roster's size
 * @returns {ServerCircle} the server's circle
 */
export function serverSpec(id, count) {
  if (!Number.isInteger(count) || count < 1) {
    throw new Error(`serverSpec: the roster must be a positive integer, got ${String(count)}`);
  }
  if (!Number.isInteger(id) || id < 1 || id > count) {
    throw new Error(`serverSpec: id ${String(id)} is outside the roster of ${String(count)}`);
  }
  const coord = circleCoord((id - 1) / count, RING.cx, RING.cy, RING.r);
  return {
    cx: coord.x,
    cy: coord.y,
    r: SERVER_RADIUS,
  };
}

/**
 * The ported `serverid` label position: ring radius + 50, the same
 * fraction as the server it names.
 *
 * @param {number} id the one-based roster position
 * @param {number} count the roster's size
 * @returns {Point} the label's point
 */
export function serverLabelSpec(id, count) {
  if (!Number.isInteger(count) || count < 1) {
    throw new Error(`serverLabelSpec: the roster must be a positive integer, got ${String(count)}`);
  }
  if (!Number.isInteger(id) || id < 1 || id > count) {
    throw new Error(`serverLabelSpec: id ${String(id)} is outside the roster of ${String(count)}`);
  }
  return circleCoord((id - 1) / count, RING.cx, RING.cy, RING.r + LABEL_RADIUS_OFFSET);
}

/**
 * The ported `script.js messageSpec`: the dot's position between two
 * server circles, RIM TO RIM — frac 0 sits on the sender's rim, frac 1
 * on the target's, and the travel between them skips both bodies.
 *
 * @param {ServerCircle} from the sender's circle
 * @param {ServerCircle} to the target's circle
 * @param {number} frac the flight's fraction, [0, 1]
 * @returns {ServerCircle} the dot's circle
 */
export function messageSpec(from, to, frac) {
  const totalDist = Math.sqrt((to.cx - from.cx) ** 2 + (to.cy - from.cy) ** 2);
  if (totalDist === 0) {
    throw new Error("messageSpec: a message to the same centre has no line to travel");
  }
  const travel = totalDist - from.r - to.r;
  const adjusted = from.r / totalDist + (frac * travel) / totalDist;
  return {
    cx: from.cx + (to.cx - from.cx) * adjusted,
    cy: from.cy + (to.cy - from.cy) * adjusted,
    r: MESSAGE_RADIUS,
  };
}

/**
 * The ported `script.js messageArrowSpec`: the direction shaft shown
 * when playback is paused — a line from a dot's width off the sender's
 * rim to two dots' width along, drawn in RaftScope's own path tokens.
 *
 * @param {ServerCircle} from the sender's circle
 * @param {ServerCircle} to the target's circle
 * @param {number} frac the flight's fraction, [0, 1]
 * @returns {string} the path's `d`
 */
export function messageArrowSpec(from, to, frac) {
  const totalDist = Math.sqrt((to.cx - from.cx) ** 2 + (to.cy - from.cy) ** 2);
  if (totalDist === 0) {
    throw new Error("messageArrowSpec: a message to the same centre has no line to travel");
  }
  const travel = totalDist - from.r - to.r;
  const fracS = (from.r + MESSAGE_RADIUS) / totalDist + (frac * travel) / totalDist;
  const fracH = (from.r + 2 * MESSAGE_RADIUS) / totalDist + (frac * travel) / totalDist;
  return [
    "M",
    from.cx + (to.cx - from.cx) * fracS,
    ",",
    from.cy + (to.cy - from.cy) * fracS,
    "L",
    from.cx + (to.cx - from.cx) * fracH,
    ",",
    from.cy + (to.cy - from.cy) * fracH,
  ].join(" ");
}

/**
 * The ported `script.js arcSpec`: the draining lead arc around a
 * server — from the circle's TOP clockwise to the fraction, split at
 * the half-turn exactly as RaftScope splits it. The fraction is
 * clamped, so a spent or oversized lead draws at its bounded end.
 *
 * @param {ServerCircle} spec the server's circle
 * @param {number} fraction the lead's fraction, [0, 1]
 * @returns {string} the path's `d`
 */
export function arcSpec(spec, fraction) {
  const bounded = clamp(fraction, 0, 1);
  const radius = spec.r + ARC_WIDTH / 2;
  const end = circleCoord(bounded, spec.cx, spec.cy, radius);
  const parts = ["M", spec.cx, ",", spec.cy - radius];
  if (bounded > 0.5) {
    parts.push("A", radius, ",", radius, "0 0,1", spec.cx, spec.cy + radius);
    parts.push("M", spec.cx, ",", spec.cy + radius);
  }
  parts.push("A", radius, ",", radius, "0 0,1", end.x, end.y);
  return parts.join(" ");
}

/**
 * A log window's inner frame: the grid starts past the label gutter
 * and a five per cent inset, spans nine tenths of the window's width,
 * and shares its index-stripped height across `count` rows.
 *
 * @typedef {object} LogsFrame
 * @property {number} count the roster's rows
 * @property {number} gridX the grid's left edge
 * @property {number} gridY the grid's top edge (below the index row)
 * @property {number} gridWidth the grid's width
 * @property {number} gridHeight the grid's height
 * @property {number} rowHeight one roster row's height
 */

/**
 * The ported log frame (script.js `render.logs`'s arithmetic) for a
 * roster of `count` servers.
 *
 * @param {number} count the roster's size
 * @returns {LogsFrame} the frame
 */
export function logsFrameSpec(count) {
  if (!Number.isInteger(count) || count < 1) {
    throw new Error(`logsFrameSpec: a zero or non-integer extent is refused, got ${String(count)}`);
  }
  return {
    count,
    gridX: LOGS.x + LOG_LABEL_WIDTH + LOGS.width * 0.05,
    gridY: LOGS.y + LOG_INDEX_HEIGHT,
    gridWidth: LOGS.width * 0.9,
    gridHeight: LOGS.height - LOG_INDEX_HEIGHT,
    rowHeight: (LOGS.height - LOG_INDEX_HEIGHT) / count,
  };
}

/**
 * One roster row inside the frame (script.js `render.logs`'s `logSpec`
 * arithmetic, ported). Rows are ONE-BASED; a zero or oversized row
 * extent is refused by name.
 *
 * @param {LogsFrame} frame the window's frame
 * @param {number} row the one-based roster row
 * @returns {Rect} the row's rectangle
 */
export function logRowSpec(frame, row) {
  if (!Number.isInteger(row) || row < 1 || row > frame.count) {
    throw new Error(
      `logRowSpec: row ${String(row)} is a zero or oversized extent for a window of ${String(frame.count)}`,
    );
  }
  return {
    x: frame.gridX,
    y: LOGS.y + LOG_INDEX_HEIGHT + frame.rowHeight * row - (5 * frame.rowHeight) / 6,
    width: frame.gridWidth,
    height: (2 * frame.rowHeight) / 3,
  };
}

/**
 * One cell inside a row (script.js's `logEntrySpec` arithmetic,
 * ported): the grid's eleventh-width rhythm, columns ONE-BASED across
 * `LOG_COLUMNS`. A zero or oversized cell extent is refused by name.
 *
 * @param {Rect} row the roster row's rectangle
 * @param {number} column the one-based column
 * @returns {Rect} the cell's rectangle
 */
export function logCellSpec(row, column) {
  if (!Number.isInteger(column) || column < 1 || column > LOG_COLUMNS) {
    throw new Error(
      `logCellSpec: column ${String(column)} is a zero or oversized extent for a ${String(LOG_COLUMNS)}-cell grid`,
    );
  }
  const width = row.width / 11;
  return {
    x: row.x + (column - 1) * width,
    y: row.y,
    width,
    height: row.height,
  };
}

/**
 * The index row's label position for one column (script.js's index
 * arithmetic, ported): the number sits centred over its cell.
 *
 * @param {Rect} row the roster row's rectangle (its x/width anchor the labels)
 * @param {number} column the one-based column
 * @returns {Rect} the label's rectangle
 */
export function logIndexSpec(row, column) {
  if (!Number.isInteger(column) || column < 1 || column > LOG_COLUMNS) {
    throw new Error(
      `logIndexSpec: column ${String(column)} is a zero or oversized extent for a ${String(LOG_COLUMNS)}-cell grid`,
    );
  }
  const width = row.width / 11;
  return {
    x: row.x + (column - 0.5) * width,
    y: row.y,
    width,
    height: row.height,
  };
}
