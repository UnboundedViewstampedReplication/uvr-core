/**
 * Scene geometry for the concept canvas: pure layout math, no canvas, no
 * time. The page calls `computeScene` when the canvas size or the cluster
 * size changes and draws from the returned rectangles. Everything here is
 * deterministic and side-effect free, so the batteries over `test/` can
 * walk the whole closed domain of sizes the page uses.
 */

/** Left and right page margin, in canvas units. */
const MARGIN = 48;

/** The gap between the client and the first node's ring. */
const CLIENT_GAP = 56;

/** One node's ring radius, in canvas units. */
const NODE_RADIUS = 30;

/** The height of the title band, in canvas units. */
const TITLE_HEIGHT = 56;

/** The heights and gaps of the two bottom strips, in canvas units. */
const LEDGER_HEIGHT = 64;
const QUEUE_HEIGHT = 56;
const STRIP_GAP = 16;

/** The width of one ledger slot, in canvas units. */
const SLOT_WIDTH = 46;

/** The distance from the title band's bottom to the cluster's centre line. */
const CLUSTER_DROP = 132;

/**
 * A scene rectangle: position and size on the canvas.
 *
 * @typedef {object} Rect
 * @property {number} x
 * @property {number} y
 * @property {number} w
 * @property {number} h
 */

/**
 * A ledger or queue strip: a Rect plus the slot width its cells use.
 *
 * @typedef {object} Strip
 * @property {number} x
 * @property {number} y
 * @property {number} w
 * @property {number} h
 * @property {number} slotW
 */

/**
 * A node slot: centre and ring radius.
 *
 * @typedef {object} NodeSlot
 * @property {number} x
 * @property {number} y
 * @property {number} r
 */

/**
 * The whole scene's geometry.
 *
 * @typedef {object} Scene
 * @property {NodeSlot[]} nodes
 * @property {{ x: number, y: number }} client
 * @property {Strip} ledger
 * @property {Strip} queue
 */

/**
 * Computes the scene geometry for one canvas of `width` by `height` with
 * `nodeCount` cluster nodes. The vertical order is fixed: title band, the
 * cluster band, the event-queue strip, the ledger strip. The client sits
 * left of the cluster row, at the same centre line.
 *
 * @param {{ width: number, height: number, nodeCount: number }} spec
 * @returns {Scene}
 * @throws {Error} on a non-positive width, a non-positive height, a
 *   cluster size below one, or a canvas too small to hold the fixed
 *   vertical order.
 */
export function computeScene({ width, height, nodeCount }) {
  if (!(Number.isFinite(width)) || width <= 0) {
    throw new Error("computeScene: width must be a positive finite number");
  }
  if (!(Number.isFinite(height)) || height <= 0) {
    throw new Error("computeScene: height must be a positive finite number");
  }
  if (!(Number.isInteger(nodeCount)) || nodeCount < 1) {
    throw new Error("computeScene: nodeCount must be a positive integer");
  }

  const usableWidth = width - 2 * MARGIN;
  if (usableWidth <= 0) {
    throw new Error("computeScene: canvas too narrow for the page margin");
  }

  const ledger = {
    x: MARGIN,
    y: height - 24 - LEDGER_HEIGHT,
    w: usableWidth,
    h: LEDGER_HEIGHT,
    slotW: SLOT_WIDTH,
  };
  const queue = {
    x: MARGIN,
    y: ledger.y - STRIP_GAP - QUEUE_HEIGHT,
    w: usableWidth,
    h: QUEUE_HEIGHT,
    slotW: SLOT_WIDTH,
  };
  if (queue.y - STRIP_GAP - NODE_RADIUS < TITLE_HEIGHT) {
    throw new Error("computeScene: canvas too small for the fixed vertical order");
  }

  const bandTop = TITLE_HEIGHT;
  const bandBottom = queue.y - STRIP_GAP;
  const centreY = Math.min((bandTop + bandBottom) / 2, bandTop + CLUSTER_DROP);
  const firstX = MARGIN + CLIENT_GAP + NODE_RADIUS;
  const span = usableWidth - CLIENT_GAP - 2 * NODE_RADIUS;
  if (span <= 0) {
    throw new Error("computeScene: canvas too narrow for the client gap");
  }

  /** @type {NodeSlot[]} */
  const nodes = [];
  for (let index = 0; index < nodeCount; index += 1) {
    const x = nodeCount === 1
      ? firstX + span / 2
      : firstX + (index / (nodeCount - 1)) * span;
    nodes.push({ x, y: centreY, r: NODE_RADIUS });
  }

  return {
    nodes,
    client: { x: MARGIN, y: centreY },
    ledger,
    queue,
  };
}

/**
 * Hit-tests a canvas point against the node slots. The nearest centre
 * wins, but only when the point lies within radius plus pad; a point out
 * of range of every node returns -1. Ties resolve to the lower slot index.
 *
 * @param {{ x: number, y: number }} point
 * @param {NodeSlot[]} nodes
 * @param {number} pad extra reach beyond the ring, in canvas units
 * @returns {number} the hit node's index, or -1
 */
export function hitTestNode(point, nodes, pad) {
  let best = -1;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (let index = 0; index < nodes.length; index += 1) {
    const dx = point.x - nodes[index].x;
    const dy = point.y - nodes[index].y;
    const distance = Math.hypot(dx, dy);
    if (distance <= nodes[index].r + pad && distance < bestDistance) {
      best = index;
      bestDistance = distance;
    }
  }
  return best;
}

/**
 * The centre x of one ledger slot. Slots pack from the strip's left edge,
 * each slot `slotW` wide; the centre of slot `index` is `slotW*(index+0.5)`
 * into the strip.
 *
 * @param {Strip} ledger
 * @param {number} index
 * @returns {number}
 * @throws {Error} when the index is out of the strip's capacity or not a
 *   non-negative integer, or the strip has no usable slot width.
 */
export function ledgerSlotCentre(ledger, index) {
  if (!(Number.isFinite(ledger.slotW)) || ledger.slotW <= 0) {
    throw new Error("ledgerSlotCentre: the strip has no usable slot width");
  }
  if (!(Number.isInteger(index)) || index < 0) {
    throw new Error("ledgerSlotCentre: index must be a non-negative integer");
  }
  const capacity = Math.floor(ledger.w / ledger.slotW);
  if (index >= capacity) {
    throw new Error(`ledgerSlotCentre: slot ${index} is beyond the strip's capacity (${capacity})`);
  }
  return ledger.x + ledger.slotW * (index + 0.5);
}

/**
 * The centre y of a strip's interior, for vertical labelling.
 *
 * @param {Strip} strip
 * @returns {number}
 */
export function stripCentreY(strip) {
  return strip.y + strip.h / 2;
}
