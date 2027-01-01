/**
 * The battery entry for the command line: registers every battery module,
 * prints one line per test, and exits nonzero when one fails. The browser
 * page reads the same `runAll` summary.
 */
import { registerAll } from "./register.mjs";
import { runAll } from "./harness.mjs";

await registerAll();
const summary = await runAll();
for (const result of summary.results) {
  console.log(
    `${result.ok ? "pass" : "FAIL"} ${result.name}${result.ok ? "" : ` — ${result.error}`}`,
  );
}
console.log(`${summary.passed} passed, ${summary.failed} failed`);
if (summary.failed > 0) {
  throw new Error(`${summary.failed} battery test(s) failed`);
}
