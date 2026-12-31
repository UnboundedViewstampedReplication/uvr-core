/**
 * The one registration module: every battery module registers through
 * `registerAll`, consumed by both `test/run.mjs` (the bun lane) and
 * `test/browser-entry.mjs` (the in-browser lane), so the two runners cannot
 * drift. The browser-only batteries (the junit table and the page's boot)
 * register only where there is a DOM to run them against.
 */
import { registerAssemblyTests } from "./assembly.mjs";
import { registerClusterRunTests } from "./cluster-run.mjs";
import { registerClusterMiddleTests } from "./cluster-middle.mjs";
import { registerClusterNetworkTests } from "./cluster-network.mjs";
import { registerClusterJournalTests } from "./cluster-journal.mjs";
import { registerAssemblyEdgesTests } from "./assembly-edges.mjs";
import { registerContractsTests } from "./contracts.mjs";
import { registerContractsEdgesTests } from "./contracts-edges.mjs";
import { registerEventQueueTests } from "./event-queue.mjs";
import { registerManifestTests } from "./manifest.mjs";
import { registerMarshallerTests } from "./marshaller.mjs";
import { registerMiddleTests } from "./middle.mjs";
import { registerMiddleEdgesTests } from "./middle-edges.mjs";
import { registerMiddleStrandTests } from "./middle-strand.mjs";
import { registerNetworkTests } from "./network.mjs";
import { registerPageLawTests } from "./pagelaw.mjs";
import { registerPageLawEdgesTests } from "./pagelaw-edges.mjs";
import { registerRefusalTests } from "./refusals.mjs";
import { registerSchedulerTests } from "./scheduler.mjs";
import { registerScenarioTests } from "./scenarios.mjs";
import { registerSeamDriverTests } from "./seam-driver.mjs";
import { registerStoreTests } from "./store.mjs";
import { registerStoreEdgesTests } from "./store-edges.mjs";
import { registerWriteCadenceTests } from "./write-cadence.mjs";
import { registerWriteCadenceEdgesTests } from "./write-cadence-edges.mjs";
import { registerHumanPaceTests } from "./human-pace.mjs";
import { registerPaceEdgesTests } from "./pace-edges.mjs";

/**
 * Registers every battery.
 *
 * @returns {Promise<void>}
 */
export async function registerAll() {
  registerAssemblyTests();
  registerAssemblyEdgesTests();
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
  registerPageLawTests();
  registerPageLawEdgesTests();
  registerClusterNetworkTests();
  registerContractsTests();
  registerStoreTests();
  registerContractsEdgesTests();
  registerStoreEdgesTests();
  registerClusterJournalTests();
  registerWriteCadenceTests();
  registerWriteCadenceEdgesTests();
  registerHumanPaceTests();
  registerPaceEdgesTests();
  if (typeof document !== "undefined") {
    const { registerPageTests } = await import("./pages.mjs");
    registerPageTests();
  }
}
