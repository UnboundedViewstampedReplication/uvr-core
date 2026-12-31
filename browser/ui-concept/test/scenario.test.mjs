/**
 * The scenario-script batteries: the `(due, seq)` ordering law over the
 * expanded script, exhaustively over the closed domain — every permutation
 * of distinct due times for up to five steps must expand sorted, and equal
 * dues must drain in insertion order. Ties in the queue resolve by
 * insertion order, which is the demo's own queue law.
 */
import { assert, assertEqual, assertThrows, test } from "./harness.mjs";
import { expandScript, scriptSpan, SCENARIOS } from "../scenarios.mjs";

/**
 * The step vocabulary every canned scenario must speak. The expandScript
 * module carries the same list as its contract; restating it here is the
 * battery's teeth — a kind added to one only fails this battery loudly.
 *
 * @type {string[]}
 */
const KNOWN_KINDS = [
  "state",
  "extent",
  "tick",
  "msg",
  "sync",
  "client",
  "commit",
  "note",
];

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

test("scenario.script-expands-sorted-by-due-then-seq-across-the-closed-domain", () => {
  let orderings = 0;
  for (let count = 1; count <= 5; count += 1) {
    const dues = Array.from({ length: count }, (_, index) => (index + 2) * 100);
    const kinds = ["tick", "msg", "commit", "state", "note"];
    for (const order of permutations(dues)) {
      // The same dues repeat with `tie`: ties must resolve by insertion
      // order, so the expansion is stable whatever the script's author
      // wrote.
      for (let tie = 0; tie < 2; tie += 1) {
        const steps = order.map((due, position) => ({
          due: due + tie,
          kind: kinds[position % kinds.length],
        }));
        // Insert in a rotated order: insertion order and due order must be
        // independent.
        const rotated = [
          ...steps.slice(Math.floor(count / 2)),
          ...steps.slice(0, Math.floor(count / 2)),
        ];
        const expanded = expandScript(rotated);
        const dued = expanded.map((step) => step.due);
        const sorted = [...dues].sort((left, right) => left - right).map((due) => due + tie);
        assertEqual(dued.join(","), sorted.join(","), `orderings=${orderings}, rotated ${rotated.length}`);
        for (let position = 1; position < expanded.length; position += 1) {
          const a = expanded[position - 1];
          const b = expanded[position];
          assert(
            a.due < b.due || (a.due === b.due && a.seq < b.seq),
            `ties resolve by insertion, orderings=${orderings}`,
          );
        }
        orderings += 1;
      }
    }
  }
  assert(orderings >= 240, "the closed domain was walked");
});

test("scenario.script-span-is-the-last-due", () => {
  assertEqual(scriptSpan([]), 0, "an empty script spans nothing");
  assertEqual(
    scriptSpan([{ due: 100, kind: "tick" }, { due: 900, kind: "commit" }]),
    900,
    "the span carries the last due",
  );
});

test("scenario.refuses-steps-outside-the-vocabulary", () => {
  assertThrows(() => expandScript([{ due: 0, kind: "unknown" }]), "an unknown kind is refused");
  assertThrows(() => expandScript([{ due: -1, kind: "commit" }]), "a negative due is refused");
});

test("scenario.every-canned-scenario-expands-clean", () => {
  for (const [name, script] of Object.entries(SCENARIOS)) {
    const expanded = expandScript(script);
    assert(expanded.length >= 4, `${name} carries enough steps to teach`);
    let previous = -1;
    for (const step of expanded) {
      assert(step.due >= previous, `${name} expands sorted`);
      assert(KNOWN_KINDS.includes(step.kind), `${name} uses only the vocabulary`);
      previous = step.due;
    }
  }
});
