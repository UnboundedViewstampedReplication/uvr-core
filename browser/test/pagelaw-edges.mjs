/**
 * The page laws' edges (`browser/README.md`, The pages), pinned
 * observe-first from the probe `.tmp/probe-page-laws.mjs` (tee `_67`):
 * the verdict's boundary cases beyond the landed table, and the
 * `sim:command` contract proven from OUTSIDE the component — a refusal
 * dispatches nothing, and every dispatched detail re-validates at the
 * point of use.
 *
 * `pagelaw.verdict-boundaries-beyond-the-table` extends the landed
 * `pagelaw.verdict-is-derived-from-queue-work-and-frontiers` with the
 * cases its table does not name: the queue's precedence over outstanding
 * work, the empty-cluster edge, divergence exactly one step past a
 * non-zero genesis, agreement at a non-zero genesis (a restored,
 * un-started run — committed nothing), and the crafted below-genesis
 * input that reads as converged (agreeing and unlike the genesis mark —
 * unreachable for a real assembly, whose genesis is its own frontiers).
 *
 * `pagelaw.command-bus-dispatches-validated-and-refuses-silent` takes the
 * double-validation law through an actual `EventTarget`: an out-of-alphabet
 * detail throws by name BEFORE the CustomEvent leaves (the counting
 * listener hears nothing), and the parsed detail that crosses the bus is
 * exactly what the handler's second validation accepts — start and pause
 * as the null-value shape, the view and speeds as their closed values.
 */
import { deriveVerdict } from "../web/main.mjs";
import { SIM_COMMAND, dispatchCommand, parseCommand } from "../web/components/events.mjs";
import { assert, assertEqual, assertThrows, test } from "./harness.mjs";

/**
 * Registers the page laws' edge batteries.
 *
 * @returns {void}
 */
export function registerPageLawEdgesTests() {
  test("pagelaw.verdict-boundaries-beyond-the-table", () => {
    // The queue's precedence: work pending beats an outstanding count.
    assertEqual(
      deriveVerdict({ queueSize: 7, outstanding: 2, applied: [0n, 0n, 0n] }),
      "still running",
      "queued work decides before the outstanding count",
    );
    // The empty-cluster edge: no replicas at all, nothing owed.
    assertEqual(
      deriveVerdict({ queueSize: 0, outstanding: 0, applied: [] }),
      "committed nothing",
      "an empty applied table with nothing owed has committed nothing",
    );
    // Divergence exactly one step past a non-zero genesis is a lock-up:
    // the frontiers disagree, whatever the genesis says.
    assertEqual(
      deriveVerdict({ queueSize: 0, outstanding: 0, applied: [6n, 6n, 5n], genesis: [5n, 5n, 5n] }),
      "locked up — a bug",
      "one replica one step past the rest is a lock-up",
    );
    // Agreement exactly at a non-zero genesis: a restored, un-started
    // run has committed nothing beyond where it stood.
    assertEqual(
      deriveVerdict({ queueSize: 0, outstanding: 0, applied: [5n, 5n, 5n], genesis: [5n, 5n, 5n] }),
      "committed nothing",
      "a restored run agreeing at its genesis has committed nothing",
    );
    // One at the genesis mark, one behind it: the disagreement decides.
    assertEqual(
      deriveVerdict({ queueSize: 0, outstanding: 0, applied: [5n, 5n, 2n], genesis: [5n, 5n, 5n] }),
      "locked up — a bug",
      "a mixed at/behind genesis table is a lock-up",
    );
    // The crafted below-genesis input reads as converged: agreeing and
    // unlike the genesis mark, whichever side of it the numbers sit. A
    // real assembly cannot produce this (its genesis is its own
    // frontiers); the derivation is honest over the facts it is given.
    assertEqual(
      deriveVerdict({ queueSize: 0, outstanding: 0, applied: [2n, 2n, 2n], genesis: [5n, 5n, 5n] }),
      "converged",
      "an agreeing below-genesis input reads converged — the derivation trusts its facts",
    );
  });

  test("pagelaw.command-bus-dispatches-validated-and-refuses-silent", () => {
    const target = new EventTarget();
    /** @type {string[]} */
    const heard = [];
    target.addEventListener(SIM_COMMAND, (event) => {
      const custom = /** @type {CustomEvent} */ (event);
      // The handler's second validation: what crosses the bus parses
      // again, frozen, before anything is served.
      const secondParse = parseCommand(custom.detail);
      assert(Object.isFrozen(secondParse), "the crossing re-validates to a frozen command");
      heard.push(`${secondParse.command}:${String(secondParse.value)}`);
    });

    // Valid dispatches: the detail dispatched is the parse of the detail
    // given, and the handler's re-parse accepts it, shape for shape. The
    // bare start carries an explicit null the first parse manufactures;
    // the pause's explicit null survives both.
    const start = dispatchCommand(target, { command: "start" });
    assertEqual(start.value, null, "the bare start crosses as the null-value shape");
    const paused = dispatchCommand(target, { command: "pause", value: null });
    assertEqual(paused.value, null, "the explicit-null pause crosses as the null-value shape");
    const view = dispatchCommand(target, { command: "view", value: "analysis" });
    assertEqual(view.value, "analysis", "the view command crosses with its closed value");
    const speed = dispatchCommand(target, { command: "speed", value: 0.5 });
    assertEqual(speed.value, 0.5, "the speed crosses as its closed value");
    assertEqual(heard.length, 4, "exactly the four valid dispatches were heard");
    assertEqual(
      heard.join(" | "),
      "start:null | pause:null | view:analysis | speed:0.5",
      "every crossing re-validated to its own command",
    );
    // The refusal: out-of-alphabet detail throws by name and dispatches
    // NOTHING — the counting listener heard every valid crossing, and a
    // refusal between them adds none.
    const refusal = assertThrows(
      () => dispatchCommand(target, { command: "speed", value: 999 }),
      "an out-of-alphabet dispatch is refused",
    );
    assert(
      refusal.includes("sim:command refused"),
      `the refusal carries the namespace: ${refusal}`,
    );
    assertEqual(heard.length, 4, "the refused dispatch was silent");
  });
}
