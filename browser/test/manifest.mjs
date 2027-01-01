/**
 * The export manifest: the artifact must carry every export the host
 * marshals (`include/uvr.h`, the seam section), or the boundary has moved
 * under the host's feet. A stale or rebuilt artifact becomes a named red
 * here — as happened when the seam's refusal accessor landed (`018570e`)
 * while the artifact predated it: no battery could see the gap until this
 * one existed, and the gap was found by hand (`.tmp/clobber_t8_17.txt`).
 */
import { uvrWasmBytes } from "./artifact.mjs";
import { assert, assertEqual, test } from "./harness.mjs";

/**
 * The seam exports the host marshals, in `include/uvr.h` order. The
 * compiler's own helpers (`uvr_overlap_*`, `uvr_plan`, `uvr_solve`,
 * `uvr_fold`, `__heap_base`, `__data_end`) are not the host's contract and
 * are not pinned; `uvr_replica_config_json` is serde-gated and absent from
 * the wasm build.
 */
const SEAM_EXPORTS = Object.freeze([
  "memory",
  "uvr_alloc",
  "uvr_free",
  "uvr_abi_layout",
  "uvr_replica_provision",
  "uvr_replica_free",
  "uvr_replica_step",
  "uvr_replica_next_effect",
  "uvr_effect_free",
  "uvr_replica_own",
  "uvr_replica_is_primary",
  "uvr_replica_ballot",
  "uvr_replica_primary",
  "uvr_replica_status",
  "uvr_replica_progress",
  "uvr_replica_last_refusal",
  "uvr_string_free",
  "uvr_replica_journal",
  "uvr_journal_free",
]);

/**
 * Registers the export-manifest battery.
 *
 * @returns {void}
 */
export function registerManifestTests() {
  test("seam.export-manifest", async () => {
  const module = await WebAssembly.compile(await uvrWasmBytes());
  assertEqual(
    WebAssembly.Module.imports(module).map((entry) => `${entry.module}.${entry.name}`).join(","),
    "",
    "the module must import nothing",
  );
  const manifest = new Map(
    WebAssembly.Module.exports(module).map((entry) => [entry.name, entry.kind]),
  );
  const missing = SEAM_EXPORTS.filter((name) => !manifest.has(name));
  assertEqual(
    missing.join(","),
    "",
    "every seam export the host marshals is present in the artifact",
  );
  for (const name of SEAM_EXPORTS) {
    assertEqual(
      manifest.get(name),
      name === "memory" ? "memory" : "function",
      `the export kind of ${name}`,
    );
  }
  });
}
