/**
 * The shared seam orchestration: the struct-in/struct-out step, the effect
 * drain, the refusal read and the observation reads over one checked
 * `{exports, handle}` pair. The middle module (`web/middle.mjs`) and the
 * test driver (`test/driver.mjs`) both sit on this boundary, so the
 * bookkeeping the boundary requires — every struct written and read by the
 * marshaller, every borrowed buffer released inside the call, every effect
 * taken and released exactly once — exists once, here. `web/` never imports
 * `test/`; `test/` imports this.
 */
import {
  LAYOUT,
  alloc,
  free,
  freeInput,
  readEffect,
  readId,
  readProgress,
  writeInput,
} from "./marshaller.mjs";

/**
 * One stamped-out replica at the seam: its checked exports and its handle.
 * The test driver's richer record (identity, driver tick, free) satisfies
 * this structurally.
 *
 * @typedef {object} SeamHandle
 * @property {import("./marshaller.mjs").UvrExports} exports
 * @property {number} handle
 */

/**
 * Steps one input into a replica: `uvr_replica_step`, with the borrowed
 * input released before the outcome code returns.
 *
 * @param {SeamHandle} seam
 * @param {import("./marshaller.mjs").InputSpec} spec
 * @returns {number}
 */
export function stepInput(seam, spec) {
  const input = writeInput(seam.exports, spec);
  try {
    return seam.exports.uvr_replica_step(seam.handle, input.structPtr);
  } finally {
    freeInput(seam.exports, input);
  }
}

/**
 * Drains every queued effect (`uvr_replica_next_effect` until NULL),
 * reading and copying each out of module memory and releasing the seam's
 * effect exactly once. The replica's effect queue is empty after the call.
 *
 * @param {SeamHandle} seam
 * @returns {import("./marshaller.mjs").CopiedEffect[]}
 */
export function drainEffects(seam) {
  /** @type {import("./marshaller.mjs").CopiedEffect[]} */
  const out = [];
  for (;;) {
    const effectPtr = seam.exports.uvr_replica_next_effect(seam.handle);
    if (effectPtr === 0) {
      return out;
    }
    out.push(readEffect(seam.exports, effectPtr));
  }
}

/**
 * Why the replica's most recent step refused (`uvr_replica_last_refusal`),
 * as text, released with `uvr_string_free` exactly once. Null when no step
 * has refused or the last step succeeded.
 *
 * @param {SeamHandle} seam
 * @returns {string | null}
 */
export function lastRefusalOf(seam) {
  const textPtr = seam.exports.uvr_replica_last_refusal(seam.handle);
  if (textPtr === 0) {
    return null;
  }
  try {
    const bytes = new Uint8Array(seam.exports.memory.buffer);
    let end = textPtr;
    while (bytes[end] !== 0) {
      end += 1;
    }
    return new TextDecoder().decode(bytes.slice(textPtr, end));
  } finally {
    seam.exports.uvr_string_free(textPtr);
  }
}

/**
 * The replica's packed journal (`uvr_replica_journal`): entries of a
 * big-endian u32 length followed by the entry's binary encoding. The bytes
 * are copied before the seam's buffer is released with `uvr_journal_free`.
 *
 * @param {SeamHandle} seam
 * @returns {Uint8Array}
 */
export function readJournal(seam) {
  const bytesPtr = seam.exports.uvr_replica_journal(seam.handle);
  try {
    if (bytesPtr === 0) {
      return new Uint8Array(0);
    }
    const view = new DataView(new Uint8Array(seam.exports.memory.buffer).buffer);
    const data = view.getUint32(bytesPtr, true);
    const length = view.getUint32(bytesPtr + 4, true);
    return length > 0
      ? new Uint8Array(seam.exports.memory.buffer).slice(data, data + length)
      : new Uint8Array(0);
  } finally {
    seam.exports.uvr_journal_free(bytesPtr);
  }
}

/**
 * The replica's current primary's identity (`uvr_replica_primary`, the
 * out-pointer convention of a struct returned by value).
 *
 * @param {SeamHandle} seam
 * @returns {bigint}
 */
export function readPrimaryOf(seam) {
  const outPtr = alloc(seam.exports, LAYOUT.CId.size);
  try {
    seam.exports.uvr_replica_primary(outPtr, seam.handle);
    return readId(new Uint8Array(seam.exports.memory.buffer), outPtr);
  } finally {
    free(seam.exports, outPtr, LAYOUT.CId.size);
  }
}

/**
 * The replica's full progress snapshot (`uvr_replica_progress`).
 *
 * @param {SeamHandle} seam
 * @returns {import("./marshaller.mjs").ProgressSnapshot}
 */
export function readProgressOf(seam) {
  return readProgress(seam.exports, seam.handle);
}
