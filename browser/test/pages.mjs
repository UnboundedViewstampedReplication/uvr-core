/**
 * The browser-only batteries: the junit table itself, the page's
 * fail-closed boot paths, and the light-DOM components (they need a real
 * DOM: definition, the ring's vocabulary, and a click going out over the
 * validated `sim:command` bus). They register only where there is a DOM;
 * under bun the registration module skips them.
 */
import { assert, assertEqual, assertRejects, test } from "./harness.mjs";
import { renderJUnitTable } from "./table.mjs";
import { pageStorage } from "./wrapper-driver.mjs";

/** The seven light-DOM components the page is built from. */
const COMPONENTS = Object.freeze([
  "sim-switcher",
  "sim-controls",
  "sim-status",
  "sim-cluster",
  "sim-replicas",
  "sim-log",
  "sim-analysis",
]);

/**
 * Registers the browser-only batteries.
 *
 * @returns {void}
 */
export function registerPageTests() {
  test("table.one-row-per-scenario", () => {
    const table = document.createElement("table");
    renderJUnitTable(table, {
      results: [
        { name: "suite-one.case-a", ok: true, error: "", timeMs: 12.5 },
        { name: "suite-one.case-b", ok: false, error: "boom", timeMs: 3.25 },
        { name: "suite-two.case-c", ok: true, error: "", timeMs: 1.5 },
      ],
      passed: 2,
      failed: 1,
    });
    const headers = Array.from(table.querySelectorAll("thead th"), (th) =>
      th instanceof HTMLElement ? (th.textContent ?? "") : "",
    );
    assertEqual(
      headers.join(","),
      "suite,case,pass/fail,time",
      "the columns are suite, case, pass/fail and time",
    );
    const rows = table.querySelectorAll("tbody tr");
    assertEqual(rows.length, 3, "one row per fixed scenario");
    const cells = (/** @type {Element} */ row) =>
      Array.from(row.querySelectorAll("td"), (td) =>
        td instanceof HTMLElement ? (td.textContent ?? "") : "",
      );
    assertEqual(
      cells(/** @type {Element} */ (rows[0])).join(","),
      "suite-one,case-a,pass,12.50ms",
      "the first pass row reads back",
    );
    const failingRows = Array.from(rows).filter((row) =>
      (row.textContent ?? "").includes("FAIL"),
    );
    assertEqual(failingRows.length, 1, "the failing case is marked");
    assertEqual(
      cells(/** @type {Element} */ (failingRows[0])).join(","),
      "suite-one,case-b — boom,FAIL,3.25ms",
      "the failing row carries its error",
    );
  });

  test("page.components-define-and-render", async () => {
    // Every component module defines its element (the page's inline
    // bootstrap imports them the same way).
    for (const component of COMPONENTS) {
      await import(`../web/components/${component}.mjs`);
      assert(
        customElements.get(component) !== undefined,
        `${component} is defined`,
      );
    }
    // The ring's vocabulary: three plain circles, the leader double
    // ringed, an event pip per recent dispatch, roles in words.
    const cluster = /** @type {import("../web/components/sim-cluster.mjs").SimCluster} */ (
      /** @type {unknown} */ (document.createElement("sim-cluster"))
    );
    document.body.append(cluster);
    const nodes = [
      { label: "n1", host: "00000000000000000000000000000001", leader: true, applied: "4" },
      { label: "n2", host: "00000000000000000000000000000002", leader: false, applied: "4" },
      { label: "n3", host: "00000000000000000000000000000003", leader: false, applied: "4" },
    ];
    cluster.render({
      nodes,
      activity: [{ host: nodes[0].host, kind: "tick" }],
    });
    const svg = cluster.querySelector("svg");
    if (svg === null) {
      throw new Error("the ring renders an svg");
    }
    assertEqual(
      svg.querySelectorAll("circle:not(.pip)").length,
      4,
      "three node circles and the leader's inner ring",
    );
    assertEqual(svg.querySelectorAll("circle.pip").length, 1, "one pip for the recent dispatch");
    assert(
      (svg.getAttribute("aria-label") ?? "").includes("leader"),
      "the svg carries a text summary",
    );
    assert(cluster.textContent !== null && cluster.textContent.includes("n1 leader"), "roles are words");
    cluster.remove();
    // A click goes out through the validated bus: the dispatched detail
    // parsed (validation before dispatch), with the speed as a number.
    const controls = document.createElement("sim-controls");
    const speed = document.createElement("button");
    speed.setAttribute("data-command", "speed");
    speed.setAttribute("value", "4");
    controls.append(speed);
    document.body.append(controls);
    /** @type {unknown} */
    let seen = null;
    controls.addEventListener("sim:command", (event) => {
      seen = /** @type {CustomEvent} */ (event).detail;
    });
    speed.click();
    assertEqual(
      JSON.stringify(seen),
      JSON.stringify({ command: "speed", value: 4 }),
      "the click dispatched a parsed, frozen command",
    );
    controls.remove();
    // The status line renders text into the live region.
    const status = /** @type {import("../web/components/sim-status.mjs").SimStatus} */ (
      /** @type {unknown} */ (document.createElement("sim-status"))
    );
    status.render({ text: "running" });
    assertEqual(status.textContent, "running", "the status line renders");
  });

  test("page.components-dispatch-once-through-mount-move-unmount", () => {
    // The one-listener law of the event contract (ticket 1624): a
    // component wires ONE delegated listener while connected, removes it
    // on disconnect, and re-wires on reconnect — so a mount→move→click
    // cycle dispatches exactly one `sim:command` per click, and a click
    // while disconnected dispatches nothing.
    /** @type {[string, string, string][]} */
    const cases = [
      ["sim-switcher", "view", "logs"],
      ["sim-controls", "speed", "4"],
    ];
    for (const [tag, command, value] of cases) {
      const host = document.createElement(tag);
      const button = document.createElement("button");
      button.setAttribute("data-command", command);
      button.setAttribute("value", value);
      host.append(button);
      const dock = document.createElement("nav");
      document.body.append(dock);
      dock.append(host);
      let count = 0;
      host.addEventListener("sim:command", () => {
        count += 1;
      });
      button.click();
      assertEqual(count, 1, `the freshly mounted ${tag} dispatches once per click`);
      // A move: remove + reappend re-runs connectedCallback.
      host.remove();
      dock.append(host);
      const afterMove = count;
      button.click();
      assertEqual(
        count - afterMove,
        1,
        `after a move the ${tag} still dispatches exactly once per click`,
      );
      // Unmount: the listener is gone with the disconnect.
      host.remove();
      const whileDisconnected = count;
      button.click();
      assertEqual(
        count,
        whileDisconnected,
        `a disconnected ${tag} dispatches nothing`,
      );
      dock.remove();
    }
  });

  test("page.boot-assembles-without-starting", async () => {
    const { boot } = await import("../web/main.mjs");
    // The real page structure: the boot battery runs against the very
    // body lin-kv.html ships — every piece boot requires, minus only the
    // module script — so fixture and page cannot drift.
    const response = await fetch("../lin-kv.html");
    assert(response.ok, `lin-kv.html fetches (HTTP ${response.status})`);
    const parsed = new DOMParser().parseFromString(await response.text(), "text/html");
    const fixture = document.createElement("div");
    for (const child of Array.from(parsed.body.children)) {
      if (child.tagName === "SCRIPT") {
        continue;
      }
      fixture.appendChild(child);
    }
    document.body.append(fixture);
    // An in-memory substrate: the page's storage is injected, so this
    // battery writes nothing to the real localStorage.
    const storage = pageStorage();
    const controller = await boot(fixture, { storage, runId: "bootprobe" });
    try {
      assertEqual(controller.queueSize(), 0, "boot assembles without starting");
      assertEqual(
        controller.verdict(),
        "committed nothing",
        "a fresh run at its genesis frontier has committed nothing",
      );
      const status = fixture.querySelector("#status");
      const text = status === null ? "" : (status.textContent ?? "");
      assert(text.includes("assembled"), `the status line reports the assembly: ${text}`);
      assert(text.includes("committed nothing"), `the status line carries the verdict: ${text}`);
    } finally {
      controller.free();
      fixture.remove();
    }
  });

  test("page.controls-mark-the-active-speed", async () => {
    // The controls' documented contract: `render` keeps the speed
    // buttons' `aria-pressed` in step with the run — state in the
    // accessibility tree, never colour alone. A speed command must move
    // the mark to the commanded button (and only that button).
    const { boot } = await import("../web/main.mjs");
    const response = await fetch("../lin-kv.html");
    assert(response.ok, `lin-kv.html fetches (HTTP ${response.status})`);
    const parsed = new DOMParser().parseFromString(await response.text(), "text/html");
    const fixture = document.createElement("div");
    for (const child of Array.from(parsed.body.children)) {
      if (child.tagName === "SCRIPT") {
        continue;
      }
      fixture.appendChild(child);
    }
    document.body.append(fixture);
    const storage = pageStorage();
    const controller = await boot(fixture, { storage, runId: "speedmark" });
    try {
      const { dispatchCommand } = await import("../web/components/events.mjs");
      dispatchCommand(fixture, { command: "speed", value: 4 });
      const marked = Array.from(
        fixture.querySelectorAll('[data-command="speed"]'),
        (button) => (button instanceof HTMLButtonElement && button.getAttribute("aria-pressed") === "true" ? button.value : null),
      ).filter((value) => value !== null);
      assertEqual(marked.length, 1, "exactly one speed button is marked pressed");
      assertEqual(marked[0], "4", "the marked button is the run's active speed");
    } finally {
      controller.free();
      fixture.remove();
    }
  });

  test("page.boot-refuses-missing-target", async () => {
    const { boot } = await import("../web/main.mjs");
    assert(typeof boot === "function", "main.mjs exports boot for the battery");
    await assertRejects(
      () => boot(null),
      "boot without a status target is refused",
    );
  });
}
