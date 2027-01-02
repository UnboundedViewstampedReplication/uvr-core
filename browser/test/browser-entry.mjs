/**
 * The unittests page's entry: register every battery through the one
 * registration module, run them, and render the junit-style table. This
 * glue is a type-checked `.mjs` like every other module — the page carries
 * no inline script.
 */
import { runAll } from "./harness.mjs";
import { registerAll } from "./register.mjs";
import { renderJUnitTable } from "./table.mjs";
import { installPageErrorCapture, withPageErrors } from "./page-errors.mjs";

/** @type {string[]} */
const pageErrors = [];
installPageErrorCapture(window, (message) => {
  pageErrors.push(message);
});

await registerAll();
const summary = withPageErrors(await runAll(), pageErrors);

const resultsRoot = document.querySelector("#results");
if (!(resultsRoot instanceof HTMLElement)) {
  throw new Error("the page needs a #results element");
}
renderJUnitTable(resultsRoot, summary);

const summaryFound = document.querySelector("#summary");
if (summaryFound instanceof HTMLElement) {
  summaryFound.textContent = `${summary.passed} passed, ${summary.failed} failed`;
}
