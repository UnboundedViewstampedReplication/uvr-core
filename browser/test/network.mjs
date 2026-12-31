/**
 * The fictional-network batteries (`browser/README.md`, the emulation's
 * transport paragraph): mechanics only — latency, jitter and partition
 * bookkeeping for the emulated network (ticket 1611's contract; the
 * binding reshape in comment 2715 keeps SIMULATED logical latency and
 * jitter, and decision-log entry 11 keeps this from ever becoming an
 * adversarial rig). The contracts pinned here:
 *
 * 1. `network.seeded-rng-agrees-draw-for-draw` — two networks built with
 *    equal seeds draw the same 200 delays pairwise: latency is replayable.
 * 2. `network.every-draw-stays-in-band` — every delay is a whole ms inside
 *    `[base - jitter, base + jitter]`, floored at 1 ms even when the floor
 *    binds.
 * 3. `network.cut-is-unordered-and-cuts-exactly-the-crossing-pairs` — a
 *    cut blocks the pair in both directions and no other pair, `heal`
 *    restores it from either order, `healAll` clears every cut, and a
 *    dropped crossing send is booked against `dropped` and returned as a
 *    frozen `drop` row in the pinned JSON-safe form.
 *
 * Plain assertions: the same module runs under bun and in the browser.
 */
import { SIM_CONFIG } from "../web/config.mjs";
import { createNetwork } from "../web/network.mjs";
import { assert, assertEqual, assertThrows, test } from "./harness.mjs";

/**
 * A mulberry32-seeded `Math.random`-shaped draw: deterministic, in [0, 1).
 *
 * @param {number} seed
 * @returns {() => number}
 */
function seeded(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * The 32-hex text of an identity, the row form.
 *
 * @param {number | bigint} value
 * @returns {string}
 */
const hex32 = (value) => BigInt(value).toString(16).padStart(32, "0");

/**
 * Registers the fictional-network batteries.
 *
 * @returns {void}
 */
export function registerNetworkTests() {
  test("network.seeded-rng-agrees-draw-for-draw", () => {
    const left = createNetwork({ rng: seeded(42) });
    const right = createNetwork({ rng: seeded(42) });
    for (let index = 0; index < 200; index += 1) {
      const a = left.deliveryDelay();
      const b = right.deliveryDelay();
      assertEqual(a, b, `equal seeds agree draw for draw (draw ${index}: ${a} vs ${b})`);
    }
    // The rng is the only randomness: partition bookkeeping consumes no
    // draws — a network cut and healed before drawing agrees with a fresh
    // equal-seeded network draw for draw.
    const fresh = createNetwork({ rng: seeded(42) });
    const interleaved = createNetwork({ rng: seeded(42) });
    interleaved.cut(1, 2);
    interleaved.heal(1, 2);
    for (let index = 0; index < 50; index += 1) {
      assertEqual(
        interleaved.deliveryDelay(),
        fresh.deliveryDelay(),
        `partition bookkeeping consumes no draws (draw ${index})`,
      );
    }
  });

  test("network.every-draw-stays-in-band", () => {
    const network = createNetwork({ rng: seeded(7) });
    const base = SIM_CONFIG.latencyBaseMs;
    const jitter = SIM_CONFIG.latencyJitterMs;
    for (let index = 0; index < 1000; index += 1) {
      const delay = network.deliveryDelay();
      assert(Number.isInteger(delay), `a delay is a whole millisecond: ${delay}`);
      assert(
        delay >= base - jitter && delay <= base + jitter,
        `draw ${index} stays in [${base - jitter}, ${base + jitter}]: ${delay}`,
      );
      assert(delay >= 1, `a delay is floored at 1 ms: ${delay}`);
    }
    // The floor binds: a config whose band dips below 1 ms never returns 0
    // or a negative delay.
    const shallow = createNetwork({
      rng: seeded(9),
      config: { ...SIM_CONFIG, latencyBaseMs: 2, latencyJitterMs: 10 },
    });
    let floored = 0;
    for (let index = 0; index < 100; index += 1) {
      const delay = shallow.deliveryDelay();
      assert(delay >= 1, `the floor binds at 1 ms: ${delay}`);
      if (delay === 1) {
        floored += 1;
      }
    }
    assert(floored > 0, "the band actually reaches the floor in this seed's stream");
    // An out-of-band rng draw is refused by name (the wrapper's law,
    // stated once more at this boundary).
    const poisoned = createNetwork({ rng: () => 1.5 });
    const refusal = assertThrows(() => poisoned.deliveryDelay(), "an out-of-band draw is refused");
    assert(refusal.includes("[0, 1]"), `the refusal states the band: ${refusal}`);
  });

  test("network.cut-is-unordered-and-cuts-exactly-the-crossing-pairs", () => {
    const network = createNetwork({ rng: seeded(11) });
    // Nothing cut: every pair deliverable, nothing dropped.
    for (const [a, b] of [
      [1, 2],
      [2, 1],
      [1, 3],
      [2, 3],
      [3, 3],
    ]) {
      assert(network.deliverable(a, b), `the intact pair (${a}, ${b}) is deliverable`);
    }
    assertEqual(network.dropped, 0, "nothing is dropped on an intact network");
    // cut(1, 2) blocks the pair in both directions and no other pair; a
    // replica sending to itself stays local (the host routes it, so the
    // network never sees it).
    network.cut(1, 2);
    assert(!network.deliverable(1, 2), "the cut pair blocks forward");
    assert(!network.deliverable(2, 1), "the cut pair blocks reverse (unordered)");
    assert(network.deliverable(1, 3), "the cut of (1,2) leaves (1,3) deliverable");
    assert(network.deliverable(2, 3), "the cut of (1,2) leaves (2,3) deliverable");
    assert(network.deliverable(3, 3), "a self-send stays deliverable (host-routed)");
    // A crossing send dropped at emission: booked and returned as the
    // frozen drop row the page log carries (32-hex identities).
    const row = network.dropRow(1, 2);
    assertEqual(network.dropped, 1, "the drop is booked against the counter");
    assertEqual(row.row, "drop", "the row kind is drop");
    assertEqual(row.from, hex32(1), "the row's sender is 32-hex");
    assertEqual(row.to, hex32(2), "the row's target is 32-hex");
    assert(Object.isFrozen(row), "the row is frozen");
    network.dropRow(2, 1);
    assertEqual(network.dropped, 2, "each crossing drop books once");
    // heal from the reverse order restores exactly that pair.
    network.heal(2, 1);
    assert(network.deliverable(1, 2), "heal(2,1) restores the pair cut as (1,2)");
    assert(network.deliverable(2, 1), "the restored pair delivers both ways");
    // A second cut, then healAll clears every cut.
    network.cut(1, 3);
    network.cut(2, 3);
    assert(!network.deliverable(3, 1), "the second cut blocks");
    network.healAll();
    for (const [a, b] of [
      [1, 2],
      [2, 1],
      [1, 3],
      [3, 1],
      [2, 3],
      [3, 2],
    ]) {
      assert(network.deliverable(a, b), `healAll leaves (${a}, ${b}) deliverable`);
    }
    // healAll clears the partition state; the drop count is history for
    // the log and survives the heal.
    assertEqual(network.dropped, 2, "the dropped counter is cumulative history");
  });
}
