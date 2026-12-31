/**
 * The scenario-channel battery (ticket 1670 — the story INSIDE the
 * backend): `tape_open` carries the nemesis script, the Worker spools
 * the story blind from the request, and THE GOLDEN holds — the story
 * request reproduces `browser/web/tape/story-tape-uvr-default.json`
 * BYTE-FOR-BYTE (the determinism law over the scenario channel). A
 * malformed scenario refuses BY NAME at the seam (schema and semantic);
 * a FRESH SEED with the same scenario tells a fresh story whose beats
 * are checked twice: at the tape (S1-S3, fail closed naming the missing
 * beat) and at DISPLAY time through the real wasm warp, using a port of
 * `uvrscope-story-lib`'s nine-claim contract (that file untouched).
 * Plain assertions: the same module runs under bun and in the browser.
 */
import { uvrWasmBytes } from "./artifact.mjs";
import { assert, assertEqual, test } from "./harness.mjs";
import { pageStorage } from "./wrapper-driver.mjs";
import { hex32 } from "../web/bytes.mjs";
import { createTapeBackend } from "../web/tape/backend.mjs";
import { validateTimelineBlock, validateTimelineRow, validateTapeSlab } from "../web/validators.mjs";

/** THE scenario — the cutter's exact instants, now ON THE REQUEST. */
const SCENARIO = Object.freeze({ cut_at: 1_800, fault_arm_at: 4_300, heal_at: 8_000 });

/** The recorded story's seed (the golden request). */
const STORY_SEED = "story-tape";

/** The committed golden tape (read-only). */
const GOLDEN_URL = new URL("../web/tape/story-tape-uvr-default.json", import.meta.url);

/** The genesis topology every open carries. */
const TOPOLOGY = Object.freeze({
  members: [1, 2, 3].map((node) => ({
    system: hex32(node),
    node: hex32(node),
    weight: 1,
  })),
});

/** How many slabs one story spools (the recorded span). */
const SLAB_COUNT = 8;

/** A fresh seed: the same scenario must tell a FRESH story. */
const FRESH_SEED = "fresh-story-2026";

/**
 * Opens a fresh service and spools the whole story through
 * `tape_open` + seven `tape_next` frames — the service path.
 *
 * @param {string} seed the universe's seed
 * @returns {Promise<{ frames: Array<Record<string, unknown>>, bytes: string }>}
 */
async function spool(seed) {
  const bytes = await uvrWasmBytes();
  const backend = await createTapeBackend({ bytes, storage: pageStorage() });
  try {
    /** @type {Array<Record<string, unknown>>} */
    const frames = [];
    const first = await backend.handle({
      _type: "tape_open",
      seed,
      topology: { members: TOPOLOGY.members.map((member) => ({ ...member })) },
      scenario: { ...SCENARIO },
    });
    frames.push(first);
    const runId = String(first.run_id ?? "");
    for (let index = 1; index < SLAB_COUNT; index += 1) {
      const frame = await backend.handle({ _type: "tape_next", run_id: runId, index });
      frames.push(frame);
    }
    for (const [index, frame] of frames.entries()) {
      assertEqual(
        frame._type,
        "slab",
        `frame ${String(index)} is a slab, not a refusal: ${JSON.stringify(frame).slice(0, 200)}`,
      );
      assertEqual(validateTapeSlab(frame).length, 0, `frame ${String(index)} validates`);
    }
    return { frames, bytes: JSON.stringify(frames, null, 1) };
  } finally {
    backend.close();
  }
}

// ---------------------------------------------------------------------------
// The wasm warp, local to this battery (self-contained copy of the seam
// helper: the display gate needs the REAL transform).

/** @type {Promise<WebAssembly.Exports> | null} */
let wasmPromise = null;

/**
 * Loads the transformer (named refusal when absent).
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
      const { instance } = await WebAssembly.instantiate(await response.arrayBuffer(), {});
      return instance.exports;
    })();
  }
  return wasmPromise;
}

/**
 * One transform call with the threaded cursor.
 *
 * @param {WebAssembly.Exports} exports
 * @param {string} input
 * @param {number} displayFrom
 * @returns {{ ok: string } | { error: string }}
 */
function warp(exports, input, displayFrom) {
  const payload = new TextEncoder().encode(input);
  const memory = /** @type {WebAssembly.Memory} */ (exports.memory);
  const alloc = /** @type {(len: number) => number} */ (exports.uvr_timeline_alloc);
  const free = /** @type {(ptr: number, len: number) => void} */ (exports.uvr_timeline_free);
  const transform = /** @type {(ptr: number, len: number, df: number) => bigint} */ (
    exports.uvr_timeline_transform
  );
  const inPtr = alloc(payload.length);
  new Uint8Array(memory.buffer, inPtr, payload.length).set(payload);
  const packed = transform(inPtr, payload.length, displayFrom);
  free(inPtr, payload.length);
  if (packed === 0n) {
    const lastError = /** @type {() => number} */ (exports.uvr_timeline_last_error);
    const errorPtr = lastError();
    const view = new Uint8Array(memory.buffer, errorPtr);
    let end = 0;
    while (view[end] !== 0) {
      end += 1;
    }
    const message = new TextDecoder().decode(view.subarray(0, end));
    /** @type {(ptr: number) => void} */ (exports.uvr_timeline_string_free)(errorPtr);
    return { error: message };
  }
  const wide = BigInt.asUintN(64, packed);
  const outPtr = Number(wide >> 32n);
  const outLen = Number(wide & 0xffffffffn);
  const out = new Uint8Array(memory.buffer, outPtr, outLen).slice();
  free(outPtr, outLen);
  return { ok: new TextDecoder().decode(out) };
}

/** The warp's calibration (design v3, R2) — the ported gate's constants. */
const BEATS = Object.freeze({ glide: 400, tick: 120, timeout: 300, hold: 200 });
/** The opening window every story beat must appear inside (R4). */
const OPENING_MS = 15_000;
/** The density window and floors (R4). */
const DENSITY_MS = 10_000;
const MIN_VOLLEYS = 3;
const MIN_FLIGHT_BEATS = 12;
const MIN_FACT_GROUPS = 15;
/** The whole tape's display-span budget (R4). */
const SPAN_BUDGET_MS = 135_000;

/**
 * Chains the story frames through the real warp, cursor to cursor.
 *
 * @param {Array<Record<string, unknown>>} frames
 * @returns {Promise<Array<Record<string, any>>>} the timeline blocks
 */
async function warpChain(frames) {
  const exports = await loadWasm();
  const blocks = [];
  let cursor = 0;
  for (const frame of frames) {
    const result = warp(exports, JSON.stringify(frame), cursor);
    assert("ok" in result, `the warp succeeds: ${"error" in result ? result.error : ""}`);
    if (!("ok" in result)) {
      break;
    }
    const block = JSON.parse(result.ok);
    assertEqual(validateTimelineBlock(block).length, 0, "each warped block passes the real barrel");
    cursor = block.display_to;
    blocks.push(block);
  }
  return blocks;
}

/**
 * THE PORTED STORY GATE: the nine claims of
 * `uvrscope-story-lib.refuseStoryFixture`, re-implemented here (that
 * file untouched), failing closed with the missing beat IN THE
 * message.
 *
 * @param {Array<Record<string, any>>} blocks the warped story
 * @returns {void} nothing when the story ships
 */
function refuseStory(blocks) {
  const rows = blocks.flatMap((block) => block.rows);

  // 1. Exchange volleys in the opening: distinct ball-put instants.
  const volleys = new Set(
    rows
      .filter(
        (row) =>
          row._type === "put" &&
          row.draw?.kind === "ball" &&
          Number(row.at) < OPENING_MS,
      )
      .map((row) => Number(row.at)),
  );
  if (volleys.size < MIN_VOLLEYS) {
    throw new Error(
      `story gate: only ${String(volleys.size)} exchange volleys in the first ${String(OPENING_MS)} display ms (need ${String(MIN_VOLLEYS)})`,
    );
  }

  // 2. The drop appears and is removed inside the opening.
  const dropPuts = rows.filter(
    (row) => row._type === "put" && String(row.subject ?? "").startsWith("drop:"),
  );
  const hasDrop = dropPuts.some((put) =>
    rows.some(
      (take) =>
        take._type === "take" &&
        take.subject === put.subject &&
        Number(take.at) > Number(put.at),
    ),
  );
  if (
    !hasDrop ||
    dropPuts.every((row) => Number(row.at) >= OPENING_MS)
  ) {
    throw new Error(`story gate: no drop in the first ${String(OPENING_MS)} display ms`);
  }

  // 3. The timeout fire: the glyph's take lands exactly Θ + T + H after
  //    its put (the crate's nemesis-beat schedule law).
  const nemesisBeat = BEATS.hold + BEATS.timeout + BEATS.tick;
  const hasTimeout = rows.some((row) => {
    if (
      row._type !== "put" ||
      !String(row.subject ?? "").startsWith("drop:") ||
      Number(row.at) >= OPENING_MS
    ) {
      return false;
    }
    return rows.some(
      (take) =>
        take._type === "take" &&
        take.subject === row.subject &&
        Number(take.at) === Number(row.at) + nemesisBeat,
    );
  });
  if (!hasTimeout) {
    throw new Error(
      `story gate: no timeout fire (the ${String(nemesisBeat)} ms nemesis beat) in the first ${String(OPENING_MS)} display ms`,
    );
  }

  // 4. The election: a server put that raises the view.
  const hasElection = rows.some(
    (row) =>
      row._type === "put" &&
      row.draw?.kind === "server" &&
      typeof row.draw?.view === "number" &&
      row.draw.view > 0 &&
      Number(row.at) < OPENING_MS,
  );
  if (!hasElection) {
    throw new Error(
      `story gate: no election or view change in the first ${String(OPENING_MS)} display ms`,
    );
  }

  // 5. The commit cascade: a cell re-put that flips committed to true.
  /** @type {Map<string, boolean>} */
  const cellStates = new Map();
  let hasCascade = false;
  for (const row of rows) {
    if (row._type !== "put" || row.draw?.kind !== "cell" || typeof row.subject !== "string") {
      continue;
    }
    const was = cellStates.get(row.subject);
    if (was === false && row.draw?.committed === true && Number(row.at) < OPENING_MS) {
      hasCascade = true;
    }
    cellStates.set(row.subject, row.draw?.committed === true);
  }
  if (!hasCascade) {
    throw new Error(
      `story gate: no commit cascade in the first ${String(OPENING_MS)} display ms`,
    );
  }

  // 6+7. Density floors (groups before flights so each names its own).
  const groups = new Set(
    rows
      .filter((row) => row._type !== "tick" && Number(row.at) < DENSITY_MS)
      .map((row) => Number(row.at)),
  );
  if (groups.size < MIN_FACT_GROUPS) {
    throw new Error(
      `story gate: only ${String(groups.size)} fact-row groups in the first ${String(DENSITY_MS)} display ms (need ${String(MIN_FACT_GROUPS)})`,
    );
  }
  const flights = new Set(
    rows
      .filter(
        (row) => row._type === "put" && row.draw?.kind === "ball" && Number(row.at) < DENSITY_MS,
      )
      .map((row) => Number(row.at)),
  );
  if (flights.size < MIN_FLIGHT_BEATS) {
    throw new Error(
      `story gate: only ${String(flights.size)} flight beats in the first ${String(DENSITY_MS)} display ms (need ${String(MIN_FLIGHT_BEATS)})`,
    );
  }

  // 8. The span budget.
  const displayFrom = Math.min(...blocks.map((block) => Number(block.display_from)));
  const displayTo = Math.max(...blocks.map((block) => Number(block.display_to)));
  const span = displayTo - displayFrom;
  if (span > SPAN_BUDGET_MS) {
    throw new Error(
      `story gate: display span ${String(span)} ms exceeds the ${String(SPAN_BUDGET_MS)} ms budget`,
    );
  }

  // 9. Coverage: four row kinds, six draw kinds (LAST, so beat refusals
  //    always name their beat first).
  const kinds = new Set(rows.map((row) => String(row._type)));
  const missingKinds = ["tick", "put", "take", "move"].filter((kind) => !kinds.has(kind));
  /** @type {Set<string>} */
  const draws = new Set();
  for (const row of rows) {
    if (row._type === "put" && typeof row.draw?.kind === "string") {
      draws.add(row.draw.kind);
    }
  }
  const missingDraws = ["server", "lead", "ball", "drop", "cell", "words"].filter(
    (kind) => !draws.has(kind),
  );
  if (missingKinds.length > 0 || missingDraws.length > 0) {
    throw new Error(
      `story gate: missing row kinds [${missingKinds.join(", ")}] / draw kinds [${missingDraws.join(", ")}]`,
    );
  }
}

/**
 * Registers the scenario-channel batteries.
 *
 * @returns {void}
 */
export function registerTapeScenarioTests() {
  test("tape-scenario.the-story-request-spools-the-committed-tape-byte-for-byte", async () => {
    const response = await fetch(GOLDEN_URL);
    assert(response.ok, `the committed story tape fetches (HTTP ${String(response.status)})`);
    const committed = await response.text();
    const { bytes } = await spool(STORY_SEED);
    assertEqual(
      bytes,
      committed,
      "THE GOLDEN: seed + topology + scenario through the service reproduces the committed tape byte for byte",
    );
  });

  test("tape-scenario.malformed-scenarios-refuse-by-name", async () => {
    const rawBytes = await uvrWasmBytes();
    const make = async () =>
      createTapeBackend({ bytes: rawBytes, storage: pageStorage() });
    // (a) schema: a wrong primitive inside the scenario.
    {
      const backend = await make();
      try {
        const reply = await backend.handle({
          _type: "tape_open",
          seed: STORY_SEED,
          topology: { members: TOPOLOGY.members.map((m) => ({ ...m })) },
          scenario: { cut_at: "1800", fault_arm_at: 4_300, heal_at: 8_000 },
        });
        assertEqual(reply._type, "tape_refusal", "a wrong primitive is refused");
        const reason = "reason" in reply ? String(reply.reason) : "";
        assert(reason.startsWith("tape_request:"), `named at the seam: ${reason}`);
      } finally {
        backend.close();
      }
    }
    // (b) schema: a missing required instant.
    {
      const backend = await make();
      try {
        const reply = await backend.handle({
          _type: "tape_open",
          seed: STORY_SEED,
          topology: { members: TOPOLOGY.members.map((m) => ({ ...m })) },
          scenario: { cut_at: 1_800 },
        });
        assertEqual(reply._type, "tape_refusal", "a missing instant is refused");
        const reason = "reason" in reply ? String(reply.reason) : "";
        assert(reason.includes("fault_arm_at"), `the refusal names the missing instant: ${reason}`);
      } finally {
        backend.close();
      }
    }
    // (c) semantic: the instants out of order.
    {
      const backend = await make();
      try {
        const reply = await backend.handle({
          _type: "tape_open",
          seed: STORY_SEED,
          topology: { members: TOPOLOGY.members.map((m) => ({ ...m })) },
          scenario: { cut_at: 8_000, fault_arm_at: 4_300, heal_at: 1_800 },
        });
        assertEqual(reply._type, "tape_refusal", "an out-of-order script is refused");
        const reason = "reason" in reply ? String(reply.reason) : "";
        assertEqual(
          reason,
          "tape_open: scenario instants must satisfy cut_at <= fault_arm_at <= heal_at",
          "the semantic law names itself",
        );
      } finally {
        backend.close();
      }
    }
  });

  test("tape-scenario.a-fresh-seed-tells-a-fresh-story", async () => {
    const { frames } = await spool(FRESH_SEED);
    /** @type {Array<Record<string, unknown>>} */
    const flat = frames.flatMap((frame) => /** @type {Array<Record<string, unknown>>} */ (frame.events));
    // The seed is fresh: not one byte of the golden's identity. (The
    // run id is the scenario channel's constant name — one live run by
    // the restart law — so freshness rides the seed and its hash.)
    assert(frames.every((frame) => frame.seed === FRESH_SEED), "the fresh seed rides every envelope");
    assert(
      frames.every((frame) => frame.seed_hash !== "8ebb5aa28a4eff0d"),
      "the fresh universe hashes its own seed, never the golden's",
    );
    // The five story beats, at the tape, fail closed NAMING the miss.
    const firstDrop = flat.findIndex((event) => event._type === "msg_drop");
    if (firstDrop < 0) {
      throw new Error("fresh story: no drop (the scripted cut never crossed a send)");
    }
    const commitsBefore = flat.slice(0, firstDrop).filter((e) => e._type === "commit").length;
    if (commitsBefore < 1) {
      throw new Error("fresh story: no full round commits before the drop (S1)");
    }
    const firstFault = flat.findIndex((event) => event._type === "fault");
    if (firstFault <= firstDrop) {
      throw new Error(
        `fresh story: the timeout fire must follow the drop (drop at ${String(firstDrop)}, fault at ${String(firstFault)})`,
      );
    }
    const election = flat.findIndex(
      (event) => event._type === "frontier" && Number(event.view ?? 0) >= 1 && Number(event.seq ?? 0) > 0,
    );
    if (election <= firstDrop) {
      throw new Error("fresh story: no election/view change after the drop");
    }
    const recovery = flat.findIndex(
      (event, index) => index > election && event._type === "commit",
    );
    if (recovery < 0) {
      throw new Error("fresh story: no commit resumes after the election (S3)");
    }
    // Eight slabs, contiguous, validated.
    assertEqual(frames.length, SLAB_COUNT, "the fresh story spools eight slabs");
    /** @type {number | null} */
    let previousLast = null;
    for (const [index, frame] of frames.entries()) {
      assertEqual(validateTapeSlab(frame).length, 0, `fresh slab ${String(index)} validates`);
      if (previousLast !== null) {
        assertEqual(
          frame.first_seq,
          previousLast + 1,
          `fresh slab ${String(index)} continues the sequence`,
        );
      }
      previousLast = Number(frame.last_seq);
    }
  });

  test("tape-scenario.the-fresh-story-passes-the-ported-display-gate", async () => {
    const { frames } = await spool(FRESH_SEED);
    const blocks = await warpChain(frames);
    assertEqual(blocks.length, SLAB_COUNT, "eight timeline blocks");
    refuseStory(blocks); // the ported nine-claim gate, fail closed by name
  });

  test("tape-scenario.the-worker-spools-the-story-byte-identically", async () => {
    const response = await fetch(GOLDEN_URL);
    assert(response.ok, `the committed story tape fetches (HTTP ${String(response.status)})`);
    const committed = await response.text();
    const worker = new Worker(new URL("../web/tape/worker.mjs", import.meta.url), {
      type: "module",
    });
    try {
      /** @type {Array<Record<string, unknown>>} */
      const frames = [];
      /**
       * One frame across the boundary.
       *
       * @param {Record<string, unknown>} frame
       * @returns {Promise<Record<string, unknown>>}
       */
      const ask = (frame) =>
        new Promise((resolve, reject) => {
          const timer = setTimeout(
            () => reject(new Error("the worker did not answer the frame in time")),
            30_000,
          );
          const onMessage = (/** @type {MessageEvent} */ event) => {
            clearTimeout(timer);
            worker.removeEventListener("message", onMessage);
            resolve(/** @type {Record<string, unknown>} */ (event.data));
          };
          worker.addEventListener("message", onMessage);
          worker.postMessage(frame);
        });
      const first = await ask({
        _type: "tape_open",
        seed: STORY_SEED,
        topology: { members: TOPOLOGY.members.map((m) => ({ ...m })) },
        scenario: { ...SCENARIO },
      });
      frames.push(first);
      const runId = String(first.run_id ?? "");
      for (let index = 1; index < SLAB_COUNT; index += 1) {
        frames.push(await ask({ _type: "tape_next", run_id: runId, index }));
      }
      for (const [index, frame] of frames.entries()) {
        assertEqual(
          frame._type,
          "slab",
          `worker frame ${String(index)} is a slab: ${JSON.stringify(frame).slice(0, 160)}`,
        );
      }
      assertEqual(
        JSON.stringify(frames, null, 1),
        committed,
        "THE WORKER spools the story byte-identically through the scenario channel",
      );
    } finally {
      worker.terminate();
    }
  });
}
