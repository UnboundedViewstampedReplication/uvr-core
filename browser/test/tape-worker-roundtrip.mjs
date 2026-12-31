/**
 * THE COLD-BOOT ROUND-TRIP ROW (tickets 1672's reproduction, registered
 * by 1673) — the reliability gate for the live pipe's handoff: the page
 * posts EXACTLY ONE `tape_open` at spawn and has no retry, so every cold
 * post must answer. Two arms, same frame, same seed, same scenario:
 *
 * - COLD arm (the page's shape: post right after spawning): six
 *   consecutive posts, each answered inside 30 s. The round-6 red this
 *   row preserves: two page contexts past five minutes and three bun
 *   90 s runs lost the frame while the worker's STATIC GRAPH still sat
 *   between the spawn and `self.onmessage` (`.tmp/clobber_t6_42`,
 *   `_56`/`_57`, `_62`–`_64`, named in `.tmp/report-37.md`);
 * - WARM arm (control: a 3 s settle, then the identical frame) and the
 *   in-process control — the service itself answers in milliseconds.
 *
 * The fix (ticket 1673): `web/tape/worker.mjs` carries NO static
 * imports — the handler attaches as the script parses and the engine
 * graph arrives by dynamic import behind it, so the cold path costs one
 * small module fetch rather than the whole world. This row proves the
 * same law in bun AND in Chrome (the browser lane runs these six cold
 * posts through the real Worker).
 */
import { assert, test } from "./harness.mjs";
import { uvrWasmBytes } from "./artifact.mjs";
import { pageStorage } from "./wrapper-driver.mjs";
import { createTapeBackend } from "../web/tape/backend.mjs";

const COLD_DEADLINE_MS = 30_000;
const WARM_PREPOST_MS = 3_000;

/** The genesis roster exactly as the page's `genesisMembers()` derives it. */
const GENESIS = {
  members: [
    { system: "00000000000000000000000000000001", node: "00000000000000000000000000000001", weight: 1 },
    { system: "00000000000000000000000000000002", node: "00000000000000000000000000000002", weight: 1 },
    { system: "00000000000000000000000000000003", node: "00000000000000000000000000000003", weight: 1 },
  ],
};

/** The page's own story scenario (`STORY_SCENARIO`). */
const SCENARIO = { cut_at: 1800, fault_arm_at: 4300, heal_at: 8000 };

/**
 * Posts the identical frame into a worker `preWarmMs` after spawn and
 * awaits the reply up to `deadlineMs`.
 *
 * @param {number} preWarmMs the warm-up gap before the post
 * @param {number} deadlineMs the reply deadline from the post
 * @returns {Promise<string>} the reply's `_type`, or "no reply"
 */
async function roundTrip(preWarmMs, deadlineMs) {
  return new Promise((resolve) => {
    const worker = new Worker(new URL("../web/tape/worker.mjs", import.meta.url), { type: "module" });
    const settled = (/** @type {string} */ value) => {
      worker.terminate?.();
      resolve(value);
    };
    worker.addEventListener("message", (event) => {
      settled(String(event.data?._type ?? "unknown"));
    });
    worker.addEventListener("error", (event) => {
      settled("worker-error: " + String(event.message));
    });
    setTimeout(() => {
      worker.postMessage({ _type: "tape_open", seed: "story-tape", topology: GENESIS, scenario: SCENARIO });
    }, preWarmMs);
    setTimeout(() => {
      settled("no reply");
    }, preWarmMs + deadlineMs);
  });
}

/**
 * The in-process control (the service called directly — the floor).
 *
 * @returns {Promise<string>} the reply's `_type`
 */
async function inProcessControl() {
  const backend = await createTapeBackend({ bytes: await uvrWasmBytes(), storage: pageStorage() });
  try {
    const reply = await backend.handle({
      _type: "tape_open",
      seed: "story-tape",
      topology: GENESIS,
      scenario: SCENARIO,
    });
    assert(reply._type === "slab", `the in-process control answers a slab, got ${reply._type}`);
    return reply._type;
  } finally {
    backend.close();
  }
}

/**
 * Registers the cold-boot round-trip battery.
 *
 * @returns {void}
 */
export function registerTapeWorkerRoundtripTests() {
  test("tape-worker.six-cold-posts-answer-every-open", async () => {
    const control = await inProcessControl();
    const warm = await roundTrip(WARM_PREPOST_MS, 10_000);
    assert(
      warm === "slab",
      `the warm control answers a slab within its deadline, got "${warm}" (control: ${control})`,
    );
    // The reliability arms: the page gets ONE open — a warm-up gap it
    // cannot have. Six consecutive cold posts: every one must land.
    /** @type {string[]} */
    const coldResults = [];
    for (let attempt = 1; attempt <= 6; attempt += 1) {
      coldResults.push(await roundTrip(0, COLD_DEADLINE_MS));
    }
    const lost = coldResults.filter((reply) => reply !== "slab").length;
    assert(
      lost === 0,
      `the cold post lost ${lost} of 6 consecutive opens within ${COLD_DEADLINE_MS} ms each: ${coldResults.join(", ")} (the warm control answered "${warm}", the in-process control "${control}"). The live page's boot does exactly one cold post and has no retry — a lost frame is an unbounded "Loading…" hang (round-6: two tab contexts past five minutes; three bun 90 s runs).`,
    );
    console.log(
      `the round-trip answered: cold=[${coldResults.join(", ")}] warm="${warm}" control="${control}"`,
    );
  });
}
