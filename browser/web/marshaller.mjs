/**
 * The C ABI marshaller for the wasm32 build: the frozen layout constants the
 * host checks the module's ABI layout record against (fail closed), the
 * host-memory wrappers over `uvr_alloc`/`uvr_free`, and the identity and
 * roster writers. wasm32 C ABI: `size_t` and pointers are i32, `uint64_t` is
 * i64 (a `bigint`), and a struct passed or returned by value travels as a
 * pointer to its copy (`include/uvr.h`).
 */

/**
 * The exports the host marshals (`include/uvr.h`, "Host memory and layout").
 * `uvr_replica_own` returns its `uvr_id` through `out`, the wasm32 C ABI's
 * struct return.
 *
 * @typedef {object} UvrExports
 * @property {WebAssembly.Memory} memory
 * @property {(len: number) => number} uvr_alloc
 * @property {(data: number, len: number) => void} uvr_free
 * @property {(out: number, count: number) => number} uvr_abi_layout
 * @property {(own: number, members: number, memberCount: number, primaryTimeout: bigint, error: number, errorSize: number) => number} uvr_replica_provision
 * @property {(out: number, replica: number) => void} uvr_replica_own
 * @property {(replica: number) => void} uvr_replica_free
 */

/**
 * One roster entry (`uvr_member`). Identities are 128-bit big-endian
 * integers and travel as `number` or `bigint`.
 *
 * @typedef {object} MemberSpec
 * @property {number | bigint} system
 * @property {number | bigint} node
 * @property {number} weight
 */

/**
 * The frozen layout constants of the wasm32 build (usize = 4), word for word
 * what `uvr_abi_layout` must report.
 */
export const LAYOUT = Object.freeze({
  version: 1,
  CBytes: Object.freeze({ size: 8, data: 0, len: 4 }),
  CId: Object.freeze({ size: 16 }),
  COperationId: Object.freeze({ size: 16, msb: 0, lsb: 8 }),
  CMember: Object.freeze({ size: 36, system: 0, node: 16, weight: 32 }),
  CInput: Object.freeze({
    size: 72,
    kind: 0,
    tick: 8,
    from: 16,
    operation_id: 32,
    payload: 48,
    slot: 56,
    ballot: 64,
  }),
  CEffect: Object.freeze({
    size: 64,
    kind: 0,
    to: 4,
    message: 20,
    slot: 32,
    operation_id: 40,
    payload: 56,
  }),
});

/**
 * The record's word names, in `include/uvr.h` order: what a mismatch names.
 */
const WORD_NAMES = Object.freeze([
  "version",
  "sizeof uvr_id",
  "sizeof uvr_operation_id",
  "sizeof uvr_bytes",
  "offsetof uvr_bytes.data",
  "offsetof uvr_bytes.len",
  "sizeof uvr_member",
  "offsetof uvr_member.system",
  "offsetof uvr_member.node",
  "offsetof uvr_member.weight",
  "sizeof uvr_input",
  "offsetof uvr_input.kind",
  "offsetof uvr_input.tick",
  "offsetof uvr_input.from",
  "offsetof uvr_input.operation_id",
  "offsetof uvr_input.payload",
  "offsetof uvr_input.slot",
  "offsetof uvr_input.ballot",
  "sizeof uvr_effect",
  "offsetof uvr_effect.kind",
  "offsetof uvr_effect.to",
  "offsetof uvr_effect.message",
  "offsetof uvr_effect.slot",
  "offsetof uvr_effect.operation_id",
  "offsetof uvr_effect.payload",
]);

/**
 * The expected record: the frozen constants in `include/uvr.h` word order.
 * This is the only place the record's shape lives on the host side.
 *
 * @returns {number[]}
 */
function expectedWords() {
  const { version, CBytes, CId, COperationId, CMember, CInput, CEffect } = LAYOUT;
  return [
    version,
    CId.size,
    COperationId.size,
    CBytes.size,
    CBytes.data,
    CBytes.len,
    CMember.size,
    CMember.system,
    CMember.node,
    CMember.weight,
    CInput.size,
    CInput.kind,
    CInput.tick,
    CInput.from,
    CInput.operation_id,
    CInput.payload,
    CInput.slot,
    CInput.ballot,
    CEffect.size,
    CEffect.kind,
    CEffect.to,
    CEffect.message,
    CEffect.slot,
    CEffect.operation_id,
    CEffect.payload,
  ];
}

/**
 * Checks the module's ABI layout record against the frozen constants and
 * throws naming the first mismatch. A host that cannot trust the record
 * refuses to run.
 *
 * @param {Uint32Array | readonly number[]} words
 * @returns {void}
 */
export function checkLayout(words) {
  const expected = expectedWords();
  if (words.length !== expected.length) {
    throw new Error(
      `ABI layout mismatch: the record has ${words.length} words, the host expects ${expected.length}`,
    );
  }
  for (let index = 0; index < expected.length; index += 1) {
    if (words[index] !== expected[index]) {
      throw new Error(
        `ABI layout mismatch at word ${index} (${WORD_NAMES[index]}): ` +
          `host ${expected[index]}, module ${words[index]}`,
      );
    }
  }
}

/**
 * Wraps `uvr_alloc`: `len` zeroed bytes inside the module's memory. Every
 * buffer is released with {@link free} and the length it was allocated with.
 *
 * @param {UvrExports} exports
 * @param {number} len
 * @returns {number}
 */
export function alloc(exports, len) {
  return exports.uvr_alloc(len);
}

/**
 * Wraps `uvr_free`: null-safe, with the length the buffer was allocated
 * with. A buffer a seam returned is released with that seam's own free
 * function instead.
 *
 * @param {UvrExports} exports
 * @param {number} data
 * @param {number} len
 * @returns {void}
 */
export function free(exports, data, len) {
  exports.uvr_free(data, len);
}

/**
 * Reads the module's ABI layout record through `uvr_abi_layout`. The words
 * are copied out of module memory before the buffer is released.
 *
 * @param {UvrExports} exports
 * @returns {Uint32Array}
 */
export function readLayoutWords(exports) {
  const count = expectedWords().length;
  const ptr = alloc(exports, count * 4);
  try {
    const written = exports.uvr_abi_layout(ptr, count);
    if (written !== count) {
      throw new Error(
        `uvr_abi_layout reports ${written} words where the host expects ${count}`,
      );
    }
    const copy = new Uint8Array(count * 4);
    copy.set(new Uint8Array(exports.memory.buffer, ptr, count * 4));
    return new Uint32Array(copy.buffer);
  } finally {
    free(exports, ptr, count * 4);
  }
}

/**
 * Reads a NUL-terminated string from the module's memory.
 *
 * @param {UvrExports} exports
 * @param {number} ptr
 * @returns {string}
 */
export function readCString(exports, ptr) {
  const bytes = new Uint8Array(exports.memory.buffer);
  let end = ptr;
  while (end < bytes.length && bytes[end] !== 0) {
    end += 1;
  }
  return new TextDecoder().decode(bytes.subarray(ptr, end));
}

/**
 * Writes one identity (`uvr_id`: a 128-bit big-endian integer) at `offset`.
 *
 * @param {Uint8Array} bytes
 * @param {number} offset
 * @param {number | bigint} value
 * @returns {void}
 */
export function writeId(bytes, offset, value) {
  let rest = BigInt(value);
  if (rest < 0n || rest >= 1n << 128n) {
    throw new Error(`identity ${rest} does not fit sixteen bytes`);
  }
  for (let index = 15; index >= 0; index -= 1) {
    bytes[offset + index] = Number(rest & 0xffn);
    rest >>= 8n;
  }
}

/**
 * Reads one identity as a 128-bit big-endian integer.
 *
 * @param {Uint8Array} bytes
 * @param {number} offset
 * @returns {bigint}
 */
export function readId(bytes, offset) {
  let value = 0n;
  for (let index = 0; index < 16; index += 1) {
    value = (value << 8n) | BigInt(bytes[offset + index]);
  }
  return value;
}

/**
 * Writes one roster entry (`uvr_member`) at `offset`.
 *
 * @param {Uint8Array} bytes
 * @param {number} offset
 * @param {MemberSpec} member
 * @returns {void}
 */
export function writeMember(bytes, offset, member) {
  writeId(bytes, offset + LAYOUT.CMember.system, member.system);
  writeId(bytes, offset + LAYOUT.CMember.node, member.node);
  new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).setUint32(
    offset + LAYOUT.CMember.weight,
    member.weight,
    true,
  );
}
