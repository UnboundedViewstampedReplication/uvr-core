/**
 * The lin-kv page's entry: load the compiled core, fail closed on an ABI
 * layout mismatch, provision one replica through the C ABI seam, and render
 * the replica's own identity into the status region. The emulated host loop
 * arrives with the scheduler and the fictional network.
 *
 * `boot` is exported so the unittests batteries can run the page's actual
 * boot against a status target of their own; a page importing this module
 * without a `#status` region does so cleanly, and boot refuses when it is
 * called without the target it needs.
 */
import { checkLayout, readLayoutWords } from "./marshaller.mjs";
import { loadUvr, provisionReplica } from "./replica.mjs";

/**
 * The identity's canonical text: a 128-bit big-endian integer as thirty-two
 * hex digits (`scripts/uvr_replica_ffi.py` renders it the same way).
 *
 * @param {bigint} identity
 * @returns {string}
 */
function hex32(identity) {
  return identity.toString(16).padStart(32, "0");
}

/**
 * The page's boot: load the compiled core, check the ABI layout, provision
 * the replica, and render its identity. The status target defaults to the
 * page's `#status` live region; a battery may pass its own target. It
 * refuses, with the target's absence named, when the target is missing.
 *
 * @param {Element | null} [statusTarget=document.querySelector("#status")]
 * @returns {Promise<void>}
 */
export async function boot(statusTarget = document.querySelector("#status")) {
  if (!(statusTarget instanceof HTMLElement)) {
    throw new Error("the page needs a #status live region");
  }
  const render = (/** @type {string} */ text) => {
    statusTarget.textContent = text;
  };

  const response = await fetch("wasm/uvr.wasm");
  if (!response.ok) {
    throw new Error(
      `browser/wasm/uvr.wasm is missing — run \`make wasm\` (HTTP ${response.status})`,
    );
  }
  const runtime = await loadUvr(await response.arrayBuffer());
  checkLayout(readLayoutWords(runtime.exports));
  const replica = provisionReplica({
    module: runtime,
    own: 1,
    roster: [{ system: 1, node: 1, weight: 1 }],
    primaryTimeout: 25,
  });
  render(`hello, ${hex32(replica.own)}`);
}

/** The page's status live region (`aria-live="polite"`), if the page has one. */
const statusRegion = document.querySelector("#status");

boot().catch((error) => {
  if (statusRegion instanceof HTMLElement) {
    statusRegion.textContent = `refused: ${error instanceof Error ? error.message : String(error)}`;
  }
});
