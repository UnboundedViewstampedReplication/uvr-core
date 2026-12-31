/**
 * The WASM seam battery (design v2, slices 1–2 + the 1664 amendment):
 * `uvr-timeline.wasm` through its six exports — the version word checked
 * before the first call (I11), the golden law ACROSS THE SEAM (the same
 * fixed tape through Rust yields byte-identical timeline blocks in Rust
 * and from JS, and the JS round trip parse → validate → stringify is
 * byte-identical too: amendment 1's cross-language canonical-order
 * proof), the refusal law (a corrupt tape returns 0, the record is
 * named with its error pairs, the string frees exactly once — I12), the
 * committed fixture transforming through the seam with the schedule
 * laws and its WALL TIME (the operator's question), and purity (same
 * bytes in, byte-identical bytes out — I1/I2). Plain assertions: the
 * same module runs under bun and in the browser; the wasm must be built
 * (`make wasm-timeline`) or every row fails by name.
 */
import { validateTimelineBlock, validateTimelineRow } from "../web/validators.mjs";
import { assert, assertEqual, test } from "./harness.mjs";

/**
 * The design section 2.1 worked example — the SAME input file the Rust
 * battery pins (byte-identical copy; the golden is pinned with the code
 * on both sides of the seam).
 */
const GOLDEN_IN = "{\"_type\":\"slab\",\"run_id\":\"golden\",\"index\":0,\"from\":0,\"to\":10000,\"first_seq\":0,\"last_seq\":833,\"seed\":\"golden\",\"seed_hash\":\"2b72c88efe37d9c4\",\"topology\":{\"members\":[{\"system\":\"00000000000000000000000000000001\",\"node\":\"00000000000000000000000000000001\",\"weight\":1},{\"system\":\"00000000000000000000000000000002\",\"node\":\"00000000000000000000000000000002\",\"weight\":1},{\"system\":\"00000000000000000000000000000003\",\"node\":\"00000000000000000000000000000003\",\"weight\":1}]},\"config\":{\"slab_ms\":10000,\"replica_count\":3,\"tick_mean_ms\":100,\"tick_jitter_ms\":25,\"primary_timeout_ticks\":25,\"latency_base_ms\":12,\"latency_jitter_ms\":6,\"client_interval_ms\":500},\"events\":[{\"_type\":\"msg_send\",\"at\":5712,\"seq\":812,\"id\":41,\"from\":\"00000000000000000000000000000001\",\"to\":\"00000000000000000000000000000002\",\"sent\":5712,\"arrive\":5719,\"bytes\":64},{\"_type\":\"msg_recv\",\"at\":5719,\"seq\":830,\"id\":41,\"from\":\"00000000000000000000000000000001\",\"to\":\"00000000000000000000000000000002\",\"outcome\":\"answered\"},{\"_type\":\"log_write\",\"at\":5720,\"seq\":833,\"host\":\"00000000000000000000000000000002\",\"slot\":7,\"era\":0,\"view\":1,\"msb\":\"1\",\"lsb\":\"42\"}]}";

/**
 * The golden timeline block: `transform(GOLDEN_IN)` as the Rust crate
 * produced it (uvr-timeline/tests/transform.rs pins the same bytes).
 */
const GOLDEN_OUT = "{\"contract\":\"timeline/1\",\"index\":0,\"from\":0,\"to\":10000,\"first_seq\":0,\"last_seq\":207,\"rows\":[{\"_type\":\"tick\",\"at\":0,\"seq\":0},{\"_type\":\"tick\",\"at\":50,\"seq\":1},{\"_type\":\"tick\",\"at\":100,\"seq\":2},{\"_type\":\"tick\",\"at\":150,\"seq\":3},{\"_type\":\"tick\",\"at\":200,\"seq\":4},{\"_type\":\"tick\",\"at\":250,\"seq\":5},{\"_type\":\"tick\",\"at\":300,\"seq\":6},{\"_type\":\"tick\",\"at\":350,\"seq\":7},{\"_type\":\"tick\",\"at\":400,\"seq\":8},{\"_type\":\"tick\",\"at\":450,\"seq\":9},{\"_type\":\"tick\",\"at\":500,\"seq\":10},{\"_type\":\"tick\",\"at\":550,\"seq\":11},{\"_type\":\"tick\",\"at\":600,\"seq\":12},{\"_type\":\"tick\",\"at\":650,\"seq\":13},{\"_type\":\"tick\",\"at\":700,\"seq\":14},{\"_type\":\"tick\",\"at\":750,\"seq\":15},{\"_type\":\"tick\",\"at\":800,\"seq\":16},{\"_type\":\"tick\",\"at\":850,\"seq\":17},{\"_type\":\"tick\",\"at\":900,\"seq\":18},{\"_type\":\"tick\",\"at\":950,\"seq\":19},{\"_type\":\"tick\",\"at\":1000,\"seq\":20},{\"_type\":\"tick\",\"at\":1050,\"seq\":21},{\"_type\":\"tick\",\"at\":1100,\"seq\":22},{\"_type\":\"tick\",\"at\":1150,\"seq\":23},{\"_type\":\"tick\",\"at\":1200,\"seq\":24},{\"_type\":\"tick\",\"at\":1250,\"seq\":25},{\"_type\":\"tick\",\"at\":1300,\"seq\":26},{\"_type\":\"tick\",\"at\":1350,\"seq\":27},{\"_type\":\"tick\",\"at\":1400,\"seq\":28},{\"_type\":\"tick\",\"at\":1450,\"seq\":29},{\"_type\":\"tick\",\"at\":1500,\"seq\":30},{\"_type\":\"tick\",\"at\":1550,\"seq\":31},{\"_type\":\"tick\",\"at\":1600,\"seq\":32},{\"_type\":\"tick\",\"at\":1650,\"seq\":33},{\"_type\":\"tick\",\"at\":1700,\"seq\":34},{\"_type\":\"tick\",\"at\":1750,\"seq\":35},{\"_type\":\"tick\",\"at\":1800,\"seq\":36},{\"_type\":\"tick\",\"at\":1850,\"seq\":37},{\"_type\":\"tick\",\"at\":1900,\"seq\":38},{\"_type\":\"tick\",\"at\":1950,\"seq\":39},{\"_type\":\"tick\",\"at\":2000,\"seq\":40},{\"_type\":\"tick\",\"at\":2050,\"seq\":41},{\"_type\":\"tick\",\"at\":2100,\"seq\":42},{\"_type\":\"tick\",\"at\":2150,\"seq\":43},{\"_type\":\"tick\",\"at\":2200,\"seq\":44},{\"_type\":\"tick\",\"at\":2250,\"seq\":45},{\"_type\":\"tick\",\"at\":2300,\"seq\":46},{\"_type\":\"tick\",\"at\":2350,\"seq\":47},{\"_type\":\"tick\",\"at\":2400,\"seq\":48},{\"_type\":\"tick\",\"at\":2450,\"seq\":49},{\"_type\":\"tick\",\"at\":2500,\"seq\":50},{\"_type\":\"tick\",\"at\":2550,\"seq\":51},{\"_type\":\"tick\",\"at\":2600,\"seq\":52},{\"_type\":\"tick\",\"at\":2650,\"seq\":53},{\"_type\":\"tick\",\"at\":2700,\"seq\":54},{\"_type\":\"tick\",\"at\":2750,\"seq\":55},{\"_type\":\"tick\",\"at\":2800,\"seq\":56},{\"_type\":\"tick\",\"at\":2850,\"seq\":57},{\"_type\":\"tick\",\"at\":2900,\"seq\":58},{\"_type\":\"tick\",\"at\":2950,\"seq\":59},{\"_type\":\"tick\",\"at\":3000,\"seq\":60},{\"_type\":\"tick\",\"at\":3050,\"seq\":61},{\"_type\":\"tick\",\"at\":3100,\"seq\":62},{\"_type\":\"tick\",\"at\":3150,\"seq\":63},{\"_type\":\"tick\",\"at\":3200,\"seq\":64},{\"_type\":\"tick\",\"at\":3250,\"seq\":65},{\"_type\":\"tick\",\"at\":3300,\"seq\":66},{\"_type\":\"tick\",\"at\":3350,\"seq\":67},{\"_type\":\"tick\",\"at\":3400,\"seq\":68},{\"_type\":\"tick\",\"at\":3450,\"seq\":69},{\"_type\":\"tick\",\"at\":3500,\"seq\":70},{\"_type\":\"tick\",\"at\":3550,\"seq\":71},{\"_type\":\"tick\",\"at\":3600,\"seq\":72},{\"_type\":\"tick\",\"at\":3650,\"seq\":73},{\"_type\":\"tick\",\"at\":3700,\"seq\":74},{\"_type\":\"tick\",\"at\":3750,\"seq\":75},{\"_type\":\"tick\",\"at\":3800,\"seq\":76},{\"_type\":\"tick\",\"at\":3850,\"seq\":77},{\"_type\":\"tick\",\"at\":3900,\"seq\":78},{\"_type\":\"tick\",\"at\":3950,\"seq\":79},{\"_type\":\"tick\",\"at\":4000,\"seq\":80},{\"_type\":\"tick\",\"at\":4050,\"seq\":81},{\"_type\":\"tick\",\"at\":4100,\"seq\":82},{\"_type\":\"tick\",\"at\":4150,\"seq\":83},{\"_type\":\"tick\",\"at\":4200,\"seq\":84},{\"_type\":\"tick\",\"at\":4250,\"seq\":85},{\"_type\":\"tick\",\"at\":4300,\"seq\":86},{\"_type\":\"tick\",\"at\":4350,\"seq\":87},{\"_type\":\"tick\",\"at\":4400,\"seq\":88},{\"_type\":\"tick\",\"at\":4450,\"seq\":89},{\"_type\":\"tick\",\"at\":4500,\"seq\":90},{\"_type\":\"tick\",\"at\":4550,\"seq\":91},{\"_type\":\"tick\",\"at\":4600,\"seq\":92},{\"_type\":\"tick\",\"at\":4650,\"seq\":93},{\"_type\":\"tick\",\"at\":4700,\"seq\":94},{\"_type\":\"tick\",\"at\":4750,\"seq\":95},{\"_type\":\"tick\",\"at\":4800,\"seq\":96},{\"_type\":\"tick\",\"at\":4850,\"seq\":97},{\"_type\":\"tick\",\"at\":4900,\"seq\":98},{\"_type\":\"tick\",\"at\":4950,\"seq\":99},{\"_type\":\"tick\",\"at\":5000,\"seq\":100},{\"_type\":\"tick\",\"at\":5050,\"seq\":101},{\"_type\":\"tick\",\"at\":5100,\"seq\":102},{\"_type\":\"tick\",\"at\":5150,\"seq\":103},{\"_type\":\"tick\",\"at\":5200,\"seq\":104},{\"_type\":\"tick\",\"at\":5250,\"seq\":105},{\"_type\":\"tick\",\"at\":5300,\"seq\":106},{\"_type\":\"tick\",\"at\":5350,\"seq\":107},{\"_type\":\"tick\",\"at\":5400,\"seq\":108},{\"_type\":\"tick\",\"at\":5450,\"seq\":109},{\"_type\":\"tick\",\"at\":5500,\"seq\":110},{\"_type\":\"tick\",\"at\":5550,\"seq\":111},{\"_type\":\"tick\",\"at\":5600,\"seq\":112},{\"_type\":\"tick\",\"at\":5650,\"seq\":113},{\"_type\":\"tick\",\"at\":5700,\"seq\":114},{\"_type\":\"put\",\"at\":5712,\"seq\":115,\"subject\":\"ball:41\",\"draw\":{\"kind\":\"ball\",\"from\":1,\"to\":2}},{\"_type\":\"move\",\"at\":5712,\"seq\":116,\"subject\":\"ball:41\",\"keys\":[{\"at\":5712,\"v\":0},{\"at\":5719,\"v\":1}]},{\"_type\":\"put\",\"at\":5712,\"seq\":117,\"subject\":\"words\",\"draw\":{\"kind\":\"words\",\"text\":\"playing \u00b7 playhead 5.712 s of 0.000\u201310.000 s buffered \u00b7 n1 follower view 0 era 0 \u00b7 n2 follower view 0 era 0 \u00b7 n3 follower view 0 era 0\"}},{\"_type\":\"tick\",\"at\":5715,\"seq\":118},{\"_type\":\"take\",\"at\":5719,\"seq\":119,\"subject\":\"ball:41\"},{\"_type\":\"put\",\"at\":5719,\"seq\":120,\"subject\":\"words\",\"draw\":{\"kind\":\"words\",\"text\":\"playing \u00b7 playhead 5.719 s of 0.000\u201310.000 s buffered \u00b7 n1 follower view 0 era 0 \u00b7 n2 follower view 0 era 0 \u00b7 n3 follower view 0 era 0\"}},{\"_type\":\"put\",\"at\":5720,\"seq\":121,\"subject\":\"cell:2:7\",\"draw\":{\"kind\":\"cell\",\"node\":2,\"slot\":7,\"view\":1,\"tint\":1,\"committed\":false,\"applied\":false}},{\"_type\":\"put\",\"at\":5720,\"seq\":122,\"subject\":\"words\",\"draw\":{\"kind\":\"words\",\"text\":\"playing \u00b7 playhead 5.720 s of 0.000\u201310.000 s buffered \u00b7 n1 follower view 0 era 0 \u00b7 n2 follower view 0 era 0 \u00b7 n3 follower view 0 era 0\"}},{\"_type\":\"tick\",\"at\":5750,\"seq\":123},{\"_type\":\"tick\",\"at\":5800,\"seq\":124},{\"_type\":\"tick\",\"at\":5850,\"seq\":125},{\"_type\":\"tick\",\"at\":5900,\"seq\":126},{\"_type\":\"tick\",\"at\":5950,\"seq\":127},{\"_type\":\"tick\",\"at\":6000,\"seq\":128},{\"_type\":\"tick\",\"at\":6050,\"seq\":129},{\"_type\":\"tick\",\"at\":6100,\"seq\":130},{\"_type\":\"tick\",\"at\":6150,\"seq\":131},{\"_type\":\"tick\",\"at\":6200,\"seq\":132},{\"_type\":\"tick\",\"at\":6250,\"seq\":133},{\"_type\":\"tick\",\"at\":6300,\"seq\":134},{\"_type\":\"tick\",\"at\":6350,\"seq\":135},{\"_type\":\"tick\",\"at\":6400,\"seq\":136},{\"_type\":\"tick\",\"at\":6450,\"seq\":137},{\"_type\":\"tick\",\"at\":6500,\"seq\":138},{\"_type\":\"tick\",\"at\":6550,\"seq\":139},{\"_type\":\"tick\",\"at\":6600,\"seq\":140},{\"_type\":\"tick\",\"at\":6650,\"seq\":141},{\"_type\":\"tick\",\"at\":6700,\"seq\":142},{\"_type\":\"tick\",\"at\":6750,\"seq\":143},{\"_type\":\"tick\",\"at\":6800,\"seq\":144},{\"_type\":\"tick\",\"at\":6850,\"seq\":145},{\"_type\":\"tick\",\"at\":6900,\"seq\":146},{\"_type\":\"tick\",\"at\":6950,\"seq\":147},{\"_type\":\"tick\",\"at\":7000,\"seq\":148},{\"_type\":\"tick\",\"at\":7050,\"seq\":149},{\"_type\":\"tick\",\"at\":7100,\"seq\":150},{\"_type\":\"tick\",\"at\":7150,\"seq\":151},{\"_type\":\"tick\",\"at\":7200,\"seq\":152},{\"_type\":\"tick\",\"at\":7250,\"seq\":153},{\"_type\":\"tick\",\"at\":7300,\"seq\":154},{\"_type\":\"tick\",\"at\":7350,\"seq\":155},{\"_type\":\"tick\",\"at\":7400,\"seq\":156},{\"_type\":\"tick\",\"at\":7450,\"seq\":157},{\"_type\":\"tick\",\"at\":7500,\"seq\":158},{\"_type\":\"tick\",\"at\":7550,\"seq\":159},{\"_type\":\"tick\",\"at\":7600,\"seq\":160},{\"_type\":\"tick\",\"at\":7650,\"seq\":161},{\"_type\":\"tick\",\"at\":7700,\"seq\":162},{\"_type\":\"tick\",\"at\":7750,\"seq\":163},{\"_type\":\"tick\",\"at\":7800,\"seq\":164},{\"_type\":\"tick\",\"at\":7850,\"seq\":165},{\"_type\":\"tick\",\"at\":7900,\"seq\":166},{\"_type\":\"tick\",\"at\":7950,\"seq\":167},{\"_type\":\"tick\",\"at\":8000,\"seq\":168},{\"_type\":\"tick\",\"at\":8050,\"seq\":169},{\"_type\":\"tick\",\"at\":8100,\"seq\":170},{\"_type\":\"tick\",\"at\":8150,\"seq\":171},{\"_type\":\"tick\",\"at\":8200,\"seq\":172},{\"_type\":\"tick\",\"at\":8250,\"seq\":173},{\"_type\":\"tick\",\"at\":8300,\"seq\":174},{\"_type\":\"tick\",\"at\":8350,\"seq\":175},{\"_type\":\"tick\",\"at\":8400,\"seq\":176},{\"_type\":\"tick\",\"at\":8450,\"seq\":177},{\"_type\":\"tick\",\"at\":8500,\"seq\":178},{\"_type\":\"tick\",\"at\":8550,\"seq\":179},{\"_type\":\"tick\",\"at\":8600,\"seq\":180},{\"_type\":\"tick\",\"at\":8650,\"seq\":181},{\"_type\":\"tick\",\"at\":8700,\"seq\":182},{\"_type\":\"tick\",\"at\":8750,\"seq\":183},{\"_type\":\"tick\",\"at\":8800,\"seq\":184},{\"_type\":\"tick\",\"at\":8850,\"seq\":185},{\"_type\":\"tick\",\"at\":8900,\"seq\":186},{\"_type\":\"tick\",\"at\":8950,\"seq\":187},{\"_type\":\"tick\",\"at\":9000,\"seq\":188},{\"_type\":\"tick\",\"at\":9050,\"seq\":189},{\"_type\":\"tick\",\"at\":9100,\"seq\":190},{\"_type\":\"tick\",\"at\":9150,\"seq\":191},{\"_type\":\"tick\",\"at\":9200,\"seq\":192},{\"_type\":\"tick\",\"at\":9250,\"seq\":193},{\"_type\":\"tick\",\"at\":9300,\"seq\":194},{\"_type\":\"tick\",\"at\":9350,\"seq\":195},{\"_type\":\"tick\",\"at\":9400,\"seq\":196},{\"_type\":\"tick\",\"at\":9450,\"seq\":197},{\"_type\":\"tick\",\"at\":9500,\"seq\":198},{\"_type\":\"tick\",\"at\":9550,\"seq\":199},{\"_type\":\"tick\",\"at\":9600,\"seq\":200},{\"_type\":\"tick\",\"at\":9650,\"seq\":201},{\"_type\":\"tick\",\"at\":9700,\"seq\":202},{\"_type\":\"tick\",\"at\":9750,\"seq\":203},{\"_type\":\"tick\",\"at\":9800,\"seq\":204},{\"_type\":\"tick\",\"at\":9850,\"seq\":205},{\"_type\":\"tick\",\"at\":9900,\"seq\":206},{\"_type\":\"tick\",\"at\":9950,\"seq\":207}]}";

/** The committed conformance fixture (read-only), three tape slabs. */
const FIXTURE_URL = new URL("../web/uvrscope/fixtures/tape-fixture-uvr-default.json", import.meta.url);

/** The wasm module's expected version word (I11). */
const EXPECTED_VERSION = 1;

/** One memoised load: named refusal when the artifact is not built. */
/** @type {Promise<WebAssembly.Exports> | null} */
let wasmPromise = null;

/**
 * Loads and instantiates the transformer (no imports — the same law the
 * core's loader applies: an instantiation with `{}` proves it).
 *
 * @returns {Promise<WebAssembly.Exports>}
 */
function loadWasm() {
  if (wasmPromise === null) {
    wasmPromise = (async () => {
      const response = await fetch(new URL("../wasm/uvr-timeline.wasm", import.meta.url));
      assert(
        response.ok,
        `browser/wasm/uvr-timeline.wasm is missing — run \`make wasm-timeline\` (HTTP ${String(response.status)})`,
      );
      const bytes = await response.arrayBuffer();
      const { instance } = await WebAssembly.instantiate(bytes, {});
      return instance.exports;
    })();
  }
  return wasmPromise;
}

/**
 * One transform call through the seam: alloc, write, call, copy, free.
 * A packed 0 means refused — the named error is taken and freed exactly
 * once (I12) and the test receives it.
 *
 * @param {WebAssembly.Exports} exports the transformer's exports
 * @param {string} input one tape block, JSON
 * @returns {{ ok: string } | { error: string }} the block or the refusal
 */
function callTransform(exports, input) {
  const encoder = new TextEncoder();
  const payload = encoder.encode(input);
  const memory = /** @type {WebAssembly.Memory} */ (exports.memory);
  const alloc = /** @type {(len: number) => number} */ (exports.uvr_timeline_alloc);
  const free = /** @type {(ptr: number, len: number) => void} */ (exports.uvr_timeline_free);
  const transform = /** @type {(ptr: number, len: number) => bigint} */ (
    exports.uvr_timeline_transform
  );
  const inPtr = alloc(payload.length);
  new Uint8Array(memory.buffer, inPtr, payload.length).set(payload);
  const packed = transform(inPtr, payload.length);
  free(inPtr, payload.length);
  if (packed === 0n) {
    const lastError = /** @type {() => number} */ (exports.uvr_timeline_last_error);
    const stringFree = /** @type {(ptr: number) => void} */ (exports.uvr_timeline_string_free);
    const errorPtr = lastError();
    if (errorPtr === 0) {
      return { error: "the seam refused without naming (contract breach)" };
    }
    const view = new Uint8Array(memory.buffer, errorPtr);
    let end = 0;
    while (view[end] !== 0) {
      end += 1;
    }
    const message = new TextDecoder().decode(view.subarray(0, end));
    stringFree(errorPtr);
    return { error: message };
  }
  const wide = BigInt.asUintN(64, packed);
  const outPtr = Number(wide >> 32n);
  const outLen = Number(wide & 0xffffffffn);
  const out = new Uint8Array(memory.buffer, outPtr, outLen).slice();
  free(outPtr, outLen);
  return { ok: new TextDecoder().decode(out) };
}

/**
 * Asserts a transform refusal, returning the named message.
 *
 * @param {WebAssembly.Exports} exports
 * @param {string} input
 * @param {string} needle what the name must carry
 * @returns {string} the name
 */
function refused(exports, input, needle) {
  const result = callTransform(exports, input);
  if ("ok" in result) {
    throw new Error(`expected a refusal, got: ${result.ok.slice(0, 200)}`);
  }
  assert(
    result.error.includes(needle),
    `the refusal names ${JSON.stringify(needle)}: ${result.error}`,
  );
  return result.error;
}

/**
 * Registers the WASM seam batteries.
 *
 * @returns {void}
 */
export function registerTimelineWasmTests() {
  test("timeline-wasm.the-version-word-and-six-exports-cross-the-seam", async () => {
    const exports = await loadWasm();
    const version = /** @type {() => number} */ (exports.uvr_timeline_abi_version);
    assertEqual(typeof version, "function", "uvr_timeline_abi_version exists");
    assertEqual(version(), EXPECTED_VERSION, "the version word matches before the first call (I11)");
    for (const name of [
      "uvr_timeline_alloc",
      "uvr_timeline_free",
      "uvr_timeline_transform",
      "uvr_timeline_last_error",
      "uvr_timeline_string_free",
    ]) {
      assert(name in exports, `${name} is exported`);
    }
    assert("memory" in exports, "the linear memory backs the seam");
  });

  test("timeline-wasm.the-golden-block-is-byte-identical-across-the-seam", async () => {
    const exports = await loadWasm();
    const result = callTransform(exports, GOLDEN_IN);
    assert("ok" in result, `the golden transform succeeds: ${"error" in result ? result.error : ""}`);
    if (!("ok" in result)) {
      return;
    }
    assertEqual(
      result.ok,
      GOLDEN_OUT,
      "Rust produced bytes, JS received the same bytes: the golden law spans the languages (I9)",
    );
    // Amendment 1's JS-side proof: parse → validate both barrels →
    // stringify is byte-identical — construction order survives the
    // language boundary in both directions.
    const parsed = JSON.parse(result.ok);
    assertEqual(validateTimelineBlock(parsed).length, 0, "the block validates in JS (contract OUT, I10)");
    const rows = parsed.rows;
    assert(Array.isArray(rows) && rows.length > 0, "the block carries rows");
    for (const row of rows) {
      assertEqual(validateTimelineRow(row).length, 0, `row validates in JS: ${JSON.stringify(row).slice(0, 120)}`);
    }
    assertEqual(
      JSON.stringify(parsed),
      GOLDEN_OUT,
      "the JS round trip is byte-identical: the canonical field order is one law, two expressions",
    );
  });

  test("timeline-wasm.a-corrupt-tape-is-refused-by-name-and-the-string-frees-once", async () => {
    const exports = await loadWasm();
    // A corrupt EVENT inside a schema-valid envelope: named by slab and
    // event with its error pairs (I10/I12).
    const golden = JSON.parse(GOLDEN_IN);
    golden.events[0].seq = "eighty";
    const name = refused(exports, JSON.stringify(golden), "tape slab 0, event 0");
    assert(
      name.includes("instancePath") || name.includes("/seq"),
      `the refusal carries the error pairs: ${name}`,
    );
    // Not JSON at all: the parse refusal.
    refused(exports, "{nope", "tape block parse");
    // The error string is TAKEN: a second read answers 0 (freed exactly
    // once — the caller's single string_free cannot double-free).
    const lastError = /** @type {() => number} */ (exports.uvr_timeline_last_error);
    assertEqual(lastError(), 0, "the pending error was already taken");
  });

  test("timeline-wasm.the-fixture-slab-transforms-with-the-schedule-laws-and-a-wall-time", async () => {
    const exports = await loadWasm();
    const response = await fetch(FIXTURE_URL);
    assert(response.ok, `the committed fixture fetches (HTTP ${String(response.status)})`);
    const fixture = await response.json();
    const slab = fixture[0];
    assert(slab !== undefined, "the fixture's first tape block exists");
    const input = JSON.stringify(slab);
    const started = performance.now();
    const result = callTransform(exports, input);
    const wallMs = performance.now() - started;
    assert("ok" in result, `the fixture slab transforms: ${"error" in result ? result.error : ""}`);
    if (!("ok" in result)) {
      return;
    }
    console.log(
      `uvr-timeline.wasm wall: fixture slab 0 (${slab.events.length} events) -> one call in ${wallMs.toFixed(1)} ms`,
    );
    assert(wallMs < 10_000, `the design's budget: well under 10 s, got ${wallMs.toFixed(1)} ms`);
    const block = JSON.parse(result.ok);
    assertEqual(block.contract, "timeline/1", "the block carries the contract word");
    assertEqual(block.index, 0, "the block echoes the slab's index");
    assertEqual(validateTimelineBlock(block).length, 0, "the block validates in JS");
    let lastAt = -1;
    for (let index = 0; index < block.rows.length; index += 1) {
      const row = block.rows[index];
      assertEqual(row.seq, index, "seq is the contiguous row index");
      assert(row.at >= lastAt, `rows are monotone in at: row ${index} at ${String(row.at)} after ${String(lastAt)}`);
      lastAt = row.at;
      assertEqual(validateTimelineRow(row).length, 0, `row ${index} validates in JS`);
      if (row._type === "tick") {
        assertEqual(
          Object.keys(row).join(","),
          "_type,at,seq",
          "tick rows carry no draw effect (I4)",
        );
      }
      assert(
        row.at >= block.from && row.at < block.to,
        `row ${index} stays in its window (drop holds excepted): ${String(row.at)}`,
      );
    }
    // The drop-hold policy row may reach past `to` by design; ensure no
    // OTHER row does (the loop above already covers non-drop rows via
    // subject inspection) — drops are the named exception.
    for (const row of block.rows) {
      if (row._type !== "tick" && !String(row.subject ?? "").startsWith("drop:")) {
        assert(
          row.at >= block.from && row.at < block.to,
          `row stays in the window: ${JSON.stringify(row).slice(0, 100)}`,
        );
      }
    }
  });

  test("timeline-wasm.two-calls-with-the-same-bytes-are-byte-identical", async () => {
    const exports = await loadWasm();
    const first = callTransform(exports, GOLDEN_IN);
    const second = callTransform(exports, GOLDEN_IN);
    assert("ok" in first && "ok" in second, "both calls succeed");
    if ("ok" in first && "ok" in second) {
      assertEqual(first.ok, second.ok, "the seam is pure and idempotent: same bytes in, same bytes out (I1/I2)");
      assertEqual(first.ok, GOLDEN_OUT, "and both equal the pinned golden");
    }
  });
}
