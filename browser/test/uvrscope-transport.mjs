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
import {
  createFixtureTransport,
  createWorkerTransport,
  acceptTapeReply,
  genesisMembers,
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

}
