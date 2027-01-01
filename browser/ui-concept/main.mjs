/**
 * The concept page: a canvas that replays recorded choreographies of the
 * cluster's events, so the visual vocabulary can be judged before it is
 * folded into the live demonstration. Every drawn quantity is a function
 * of the logical clock alone — envelope positions interpolate their own
 * sent and arrive times, timeout rings drain toward their due times, the
 * ledger and the queue derive from the expanded script — which is why
 * pause, step and scrub are lossless.
 */
import { computeScene, ledgerSlotCentre, stripCentreY } from "./layout.mjs";
import { travelFraction, pointAlong, ringDrainFraction, formatLead } from "./motion.mjs";
import { SCENARIOS, expandScript, scriptSpan } from "./scenarios.mjs";

/**
 * @typedef {import("./scenarios.mjs").QueuedStep} QueuedStep
 */

const CANVAS_WIDTH = 960;
const CANVAS_HEIGHT = 500;
const HOST_LETTERS = ["A", "B", "C"];
const LEADER_HOST = "A";
const LEDGER_CAPACITY = 16;

/** The paper-and-ink palette; the accent marks what is in flight. */
const INK = "#23231d";
const FAINT = "#8f8d80";
const LINE = "#c9c7ba";
const ACCENT = "#1a56a0";
const FAULT = "#b03023";
const PAPER = "#f6f5f0";

const FONT_SMALL = "10px 'SF Mono', ui-monospace, Menlo, monospace";
const FONT_LABEL = "11px 'SF Mono', ui-monospace, Menlo, monospace";
const FONT_TITLE = "bold 13px 'SF Mono', ui-monospace, Menlo, monospace";

const SCENARIO_LABELS = /** @type {Record<string, string>} */ ({
  normal: "normal operation",
  failover: "leader failover",
  reincarnate: "crash-stop reincarnation",
  isolate: "isolate",
  accounting: "state sync accounting",
});

/**
 * The page's playback state. The logical clock is the only live variable;
 * everything else is derived each frame from the expanded queue.
 *
 * @typedef {object} Playback
 * @property {string} scenarioId
 * @property {QueuedStep[]} queue
 * @property {number} span
 * @property {number} logicalNow
 * @property {boolean} playing
 * @property {number} speed
 */

/**
 * The derived view the renderer draws. Persistent effects are folded in
 * arrival order; transient effects are collected as windows that straddle
 * the clock.
 *
 * @typedef {object} View
 * @property {Record<string, string>} roles
 * @property {Record<string, number>} extents
 * @property {number} commitIndex
 * @property {string} note
 * @property {QueuedStep[]} rings
 * @property {QueuedStep[]} inflight
 * @property {QueuedStep[]} upcoming
 */

/**
 * Folds the queue up to `logicalNow`: persistent steps apply in `(due,
 * seq)` order; transient steps (messages, syncs, client events) are kept
 * while their window straddles the clock; rings are kept while draining.
 *
 * @param {QueuedStep[]} queue
 * @param {number} logicalNow
 * @returns {View}
 */
function fold(queue, logicalNow) {
  /** @type {View} */
  const view = {
    roles: {},
    extents: {},
    commitIndex: 0,
    note: "",
    rings: [],
    inflight: [],
    upcoming: [],
  };
  for (const step of queue) {
    if (step.due <= logicalNow) {
      switch (step.kind) {
        case "state":
          if (step.host) {
            view.roles[step.host] = step.role ?? "follower";
            if (step.role === "reincarnating") {
              // Crash-stop: a reincarnating replica comes back with an
              // empty ledger; what it fetched appears only when the sync
              // lands.
              view.extents[step.host] = 0;
            }
          }
          break;
        case "extent":
          if (step.host && typeof step.index === "number") {
            view.extents[step.host] = step.index;
          }
          break;
        case "commit":
          if (typeof step.index === "number") {
            view.commitIndex = step.index;
          }
          break;
        case "note":
          view.note = step.text ?? "";
          break;
        default:
          break;
      }
    }
    // Transient windows: the event straddles the clock now. A client event
    // leaves at its due and lands at its arrive; a message or a sync runs
    // sent to arrive (the arrive time is the step's due); a tick drains
    // from due - arm to due.
    const start = step.kind === "client" ? step.due : (step.sent ?? (step.kind === "tick" ? step.due - (step.arm ?? 0) : step.due));
    const end = step.arrive ?? step.due;
    if (start <= logicalNow && logicalNow < end) {
      if (step.kind === "tick") {
        view.rings.push(step);
      } else if (step.kind === "msg" || step.kind === "sync" || step.kind === "client") {
        view.inflight.push(step);
      }
    }
    if (step.due > logicalNow) {
      view.upcoming.push(step);
    }
  }
  return view;
}

/**
 * The host slot's role label, drawn under the circle.
 *
 * @param {string} host
 * @param {Record<string, string>} roles
 * @returns {string}
 */
function roleLabel(host, roles) {
  const role = roles[host] ?? "follower";
  switch (role) {
    case "leader":
      return "leader";
    case "crashed":
      return "crashed";
    case "reincarnating":
      return "reincarnating";
    case "isolated":
      return "isolated";
    case "candidate":
      return "candidate";
    default:
      return "follower";
  }
}

/**
 * Hosts a message can travel between: a replica letter or "@" for the
 * client. The page resolves the letter (or the client) to its position;
 * unknown letters fall back to the cluster's leftmost slot so a script
 * typo cannot crash the canvas.
 *
 * @param {string} host
 * @param {ReturnType<typeof computeScene>} scene
 * @param {Record<string, string>} roles
 * @returns {{ x: number, y: number }}
 */
function hostPoint(host, scene, roles) {
  if (host === "@") {
    return scene.client;
  }
  const index = HOST_LETTERS.indexOf(host);
  if (index >= 0 && index < scene.nodes.length) {
    return { x: scene.nodes[index].x, y: scene.nodes[index].y };
  }
  // Whoever the current leader is, stand in for a script typo.
  const leaderHost = roles[LEADER_HOST] === "leader" ? LEADER_HOST : HOST_LETTERS[0];
  const fallbackIndex = Math.max(0, HOST_LETTERS.indexOf(leaderHost));
  return { x: scene.nodes[fallbackIndex].x, y: scene.nodes[fallbackIndex].y };
}

/**
 * Shrinks a centre-to-centre segment by an inset at each end, leaving the
 * rim-to-rim path the flight actually rides: an envelope must land ON the
 * target's ring, not disappear into its centre.
 *
 * @param {{ x: number, y: number }} from
 * @param {{ x: number, y: number }} to
 * @param {number} insetFrom distance to leave clear at the source
 * @param {number} insetTo distance to leave clear at the target
 * @returns {{ a: { x: number, y: number }, b: { x: number, y: number }, length: number }}
 */
function rimPath(from, to, insetFrom, insetTo) {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const length = Math.hypot(dx, dy) || 1;
  const ux = dx / length;
  const uy = dy / length;
  return {
    a: { x: from.x + ux * insetFrom, y: from.y + uy * insetFrom },
    b: { x: to.x - ux * insetTo, y: to.y - uy * insetTo },
    length: length - insetFrom - insetTo,
  };
}

/**
 * Draws one arrow along a prepared path at the given flight fraction, with
 * the given styling. The arrowhead grows at the travelling point, aimed
 * along the path; a ghost arrow is grey, dashed and crossed.
 *
 * @param {CanvasRenderingContext2D} ctx
 * @param {ReturnType<typeof rimPath>} path
 * @param {number} fraction
 * @param {{ colour?: string, ghost?: boolean, thick?: boolean, label?: string }} style
 * @returns {void}
 */
function drawArrow(ctx, path, fraction, style = {}) {
  const { a, b } = path;
  const head = pointAlong(a, b, fraction);
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const length = Math.hypot(dx, dy) || 1;
  const ux = dx / length;
  const uy = dy / length;
  const colour = style.ghost ? FAINT : (style.colour ?? ACCENT);

  ctx.save();
  ctx.strokeStyle = colour;
  ctx.fillStyle = colour;
  if (style.ghost) {
    ctx.lineWidth = 1.2;
    ctx.setLineDash([4, 3]);
  } else {
    ctx.lineWidth = 1.6;
  }

  {
    // The shaft trails behind the head; a message is a moving arrow, so
    // the shaft is long enough to read as travel, not as a tick mark.
    const shaft = Math.max(26, Math.min(path.length * 0.14, 64));
    const tail = {
      x: head.x - ux * shaft,
      y: head.y - uy * shaft,
    };
    ctx.beginPath();
    ctx.moveTo(tail.x, tail.y);
    ctx.lineTo(head.x, head.y);
    ctx.stroke();

    // The arrowhead: a small triangle pointing along the path.
    const size = 6;
    const wingX = -uy;
    const wingY = ux;
    ctx.beginPath();
    ctx.moveTo(head.x, head.y);
    ctx.lineTo(head.x - ux * size + wingX * size * 0.6, head.y - uy * size + wingY * size * 0.6);
    ctx.lineTo(head.x - ux * size - wingX * size * 0.6, head.y - uy * size - wingY * size * 0.6);
    ctx.closePath();
    ctx.fill();

    if (style.ghost) {
      // The cross ahead of the trail: the send happened, nobody received.
      const crossX = head.x - ux * (shaft * 0.5);
      const crossY = head.y - uy * (shaft * 0.5);
      const size = 5;
      ctx.strokeStyle = FAULT;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(crossX - size, crossY - size);
      ctx.lineTo(crossX + size, crossY + size);
      ctx.moveTo(crossX + size, crossY - size);
      ctx.lineTo(crossX - size, crossY + size);
      ctx.stroke();
    }

    if (style.label) {
      // Above the shaft: a label that sits on the shaft collides with it.
      const labelX = tail.x + uy * 12;
      const labelY = tail.y - ux * 12 - 6;
      ctx.font = FONT_SMALL;
      ctx.fillStyle = style.ghost ? FAULT : FAINT;
      ctx.textAlign = "center";
      ctx.fillText(style.label, labelX, labelY);
    }
  }
  ctx.restore();
}

/**
 * Splits "the account — 56%" into its two lines: the account above the
 * stream, the progress below it.
 *
 * @param {string} label
 * @returns {[string, string]} the account text and the progress text
 */
function splitLabel(label) {
  const marker = label.lastIndexOf(" — ");
  if (marker < 0) {
    return [label, ""];
  }
  return [label.slice(0, marker), label.slice(marker + 3)];
}

/**
 * Draws the cluster row: rings, letters, leader marking, state overlays,
 * timeout rings, per-host extent ticks.
 *
 * @param {CanvasRenderingContext2D} ctx
 * @param {ReturnType<typeof computeScene>} scene
 * @param {View} view
 * @param {number} logicalNow
 * @returns {void}
 */
function drawCluster(ctx, scene, view, logicalNow) {
  for (let index = 0; index < HOST_LETTERS.length; index += 1) {
    const host = HOST_LETTERS[index];
    if (!scene.nodes[index]) {
      continue;
    }
    const node = scene.nodes[index];
    const role = view.roles[host] ?? "follower";
    const crashed = role === "crashed";
    const dashed = role === "reincarnating";

    ctx.save();
    ctx.strokeStyle = crashed ? FAINT : INK;
    ctx.fillStyle = crashed ? FAINT : INK;
    ctx.lineWidth = role === "leader" ? 2.6 : 1.4;

    // The isolate box: reachability is what it takes away.
    if (role === "isolated") {
      ctx.strokeStyle = FAULT;
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 2]);
      ctx.strokeRect(node.x - node.r - 9, node.y - node.r - 9, 2 * (node.r + 9), 2 * (node.r + 9));
      ctx.setLineDash([]);
      ctx.strokeStyle = crashed ? FAINT : INK;
    }

    if (dashed) {
      ctx.setLineDash([4, 3]);
    }
    ctx.beginPath();
    ctx.arc(node.x, node.y, node.r, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);

    if (role === "leader") {
      // The leader's inner ring: the double ring is THE marker.
      ctx.lineWidth = role === "leader" ? 1.1 : 0;
      ctx.beginPath();
      ctx.arc(node.x, node.y, node.r - 6, 0, Math.PI * 2);
      ctx.stroke();
    }

    if (crashed) {
      const s = node.r * 0.62;
      ctx.strokeStyle = FAULT;
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.moveTo(node.x - s, node.y - s);
      ctx.lineTo(node.x + s, node.y + s);
      ctx.moveTo(node.x + s, node.y - s);
      ctx.lineTo(node.x - s, node.y + s);
      ctx.stroke();
    }

    ctx.font = "700 14px 'SF Mono', ui-monospace, Menlo, monospace";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(host, node.x, node.y - 2);
    ctx.restore();

    // Role caption under the ring.
    ctx.save();
    ctx.font = FONT_SMALL;
    ctx.fillStyle = crashed || dashed || role === "isolated" ? FAULT : (role === "leader" ? INK : FAINT);
    ctx.textAlign = "center";
    ctx.fillText(roleLabel(host, view.roles), node.x, node.y + node.r + 12);
    ctx.restore();

    // The host's own extent: a small gauge under the ring — one tick per
    // ledger record the replica holds, with the count spoken alongside.
    const extent = view.extents[host] ?? 0;
    const shown = Math.min(extent, 7);
    const gaugeY = node.y + node.r + 18;
    ctx.save();
    ctx.fillStyle = crashed || dashed ? FAINT : INK;
    // The hairline baseline keeps the ticks reading as a gauge, not dots.
    ctx.strokeStyle = LINE;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(node.x - 34, gaugeY + 6.5);
    ctx.lineTo(node.x + 34, gaugeY + 6.5);
    ctx.stroke();
    for (let tick = 0; tick < shown; tick += 1) {
      ctx.fillRect(node.x - 34 + tick * 5, gaugeY, 3.5, 6);
    }
    if (extent > shown) {
      ctx.font = FONT_SMALL;
      ctx.fillStyle = FAINT;
      ctx.textAlign = "left";
      ctx.fillText(`+${extent - shown}`, node.x + 6, gaugeY + 5);
    }
    ctx.font = FONT_SMALL;
    ctx.fillStyle = crashed || dashed ? FAINT : FAINT;
    ctx.textAlign = "center";
    ctx.fillText(`ledger ${extent}`, node.x, gaugeY + 14);
    ctx.restore();
  }

  // The draining rings: each armed timeout, drawn as an arc shortening
  // toward its due.
  for (const ring of view.rings) {
    const index = HOST_LETTERS.indexOf(ring.host ?? "");
    const node = scene.nodes[index];
    if (index < 0 || !node || (view.roles[ring.host ?? ""] ?? "") === "crashed") {
      continue;
    }
    // The emptying arc shortens toward its due; the remaining lead time
    // speaks alongside, so the decision approaching is legible twice.
    const fraction = ringDrainFraction(
      ring.due - (ring.arm ?? 0),
      ring.due,
      logicalNow,
    );
    const lead = formatLead(ring.due, logicalNow);
    ctx.save();
    ctx.strokeStyle = FAINT;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.arc(node.x, node.y, node.r + 9, -Math.PI / 2, -Math.PI / 2 + (1 - fraction) * Math.PI * 2);
    ctx.stroke();
    ctx.font = FONT_SMALL;
    ctx.fillStyle = FAINT;
    ctx.textAlign = "center";
    ctx.fillText(lead, node.x, node.y - node.r - 16);
    ctx.restore();
  }
}

/**
 * Draws the ledger strip: filled cells to the commit index, the commit
 * point outlined in the accent, the caption.
 *
 * @param {CanvasRenderingContext2D} ctx
 * @param {ReturnType<typeof computeScene>} scene
 * @param {View} view
 * @returns {void}
 */
function drawLedger(ctx, scene, view) {
  const { ledger } = scene;
  ctx.save();
  ctx.strokeStyle = LINE;
  ctx.lineWidth = 1;
  ctx.strokeRect(ledger.x, ledger.y, ledger.w, ledger.h);

  ctx.font = FONT_SMALL;
  ctx.fillStyle = FAINT;
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.fillText("ledger", ledger.x + 10, ledger.y + 12);

  const cellSize = 9;
  for (let index = 0; index < LEDGER_CAPACITY; index += 1) {
    const centre = ledgerSlotCentre(ledger, index);
    const y = ledger.y + 30;
    if (index < view.commitIndex) {
      ctx.fillStyle = INK;
      ctx.fillRect(centre - cellSize / 2, y, cellSize, cellSize);
    } else if (index === view.commitIndex) {
      // The commit point: the cell the quorum is working toward.
      ctx.strokeStyle = ACCENT;
      ctx.lineWidth = 1.4;
      ctx.strokeRect(centre - cellSize / 2, y, cellSize, cellSize);
    } else {
      ctx.strokeStyle = LINE;
      ctx.lineWidth = 1;
      ctx.strokeRect(centre - cellSize / 2, y, cellSize, cellSize);
    }
    if (index % 5 === 0) {
      ctx.fillStyle = FAINT;
      ctx.font = "9px 'SF Mono', ui-monospace, Menlo, monospace";
      ctx.fillText(String(index), centre, ledger.y + ledger.h - 10);
    }
  }

  ctx.fillStyle = view.commitIndex > 0 ? ACCENT : FAINT;
  ctx.font = FONT_SMALL;
  ctx.textAlign = "right";
  ctx.fillText(`commit point at ${view.commitIndex}`, ledger.x + ledger.w - 10, ledger.y + 12);
  ctx.restore();
}

/**
 * The compact label for one queued step, for the queue strip.
 *
 * @param {QueuedStep} step
 * @returns {string}
 */
function stepLabel(step) {
  switch (step.kind) {
    case "tick":
      return `tick ${step.host ?? ""}`;
    case "msg":
      return `msg ${step.from ?? ""}->${step.to ?? ""}`;
    case "client":
      return `client ${step.label ?? ""}`;
    case "commit":
      return `commit ${step.index ?? ""}`;
    case "state":
      return `${step.role ?? ""} ${step.host ?? ""}`;
    case "extent":
      return `extent ${step.host ?? ""} ${step.index ?? ""}`;
    case "sync":
      return `sync ${step.from ?? ""}->${step.to ?? ""}`;
    case "note":
      return "note";
    default:
      return step.kind;
  }
}

/**
 * Draws the queue strip: the next events, in `(due, seq)` order, each
 * speaking its own lead time.
 *
 * @param {CanvasRenderingContext2D} ctx
 * @param {ReturnType<typeof computeScene>} scene
 * @param {View} view
 * @param {number} logicalNow
 * @returns {void}
 */
function drawQueue(ctx, scene, view, logicalNow) {
  const { queue } = scene;
  ctx.save();
  ctx.strokeStyle = LINE;
  ctx.lineWidth = 1;
  ctx.strokeRect(queue.x, queue.y, queue.w, queue.h);

  ctx.font = FONT_SMALL;
  ctx.fillStyle = FAINT;
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.fillText("the queue — one global order, (due, seq)", queue.x + 10, queue.y + 11);

  const shown = view.upcoming.slice(0, 7);
  let cursor = queue.x + 78;
  for (const [position, step] of shown.entries()) {
    let text = stepLabel(step);
    const lead = formatLead(step.due, logicalNow);
    const chipTextWidth = ctx.measureText(text).width;
    const leadWidth = ctx.measureText(lead).width + 8;
    const chipWidth = chipTextWidth + 16;
    if (cursor + Math.min(chipWidth + leadWidth, 150) > queue.x + queue.w - 10) {
      break;
    }
    const chipY = queue.y + 28;
    const chipH = 18;
    if (position === 0) {
      // The head of the queue: filled, it is being handled this pass.
      ctx.fillStyle = INK;
      ctx.fillRect(cursor, chipY, chipWidth, chipH);
      ctx.fillStyle = PAPER;
      ctx.textAlign = "left";
      ctx.fillText(text, cursor + 6, chipY + chipH / 2);
    } else {
      ctx.strokeStyle = LINE;
      ctx.lineWidth = 1;
      ctx.strokeRect(cursor, chipY, chipWidth, chipH);
      ctx.fillStyle = FAINT;
      ctx.textAlign = "left";
      ctx.fillText(text, cursor + 6, chipY + chipH / 2);
    }
    ctx.fillStyle = position === 0 ? INK : FAINT;
    ctx.textAlign = "left";
    ctx.fillText(lead, cursor + chipWidth + 4, chipY + chipH / 2);
    cursor += chipWidth + leadWidth + 10;
  }
  ctx.restore();
}

/**
 * Draws the state-sync stream: a band arcing under the cluster row (the
 * row is collinear, so a straight band would ride through the middle
 * node), with the fetch's progress as a bright tracer and the account
 * spoken once above and below the arc's middle.
 *
 * @param {CanvasRenderingContext2D} ctx
 * @param {ReturnType<typeof rimPath>} rim
 * @param {number} fraction
 * @param {string} label e.g. "8 records · 96 KiB — 48%"
 * @returns {void}
 */
function drawSyncStream(ctx, rim, fraction, label) {
  const { a, b } = rim;
  const mid = {
    x: (a.x + b.x) / 2,
    y: Math.max(a.y, b.y) + 150,
  };
  /**
   * The point at parameter t on the dipping quadratic.
   *
   * @param {number} t
   * @returns {{ x: number, y: number }}
   */
  const at = (t) => {
    const mt = 1 - t;
    return {
      x: mt * mt * a.x + 2 * mt * t * mid.x + t * t * b.x,
      y: mt * mt * a.y + 2 * mt * t * mid.y + t * t * b.y,
    };
  };
  ctx.save();
  ctx.strokeStyle = "#a8bfd8";
  ctx.lineWidth = 5;
  ctx.setLineDash([12, 6]);
  ctx.beginPath();
  ctx.moveTo(a.x, a.y);
  ctx.quadraticCurveTo(mid.x, mid.y, b.x, b.y);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.strokeStyle = ACCENT;
  ctx.lineWidth = 5;
  const tracerFrom = at(Math.max(0, fraction - 0.08));
  const tracerTo = at(fraction);
  ctx.beginPath();
  ctx.moveTo(tracerFrom.x, tracerFrom.y);
  ctx.lineTo(tracerTo.x, tracerTo.y);
  ctx.stroke();
  const [account, percent] = splitLabel(label);
  // The account rides the empty sides of the arc: at the apex it would sit
  // on the middle node's gauge row.
  const accountPoint = at(0.32);
  const percentPoint = at(0.68);
  ctx.font = FONT_LABEL;
  ctx.fillStyle = ACCENT;
  ctx.textAlign = "center";
  ctx.fillText(account, accountPoint.x, accountPoint.y - 16);
  if (percent) {
    ctx.fillText(percent, percentPoint.x, percentPoint.y + 20);
  }
  ctx.restore();
}

/**
 * Draws the client square and, via the in-flight list, every travelling
 * event.
 *
 * @param {CanvasRenderingContext2D} ctx
 * @param {ReturnType<typeof computeScene>} scene
 * @param {View} view
 * @param {number} logicalNow
 * @returns {void}
 */
function drawEvents(ctx, scene, view, logicalNow) {
  ctx.save();
  const { client } = scene;
  const size = 18;
  ctx.fillStyle = INK;
  ctx.fillRect(client.x - size / 2, client.y - size / 2, size, size);
  ctx.font = FONT_SMALL;
  ctx.fillStyle = FAINT;
  ctx.textAlign = "center";
  ctx.fillText("client", client.x, client.y + size + 10);
  ctx.restore();

  for (const event of view.inflight) {
    const from = hostPoint(event.from ?? "@", scene, view.roles);
    const to = hostPoint(event.to ?? (view.roles[LEADER_HOST] === "leader" ? LEADER_HOST : HOST_LETTERS[0]), scene, view.roles);
    const start = event.kind === "client" ? event.due : (event.sent ?? event.due);
    const end = event.arrive ?? event.due;
    const fraction = travelFraction(start, end, logicalNow);

    if (event.kind === "client") {
      // The accent disc rides from the client square's rim to the target
      // ring's rim.
      const path = rimPath(from, to, 13, 34);
      const point = pointAlong(path.a, path.b, fraction);
      ctx.save();
      ctx.fillStyle = ACCENT;
      ctx.beginPath();
      ctx.arc(point.x, point.y, 9, 0, Math.PI * 2);
      ctx.fill();
      const tail = pointAlong(path.a, path.b, Math.max(0, fraction - 0.35));
      ctx.strokeStyle = ACCENT;
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(tail.x, tail.y);
      ctx.lineTo(point.x, point.y);
      ctx.stroke();
      ctx.font = FONT_LABEL;
      ctx.fillStyle = ACCENT;
      ctx.textAlign = "center";
      ctx.fillText(event.label ?? "", point.x, point.y - 18);
      ctx.restore();
    } else if (event.kind === "sync") {
      // The state-sync stream: a reincarnation's fetch, arcing under the
      // row with its account spoken along the arc.
      const rim = rimPath(from, to, 34, 36);
      drawSyncStream(ctx, rim, fraction, `${event.label ?? ""} — ${Math.round(fraction * 100)}%`);
    } else {
      const path = rimPath(from, to, 32, 34);
      drawArrow(ctx, path, fraction, {
        ghost: event.ghost === true,
        label: event.label ?? "",
      });
    }
  }
}

/**
 * Draws the title band: the scenario's name and watching instruction left,
 * the logical clock right.
 *
 * @param {CanvasRenderingContext2D} ctx
 * @param {Playback} playback
 * @param {View} view
 * @returns {void}
 */
function drawTitle(ctx, playback, view) {
  ctx.save();
  ctx.font = FONT_TITLE;
  ctx.fillStyle = INK;
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  ctx.fillText(`scenario — ${SCENARIO_LABELS[playback.scenarioId] ?? playback.scenarioId}`, 4, 6);
  ctx.fillStyle = INK;
  ctx.font = FONT_LABEL;
  ctx.fillText(view.note, 4, 26);
  ctx.fillStyle = FAINT;
  ctx.font = FONT_TITLE;
  ctx.textAlign = "right";
  ctx.fillText(`logical time   t = ${Math.round(playback.logicalNow)} ms`, CANVAS_WIDTH - 4, 8);
  ctx.strokeStyle = LINE;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(4, 46);
  ctx.lineTo(CANVAS_WIDTH - 4, 46);
  ctx.stroke();
  ctx.restore();
}

/**
 * The renderer: one frame from the derived view.
 *
 * @param {CanvasRenderingContext2D} ctx
 * @param {Playback} playback
 * @return {void}
 */
function render(ctx, playback) {
  const scene = computeScene({ width: CANVAS_WIDTH, height: CANVAS_HEIGHT, nodeCount: HOST_LETTERS.length });
  const view = fold(playback.queue, playback.logicalNow);

  ctx.save();
  ctx.fillStyle = PAPER;
  ctx.fillRect(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);
  drawTitle(ctx, playback, view);
  drawCluster(ctx, scene, view, playback.logicalNow);
  drawLedger(ctx, scene, view);
  drawQueue(ctx, scene, view, playback.logicalNow);
  drawEvents(ctx, scene, view, playback.logicalNow);
  ctx.restore();
}

/**
 * Demands a canvas's 2d context, fail-closed.
 *
 * @param {HTMLCanvasElement} canvas
 * @returns {CanvasRenderingContext2D}
 */
function require2d(canvas) {
  const context = canvas.getContext("2d");
  if (!context) {
    throw new Error("the concept page needs a 2d context");
  }
  return context;
}

/**
 * Demands an element of the given kind, fail-closed. The helper exists
 * because TypeScript's narrowing does not carry into closures: the handle
 * must be born with its exact type.
 *
 * @template {Element} T
 * @param {string} selector
 * @param {(element: Element) => element is T} guard
 * @param {string} what
 * @returns {T}
 */
function requireElement(selector, guard, what) {
  const element = document.querySelector(selector);
  if (!element || !guard(element)) {
    throw new Error(`the concept page needs ${what} (${selector})`);
  }
  return element;
}

/**
 * Boots the page: wires the controls, replays the scenario asked for,
 * animates the logical clock with requestAnimationFrame.
 *
 * @returns {void}
 */
function main() {
  const canvas = requireElement("canvas", (element) => element instanceof HTMLCanvasElement, "its canvas");
  const ctx = require2d(canvas);
  const scrubber = requireElement("#scrub", (element) => element instanceof HTMLInputElement, "its scrubber");
  const clockLine = requireElement("#clock", (element) => element instanceof HTMLElement, "its clock readout");
  const playButton = requireElement("#play", (element) => element instanceof HTMLButtonElement, "its play button");
  const speedSelect = requireElement("#speed", (element) => element instanceof HTMLSelectElement, "its speed select");

  // High-DPI: the canvas draws at device pixels, the layout stays logical.
  const dpr = window.devicePixelRatio || 1;
  canvas.width = CANVAS_WIDTH * dpr;
  canvas.height = CANVAS_HEIGHT * dpr;
  canvas.style.width = `${CANVAS_WIDTH}px`;
  canvas.style.height = `${CANVAS_HEIGHT}px`;
  ctx.scale(dpr, dpr);

  const params = new URLSearchParams(window.location.search);

  /** @type {Playback} */
  const playback = {
    scenarioId: params.get("scenario") ?? "normal",
    queue: [],
    span: 0,
    logicalNow: 0,
    playing: false,
    speed: Number(params.get("speed") ?? "1"),
  };
  if (!SCENARIOS[playback.scenarioId]) {
    playback.scenarioId = "normal";
  }

  /**
   * Loads a scenario from scratch: expand, reset the clock, refresh
   * controls. The scrubber's range is the script's span.
   *
   * @param {string} scenarioId
   * @returns {void}
   */
  function loadScenario(scenarioId) {
    playback.scenarioId = scenarioId;
    const script = SCENARIOS[scenarioId] ?? [];
    playback.queue = expandScript(script);
    playback.span = scriptSpan(script);
    scrubber.max = String(Math.max(playback.span, 1));
    playback.logicalNow = 0;
    playback.playing = params.get("pause") === "1" ? false : true;
    const url = params.get("t");
    if (url !== null) {
      const asked = Number(url);
      if (Number.isFinite(asked) && asked >= 0) {
        playback.logicalNow = Math.min(asked, playback.span);
      }
    }
    for (const button of document.querySelectorAll("#scenarios button")) {
      if (button instanceof HTMLButtonElement) {
        button.classList.toggle("active", button.dataset.scenario === scenarioId);
      }
    }
  }

  /**
   * Advances one frame: the wall time the harness gives becomes logical
   * time through the speed factor.
   *
   * @param {number} wall dt in wall ms
   * @returns {void}
   */
  function tick(wall) {
    if (playback.playing) {
      playback.logicalNow += wall * playback.speed;
      if (playback.logicalNow >= playback.span) {
        playback.logicalNow = playback.span;
        playback.playing = false;
      }
    }
    render(ctx, playback);
    clockLine.textContent = `t = ${Math.round(playback.logicalNow)} ms`;
    scrubber.value = String(Math.min(Math.round(playback.logicalNow), Number(scrubber.max)));
    playButton.textContent = playback.playing ? "⏸ pause" : "▶ play";
    window.requestAnimationFrame(tick);
  }

  scrubber.addEventListener("input", () => {
    playback.playing = false;
    playback.logicalNow = Number(scrubber.value);
  });
  playButton.addEventListener("click", () => {
    if (!playback.playing && playback.logicalNow >= playback.span) {
      playback.logicalNow = 0;
    }
    playback.playing = !playback.playing;
  });
  speedSelect.addEventListener("change", () => {
    playback.speed = Number(speedSelect.value);
  });
  document.querySelector("#step")?.addEventListener("click", () => {
    playback.playing = false;
    playback.logicalNow = Math.min(playback.logicalNow + 80, playback.span);
  });
  document.querySelector("#restart")?.addEventListener("click", () => {
    playback.logicalNow = 0;
    playback.playing = true;
  });
  document.querySelector("#speed")?.addEventListener("change", (event) => {
    if (event.target instanceof HTMLSelectElement) {
      playback.speed = Number(event.target.value);
    }
  });
  for (const button of document.querySelectorAll("#scenarios button")) {
    button.addEventListener("click", () => {
      if (button instanceof HTMLButtonElement && button.dataset.scenario) {
        loadScenario(button.dataset.scenario);
        window.history.replaceState(null, "", `?scenario=${button.dataset.scenario}`);
      }
    });
  }

  loadScenario(playback.scenarioId);
  window.requestAnimationFrame(tick);
}

main();
