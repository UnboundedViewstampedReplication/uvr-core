/**
 * The scenario-channel battery (ticket 1670 — the story INSIDE the
 * backend): `tape_open` carries the nemesis script, the Worker spools
 * the story blind from the request, and THE GOLDEN holds — the story
 * request reproduces `browser/web/tape/story-tape-uvr-default.json`
 * BYTE-FOR-BYTE (the determinism law over the scenario channel). A
 * malformed scenario refuses BY NAME at the seam (schema and semantic);
 * a FRESH SEED with the same scenario tells a fresh story whose beats
 * are checked twice: at the tape (S1-S3, fail closed naming the missing
 * Plain assertions: the same module runs under bun and in the browser.
 */
import { uvrWasmBytes } from "./artifact.mjs";
import { assert, assertEqual, test } from "./harness.mjs";
import { pageStorage } from "./wrapper-driver.mjs";
import { hex32 } from "../web/bytes.mjs";
import { createTapeBackend } from "../web/tape/backend.mjs";
import { validateTapeSlab } from "../web/validators.mjs";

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
