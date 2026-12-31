/**
 * The WASM seam battery (design v2 + v3 revision): `uvr-timeline.wasm`
 * through its six exports — the version word 2 checked before the first
 * call (I11) and the version law proven at the JS barrel (v1 blocks and
 * rows refuse BY NAME), the golden law ACROSS the seam (the fixed tape
 * yields byte-identical `timeline/2` blocks in Rust and from JS, and
 * the JS round trip is byte-identical: the canonical-order proof), the
 * threaded `display_from` cursor (I7 prime — the chain and the prefix),
 * the STORY tape warped into its 80-135-second display budget with the
 * R4 opening densities and S1-S3 beats inside the first 15 display
 * seconds, the refusal law (I12), and purity. Plain assertions: the
 * same module runs under bun and in the browser; the wasm must be built
 * (`make wasm-timeline`) or every row fails by name.
 */
import { validateTimelineBlock, validateTimelineRow } from "../web/validators.mjs";
import { assert, assertEqual, test } from "./harness.mjs";

/**
 * The design's worked-example tape — the SAME input file the Rust
 * battery pins (byte-identical copy).
 */
const GOLDEN_IN = "{\"_type\":\"slab\",\"run_id\":\"golden\",\"index\":0,\"from\":0,\"to\":10000,\"first_seq\":0,\"last_seq\":833,\"seed\":\"golden\",\"seed_hash\":\"2b72c88efe37d9c4\",\"topology\":{\"members\":[{\"system\":\"00000000000000000000000000000001\",\"node\":\"00000000000000000000000000000001\",\"weight\":1},{\"system\":\"00000000000000000000000000000002\",\"node\":\"00000000000000000000000000000002\",\"weight\":1},{\"system\":\"00000000000000000000000000000003\",\"node\":\"00000000000000000000000000000003\",\"weight\":1}]},\"config\":{\"slab_ms\":10000,\"replica_count\":3,\"tick_mean_ms\":100,\"tick_jitter_ms\":25,\"primary_timeout_ticks\":25,\"latency_base_ms\":12,\"latency_jitter_ms\":6,\"client_interval_ms\":500},\"events\":[{\"_type\":\"msg_send\",\"at\":5712,\"seq\":812,\"id\":41,\"from\":\"00000000000000000000000000000001\",\"to\":\"00000000000000000000000000000002\",\"sent\":5712,\"arrive\":5719,\"bytes\":64},{\"_type\":\"msg_recv\",\"at\":5719,\"seq\":830,\"id\":41,\"from\":\"00000000000000000000000000000001\",\"to\":\"00000000000000000000000000000002\",\"outcome\":\"answered\"},{\"_type\":\"log_write\",\"at\":5720,\"seq\":833,\"host\":\"00000000000000000000000000000002\",\"slot\":7,\"era\":0,\"view\":1,\"msb\":\"1\",\"lsb\":\"42\"}]}";

/**
 * The golden timeline block: `transform(GOLDEN_IN, 0)` as the Rust
 * crate produced it (uvr-timeline/tests/transform.rs pins the same
 * bytes).
 */
const GOLDEN_OUT = "{\"contract\":\"timeline/2\",\"index\":0,\"logical_from\":0,\"logical_to\":10000,\"display_from\":0,\"display_to\":520,\"first_seq\":0,\"last_seq\":8,\"rows\":[{\"_type\":\"put\",\"at\":0,\"seq\":0,\"src_at\":5712,\"subject\":\"ball:41\",\"draw\":{\"kind\":\"ball\",\"from\":1,\"to\":2}},{\"_type\":\"move\",\"at\":0,\"seq\":1,\"src_at\":5712,\"subject\":\"ball:41\",\"keys\":[{\"at\":0,\"v\":0},{\"at\":400,\"v\":1}]},{\"_type\":\"tick\",\"at\":120,\"seq\":2},{\"_type\":\"tick\",\"at\":240,\"seq\":3},{\"_type\":\"tick\",\"at\":360,\"seq\":4},{\"_type\":\"take\",\"at\":400,\"seq\":5,\"src_at\":5719,\"subject\":\"ball:41\"},{\"_type\":\"put\",\"at\":400,\"seq\":6,\"src_at\":5720,\"subject\":\"cell:2:7\",\"draw\":{\"kind\":\"cell\",\"node\":2,\"slot\":7,\"view\":1,\"tint\":1,\"committed\":false,\"applied\":false}},{\"_type\":\"tick\",\"at\":480,\"seq\":7},{\"_type\":\"put\",\"at\":520,\"seq\":8,\"src_at\":5720,\"subject\":\"words\",\"draw\":{\"kind\":\"words\",\"text\":\"playing \u00b7 playhead 0.520 s of 0.000\u20130.520 s buffered \u00b7 n1 follower view 0 era 0 \u00b7 n2 follower view 0 era 0 \u00b7 n3 follower view 0 era 0\"}}]}";

/** The committed conformance tape (read-only), three tape slabs. */
const FIXTURE_URL = new URL("../web/uvrscope/fixtures/tape-fixture-uvr-default.json", import.meta.url);

/** The committed STORY tape (read-only), eight tape slabs. */
const STORY_URL = new URL("../web/tape/story-tape-uvr-default.json", import.meta.url);

/** The expected version word (I11): timeline/2 crosses as ABI 2. */
const EXPECTED_VERSION = 2;

/** The story's display budget (R2/R4): 80-135 seconds. */
const STORY_MIN_MS = 80_000;
const STORY_MAX_MS = 135_000;

/** One memoised load: named refusal when the artifact is not built. */
/** @type {Promise<WebAssembly.Exports> | null} */
let wasmPromise = null;

/**
 * Loads and instantiates the transformer (no imports — an instantiation
 * with `{}` proves it).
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
 * One transform call through the seam: alloc, write, call (with the
 * threaded cursor), copy, free. A packed 0 means refused — the named
 * error is taken and freed exactly once (I12).
 *
 * @param {WebAssembly.Exports} exports the transformer's exports
 * @param {string} input one tape block, JSON
 * @param {number} [displayFrom] the caller's cursor (I7 prime)
 * @returns {{ ok: string } | { error: string }} the block or the refusal
 */
function callTransform(exports, input, displayFrom = 0) {
  const encoder = new TextEncoder();
  const payload = encoder.encode(input);
  const memory = /** @type {WebAssembly.Memory} */ (exports.memory);
  const alloc = /** @type {(len: number) => number} */ (exports.uvr_timeline_alloc);
  const free = /** @type {(ptr: number, len: number) => void} */ (exports.uvr_timeline_free);
  const transform = /** @type {(ptr: number, len: number, displayFrom: number) => bigint} */ (
    exports.uvr_timeline_transform
  );
  const inPtr = alloc(payload.length);
  new Uint8Array(memory.buffer, inPtr, payload.length).set(payload);
  const packed = transform(inPtr, payload.length, displayFrom);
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
 * Chains a tape file through the seam, cursor to cursor (I7 prime), and
 * returns the blocks with the final cursor.
 *
 * @param {WebAssembly.Exports} exports
 * @param {string | URL} url the tape fixture file
 * @returns {Promise<{ blocks: Array<Record<string, any>>, displayTo: number, wallMs: number }>}
 */
async function chainTape(exports, url) {
  const response = await fetch(url);
  assert(response.ok, `the tape fetches (HTTP ${String(response.status)})`);
  const slabs = await response.json();
  const blocks = [];
  let cursor = 0;
  const started = performance.now();
  for (const slab of slabs) {
    const result = callTransform(exports, JSON.stringify(slab), cursor);
    assert("ok" in result, `slab chains: ${"error" in result ? result.error : ""}`);
    if (!("ok" in result)) {
      break;
    }
    const block = JSON.parse(result.ok);
    assertEqual(block.display_from, cursor, "the cursor threads: display_from is the caller's chain head");
    cursor = block.display_to;
    blocks.push(block);
  }
  const wallMs = performance.now() - started;
  return { blocks, displayTo: cursor, wallMs };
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
    assertEqual(version(), EXPECTED_VERSION, "the version word is 2 before the first call (I11)");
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

  test("timeline-wasm.the-version-law-refuses-v1-at-the-js-barrel", () => {
    // Old blocks refuse BY NAME (the version law bites both contracts).
    const v1Block = {
      contract: "timeline/1",
      index: 0,
      from: 0,
      to: 100,
      first_seq: 0,
      last_seq: 0,
      rows: [],
    };
    const blockErrors = validateTimelineBlock(v1Block);
    assert(blockErrors.length > 0, "a v1 block refuses by name at the JS barrel");
    assert(
      blockErrors.some((error) => String(error.schemaPath).includes("logical_from")),
      `the refusal names the v2 fields: ${JSON.stringify(blockErrors.slice(0, 2))}`,
    );
    const v1Row = { _type: "take", at: 5, seq: 1, subject: "ball:1" };
    const rowErrors = validateTimelineRow(v1Row);
    assert(rowErrors.length > 0, "a v1 row (no src_at) refuses by name");
    assert(
      rowErrors.some((error) => String(error.schemaPath).includes("src_at")),
      `the refusal names src_at: ${JSON.stringify(rowErrors.slice(0, 1))}`,
    );
  });

  test("timeline-wasm.the-golden-block-is-byte-identical-across-the-seam", async () => {
    const exports = await loadWasm();
    const result = callTransform(exports, GOLDEN_IN, 0);
    assert("ok" in result, `the golden transform succeeds: ${"error" in result ? result.error : ""}`);
    if (!("ok" in result)) {
      return;
    }
    assertEqual(
      result.ok,
      GOLDEN_OUT,
      "Rust produced bytes, JS received the same bytes: the golden law spans the languages (I9)",
    );
    const parsed = JSON.parse(result.ok);
    assertEqual(parsed.contract, "timeline/2", "the golden block carries the version word");
    assertEqual(parsed.display_to, 520, "the worked example warps into 520 display ms");
    assertEqual(validateTimelineBlock(parsed).length, 0, "the block validates in JS (I10)");
    for (const row of parsed.rows) {
      assertEqual(validateTimelineRow(row).length, 0, `row validates: ${JSON.stringify(row).slice(0, 80)}`);
    }
    assertEqual(
      JSON.stringify(parsed),
      GOLDEN_OUT,
      "the JS round trip is byte-identical: the canonical field order is one law, two expressions",
    );
  });

  test("timeline-wasm.a-corrupt-tape-is-refused-by-name-and-the-string-frees-once", async () => {
    const exports = await loadWasm();
    const golden = JSON.parse(GOLDEN_IN);
    golden.events[0].seq = "eighty";
    const name = refused(exports, JSON.stringify(golden), "tape slab 0, event 0");
    assert(
      name.includes("instancePath") || name.includes("/seq"),
      `the refusal carries the error pairs: ${name}`,
    );
    refused(exports, "{nope", "tape block parse");
    const lastError = /** @type {() => number} */ (exports.uvr_timeline_last_error);
    assertEqual(lastError(), 0, "the pending error was already taken (freed exactly once)");
  });

  test("timeline-wasm.the-conformance-tape-chains-with-schedule-laws-and-a-wall-time", async () => {
    const exports = await loadWasm();
    const { blocks, displayTo, wallMs } = await chainTape(exports, FIXTURE_URL);
    assertEqual(blocks.length, 3, "three conformance blocks");
    console.log(
      `uvr-timeline.wasm wall: conformance chain -> ${String(displayTo)} display ms in ${wallMs.toFixed(1)} ms`,
    );
    assert(wallMs < 10_000, `well under 10 s, got ${wallMs.toFixed(1)} ms`);
    assert(displayTo < STORY_MAX_MS, "the conformance tape stays inside the story budget");
    for (const block of blocks) {
      assertEqual(validateTimelineBlock(block).length, 0, "each block validates in JS");
      assertEqual(block.contract, "timeline/2", "the version word on every block");
      let lastAt = -1;
      for (let index = 0; index < block.rows.length; index += 1) {
        const row = block.rows[index];
        assertEqual(row.seq, index, "seq is the contiguous row index within its block");
        assert(
          row.at >= lastAt,
          `rows are monotone in display at: row ${String(index)} at ${String(row.at)}`,
        );
        lastAt = row.at;
        assertEqual(validateTimelineRow(row).length, 0, `row ${String(index)} validates in JS`);
        if (row._type === "tick") {
          assertEqual(
            Object.keys(row).join(","),
            "_type,at,seq",
            "tick rows carry no draw effect and no src_at (I4 prime)",
          );
          assertEqual(row.at % 120, 0, "ticks sit on the T grid inside beats");
        }
        if (row._type !== "tick" && !String(row.subject ?? "").startsWith("drop:")) {
          // A words caption may sit exactly AT display_to: it is the
          // final beat's T slot (it speaks at the block's seam).
          const limit = row.subject === "words" ? block.display_to : block.display_to - 1;
          assert(
            row.at >= block.display_from && row.at <= limit,
            `fact rows stay inside their block's display window: ${JSON.stringify(row).slice(0, 100)}`,
          );
        }
      }
    }
  });

  test("timeline-wasm.the-story_tape_warps_into_80_to_135_seconds_with_a_dense_opening", async () => {
    const exports = await loadWasm();
    const { blocks, displayTo, wallMs } = await chainTape(exports, STORY_URL);
    assertEqual(blocks.length, 8, "the story's eight slabs chain cursor to cursor");
    console.log(
      `uvr-timeline.wasm wall: STORY chain (${String(blocks.length)} slabs) -> ${String(displayTo)} display ms in ${wallMs.toFixed(1)} ms`,
    );
    assert(
      displayTo >= STORY_MIN_MS && displayTo <= STORY_MAX_MS,
      `the whole story plays in 80-135 s of display: ${String(displayTo)} ms`,
    );
    // R4's opening densities, per 10 display-seconds in the first 15 s.
    const allRows = blocks.flatMap((block) => block.rows);
    for (const [start, end] of [[0, 10_000], [10_000, 15_000]]) {
      const inBucket = allRows.filter((row) => row.at >= start && row.at < end);
      // A FLIGHT BEAT: a display instant carrying message motion — a
      // landed flight (ball) OR a cut one (drop, whose timeout breath
      // and hold ARE its beat). The nemesis window trades balls for
      // drops; both are flights and both beat.
      const flightInstants = new Set(
        inBucket
          .filter(
            (row) =>
              row._type === "put" &&
              (String(row.subject).startsWith("ball:") || String(row.subject).startsWith("drop:")),
          )
          .map((row) => row.at),
      );
      const groups = new Set(inBucket.filter((row) => row._type !== "tick").map((row) => row.at));
      // R4's densities are RATES (per 10 display-seconds); the second
      // opening bucket is a half window, so its threshold scales with
      // its length.
      const scale = (end - start) / 10_000;
      const flightsNeeded = Math.ceil(12 * scale);
      const groupsNeeded = Math.ceil(15 * scale);
      assert(
        flightInstants.size >= flightsNeeded,
        `the opening bucket [${String(start)},${String(end)}) carries >= ${String(flightsNeeded)} flight beats: ${String(flightInstants.size)}`,
      );
      assert(
        groups.size >= groupsNeeded,
        `the opening bucket [${String(start)},${String(end)}) carries >= ${String(groupsNeeded)} fact-row groups: ${String(groups.size)}`,
      );
    }
    // S1-S3 as DISPLAY beats inside the first 15 seconds (R4).
    const opening = allRows.filter((row) => row.at < 15_000);
    const volleys = new Set(
      opening
        .filter((row) => row._type === "put" && String(row.subject).startsWith("ball:"))
        .map((row) => row.at),
    );
    assert(volleys.size >= 3, `S1: >= 3 exchange volleys in the opening: ${String(volleys.size)}`);
    assert(
      opening.some((row) => row._type === "put" && String(row.subject).startsWith("drop:")),
      "S2: the drop glyph holds in the opening",
    );
    assert(
      opening.some(
        (row) =>
          row._type === "put" &&
          String(row.subject).startsWith("server:") &&
          row.draw?.down === true,
      ),
      "S2: the timeout fire greys the faulted server in the opening",
    );
    assert(
      opening.some(
        (row) =>
          row._type === "put" &&
          String(row.subject).startsWith("server:") &&
          typeof row.draw?.tint === "number" &&
          row.draw.tint > 0,
      ),
      "S2: the election's view change tints a ring in the opening",
    );
    assert(
      opening.some(
        (row) =>
          row._type === "put" &&
          String(row.subject).startsWith("cell:") &&
          row.draw?.committed === true,
      ),
      "S3: the commit cascade flips cells in the opening",
    );
    assert(
      opening.some((row) => row.subject === "words"),
      "the opening speaks: word captions ride the beats",
    );
  });

  test("timeline-wasm.two-calls-with-the-same-bytes-are-byte-identical", async () => {
    const exports = await loadWasm();
    const first = callTransform(exports, GOLDEN_IN, 0);
    const second = callTransform(exports, GOLDEN_IN, 0);
    assert("ok" in first && "ok" in second, "both calls succeed");
    if ("ok" in first && "ok" in second) {
      assertEqual(first.ok, second.ok, "the seam is pure and idempotent over (bytes, cursor)");
      assertEqual(first.ok, GOLDEN_OUT, "and both equal the pinned golden");
    }
  });
}
