/**
 * The wrapper-level driver: the test-side glue between the middle module's
 * isolated wrappers and the assembled-run ring. `stampedCluster` composes
 * `stampOut` over `SIM_CONFIG.replicaCount` fresh module instances — one
 * isolated wrapper per replica, id 1..n over a one-weight roster — and
 * returns the wrappers with the journal substrate they write through, so a
 * battery can pin the assembled ring's obligations. `toHex` is the
 * journal's storage form (the hex encoding the wrapper writes), kept here
 * because the batteries compare stored bytes against live journals.
 */
import { SIM_CONFIG } from "../web/config.mjs";
import { stampOut } from "../web/middle.mjs";
import { loadUvr } from "../web/replica.mjs";

/**
 * Hex-encodes bytes: the wrapper's storage form of a journal.
 *
 * @param {Uint8Array} bytes the packed journal bytes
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
 * An in-memory substrate the cluster writes through, as the wrapper holds
 * the default it names none — the write-through law runs; nothing claims
 * durability (`browser/README.md`, the storage seam's honesty note).
 *
 * @returns {import("../web/middle.mjs").HostStore}
 */
function inMemoryStore() {
  const map = new Map();
  return {
    get: (key) => map.get(key) ?? null,
    set: (key, value) => {
      map.set(key, value);
    },
  };
}

/**
 * Stamps out `size` wrappers over one roster: `size` fresh instances of the
 * module, one isolated wrapper per replica with identity `1..size`, the
 * wrapper default timeout (`SIM_CONFIG.primaryTimeoutTicks × tickMeanMs`),
 * the given run id inside the storage key, and one substrate the cluster
 * writes through. The wrappers come back in identity order, so
 * `wrappers[0]` is the initial view's leader for a one-weight roster.
 *
 * @param {Uint8Array<ArrayBuffer>} bytes the compiled module bytes
 * @param {object} [spec]
 * @param {number} [spec.size] the cluster's size; defaults to the frozen config's count
 * @param {string} [spec.run] the run id inside the storage key
 * @returns {Promise<StampedCluster>} the wrappers in identity order and their shared substrate
 */
export async function stampedCluster(bytes, spec = {}) {
  const size = spec.size ?? SIM_CONFIG.replicaCount;
  const run = spec.run ?? "default";
  /** @type {import("../web/marshaller.mjs").MemberSpec[]} */
  const roster = [];
  for (let index = 1; index <= size; index += 1) {
    roster.push({ system: index, node: index, weight: 1 });
  }
  const store = inMemoryStore();
  /** @type {import("../web/middle.mjs").ReplicaWrapper[]} */
  const wrappers = [];
  for (let index = 1; index <= size; index += 1) {
    const runtime = await loadUvr(bytes);
    wrappers.push(stampOut({ module: runtime, own: index, roster, run, storage: store }));
  }
  return { wrappers, store };
}

/**
 * One stamped cluster: the isolated wrappers in identity order and the
 * journal substrate the cluster wrote through.
 *
 * @typedef {object} StampedCluster
 * @property {import("../web/middle.mjs").ReplicaWrapper[]} wrappers
 * @property {import("../web/middle.mjs").HostStore} store
 */
