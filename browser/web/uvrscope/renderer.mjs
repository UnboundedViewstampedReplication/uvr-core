/**
 * The SVG renderer in RaftScope's look with the demo's colour
 * discipline (decision-log entry 18): `renderPlan` is the pure,
 * deterministic plan — the same scene always plans byte-identical
 * bytes, which is what makes scrub-back replay visible — and
 * `applyPlan` walks that plan into `createElementNS` DOM. Status never
 * rests on colour alone: every role, phase, fault and window is spoken
 * in words by `statusText`, and the tick-lead arc carries its window
 * in words beside it.
 *
 * The SVG renderer ported from RaftScope, <https://github.com/ongardie/raftscope>
 * (script.js's render structure and style.css's visual language),
 * re-pointed at the fold's tape-derived scene.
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
import { structuralFreeze } from "../structural-freeze.mjs";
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

/** The one direction marker the plan names (index.html's ported head). */
const MARKER_PATH = "M 5.77,0.0 L -2.88,5.0 L -2.88,-5.0 L 5.77,0.0 z";

/**
 * The renderer's view state: playback is NOT part of the scene (the
 * scene is a pure function of tape and playhead) — the pause glyph and
 * the arrow mode ride alongside.
 *
 * @typedef {{ paused: boolean }} ViewState
 */

/**
 * One planned server group.
 *
 * @typedef {object} PlannedServer
 * @property {string} id the stable element id
 * @property {string} label the worded label: `n1 primary`, never colour alone
 * @property {"primary" | "follower"} role
 * @property {boolean} down
 * @property {"double" | "single"} ring the primary double-rings
 * @property {number} cx
 * @property {number} cy
 * @property {number} r
 * @property {string} viewText the view number inside the circle
 * @property {number} labelX
 * @property {number} labelY
 * @property {string} viewClass the epoch's tint class (identity, not status)
 * @property {string | null} arc the tick-lead arc's path, null when unarmed
 * @property {string} arcWords the arc's window, spoken in words
 * @property {number} arcNoteX the lead sentence's clamped x anchor
 * @property {number} arcNoteY the lead sentence's y anchor, clear of the label band
 */

/**
 * One planned message dot.
 *
 * @typedef {object} PlannedMessage
 * @property {string} id the stable element id
 * @property {number} cx
 * @property {number} cy
 * @property {number} r
 * @property {boolean} dropped the grey, crossed glyph
 * @property {string} arrow the direction shaft (empty while playing)
 */

/**
 * One planned log cell.
 *
 * @typedef {object} PlannedCell
 * @property {number} slot
 * @property {number} column the one-based grid column
 * @property {number} x
 * @property {number} y
 * @property {number} width
 * @property {number} height
 * @property {string} viewText the stamped view, the cell's text
 * @property {string} viewClass the epoch's tint class (identity, not status)
 * @property {boolean} committed the ported dasharray law
 * @property {boolean} applied the applied caret
 */

/**
 * The full plan: JSON-safe, frozen, deterministic.
 *
 * @typedef {object} RenderPlan
 * @property {number} width
 * @property {number} height
 * @property {{ id: string, path: string }} marker
 * @property {{ cx: number, cy: number, r: number }} ring
 * @property {{ transform: string, paused: boolean }} pause
 * @property {PlannedServer[]} servers
 * @property {PlannedMessage[]} messages
 * @property {{ bg: { x: number, y: number, width: number, height: number }, indexes: Array<{ column: number, slot: number, x: number, y: number }>, rows: Array<{ id: string, label: string, labelX: number, labelY: number, grid: Array<{ x: number, y: number, width: number, height: number }>, cells: PlannedCell[] }> }} logs
 * @property {string} status the status line, words only
 */

/** How far below its circle the lead sentence hangs (clear of the label band). */
const ARC_NOTE_GAP = 30;

/** The lead sentence's half-canvas safety clamp (its longest plausible width). */
const ARC_NOTE_MIN_X = 104;

/**
 * A SPOKEN millisecond value: bounded to three decimals and trimmed,
 * so a paced playhead's residue never reaches the screen — "89.913",
 * "2500", "0" — the words read clean at a glance, RaftScope-shaped.
 *
 * @param {number} value
 * @returns {string}
 */
function spokenMs(value) {
  const bounded = Math.max(0, value).toFixed(3);
  return bounded.includes(".") ? bounded.replace(/0+$/, "").replace(/\.$/, "") : bounded;
}

/**
 * Logical ms as seconds with millisecond precision — the status
 * line's unit.
 *
 * @param {number} ms
 * @returns {string}
 */
function seconds(ms) {
  return (ms / 1000).toFixed(3);
}

/**
 * The status line: every fact the scene carries that an operator needs
 *, in words. Colour carries nothing here.
 *
 * @param {import("./fold.mjs").Scene} scene
 * @param {ViewState} viewState
 * @returns {string}
 */
export function statusText(scene, viewState) {
  const parts = [];
  parts.push(viewState.paused ? "paused" : "playing");
  parts.push(
    `playhead ${seconds(scene.playheadMs)} s of ${seconds(scene.window.from)}–${seconds(scene.window.to)} s buffered`,
  );
  for (const server of scene.servers) {
    parts.push(
      `${server.label} ${server.role}${server.down ? " faulted" : ""} view ${String(server.view)} era ${String(server.era)}`,
    );
  }
  for (const server of scene.servers) {
    if (server.tick !== null) {
      parts.push(
        `${server.label} lead ${spokenMs(server.tick.leadMs)} ms of window ${spokenMs(scene.tickWindowMs)} ms`,
      );
    }
  }
  for (const server of scene.servers) {
    if (server.refusal !== null) {
      parts.push(`${server.label} refused at ${seconds(server.refusal.at)} s: ${server.refusal.reason}`);
    }
  }
  if (scene.lastClient !== null) {
    parts.push(`last client ${scene.lastClient.verb} at ${seconds(scene.lastClient.at)} s`);
  }
  return parts.join(" · ");
}

/**
 * Plans the scene: RaftScope's groups, positions and glyphs, computed
 * fresh from the frozen scene every time. Pure — no DOM, no mutation,
 * byte-identical output for identical input.
 *
 * @param {import("./fold.mjs").Scene} scene
 * @param {ViewState} viewState
 * @returns {RenderPlan}
 */
export function renderPlan(scene, viewState) {
  const count = scene.servers.length;
  if (count < 1) {
    throw new Error("renderPlan: the scene carries no servers");
  }

  /** @type {PlannedServer[]} */
  const servers = scene.servers.map((server) => {
    const id = server.index + 1;
    const circle = serverSpec(id, count);
    const label = serverLabelSpec(id, count);
    const words = `${server.label} ${server.role}${server.down ? " (faulted)" : ""}`;
    return {
      id: `server-${String(id)}`,
      label: words,
      role: server.role,
      down: server.down,
      ring: /** @type {"double" | "single"} */ (server.role === "primary" ? "double" : "single"),
      cx: circle.cx,
      cy: circle.cy,
      r: circle.r,
      viewText: String(server.view),
      labelX: label.x,
      labelY: label.y,
      viewClass: `view-${String(((server.view % 6) + 6) % 6)}`,
      arc: server.tick === null ? null : arcSpec(circle, server.tick.fraction),
      arcWords:
        server.tick === null
          ? ""
          : `lead ${spokenMs(server.tick.leadMs)} ms · window ${spokenMs(scene.tickWindowMs)} ms`,
      // The note's anchor lives in the PLAN (testable headlessly):
      // below its circle by ARC_NOTE_GAP — vertically clear of the
      // label band at any window value's sentence width — and clamped
      // inside the canvas so a long decimal lead can never clip.
      arcNoteX: clamp(circle.cx, ARC_NOTE_MIN_X, SVG_WIDTH - ARC_NOTE_MIN_X),
      arcNoteY: circle.cy + circle.r + ARC_NOTE_GAP,
    };
  });

  /** @type {PlannedMessage[]} */
  const messages = [];
  for (const flight of scene.flights) {
    const fromIndex = scene.servers.findIndex((server) => server.node === flight.from);
    const toIndex = scene.servers.findIndex((server) => server.node === flight.to);
    const from = scene.servers[fromIndex];
    const to = scene.servers[toIndex];
    if (from === undefined || to === undefined) {
      throw new Error(`renderPlan: flight ${String(flight.id)} travels between strangers`);
    }
    const dot = messageSpec(serverSpec(from.index + 1, count), serverSpec(to.index + 1, count), flight.fraction);
    messages.push({
      id: `message-${String(flight.id)}`,
      cx: dot.cx,
      cy: dot.cy,
      r: dot.r,
      dropped: false,
      arrow:
        viewState.paused
          ? messageArrowSpec(serverSpec(from.index + 1, count), serverSpec(to.index + 1, count), flight.fraction)
          : "",
    });
  }
  for (const drop of scene.drops) {
    const fromIndex = scene.servers.findIndex((server) => server.node === drop.from);
    const toIndex = scene.servers.findIndex((server) => server.node === drop.to);
    const from = scene.servers[fromIndex];
    const to = scene.servers[toIndex];
    if (from === undefined || to === undefined) {
      throw new Error(`renderPlan: drop ${String(drop.id)} cuts between strangers`);
    }
    const dot = messageSpec(serverSpec(from.index + 1, count), serverSpec(to.index + 1, count), 0);
    messages.push({
      id: `drop-${String(drop.id)}`,
      cx: dot.cx,
      cy: dot.cy,
      r: dot.r,
      dropped: true,
      arrow: "",
    });
  }

  const frame = logsFrameSpec(count);
  const anchorRow = {
    x: frame.gridX,
    y: LOGS.y + (2 * frame.rowHeight) / 6,
    width: frame.gridWidth,
    height: (2 * frame.rowHeight) / 3,
  };
  /** @type {Array<{ column: number, slot: number, x: number, y: number }>} */
  const indexes = [];
  for (let column = 1; column <= LOG_COLUMNS; column += 1) {
    const spec = logIndexSpec(anchorRow, column);
    indexes.push({
      column,
      slot: scene.logWindow.firstSlot + column - 1,
      x: spec.x,
      y: anchorRow.y,
    });
  }

  /** @type {RenderPlan["logs"]["rows"]} */
  const rows = scene.servers.map((server) => {
    const row = logRowSpec(frame, server.index + 1);
    /** @type {Array<{ x: number, y: number, width: number, height: number }>} */
    const grid = [];
    for (let column = 1; column <= LOG_COLUMNS; column += 1) {
      grid.push(logCellSpec(row, column));
    }
    /** @type {PlannedCell[]} */
    const cells = server.cells.map((cell) => {
      const column = cell.slot - scene.logWindow.firstSlot + 1;
      const rect = logCellSpec(row, column);
      return {
        slot: cell.slot,
        column,
        x: rect.x,
        y: rect.y,
        width: rect.width,
        height: rect.height,
        viewText: String(cell.view),
        viewClass: `view-${String(cell.view % 6)}`,
        committed: cell.committed,
        applied: cell.applied,
      };
    });
    return {
      id: `log-${server.label}`,
      label: `${server.label}${server.down ? " (faulted)" : ""}`,
      labelX: row.x - (LOG_LABEL_WIDTH * 4) / 5,
      labelY: row.y + row.height / 2,
      grid,
      cells,
    };
  });

  return structuralFreeze({
    width: SVG_WIDTH,
    height: SVG_HEIGHT,
    marker: { id: "TriangleOutS", path: MARKER_PATH },
    ring: { cx: RING.cx, cy: RING.cy, r: RING.r },
    pause: {
      transform: `translate(${String(RING.cx)}, ${String(RING.cy)}) scale(${String(RING.r / 3.5)})`,
      paused: viewState.paused,
    },
    servers,
    messages,
    logs: {
      bg: { x: LOGS.x, y: LOGS.y, width: LOGS.width, height: LOGS.height },
      indexes,
      rows,
    },
    status: statusText(scene, viewState),
  });
}

/**
 * Creates one SVG element with plain attributes.
 *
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
 * Empties one group's children.
 *
 * @param {Element} group
 * @returns {void}
 */
function clear(group) {
  while (group.firstChild !== null) {
    group.removeChild(group.firstChild);
  }
}

/**
 * Resolves (creating when absent) one child group by id.
 *
 * @param {SVGSVGElement} root
 * @param {string} id
 * @param {number} order the sibling index to settle at
 * @returns {SVGGElement}
 */
function ensureGroup(root, id, order) {
  const existing = root.querySelector(`#${id}`);
  if (existing !== null) {
    return /** @type {SVGGElement} */ (existing);
  }
  const group = /** @type {SVGGElement} */ (svgElement("g", { id }));
  root.insertBefore(group, root.children.item(order));
  return group;
}

/**
 * Applies one plan to the page's SVG root: the ported scene skeleton
 * (`#ring`, `#pause`, `#messages`, `#servers`, `.logs`) filled from
 * the plan, deterministically. The page owns the root; this function
 * owns its contents.
 *
 * @param {SVGSVGElement} root the scene's SVG element
 * @param {RenderPlan} plan the frozen plan
 * @returns {void}
 */
export function applyPlan(root, plan) {
  root.setAttribute("viewBox", `0 0 ${String(plan.width)} ${String(plan.height)}`);
  root.setAttribute("width", String(plan.width));
  root.setAttribute("height", String(plan.height));

  // <defs>: the one ported direction marker.
  let defs = root.querySelector("defs");
  if (defs === null) {
    defs = /** @type {SVGDefsElement} */ (svgElement("defs", {}));
    root.insertBefore(defs, root.firstChild);
  }
  clear(defs);
  const marker = svgElement("marker", {
    id: plan.marker.id,
    orient: "auto",
    refX: 0,
    refY: 0,
    style: "overflow:visible",
  });
  marker.appendChild(svgElement("path", { d: plan.marker.path, transform: "scale(0.3)", class: "message-arrow" }));
  defs.appendChild(marker);

  // #ring
  let ring = root.querySelector("#ring");
  if (ring === null) {
    ring = svgElement("circle", { id: "ring" });
    root.insertBefore(ring, root.firstChild);
  }
  ring.setAttribute("cx", String(plan.ring.cx));
  ring.setAttribute("cy", String(plan.ring.cy));
  ring.setAttribute("r", String(plan.ring.r));

  // #pause — the ported glyph, classed by phase.
  const pause = ensureGroup(root, "pause", 2);
  clear(pause);
  pause.setAttribute("transform", plan.pause.transform);
  pause.setAttribute("class", plan.pause.paused ? "paused" : "playing");
  pause.appendChild(svgElement("rect", { width: 1, height: 3, x: -1.25, y: -1.5 }));
  pause.appendChild(svgElement("rect", { width: 1, height: 3, x: 0.25, y: -1.5 }));

  // #messages
  const messages = ensureGroup(root, "messages", 3);
  clear(messages);
  for (const message of plan.messages) {
    const group = svgElement("g", {
      id: message.id,
      class: message.dropped ? "message dropped" : "message in-flight",
    });
    group.appendChild(svgElement("circle", { cx: message.cx, cy: message.cy, r: message.r }));
    if (message.dropped) {
      group.appendChild(
        svgElement("path", {
          class: "drop-cross",
          d: [
            "M",
            message.cx - message.r,
            ",",
            message.cy - message.r,
            "L",
            message.cx + message.r,
            ",",
            message.cy + message.r,
            "M",
            message.cx + message.r,
            ",",
            message.cy - message.r,
            "L",
            message.cx - message.r,
            ",",
            message.cy + message.r,
          ].join(" "),
        }),
      );
    } else if (message.arrow !== "") {
      group.appendChild(
        svgElement("path", {
          class: "message-direction",
          d: message.arrow,
          "marker-end": `url(#${plan.marker.id})`,
        }),
      );
    }
    messages.appendChild(group);
  }

  // #servers
  const servers = ensureGroup(root, "servers", 4);
  clear(servers);
  for (const server of plan.servers) {
    const group = svgElement("g", {
      id: server.id,
      class: `server ${server.role}${server.down ? " down" : ""}${server.ring === "double" ? " primary-ring" : ""}`,
    });
    if (server.ring === "double") {
      group.appendChild(
        svgElement("circle", {
          class: "ring-outer",
          cx: server.cx,
          cy: server.cy,
          r: server.r + 5,
        }),
      );
    }
    group.appendChild(
      svgElement("circle", {
        class: `background ${server.viewClass}`,
        cx: server.cx,
        cy: server.cy,
        r: server.r,
      }),
    );
    if (server.arc !== null) {
      group.appendChild(
        svgElement("path", { class: "lead-arc", d: server.arc, style: `stroke-width: ${String(ARC_WIDTH)}` }),
      );
    }
    const view = svgElement("text", { class: "view", x: server.cx, y: server.cy });
    view.appendChild(document.createTextNode(server.viewText));
    group.appendChild(view);
    const label = svgElement("text", { class: "serverid", x: server.labelX, y: server.labelY });
    label.appendChild(document.createTextNode(server.label));
    group.appendChild(label);
    if (server.arcWords !== "") {
      const note = svgElement("text", { class: "arc-note", x: server.arcNoteX, y: server.arcNoteY });
      note.appendChild(document.createTextNode(server.arcWords));
      group.appendChild(note);
    }
    servers.appendChild(group);
  }

  // .logs
  const logs = ensureGroup(root, "logs", 5);
  logs.setAttribute("class", "logs");
  clear(logs);
  logs.appendChild(svgElement("rect", { id: "logsbg", ...plan.logs.bg }));
  const indexes = svgElement("g", { id: "log-indexes" });
  for (const index of plan.logs.indexes) {
    const text = svgElement("text", { class: "log-index", x: index.x, y: index.y });
    text.appendChild(document.createTextNode(String(index.slot)));
    indexes.appendChild(text);
  }
  logs.appendChild(indexes);
  for (const rowSpec of plan.logs.rows) {
    const row = svgElement("g", { id: rowSpec.id });
    const label = svgElement("text", { class: "serverid", x: rowSpec.labelX, y: rowSpec.labelY });
    label.appendChild(document.createTextNode(rowSpec.label));
    row.appendChild(label);
    for (const cell of rowSpec.grid) {
      row.appendChild(svgElement("rect", { class: "log", ...cell }));
    }
    for (const cell of rowSpec.cells) {
      const group = svgElement("g", {
        class: `entry ${cell.committed ? "committed" : "uncommitted"} ${cell.viewClass}`,
      });
      const rect = svgElement("rect", {
        x: cell.x,
        y: cell.y,
        width: cell.width,
        height: cell.height,
        "stroke-dasharray": cell.committed ? "1 0" : "5 5",
      });
      group.appendChild(rect);
      const text = svgElement("text", { x: cell.x + cell.width / 2, y: cell.y + cell.height / 2 });
      text.appendChild(document.createTextNode(cell.viewText));
      group.appendChild(text);
      if (cell.applied) {
        const caret = svgElement("text", {
          class: "caret",
          x: cell.x + cell.width / 2,
          y: cell.y + cell.height * 0.85,
        });
        caret.appendChild(document.createTextNode("✓"));
        group.appendChild(caret);
      }
      row.appendChild(group);
    }
    logs.appendChild(row);
  }
}

/**
 * The page-facing renderer: plans the scene, skips the DOM entirely
 * when the plan has not changed (RaftScope's own same-check, ported),
 * and applies it when it has. The plan always comes back so the page
 * can speak the status line even on a skipped frame.
 *
 * @param {SVGSVGElement} root the scene's SVG element
 * @returns {{ render: (scene: import("./fold.mjs").Scene, viewState: ViewState) => { plan: RenderPlan, applied: boolean } }}
 */
export function createRenderer(root) {
  let lastSignature = "";
  return {
    render: (scene, viewState) => {
      const plan = renderPlan(scene, viewState);
      const signature = JSON.stringify(plan);
      if (signature === lastSignature) {
        return { plan, applied: false };
      }
      lastSignature = signature;
      applyPlan(root, plan);
      return { plan, applied: true };
    },
  };
}
