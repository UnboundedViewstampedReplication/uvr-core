/**
 * The marshaller batteries over the real `browser/wasm/uvr.wasm`: the ABI
 * layout record against the frozen constants (fail closed), the allocator
 * round trip through the instance, and one provisioned replica's own
 * identity. These modules run under bun and in the browser; a missing
 * artifact is a hard failure naming `make wasm`.
 */
import { assert, assertEqual, test } from "./harness.mjs";
import { uvrWasmBytes } from "./artifact.mjs";
import { alloc, checkLayout, free, readLayoutWords } from "../web/marshaller.mjs";
import { loadUvr, provisionReplica } from "../web/replica.mjs";

/**
 * Registers the marshaller batteries.
 *
 * @returns {void}
 */
export function registerMarshallerTests() {
  test("marshaller.layout-record", async () => {
    const runtime = await loadUvr(await uvrWasmBytes());
    const words = readLayoutWords(runtime.exports);
    assertEqual(words.length, 25, "the layout record is 25 words");
    checkLayout(words);
  });

  test("marshaller.alloc-free-round-trip", async () => {
    const runtime = await loadUvr(await uvrWasmBytes());
    const len = 64;
    const ptr = alloc(runtime.exports, len);
    assert(ptr !== 0, "uvr_alloc returns a buffer");
    const bytes = new Uint8Array(runtime.exports.memory.buffer, ptr, len);
    for (let index = 0; index < len; index += 1) {
      assertEqual(bytes[index], 0, `fresh byte ${index} arrives zeroed`);
      bytes[index] = (index * 7 + 3) & 0xff;
    }
    for (let index = 0; index < len; index += 1) {
      assertEqual(bytes[index], (index * 7 + 3) & 0xff, `byte ${index} reads back`);
    }
    free(runtime.exports, ptr, len);
  });

  test("marshaller.provision-own", async () => {
    const runtime = await loadUvr(await uvrWasmBytes());
    const replica = provisionReplica({
      module: runtime,
      own: 1,
      roster: [{ system: 1, node: 1, weight: 1 }],
      primaryTimeout: 25,
    });
    assertEqual(replica.own, 1n, "the replica reports its provisioned identity");
    replica.free();
  });
}
