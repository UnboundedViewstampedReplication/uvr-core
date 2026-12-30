/**
 * The frozen simulation configuration: one object holding every constant
 * the emulation runs on (`browser/README.md`, "The emulation"). It is
 * frozen so the cluster's shape is a constant and not a variable — no call
 * site can rewrite the node count or a timing under the running page.
 */

/**
 * The configuration's fields, each the one place its value is defined.
 *
 * @typedef {object} SimConfig
 * @property {number} tickMeanMs the mean of one replica's local tick, in ms
 * @property {number} tickJitterMs plus/minus jitter drawn onto that tick, in ms
 * @property {number} primaryTimeoutTicks ticks of primary silence before a view change
 * @property {number} replicaCount the cluster's size: three nodes
 * @property {number} latencyBaseMs base one-way latency per message, in ms
 * @property {number} latencyJitterMs plus/minus jitter drawn onto that latency, in ms
 * @property {string} runNamespace the localStorage key prefix for one run
 */

/**
 * The one frozen configuration. Read it; never write it.
 *
 * @type {Readonly<SimConfig>}
 */
export const SIM_CONFIG = Object.freeze({
  tickMeanMs: 100,
  tickJitterMs: 25,
  primaryTimeoutTicks: 25,
  replicaCount: 3,
  latencyBaseMs: 12,
  latencyJitterMs: 6,
  runNamespace: "uvr-sim",
});
