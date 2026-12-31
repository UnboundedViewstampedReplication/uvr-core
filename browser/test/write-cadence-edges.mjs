/**
 * The write cadence's edges (`browser/README.md`, Replicas), pinned
 * observe-first from probe `.tmp/probe-round7.mjs` (tees `_70`–`_76`):
 * the two halves of the cadence's contract that the landed
 * `write-cadence.bounded-writes-over-a-ten-thousand-event-run` battery
 * checks only at quiescence.
 *
 * `cadence.stored-equals-live-at-every-barrier` interleaves: after every
 * dispatched record of a mixed tick-and-client run, each wrapper that
 * has already persisted once holds stored ≡ live — the README's "after
 * every barrier" promise over the real assembly (a wrapper never
 * stepped legitimately has no stored copy yet).
 *
 * `cadence.journal-key-survives-ring-eviction` drives the page's real
 * ring caps: 600 rows past the 512-record cap per node through the
 * assembly's own row log, and the wrapper's bare write-through key
 * (three-part) survives every eviction with stored ≡ live intact — the
 * record classes and the journal key are separate namespaces.
 */
import { assembleCluster } from "../web/main.mjs";
import { uvrWasmBytes } from "./artifact.mjs";
import { assert, assertEqual, test } from "./harness.mjs";

/**
 * A Web-Storage-shaped in-memory fake with raw access, the assembled
 * run's substrate.
 *
 * @returns {import("../web/store.mjs").HostStorage & { raw: Map<string, string> }}
 */
function pageStorage() {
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
 * Hex-encodes bytes: the wrapper's storage form of a journal, as the
 * write-through writes it.
 *
 * @param {Uint8Array} bytes
 * @returns {string}
 */
function hexOf(bytes) {
  let text = "";
  for (const byte of bytes) {
    text += byte.toString(16).padStart(2, "0");
  }
  return text;
}

/**
 * Registers the write-cadence edge batteries.
 *
 * @returns {void}
 */
export function registerWriteCadenceEdgesTests() {
  test("cadence.stored-equals-live-at-every-barrier", async () => {
    const bytes = await uvrWasmBytes();
    const storage = pageStorage();
    const assembly = await assembleCluster({ bytes, storage, runId: "cadence-barriers" });
    try {
      const { queue, wrappers } = assembly;
      // A wrapper is written from its first stored copy onward: before
      // that, no stored copy is legitimate (nothing was persisted).
      const written = wrappers.map(() => false);
      for (let round = 1; round <= 40; round += 1) {
        for (const wrapper of wrappers) {
          queue.schedule({ kind: "tick", at: round * 10, wrapper }, round * 10);
        }
      }
      for (let client = 1; client <= 8; client += 1) {
        queue.schedule({ kind: "client", at: 500 + client, verb: "write" }, 500 + client);
      }
      let checks = 0;
      /** @type {string[]} */
      const divergences = [];
      while (queue.size > 0) {
        const popped = queue.popNext();
        if (popped === null) {
          continue;
        }
        assembly.handle(popped.event);
        checks += 1;
        for (let index = 0; index < wrappers.length; index += 1) {
          const wrapper = wrappers[index];
          const stored = storage.getItem(wrapper.journalKey());
          const live = hexOf(wrapper.journal());
          if (written[index] && stored !== live) {
            divergences.push(
              `${wrapper.host} after ${popped.event.kind} @ ${String(popped.event.at)}`,
            );
          }
          if (stored !== null && stored === live) {
            written[index] = true;
          }
        }
      }
      assert(checks >= 148, `the mixed run dispatched its records: ${checks}`);
      assert(
        written.every(Boolean),
        "every wrapper persisted at least once within the run",
      );
      assertEqual(
        divergences.length,
        0,
        `stored ≡ live after every barrier (${divergences.length} divergences: ${divergences[0] ?? "none"})`,
      );
    } finally {
      assembly.free();
    }
  });

  test("cadence.journal-key-survives-ring-eviction", async () => {
    const bytes = await uvrWasmBytes();
    const storage = pageStorage();
    const assembly = await assembleCluster({ bytes, storage, runId: "cadence-evict" });
    try {
      const { rowLog, wrappers } = assembly;
      // Real run pressure first: clients plus ticks, then the direct
      // row appends that force the row ring past its 512-record cap.
      const { queue } = assembly;
      for (let client = 1; client <= 20; client += 1) {
        queue.schedule({ kind: "client", at: client * 40, verb: "write" }, client * 40);
      }
      for (let round = 1; round <= 30; round += 1) {
        for (const wrapper of wrappers) {
          queue.schedule({ kind: "tick", at: round * 10, wrapper }, round * 10);
        }
      }
      while (queue.size > 0) {
        const popped = queue.popNext();
        if (popped === null) {
          continue;
        }
        assembly.handle(popped.event);
      }
      // 600 appends per node: the ring must evict (the cap is 512).
      for (const wrapper of wrappers) {
        for (let seq = 1; seq <= 600; seq += 1) {
          rowLog.append(wrapper.host, { kind: "tick", host: wrapper.host, at: seq });
        }
      }
      for (const wrapper of wrappers) {
        const readBack = rowLog.readAll(wrapper.host);
        assert(
          readBack.length <= 512,
          `the row ring evicted past its cap (${wrapper.host}): ${readBack.length} rows read back`,
        );
        const stored = storage.getItem(wrapper.journalKey());
        assert(stored !== null, `the wrapper's journal key survived the eviction (${wrapper.host})`);
        assertEqual(
          stored,
          hexOf(wrapper.journal()),
          `stored ≡ live through the eviction (${wrapper.host})`,
        );
      }
    } finally {
      assembly.free();
    }
  });
}
