/**
 * The fixture tapes: REAL generator output, cut once and committed under
 * `browser/web/uvrscope/fixtures/` so the fold, the renderer and the
 * player are built and proven against the backend's own slabs rather
 * than hand-guessed events ("REAL tapes, not guesses").
 *
 * Cut them from the repository root (stdout is the JSON, logs go to
 * stderr, so the redirect is the file):
 *
 *     bun browser/test/uvrscope-cut.mjs \
 *       > browser/web/uvrscope/fixtures/tape-fixture-uvr-default.json
 *
 * The cutter drives `createTapeGenerator` (READ-ONLY; this lane never
 * edits `browser/web/tape/**`) over `DEFAULT_SEED`, cuts THREE
 * consecutive slabs of the default window (decision-log entry 26: slab
 * = 10 000 logical ms), and validates every envelope with
 * `validateTapeSlab` before it is printed. The fixture file's shape is
 * exactly that: a JSON array of contract-valid `slab` envelopes, and
 * nothing else.
 *
 * The loader half (`loadFixtureSlabs`) is what the batteries and the
 * mocked transport consume: parse, validate, freeze — the vanilla-pod
 * perimeter over file bytes, failing closed and naming the row.
 */
import { structuralFreeze } from "../web/structural-freeze.mjs";
import { validateTapeSlab } from "../web/validators.mjs";
import { createTapeGenerator } from "../web/tape/generator.mjs";
import { DEFAULT_SEED } from "../web/tape/rng.mjs";

/** How many consecutive slabs one fixture file carries. */
export const FIXTURE_SLAB_COUNT = 3;

/** The slab window the fixtures are cut with (the standing default). */
export const FIXTURE_SLAB_MS = 10_000;

/** The seed the fixtures are cut from (decision-log entry 25). */
export const FIXTURE_SEED = DEFAULT_SEED;

/** Where the committed fixtures live, relative to this file. */
const FIXTURE_DIR = new URL("../web/uvrscope/fixtures/", import.meta.url);

/** The fixture file's name: the seed is part of it. */
const FIXTURE_FILE = `tape-fixture-${FIXTURE_SEED}.json`;

/**
 * An in-memory Web-Storage fake: the substrate surface `store.mjs`
 * defines, without a page or a Worker — re-stated here so this
 * test-side cutter owns its own copy.
 *
 * @returns {import("../web/store.mjs").HostStorage}
 */
function memoryStorage() {
  /** @type {Map<string, string>} */
  const raw = new Map();
  return {
    get length() {
      return raw.size;
    },
    key: (index) => [...raw.keys()][index] ?? null,
    getItem: (key) => raw.get(key) ?? null,
    setItem: (key, value) => {
      raw.set(key, value);
    },
    removeItem: (key) => {
      raw.delete(key);
    },
  };
}

/**
 * Cuts `FIXTURE_SLAB_COUNT` consecutive slabs from the default seed and
 * returns them, validated and frozen. Every envelope's wall-clock
 * generation time is measured and reported on stderr (decision-log
 * entry 26: MEASURE how long a slab takes to generate).
 *
 * @returns {Promise<import("../web/tape/generator.mjs").TapeSlab[]>}
 */
export async function cutFixtureSlabs() {
  const response = await fetch(new URL("../wasm/uvr.wasm", import.meta.url));
  if (!response.ok) {
    throw new Error(
      `browser/wasm/uvr.wasm is missing — run \`make wasm\` (HTTP ${String(response.status)})`,
    );
  }
  const generator = await createTapeGenerator({
    bytes: new Uint8Array(await response.arrayBuffer()),
    storage: memoryStorage(),
    seed: FIXTURE_SEED,
    runId: "fixture",
    slabMs: FIXTURE_SLAB_MS,
  });
  try {
    /** @type {import("../web/tape/generator.mjs").TapeSlab[]} */
    const slabs = [];
    for (let index = 0; index < FIXTURE_SLAB_COUNT; index += 1) {
      const startedAt = performance.now();
      const slab = generator.generate();
      const elapsedMs = performance.now() - startedAt;
      const errors = validateTapeSlab(slab);
      if (errors.length > 0) {
        throw new Error(`fixture slab ${String(index)} is invalid: ${JSON.stringify(errors)}`);
      }
      console.error(
        `fixture slab ${String(index)}: ${String(slab.events.length)} events, ` +
          `generated in ${elapsedMs.toFixed(1)} ms`,
      );
      slabs.push(structuralFreeze(slab));
    }
    return slabs;
  } finally {
    generator.free();
  }
}

/**
 * The fixture file's exact bytes: the validated slabs as one JSON
 * array, pretty-printed so the committed diff stays reviewable.
 *
 * @returns {Promise<string>}
 */
export async function cutFixtureJson() {
  const slabs = await cutFixtureSlabs();
  return JSON.stringify(slabs, null, 1);
}

/**
 * Parses fixture bytes: every envelope validated against the B0 union,
 * then frozen. Zero rows is an error — a fixture file that parses to
 * nothing is not a tape.
 *
 * @param {unknown} parsed the decoded fixture file (a JSON array)
 * @returns {import("../web/tape/generator.mjs").TapeSlab[]}
 */
export function readFixtureSlabs(parsed) {
  if (!Array.isArray(parsed)) {
    throw new Error("fixture tape must be a JSON array of slab envelopes");
  }
  /** @type {import("../web/tape/generator.mjs").TapeSlab[]} */
  const slabs = [];
  parsed.forEach((row, index) => {
    const errors = validateTapeSlab(row);
    if (errors.length > 0) {
      throw new Error(`fixture slab ${String(index)} is invalid: ${JSON.stringify(errors)}`);
    }
    slabs.push(structuralFreeze(/** @type {import("../web/tape/generator.mjs").TapeSlab} */ (row)));
  });
  if (slabs.length === 0) {
    throw new Error("fixture tape carries no slabs");
  }
  return slabs;
}

/**
 * Loads the committed fixture slabs: fetch the shipped file, decode,
 * validate every envelope, freeze, fail closed and name.
 *
 * @returns {Promise<import("../web/tape/generator.mjs").TapeSlab[]>}
 */
export async function loadFixtureSlabs() {
  const response = await fetch(new URL(FIXTURE_FILE, FIXTURE_DIR));
  if (!response.ok) {
    throw new Error(
      `fixture tape is missing — run \`bun browser/test/uvrscope-cut.mjs\` (HTTP ${String(response.status)})`,
    );
  }
  /** @type {unknown} */
  let parsed;
  try {
    parsed = await response.json();
  } catch (error) {
    throw new Error(`fixture tape is malformed JSON: ${String(error)}`);
  }
  return readFixtureSlabs(parsed);
}
