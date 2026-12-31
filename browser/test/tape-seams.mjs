/**
 * The backend-service seam battery (ticket B4; decision-log entries
 * 22–26): `tape_open`/`tape_next` over B3's generator, answered as JTD
 * frames — the seam laws (slab 1 continues slab 0 with `first_seq`,
 * `from` and the per-host frontier values agreeing across the cut; a
 * flight crossing the seam keeps its message `id` pair), the named
 * refusals (a stale `run_id`, a wrong index, an empty or malformed
 * topology), the restart law (every `tape_open` re-initialises the world
 * at t=0 with a fresh `run_id` — no fork), the real Worker boundary (the
 * same frames over `postMessage`, validated both directions, entry 22),
 * and the two carried defects closed here: `fetchUvr` exported from the
 * page layer (reproduction: `.tmp/report-11.md`) and ONE canonical
 * `TAPE_SOURCES` list naming every tape source. Plain assertions: the
 * same module runs under bun and in the browser.
 */
import { assert, assertEqual, test } from "./harness.mjs";
import { pageStorage } from "./wrapper-driver.mjs";
import { TAPE_SOURCES } from "./tape-rng.mjs";
import { uvrWasmBytes } from "./artifact.mjs";
import { fetchUvr } from "../web/main.mjs";
import { createTapeBackend, TAPE_SERVICE_CONFIG } from "../web/tape/backend.mjs";
import { validateTapeEvent, validateTapeSlab } from "../web/validators.mjs";

/**
 * One slab envelope as B3 hands it over (B0's `slab` variant).
 *
 * @typedef {import("../web/tape/generator.mjs").TapeSlab} TapeSlab
 */

/**
 * One refusal frame (B0's `tape_refusal` variant).
 *
 * @typedef {{ _type: string, run_id: string, reason: string }} TapeRefusal
 */

/**
 * The service's response union, narrowed by `_type`.
 *
 * @typedef {TapeSlab | TapeRefusal} TapeResponse
 */

/** The genesis roster the engine provisions, in 32-hex with unit weights. */
const GENESIS = Object.freeze([
  { system: "00000000000000000000000000000001", node: "00000000000000000000000000000001", weight: 1 },
  { system: "00000000000000000000000000000002", node: "00000000000000000000000000000002", weight: 1 },
  { system: "00000000000000000000000000000003", node: "00000000000000000000000000000003", weight: 1 },
]);

/** The seam fixtures' pinned seed: the universe this battery observes. */
const SEED = "golden";

/** The protocol fields that must agree across the seam — everything but the host-local `revision` counter. */
const PROTOCOL_FIELDS = Object.freeze([
  "era", "view", "retained_era", "retained_view", "status", "faulted",
  "is_primary", "primary", "accepted", "committed", "applied", "checkpoint",
]);

/**
 * Builds a `tape_open` frame with the given roster.
 *
 * @param {ReadonlyArray<{ system: string, node: string, weight: number }>} members
 * @param {string} [seed]
 * @returns {Record<string, unknown>}
 */
function openFrame(members, seed = SEED) {
  return { _type: "tape_open", seed, topology: { members } };
}

/**
 * Asserts a response is a slab envelope and returns it.
 *
 * @param {TapeResponse} response
 * @param {string} label
 * @returns {TapeSlab}
 */
function expectSlab(response, label) {
  assertEqual(validateTapeSlab(response).length, 0, `${label}: the frame validates against the B0 envelope`);
  assertEqual(response._type, "slab", `${label}: the answer is a slab`);
  return /** @type {TapeSlab} */ (response);
}

/**
 * Asserts a response is a refusal and returns it.
 *
 * @param {TapeResponse} response
 * @param {string} label
 * @returns {TapeRefusal}
 */
function expectRefusal(response, label) {
  assertEqual(validateTapeSlab(response).length, 0, `${label}: the frame validates against the B0 envelope`);
  assertEqual(response._type, "tape_refusal", `${label}: the answer is a refusal`);
  return /** @type {TapeRefusal} */ (response);
}

/**
 * Opens a service over a fresh substrate and runs `body`, always closing.
 *
 * @param {object} spec
 * @param {number} spec.slabMs the slab window
 * @param {(service: import("../web/tape/backend.mjs").TapeBackend) => Promise<void>} body
 * @returns {Promise<void>}
 */
async function withService(spec, body) {
  const bytes = await uvrWasmBytes();
  const service = await createTapeBackend({
    bytes,
    storage: pageStorage(),
    slabMs: spec.slabMs,
  });
  try {
    await body(service);
  } finally {
    service.close();
  }
}

/**
 * Registers the backend-service seam batteries.
 *
 * @returns {void}
 */
export function registerTapeSeamTests() {
  test("tape-seams.fetchUvr-is-exported-from-the-page-layer-seam", () => {
    // The carried defect (report-11, suspect 2): the namespace lacked the
    // name; the import itself is the reproduction turned green.
    assertEqual(typeof fetchUvr, "function", "main.mjs exports fetchUvr (B2's ticketed clause)");
  });

  test("tape-seams.the-canonical-ban-list-names-every-tape-source", async () => {
    // The other carried defect (report-11, suspect 1): ONE canonical
    // list, complete — no split coverage between batteries.
    const expected = ["backend.mjs", "generator.mjs", "rng.mjs", "worker.mjs"];
    assertEqual(
      [...TAPE_SOURCES].sort().join(","),
      expected.join(","),
      "TAPE_SOURCES names exactly the shipped web/tape modules",
    );
    for (const path of TAPE_SOURCES) {
      const response = await fetch(new URL(`../web/tape/${path}`, import.meta.url));
      assert(
        response.ok,
        `web/tape/${path} fetches for the canonical scan (HTTP ${String(response.status)})`,
      );
      const source = await response.text();
      assert(
        !/\bMath\s*\.\s*random\s*\(/.test(source),
        `web/tape/${path} never invokes the ambient random call`,
      );
      assert(
        !/getRandomValues\s*\(/.test(source),
        `web/tape/${path} never invokes the crypto random draw`,
      );
    }
  });

  test("tape-seams.slab-one-continues-slab-zero-and-frontiers-agree-across-the-seam", async () => {
    // The service's standing parameters (entry 26) are named in ONE
    // frozen config object.
    assert(Object.isFrozen(TAPE_SERVICE_CONFIG), "the service config is frozen");
    assertEqual(TAPE_SERVICE_CONFIG.slabMs, 100, "the default slab window is 100 logical ms — 10 s of play at 1/100 (report-pace section 6)");
    assertEqual(TAPE_SERVICE_CONFIG.bufferGeneratedSlabs, 1, "the buffer starts with one generated slab");
    assertEqual(TAPE_SERVICE_CONFIG.bufferPreloadedSlabs, 1, "the buffer carries one preloaded slab");
    assertEqual(TAPE_SERVICE_CONFIG.refillThreshold, 0.8, "the refill threshold is 80% of the buffered window");
    assertEqual(TAPE_SERVICE_CONFIG.worstCaseSlabs, 2, "the worst case is two slabs");
    await withService({ slabMs: 700 }, async (service) => {
      const zero = expectSlab(await service.handle(openFrame(GENESIS)), "tape_open's slab 0");
      const one = expectSlab(
        await service.handle({ _type: "tape_next", run_id: zero.run_id, index: 1 }),
        "tape_next's slab 1",
      );
      assertEqual(one.first_seq, zero.last_seq + 1, "slab 1 continues slab 0's sequence without a gap");
      assertEqual(one.from, zero.to, "slab 1 opens exactly at slab 0's cut");
      assertEqual(one.index, 1, "the service takes the forward-only index");
      assertEqual(one.seed, zero.seed, "the same universe answers tape_next");
      // The fold's state at the seam: each host's LAST frontier of slab 0
      // and FIRST frontier of slab 1 agree on every protocol field (the
      // host-local revision counter may only move forward).
      for (const member of GENESIS) {
        const host = member.system;
        const lastOf0 = zero.events.filter((event) => event._type === "frontier" && event.host === host).pop();
        const firstOf1 = one.events.filter((event) => event._type === "frontier" && event.host === host)[0];
        if (lastOf0 === undefined || firstOf1 === undefined) {
          throw new Error(`host ${host} has frontiers on both sides of the seam`);
        }
        for (const field of PROTOCOL_FIELDS) {
          assertEqual(
            String(firstOf1[field]),
            String(lastOf0[field]),
            `host ${host}: the frontier field ${field} agrees across the seam`,
          );
        }
        assert(
          Number(firstOf1.revision) >= Number(lastOf0.revision),
          `host ${host}: the revision counter only moves forward across the seam (${String(lastOf0.revision)} -> ${String(firstOf1.revision)})`,
        );
      }
    });
  });

  test("tape-seams.a-flight-crossing-the-seam-keeps-its-id-pair", async () => {
    await withService({ slabMs: 510 }, async (service) => {
      const zero = expectSlab(await service.handle(openFrame(GENESIS)), "tape_open's slab 0");
      const one = expectSlab(
        await service.handle({ _type: "tape_next", run_id: zero.run_id, index: 1 }),
        "tape_next's slab 1",
      );
      // The pinned universe (seed "golden"): two sends leave at 500 with
      // drawn arrivals at 511 and 515 — beyond slab 0's cut at 510 — so
      // their receives land in slab 1 sharing the ids.
      const crossing = zero.events.filter(
        (event) => event._type === "msg_send" && Number(event.arrive) >= zero.to,
      );
      assertEqual(crossing.length, 2, "exactly two flights cross this seam");
      const crossingIds = crossing.map((event) => Number(event.id));
      assertEqual(crossingIds.join(","), "3,4", "the crossing sends carry the pinned ids 3 and 4");
      for (const id of crossingIds) {
        assert(
          !zero.events.some((event) => event._type === "msg_recv" && Number(event.id) === id),
          `id ${id} never receives inside the closing slab (its arrival is past the cut)`,
        );
        const landing = one.events.find(
          (event) => event._type === "msg_recv" && Number(event.id) === id,
        );
        assert(landing !== undefined, `id ${id} lands in the next slab, same id`);
        if (landing !== undefined) {
          assert(
            Number(landing.at) >= one.from && Number(landing.at) < one.to,
            `id ${id} lands inside slab 1's own window: ${String(landing.at)}`,
          );
        }
      }
      // The whole propose round crosses: a commit in slab 1 completes the
      // operation the sends of slab 0 proposed.
      assert(
        one.events.some((event) => event._type === "commit"),
        "the consensus round that crossed the seam commits in the next slab",
      );
    });
  });

  test("tape-seams.a-stale-run-id-and-a-wrong-index-are-refused-by-name", async () => {
    await withService({ slabMs: 700 }, async (service) => {
      const zero = expectSlab(await service.handle(openFrame(GENESIS)), "tape_open's slab 0");
      const wrongIndex = expectRefusal(
        await service.handle({ _type: "tape_next", run_id: zero.run_id, index: 5 }),
        "a wrong index",
      );
      assertEqual(
        wrongIndex.reason,
        "tape_next: expected index 1, got 5",
        "the forward-only law names the expected and the given index",
      );
      assertEqual(wrongIndex.run_id, zero.run_id, "the refusal answers the run it refused");
      const stale = expectRefusal(
        await service.handle({ _type: "tape_next", run_id: "no-such-run", index: 1 }),
        "an unknown run_id",
      );
      assertEqual(
        stale.reason,
        "tape_next: unknown or stale run_id",
        "the stale run_id is refused by name",
      );
      // A schema-invalid frame fails closed at the contract seam too.
      const malformed = expectRefusal(
        await service.handle({ _type: "tape_next", run_id: zero.run_id, index: "one" }),
        "a schema-invalid tape_next",
      );
      assert(
        malformed.reason.startsWith("tape_request:"),
        `a frame failing the JTD contract is refused by name: ${malformed.reason}`,
      );
      const nonsense = expectRefusal(
        await service.handle(/** @type {any} */ ("just a string")),
        "a non-frame",
      );
      assert(
        nonsense.reason.startsWith("tape_request:"),
        `a non-frame is refused by name: ${nonsense.reason}`,
      );
    });
  });

  test("tape-seams.a-seed-change-restarts-the-world-at-t-zero-with-a-new-run-id", async () => {
    await withService({ slabMs: 700 }, async (service) => {
      const first = expectSlab(await service.handle(openFrame(GENESIS, "seed-one")), "the first universe");
      assertEqual(first.from, 0, "the first universe opens at t=0");
      assertEqual(first.first_seq, 0, "the first universe's tape begins at sequence 0");
      const membership = first.events[0];
      if (membership === undefined) {
        throw new Error("the first universe opens with its genesis membership");
      }
      assertEqual(membership._type, "membership", "the fresh universe opens with the membership");
      assertEqual(membership.at, 0, "the membership is stamped at t=0");

      // Entry 25: editing the seed RE-INITIALISES the world at t=0.
      const second = expectSlab(await service.handle(openFrame(GENESIS, "seed-two")), "the restarted universe");
      assert(second.run_id !== first.run_id, "the restart mints a fresh run_id");
      assertEqual(second.seed, "seed-two", "the restarted universe draws from the new seed");
      assertEqual(second.from, 0, "the restarted universe opens at t=0 (no fork)");
      assertEqual(second.first_seq, 0, "the restarted tape begins at sequence 0 (no fork)");
      const membership2 = second.events[0];
      if (membership2 === undefined) {
        throw new Error("the restarted universe opens with its genesis membership");
      }
      assertEqual(membership2._type, "membership", "the restarted universe re-emits the genesis membership");

      // The discarded universe's run_id is now stale: refused by name.
      const stale = expectRefusal(
        await service.handle({ _type: "tape_next", run_id: first.run_id, index: 1 }),
        "the discarded universe's run_id",
      );
      assertEqual(
        stale.reason,
        "tape_next: unknown or stale run_id",
        "the discarded universe answers only with a named refusal",
      );
      // Every open restarts — even the same seed mints a fresh world.
      const third = expectSlab(await service.handle(openFrame(GENESIS, "seed-one")), "the same seed re-opened");
      assert(third.run_id !== first.run_id, "re-opening the same seed still mints a fresh run_id");
      assertEqual(third.from, 0, "the re-opened universe starts at t=0 again");
    });
  });

  test("tape-seams.tape-open-refuses-empty-and-malformed-topologies-by-name", async () => {
    await withService({ slabMs: 700 }, async (service) => {
      const empty = expectRefusal(await service.handle(openFrame([])), "an empty roster");
      assertEqual(
        empty.reason,
        "tape_open: the roster is empty",
        "the empty roster is refused by name",
      );
      const short = expectRefusal(
        await service.handle(openFrame([GENESIS[0]].filter((member) => member !== undefined))),
        "a short roster",
      );
      assert(
        short.reason.startsWith("tape_open: the topology names "),
        `the wrong size is refused by name: ${short.reason}`,
      );
      const malformed = expectRefusal(
        await service.handle({
          _type: "tape_open",
          seed: SEED,
          topology: { members: [{ system: GENESIS[0]?.system ?? "", weight: "1" }] },
        }),
        "a schema-malformed member",
      );
      assert(
        malformed.reason.startsWith("tape_request:"),
        `a frame failing the JTD contract is refused by name: ${malformed.reason}`,
      );
      const impostor = expectRefusal(
        await service.handle(
          openFrame([
            { system: "deadbeefdeadbeefdeadbeefdeadbeef", node: "deadbeefdeadbeefdeadbeefdeadbeef", weight: 1 },
          ]),
        ),
        "a roster the engine cannot provision",
      );
      assert(
        impostor.reason.startsWith("tape_open:"),
        `a roster this engine cannot provision is refused by name: ${impostor.reason}`,
      );
      // The refusals never minted a universe: no slab came back, and the
      // service still answers a legal open afterwards.
      const legal = expectSlab(await service.handle(openFrame(GENESIS)), "the legal open after refusals");
      assertEqual(legal.index, 0, "the service still opens a fresh universe after every refusal");
    });
  });

  test("tape-seams.the-worker-answers-both-frames-across-the-boundary", async () => {
    // The real boundary (entry 24: a Worker from day one; entry 22: the
    // same JTD frames, validated both directions). The worker fetches the
    // compiled core at the site root (file URL under bun, HTTP in the
    // page lane) and answers tape_open / tape_next over postMessage.
    const worker = new Worker(new URL("../web/tape/worker.mjs", import.meta.url), { type: "module" });
    /**
     * One frame across the boundary: post, await the answer, fail by name
     * rather than hang the suite.
     *
     * @param {Record<string, unknown>} frame
     * @returns {Promise<TapeResponse>}
     */
    const ask = (frame) =>
      new Promise((resolve, reject) => {
        const timer = setTimeout(
          () => reject(new Error("the worker did not answer the frame in time")),
          20_000,
        );
        const onMessage = (/** @type {MessageEvent} */ event) => {
          clearTimeout(timer);
          worker.removeEventListener("message", onMessage);
          resolve(/** @type {TapeResponse} */ (event.data));
        };
        worker.addEventListener("message", onMessage);
        worker.postMessage(frame);
      });
    try {
      const opened = expectSlab(await ask(openFrame(GENESIS)), "the worker's tape_open");
      assertEqual(opened.index, 0, "the worker answers slab 0");
      assertEqual(opened.first_seq, 0, "the worker's universe begins at sequence 0");
      const membership = opened.events[0];
      if (membership === undefined) {
        throw new Error("the worker's slab 0 opens with the genesis membership");
      }
      assertEqual(membership._type, "membership", "the worker's universe boots with the membership");
      assertEqual(
        validateTapeEvent({ ...membership }).length,
        0,
        "the frame that crossed the boundary holds a valid event",
      );
      const next = expectSlab(
        await ask({ _type: "tape_next", run_id: opened.run_id, index: 1 }),
        "the worker's tape_next",
      );
      assertEqual(next.first_seq, opened.last_seq + 1, "the seam law survives the real postMessage boundary");
      assertEqual(next.from, opened.to, "the seam's from = to survives the real postMessage boundary");
      const refused = expectRefusal(
        await ask({ _type: "tape_next", run_id: opened.run_id, index: 9 }),
        "the worker's wrong-index refusal",
      );
      assertEqual(
        refused.reason,
        "tape_next: expected index 2, got 9",
        "the worker refuses a wrong index by name across the boundary",
      );
    } finally {
      worker.terminate();
    }
  });
}
