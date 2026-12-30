/**
 * The compiled module bytes, fetched once and shared by every battery
 * module. One loader, one cache, exactly as the pages fetch the artifact; a
 * missing artifact is a hard failure naming `make wasm`.
 */

/** @type {Promise<Uint8Array<ArrayBuffer>> | undefined} */
let bytesPromise;

/**
 * The compiled module bytes: fetched once, exactly as the pages fetch them.
 *
 * @returns {Promise<Uint8Array<ArrayBuffer>>}
 */
export function uvrWasmBytes() {
  bytesPromise ??= fetchBytes();
  return bytesPromise;
}

/**
 * @returns {Promise<Uint8Array<ArrayBuffer>>}
 */
async function fetchBytes() {
  let response;
  try {
    response = await fetch(new URL("../wasm/uvr.wasm", import.meta.url));
  } catch (error) {
    throw new Error(
      `browser/wasm/uvr.wasm is missing — run \`make wasm\` (${String(error)})`,
    );
  }
  if (!response.ok) {
    throw new Error(
      `browser/wasm/uvr.wasm is missing — run \`make wasm\` (HTTP ${response.status})`,
    );
  }
  return new Uint8Array(await response.arrayBuffer());
}
