/**
 * The UVRScope batteries' own registry: ONE line wires this into
 * `test/register.mjs` at the merge — `registerUvrscopeTests()` — and the
 * shared runners (`test/run.mjs`, `test/browser-entry.mjs`) drain the
 * same harness either way.
 */
import { registerUvrscopeProvenanceTests } from "./uvrscope-provenance.mjs";
import { registerUvrscopeGeometryTests } from "./uvrscope-geometry.mjs";
import { registerUvrscopeTimelineTests } from "./uvrscope-timeline.mjs";
import { registerUvrscopeRendererTests } from "./uvrscope-renderer.mjs";
import { registerUvrscopePlayerTests } from "./uvrscope-player.mjs";
import { registerUvrscopeDisplayPlanTests } from "./uvrscope-display-plan.mjs";
import { registerUvrscopePageTests } from "./uvrscope-page.mjs";
import { registerUvrscopeTransportTests } from "./uvrscope-transport.mjs";
import { registerHostTimeoutTests } from "./host-timeouts.mjs";

/**
 * Registers every UVRScope battery.
 *
 * @returns {void}
 */
export function registerUvrscopeTests() {
  registerUvrscopeProvenanceTests();
  registerUvrscopeGeometryTests();
  registerUvrscopeTimelineTests();
  registerUvrscopeRendererTests();
  registerUvrscopePlayerTests();
  registerUvrscopeDisplayPlanTests();
  registerUvrscopePageTests();
  registerUvrscopeTransportTests();
  registerHostTimeoutTests();
}
