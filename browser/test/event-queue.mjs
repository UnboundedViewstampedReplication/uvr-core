/**
 * The event-queue batteries: the `(due, seq)` ordering law, exhaustively
 * over the closed domain — every permutation of distinct due times for up
 * to five events must drain sorted — plus equal dues draining in insertion
 * order, peek/size, and the same-pass rule a drain loop relies on: a
 * schedule during a drain lands in that pass if and only if it is due.
 * Plain assertions, so the same module runs under bun and in the browser.
 */
import { assert, assertEqual, test } from "./harness.mjs";
import { createEventQueue } from "../web/scheduler.mjs";

/**
 * Every ordering of `items`, by recursion: the closed domain the exhaustive
 * case iterates is small (at most 5! = 120 orderings), so no sampler is
 * needed.
 *
 * @param {number[]} items
 * @returns {number[][]}
 */
function permutations(items) {
  if (items.length <= 1) {
    return [items.slice()];
  }
  /** @type {number[][]} */
  const out = [];
  for (let index = 0; index < items.length; index += 1) {
    const rest = items.slice(0, index).concat(items.slice(index + 1));
    for (const perm of permutations(rest)) {
      out.push([items[index], ...perm]);
    }
  }
  return out;
}

/**
 * Registers the event-queue batteries.
 *
 * @returns {void}
 */
export function registerEventQueueTests() {
  test("event-queue.distinct-permutations-drain-sorted-up-to-five", () => {
    let orderings = 0;
    for (let n = 1; n <= 5; n += 1) {
      const dues = Array.from({ length: n }, (_, index) => (index + 1) * 10);
      for (const order of permutations(dues)) {
        const queue = createEventQueue();
        for (const due of order) {
          queue.schedule({ kind: String(due) }, due);
        }
        const drained = queue.popDue(Number.POSITIVE_INFINITY);
        const expected = [...order].sort((left, right) => left - right).join(",");
        assertEqual(
          drained.map((event) => event.kind).join(","),
          expected,
          `n=${n}, scheduled order ${order.join(",")}`,
        );
        assertEqual(queue.size, 0, `n=${n}, the queue emptied`);
        orderings += 1;
      }
    }
    assertEqual(orderings, 153, "every ordering of 1..5 due times was checked");
  });

  test("event-queue.equal-dues-drain-in-insertion-order", () => {
    const queue = createEventQueue();
    const plan = [10, 5, 5, 10, 5];
    for (const [index, due] of plan.entries()) {
      queue.schedule({ kind: `e${index}` }, due);
    }
    assertEqual(queue.size, 5, "all five are queued");
    assertEqual(queue.peek()?.due, 5, "the head is the earliest due time");
    const drained = queue.popDue(10);
    assertEqual(
      drained.map((event) => event.kind).join(","),
      "e1,e2,e4,e0,e3",
      "dues ascending, equal dues in seq (insertion) order",
    );
    assertEqual(queue.size, 0, "the queue emptied");
  });

  test("event-queue.peek-and-size-track-the-queue", () => {
    const queue = createEventQueue();
    assertEqual(queue.size, 0, "an empty queue reports zero");
    assertEqual(queue.peek(), null, "an empty queue has no head");
    queue.schedule({ kind: "solo" }, 42);
    assertEqual(queue.size, 1, "the schedule grows the queue");
    const head = queue.peek();
    assert(head !== null, "the head exists");
    assertEqual(head?.due, 42, "the head carries its due time");
    assertEqual(head?.event.kind, "solo", "the head carries its event");
    assertEqual(queue.popDue(41).length, 0, "a not-yet-due event drains nothing");
    assertEqual(queue.size, 1, "it stays queued");
    assertEqual(queue.popDue(42).length, 1, "at its due time it drains");
    assertEqual(queue.size, 0, "the queue emptied");
    assertEqual(queue.peek(), null, "and has no head again");
  });

  test("event-queue.schedule-during-a-drain-lands-in-the-same-pass-iff-due", () => {
    const queue = createEventQueue();
    queue.schedule({ kind: "root" }, 100);
    /** @type {string[]} */
    const seen = [];
    // The drain loop's contract, at the queue's own level: pop until a pop
    // comes back empty; whatever is due at `now` joins the pass.
    const drain = (/** @type {number} */ now) => {
      for (;;) {
        const batch = queue.popDue(now);
        if (batch.length === 0) {
          return;
        }
        for (const event of batch) {
          seen.push(event.kind);
          if (event.kind === "root") {
            queue.schedule({ kind: "due" }, 100);
            queue.schedule({ kind: "future" }, 200);
          }
        }
      }
    };
    drain(100);
    assertEqual(seen.join(","), "root,due", "the due schedule drains in the same pass");
    assertEqual(queue.size, 1, "the future event stays queued");
    drain(100);
    assertEqual(queue.size, 1, "still not due at 100");
    drain(200);
    assertEqual(seen.join(","), "root,due,future", "it drains once due");
    assertEqual(queue.size, 0, "the queue emptied");
  });
}
