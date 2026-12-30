/**
 * The refusal batteries: the fail-closed paths the host holds before it
 * trusts the module. The frozen layout constants cannot be tampered with
 * (`LAYOUT` is `Object.freeze`d), so the layout self-check is proved against
 * a tampered record copy — the same shape a lying module would report —
 * exercised word by word. The export check is proved against a module that
 * is missing every seam export, and the seam's own refusals are exercised
 * directly. A missing artifact is a hard failure naming `make wasm`.
 */
import { assert, assertEqual, assertRejects, assertThrows, test } from "./harness.mjs";
import { checkLayout, LAYOUT, readLayoutWords } from "../web/marshaller.mjs";
import { loadUvr, provisionReplica } from "../web/replica.mjs";

/** @type {Promise<Uint8Array<ArrayBuffer>> | undefined} */
let bytesPromise;

/**
 * The compiled module bytes: fetched once, exactly as the pages fetch them.
 *
 * @returns {Promise<Uint8Array<ArrayBuffer>>}
 */
async function uvrWasmBytes() {
  bytesPromise ??= fetchBytes();
  return bytesPromise;
}

/**
 * @returns {Promise<Uint8Array<ArrayBuffer>>}
 */
async function fetchBytes() {
  let response;
  try {
    response = await fetch(new URL("../wasm/uvr.wasm", import.meta.url));
  } catch (error) {
    throw new Error(
      `browser/wasm/uvr.wasm is missing — run \`make wasm\` (${String(error)})`,
    );
  }
  if (!response.ok) {
    throw new Error(
      `browser/wasm/uvr.wasm is missing — run \`make wasm\` (HTTP ${response.status})`,
    );
  }
  return new Uint8Array(await response.arrayBuffer());
}

/**
 * A valid module that exports one function and none of the seam's exports:
 * the smallest shape the export check must refuse.
 *
 * @returns {ArrayBuffer}
 */
function underfedModule() {
  return new Uint8Array([
    0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00, // magic + version
    0x01, 0x04, 0x01, 0x60, 0x00, 0x00, // type: () -> ()
    0x03, 0x02, 0x01, 0x00, // function: one, of type 0
    0x07, 0x05, 0x01, 0x01, 0x66, 0x00, 0x00, // export: "f" of function 0
    0x0a, 0x04, 0x01, 0x02, 0x00, 0x0b, // code: one body, no locals, end
  ]).buffer;
}

/**
 * Registers the refusal batteries.
 *
 * @returns {void}
 */
export function registerRefusalTests() {
  test("refusals.frozen-constants", () => {
    assert(Object.isFrozen(LAYOUT), "the layout constants are frozen");
    assert(Object.isFrozen(LAYOUT.CMember), "the CMember constants are frozen");
    assert(Object.isFrozen(LAYOUT.CInput), "the CInput constants are frozen");
    assert(Object.isFrozen(LAYOUT.CEffect), "the CEffect constants are frozen");
    // The cast is the attack: the runtime freeze, not the type checker, is
    // what must make the write refuse.
    const mutable = /** @type {{ version: number }} */ (/** @type {unknown} */ (LAYOUT));
    assertThrows(() => {
      mutable.version = 2;
    }, "an assignment to a frozen constant refuses");
  });

  test("refusals.layout-tamper-refused", async () => {
    const runtime = await loadUvr(await uvrWasmBytes());
    const words = readLayoutWords(runtime.exports);
    assertEqual(words.length, 25, "the layout record is 25 words");
    checkLayout(words);
    // Every word, one at a time: a record that moves any single constant is
    // refused, naming that word.
    for (let index = 0; index < words.length; index += 1) {
      const tampered = words.slice();
      tampered[index] = words[index] + 1;
      const message = assertThrows(
        () => checkLayout(tampered),
        `a tampered word ${index} is refused`,
      );
      assert(
        message.includes("ABI layout mismatch"),
        `the refusal names the mismatch: ${message}`,
      );
      assert(message.includes(`word ${index}`), `the refusal names word ${index}: ${message}`);
    }
    // A short record is refused outright, naming both lengths.
    const message = assertThrows(
      () => checkLayout(words.slice(0, 24)),
      "a short record is refused",
    );
    assert(
      message.includes("the record has 24 words"),
      `the refusal names the length: ${message}`,
    );
  });

  test("refusals.garbage-bytes-refused", async () => {
    const message = await assertRejects(
      () => loadUvr(new Uint8Array([0, 0x61, 0x73, 0x6d, 0x00])),
      "bytes that are not a module are refused",
    );
    assert(message.length > 0, "the refusal says why");
  });

  test("refusals.underfed-module-refused", async () => {
    const message = await assertRejects(
      () => loadUvr(underfedModule()),
      "a module without the seam's exports is refused",
    );
    assert(
      message.includes("does not export memory"),
      `the refusal names the first missing export: ${message}`,
    );
  });

  test("refusals.empty-roster-refused", async () => {
    const runtime = await loadUvr(await uvrWasmBytes());
    const message = assertThrows(
      () => provisionReplica({ module: runtime, own: 1, roster: [], primaryTimeout: 25 }),
      "an empty roster is refused",
    );
    assert(message.includes("non-empty roster"), `the refusal names the roster: ${message}`);
  });
}
