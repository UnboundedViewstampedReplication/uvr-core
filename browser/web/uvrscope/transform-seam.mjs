/**
 * The transform seam — THE SWAP (merge round): ONE `{ transform
 * (tapeBlocks) -> timelineBlocks }` shape, two factories.
 *
 * `createTimelineTransform` is the REAL implementation over
 * `browser/wasm/uvr-timeline.wasm` (the `uvr-timeline` crate, design
 * §0.3's six-export seam): load the module with the no-imports law,
 * check `uvr_timeline_abi_version()` BEFORE the first call (I11), then
 * per tape block — write JSON bytes through `uvr_timeline_alloc`, call
 * `uvr_timeline_transform` (contract IN is the generated RUST barrel,
 * inside the wasm), copy the packed `(out_ptr << 32) | out_len` result
 * out, free both buffers, and on `0` read the NUL-terminated refusal
 * from `uvr_timeline_last_error()` and release it with
 * `uvr_timeline_string_free` EXACTLY once (I12), failing closed and
 * naming the record. Every block out goes through the REAL JS barrel
 * perimeter (`readTimelineBlocks`) and freezes (contract OUT, I10).
 * Memory views are re-created per call: a growth detaches old views
 * (the marshaller's law).
 *
 * `createFixtureTransform` STAYS: it serves the ONE committed
 * pre-recorded timeline fixture (the rendering corpus) by index behind
 * the identical shape — injectable for batteries and the fixture
 * page-mode; its prefix is byte-identical by construction (I7), the
 * real seam's prefix byte-identity comes from I1/I2 purity and is
 * pinned by its own battery.
 *
 * Carried under the RaftScope port's ISC carriage law (decision-log
 * entry 19), <https://github.com/ongardie/raftscope>: this file sits in
 * the ported set's directory and the set carries the notice whole.
 *
 * Copyright (c) 2014 Stanford University
 *
 * Permission to use, copy, modify, and distribute this software for any
 * purpose with or without fee is hereby granted, provided that the above
 * copyright notice and this permission notice appear in all copies.
 *
 * THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR(S) DISCLAIM ALL WARRANTIES
 * WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF
 * MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL AUTHORS BE LIABLE FOR
 * ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
 * WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
 * ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF
 * OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.
 */
import { validateTapeSlab } from "../validators.mjs";
import { readTimelineBlocks, validateTimelineBlock } from "./timeline-contract.mjs";

/**
 * The seam's one shape (design §5): the same object the WASM seam
 * returns at the merge.
 *
 * @typedef {object} TransformSeam
 * @property {(tapeBlocks: unknown[], displayFrom?: number) => import("./timeline-contract.mjs").TimelineBlock[]} transform turn the buffered tape blocks into the timeline blocks to splice; `displayFrom` is the story cursor the chain continues (the fixture path accepts and IGNORES it — its rows are pre-warped absolute display ms, design R5)
 */

/**
 * Constructs the fixture-backed transform: by tape-block index into the
 * pre-recorded timeline blocks.
 *
 * @param {object} spec
 * @param {import("./timeline-contract.mjs").TimelineBlock[]} spec.blocks the committed timeline fixture, in block order
 * @returns {TransformSeam}
 */
export function createFixtureTransform({ blocks }) {
  if (!Array.isArray(blocks) || blocks.length === 0) {
    throw new Error("createFixtureTransform: the seam needs at least one timeline block");
  }
  for (let index = 0; index < blocks.length; index += 1) {
    const errors = validateTimelineBlock(blocks[index]);
    if (errors.length > 0) {
      throw new Error(`timeline block ${String(index)} is invalid at the seam: ${JSON.stringify(errors[0])}`);
    }
  }

  return {
    transform: (tapeBlocks, _displayFrom) => {
      // R5: the fixture path IGNORES display_from — its rows are
      // pre-warped absolute display ms; the parameter exists for shape
      // parity with the real seam's cursor threading.
      if (!Array.isArray(tapeBlocks)) {
        throw new Error("transform: the tape blocks must be an array");
      }
      // Contract IN: every tape block must be a valid slab envelope
      // before the seam will serve anything (I10), named by index.
      tapeBlocks.forEach((row, index) => {
        const errors = validateTapeSlab(row);
        if (errors.length > 0) {
          throw new Error(`tape block ${String(index)} is invalid: ${JSON.stringify(errors[0])}`);
        }
      });
      if (tapeBlocks.length > blocks.length) {
        throw new Error(
          `no timeline block for tape block ${String(tapeBlocks.length - 1)}: the fixture carries ${String(blocks.length)}`,
        );
      }
      // Contract OUT: the served blocks are the perimeter-validated,
      // frozen fixture objects — the SAME references every call, so the
      // splice prefix is byte-identical by construction (I7).
      return blocks.slice(0, tapeBlocks.length);
    },
  };
}

/** The compiled transformer at the site root (the Worker's own anchor law). */
const UVR_TIMELINE_URL = new URL("../../wasm/uvr-timeline.wasm", import.meta.url);

/** The version word the JS side expects (I11) — v3 bump: a timeline fixture was already committed (R6). */
export const UVR_TIMELINE_ABI_VERSION = 2;

/**
 * The version check (I11): a mismatch refuses BY NAME before the first
 * transform — the `checkLayout` law reduced to what crosses.
 *
 * @param {number} actual the module's `uvr_timeline_abi_version()`
 * @returns {void}
 */
export function assertAbiVersion(actual) {
  if (actual !== UVR_TIMELINE_ABI_VERSION) {
    throw new Error(
      `uvr-timeline abi version mismatch: expected ${String(UVR_TIMELINE_ABI_VERSION)}, got ${String(actual)}`,
    );
  }
}

/**
 * Reads a NUL-terminated string from the wasm memory, copies it, and
 * frees it exactly once (I12).
 *
 * @param {{ memory: WebAssembly.Memory, uvr_timeline_last_error: () => number, uvr_timeline_string_free: (ptr: number) => void }} seam
 * @param {TextDecoder} decoder
 * @returns {string} the named refusal, or a named stand-in when none waits
 */
function takeLastError(seam, decoder) {
  const ptr = seam.uvr_timeline_last_error();
  if (ptr === 0) {
    return "uvr-timeline: an unnamed refusal (last_error returned none)";
  }
  const view = new Uint8Array(seam.memory.buffer);
  let end = ptr;
  while (end < view.length && view[end] !== 0) {
    end += 1;
  }
  const copy = new Uint8Array(seam.memory.buffer, ptr, end - ptr).slice();
  seam.uvr_timeline_string_free(ptr);
  return decoder.decode(copy);
}

/**
 * Constructs the REAL transform seam over the compiled crate.
 *
 * @param {object} [spec]
 * @param {BufferSource} [spec.bytes] the module bytes (fetched at the site root when omitted)
 * @returns {Promise<TransformSeam>}
 */
export async function createTimelineTransform(spec = {}) {
  const code = spec.bytes ?? (await (async () => {
    const response = await fetch(UVR_TIMELINE_URL);
    if (!response.ok) {
      throw new Error(
        `browser/wasm/uvr-timeline.wasm is missing — run \`make wasm-timeline\` (HTTP ${String(response.status)})`,
      );
    }
    return response.arrayBuffer();
  })());
  const module = await WebAssembly.compile(code);
  const imports = WebAssembly.Module.imports(module);
  if (imports.length > 0) {
    const names = imports.map((entry) => `${entry.module}.${entry.name}`).join(", ");
    throw new Error(`uvr-timeline must import nothing; it imports ${names}`);
  }
  const instance = await WebAssembly.instantiate(module, {});
  const found = /** @type {Record<string, unknown>} */ (/** @type {unknown} */ (instance.exports));
  /** @type {Array<[string, string]>} */
  const wanted = [
    ["memory", "the linear memory"],
    ["uvr_timeline_abi_version", "the version word"],
    ["uvr_timeline_alloc", "the input allocator"],
    ["uvr_timeline_free", "the buffer release"],
    ["uvr_timeline_transform", "the pure call (cursor threaded)"],
    ["uvr_timeline_last_error", "the named refusal"],
    ["uvr_timeline_string_free", "the refusal's release"],
  ];
  for (const [name, what] of wanted) {
    if (found[name] === undefined) {
      throw new Error(`uvr-timeline is missing its export ${name} (${what})`);
    }
  }
  const seam = /** @type {{ memory: WebAssembly.Memory, uvr_timeline_abi_version: () => number, uvr_timeline_alloc: (len: number) => number, uvr_timeline_free: (ptr: number, len: number) => void, uvr_timeline_transform: (ptr: number, len: number, displayFrom: number) => bigint, uvr_timeline_last_error: () => number, uvr_timeline_string_free: (ptr: number) => void }} */ (/** @type {unknown} */ (instance.exports));
  assertAbiVersion(seam.uvr_timeline_abi_version());

  const encoder = new TextEncoder();
  const decoder = new TextDecoder();

  /**
   * One pure call: slab JSON bytes in, timeline block JSON out; the
   * crate's refusal text thrown BY NAME.
   *
   * @param {unknown} slab one tape block (a `tape-slab` envelope)
   * @param {number} index the input's position, for naming
   * @param {number} displayFrom the story cursor this slab continues (R3 / I7 prime)
   * @returns {import("./timeline-contract.mjs").TimelineBlockV3}
   */
  const transformOne = (slab, index, displayFrom) => {
    const input = encoder.encode(JSON.stringify(slab));
    const inPtr = seam.uvr_timeline_alloc(input.length);
    if (inPtr === 0) {
      throw new Error(`tape block ${String(index)}: uvr-timeline could not allocate ${String(input.length)} bytes`);
    }
    new Uint8Array(seam.memory.buffer).set(input, inPtr);
    let packed;
    try {
      packed = seam.uvr_timeline_transform(inPtr, input.length, displayFrom);
    } finally {
      seam.uvr_timeline_free(inPtr, input.length);
    }
    if (packed === 0n) {
      throw new Error(`tape block ${String(index)}: ${takeLastError(seam, decoder)}`);
    }
    const unsigned = BigInt.asUintN(64, packed);
    const outPtr = Number(unsigned >> 32n);
    const outLen = Number(unsigned & 0xffffffffn);
    const copy = new Uint8Array(seam.memory.buffer, outPtr, outLen).slice();
    seam.uvr_timeline_free(outPtr, outLen);
    /** @type {unknown} */
    let parsed;
    try {
      parsed = JSON.parse(decoder.decode(copy));
    } catch (error) {
      throw new Error(`tape block ${String(index)}: the transformer returned unparseable JSON: ${String(error)}`);
    }
    // Contract OUT through the REAL barrel, frozen, named by row.
    const [checked] = readTimelineBlocks([parsed]);
    if (checked === undefined) {
      throw new Error(`tape block ${String(index)}: the transformer returned no block`);
    }
    return checked;
  };

  return {
    transform: (tapeBlocks, displayFrom = 0) => {
      if (!Array.isArray(tapeBlocks)) {
        throw new Error("transform: the tape blocks must be an array");
      }
      // The cursor chain (R3 / I7 prime): each slab continues the story
      // where the previous block ended — appending tape changes no
      // earlier row (the call is pure over (bytes, cursor)).
      let cursor = displayFrom;
      return tapeBlocks.map((slab, index) => {
        const block = transformOne(slab, index, cursor);
        cursor = block.display_to;
        return block;
      });
    },
  };
}
