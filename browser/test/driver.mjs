/**
 * The seam driver: the test-side orchestration over the C ABI codecs in
 * `../web/marshaller.mjs` — stepping one input into a replica and draining
 * the effects it produced, the observation accessors, and the replica
 * stamp-out the assembled-run batteries provision from. The boundary's
 * bookkeeping itself lives once in `../web/seam.mjs` (shared with the
 * middle module); this driver composes it: every struct crossing the
 * boundary is written and read by the marshaller, every buffer the call
 * borrows is released inside that call, and every effect a step produces
 * is taken (and released) exactly once.
 */
import { loadUvr, provisionReplica } from "../web/replica.mjs";

export {
  drainEffects,
  lastRefusalOf,
  readJournal,
  readPrimaryOf,
  readProgressOf,
  stepInput,
} from "../web/seam.mjs";
import { drainEffects, stepInput } from "../web/seam.mjs";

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
