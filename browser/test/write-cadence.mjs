/**
 * The write cadence (ticket 1622): the wrapper's per-step full-journal
 * rewrite is bounded without touching 1621's persist-before-release
 * barrier or 1619's ring. The cadence, as stated in
 * `browser/README.md` (Replicas): the wrapper's first WRITE_CADENCE_FLOOR
 * (eight) writes land unconditionally — the fresh-wrapper era of first
 * persistence and poison overwrite, where every existing count and fault
 * index pin lives — and from then on a write lands only when the packed
 * journal's bytes diverge from the stored copy. A skip means storage
 * already holds the live journal exactly, so the bound a long run must
 * obey is `floor + entry-appending publishes` per wrapper: the journal's
 * bytes change only when an entry appends (probe `.tmp/probe14.mjs`,
 * tee `_111`), and entries are what the run commits.
 *
 * The battery drives ~10,000 queue records through the assembled cluster
 * and asserts, per wrapper: the write count obeys that bound, and
 * stored ≡ live at quiescence (the replay and analysis law) — the two
 * halves of the cadence's contract.
 *
 * Plain assertions: the same module runs under bun and in the browser.
 */
import { SIM_CONFIG } from "../web/config.mjs";
import { assembleCluster } from "../web/main.mjs";
import { uvrWasmBytes } from "./artifact.mjs";
import { runToQuiescence } from "./pump.mjs";
import { journalEntryCount, toHex } from "./wrapper-driver.mjs";
import { assert, assertEqual, test } from "./harness.mjs";

const NS = SIM_CONFIG.runNamespace;

/**
 * The cadence's floor, as the README states it: the first writes per
 * wrapper are unconditional (`WRITE_CADENCE_FLOOR` in `web/middle.mjs`).
 */
const WRITE_CADENCE_FLOOR = 8;

/**
 * A recording Web-Storage fake counting writes to each wrapper's bare
 * write-through key (the three-part `uvr-sim:<run>:<host>` shape — record
 * keys carry four or five parts).
 *
 * @returns {import("../web/store.mjs").HostStorage & { writesOf: (key: string) => number }}
 */
function recordingStorage() {
  /** @type {Map<string, string>} */
  const raw = new Map();
  /** @type {Map<string, number>} */
  const writes = new Map();
  return {
    get length() {
      return raw.size;
    },
    key: (index) => [...raw.keys()][index] ?? null,
    getItem: (key) => raw.get(key) ?? null,
    setItem: (key, value) => {
      if (key.split(":").length === 3) {
        writes.set(key, (writes.get(key) ?? 0) + 1);
      }
      raw.set(key, value);
    },
    removeItem: (key) => {
      raw.delete(key);
    },
    writesOf: (key) => writes.get(key) ?? 0,
  };
}

/**
 * Registers the write-cadence batteries.
 *
 * @returns {void}
 */
export function registerWriteCadenceTests() {
  test("write-cadence.bounded-writes-over-a-ten-thousand-event-run", async () => {
    const bytes = await uvrWasmBytes();
    const storage = recordingStorage();
    const assembly = await assembleCluster({ bytes, storage, runId: "cadence" });
    try {
      const { queue, wrappers } = assembly;
      // ~10,000 queue records: three tick chains for 3,330 rounds plus
      // ten client broadcasts. The pump's default counts every pass as
      // movement, so no-op ticks never stall the drain.
      const ROUNDS = 3_330;
      for (let round = 1; round <= ROUNDS; round += 1) {
        for (const wrapper of wrappers) {
          const due = round * 10;
          queue.schedule({ kind: "tick", at: due, wrapper }, due);
        }
      }
      for (let client = 1; client <= 10; client += 1) {
        const due = client * 90;
        queue.schedule({ kind: "client", at: due, verb: "write" }, due);
      }
      const outcome = runToQuiescence({
        queue,
        handle: (event) => assembly.handle(event),
        eventCap: 10_500,
      });
      assertEqual(outcome.drained, true, "the long run drains inside its bounds");
      assertEqual(outcome.capped, false, "the event cap was not reached");
      assert(
        outcome.events >= 10_000,
        `the run is the long one: ${outcome.events} queue records handled`,
      );
      for (const wrapper of wrappers) {
        const key = wrapper.journalKey();
        const writes = storage.writesOf(key);
        const entries = journalEntryCount(wrapper.journal());
        assert(
          writes <= WRITE_CADENCE_FLOOR + entries,
          `the write count obeys the cadence (${wrapper.host}): ` +
            `${writes} writes <= floor ${WRITE_CADENCE_FLOOR} + ${entries} entries`,
        );
        assert(
          writes < outcome.events / 100,
          `a no-op publish rewrites nothing (${wrapper.host}): ${writes} writes over ${outcome.events} records`,
        );
        // Stored ≡ live at quiescence: the replay and analysis law holds
        // unconditionally under the cadence.
        assertEqual(
          storage.getItem(key),
          toHex(wrapper.journal()),
          `stored ≡ live at quiescence (${wrapper.host})`,
        );
      }
    } finally {
      assembly.free();
    }
  });
}
