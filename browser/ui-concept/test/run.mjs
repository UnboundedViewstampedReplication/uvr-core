/**
 * The ui-concept battery runner: dependency-free, the same modules under
 * bun on the command line. Mirrors `browser/test/run.mjs` for the concept
 * directory. Exit code: zero green, one red.
 */
import "./layout.test.mjs";
import "./motion.test.mjs";
import "./scenario.test.mjs";
import { runAll } from "./harness.mjs";

const summary = await runAll();
for (const result of summary.results) {
  console.log(`${result.ok ? "ok  " : "FAIL"} ${result.name}${result.ok ? "" : ` — ${result.error}`}`);
}
console.log(`${summary.passed}/${summary.passed + summary.failed} passed`);
if (summary.failed > 0) {
  throw new Error(`${summary.failed} ui-concept battery test(s) failed`);
}
