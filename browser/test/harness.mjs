/**
 * The battery runner: dependency-free, the same module under bun on the
 * command line and in the browser through `unittests.html`. Tests register
 * with `test`, both runners drain with `runAll`, and the CLI entry turns a
 * failure into a nonzero exit.
 */

/**
 * One registered test.
 *
 * @typedef {object} RegisteredTest
 * @property {string} name
 * @property {() => (void | Promise<void>)} run
 */

/**
 * One test's verdict.
 *
 * @typedef {object} TestResult
 * @property {string} name
 * @property {boolean} ok
 * @property {string} error
 */

/**
 * The whole run's verdict.
 *
 * @typedef {object} RunSummary
 * @property {TestResult[]} results
 * @property {number} passed
 * @property {number} failed
 */

/** @type {RegisteredTest[]} */
const registered = [];

/**
 * Registers one test.
 *
 * @param {string} name
 * @param {() => (void | Promise<void>)} run
 * @returns {void}
 */
export function test(name, run) {
  registered.push({ name, run });
}

/**
 * Runs every registered test in registration order and collects the
 * verdicts. Nothing is thrown here: the CLI entry and the page decide how a
 * failure is reported.
 *
 * @returns {Promise<RunSummary>}
 */
export async function runAll() {
  /** @type {TestResult[]} */
  const results = [];
  for (const { name, run } of registered) {
    try {
      await run();
      results.push({ name, ok: true, error: "" });
    } catch (error) {
      results.push({
        name,
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
  const passed = results.filter((result) => result.ok).length;
  return { results, passed, failed: results.length - passed };
}

/**
 * Asserts a condition, naming what was expected when it does not hold.
 *
 * @param {unknown} condition
 * @param {string} message
 * @returns {void}
 */
export function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

/**
 * Asserts two values are strictly equal.
 *
 * @param {unknown} actual
 * @param {unknown} expected
 * @param {string} message
 * @returns {void}
 */
export function assertEqual(actual, expected, message) {
  if (!Object.is(actual, expected)) {
    throw new Error(`${message}: expected ${String(expected)}, got ${String(actual)}`);
  }
}
