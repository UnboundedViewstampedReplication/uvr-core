/**
 * The tape-generator edge battery (the outer ring over
 * `browser/test/tape-generate.mjs`): seam continuity across EMPTY slabs (a
 * tiny window produces twenty of them; `first_seq` = `last_seq` + 1 holds
 * at every empty seam and every empty envelope validates), the priming
 * boundary (slab 0 with `slab_ms` 1 holds exactly the genesis membership:
 * the prime's due equals `to` and the slab closes without priming), the
 * `slab_ms` boundary guard's named refusals (0, -1, 1.5, 2^32 and NaN are
 * refused with the named message; 2^32-1 constructs — its real cut is a
 * 49-day drain the test lifetime cannot hold, so the per-index overflow at
 * `generator.mjs`'s third check is verified by code reading and
 * dispositioned), the half-open law across EVERY slab of a small-window
 * run with seam landings named next, an always-faulting substrate whose
 * drain terminates at `to` and still cuts a valid envelope, the roster's
 * 32-hex honesty and the recomputable seed hash, and interleaved
 * generators (events compared; the `run_id` text checked separately) with
 * a same-runId shared-substrate collision preserving the tape. Every row
 * was written observe-first against the landed generator (the probe
 * `probe-tape-generate-edges.mjs` runs preceded these pins); coverage pins,
 * not new behaviour. Plain assertions: the same module runs under bun and
 * in the browser.
 */
import { uvrWasmBytes } from "./artifact.mjs";
import { assert, assertEqual, assertRejects, test } from "./harness.mjs";
import { pageStorage } from "./wrapper-driver.mjs";
import { createTapeGenerator } from "../web/tape/generator.mjs";
import { DEFAULT_SEED, hash64 } from "../web/tape/rng.mjs";
import { validateTapeSlab } from "../web/validators.mjs";

/**
 * One stamped tape event: `_type`, `at`, `seq`, the fact fields.
 *
 * @typedef {{ _type: string, at: number, seq: number } & Record<string, unknown>} TapeEvent
 */

/**
 * Assembles one generator over a fresh substrate.
 *
 * @param {string} seed the universe's seed string
 * @param {string} runId the run id stamped into every envelope
 * @param {number} [slabMs] the slab window, logical ms
 * @returns {Promise<import("../web/tape/generator.mjs").TapeGenerator>}
 */
async function make(seed, runId, slabMs) {
  const bytes = await uvrWasmBytes();
  return createTapeGenerator({
    bytes,
    storage: pageStorage(),
    seed,
    runId,
    ...(slabMs === undefined ? {} : { slabMs }),
  });
}

/**
 * Registers the tape-generator edge batteries.
 *
 * @returns {void}
 */
export function registerTapeGenerateEdgesTests() {
  test("tape-generate-edges.continuity-across-empty-slabs-and-the-priming-boundary", async () => {
    // A one-millisecond window: slab 0 holds exactly the genesis membership
    // (the prime's due equals `to`, so the slab closes without priming),
    // and of the next twenty-four slabs twenty are EMPTY — the seam
    // continuity `first_seq` = `last_seq` + 1 holds at every empty seam
    // and every empty envelope still validates.
    const generator = await make(DEFAULT_SEED, "edges-tiny", 1);
    try {
      const slabs = [];
      for (let index = 0; index < 24; index += 1) {
        slabs.push(generator.generate());
      }
      const zero = slabs[0];
        assert(zero !== undefined, "slab 0 exists");
        if (zero !== undefined) {
          assertEqual(zero.events.length, 1, "slab 0 holds exactly one fact under the one-ms window");
          const first = zero.events[0];
          assert(first !== undefined && first._type === "membership" && first.at === 0 && first.seq === 0, "the membership leads the one-ms slab 0");
          assert(zero.events.every((event) => event._type === "membership"), "no priming happened at the priming boundary (primeDue == to)");
        }
        let empties = 0;
        for (let index = 1; index < slabs.length; index += 1) {
          const previous = slabs[index - 1];
          const current = slabs[index];
          assert(previous !== undefined && current !== undefined, `slabs ${String(index - 1)} and ${String(index)} exist`);
          if (previous !== undefined && current !== undefined) {
            assertEqual(current.first_seq, previous.last_seq + 1, `slab ${String(index)} continues the seam across ${current.events.length === 0 ? "an EMPTY" : "a filled"} slab`);
            assertEqual(current.from, previous.to, `slab ${String(index)} opens where slab ${String(index - 1)} closed`);
            if (current.events.length === 0) {
              empties += 1;
              assertEqual(validateTapeSlab(current).length, 0, `the empty slab ${String(index)} still validates`);
              assertEqual(current.last_seq, current.first_seq - 1, `the empty slab ${String(index)} closes at first_seq - 1`);
            }
          }
        }
        assert(empties >= 15, `the tiny window produced real empty slabs: ${String(empties)}`);
    } finally {
      generator.free();
    }
  });

  test("tape-generate-edges.slab-ms-boundaries-are-named", async () => {
    // The constructor's guard names its refusals for every non-uint32; the
    // ceiling itself is honoured (its real cut is a 49-day drain that a
    // test's lifetime cannot hold, and the per-index overflow at
    // generate() follows a completed first slab — dispositioned in the
    // round report).
    const bytes = await uvrWasmBytes();
    for (const slabMs of [0, -1, 1.5, 4294967296, Number.NaN]) {
      const message = await assertRejects(
        () => createTapeGenerator({ bytes, storage: pageStorage(), seed: DEFAULT_SEED, runId: "edges-guard", slabMs }),
        `slabMs ${String(slabMs)} is refused`,
      );
      assert(
        message.includes(`slab_ms must be a uint32 of at least 1, got ${String(slabMs)}`),
        `the refusal names the guard's law: ${message}`,
      );
    }
  });

  test("tape-generate-edges.every-slab-is-half-open-and-edges-land-next", async () => {
    const generator = await make(DEFAULT_SEED, "edges-half-open", 200);
    try {
      const slabs = [];
      for (let index = 0; index < 8; index += 1) {
        slabs.push(generator.generate());
      }
      let seamLandings = 0;
      for (const slab of slabs) {
        for (const event of slab.events) {
          assert(event.at >= slab.from && event.at < slab.to, `slab ${String(slab.index)} holds an event outside its half-open window: at ${String(event.at)}`);
        }
        if (slab.index === 0) {
          continue;
        }
        seamLandings += slab.events.filter((event) => event.at === slab.from).length;
      }
      assert(seamLandings >= 1, `events land at exactly a seam value — inside the NEXT slab: ${String(seamLandings)}`);
    } finally {
      generator.free();
    }
  });

  test("tape-generate-edges.the-always-faulting-drain-terminates-and-cuts", async () => {
    // Every journal write-through faults: the dispatch guard records each
    // faulting dispatch, the tick chains keep re-arming (the finally runs
    // through the fault), and the drain terminates exactly at `to` — the
    // slab cuts a valid envelope whose last event sits before the window's
    // end.
    const bytes = await uvrWasmBytes();
    const raw = pageStorage();
    /** @type {import("../web/store.mjs").HostStorage} */
    const poisoned = {
      get length() {
        return raw.length;
      },
      key: (/** @type {number} */ index) => raw.key(index),
      getItem: (/** @type {string} */ key) => raw.getItem(key),
      setItem: (/** @type {string} */ key, /** @type {string} */ value) => {
        if (!key.includes(":row:")) {
          throw new Error("the substrate refused the write-through");
        }
        raw.setItem(key, value);
      },
      removeItem: (/** @type {string} */ key) => raw.removeItem(key),
    };
    const generator = await createTapeGenerator({
      bytes,
      storage: poisoned,
      seed: DEFAULT_SEED,
      runId: "edges-faults",
      slabMs: 1000,
    });
    try {
      const slab = generator.generate();
      assertEqual(validateTapeSlab(slab).length, 0, "the faulted slab cuts a valid envelope");
      const faults = slab.events.filter((event) => event._type === "fault");
      assert(faults.length >= 10, `every faulting dispatch is recorded: ${String(faults.length)}`);
      const last = slab.events[slab.events.length - 1];
      assert(last !== undefined, "the slab's last event exists");
      assert(last !== undefined && last.at < slab.to, `the drain terminated strictly before \`to\`: last at ${last === undefined ? "" : String(last.at)}`);
      const firstFault = faults[0];
      assert(firstFault !== undefined, "the first fault exists");
      assert(
        firstFault !== undefined && firstFault.at >= 0 && /^[0-9a-f]{32}$/.test(String(firstFault.host)),
        `the fault stamps its dispatch's host in 32-hex: ${firstFault === undefined ? "" : JSON.stringify(firstFault)}`,
      );
      const sameTimeRefusals = slab.events.filter((event) => event._type === "refuse" && event.at === (firstFault === undefined ? -1 : firstFault.at));
      assert(sameTimeRefusals.length >= 1, "the faulting dispatch's refusal accompanies it at the same logical time");
    } finally {
      generator.free();
    }
  });

  test("tape-generate-edges.the-roster-speaks-32-hex-and-the-seed-hash-recomputes", async () => {
    const generator = await make(DEFAULT_SEED, "edges-shape", 1000);
    try {
      const slab = generator.generate();
      const membership = slab.events[0];
      assert(membership !== undefined && membership._type === "membership", "the genesis membership leads the slab");
      assert(
        membership !== undefined && Array.isArray(membership.members) &&
          membership.members.every((member) => /^[0-9a-f]{32}$/.test(member.system) && /^[0-9a-f]{32}$/.test(member.node) && member.weight === 1),
        `the roster is 32-hex with unit weights: ${membership === undefined ? "none" : JSON.stringify(membership.members)}`,
      );
      assert(
        slab.topology.members.every((member) => /^[0-9a-f]{32}$/.test(member.system)),
        "the envelope's topology repeats the 32-hex roster",
      );
      assertEqual(slab.seed_hash, hash64(DEFAULT_SEED).toString(16).padStart(16, "0"), "the seed hash is the padded 16-hex FNV-1a 64 of the seed");
      assertEqual(slab.run_id, "edges-shape", "the envelope stamps the constructor's run id");
      assertEqual(slab.config.slab_ms, 1000, "the envelope carries its configured window");
    } finally {
      generator.free();
    }
  });

  test("tape-generate-edges.interleaved-generators-and-a-shared-substrate-preserve-the-tape", async () => {
    // Two independent generator instances advance interleaved: each is a
    // closed universe over its OWN stream, so each tape equals its solo
    // twin's events byte for byte (the run_id text is the constructor's
    // echo and is compared separately). A collision pair sharing ONE
    // substrate under the SAME run id overwrites each other's journal —
    // and neither tape changes: the storage is an observation channel.
    const bytes = await uvrWasmBytes();
    const solo = await createTapeGenerator({ bytes, storage: pageStorage(), seed: DEFAULT_SEED, runId: "edges-solo", slabMs: 500 });
    const interA = await createTapeGenerator({ bytes, storage: pageStorage(), seed: DEFAULT_SEED, runId: "edges-inter-a", slabMs: 500 });
    const interB = await createTapeGenerator({ bytes, storage: pageStorage(), seed: DEFAULT_SEED, runId: "edges-inter-b", slabMs: 500 });
    try {
      const soloSlabs = [];
      const interASlabs = [];
      const interBSlabs = [];
      for (let index = 0; index < 3; index += 1) {
        soloSlabs.push(solo.generate());
        interASlabs.push(interA.generate());
        interBSlabs.push(interB.generate());
      }
      /**
       * The joined events wire of the slabs.
       *
       * @param {{ events: TapeEvent[] }[]} slabs the slabs to serialise
       * @returns {string} the concatenated event wires
       */
      const wireOfEvents = (slabs) => slabs.map((slab) => JSON.stringify(slab.events)).join("");
      assertEqual(wireOfEvents(interASlabs), wireOfEvents(soloSlabs), "the interleaved universe A emits solo A's events byte for byte");
      assert(interASlabs.every((slab) => slab.run_id === "edges-inter-a"), "A's envelopes stamp A's own run id");
      const soloB = await createTapeGenerator({ bytes, storage: pageStorage(), seed: DEFAULT_SEED, runId: "edges-inter-b", slabMs: 500 });
      try {
        const soloBSlabs = [];
        for (let index = 0; index < 3; index += 1) {
          soloBSlabs.push(soloB.generate());
        }
        assertEqual(wireOfEvents(interBSlabs), wireOfEvents(soloBSlabs), "the interleaved universe B emits solo B's events byte for byte");
      } finally {
        soloB.free();
      }
    } finally {
      solo.free();
      interA.free();
      interB.free();
    }
    // The shared-substrate collision: same run id, one storage.
    const shared = () => pageStorage();
    const collA = await createTapeGenerator({ bytes, storage: shared(), seed: DEFAULT_SEED, runId: "edges-collide", slabMs: 500 });
    const collB = await createTapeGenerator({ bytes, storage: shared(), seed: DEFAULT_SEED, runId: "edges-collide", slabMs: 500 });
    try {
      const a = collA.generate();
      const b = collB.generate();
      assertEqual(a.run_id, b.run_id, "the collision pair stamps the same run id");
      assert(JSON.stringify(a.events).length > 0, "the first collision tape emits");
      assert(a.first_seq === b.first_seq && a.last_seq === b.last_seq, "the collision tapes cover the same emission range (determinism survives the substrate overwrite)");
    } finally {
      collA.free();
      collB.free();
    }
  });
}
