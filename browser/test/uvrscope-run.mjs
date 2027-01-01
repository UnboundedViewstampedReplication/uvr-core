/**
 * The UVRScope lane's command-line entry: registers only this ticket's
 * batteries, prints one line per test, and fails on the first summary
 * with failures — the same harness `test/run.mjs` drains, so this lane
 * and the merge cannot drift.
 */
import { registerUvrscopeTests } from "./register-uvrscope.mjs";
import { runAll } from "./harness.mjs";

registerUvrscopeTests();
const summary = await runAll();
for (const result of summary.results) {
  console.log(
    `${result.ok ? "pass" : "FAIL"} ${result.name}${result.ok ? "" : ` — ${result.error}`}`,
  );
}
console.log(`${summary.passed} passed, ${summary.failed} failed`);
if (summary.failed > 0) {
  throw new Error(`${summary.failed} uvrscope battery test(s) failed`);
}
