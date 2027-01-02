/**
 * Browser error capture for the diagnostic page. Errors outside an individual
 * battery become named failing rows, so a green table cannot hide a page
 * exception or an unhandled rejection.
 */

/**
 * Converts an unknown thrown value into a stable readable message.
 *
 * @param {unknown} value
 * @returns {string}
 */
export function errorText(value) {
  if (value instanceof Error) return value.message;
  return String(value);
}

/**
 * Installs browser error and unhandled-rejection capture on a target.
 *
 * @param {EventTarget} target
 * @param {(message: string) => void} onError
 * @returns {() => void} unsubscribe
 */
export function installPageErrorCapture(target, onError) {
  const onWindowError = (/** @type {Event} */ event) => {
    const errorEvent = /** @type {ErrorEvent} */ (event);
    onError(errorText(errorEvent.error ?? errorEvent.message));
  };
  const onUnhandledRejection = (/** @type {Event} */ event) => {
    const rejectionEvent = /** @type {PromiseRejectionEvent} */ (event);
    onError(errorText(rejectionEvent.reason));
  };
  target.addEventListener("error", onWindowError);
  target.addEventListener("unhandledrejection", onUnhandledRejection);
  return () => {
    target.removeEventListener("error", onWindowError);
    target.removeEventListener("unhandledrejection", onUnhandledRejection);
  };
}

/**
 * Builds the synthetic failing row for one captured page error.
 *
 * @param {string} message
 * @returns {import("./harness.mjs").TestResult}
 */
export function pageErrorResult(message) {
  return { name: `page-error: ${message}`, ok: false, error: message, timeMs: 0 };
}

/**
 * Adds captured page errors to a completed run without changing its passes.
 *
 * @param {import("./harness.mjs").RunSummary} summary
 * @param {readonly string[]} errors
 * @returns {import("./harness.mjs").RunSummary}
 */
export function withPageErrors(summary, errors) {
  const results = [...summary.results, ...errors.map((message) => pageErrorResult(message))];
  return { results, passed: summary.passed, failed: results.length - summary.passed };
}
