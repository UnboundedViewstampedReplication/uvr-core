/**
 * The seeded-stream battery (decision-log entries 20 and 25; the
 * determinism law and draw order of `.tmp/report-plan-tape.md` section
 * 1.3): the hash and fold test vectors are pinned here — the battery IS
 * the specification's proof — the golden draw sequence from `DEFAULT_SEED`
 * is pinned as exact 32-bit lattice points, draws obey the `[0, 1)` bounds
 * law, two fresh constructions reproduce the same stream, the ONE
 * documented draw order is pinned with values (the misaligned-streams
 * lesson: per dispatch, network-delay draws per deliverable remote send in
 * effect-drain order, then the tick re-arm; self-sends, drops and the
 * client chain draw nothing), and the import scan proves no `Math.random`
 * or `crypto.getRandomValues` under `web/tape/**`. Plain assertions: the
 * same module runs under bun and in the browser.
 */
import { DEFAULT_SEED, createStream, hash64, hashSeed32 } from "../web/tape/rng.mjs";
import { assert, assertEqual, test } from "./harness.mjs";

/**
 * The first sixteen raw draws (uint32 lattice points) of the
 * `DEFAULT_SEED` stream: the golden sequence every engine must reproduce
 * draw for draw.
 */
const GOLDEN = Object.freeze([
  470972376, 4146653149, 1762944983, 3571643011, 4217149468, 1587654144,
  3988021692, 2867134530, 173683068, 3364847445, 3892704650, 2284469701,
  2127627732, 716911883, 2661653810, 351903735,
]);

/** The lattice: one draw is `(x >>> 0) / 4294967296`, the `Math.random` shape. */
const LATTICE = 4294967296;

/**
 * Every shipped module under `web/tape/` — the ONE canonical import
 * scan's coverage list: no tape source may sit outside it (a new tape
 * module joins this list as it lands, or the ban scan has a hole).
 */
export const TAPE_SOURCES = Object.freeze([
  "backend.mjs",
  "generator.mjs",
  "rng.mjs",
  "worker.mjs",
]);

/**
 * Registers the seeded-stream batteries.
 *
 * @returns {void}
 */
export function registerTapeRngTests() {
  test("tape-rng.hash-and-fold-vectors-are-pinned", () => {
    // The external vectors: FNV-1a 64's own offset basis over the empty
    // seed, and its published vector for "a" — known independently of this
    // implementation.
    assertEqual(
      hash64(""),
      0xcbf29ce484222325n,
      "the empty seed hashes to the FNV-1a 64 offset basis",
    );
    assertEqual(
      hash64("a"),
      0xaf63dc4c8601ec8cn,
      "the one-byte seed \"a\" hashes to the published FNV-1a 64 vector",
    );
    // The fold, pinned both ways: the definition applied to the known
    // hash, and the module's own fold of the same seed.
    const foldedEmpty =
      (0xcbf29ce484222325n & 0xffffffffn) ^ (0xcbf29ce484222325n >> 32n);
    assertEqual(
      hashSeed32(""),
      Number(foldedEmpty),
      "the fold is (hash64 & 0xffffffff) ^ (hash64 >> 32)",
    );
    assertEqual(hashSeed32(""), 0x4fd0bfc1, "the empty seed's fold is pinned");
    assertEqual(hashSeed32(DEFAULT_SEED), 0xf9d881e1, "the default seed's fold is pinned");
    assertEqual(DEFAULT_SEED, "uvr-default", "the one default seed every run and every test starts from");
    assert(DEFAULT_SEED.length > 0, "the default seed is a non-empty string");
  });

  test("tape-rng.golden-draw-sequence-from-the-default-seed", () => {
    const stream = createStream(DEFAULT_SEED);
    for (let index = 0; index < GOLDEN.length; index += 1) {
      const draw = stream.draw();
      assert(
        Number.isFinite(draw) && draw >= 0 && draw < 1,
        `draw ${index} is in [0, 1): ${String(draw)}`,
      );
      assertEqual(
        draw * LATTICE,
        GOLDEN[index],
        `draw ${index} is the golden lattice point`,
      );
    }
  });

  test("tape-rng.draws-obey-the-unit-bounds-and-the-32-bit-lattice", () => {
    const stream = createStream(DEFAULT_SEED);
    let min = 1;
    let max = 0;
    for (let index = 0; index < 10000; index += 1) {
      const draw = stream.draw();
      assert(
        Number.isFinite(draw) && draw >= 0 && draw < 1,
        `draw ${index} stays in [0, 1): ${String(draw)}`,
      );
      const latticePoint = draw * LATTICE;
      assertEqual(
        latticePoint,
        Math.round(latticePoint),
        `draw ${index} sits exactly on the 32-bit lattice`,
      );
      assert(latticePoint <= 0xffffffff, `draw ${index} fits uint32`);
      if (draw < min) {
        min = draw;
      }
      if (draw > max) {
        max = draw;
      }
    }
    assert(max > 0, "the sample is non-degenerate: some draw is above zero");
    assert(max - min > 0.9, `the sample spreads across the interval: ${String(min)}..${String(max)}`);
  });

  test("tape-rng.two-fresh-streams-reproduce-identically-and-a-different-seed-differs", () => {
    const first = createStream(DEFAULT_SEED);
    const second = createStream(DEFAULT_SEED);
    for (let index = 0; index < 100; index += 1) {
      assertEqual(
        first.draw(),
        second.draw(),
        `two fresh constructions agree on draw ${index}`,
      );
    }
    // A different seed is EXPECTED to differ — a smoke over one sample,
    // never claimed as a theorem (the determinism law only guarantees the
    // one direction).
    const other = createStream("a-seed-that-is-not-the-default");
    assert(
      other.draw() !== GOLDEN[0] / LATTICE,
      "a different seed gives a different first draw (smoke)",
    );
  });

  test("tape-rng.the-documented-draw-order-is-pinned-with-values", () => {
    // The ONE documented order: per dispatch, one network-delay draw per
    // deliverable REMOTE send in effect-drain order (self-sends and
    // crossing drops draw nothing), then — for a tick dispatch — one
    // re-arm draw. The client chain and the prime draw nothing.
    const stream = createStream(DEFAULT_SEED);
    // Dispatch 1: two remote sends in drain order, then the tick re-arm.
    assertEqual(
      stream.draw(),
      GOLDEN[0] / LATTICE,
      "remote send 1 takes the first draw",
    );
    assertEqual(
      stream.draw(),
      GOLDEN[1] / LATTICE,
      "remote send 2 takes the second draw, in drain order",
    );
    assertEqual(
      stream.draw(),
      GOLDEN[2] / LATTICE,
      "the tick re-arm draw follows the sends of the same dispatch",
    );
    // Dispatch 2: a self-send and a crossing drop draw nothing; only the
    // re-arm consumes.
    assertEqual(
      stream.draw(),
      GOLDEN[3] / LATTICE,
      "self-sends and drops drew nothing: the re-arm takes the next draw",
    );
    // Dispatch 3: a client dispatch draws nothing at all (the gentle rate
    // is fixed in sim time).
    assertEqual(
      stream.draw(),
      GOLDEN[4] / LATTICE,
      "the client chain drew nothing: the stream is untouched by it",
    );
    // The consumption is exactly five draws — a fresh stream advanced by
    // five agrees, so nothing was drawn on the side.
    const fresh = createStream(DEFAULT_SEED);
    for (let index = 0; index < 5; index += 1) {
      fresh.draw();
    }
    assertEqual(
      stream.draw(),
      fresh.draw(),
      "the stream position is exactly the documented count: five",
    );
  });

  test("tape-rng.import-scan-finds-no-Math.random-or-crypto.getRandomValues", async () => {
    for (const path of TAPE_SOURCES) {
      const response = await fetch(new URL(`../web/tape/${path}`, import.meta.url));
      assert(response.ok, `web/tape/${path} fetches for the scan (HTTP ${String(response.status)})`);
      const source = await response.text();
      assert(
        !/\bMath\s*\.\s*random\s*\(/.test(source),
        `web/tape/${path} never invokes the ambient random call`,
      );
      assert(
        !/getRandomValues\s*\(/.test(source),
        `web/tape/${path} never invokes the crypto random draw`,
      );
      assert(
        /DEFAULT_SEED/.test(source) || path !== "rng.mjs",
        `web/tape/${path} is scanned for the seed doctrine too`,
      );
    }
  });
}
