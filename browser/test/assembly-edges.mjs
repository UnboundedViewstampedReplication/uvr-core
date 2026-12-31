/**
 * The assembled cluster's verdict-state batteries (`browser/README.md`,
 * The pages), pinned observe-first from the probe
 * `.tmp/probe-page-laws.mjs` (tee `_67`): the two states the landed
 * assembly batteries do not pin — the run still holding work, and the
 * drained run that committed nothing past its genesis — reported by the
 * assembly's own `verdict()` over live state, as the analysis view reads
 * it.
 *
 * The landed `assembly.spontaneous-clients-drive-forward-progress` and
 * `assembly.drained-queue-with-work-reports-lockup` already pin
 * `converged` and `locked up — a bug` through the same real stack; this
 * file completes the four-state table without duplicating them.
 */
import { assembleCluster } from "../web/main.mjs";
import { uvrWasmBytes } from "./artifact.mjs";
import { runToQuiescence } from "./pump.mjs";
import { assert, assertEqual, test } from "./harness.mjs";

/**
 * A Web-Storage-shaped in-memory fake, the substrate the assembled run
 * writes through.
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
 * Registers the assembled-cluster's verdict edge batteries.
 *
 * @returns {void}
 */
export function registerAssemblyEdgesTests() {
  test("assembly.verdict-reports-still-running-and-committed-nothing", async () => {
    const bytes = await uvrWasmBytes();
    const assemblies = [];
    try {
      // Still running: a real assembled cluster holding scheduled work —
      // one tick per replica, drained, then one more record queued but
      // never dispatched. The queue's depth decides before anything else.
      const ticking = await assembleCluster({ bytes, storage: pageStorage(), runId: "verdict-live" });
      assemblies.push(ticking);
      const movement = () =>
        ticking.wrappers.reduce((sum, wrapper) => sum + wrapper.progress().revision, 0n);
      let last = movement();
      const { queue, wrappers } = ticking;
      for (let round = 1; round <= 3; round += 1) {
        for (const wrapper of wrappers) {
          queue.schedule({ kind: "tick", at: round * 10, wrapper }, round * 10);
        }
      }
      const outcome = await runToQuiescence({
        queue,
        handle: (event) => ticking.handle(event),
        progress: () => {
          const next = movement();
          const moved = next !== last;
          last = next;
          return moved;
        },
        eventCap: 512,
        stallThreshold: 64,
      });
      assertEqual(outcome.drained, true, "the tick script drained");
      queue.schedule({ kind: "tick", at: 100, wrapper: wrappers[0] }, 100);
      assert(queue.size > 0, "the run holds one undispatched record");
      assertEqual(
        ticking.verdict(),
        "still running",
        "a cluster holding queued work reports still running",
      );

      // Committed nothing: a fresh assembly, ticks only, no clients —
      // the run drains and every wrapper sits at its genesis frontier.
      const ticksOnly = await assembleCluster({ bytes, storage: pageStorage(), runId: "verdict-genesis" });
      assemblies.push(ticksOnly);
      const genesis = ticksOnly.genesisFrontiers();
      const { queue: genesisQueue, wrappers: tickWrappers } = ticksOnly;
      for (let round = 1; round <= 4; round += 1) {
        for (const wrapper of tickWrappers) {
          genesisQueue.schedule({ kind: "tick", at: round * 10, wrapper }, round * 10);
        }
      }
      let lastGenesis = tickWrappers.reduce((sum, wrapper) => sum + wrapper.progress().revision, 0n);
      const genesisOutcome = await runToQuiescence({
        queue: genesisQueue,
        handle: (event) => ticksOnly.handle(event),
        progress: () => {
          const next = tickWrappers.reduce((sum, wrapper) => sum + wrapper.progress().revision, 0n);
          const moved = next !== lastGenesis;
          lastGenesis = next;
          return moved;
        },
        eventCap: 512,
        stallThreshold: 64,
      });
      assertEqual(genesisOutcome.drained, true, "the ticks-only script drained");
      assertEqual(ticksOnly.outstandingCount(), 0, "no client operation was issued");
      const afterTicks = ticksOnly.appliedFrontiers();
      for (let index = 0; index < afterTicks.length; index += 1) {
        const before = genesis[index];
        const after = afterTicks[index];
        if (before === undefined || after === undefined) {
          throw new Error(`replica ${index} has a frontier`);
        }
        assertEqual(after, before, `ticks alone never advanced the applied frontier (${index})`);
      }
      assertEqual(
        ticksOnly.verdict(),
        "committed nothing",
        "a drained run at its genesis frontier reports committed nothing",
      );
    } finally {
      for (const assembly of assemblies) {
        assembly.free();
      }
    }
  });
}
