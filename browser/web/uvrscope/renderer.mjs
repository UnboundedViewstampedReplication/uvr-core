/**
 * The timeline renderer: the front end consumes ROWS (design v2
 * §2/§4/§7 — `.tmp/report-design-timeline.md`). Two halves:
 *
 * 1. THE RESOLVER — a pure, headless walk of `rows <= t` into a
 *    display map keyed by subject (`server:2`, `lead:2`, `ball:41`,
 *    `drop:7`, `cell:2:7`, `words`): `put` upserts a subject's draw
 *    state IN PLACE (the entry object is mutated, never replaced —
 *    identity is the DOM's upsert key), `take` removes it, `move` parks
 *    its keys (I5: linear between keys), and `tick` changes NOTHING
 *    (I4). Forward sweeps advance a cursor — O(new rows), never the
 *    per-frame buffer replay that flickered (Q6-A/B/C die here); a
 *    backward seek resets and replays, so scrub and roll-back are
 *    byte-identical (I6) by construction.
 *
 * 2. THE DOM UPSERT — persistent elements per subject, patched on
 *    every frame: NO group teardown, no serialised signature gate. The
 *    only removals are semantic takes (and cells that leave the moved
 *    log window). The key lerp runs per frame for every moving
 *    subject: balls ride their chord 0->1, leads drain 1->0, exactly
 *    linear (the measured easing: "no easing of any kind").
 *
 * Geometry, the ported visual language and the ISC carriage are
 * unchanged (design §8): the ring, chords, arcs and log grid come from
 * `geometry.mjs`; `uvrscope.css` styles what this file draws. Spoken
 * words arrive READY-FORMATTED from `words` rows — the status line is
 * a subject, not a computation (Q6-B's playhead embedding is gone).
 *
 * The SVG renderer ported from RaftScope,
 * <https://github.com/ongardie/raftscope> (script.js's render structure
 * and style.css's visual language), now re-pointed at resolved rows.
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
 */
import {
  ARC_WIDTH,
  LOGS,
  LOG_COLUMNS,
  LOG_LABEL_WIDTH,
  RING,
  SVG_HEIGHT,
  SVG_WIDTH,
  arcSpec,
  clamp,
  logCellSpec,
  logIndexSpec,
  logRowSpec,
  logsFrameSpec,
  messageArrowSpec,
  messageSpec,
  serverLabelSpec,
  serverSpec,
} from "./geometry.mjs";

/** The SVG namespace every element here is created in. */
const SVG_NS = "http://www.w3.org/2000/svg";

/** The one direction marker the paused arrows use (ported head). */
const MARKER_PATH = "M 5.77,0.0 L -2.88,5.0 L -2.88,-5.0 L 5.77,0.0 z";

/**
 * One row of the draft union, as the resolver consumes it.
 *
 * @typedef {import("./timeline-contract.mjs").TimelineRow} TimelineRow
 */

/**
 * One row kind's handler: the closed four-case dictionary. A handler
 * map missing a case is a compile error (proved with `@ts-expect-error`
 * in the battery) and a runtime refusal that names the miss.
 *
 * @typedef {object} TimelineRowHandlers
 * @property {(row: any) => unknown} tick
 * @property {(row: any) => unknown} put
 * @property {(row: any) => unknown} take
 * @property {(row: any) => unknown} move
 */

/**
 * Calls one case by name, refusing loudly when a map (built without the
 * type checker's help) misses it.
 *
 * @param {string} name the variant's tag
 * @param {unknown} handler the map's case
 * @param {TimelineRow} row the row being resolved
 * @returns {unknown}
 */
function runCase(name, handler, row) {
  if (typeof handler !== "function") {
    throw new Error(`the timeline row dictionary misses the ${name} case: ${JSON.stringify(row._type)}`);
  }
  const apply = /** @type {(row: TimelineRow) => unknown} */ (handler);
  return apply(row);
}

/**
 * The exhaustive dispatch over the four row kinds: a switch, a
 * throwing default, each row narrowed into its typed case.
 *
 * @param {TimelineRow} row one timeline row
 * @param {TimelineRowHandlers} handlers the exhaustive map
 * @returns {unknown} the selected case's result
 */
export function dispatchRow(row, handlers) {
  switch (row._type) {
    case "tick":
      return runCase("tick", handlers.tick, row);
    case "put":
      return runCase("put", handlers.put, row);
    case "take":
      return runCase("take", handlers.take, row);
    case "move":
      return runCase("move", handlers.move, row);
    default:
      throw new Error(`unknown timeline row _type: ${JSON.stringify(/** @type {{ _type: string }} */ (row)._type)}`);
  }
}

/**
 * One resolved subject: the resolver's mutable working entry. Identity
 * is preserved across rows — `put` replaces `draw` on THIS object.
 *
 * @typedef {object} DisplayEntry
 * @property {string} subject
 * @property {import("./timeline-contract.mjs").TimelineDraw | null} draw the current draw state, null until the first put
 * @property {Array<{ at: number, v: number }> | null} keys the motion keys, null when still
 */

/**
 * The display map: subject -> entry, insertion order = row order.
 *
 * @typedef {Map<string, DisplayEntry>} Display
 */

/**
 * Linear interpolation across a row's keys (I5): clamped at the ends,
 * exact at every key, null when there is no motion.
 *
 * @param {Array<{ at: number, v: number }>} keys
 * @param {number} at
 * @returns {number | null}
 */
export function lerpKeys(keys, at) {
  if (keys.length === 0) {
    return null;
  }
  const first = keys[0];
  if (first === undefined) {
    return null;
  }
  if (at <= first.at) {
    return first.v;
  }
  const last = keys[keys.length - 1];
  if (last === undefined) {
    return null;
  }
  if (at >= last.at) {
    return last.v;
  }
  for (let index = 1; index < keys.length; index += 1) {
    const right = keys[index];
    const left = keys[index - 1];
    if (right === undefined || left === undefined) {
      continue;
    }
    if (at <= right.at) {
      if (right.at === left.at) {
        return right.v;
      }
      const fraction = (at - left.at) / (right.at - left.at);
      return left.v + (right.v - left.v) * fraction;
    }
  }
  return last.v;
}

/**
 * Resolves the display at one playhead: a cursor over `rows <= t`.
 * Forward sweeps apply only the newly-crossed rows (entries mutated in
 * place); a BACKWARD seek resets and replays from row zero, so every
 * path to t lands on the same bytes (I6).
 *
 * @param {TimelineRow[]} rows the buffer's row stream, (at, seq)-ordered
 * @returns {{ at: (t: number) => Display, rows: () => number }}
 */
export function createRowResolver(rows) {
  /** @type {Display} */
  let display = new Map();
  let cursor = 0;
  let lastT = Number.NEGATIVE_INFINITY;

  /**
   * Applies one row: the four cases, no others.
   *
   * @param {TimelineRow} row
   * @returns {void}
   */
  const applyRow = (row) => {
    dispatchRow(row, {
      tick: () => undefined, // I4: a tick changes nothing
      put: (put) => {
        let entry = display.get(put.subject);
        if (entry === undefined) {
          entry = { subject: put.subject, draw: null, keys: null };
          display.set(put.subject, entry);
        }
        entry.draw = put.draw; // IN PLACE: identity survives every re-put
      },
      take: (take) => {
        display.delete(take.subject);
      },
      move: (move) => {
        let entry = display.get(move.subject);
        if (entry === undefined) {
          entry = { subject: move.subject, draw: null, keys: null };
          display.set(move.subject, entry);
        }
        entry.keys = move.keys; // IN PLACE
      },
    });
  };

  return {
    at: (t) => {
      if (!Number.isFinite(t) || t < 0) {
        throw new Error(`resolver: the playhead must be finite and at least 0, got ${String(t)}`);
      }
      if (t < lastT) {
        display = new Map();
        cursor = 0;
        lastT = Number.NEGATIVE_INFINITY;
      }
      while (cursor < rows.length) {
        const row = rows[cursor];
        if (row === undefined || row.at > t) {
          break;
        }
        applyRow(row);
        cursor += 1;
      }
      lastT = t;
      return display;
    },
    rows: () => cursor,
  };
}

/**
 * The stateless resolve: a fresh resolver over the rows — what the
 * goldens pin.
 *
 * @param {TimelineRow[]} rows
 * @param {number} t
 * @returns {Display}
 */
export function resolveDisplay(rows, t) {
  return createRowResolver(rows).at(t);
}

/**
 * The display's bytes: subject -> {draw, keys} in row order — the
 * scrub/roll-back identity law made comparable (I6).
 *
 * @param {Display} display
 * @returns {string}
 */
export function displayBytes(display) {
  return JSON.stringify([...display]);
}

/**
 * Parsed subject ids: the renderer's upsert keys read back into their
 * parts; an unknown prefix or a malformed ordinal fails closed and is
 * named.
 *
 * @param {string} subject
 * @returns {{ kind: "server" | "lead" | "ball" | "drop" | "cell" | "words", node?: number, id?: number, slot?: number }}
 */
export function parseSubject(subject) {
  if (subject === "words") {
    return { kind: "words" };
  }
  const split = subject.split(":");
  const prefix = split[0] ?? "";
  const ordinals = split.slice(1).map((part) => Number(part));
  const want = prefix === "cell" ? 2 : 1;
  if (!["server", "lead", "ball", "drop", "cell"].includes(prefix) || split.length - 1 !== want) {
    throw new Error(`unknown or malformed subject: ${JSON.stringify(subject)}`);
  }
  if (ordinals.some((value) => !Number.isInteger(value) || value < 0)) {
    throw new Error(`subject carries a malformed ordinal: ${JSON.stringify(subject)}`);
  }
  if (prefix === "cell") {
    return { kind: "cell", node: ordinals[0] ?? 0, slot: ordinals[1] ?? 0 };
  }
  if (prefix === "server") {
    return { kind: "server", node: ordinals[0] ?? 0 };
  }
  if (prefix === "lead") {
    return { kind: "lead", node: ordinals[0] ?? 0 };
  }
  if (prefix === "ball") {
    return { kind: "ball", id: ordinals[0] ?? 0 };
  }
  return { kind: "drop", id: ordinals[0] ?? 0 };
}

/**
 * A ball's centre at fraction v along its rim-to-rim chord — the
 * ported `messageSpec`, re-pointed at the lerp's output.
 *
 * @param {{ cx: number, cy: number, r: number }} from the sender's circle
 * @param {{ cx: number, cy: number, r: number }} to the target's circle
 * @param {number} v the movement parameter, 0..1
 * @returns {{ cx: number, cy: number, r: number }}
 */
export function ballPosition(from, to, v) {
  return messageSpec(from, to, v);
}

/**
 * A lead's draining arc at fraction v — the ported `arcSpec`
 * (half-turn split included), re-pointed at the lerp's output.
 *
 * @param {{ cx: number, cy: number, r: number }} circle the server's circle
 * @param {number} v the drain fraction, 1 (full) .. 0 (spent)
 * @returns {string} the path's `d`
 */
export function leadArcPath(circle, v) {
  return arcSpec(circle, v);
}

/**
 * The original per-server timeout-arc rule, driven by TAPE time. The
 * primary's infinite alarm is full; a stopped server's zero alarm is
 * empty; every other server drains linearly over the configured
 * window (`2 × electionTimeoutUnitMs`, from the frozen declaration).
 * Because a fact hold freezes tape time while video time advances, a
 * hold freezes the countdown — arcs never read video time.
 *
 * @param {number} alarmMs the server's alarm instant (tape time)
 * @param {number} nowMs the current tape time (`tapeAt(videoMs)`)
 * @param {boolean} primary whether the server is currently primary
 * @param {boolean} down whether the server is stopped
 * @param {number} windowMs the configured arc denominator (`2 × electionTimeoutUnitMs`)
 * @returns {number} the clamped arc fraction
 */
export function timeoutArcFraction(alarmMs, nowMs, primary, down, windowMs) {
  if (primary) {
    return 1;
  }
  if (down) {
    return 0;
  }
  if (!Number.isFinite(alarmMs) || !Number.isFinite(nowMs)) {
    return 0;
  }
  return clamp((alarmMs - nowMs) / windowMs, 0, 1);
}

/**
 * @param {string} tag
 * @param {Record<string, string | number | boolean>} attributes
 * @returns {SVGElement}
 */
function svgElement(tag, attributes) {
  const element = document.createElementNS(SVG_NS, tag);
  for (const [name, value] of Object.entries(attributes)) {
    element.setAttribute(name, String(value));
  }
  return element;
}

/**
 * Sets a node's text only when it differs (updates without churn).
 *
 * @param {Element} node
 * @param {string} text
 * @returns {void}
 */
function setText(node, text) {
  if (node.textContent !== text) {
    node.textContent = text;
  }
}

/**
 * The page-facing renderer: persistent elements per subject, patched
 * in place every frame — zero teardown, no signature gate (Q6-B and
 * Q6-C are dead by construction). The only removals are semantic
 * `take`s and cells that leave the moved log window. `viewState.t` is
 * the frame's VIDEO time — ball-clip fraction keys are read against it;
 * `viewState.tapeMs` is `tapeAt(videoMs)` — timeout arcs count down in
 * tape time; `viewState.arcWindowMs` is the configured arc
 * denominator; `viewState.paused` drives
 * the pause glyph and the paused direction arrows.
 *
 * @param {SVGSVGElement} root the scene's SVG element
 * @returns {{ apply: (display: Display, viewState: { paused: boolean, t: number, tapeMs: number, arcWindowMs: number }) => { created: number, updated: number, removed: number, drawn: number } }}
 */
export function createTimelineRenderer(root) {
  /** The persistent subject -> element cache: the identity law lives here. */
  /** @type {Map<string, SVGElement>} */
  const elements = new Map();

  root.setAttribute("viewBox", `0 0 ${String(SVG_WIDTH)} ${String(SVG_HEIGHT)}`);
  root.setAttribute("width", String(SVG_WIDTH));
  root.setAttribute("height", String(SVG_HEIGHT));

  // The skeleton, created exactly once (never torn down).
  const defs = /** @type {SVGElement} */ (svgElement("defs", {}));
  const marker = svgElement("marker", {
    id: "TriangleOutS", orient: "auto", refX: 0, refY: 0, style: "overflow:visible",
  });
  marker.appendChild(svgElement("path", { d: MARKER_PATH, transform: "scale(0.3)", class: "message-arrow" }));
  defs.appendChild(marker);
  root.appendChild(defs);
  root.appendChild(svgElement("circle", { id: "ring", cx: RING.cx, cy: RING.cy, r: RING.r }));
  const pause = svgElement("g", { id: "pause" });
  pause.appendChild(svgElement("rect", { width: 1, height: 3, x: -1.25, y: -1.5 }));
  pause.appendChild(svgElement("rect", { width: 1, height: 3, x: 0.25, y: -1.5 }));
  root.appendChild(pause);
  const messagesGroup = /** @type {SVGGElement} */ (svgElement("g", { id: "messages" }));
  root.appendChild(messagesGroup);
  const serversGroup = /** @type {SVGGElement} */ (svgElement("g", { id: "servers" }));
  root.appendChild(serversGroup);
  const logsGroup = /** @type {SVGGElement} */ (svgElement("g", { class: "logs" }));
  logsGroup.appendChild(svgElement("rect", { id: "logsbg", x: LOGS.x, y: LOGS.y, width: LOGS.width, height: LOGS.height }));
  const indexGroup = /** @type {SVGGElement} */ (svgElement("g", { id: "log-indexes" }));
  logsGroup.appendChild(indexGroup);
  root.appendChild(logsGroup);

  let lastLogFirstSlot = -1;

  /**
   * The ported log window: anchored on the furthest displayed cell, so
   * the columns line up and the index row reads one truth (pure over
   * the display; labels rebuilt only when the WINDOW moves — never a
   * frame teardown).
   *
   * @param {Display} display
   * @returns {number} the window's first slot
   */
  const logWindowFirstSlot = (display) => {
    let maxSlot = 0;
    for (const entry of display.values()) {
      if (entry.draw !== null && entry.draw.kind === "cell") {
        maxSlot = Math.max(maxSlot, entry.draw.slot);
      }
    }
    return maxSlot > LOG_COLUMNS ? maxSlot - LOG_COLUMNS + 1 : 1;
  };

  /**
   * Creates one subject's element once; every later frame patches it.
   *
   * @param {string} subject
   * @param {string} kind
   * @param {Display} display
   * @param {number} serverCount
   * @param {number} firstSlot
   * @returns {SVGElement}
   */
  const createSubjectElement = (subject, kind, display, serverCount, firstSlot) => {
    /** @type {SVGElement} */
    let element;
    switch (kind) {
      case "server": {
        element = svgElement("g", { id: subject.replace(":", "-"), class: "server", "data-kind": "server" });
        element.appendChild(svgElement("circle", { class: "ring-outer", cx: 0, cy: 0, r: 0, display: "none" }));
        element.appendChild(svgElement("circle", { class: "background", cx: 0, cy: 0, r: 0 }));
        const view = svgElement("text", { class: "view", x: 0, y: 0 });
        view.appendChild(document.createTextNode(""));
        element.appendChild(view);
        const label = svgElement("text", { class: "serverid", x: 0, y: 0 });
        label.appendChild(document.createTextNode(""));
        element.appendChild(label);
        serversGroup.appendChild(element);
        break;
      }
      case "lead": {
        element = svgElement("path", { id: subject.replace(":", "-"), class: "lead-arc", d: "", style: `stroke-width: ${String(ARC_WIDTH)}`, "data-kind": "lead" });
        serversGroup.appendChild(element);
        break;
      }
      case "ball": {
        element = svgElement("g", { id: subject.replace(":", "-"), class: "message in-flight", "data-kind": "ball" });
        element.appendChild(svgElement("circle", { cx: 0, cy: 0, r: 0 }));
        element.appendChild(svgElement("path", { class: "message-direction", d: "" }));
        messagesGroup.appendChild(element);
        break;
      }
      case "drop": {
        element = svgElement("g", { id: subject.replace(":", "-"), class: "message dropped", "data-kind": "drop" });
        element.appendChild(svgElement("circle", { cx: 0, cy: 0, r: 0 }));
        element.appendChild(svgElement("path", { class: "drop-cross", d: "" }));
        messagesGroup.appendChild(element);
        break;
      }
      case "cell": {
        element = svgElement("g", { id: subject.replace(/:/g, "-"), class: "entry", "data-kind": "cell" });
        element.appendChild(svgElement("rect", { x: 0, y: 0, width: 0, height: 0, "stroke-dasharray": "5 5" }));
        const text = svgElement("text", { x: 0, y: 0 });
        text.appendChild(document.createTextNode(""));
        element.appendChild(text);
        const caret = svgElement("text", { class: "caret", x: 0, y: 0, display: "none" });
        caret.appendChild(document.createTextNode("✓"));
        element.appendChild(caret);
        logsGroup.appendChild(element);
        break;
      }
      default: {
        throw new Error(`the renderer cannot draw subject kind: ${JSON.stringify(kind)}`);
      }
    }
    return element;
  };

  /**
   * Patches one subject's element IN PLACE — attributes and text only,
   * never replaced (the identity law).
   *
   * @param {SVGElement} element
   * @param {string} kind
   * @param {DisplayEntry} entry
   * @param {number} serverCount
   * @param {{ paused: boolean, t: number, tapeMs: number, arcWindowMs: number }} viewState
   * @param {number} firstSlot
   * @param {Map<number, import("./timeline-contract.mjs").TimelineDraw>} serverStates
   * @returns {void}
   */
  const patchSubjectElement = (element, kind, entry, serverCount, viewState, firstSlot, serverStates) => {
    const draw = entry.draw;
    if (draw === null) {
      return;
    }
    const v = entry.keys === null ? null : lerpKeys(entry.keys, viewState.t);
    if (kind === "server" && draw.kind === "server") {
      const count = Math.max(serverCount, draw.node);
      const circle = serverSpec(draw.node, count);
      const label = serverLabelSpec(draw.node, count);
      element.setAttribute("class", `server ${draw.role}${draw.down ? " down" : ""}`);
      const background = element.querySelector("circle.background");
      if (background !== null) {
        background.setAttribute("cx", String(circle.cx));
        background.setAttribute("cy", String(circle.cy));
        background.setAttribute("r", String(circle.r));
        background.setAttribute("class", `background view-${String(draw.tint % 6)}`);
      }
      const outer = element.querySelector("circle.ring-outer");
      if (outer !== null) {
        if (draw.role === "primary") {
          outer.setAttribute("cx", String(circle.cx));
          outer.setAttribute("cy", String(circle.cy));
          outer.setAttribute("r", String(circle.r + 5));
          outer.removeAttribute("display");
        } else {
          outer.setAttribute("display", "none");
        }
      }
      const viewText = element.querySelector("text.view");
      if (viewText !== null) {
        viewText.setAttribute("x", String(circle.cx));
        viewText.setAttribute("y", String(circle.cy));
        setText(viewText, String(draw.view));
      }
      const labelText = element.querySelector("text.serverid");
      if (labelText !== null) {
        labelText.setAttribute("x", String(label.x));
        labelText.setAttribute("y", String(label.y));
        setText(labelText, draw.label);
      }
      return;
    }
    if (kind === "lead" && draw.kind === "lead") {
      const count = Math.max(serverCount, draw.node);
      const server = serverStates.get(draw.node);
      const lastKey = entry.keys?.[entry.keys.length - 1];
      const fraction = timeoutArcFraction(
        lastKey?.at ?? viewState.tapeMs,
        viewState.tapeMs,
        server?.kind === "server" && server.role === "primary",
        server?.kind === "server" && server.down,
        viewState.arcWindowMs,
      );
      element.setAttribute("d", leadArcPath(serverSpec(draw.node, count), fraction));
      return;
    }
    if (kind === "ball" && draw.kind === "ball") {
      const count = Math.max(serverCount, Math.max(draw.from, draw.to));
      const position = ballPosition(serverSpec(draw.from, count), serverSpec(draw.to, count), v ?? 0);
      const circle = element.querySelector("circle");
      if (circle !== null) {
        circle.setAttribute("cx", String(position.cx));
        circle.setAttribute("cy", String(position.cy));
        circle.setAttribute("r", String(position.r));
      }
      const arrow = element.querySelector("path.message-direction");
      if (arrow !== null) {
        if (viewState.paused) {
          arrow.setAttribute(
            "d",
            messageArrowSpec(serverSpec(draw.from, count), serverSpec(draw.to, count), v ?? 0),
          );
          arrow.setAttribute("marker-end", "url(#TriangleOutS)");
        } else {
          arrow.setAttribute("d", "");
          arrow.removeAttribute("marker-end");
        }
      }
      return;
    }
    if (kind === "drop" && draw.kind === "drop") {
      const count = Math.max(serverCount, Math.max(draw.from, draw.to));
      const position = ballPosition(serverSpec(draw.from, count), serverSpec(draw.to, count), 0);
      const circle = element.querySelector("circle");
      if (circle !== null) {
        circle.setAttribute("cx", String(position.cx));
        circle.setAttribute("cy", String(position.cy));
        circle.setAttribute("r", String(position.r));
      }
      const cross = element.querySelector("path.drop-cross");
      if (cross !== null) {
        const r = position.r;
        cross.setAttribute(
          "d",
          [
            "M", position.cx - r, ",", position.cy - r,
            "L", position.cx + r, ",", position.cy + r,
            "M", position.cx + r, ",", position.cy - r,
            "L", position.cx - r, ",", position.cy + r,
          ].join(" "),
        );
      }
      return;
    }
    if (kind === "cell" && draw.kind === "cell" && serverCount > 0) {
      const column = draw.slot - firstSlot + 1;
      if (column < 1 || column > LOG_COLUMNS) {
        return;
      }
      const row = logRowSpec(logsFrameSpec(serverCount), draw.node);
      const cell = logCellSpec(row, column);
      element.setAttribute("class", `entry ${draw.committed ? "committed" : "uncommitted"} view-${String(draw.tint % 6)}`);
      const rect = element.querySelector("rect");
      if (rect !== null) {
        rect.setAttribute("x", String(cell.x));
        rect.setAttribute("y", String(cell.y));
        rect.setAttribute("width", String(cell.width));
        rect.setAttribute("height", String(cell.height));
        rect.setAttribute("stroke-dasharray", draw.committed ? "1 0" : "5 5");
      }
      const texts = element.querySelectorAll("text");
      const text = texts.item(0);
      if (text !== null) {
        text.setAttribute("x", String(cell.x + cell.width / 2));
        text.setAttribute("y", String(cell.y + cell.height / 2));
        setText(text, String(draw.view));
      }
      const caret = texts.item(1);
      if (caret !== null) {
        caret.setAttribute("x", String(cell.x + cell.width / 2));
        caret.setAttribute("y", String(cell.y + cell.height * 0.85));
        if (draw.applied) {
          caret.removeAttribute("display");
        } else {
          caret.setAttribute("display", "none");
        }
      }
    }
  };

  return {
    apply: (display, viewState) => {
      /** @type {{ created: number, updated: number, removed: number, drawn: number }} */
      const stats = { created: 0, updated: 0, removed: 0, drawn: 0 };

      // Servers give the ring its count and the timeout-arc state rules.
      let serverCount = 0;
      /** @type {Map<number, import("./timeline-contract.mjs").TimelineDraw>} */
      const serverStates = new Map();
      for (const entry of display.values()) {
        if (entry.draw !== null && entry.draw.kind === "server") {
          serverCount += 1;
          serverStates.set(entry.draw.node, entry.draw);
        }
      }

      pause.setAttribute("transform", `translate(${String(RING.cx)}, ${String(RING.cy)}) scale(${String(RING.r / 3.5)})`);
      pause.setAttribute("class", viewState.paused ? "paused" : "playing");

      /** @type {Set<string>} */
      const live = new Set();
      const firstSlot = logWindowFirstSlot(display);
      if (firstSlot !== lastLogFirstSlot && serverCount > 0) {
        while (indexGroup.firstChild !== null) {
          indexGroup.removeChild(indexGroup.firstChild);
        }
        const frame = logsFrameSpec(serverCount);
        const anchorRow = {
          x: frame.gridX,
          y: LOGS.y + (2 * frame.rowHeight) / 6,
          width: frame.gridWidth,
          height: (2 * frame.rowHeight) / 3,
        };
        for (let column = 1; column <= LOG_COLUMNS; column += 1) {
          const spec = logIndexSpec(anchorRow, column);
          const text = svgElement("text", { class: "log-index", x: spec.x, y: anchorRow.y });
          text.appendChild(document.createTextNode(String(firstSlot + column - 1)));
          indexGroup.appendChild(text);
        }
        lastLogFirstSlot = firstSlot;
      }

      for (const [subject, entry] of display) {
        if (entry.draw === null) {
          continue; // a move before its put: nothing to draw yet
        }
        const kind = entry.draw.kind;
        if (kind === "words") {
          live.add(subject);
          continue; // the status line is the page's live region
        }

        // Cells that left the moved window are a semantic take.
        if (kind === "cell") {
          const column = entry.draw.slot - firstSlot + 1;
          if (column < 1 || column > LOG_COLUMNS) {
            const stale = elements.get(subject);
            if (stale !== undefined) {
              stale.remove();
              elements.delete(subject);
              stats.removed += 1;
            }
            continue;
          }
        }
        live.add(subject);

        let element = elements.get(subject);
        if (element !== undefined && element.getAttribute("data-kind") !== kind) {
          element.remove(); // a subject may not change its draw kind
          elements.delete(subject);
          stats.removed += 1;
          element = undefined;
        }
        if (element === undefined) {
          element = createSubjectElement(subject, kind, display, serverCount, firstSlot);
          elements.set(subject, element);
          stats.created += 1;
        }
        patchSubjectElement(element, kind, entry, serverCount, viewState, firstSlot, serverStates);
        stats.updated += 1;
        stats.drawn += 1;
      }

      // Semantic removals: every cached subject the display no longer
      // holds (a `take`), plus cells that fell out of the window.
      for (const [subject, element] of elements) {
        if (!live.has(subject)) {
          element.remove();
          elements.delete(subject);
          stats.removed += 1;
        }
      }
      return stats;
    },
  };
}
