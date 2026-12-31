/**
 * The Worker bootstrap (decision-log entry 24: slab generation runs in a
 * Web Worker from day one; entry 22: the Worker's `postMessage` frames
 * are the SAME JTD contract, validated both directions — so the render
 * loop never blocks). One service per worker: `tape_open` and
 * `tape_next` frames arrive, `slab` and `tape_refusal` frames leave,
 * every one of them validated by the service on the way through.
 *
 * The compiled core is fetched at the SITE ROOT: `fetchUvr`'s
 * `"wasm/uvr.wasm"` path is document-relative and would resolve against
 * THIS script (`/web/tape/`), so the worker anchors the same artifact at
 * the root with the same fail-closed contract — a file URL under bun, an
 * HTTP URL in the page lane.
 *
 * The substrate is in-memory: a Worker has no `localStorage` (entry 24's
 * world). The journals are the engine's observation channel, not the
 * tape's — every fact the tape carries is stamped at emission.
 */
import { createTapeBackend } from "./backend.mjs";

/**
 * An in-memory Web-Storage fake: the page's storage surface exactly as
 * `web/store.mjs` consumes it, without the page.
 *
 * @returns {import("../store.mjs").HostStorage}
 */
function memoryStorage() {
  /** @type {Map<string, string>} */
  const raw = new Map();
  return {
    get length() {
      return raw.size;
    },
    key: (index) => [...raw.keys()][index] ?? null,
    getItem: (key) => raw.get(key) ?? null,
    setItem: (key, value) => {
      raw.set(key, value);
    },
    removeItem: (key) => {
      raw.delete(key);
    },
  };
}

/**
 * The compiled core at the site root: `/web/tape/worker.mjs` two levels
 * below the artifact, so `../../wasm/uvr.wasm` is the same file the
 * page's `fetchUvr` names.
 *
 * @returns {Promise<Uint8Array<ArrayBuffer>>}
 */
async function fetchCoreAtRoot() {
  const response = await fetch(new URL("../../wasm/uvr.wasm", import.meta.url));
  if (!response.ok) {
    throw new Error(
      `browser/wasm/uvr.wasm is missing — run \`make wasm\` (HTTP ${response.status})`,
    );
  }
  return new Uint8Array(await response.arrayBuffer());
}

/** The one service behind this worker, created on the first frame. */
/** @type {Promise<import("./backend.mjs").TapeBackend> | null} */
let servicePromise = null;

/**
 * The service, created once and shared by every frame — the universes
 * live behind the `run_id`s across messages.
 *
 * @returns {Promise<import("./backend.mjs").TapeBackend>}
 */
function service() {
  if (servicePromise === null) {
    servicePromise = createTapeBackend({ storage: memoryStorage(), fetchBytes: fetchCoreAtRoot });
  }
  return servicePromise;
}

self.onmessage = async (event) => {
  /** @type {import("./backend.mjs").TapeResponse} */
  let response;
  try {
    const backend = await service();
    response = await backend.handle(event.data);
  } catch (fault) {
    // Fail closed and name: a fault inside the service still answers
    // with a refusal frame the contract accepts (entry 22).
    const reason = `tape_service: ${fault instanceof Error ? fault.message : String(fault)}`;
    response = { _type: "tape_refusal", run_id: "", reason };
  }
  self.postMessage(response);
};
