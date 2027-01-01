/**
 * The transport battery: the MOCKED seam, validated BOTH ways with the
 * barrel validators (`browser/web/uvrscope/transport.mjs`). Requests are
 * checked before anything happens; replies are checked before they
 * leave; the client gate checks again at use — the same contract the
 * real Worker will carry at integration.
 */
import { test, assert, assertEqual, assertThrows, assertRejects } from "./harness.mjs";
import { validateTapeRequest, validateTapeSlab } from "../web/validators.mjs";
import { hex32 } from "../web/bytes.mjs";
import { SIM_CONFIG } from "../web/config.mjs";
import { loadFixtureSlabs } from "./uvrscope-fixtures.mjs";
import { FIXTURE_SEED } from "./uvrscope-fixtures.mjs";
import { createTapeBackend } from "../web/tape/backend.mjs";
import { uvrWasmBytes } from "./artifact.mjs";
import { pageStorage } from "./wrapper-driver.mjs";
import { displayBytes, resolveDisplay } from "../web/uvrscope/renderer.mjs";
import { createTimelineTransform } from "../web/uvrscope/transform-seam.mjs";
import {
  DEFAULT_PIPELINE,
  defaultOpenFrame,
  scenarioForPipeline,
  seedForPipeline,
} from "../web/uvrscope/page.mjs";
import {
  createFixtureTransport,
  createWorkerTransport,
  acceptTapeReply,
  genesisMembers,
  tapeOpenFrame,
} from "../web/uvrscope/transport.mjs";

/**
 * A Worker stand-in: posts are captured, the single message listener
 * is driven on demand — enough to prove the seam's serialisation and
 * its client gate headlessly.
 *
 * @returns {{ posts: unknown[], postMessage: (data: unknown) => void, addEventListener: (type: string, listener: (event: { data: unknown }) => void) => void, reply: (data: unknown) => void }}
 */
function fakeWorker() {
  /** @type {unknown[]} */
  const posts = [];
  /** @type {((event: { data: unknown }) => void) | null} */
  let listener = null;
  return {
    posts,
    postMessage: (data) => {
      posts.push(data);
    },
    addEventListener: (type, handler) => {
      if (type === "message") {
        listener = handler;
      }
    },
    reply: (data) => {
      if (listener === null) {
        throw new Error("the worker transport bound no message listener");
      }
      listener({ data });
    },
  };
}

/**
 * Narrows a reply to the slab member, by name.
 *
 * @param {import("../web/uvrscope/transport.mjs").TapeReply} reply
 * @returns {import("../web/tape/generator.mjs").TapeSlab}
 */
function asSlab(reply) {
  if (reply._type !== "slab") {
    throw new Error(`expected a slab reply, got ${reply._type}`);
  }
  return /** @type {import("../web/tape/generator.mjs").TapeSlab} */ (reply);
}

/**
 * Narrows a reply to the refusal member, by name.
 *
 * @param {import("../web/uvrscope/transport.mjs").TapeReply} reply
 * @returns {import("../web/uvrscope/transport.mjs").TapeRefusal}
 */
function asRefusal(reply) {
  if (reply._type !== "tape_refusal") {
    throw new Error(`expected a tape_refusal reply, got ${reply._type}`);
  }
  return /** @type {import("../web/uvrscope/transport.mjs").TapeRefusal} */ (reply);
}

/**
 * The fixture-backed adapter, opened against the real committed tape.
 *
 * @returns {Promise<{ transport: import("../web/uvrscope/transport.mjs").FixtureTransport, slabs: import("../web/tape/generator.mjs").TapeSlab[] }>}
 */
async function opened() {
  const slabs = await loadFixtureSlabs();
  const first = slabs[0];
  if (first === undefined) {
    throw new Error("the fixture tape is empty");
  }
  const transport = createFixtureTransport({ slabs });
  const reply = await transport.send({ _type: "tape_open", seed: FIXTURE_SEED, topology: first.topology });
  assertEqual(reply._type, "slab", "tape_open answers slab zero");
  return { transport, slabs };
}

/** The committed story tape — the golden request's bytes (read-only). */
const STORY_TAPE_URL = new URL("../web/tape/story-tape-uvr-default.json", import.meta.url);

/** How many slabs the recorded story spans. */
const STORY_SLAB_COUNT = 8;

/**
 * One open + the seven next frames through the REAL service — the
 * golden's own path — from any `tape_open` frame.
 *
 * @param {import("../web/uvrscope/transport.mjs").TapeOpenFrame} frame
 * @returns {Promise<Array<Record<string, unknown>>>} the eight spooled slabs
 */
async function spoolViaService(frame) {
  const bytes = await uvrWasmBytes();
  const backend = await createTapeBackend({ bytes, storage: pageStorage() });
  try {
    /** @type {Array<Record<string, unknown>>} */
    const frames = [];
    const first = await backend.handle(frame);
    if (first._type !== "slab") {
      throw new Error(`tape_open refused: ${JSON.stringify(first)}`);
    }
    frames.push(/** @type {any} */ (first));
    const runId = String(first.run_id);
    for (let index = 1; index < STORY_SLAB_COUNT; index += 1) {
      const next = await backend.handle({ _type: "tape_next", run_id: runId, index });
      if (next._type !== "slab") {
        throw new Error(`tape_next ${String(index)} refused: ${JSON.stringify(next)}`);
      }
      frames.push(/** @type {any} */ (next));
    }
    return frames;
  } finally {
    backend.close();
  }
}

/**
 * Registers this battery's tests with the shared harness.
 *
 * @returns {void}
 */
export function registerUvrscopeTransportTests() {
  test("uvrscope.transport.open-yields-slab-zero-validated-and-frozen", async () => {
    const { transport, slabs } = await opened();
    const first = slabs[0];
    const reply = await transport.send({
      _type: "tape_open",
      seed: FIXTURE_SEED,
      topology: first?.topology ?? { members: [] },
    });
    assertEqual(validateTapeSlab(reply).length, 0, "the reply passes the barrel validator");
    assertEqual(reply._type, "slab", "the reply is the slab variant");
    assertEqual(asSlab(reply).index, 0, "the reply is slab zero");
    assert(Object.isFrozen(reply), "the reply is frozen before it leaves");
    const gate = acceptTapeReply(reply);
    assert(Object.isFrozen(gate), "the client gate freezes what it accepts");
    await transport.close();
  });

  test("uvrscope.transport.next-walks-the-buffer-then-holds-by-name", async () => {
    const { transport, slabs } = await opened();
    const runId = slabs[0]?.run_id ?? "";
    const one = asSlab(acceptTapeReply(await transport.send({ _type: "tape_next", run_id: runId, index: 1 })));
    assertEqual(one._type, "slab", "index 1 answers a slab");
    assertEqual(one.index, 1, "index 1 answers slab one");
    const two = asSlab(acceptTapeReply(await transport.send({ _type: "tape_next", run_id: runId, index: 2 })));
    assertEqual(two.index, 2, "index 2 answers slab two");
    const held = acceptTapeReply(await transport.send({ _type: "tape_next", run_id: runId, index: 3 }));
    assertEqual(held._type, "tape_refusal", "past the last fixture the adapter holds with a refusal");
    const refusal = asRefusal(held);
    assert(
      /fixture buffer is held at slab/.test(refusal.reason),
      `the hold is named as the FIXTURE-ONLY line it is (R2: not contract behaviour), got: ${refusal.reason}`,
    );
    assertEqual(validateTapeSlab(refusal).length, 0, "the refusal is a contract-valid union member");
    await transport.close();
  });

  test("uvrscope.transport.refuses-invalid-requests-inbound-by-name", async () => {
    const { transport, slabs } = await opened();
    const nonObject = asRefusal(await transport.send(null));
    assert(/not a tape frame/.test(nonObject.reason), "the refusal names the shape");

    const badType = asRefusal(await transport.send({ _type: "teleport", seed: "x" }));
    assert(/tape_request/.test(badType.reason), "the refusal names the request contract");

    const missing = asRefusal(await transport.send({ _type: "tape_open", seed: FIXTURE_SEED }));
    assert(/tape_request/.test(missing.reason), "the refusal carries the validator's diagnostics");

    // The invalid frames never half-interpreted anything: the walk is intact.
    const runId = slabs[0]?.run_id ?? "";
    const next = asSlab(acceptTapeReply(await transport.send({ _type: "tape_next", run_id: runId, index: 1 })));
    assertEqual(next.index, 1, "the buffer walk survives the refusals untouched");
    assertEqual(validateTapeRequest({ _type: "tape_next", run_id: runId, index: 1 }).length, 0, "the good frame passes the barrel request validator");
    await transport.close();
  });

  test("uvrscope.transport.refuses-stale-run-and-wrong-index-by-name", async () => {
    const { transport, slabs } = await opened();
    const stale = asRefusal(await transport.send({ _type: "tape_next", run_id: "run-404", index: 1 }));
    assert(/unknown or stale/.test(stale.reason), "the stale refusal is named");

    const runId = slabs[0]?.run_id ?? "";
    const wrong = asRefusal(await transport.send({ _type: "tape_next", run_id: runId, index: 2 }));
    assert(/expected index 1/.test(wrong.reason), `the expected index is named, got: ${wrong.reason}`);
    await transport.close();
  });

  test("uvrscope.transport.client-gate-fails-closed-on-a-tampered-reply", async () => {
    const { transport, slabs } = await opened();
    const first = slabs[0];
    assert(first !== undefined, "the fixture slab exists");

    const tampered = { ...first, smuggled: true };
    const message = assertThrows(() => acceptTapeReply(tampered), "an undeclared property is refused at the gate");
    assert(/smuggled/.test(message) || /\//.test(message), `the gate names the diagnostics, got: ${message}`);

    assertThrows(() => acceptTapeReply({ _type: "slab" }), "a hollow slab is refused at the gate");
    assertThrows(() => acceptTapeReply(undefined), "a missing reply is refused at the gate");
    const refusal = await transport.send({ _type: "tape_next", run_id: "nope", index: 1 });
    const accepted = acceptTapeReply(refusal);
    assertEqual(accepted._type, "tape_refusal", "the union's refusal member passes the gate");
    await transport.close();
  });

  test("uvrscope.transport.open-refuses-a-roster-that-is-not-the-engine-genesis-by-name", async () => {
    const { transport } = await opened();
    const count = SIM_CONFIG.replicaCount;

    /**
     * A tape_open frame over an arbitrary roster.
     *
     * @param {Array<{ system: string, node: string, weight: number }>} members
     * @returns {unknown}
     */
    const genesis = (members) => ({ _type: "tape_open", seed: FIXTURE_SEED, topology: { members } });

    const short = asRefusal(await transport.send(genesis([{ system: hex32(1), node: hex32(1), weight: 1 }])));
    assertEqual(
      short.reason,
      `tape_open: the topology names 1 member; this engine provisions ${String(count)}`,
      "a short roster is refused in the engine's own words",
    );

    /** @type {Array<{ system: string, node: string, weight: number }>} */
    const stranger = [];
    for (let position = 1; position <= count; position += 1) {
      const identity = position === 1 ? hex32(9) : hex32(position);
      stranger.push({ system: identity, node: identity, weight: 1 });
    }
    const wrong = asRefusal(await transport.send(genesis(stranger)));
    assertEqual(
      wrong.reason,
      `tape_open: member 1 is not the genesis roster entry ${hex32(1)} with weight 1`,
      "a non-genesis identity is refused in the engine's own words",
    );

    /** @type {Array<{ system: string, node: string, weight: number }>} */
    const heavy = [];
    for (let position = 1; position <= count; position += 1) {
      heavy.push({ system: hex32(position), node: hex32(position), weight: position === 1 ? 2 : 1 });
    }
    const weighted = asRefusal(await transport.send(genesis(heavy)));
    assertEqual(
      weighted.reason,
      `tape_open: member 1 is not the genesis roster entry ${hex32(1)} with weight 1`,
      "a non-unit weight is refused in the engine's own words",
    );
    await transport.close();
  });

  test("uvrscope.transport.worker-transport-posts-one-frame-at-a-time-fifo", async () => {
    const slabs = await loadFixtureSlabs();
    const fake = fakeWorker();
    const transport = createWorkerTransport({ worker: fake });
    const first = transport.send({
      _type: "tape_open",
      seed: FIXTURE_SEED,
      topology: { members: genesisMembers() },
    });
    assertEqual(fake.posts.length, 1, "the first frame posts immediately");
    const second = transport.send({ _type: "tape_next", run_id: "run-1", index: 1 });
    assertEqual(fake.posts.length, 1, "one request is in flight at a time: the second waits");
    fake.reply(slabs[0]);
    const a = asSlab(await first);
    assertEqual(a.index, 0, "the gated reply resolves the first send");
    assertEqual(fake.posts.length, 2, "the reply releases the queued frame");
    fake.reply(slabs[1]);
    const b = asSlab(await second);
    assertEqual(b.index, 1, "replies resolve in post order");
    transport.close();
  });

  test("uvrscope.transport.worker-transport-fails-closed-both-ways", async () => {
    const slabs = await loadFixtureSlabs();
    const fake = fakeWorker();
    const transport = createWorkerTransport({ worker: fake });
    const local = asRefusal(await transport.send(null));
    assertEqual(
      local.reason,
      "tape_request: not a tape frame",
      "an invalid request is refused locally in the service's own words",
    );
    assertEqual(fake.posts.length, 0, "a frame that fails the contract is never posted");

    const pending = transport.send({
      _type: "tape_open",
      seed: FIXTURE_SEED,
      topology: { members: genesisMembers() },
    });
    assertEqual(fake.posts.length, 1, "the good frame posts");
    fake.reply({ ...slabs[0], smuggled: true });
    const message = await assertRejects(() => pending, "a tampered reply is rejected at the client gate");
    assert(
      /smuggled/.test(message) || /\//.test(message),
      `the rejection carries the diagnostics, got: ${message}`,
    );
    transport.close();
  });

  test("uvrscope.transport.reopen-restarts-the-walk-from-slab-zero", async () => {
    const { transport, slabs } = await opened();
    const runId = slabs[0]?.run_id ?? "";
    await transport.send({ _type: "tape_next", run_id: runId, index: 1 });
    const first = slabs[0];
    const again = acceptTapeReply(await transport.send({
      _type: "tape_open",
      seed: FIXTURE_SEED,
      topology: first?.topology ?? { members: [] },
    }));
    assertEqual(again._type, "slab", "a second open restarts at slab zero");
    assertEqual(asSlab(again).index, 0, "the walk's index resets with the restart");
    const next = asSlab(acceptTapeReply(await transport.send({ _type: "tape_next", run_id: runId, index: 1 })));
    assertEqual(next.index, 1, "the walk starts over after the restart");
    await transport.close();
  });

  test("uvrscope.transport.the-default-open-frame-carries-the-golden-scenario", async () => {
    // THE DEFAULT FLIPS: a plain load opens the LIVE story pipe, and
    // that open frame IS the golden request — seed, roster and the
    // three scenario instants — proven byte-for-byte through the real
    // service, and the fixture path opens WITHOUT a scenario.
    const topology = { members: genesisMembers() };
    const frame = defaultOpenFrame(topology);
    assertEqual(validateTapeRequest(frame).length, 0, "the default open frame passes the barrel request validator");
    assertEqual(frame.seed, "story-tape", "the default open carries THE recorded story's seed");
    if (frame.scenario === undefined) {
      throw new Error(`the default open frame carries the scenario (default pipeline: ${DEFAULT_PIPELINE})`);
    }
    const scenario = frame.scenario;
    assert(
      Number.isInteger(scenario.cut_at)
        && Number.isInteger(scenario.fault_arm_at)
        && Number.isInteger(scenario.heal_at)
        && scenario.cut_at <= scenario.fault_arm_at
        && scenario.fault_arm_at <= scenario.heal_at,
      "the scenario is three ordered integer instants (the service's semantic law)",
    );

    // THE GOLDEN: this frame spools the committed story tape
    // byte-for-byte (the service path — the Worker path is R3's).
    const committed = await (await fetch(STORY_TAPE_URL)).text();
    const spooled = await spoolViaService(frame);
    assertEqual(
      JSON.stringify(spooled, null, 1),
      committed,
      "the default open frame IS the golden request — byte-for-byte through the real service",
    );

    // The fixture path stays fixture: no scenario rides it, and the
    // page threads the policy on EVERY open (the restart keeps it).
    assertEqual(
      scenarioForPipeline("fixture"),
      undefined,
      "the fixture path carries no scenario",
    );
    assertEqual(seedForPipeline("fixture"), FIXTURE_SEED, "the fixture path opens the engine's default seed");
    const fixtureFrame = tapeOpenFrame({
      seed: seedForPipeline("fixture"),
      topology,
      scenario: scenarioForPipeline("fixture"),
    });
    assert(!("scenario" in fixtureFrame), "the fixture open frame carries no scenario key");
    assertEqual(validateTapeRequest(fixtureFrame).length, 0, "the fixture frame passes the barrel");

    // The mock gains the same shape: a scenario-carrying frame is a
    // contract-valid request at the fixture transport too.
    const slabs = await loadFixtureSlabs();
    const mock = createFixtureTransport({ slabs });
    const firstSlab = slabs[0];
    assert(firstSlab !== undefined, "the fixture tape carries slab zero");
    const answered = await mock.send(tapeOpenFrame({
      seed: FIXTURE_SEED,
      topology: firstSlab.topology,
      scenario: scenarioForPipeline("real"),
    }));
    assertEqual(answered._type, "slab", "the mock answers a scenario-carrying open (same shape, same barrel)");

    const pageSource = await (await fetch(new URL("../web/uvrscope/page.mjs", import.meta.url))).text();
    assert(/tapeOpenFrame\(/.test(pageSource), "the page builds open frames through the seam's builder");
    assert(
      /scenarioForPipeline\(pipeline\)/.test(pageSource),
      "every open threads the pipeline's scenario — the restart keeps it",
    );
  });

  test("uvrscope.transport.a-new-seed-restart-keeps-the-scenario-and-tells-a-fresh-story", async () => {
    // THE RESTART SEMANTICS (the DoD): a NEW seed re-opens from
    // genesis with the SAME scenario — a fresh universe, a fresh
    // story; the row mints the seed the operator would type.
    const topology = { members: genesisMembers() };
    const freshSeed = `fresh-universe-${String(Date.now())}`;
    const freshFrame = tapeOpenFrame({
      seed: freshSeed,
      topology,
      scenario: scenarioForPipeline(DEFAULT_PIPELINE),
    });
    assertEqual(validateTapeRequest(freshFrame).length, 0, "the fresh open frame passes the barrel");
    if (freshFrame.scenario === undefined) {
      throw new Error(`the new-seed restart keeps the scenario (default pipeline: ${DEFAULT_PIPELINE})`);
    }
    assertEqual(freshFrame.seed, freshSeed, "the restart carries the freshly minted seed");

    const defaultFrame = defaultOpenFrame(topology);
    if (defaultFrame.scenario === undefined) {
      throw new Error(`the default frame carries the scenario (default pipeline: ${DEFAULT_PIPELINE})`);
    }
    assertEqual(
      JSON.stringify(freshFrame.scenario),
      JSON.stringify(defaultFrame.scenario),
      "the scenario rides the fresh-seed open unchanged — same script, fresh universe",
    );

    // Through the REAL service: the fresh seed tells a DIFFERENT
    // story (the events differ — not just the seed field), while both
    // opens answer valid slabs.
    const story = await spoolViaService(defaultFrame);
    const fresh = await spoolViaService(freshFrame);
    /** @type {Array<[string, Array<Record<string, unknown>>]>} */
    const sweeps = [["default", story], ["fresh", fresh]];
    for (const [label, frames] of sweeps) {
      for (const [index, frame] of frames.entries()) {
        assertEqual(
          validateTapeSlab(frame).length,
          0,
          `${label} frame ${String(index)} is a contract-valid slab`,
        );
      }
    }
    assertEqual(fresh[0]?.seed, freshSeed, "the fresh universe opens with the minted seed");
    assert(
      JSON.stringify(fresh.map((frame) => frame.events)) !== JSON.stringify(story.map((frame) => frame.events)),
      "the fresh seed tells a DIFFERENT story than the recorded one (same scenario, fresh draws)",
    );
  });

  test("uvrscope.transport.the-same-seed-restart-replays-byte-identically", async () => {
    // THE RESTART SEMANTICS (the roll-back law): the SAME-seed
    // restart re-opens at t=0 through the REAL Worker and replays
    // byte-identically — slabs, timeline blocks and display bytes.
    const committed = await (await fetch(STORY_TAPE_URL)).text();
    const worker = new Worker(new URL("../web/tape/worker.mjs", import.meta.url), { type: "module" });
    const transport = createWorkerTransport({ worker });
    try {
      /** @returns {Promise<Array<import("../web/tape/generator.mjs").TapeSlab>>} */
      const walk = async () => {
        /** @type {Array<import("../web/tape/generator.mjs").TapeSlab>} */
        const frames = [];
        const first = acceptTapeReply(await transport.send(defaultOpenFrame({ members: genesisMembers() })));
        if (first._type !== "slab") {
          throw new Error(`the default open was refused: ${JSON.stringify(first)}`);
        }
        frames.push(first);
        for (let index = 1; index < STORY_SLAB_COUNT; index += 1) {
          const next = acceptTapeReply(await transport.send({ _type: "tape_next", run_id: first.run_id, index }));
          if (next._type !== "slab") {
            throw new Error(`tape_next ${String(index)} was refused: ${JSON.stringify(next)}`);
          }
          frames.push(next);
        }
        return frames;
      };
      const first = await walk();
      assertEqual(
        JSON.stringify(first, null, 1),
        committed,
        "the default pipe's walk IS the committed story — byte-for-byte through the real Worker",
      );
      const second = await walk(); // the same-seed restart: tape_open again
      assertEqual(
        JSON.stringify(second, null, 1),
        JSON.stringify(first, null, 1),
        "the same-seed restart spools byte-identical slabs",
      );

      const seam = await createTimelineTransform();
      const blocksA = seam.transform(first);
      const blocksB = seam.transform(second);
      assertEqual(
        JSON.stringify(blocksB),
        JSON.stringify(blocksA),
        "the replayed timeline blocks are byte-identical through the real wasm seam",
      );
      const rowsA = /** @type {Array<any>} */ (blocksA.flatMap((block) => block.rows));
      const rowsB = /** @type {Array<any>} */ (blocksB.flatMap((block) => block.rows));
      for (const playhead of [0, 520, 2_000, 3_050, 8_800, 15_000, 36_600, 45_000, 61_040, 119_279]) {
        assertEqual(
          displayBytes(resolveDisplay(rowsB, playhead)),
          displayBytes(resolveDisplay(rowsA, playhead)),
          `the replay at display ${String(playhead)} ms is byte-identical`,
        );
      }
    } finally {
      transport.close();
    }
  });

}
