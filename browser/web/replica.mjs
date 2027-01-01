/**
 * Replica stamp-out over the C ABI seam (`include/uvr.h`): the compiled
 * module is instantiated once per replica — its own linear memory, its own
 * state — and provisioned with its identity and roster. Stepping and effects
 * belong to the emulated host loop.
 */
import {
  LAYOUT,
  alloc,
  free,
  readCString,
  readId,
  writeId,
  writeMember,
} from "./marshaller.mjs";

/**
 * One loaded module and its checked exports.
 *
 * @typedef {object} UvrRuntime
 * @property {WebAssembly.Module} module
 * @property {WebAssembly.Instance} instance
 * @property {import("./marshaller.mjs").UvrExports} exports
 */

/**
 * One provisioned replica. `free` releases the replica and every effect it
 * has not drained (`uvr_replica_free`).
 *
 * @typedef {object} UvrReplica
 * @property {number} handle
 * @property {bigint} own
 * @property {() => void} free
 */

/**
 * Compiles and instantiates the module bytes. The module must import
 * nothing: unexpected imports are refused before anything is instantiated.
 *
 * @param {BufferSource} bytes
 * @returns {Promise<UvrRuntime>}
 */
export async function loadUvr(bytes) {
  const module = await WebAssembly.compile(bytes);
  const imports = WebAssembly.Module.imports(module);
  if (imports.length > 0) {
    const names = imports.map((entry) => `${entry.module}.${entry.name}`).join(", ");
    throw new Error(`the module must import nothing; it imports ${names}`);
  }
  const instance = await WebAssembly.instantiate(module, {});
  return { module, instance, exports: exportsOf(instance) };
}

/**
 * The seam's exports, checked before they are trusted: a missing export is a
 * refusal, not a late crash.
 *
 * @param {WebAssembly.Instance} instance
 * @returns {import("./marshaller.mjs").UvrExports}
 */
function exportsOf(instance) {
  const candidate = /** @type {Record<string, unknown>} */ (
    /** @type {unknown} */ (instance.exports)
  );
  for (const name of [
    "memory",
    "uvr_alloc",
    "uvr_free",
    "uvr_abi_layout",
    "uvr_replica_provision",
    "uvr_replica_own",
    "uvr_replica_free",
  ]) {
    if (!(name in candidate)) {
      throw new Error(`the module does not export ${name}`);
    }
  }
  if (!(candidate.memory instanceof WebAssembly.Memory)) {
    throw new Error("the module's memory export is not a WebAssembly.Memory");
  }
  return /** @type {import("./marshaller.mjs").UvrExports} */ (
    /** @type {unknown} */ (candidate)
  );
}

/**
 * Writes the provision buffers in place — `own` at `ownPtr`, the roster at
 * `rosterPtr` — fetching the memory view only after every allocation of
 * the call: the module's allocator may grow its memory, which detaches
 * every earlier view of the buffer.
 *
 * @param {import("./marshaller.mjs").UvrExports} exports
 * @param {object} spec
 * @param {number} spec.ownPtr the identity buffer, inside module memory
 * @param {number} spec.rosterPtr the roster buffer, inside module memory
 * @param {number | bigint} spec.own the replica's identity
 * @param {import("./marshaller.mjs").MemberSpec[]} spec.roster the genesis roster
 * @returns {void}
 */
function writeProvisionBuffers(exports, { ownPtr, rosterPtr, own, roster }) {
  const memory = new Uint8Array(exports.memory.buffer);
  writeId(memory, ownPtr, own);
  const memberSize = LAYOUT.CMember.size;
  for (let index = 0; index < roster.length; index += 1) {
    writeMember(memory, rosterPtr + index * memberSize, roster[index]);
  }
}

/**
 * Provisions one replica (`uvr_replica_provision`) and stamps out its
 * identity (`uvr_replica_own`). A refusal comes back as an error naming the
 * seam's own reason.
 *
 * @param {object} spec
 * @param {UvrRuntime} spec.module
 * @param {number | bigint} spec.own
 * @param {import("./marshaller.mjs").MemberSpec[]} spec.roster
 * @param {number} spec.primaryTimeout
 * @returns {UvrReplica}
 */
export function provisionReplica({ module, own, roster, primaryTimeout }) {
  const exports = module.exports;
  if (roster.length === 0) {
    throw new Error("provisioning needs a non-empty roster");
  }
  const errorSize = 256;
  const memberSize = LAYOUT.CMember.size;
  const ownSize = LAYOUT.CId.size;
  // One allocation wave first: the module's allocator may grow its memory,
  // which detaches every earlier view of the buffer.
  const ownPtr = alloc(exports, ownSize);
  const rosterPtr = alloc(exports, memberSize * roster.length);
  const errorPtr = alloc(exports, errorSize);
  const outPtr = alloc(exports, ownSize);
  try {
    writeProvisionBuffers(exports, { ownPtr, rosterPtr, own, roster });
    const handle = exports.uvr_replica_provision(
      ownPtr,
      rosterPtr,
      roster.length,
      BigInt(primaryTimeout),
      errorPtr,
      errorSize,
    );
    if (handle === 0) {
      throw new Error(`provisioning refused: ${readCString(exports, errorPtr)}`);
    }
    exports.uvr_replica_own(outPtr, handle);
    const ownId = readId(new Uint8Array(exports.memory.buffer), outPtr);
    return {
      handle,
      own: ownId,
      free: () => {
        exports.uvr_replica_free(handle);
      },
    };
  } finally {
    free(exports, ownPtr, ownSize);
    free(exports, rosterPtr, memberSize * roster.length);
    free(exports, errorPtr, errorSize);
    free(exports, outPtr, ownSize);
  }
}
