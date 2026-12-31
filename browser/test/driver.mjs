/**
 * The seam driver: the test-side orchestration over the C ABI codecs in
 * `../web/marshaller.mjs` — stepping one input into a replica and draining
 * the effects it produced, the observation accessors, and the replica
 * stamp-out the assembled-run batteries provision from. Pure orchestration:
 * every struct crossing the boundary is written and read by the marshaller,
 * every buffer the call borrows is released inside that call, and every
 * effect a step produces is taken (and released) exactly once.
 */
import {
  LAYOUT,
  alloc,
  free,
  freeInput,
  readEffect,
  readProgress,
  readId,
  writeInput,
} from "../web/marshaller.mjs";
import { loadUvr, provisionReplica } from "../web/replica.mjs";

/**
 * One stamped-out replica: its checked exports, its handle, its identity as
 * a number, the driver's own logical tick counter, and its free.
 *
 * @typedef {object} SeamReplica
 * @property {import("../web/marshaller.mjs").UvrExports} exports
 * @property {number} handle
 * @property {number} id
 * @property {number} tick
 * @property {() => void} free
 */

/**
 * Steps one input into a replica: `uvr_replica_step`, with the borrowed
 * input released before the outcome code returns.
 *
 * @param {SeamReplica} replica
 * @param {import("../web/marshaller.mjs").InputSpec} spec
 * @returns {number}
 */
export function stepInput(replica, spec) {
  const input = writeInput(replica.exports, spec);
  try {
    return replica.exports.uvr_replica_step(replica.handle, input.structPtr);
  } finally {
    freeInput(replica.exports, input);
  }
}

/**
 * Drains every queued effect (`uvr_replica_next_effect` until NULL),
 * reading and copying each out of module memory and releasing the seam's
 * effect exactly once. The replica's effect queue is empty after the call.
 *
 * @param {SeamReplica} replica
 * @returns {import("../web/marshaller.mjs").CopiedEffect[]}
 */
export function drainEffects(replica) {
  /** @type {import("../web/marshaller.mjs").CopiedEffect[]} */
  const out = [];
  for (;;) {
    const effectPtr = replica.exports.uvr_replica_next_effect(replica.handle);
    if (effectPtr === 0) {
      return out;
    }
    out.push(readEffect(replica.exports, effectPtr));
  }
}

/**
 * Steps one input and drains the effects it produced, as one call.
 *
 * @param {SeamReplica} replica
 * @param {import("../web/marshaller.mjs").InputSpec} spec
 * @returns {{ code: number, effects: import("../web/marshaller.mjs").CopiedEffect[] }}
 */
export function stepAndDrain(replica, spec) {
  return { code: stepInput(replica, spec), effects: drainEffects(replica) };
}

/**
 * Why the replica's most recent step refused (`uvr_replica_last_refusal`),
 * as text, released with `uvr_string_free` exactly once. Null when no step
 * has refused or the last step succeeded.
 *
 * @param {SeamReplica} replica
 * @returns {string | null}
 */
export function lastRefusalOf(replica) {
  const textPtr = replica.exports.uvr_replica_last_refusal(replica.handle);
  if (textPtr === 0) {
    return null;
  }
  try {
    const bytes = new Uint8Array(replica.exports.memory.buffer);
    let end = textPtr;
    while (bytes[end] !== 0) {
      end += 1;
    }
    return new TextDecoder().decode(bytes.slice(textPtr, end));
  } finally {
    replica.exports.uvr_string_free(textPtr);
  }
}

/**
 * The replica's current primary's identity (`uvr_replica_primary`, the
 * out-pointer convention of a struct returned by value).
 *
 * @param {SeamReplica} replica
 * @returns {bigint}
 */
export function readPrimaryOf(replica) {
  const outPtr = alloc(replica.exports, LAYOUT.CId.size);
  try {
    replica.exports.uvr_replica_primary(outPtr, replica.handle);
    return readId(new Uint8Array(replica.exports.memory.buffer), outPtr);
  } finally {
    free(replica.exports, outPtr, LAYOUT.CId.size);
  }
}

/**
 * The replica's full progress snapshot (`uvr_replica_progress`).
 *
 * @param {SeamReplica} replica
 * @returns {import("../web/marshaller.mjs").ProgressSnapshot}
 */
export function readProgressOf(replica) {
  return readProgress(replica.exports, replica.handle);
}

/**
 * The replica's packed journal (`uvr_replica_journal`): entries of a
 * big-endian u32 length followed by the entry's binary encoding. The bytes
 * are copied before the seam's buffer is released with `uvr_journal_free`.
 *
 * @param {SeamReplica} replica
 * @returns {Uint8Array}
 */
export function readJournal(replica) {
  const bytesPtr = replica.exports.uvr_replica_journal(replica.handle);
  try {
    if (bytesPtr === 0) {
      return new Uint8Array(0);
    }
    const view = new DataView(new Uint8Array(replica.exports.memory.buffer).buffer);
    const data = view.getUint32(bytesPtr, true);
    const length = view.getUint32(bytesPtr + 4, true);
    return length > 0
      ? new Uint8Array(replica.exports.memory.buffer).slice(data, data + length)
      : new Uint8Array(0);
  } finally {
    replica.exports.uvr_journal_free(bytesPtr);
  }
}

/**
 * Stamps out `size` replicas: one fresh module instance per replica, each
 * provisioned with its identity `1..size` over a one-weight roster of
 * exactly those identities with the given primary timeout (ticks). The
 * leader of the initial view is the first positive-weight voter.
 *
 * @param {Uint8Array<ArrayBuffer>} bytes the compiled module bytes
 * @param {number} [size] the cluster's size
 * @param {number} [primaryTimeout] primary silence, in ticks, before a view change
 * @returns {Promise<SeamReplica[]>}
 */
export async function provisionCluster(bytes, size = 3, primaryTimeout = 25) {
  /** @type {{ system: number, node: number, weight: number }[]} */
  const roster = [];
  for (let index = 1; index <= size; index += 1) {
    roster.push({ system: index, node: index, weight: 1 });
  }
  /** @type {SeamReplica[]} */
  const cluster = [];
  for (let index = 1; index <= size; index += 1) {
    const runtime = await loadUvr(bytes);
    const replica = provisionReplica({
      module: runtime,
      own: index,
      roster,
      primaryTimeout,
    });
    cluster.push({
      exports: runtime.exports,
      handle: replica.handle,
      id: Number(replica.own),
      tick: 0,
      free: replica.free,
    });
  }
  return cluster;
}

/**
 * Releases every replica of a stamp-out (`uvr_replica_free` per handle;
 * it releases any effect the host has not drained).
 *
 * @param {SeamReplica[]} cluster
 * @returns {void}
 */
export function freeCluster(cluster) {
  for (const replica of cluster) {
    replica.free();
  }
}
