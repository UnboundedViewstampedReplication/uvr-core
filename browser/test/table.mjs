/**
 * The junit-style table renderer: one row per fixed scenario, columns suite,
 * case, pass/fail and time, printable from Chrome's print dialog. Consumed
 * by `browser-entry.mjs` and exercised by the browser batteries. The time
 * cell formats the case's `timeMs` as `${value.toFixed(2)}ms`.
 */

/** The table's fixed column names. */
const COLUMN_NAMES = ["suite", "case", "pass/fail", "time"];

/**
 * Renders the junit-style table into `root`.
 *
 * @param {HTMLElement} root
 * @param {import("./harness.mjs").RunSummary} summary
 * @returns {void}
 */
export function renderJUnitTable(root, summary) {
  root.textContent = "";
  const table = document.createElement("table");
  table.className = "junit";
  const head = document.createElement("thead");
  const headRow = document.createElement("tr");
  for (const name of COLUMN_NAMES) {
    const cell = document.createElement("th");
    cell.textContent = name;
    headRow.append(cell);
  }
  head.append(headRow);
  const body = document.createElement("tbody");
  for (const result of summary.results) {
    const row = document.createElement("tr");
    const suite = document.createElement("td");
    suite.textContent = result.name.split(".")[0];
    const caseCell = document.createElement("td");
    const caseName = result.name.slice(result.name.indexOf(".") + 1);
    caseCell.textContent = result.ok ? caseName : `${caseName} — ${result.error}`;
    const verdict = document.createElement("td");
    if (!result.ok) {
      verdict.className = "fail";
    }
    verdict.textContent = result.ok ? "pass" : "FAIL";
    const time = document.createElement("td");
    time.textContent = `${result.timeMs.toFixed(2)}ms`;
    row.append(suite, caseCell, verdict, time);
    body.append(row);
  }
  table.append(head, body);
  root.append(table);
}
