/**
 * The one registration module: every battery module registers through
 * `registerAll`, consumed by both `test/run.mjs` (the bun lane) and
 * `test/browser-entry.mjs` (the in-browser lane), so the two runners cannot
 * drift.
 */
import { registerClusterRunTests } from "./cluster-run.mjs";
import { registerClusterMiddleTests } from "./cluster-middle.mjs";
import { registerClusterNetworkTests } from "./cluster-network.mjs";
import { registerClusterJournalTests } from "./cluster-journal.mjs";
import { registerContractsTests } from "./contracts.mjs";
import { registerContractsEdgesTests } from "./contracts-edges.mjs";
import { registerEventQueueTests } from "./event-queue.mjs";
import { registerManifestTests } from "./manifest.mjs";
import { registerMarshallerTests } from "./marshaller.mjs";
import { registerMiddleTests } from "./middle.mjs";
import { registerMiddleEdgesTests } from "./middle-edges.mjs";
import { registerMiddleStrandTests } from "./middle-strand.mjs";
import { registerNetworkTests } from "./network.mjs";
import { registerRefusalTests } from "./refusals.mjs";
import { registerSchedulerTests } from "./scheduler.mjs";
import { registerScenarioTests } from "./scenarios.mjs";
import { registerSeamDriverTests } from "./seam-driver.mjs";
import { registerStoreTests } from "./store.mjs";
import { registerStoreEdgesTests } from "./store-edges.mjs";
import { registerTapeContractTests } from "./tape-contract.mjs";
import { registerTapeContractEdgesTests } from "./tape-contract-edges.mjs";
import { registerTapeRngTests } from "./tape-rng.mjs";
import { registerTapeRngEdgesTests } from "./tape-rng-edges.mjs";
import { registerTapeEmitTests } from "./tape-emit.mjs";
import { registerTapeEmitEdgesTests } from "./tape-emit-edges.mjs";
import { registerTapeGenerateTests } from "./tape-generate.mjs";
import { registerTapeGenerateEdgesTests } from "./tape-generate-edges.mjs";
import { registerTapeSeamTests } from "./tape-seams.mjs";
import { registerTimelineContractTests } from "./timeline-contract.mjs";
import { registerTimelineWasmTests } from "./timeline-wasm.mjs";
import { registerTapeStoryTests } from "./tape-story.mjs";
import { registerTapeScenarioTests } from "./tape-scenario.mjs";
import { registerTapeWorkerRoundtripTests } from "./tape-worker-roundtrip.mjs";
import { registerUvrscopeTests } from "./register-uvrscope.mjs";
import { registerWriteCadenceTests } from "./write-cadence.mjs";
import { registerWriteCadenceEdgesTests } from "./write-cadence-edges.mjs";

/**
 * Registers every battery.
 *
 * @returns {Promise<void>}
 */
export async function registerAll() {
  registerMarshallerTests();
  registerRefusalTests();
  registerScenarioTests();
  registerEventQueueTests();
  registerSchedulerTests();
  registerManifestTests();
  registerSeamDriverTests();
  registerClusterRunTests();
  registerMiddleTests();
  registerMiddleEdgesTests();
  registerMiddleStrandTests();
  registerClusterMiddleTests();
  registerNetworkTests();
  registerClusterNetworkTests();
  registerContractsTests();
  registerStoreTests();
  registerContractsEdgesTests();
  registerStoreEdgesTests();
  registerTapeContractTests();
  registerTapeContractEdgesTests();
  registerTapeRngTests();
  registerTapeRngEdgesTests();
  registerTapeEmitTests();
  registerTapeEmitEdgesTests();
  registerTapeGenerateTests();
  registerTapeGenerateEdgesTests();
  registerTapeSeamTests();
  registerTimelineContractTests();
  registerTimelineWasmTests();
  registerTapeStoryTests();
  registerTapeScenarioTests();
  registerTapeWorkerRoundtripTests();
  registerUvrscopeTests();
  registerClusterJournalTests();
  registerWriteCadenceTests();
  registerWriteCadenceEdgesTests();
}
