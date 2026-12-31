/**
 * The wrapper-level driver: the test-side glue between the middle module's
 * isolated wrappers and the assembled-run ring, and the shared helpers the
 * batteries otherwise re-state — the Web-Storage fake (`pageStorage`), the
 * journal's and identities' text forms (`hex32`, `toHex`, `journalB64`,
 * re-exported from `../web/bytes.mjs`) and the journal's length-prefixed
 * frame walk.
 * `stampedCluster` composes `stampOut` over `SIM_CONFIG.replicaCount` fresh
 * module instances — one isolated wrapper per replica, id 1..n over a
 * one-weight roster — and returns the wrappers with the journal substrate
 * they write through, so a battery can pin the assembled ring's
 * obligations.
 */
export { hex32, journalB64, toHex } from "../web/bytes.mjs";
import { SIM_CONFIG } from "../web/config.mjs";
import { inMemoryStore, stampOut } from "../web/middle.mjs";
import { createNetwork } from "../web/network.mjs";
import { loadUvr } from "../web/replica.mjs";

/**
 * A plain in-memory Web-Storage fake with direct access for third-party
 * tampering: the page's storage surface (`length`, `key`, `getItem`,
 * `setItem`, `removeItem`) exactly as `web/store.mjs` consumes it.
 *
 * @returns {import("../web/store.mjs").HostStorage & { raw: Map<string, string> }}
 */
export function pageStorage() {
  const raw = new Map();
  return {
    get length() {
      return raw.size;
    },
    key(index) {
      return [...raw.keys()][index] ?? null;
    },
    getItem(key) {
      return raw.get(key) ?? null;
    },
    setItem(key, value) {
      raw.set(key, value);
    },
    removeItem(key) {
      raw.delete(key);
    },
    raw,
  };
}

/**
 * The number of length-prefixed entries in the packed journal: the walk
 * of its exact tiling — big-endian u32 length, then that many bytes, to
 * the very end, no slack (the frame law `web/seam.mjs`'s `readJournal`
 * states). A malformed tiling is refused by name at the frame that breaks
 * it.
 *
 * @param {Uint8Array} bytes
 * @returns {number}
 */
export function journalEntryCount(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 0;
  let count = 0;
  while (offset < bytes.length) {
    if (offset + 4 > bytes.length) {
      throw new Error(`the journal frame runs past its end at ${offset}`);
    }
    const length = view.getUint32(offset, false);
    if (length < 1 || offset + 4 + length > bytes.length) {
      throw new Error(`the journal frame at ${offset} is malformed (${length})`);
    }
    offset += 4 + length;
    count += 1;
  }
  if (offset !== bytes.length) {
    throw new Error(`the journal tiling left slack: ${offset} != ${bytes.length}`);
  }
  return count;
}

/**
 * Whether the packed journal is an exact length-prefixed tiling
 * (`journalEntryCount`, whose named refusal reads as `false` here).
 *
 * @param {Uint8Array} bytes
 * @returns {boolean}
 */
export function journalParses(bytes) {
  try {
    journalEntryCount(bytes);
    return true;
  } catch {
    return false;
  }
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

/**
 * A mulberry32-seeded `Math.random`-shaped draw: deterministic in [0, 1),
 * the replay seed the network and any clock draw ride.
 *
 * @param {number} seed
 * @returns {() => number}
 */
export function seeded(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Composes the cluster with its fiction network: `size` wrappers on one
 * in-memory substrate plus one `createNetwork` over the seeded rng, so its
 * deliveryDelay draws are replayable. The wrappers come back in identity
 * order; `wrappers[0]` is the initial view's leader.
 *
 * @param {Uint8Array<ArrayBuffer>} bytes the compiled module bytes
 * @param {object} [spec]
 * @param {number} [spec.size] the cluster's size; defaults to the frozen config's count
 * @param {string} [spec.run] the run id inside the storage keys
 * @param {number} [spec.seed] the replay seed of the network's draws
 * @returns {Promise<StampedNetwork>}
 */
export async function stampedNetwork(bytes, spec = {}) {
  const stamped = await stampedCluster(bytes, { size: spec.size, run: spec.run ?? "default" });
  const network = createNetwork({ rng: seeded(spec.seed ?? 0) });
  return { wrappers: stamped.wrappers, store: stamped.store, network };
}

/**
 * One stamped cluster with its fiction network: the wrappers in identity
 * order, the journal substrate, and the seeded network the wire rides.
 *
 * @typedef {object} StampedNetwork
 * @property {import("../web/middle.mjs").ReplicaWrapper[]} wrappers
 * @property {import("../web/middle.mjs").HostStore} store
 * @property {import("../web/network.mjs").Network} network
 */
