/**
 * The storage seam's JSON-safe text forms (`browser/README.md`, the storage
 * seam): `hex32` for identities — a page address, a log key, a row field —
 * `toHex` for the packed journal's write-through form under the bare host
 * key, and `journalB64` for the checkpoint digest the journal record
 * carries. All pure, and identical under bun and the browser.
 */

/**
 * The 32-hex text of an identity: the page's address and the log's key.
 *
 * @param {number | bigint} value
 * @returns {string}
 */
export function hex32(value) {
  return BigInt(value).toString(16).padStart(32, "0");
}

/**
 * Hex-encodes bytes: the journal's storage form (JSON-safe, no ambient
 * API, identical under bun and the browser).
 *
 * @param {Uint8Array} bytes
 * @returns {string}
 */
export function toHex(bytes) {
  let text = "";
  for (const byte of bytes) {
    text += byte.toString(16).padStart(2, "0");
  }
  return text;
}

/**
 * The run's journals as base64 — the checkpoint digest, in chunks so no
 * call-site hits the engine's argument-count ceiling (`btoa` exists in
 * the page and in the batteries' browsers alike).
 *
 * @param {Uint8Array} bytes the journal bytes to encode
 * @returns {string} the base64 of the bytes
 */
export function journalB64(bytes) {
  let text = "";
  for (let index = 0; index < bytes.length; index += 0x8000) {
    const chunk = bytes.subarray(index, index + 0x8000);
    text += String.fromCharCode(...chunk);
  }
  return btoa(text);
}
