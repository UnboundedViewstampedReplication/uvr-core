/**
 * The layout batteries: the scene geometry's laws, exhaustively over the
 * closed domain the page actually uses — three canvas sizes by three
 * heights by every cluster size one to five. Every layout must place
 * ordered, in-bounds, same-sized nodes, a client strictly left of the
 * cluster, the queue strip strictly above the ledger strip, and both below
 * every node's ring.
 */
import { assert, assertEqual, assertThrows, test } from "./harness.mjs";
import { computeScene, hitTestNode, ledgerSlotCentre } from "../layout.mjs";

test("layout.scene-is-ordered-and-in-bounds-across-the-closed-domain", () => {
  for (const width of [720, 960, 1280]) {
    for (const height of [480, 560, 640]) {
      for (const nodeCount of [1, 3, 5]) {
        const scene = computeScene({ width, height, nodeCount });
        assertEqual(scene.nodes.length, nodeCount, `one slot per node, ${width}x${height}x${nodeCount}`);

        // Nodes ordered strictly left to right, same radius, in bounds.
        for (let index = 1; index < nodeCount; index += 1) {
          const previous = scene.nodes[index - 1];
          const node = scene.nodes[index];
          assert(
            previous.x < node.x,
            `nodes ordered, ${width}x${height}x${nodeCount}, slot ${index}`,
          );
        }
        for (const node of scene.nodes) {
          assertEqual(node.r, scene.nodes[0].r, `same radius, ${width}x${height}x${nodeCount}`);
          assert(0 <= node.x - node.r && node.x + node.r <= width, `node x in bounds, ${width}x${height}x${nodeCount}`);
          assert(0 <= node.y - node.r && node.y + node.r <= height, `node y in bounds, ${width}x${height}x${nodeCount}`);
        }

        // The client sits strictly left of the first node's ring.
        const first = scene.nodes[0];
        assert(
          scene.client.x + 16 <= first.x - first.r,
          `client left of the cluster, ${width}x${height}x${nodeCount}`,
        );

        // Vertical order: cluster band, then the queue strip, then the ledger.
        for (const node of scene.nodes) {
          assert(
            node.y + node.r <= scene.queue.y,
            `ring above the queue strip, ${width}x${height}x${nodeCount}`,
          );
        }
        assert(
          scene.queue.y + scene.queue.h <= scene.ledger.y,
          `queue strip above the ledger, ${width}x${height}x${nodeCount}`,
        );
        assert(scene.ledger.y + scene.ledger.h <= height, `ledger in bounds, ${width}x${height}x${nodeCount}`);
        assert(scene.ledger.x >= 0 && scene.ledger.w <= width, `ledger x in bounds, ${width}x${height}x${nodeCount}`);
      }
    }
  }
});

test("layout.hit-test-finds-nearest-node-only-within-radius-and-pad", () => {
  const scene = computeScene({ width: 960, height: 560, nodeCount: 3 });

  for (let index = 0; index < scene.nodes.length; index += 1) {
    const node = scene.nodes[index];
    assertEqual(hitTestNode({ x: node.x, y: node.y }, scene.nodes, 0), index, `centre hit, node ${index}`);
    // Boundary: distance exactly r + pad is inside.
    assertEqual(
      hitTestNode({ x: node.x, y: node.y - (node.r + 4) }, scene.nodes, 4),
      index,
      `boundary hit, node ${index}`,
    );
    // Just outside: distance r + pad + epsilon is not.
    assertEqual(
      hitTestNode({ x: node.x, y: node.y - (node.r + 4.1) }, scene.nodes, 4),
      -1,
      `outside miss, node ${index}`,
    );
  }
  assertEqual(hitTestNode({ x: -1, y: -1 }, scene.nodes, 0), -1, "off-canvas miss");
});

test("layout.hit-test-resolves-ties-by-lower-index", () => {
  // Two nodes at the same distance: the lower slot index wins.
  const nodes = [
    { x: 100, y: 100, r: 20 },
    { x: 140, y: 100, r: 20 },
  ];
  assertEqual(hitTestNode({ x: 120, y: 100 }, nodes, 25), 0, "tie resolves to the lower index");
  assertEqual(hitTestNode({ x: 120, y: 200 }, nodes, 25), -1, "equidistant but out of range");
});

test("layout.ledger-slot-centres-are-monotone-and-bounded", () => {
  const scene = computeScene({ width: 960, height: 560, nodeCount: 3 });
  const capacity = Math.floor(scene.ledger.w / scene.ledger.slotW);
  assert(capacity >= 3, "the ledger fits at least three slots");

  let previous = scene.ledger.x;
  for (let index = 0; index < capacity; index += 1) {
    const centre = ledgerSlotCentre(scene.ledger, index);
    assert(previous < centre, `slot centres increase, slot ${index}`);
    assert(
      scene.ledger.x <= centre && centre <= scene.ledger.x + scene.ledger.w,
      `slot centre inside the strip, slot ${index}`,
    );
    previous = centre;
  }

  assertThrows(() => ledgerSlotCentre(scene.ledger, -1), "negative slot refused");
  assertThrows(() => ledgerSlotCentre(scene.ledger, capacity), "slot beyond capacity refused");
});

test("layout.refuses-impossible-inputs", () => {
  assertThrows(() => computeScene({ width: 0, height: 560, nodeCount: 3 }), "zero width refused");
  assertThrows(() => computeScene({ width: 960, height: 560, nodeCount: 0 }), "empty cluster refused");
  assertThrows(() => computeScene({ width: 960, height: 560, nodeCount: -2 }), "negative cluster refused");
});
