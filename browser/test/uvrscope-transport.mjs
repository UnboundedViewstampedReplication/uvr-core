/**
 * The transport battery: the MOCKED seam, validated BOTH ways with the
 * barrel validators (`browser/web/uvrscope/transport.mjs`). Requests are
 * checked before anything happens; replies are checked before they
 * leave; the client gate checks again at use — the same contract the
 * real Worker will carry at integration.
 */
import { test, assert, assertEqual, assertThrows } from "./harness.mjs";
import { validateTapeRequest, validateTapeSlab } from "../web/validators.mjs";
import { loadFixtureSlabs } from "./uvrscope-fixtures.mjs";
import { FIXTURE_SEED } from "./uvrscope-fixtures.mjs";
import { createFixtureTransport, acceptTapeReply } from "../web/uvrscope/transport.mjs";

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
    assert(/held/i.test(refusal.reason), `the hold is named, got: ${refusal.reason}`);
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
