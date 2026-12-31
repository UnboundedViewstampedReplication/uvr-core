/**
 * The page's laws (`browser/README.md`, The pages): the four-way analysis
 * verdict as a pure derivation over the queue, the outstanding client
 * operations and the replicas' frontiers (decision-log entries 5 and 6);
 * the `sim:command` alphabet as a closed, double-validated contract
 * (comment 2709: validated before dispatch and again before handling);
 * and the sibling page specification as an executable drift check — the
 * fetched `lin-kv.html` must carry the structure this specification pins,
 * or the battery fails.
 *
 * Plain assertions: the same module runs under bun and in the browser.
 */
import { deriveVerdict } from "../web/main.mjs";
import { parseCommand } from "../web/components/events.mjs";
import { assert, assertEqual, assertThrows, test } from "./harness.mjs";

/**
 * The sibling page specification, stated once here and mirrored in
 * `browser/README.md`'s page-spec section: the structure `lin-kv.html`
 * must carry.
 */
const PAGE_SPEC = Object.freeze({
  views: ["run", "cluster", "logs", "analysis"],
  commands: ["start", "pause", "step"],
  speeds: ["0.1", "0.25", "0.5", "1", "4"],
  components: [
    "sim-switcher",
    "sim-controls",
    "sim-status",
    "sim-cluster",
    "sim-replicas",
    "sim-log",
    "sim-analysis",
  ],
});

/**
 * Registers the page-law batteries.
 *
 * @returns {void}
 */
export function registerPageLawTests() {
  test("pagelaw.verdict-is-derived-from-queue-work-and-frontiers", () => {
    // A live queue means the run continues, whatever the frontiers say.
    assertEqual(
      deriveVerdict({ queueSize: 7, outstanding: 0, applied: [0n, 0n, 0n] }),
      "still running",
      "a held queue is still running",
    );
    // Drained with an operation outstanding: the progress law's bug
    // (decision-log entry 5 — "locked up — a bug").
    assertEqual(
      deriveVerdict({ queueSize: 0, outstanding: 2, applied: [4n, 4n, 4n] }),
      "locked up — a bug",
      "a drained queue with work outstanding is a lock-up",
    );
    // Drained with frontiers that disagree: synchronisation work remains
    // and nothing in the queue can ever move it — also a lock-up.
    assertEqual(
      deriveVerdict({ queueSize: 0, outstanding: 0, applied: [4n, 4n, 2n] }),
      "locked up — a bug",
      "a drained queue with disagreeing frontiers is a lock-up",
    );
    // Drained, agreed, past zero: the cluster converged.
    assertEqual(
      deriveVerdict({ queueSize: 0, outstanding: 0, applied: [4n, 4n, 4n] }),
      "converged",
      "a drained agreeing run has converged",
    );
    // Drained, agreed, at zero: nothing was ever committed.
    assertEqual(
      deriveVerdict({ queueSize: 0, outstanding: 0, applied: [0n, 0n, 0n] }),
      "committed nothing",
      "a drained run at zero committed nothing",
    );
    // One replica, the degenerate cluster, obeys the same table.
    assertEqual(
      deriveVerdict({ queueSize: 0, outstanding: 0, applied: [3n] }),
      "converged",
      "a single-node frontier agrees with itself",
    );
  });

  test("pagelaw.command-alphabet-is-closed-and-validated", () => {
    // Valid commands parse to a frozen plain object.
    const view = parseCommand({ command: "view", value: "logs" });
    assertEqual(view.command, "view", "the view command parses");
    assertEqual(view.value, "logs", "the view value parses");
    assert(Object.isFrozen(view), "the parsed command is frozen");
    assertEqual(parseCommand({ command: "start" }).value, null, "start carries no value");
    assertEqual(parseCommand({ command: "step" }).value, null, "step carries no value");
    assertEqual(
      parseCommand({ command: "step", value: null }).value,
      null,
      "step accepts the null shape its own dispatch manufactures",
    );
    for (const speed of [0.1, 0.25, 0.5, 1, 4]) {
      assertEqual(
        parseCommand({ command: "speed", value: speed }).value,
        speed,
        `speed ${speed} parses`,
      );
    }
    // The alphabet is closed: every refusal is named and fail-closed.
    const refused = (/** @type {unknown} */ detail) => {
      const message = assertThrows(
        () => parseCommand(detail),
        "an out-of-alphabet detail is refused",
      );
      assert(
        message.includes("sim:command"),
        `the refusal carries the namespace: ${message}`,
      );
    };
    refused(null);
    refused("start");
    refused(["start"]);
    refused({ command: "frobnicate" });
    refused({ command: "view", value: "nope" });
    refused({ command: "view" });
    refused({ command: "speed", value: 2 });
    refused({ command: "speed", value: 0.75 });
    refused({ command: "speed", value: "4" });
    refused({ command: "start", extra: true });
    refused({ command: "start", value: 1 });
    refused({ command: "step", value: 1 });
    refused({ command: "step", extra: true });
    // The double-validation round trip: what `dispatchCommand` sends is
    // what the handler parses — every command's parse of its own output
    // is idempotent, or the second validation refuses the first's result.
    for (const detail of [
      { command: "view", value: "logs" },
      { command: "start" },
      { command: "pause" },
      { command: "step" },
      { command: "speed", value: 4 },
    ]) {
      const once = parseCommand(detail);
      const twice = parseCommand(once);
      assertEqual(
        JSON.stringify(twice),
        JSON.stringify(once),
        `re-parsing ${JSON.stringify(detail)} is idempotent`,
      );
      assert(Object.isFrozen(twice), "the re-parsed command stays frozen");
    }
  });

  test("pagelaw.page-matches-its-spec", async () => {
    const response = await fetch(new URL("../lin-kv.html", import.meta.url));
    assert(response.ok, `lin-kv.html fetches (HTTP ${response.status})`);
    const html = await response.text();
    const occurrences = (/** @type {string} */ needle) => html.split(needle).length - 1;
    // One h1, landmarks, the skip link into main.
    assertEqual(occurrences("<h1"), 1, "the page has exactly one h1");
    assert(occurrences("<header") >= 1, "the page has a header landmark");
    assert(occurrences("<main") >= 1, "the page has a main landmark");
    assert(occurrences("<nav") >= 1, "the page has a nav landmark for the switcher");
    assert(html.includes('href="#main"'), "the page opens with a skip link into main");
    assert(html.includes('id="main"'), "main carries the skip link's target");
    // The four views: one section each and one switcher control each.
    for (const view of PAGE_SPEC.views) {
      assertEqual(
        occurrences(`id="view-${view}"`),
        1,
        `the ${view} view section exists exactly once`,
      );
      assertEqual(
        occurrences(`data-command="view" value="${view}"`),
        1,
        `the ${view} switcher control exists exactly once`,
      );
    }
    // The controls: start, pause and the closed speed set.
    for (const command of PAGE_SPEC.commands) {
      assert(
        occurrences(`data-command="${command}"`) >= 1,
        `the ${command} control exists`,
      );
    }
    for (const speed of PAGE_SPEC.speeds) {
      assert(
        occurrences(`value="${speed}"`) >= 1,
        `the speed ${speed} option exists`,
      );
    }
    // A polite live region, and the component set of the specification —
    // each present as a tag AND loaded as a module.
    assert(html.includes('aria-live="polite"'), "the page carries a polite live region");
    for (const component of PAGE_SPEC.components) {
      assert(html.includes(`<${component}`), `the page carries <${component}>`);
      assert(
        html.includes(`web/components/${component}.mjs`),
        `the page loads web/components/${component}.mjs`,
      );
    }
    // The page boots through web/main.mjs.
    assert(html.includes("web/main.mjs"), "the page loads web/main.mjs");
    // The page loads QUIET (decision-log entry 7's revision): the inline
    // bootstrap assembles the run but never launches it — the operator
    // presses run, so no `.start(` invocation ships in the page.
    assert(
      !/\.start\(/.test(html),
      "the shipped page's bootstrap never auto-starts the run",
    );
  });
}
