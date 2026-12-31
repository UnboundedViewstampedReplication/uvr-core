/**
 * The one registration module: every battery module registers through
 * `registerAll`, consumed by both `test/run.mjs` (the bun lane) and
 * `test/browser-entry.mjs` (the in-browser lane), so the two runners cannot
 * drift. The browser-only batteries (the junit table and the page's boot)
 * register only where there is a DOM to run them against.
 */
import { registerClusterRunTests } from "./cluster-run.mjs";
import { registerClusterMiddleTests } from "./cluster-middle.mjs";
import { registerClusterNetworkTests } from "./cluster-network.mjs";
import { registerContractsTests } from "./contracts.mjs";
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
  if (typeof document !== "undefined") {
    const { registerPageTests } = await import("./pages.mjs");
    registerPageTests();
  }
}
