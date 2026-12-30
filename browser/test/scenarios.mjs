/**
 * The fixed-scenario batteries for the behaviours that already exist: the
 * marshaller's error paths and encodings, and the replica stamp-out and its
 * provision refusals. Plus one battery that states the harness's own
 * timing contract (`timeMs`), written red first against the runner.
 */
import { assert, assertEqual, assertThrows, runRegistered, test } from "./harness.mjs";
import { uvrWasmBytes } from "./artifact.mjs";
import {
  alloc,
  checkLayout,
  free,
  LAYOUT,
  readId,
  readLayoutWords,
  writeId,
  writeMember,
} from "../web/marshaller.mjs";
import { loadUvr, provisionReplica } from "../web/replica.mjs";

/**
 * Registers the fixed-scenario batteries.
 *
 * @returns {void}
 */
export function registerScenarioTests() {
  test("harness.results-carry-time", async () => {
    const summary = await runRegistered([
      { name: "harness.timing-ok", run: () => {} },
      {
        name: "harness.timing-fail",
        run: () => {
          throw new Error("timed refusal");
        },
      },
    ]);
    assertEqual(summary.results.length, 2, "the runner ran both cases");
    for (const result of summary.results) {
      const withTime = /** @type {{ timeMs?: number }} */ (/** @type {unknown} */ (result));
      assert(
        typeof withTime.timeMs === "number",
        `the result carries timeMs (${result.name}), keys ${JSON.stringify(Object.keys(result))}`,
      );
      assert(
        Number.isFinite(withTime.timeMs) && /** @type {number} */ (withTime.timeMs) >= 0,
        `the time is a finite non-negative number (${result.name})`,
      );
    }
  });

  test("marshaller.layout-mismatch-names-first-word", async () => {
    const runtime = await loadUvr(await uvrWasmBytes());
    const words = readLayoutWords(runtime.exports);
    const tampered = words.slice();
    tampered[3] = words[3] + 1;
    tampered[7] = words[7] + 1;
    const message = assertThrows(
      () => checkLayout(tampered),
      "a record disagreeing at two words is refused",
    );
    assert(
      message.includes("word 3") && message.includes("sizeof uvr_bytes"),
      `the refusal names the first disagreeing word: ${message}`,
    );
    assert(
      !message.includes("word 7") && !message.includes("uvr_member.system"),
      `the refusal does not name the later word: ${message}`,
    );
  });

  test("marshaller.write-id-range-refused", async () => {
    const bytes = new Uint8Array(LAYOUT.CId.size);
    assertThrows(
      () => writeId(bytes, 0, 1n << 128n),
      "an identity above 2^128-1 is refused",
    );
    assertThrows(() => writeId(bytes, 0, -1n), "a negative identity is refused");
    // The range's own edge still writes and reads back.
    writeId(bytes, 0, (1n << 128n) - 1n);
    assertEqual(readId(bytes, 0), (1n << 128n) - 1n, "the top identity round-trips");
    writeId(bytes, 0, 0n);
    assertEqual(readId(bytes, 0), 0n, "the zero identity round-trips");
  });

  test("marshaller.member-encoding", () => {
    const bytes = new Uint8Array(LAYOUT.CMember.size);
    writeMember(bytes, 0, { system: 0x102n, node: 0x303n, weight: 5 });
    assertEqual(readId(bytes, LAYOUT.CMember.system), 0x102n, "the system identity round-trips");
    assertEqual(readId(bytes, LAYOUT.CMember.node), 0x303n, "the node identity round-trips");
    const view = new DataView(bytes.buffer);
    assertEqual(
      view.getUint32(LAYOUT.CMember.weight, true),
      5,
      "the weight is stored little-endian",
    );
  });

  test("marshaller.alloc-zero-length", async () => {
    const runtime = await loadUvr(await uvrWasmBytes());
    const ptr = alloc(runtime.exports, 0);
    free(runtime.exports, ptr, 0);
    const next = alloc(runtime.exports, 64);
    assert(next !== 0, "the allocator still serves after a zero-length round trip");
    free(runtime.exports, next, 64);
  });

  test("replica.provision-absent-own-refused", async () => {
    const runtime = await loadUvr(await uvrWasmBytes());
    const message = assertThrows(
      () =>
        provisionReplica({
          module: runtime,
          own: 2,
          roster: [{ system: 1, node: 1, weight: 1 }],
          primaryTimeout: 25,
        }),
      "an own identity absent from the roster is refused",
    );
    assert(
      message.includes("provisioning refused") &&
        message.includes("own identity is absent from the roster"),
      `the refusal names the seam's reason: ${message}`,
    );
  });

  test("replica.stampout-two-instances", async () => {
    const bytes = await uvrWasmBytes();
    const first = await loadUvr(bytes);
    const second = await loadUvr(bytes);
    const left = provisionReplica({
      module: first,
      own: 1,
      roster: [{ system: 1, node: 1, weight: 1 }],
      primaryTimeout: 25,
    });
    const right = provisionReplica({
      module: second,
      own: 1,
      roster: [{ system: 1, node: 1, weight: 1 }],
      primaryTimeout: 25,
    });
    assertEqual(left.own, 1n, "the first stamp-out reports its identity");
    assertEqual(right.own, 1n, "the second stamp-out reports its identity");
    left.free();
    right.free();
  });
}
