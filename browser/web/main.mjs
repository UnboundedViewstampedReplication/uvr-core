/**
 * The lin-kv page's entry: load the compiled core, fail closed on an ABI
 * layout mismatch, provision one replica through the C ABI seam, and render
 * the replica's own identity into the status region. The emulated host loop
 * arrives with the scheduler and the fictional network.
 */
import { checkLayout, readLayoutWords } from "./marshaller.mjs";
import { loadUvr, provisionReplica } from "./replica.mjs";

const found = document.querySelector("#status");
if (!(found instanceof HTMLElement)) {
  throw new Error("the page needs a #status live region");
}
/** The page's status live region (`aria-live="polite"`). */
const statusRegion = found;

/**
 * Renders one status line.
 *
 * @param {string} text
 * @returns {void}
 */
function render(text) {
  statusRegion.textContent = text;
}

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

async function boot() {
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

boot().catch((error) => {
  render(`refused: ${error instanceof Error ? error.message : String(error)}`);
});
