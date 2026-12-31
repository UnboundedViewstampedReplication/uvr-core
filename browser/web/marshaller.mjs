/**
 * The C ABI marshaller for the wasm32 build: the frozen layout constants the
 * host checks the module's ABI layout record against (fail closed), the
 * host-memory wrappers over `uvr_alloc`/`uvr_free`, and the identity and
 * roster writers. wasm32 C ABI: `size_t` and pointers are i32, `uint64_t` is
 * i64 (a `bigint`), and a struct passed or returned by value travels as a
 * pointer to its copy (`include/uvr.h`).
 */

/**
 * @typedef {object} UvrExports
 * @property {WebAssembly.Memory} memory
 * @property {(len: number) => number} uvr_alloc
 * @property {(data: number, len: number) => void} uvr_free
 * @property {(out: number, count: number) => number} uvr_abi_layout
 * @property {(own: number, members: number, memberCount: number, primaryTimeout: bigint, error: number, errorSize: number) => number} uvr_replica_provision
 * @property {(out: number, replica: number) => void} uvr_replica_own
 * @property {(replica: number) => void} uvr_replica_free
 * @property {(replica: number, input: number) => number} uvr_replica_step
 * @property {(replica: number) => number} uvr_replica_next_effect
 * @property {(effect: number) => void} uvr_effect_free
 * @property {(replica: number) => number} uvr_replica_is_primary
 * @property {(replica: number) => bigint} uvr_replica_ballot
 * @property {(out: number, replica: number) => void} uvr_replica_primary
 * @property {(replica: number) => number} uvr_replica_status
 * @property {(out: number, replica: number) => void} uvr_replica_progress
 * @property {(replica: number) => number} uvr_replica_last_refusal
 * @property {(text: number) => void} uvr_string_free
 * @property {(replica: number) => number} uvr_replica_journal
 * @property {(bytes: number) => void} uvr_journal_free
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
 * One word of the ABI layout record: its `include/uvr.h` name — what a
 * mismatch names — beside the frozen value the host expects.
 *
 * @typedef {readonly [name: string, value: number]} RecordWord
 */

/**
 * The expected record: the frozen constants of {@link LAYOUT} in
 * `include/uvr.h` word order, name and value adjacent. This is the only
 * place the record's shape is enumerated on the host side.
 *
 * @type {readonly RecordWord[]}
 */
const RECORD_WORDS = Object.freeze([
  ["version", LAYOUT.version],
  ["sizeof uvr_id", LAYOUT.CId.size],
  ["sizeof uvr_operation_id", LAYOUT.COperationId.size],
  ["sizeof uvr_bytes", LAYOUT.CBytes.size],
  ["offsetof uvr_bytes.data", LAYOUT.CBytes.data],
  ["offsetof uvr_bytes.len", LAYOUT.CBytes.len],
  ["sizeof uvr_member", LAYOUT.CMember.size],
  ["offsetof uvr_member.system", LAYOUT.CMember.system],
  ["offsetof uvr_member.node", LAYOUT.CMember.node],
  ["offsetof uvr_member.weight", LAYOUT.CMember.weight],
  ["sizeof uvr_input", LAYOUT.CInput.size],
  ["offsetof uvr_input.kind", LAYOUT.CInput.kind],
  ["offsetof uvr_input.tick", LAYOUT.CInput.tick],
  ["offsetof uvr_input.from", LAYOUT.CInput.from],
  ["offsetof uvr_input.operation_id", LAYOUT.CInput.operation_id],
  ["offsetof uvr_input.payload", LAYOUT.CInput.payload],
  ["offsetof uvr_input.slot", LAYOUT.CInput.slot],
  ["offsetof uvr_input.ballot", LAYOUT.CInput.ballot],
  ["sizeof uvr_effect", LAYOUT.CEffect.size],
  ["offsetof uvr_effect.kind", LAYOUT.CEffect.kind],
  ["offsetof uvr_effect.to", LAYOUT.CEffect.to],
  ["offsetof uvr_effect.message", LAYOUT.CEffect.message],
  ["offsetof uvr_effect.slot", LAYOUT.CEffect.slot],
  ["offsetof uvr_effect.operation_id", LAYOUT.CEffect.operation_id],
  ["offsetof uvr_effect.payload", LAYOUT.CEffect.payload],
]);

/**
 * Checks the module's ABI layout record against the frozen constants and
 * throws naming the first mismatch. A host that cannot trust the record
 * refuses to run.
 *
 * @param {Uint32Array | readonly number[]} words
 * @returns {void}
 */
export function checkLayout(words) {
  if (words.length !== RECORD_WORDS.length) {
    throw new Error(
      `ABI layout mismatch: the record has ${words.length} words, the host expects ${RECORD_WORDS.length}`,
    );
  }
  for (let index = 0; index < RECORD_WORDS.length; index += 1) {
    const [name, expected] = RECORD_WORDS[index];
    if (words[index] !== expected) {
      throw new Error(
        `ABI layout mismatch at word ${index} (${name}): ` +
          `host ${expected}, module ${words[index]}`,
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
  const count = RECORD_WORDS.length;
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

/**
 * The input kinds of the C ABI (`uvr_input_kind`, `include/uvr.h`).
 */
export const INPUT_KIND = Object.freeze({
  TICK: 0,
  PROPOSE: 1,
  PEER: 2,
  APPLIED: 3,
  FORCE_VIEW: 4,
  CHECKPOINTED: 5,
  REINCARNATE: 6,
  RECONFIGURE: 7,
});

/**
 * The effect kinds of the C ABI (`uvr_effect_kind`, `include/uvr.h`).
 */
export const EFFECT_KIND = Object.freeze({
  SEND: 0,
  APPLY: 1,
});

/**
 * One step input, as the host states it. Identities are numbers or
 * bigints; a `payload` is copied into module memory for the call (the C
 * ABI borrows slices for the duration of the call only). The fields a kind
 * does not carry are zero.
 *
 * @typedef {object} InputSpec
 * @property {number} kind an INPUT_KIND
 * @property {number} [tick] the logical time stamp of the input
 * @property {number | bigint} [from] the sender's identity (PEER)
 * @property {number | bigint} [msb] the operation identity's high word
 * @property {number | bigint} [lsb] the operation identity's low word
 * @property {Uint8Array} [payload] the message bytes (PEER) or the operation payload (PROPOSE)
 * @property {number | bigint} [slot]
 * @property {number | bigint} [ballot]
 */

/**
 * @typedef {object} HostInput
 * @property {number} structPtr the input struct, inside module memory
 * @property {number} payloadPtr the payload's position, or 0 when empty
 * @property {number} payloadLen the payload's length in bytes
 */

/**
 * @typedef {object} CopiedEffect
 * @property {number} kind an EFFECT_KIND
 * @property {bigint} to the target's identity (SEND), or 0 (APPLY)
 * @property {Uint8Array} message the packed message bytes (SEND)
 * @property {bigint} slot
 * @property {{ msb: bigint, lsb: bigint }} operationId
 * @property {Uint8Array} payload the applied operation's payload (APPLY)
 */

/**
 * @typedef {object} ProgressSnapshot
 * @property {number} era
 * @property {number} view
 * @property {number} retainedEra
 * @property {number} retainedView
 * @property {number} status
 * @property {number} faulted 0 or 1, read as one byte
 * @property {bigint} accepted
 * @property {bigint} committed
 * @property {bigint} applied
 * @property {bigint} checkpoint
 * @property {bigint} revision
 */

/**
 * The progress snapshot's structure constants: the C layout of
 * `ProgressSnapshot` behind `uvr_replica_progress`'s by-value return
 * (wasm32 ABI: out pointer first). There is no seam record for this
 * struct, so the ring-3 battery cross-checks these offsets against the
 * ballot accessors instead (seam.progress-ballot-agrees-with-progress-struct).
 */
export const CProgress = Object.freeze({
  size: 64,
  era: 0,
  view: 4,
  retainedEra: 8,
  retainedView: 12,
  status: 16,
  faulted: 20,
  accepted: 24,
  committed: 32,
  applied: 40,
  checkpoint: 48,
  revision: 56,
});

/**
 * Writes one input struct (and its payload, if any) into module memory and
 * returns their positions. The input is borrowed for one call: the caller
 * releases the pair with {@link freeInput} after the step. A field a kind
 * does not carry stays zero; an out-of-range field is refused before any
 * struct is written.
 *
 * @param {UvrExports} exports
 * @param {InputSpec} spec
 * @returns {HostInput}
 */
export function writeInput(exports, spec) {
  const payload = spec.payload ?? new Uint8Array(0);
  const payloadPtr = payload.length > 0 ? alloc(exports, payload.length) : 0;
  const structPtr = alloc(exports, LAYOUT.CInput.size);
  // The allocator may grow the module's memory, which detaches earlier
  // views: fetch the view only after every allocation of this call.
  const memory = new Uint8Array(exports.memory.buffer);
  const view = new DataView(memory.buffer);
  if (payload.length > 0) {
    memory.set(payload, payloadPtr);
  }
  const u64 = (/** @type {string} */ name, /** @type {number | bigint | undefined} */ value) => {
    const big = BigInt(value ?? 0);
    if (big < 0n || big > 0xffff_ffff_ffff_ffffn) {
      throw new Error(`${name} ${big} does not fit eight bytes`);
    }
    return big;
  };
  try {
    view.setUint32(structPtr + LAYOUT.CInput.kind, spec.kind, true);
    view.setBigUint64(structPtr + LAYOUT.CInput.tick, u64("tick", spec.tick), true);
    writeId(memory, structPtr + LAYOUT.CInput.from, spec.from ?? 0);
    view.setBigUint64(structPtr + LAYOUT.CInput.operation_id, u64("msb", spec.msb), true);
    view.setBigUint64(structPtr + LAYOUT.CInput.operation_id + 8, u64("lsb", spec.lsb), true);
    view.setUint32(structPtr + LAYOUT.CInput.payload, payloadPtr, true);
    view.setUint32(structPtr + LAYOUT.CInput.payload + 4, payload.length, true);
    view.setBigUint64(structPtr + LAYOUT.CInput.slot, u64("slot", spec.slot), true);
    view.setBigUint64(structPtr + LAYOUT.CInput.ballot, u64("ballot", spec.ballot), true);
    return { structPtr, payloadPtr, payloadLen: payload.length };
  } catch (error) {
    freeInput(exports, { structPtr, payloadPtr, payloadLen: payload.length });
    throw error;
  }
}

/**
 * Releases the buffers {@link writeInput} returned: the struct always, the
 * payload when one was allocated. The C ABI borrows both for one call.
 *
 * @param {UvrExports} exports
 * @param {HostInput} input
 * @returns {void}
 */
export function freeInput(exports, input) {
  free(exports, input.structPtr, LAYOUT.CInput.size);
  if (input.payloadLen > 0) {
    free(exports, input.payloadPtr, input.payloadLen);
  }
}

/**
 * Reads and copies one owned effect out of module memory and releases the
 * seam's effect exactly once with `uvr_effect_free`, whatever the read does.
 *
 * @param {UvrExports} exports
 * @param {number} effectPtr
 * @returns {CopiedEffect}
 */
export function readEffect(exports, effectPtr) {
  try {
    const memory = new Uint8Array(exports.memory.buffer);
    const view = new DataView(memory.buffer);
    const kind = view.getUint32(effectPtr + LAYOUT.CEffect.kind, true);
    const to = readId(memory, effectPtr + LAYOUT.CEffect.to);
    const messageData = view.getUint32(effectPtr + LAYOUT.CEffect.message, true);
    const messageLen = view.getUint32(effectPtr + LAYOUT.CEffect.message + 4, true);
    const slot = view.getBigUint64(effectPtr + LAYOUT.CEffect.slot, true);
    const operationId = {
      msb: view.getBigUint64(effectPtr + LAYOUT.CEffect.operation_id, true),
      lsb: view.getBigUint64(effectPtr + LAYOUT.CEffect.operation_id + 8, true),
    };
    const payloadData = view.getUint32(effectPtr + LAYOUT.CEffect.payload, true);
    const payloadLen = view.getUint32(effectPtr + LAYOUT.CEffect.payload + 4, true);
    return {
      kind,
      to,
      slot,
      operationId,
      message: memory.slice(messageData, messageData + messageLen),
      payload: memory.slice(payloadData, payloadData + payloadLen),
    };
  } finally {
    exports.uvr_effect_free(effectPtr);
  }
}

/**
 * Reads the replica's full progress snapshot (`uvr_replica_progress`), the
 * out-pointer convention of a struct returned by value, through the
 * structure constants {@link CProgress}.
 *
 * @param {UvrExports} exports
 * @param {number} handle
 * @returns {ProgressSnapshot}
 */
export function readProgress(exports, handle) {
  const outPtr = alloc(exports, CProgress.size);
  try {
    exports.uvr_replica_progress(outPtr, handle);
    const view = new DataView(new Uint8Array(exports.memory.buffer).buffer);
    const u32 = (/** @type {number} */ offset) => view.getUint32(outPtr + offset, true);
    const u64 = (/** @type {number} */ offset) => view.getBigUint64(outPtr + offset, true);
    return {
      era: u32(CProgress.era),
      view: u32(CProgress.view),
      retainedEra: u32(CProgress.retainedEra),
      retainedView: u32(CProgress.retainedView),
      status: u32(CProgress.status),
      faulted: view.getUint8(outPtr + CProgress.faulted),
      accepted: u64(CProgress.accepted),
      committed: u64(CProgress.committed),
      applied: u64(CProgress.applied),
      checkpoint: u64(CProgress.checkpoint),
      revision: u64(CProgress.revision),
    };
  } finally {
    free(exports, outPtr, CProgress.size);
  }
}
