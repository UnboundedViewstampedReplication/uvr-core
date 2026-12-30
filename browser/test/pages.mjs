/**
 * The browser-only batteries: the junit table itself and the page's
 * fail-closed boot paths. They register only where there is a DOM; under
 * bun the registration module skips them.
 */
import { assert, assertEqual, assertRejects, test } from "./harness.mjs";
import { renderJUnitTable } from "./table.mjs";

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

  test("page.boot-provisions-hello", async () => {
    const { boot } = await import("../web/main.mjs");
    assert(typeof boot === "function", "main.mjs exports boot for the battery");
    const sink = document.createElement("p");
    await boot(sink);
    assertEqual(
      sink.textContent,
      "hello, 00000000000000000000000000000001",
      "boot renders the provisioned identity into the given target",
    );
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
