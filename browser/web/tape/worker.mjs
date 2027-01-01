/**
 * The Worker bootstrap (decision-log entry 24: slab generation runs in a
 * Web Worker from day one; entry 22: the Worker's `postMessage` frames
 * are the SAME JTD contract, validated both directions). One service per
 * worker: `tape_open` and `tape_next` frames arrive, `slab` and
 * `tape_refusal` frames leave, every one validated by the service on the
 * way through.
 *
 * THE COLD-BOOT LAW (ticket 1673): this module's evaluation must attach
 * the message handler BEFORE anything warms — it carries NO static
 * imports, because a handler sitting behind the whole engine graph is a
 * handler that can miss the frame: a `tape_open` posted at spawn is
 * dispatched as soon as the runtime can run a listener, and round 6
 * proved that posting into a warming worker loses the one open the page
 * never retries. The graph loads on demand BEHIND the attachment and the
 * first frame's `await` shares the warm-up promise, so the cold path
 * costs one small module fetch, not the world.
 *
 * The compiled core is fetched at the SITE ROOT: `fetchUvr`'s
 * `"wasm/uvr.wasm"` path is document-relative and would resolve against
 * this script (`/web/tape/`), so the worker anchors the same artifact at
 * the root with the same fail-closed contract — a file URL under bun, an
 * HTTP URL in the page lane.
 *
 * The substrate is in-memory: a Worker has no `localStorage` (entry
 * 24's world). The journals are the engine's observation channel, not
 * the tape's — every fact the tape carries is stamped at emission.
 */

/** @type {Promise<import("./backend.mjs").TapeBackend> | null} */
let servicePromise = null;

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

/**
 * The service, created once and shared by every frame — the universes
 * live behind the `run_id`s across messages. The engine graph arrives
 * through a DYNAMIC import so this script's own evaluation stays a
 * handful of declarations: the handler attaches first, the world warms
 * behind it, and the first frame's await joins the same promise.
 *
 * @returns {Promise<import("./backend.mjs").TapeBackend>}
 */
function service() {
  if (servicePromise === null) {
    servicePromise = (async () => {
      const { createTapeBackend } = await import("./backend.mjs");
      return createTapeBackend({ storage: memoryStorage(), fetchBytes: fetchCoreAtRoot });
    })();
  }
  return servicePromise;
}

/** THE ATTACHMENT: the first statement that can run once this script
 * parses — before any graph, any fetch, any await (the cold-boot law). */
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

// Warm the service the moment the handler is attached: the first
// frame's await lands on an already-running promise. The catch keeps an
// unwelcome cold failure from becoming an orphan rejection — the frames
// still hear it through `service()`'s own await.
void service().catch(() => {});
