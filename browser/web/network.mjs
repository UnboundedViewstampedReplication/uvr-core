/**
 * The fictional network (`browser/README.md`, the emulation's transport
 * paragraph): the transport emulation the scheduler's message events ride —
 * one-way latency with jitter, and partition bookkeeping over unordered
 * pairs. Mechanics only (ticket 1611's contract, comment 2715's reshape):
 * SIMULATED logical latency and jitter stay — no real latency or loss ever
 * enters — and this layer never becomes an adversarial rig (decision-log
 * entry 11: no kill, chaos or long-haul stress mechanics live here). The
 * core never sees this layer; a sent message becomes a `deliver` decision
 * at `at + deliveryDelay()` in the one global queue. A replica sending to
 * itself never reaches the network: the host routes it locally.
 * Hold-and-release and duplication are future knobs: named here, built
 * never.
 */
import { SIM_CONFIG } from "./config.mjs";

/**
 * The network reads exactly the two latency constants of the frozen
 * configuration (assignable from `SIM_CONFIG` itself).
 *
 * @typedef {object} NetworkConfig
 * @property {number} latencyBaseMs base one-way latency per message, in ms
 * @property {number} latencyJitterMs plus/minus jitter drawn onto that latency, in ms
 */

/**
 * One frozen `drop` row: the record a crossing send dropped at emission
 * leaves for the page log (32-hex identities, JSON-safe — the row form of
 * the pinned record set).
 *
 * @typedef {object} DropRow
 * @property {"drop"} row
 * @property {string} from the sender's 32-hex identity
 * @property {string} to the target's 32-hex identity
 */

/**
 * The fictional network's surface.
 *
 * @typedef {object} Network
 * @property {() => number} deliveryDelay one draw: `latencyBaseMs ± latencyJitterMs`, floored at 1 ms
 * @property {(a: number | bigint, b: number | bigint) => void} cut block the unordered pair {a, b}
 * @property {(a: number | bigint, b: number | bigint) => void} heal restore the unordered pair {a, b}
 * @property {() => void} healAll clear every cut
 * @property {(a: number | bigint, b: number | bigint) => boolean} deliverable false exactly when {a, b} is cut
 * @property {number} dropped the cumulative count of dropped crossing sends
 * @property {(a: number | bigint, b: number | bigint) => DropRow} dropRow book one dropped crossing send and return its row
 */

/**
 * The canonical key of an unordered identity pair: `cut(a, b)` and
 * `cut(b, a)` are the same cut.
 *
 * @param {number | bigint} a
 * @param {number | bigint} b
 * @returns {string}
 */
function pairKey(a, b) {
  const left = BigInt(a);
  const right = BigInt(b);
  return left <= right ? `${left},${right}` : `${right},${left}`;
}

/**
 * The 32-hex text of an identity, the row form.
 *
 * @param {number | bigint} value
 * @returns {string}
 */
function hex32(value) {
  return BigInt(value).toString(16).padStart(32, "0");
}

/**
 * Builds the fictional network: an injected seeded `rng` (Math.random
 * shaped) draws every delay, and the partition bookkeeping lives in a set
 * of canonical unordered-pair keys. The `dropped` counter is cumulative —
 * history for the page log; `healAll` clears the cuts, not the record.
 *
 * @param {object} [spec]
 * @param {() => number} [spec.rng] returns a number in [0, 1]; defaults to `Math.random`
 * @param {NetworkConfig} [spec.config] the latency constants; defaults to the frozen `SIM_CONFIG`
 * @returns {Network}
 */
export function createNetwork({ rng = Math.random, config = SIM_CONFIG } = {}) {
  /** @type {Set<string>} */
  const cuts = new Set();
  let dropped = 0;

  return {
    deliveryDelay() {
      const draw = rng();
      if (!(draw >= 0 && draw <= 1)) {
        throw new Error(`the draw must be in [0, 1], got ${String(draw)}`);
      }
      const delay = Math.round(
        config.latencyBaseMs + (draw * 2 - 1) * config.latencyJitterMs,
      );
      return Math.max(1, delay);
    },
    cut(a, b) {
      cuts.add(pairKey(a, b));
    },
    heal(a, b) {
      cuts.delete(pairKey(a, b));
    },
    healAll() {
      cuts.clear();
    },
    deliverable(a, b) {
      return !cuts.has(pairKey(a, b));
    },
    get dropped() {
      return dropped;
    },
    dropRow(a, b) {
      dropped += 1;
      return Object.freeze({ row: "drop", from: hex32(a), to: hex32(b) });
    },
  };
}
