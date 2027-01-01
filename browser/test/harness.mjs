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
 * One test's verdict. `timeMs` is the wall time the runner measured for the
 * case; a failing case is timed too.
 *
 * @typedef {object} TestResult
 * @property {string} name
 * @property {boolean} ok
 * @property {string} error
 * @property {number} timeMs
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
 * Runs the given tests in registration order and collects the verdicts.
 * Nothing is thrown here: the CLI entry, the page and the batteries decide
 * how a failure is reported.
 *
 * @param {RegisteredTest[]} tests
 * @returns {Promise<RunSummary>}
 */
export async function runRegistered(tests) {
  /** @type {TestResult[]} */
  const results = [];
  for (const { name, run } of tests) {
    const startedAt = performance.now();
    try {
      await run();
      results.push({ name, ok: true, error: "", timeMs: performance.now() - startedAt });
    } catch (error) {
      results.push({
        name,
        ok: false,
        error: error instanceof Error ? error.message : String(error),
        timeMs: performance.now() - startedAt,
      });
    }
  }
  const passed = results.filter((result) => result.ok).length;
  return { results, passed, failed: results.length - passed };
}

/**
 * Runs every registered test in registration order and collects the
 * verdicts. Nothing is thrown here: the CLI entry and the page decide how a
 * failure is reported.
 *
 * @returns {Promise<RunSummary>}
 */
export async function runAll() {
  return runRegistered(registered);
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

/**
 * Asserts the call throws and returns the thrown message for further
 * checking.
 *
 * @template R
 * @param {() => R} run
 * @param {string} message
 * @returns {string} the thrown error's message
 */
export function assertThrows(run, message) {
  let thrown;
  try {
    run();
  } catch (error) {
    thrown = error;
  }
  if (!(thrown instanceof Error)) {
    throw new Error(`${message}: expected the call to throw an Error`);
  }
  return thrown.message;
}

/**
 * Asserts the promise rejects and returns the thrown message for further
 * checking.
 *
 * @template R
 * @param {() => Promise<R>} run
 * @param {string} message
 * @returns {Promise<string>} the rejection's message
 */
export async function assertRejects(run, message) {
  let thrown;
  try {
    await run();
  } catch (error) {
    thrown = error;
  }
  if (!(thrown instanceof Error)) {
    throw new Error(`${message}: expected the promise to reject with an Error`);
  }
  return thrown.message;
}
