/**
 * The seeded stream: the deterministic universe's only randomness
 * (decision-log entries 20 and 25). One stream per universe; every run and
 * every test starts from `DEFAULT_SEED`; a seed-specific battery exists
 * only for a seed-bound bug.
 *
 * The algorithm is the implementer's choice (entry 25) and this module
 * picks the proven combination: the seed string is hashed with FNV-1a
 * 64-bit over its UTF-8 bytes, XOR-folded to 32 bits, expanded by four
 * SplitMix32 steps, and run through xoshiro128\*\* (Blackman and Vigna,
 * 2018). Every operation is exact 32-bit integer arithmetic by the
 * ECMAScript specification (`Math.imul`, shifts, `>>>`), so bun and every
 * browser produce the identical stream, draw for draw — no engine
 * dependence, no ambient state. The ambient draws are banned outright:
 * never `Math.random`, never `crypto.getRandomValues` (the import scan in
 * `test/tape-rng.mjs` enforces it over `web/tape/**`).
 *
 * One draw is `(x >>> 0) / 4294967296` — uniform on `[0, 1)`, the
 * `Math.random` shape the existing draw sites expect (`web/middle.mjs`'s
 * tick draw, `web/network.mjs`'s delay draw), so an injected stream is a
 * drop-in replacement for the ambient call.
 *
 * THE ONE DOCUMENTED DRAW-STREAM ORDER (the misaligned-streams lesson):
 * one stream, consumed in one total order. Records dispatch in the global
 * `(due, seq)` order, and within one dispatch the draws are exactly, in
 * order:
 *
 * 1. one network-delay draw per deliverable REMOTE send, in the wrapper's
 *    effect-drain (cascade) order — self-sends draw nothing (the host
 *    routes them locally) and a crossing drop draws nothing (the cut is
 *    topology, not randomness);
 * 2. then, for a `tick` dispatch only, one draw for the chain's re-arm.
 *
 * The client chain draws nothing (the fixed gentle rate in sim time), the
 * prime draws nothing (first ticks at base + 1), and nothing else in the
 * universe may draw. A dispatch whose sends are all local or dropped and
 * whose kind is not `tick` consumes no draws at all: the stream position
 * is exactly what the order states, and the battery pins it with values.
 */

/** The one default seed: every run and every test starts here. */
export const DEFAULT_SEED = "uvr-default";

/** The UTF-8 encoder for the seed string. */
const encoder = new TextEncoder();

/**
 * FNV-1a 64-bit over the seed string's UTF-8 bytes: the 64-bit "logical
 * number" the fold then reduces. Exact `BigInt` multiply-and-xor (mod
 * 2^64), so every engine agrees.
 *
 * @param {string} text the seed string to hash
 * @returns {bigint} the 64-bit hash
 */
export function hash64(text) {
  let hash = 0xcbf29ce484222325n;
  const prime = 0x100000001b3n;
  const mask = 0xffffffffffffffffn;
  for (const byte of encoder.encode(text)) {
    hash ^= BigInt(byte);
    hash = (hash * prime) & mask;
  }
  return hash;
}

/**
 * The XOR-fold: the 64-bit hash reduced to the 32 logical bits the
 * generator expands — `((hash64 & 0xffffffff) ^ (hash64 >> 32))`.
 *
 * @param {string} text the seed string to fold
 * @returns {number} the folded 32-bit seed, unsigned
 */
export function hashSeed32(text) {
  const hash = hash64(text);
  return Number((hash & 0xffffffffn) ^ (hash >> 32n)) >>> 0;
}

/**
 * SplitMix32: the expansion step — one 32-bit seed stretched into the
 * four state words xoshiro needs, each output exact 32-bit arithmetic.
 *
 * @param {number} seed the folded 32-bit seed
 * @returns {() => number} the next state word, unsigned 32-bit
 */
function splitMix32(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x9e3779b9) >>> 0;
    let z = state;
    z = Math.imul(z ^ (z >>> 16), 0x21f0aaad);
    z = Math.imul(z ^ (z >>> 15), 0x735a2d97);
    return (z ^ (z >>> 15)) >>> 0;
  };
}

/**
 * xoshiro128\*\*: the generator core (Blackman and Vigna, 2018; the
 * reference code is public domain). All operations are `Math.imul`,
 * shifts and xors — exact 32-bit — so the stream is bit-identical across
 * engines.
 *
 * @param {number} s0 the first state word
 * @param {number} s1 the second state word
 * @param {number} s2 the third state word
 * @param {number} s3 the fourth state word
 * @returns {() => number} the next raw draw, unsigned 32-bit
 */
function xoshiro128StarStar(s0, s1, s2, s3) {
  let a = s0 >>> 0;
  let b = s1 >>> 0;
  let c = s2 >>> 0;
  let d = s3 >>> 0;
  return () => {
    const result = Math.imul(rotl(Math.imul(b, 5) >>> 0, 7) >>> 0, 9) >>> 0;
    const t = (b << 9) >>> 0;
    c ^= a;
    d ^= b;
    b ^= c;
    a ^= d;
    c ^= t;
    d = rotl(d, 11);
    return result;
  };
}

/**
 * A 32-bit left rotation.
 *
 * @param {number} x the word to rotate
 * @param {number} k the rotation distance
 * @returns {number} the rotated word, unsigned 32-bit
 */
function rotl(x, k) {
  return ((x << k) | (x >>> (32 - k))) >>> 0;
}

/**
 * The seeded stream: one construction per universe, consumed in the one
 * documented order.
 *
 * @typedef {object} Stream
 * @property {() => number} draw the next draw, uniform on `[0, 1)` — the
 *   `Math.random` shape, a drop-in `rng` for the draw sites
 */

/**
 * Constructs the stream for a seed string (the default when omitted):
 * hash, fold, expand, run.
 *
 * @param {string} [seed] the arbitrary seed string; defaults to `DEFAULT_SEED`
 * @returns {Stream} the fresh stream
 */
export function createStream(seed = DEFAULT_SEED) {
  const mix = splitMix32(hashSeed32(seed));
  const next = xoshiro128StarStar(mix(), mix(), mix(), mix());
  return Object.freeze({
    draw: () => (next() >>> 0) / 4294967296,
  });
}
