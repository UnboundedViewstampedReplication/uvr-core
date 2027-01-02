/**
 * Host-owned Raft election alarms over the real UVR core. Alarms and replayed
 * core Commit heartbeats are ordinary records on the assembly's global
 * `(due, seq)` queue; this module arms no timer and constructs no wire message.
 *
 * The four host values are the HTML author's demo configuration (the
 * declaration on `uvrscope.html`), never VRR/UVR requirements: absent
 * `config` the module keeps the evidence-based defaults below, and the
 * seeded draw keeps the documented order and formula.
 */

export const ELECTION_TIMEOUT_MS = 100;
export const HEARTBEAT_INTERVAL_MS = 50;
const PRIMARY_ALARM_TICK = 0xffffffff;

/**
 * The frozen host configuration actually used: the author's four
 * values when supplied, the evidence-based defaults otherwise.
 *
 * @typedef {object} TimeoutHostConfig
 * @property {number} heartbeatIntervalMs logical ms between Commit heartbeats
 * @property {number} electionTimeoutUnitMs logical ms the alarm range scales by
 * @property {number} alarmMinMs logical ms the seeded draw starts at
 * @property {number} alarmMaxMs logical ms the seeded draw ends at
 */

/**
 * @typedef {{ kind: "timeout", at: number, wrapper: import("./middle.mjs").ReplicaWrapper, generation: number }
 *   | { kind: "heartbeat", at: number, wrapper: import("./middle.mjs").ReplicaWrapper, from: number | bigint, message: Uint8Array, epoch: number, token: number }
 *   | import("./main.mjs").PageEvent} TimeoutEvent
 */

/** @param {Uint8Array} message @returns {number} the big-endian wire tag */
function tagOf(message) {
  return message.length < 4 ? 0 : new DataView(message.buffer, message.byteOffset, message.byteLength).getUint32(0, false);
}

/** @param {Uint8Array} message @returns {number} the ballot's view word */
function viewOf(message) {
  return message.length < 12 ? -1 : new DataView(message.buffer, message.byteOffset, message.byteLength).getUint32(8, false);
}

/**
 * @param {object} spec
 * @param {import("./main.mjs").Assembly} spec.assembly
 * @param {() => number} spec.rng the universe's one seeded draw stream
 * @param {(event: import("./middle.mjs").TapeFact) => void} spec.onEvent
 * @param {TimeoutHostConfig} [spec.config] the HTML-author host timeout values; defaults when absent
 */
export function createTimeoutHost({ assembly, rng, onEvent, config }) {
  /** @type {TimeoutHostConfig} */
  const host = Object.freeze({
    heartbeatIntervalMs: config?.heartbeatIntervalMs ?? HEARTBEAT_INTERVAL_MS,
    electionTimeoutUnitMs: config?.electionTimeoutUnitMs ?? ELECTION_TIMEOUT_MS,
    alarmMinMs: config?.alarmMinMs ?? ELECTION_TIMEOUT_MS,
    alarmMaxMs: config?.alarmMaxMs ?? 2 * ELECTION_TIMEOUT_MS,
  });
  /** @type {Map<import("./middle.mjs").ReplicaWrapper, { due: number, generation: number }>} */
  const alarms = new Map();
  /** @type {Map<import("./middle.mjs").ReplicaWrapper, { message: Uint8Array, epoch: number, token: number }>} */
  const heartbeats = new Map();
  let leader = 0n;
  let epoch = 0;

  /**
   * @param {import("./middle.mjs").ReplicaWrapper} wrapper
   * @param {number} at
   * @param {boolean} [genesis]
   */
  const arm = (wrapper, at, genesis = false) => {
    const generation = (alarms.get(wrapper)?.generation ?? 0) + 1;
    if ((genesis && wrapper.own === 1n) || wrapper.isPrimary()) {
      alarms.set(wrapper, { due: Number.POSITIVE_INFINITY, generation });
      onEvent({ _type: "tick", at, host: wrapper.host, next_due: PRIMARY_ALARM_TICK });
      return;
    }
    const due = Math.ceil(at + host.alarmMinMs + rng() * (host.alarmMaxMs - host.alarmMinMs));
    alarms.set(wrapper, { due, generation });
    onEvent({ _type: "tick", at, host: wrapper.host, next_due: due });
    assembly.queue.schedule(/** @type {any} */ ({ kind: "timeout", at: due, wrapper, generation }), due);
  };

  /** @param {number} at */
  const prime = (at) => {
    for (const wrapper of assembly.wrappers) {
      arm(wrapper, at, true);
      const due = at + 1;
      assembly.queue.schedule({ kind: "tick", at: due, wrapper }, due);
    }
  };

  /**
   * @param {import("./middle.mjs").ReplicaWrapper} sender
   * @param {import("./marshaller.mjs").CopiedEffect} effect
   * @param {number} at
   */
  const send = (sender, effect, at) => {
    if (effect.kind !== 0 || tagOf(effect.message) !== 4 || !sender.isPrimary()) {
      return;
    }
    if (leader !== sender.own) {
      leader = sender.own;
      epoch += 1;
    }
    const target = assembly.wrappers.find((wrapper) => wrapper.own === effect.to);
    if (target === undefined) {
      return;
    }
    const previous = heartbeats.get(target);
    const token = previous === undefined || previous.epoch !== epoch ? (previous?.token ?? 0) + 1 : previous.token;
    heartbeats.set(target, { message: effect.message.slice(), epoch, token });
    if (previous === undefined || previous.epoch !== epoch) {
      const due = at + host.heartbeatIntervalMs;
      assembly.queue.schedule(/** @type {any} */ ({
        kind: "heartbeat", at: due, wrapper: target, from: sender.own,
        message: effect.message.slice(), epoch, token,
      }), due);
    }
  };

  /**
   * @param {import("./main.mjs").PageEvent} event
   * @param {number} at
   */
  const commitReceived = (event, at) => {
    if (event.kind !== "deliver" || tagOf(event.message) !== 4) {
      return;
    }
    const wrapper = event.wrapper;
    if (
      wrapper.primary() !== BigInt(event.from)
      || viewOf(event.message) !== wrapper.progress().view
      || wrapper.lastRefusal() !== null
    ) {
      return;
    }
    arm(wrapper, at);
  };

  /**
   * @param {TimeoutEvent} event
   * @param {number} at
   */
  const dispatch = (event, at) => {
    if (event.kind === "timeout") {
      const alarm = alarms.get(event.wrapper);
      if (alarm === undefined || alarm.generation !== event.generation || event.wrapper.isPrimary()) {
        return;
      }
      const before = event.wrapper.progress().view;
      assembly.handle({ kind: "force", at, wrapper: event.wrapper }, at);
      if (event.wrapper.progress().view <= before) {
        throw new Error(`the host timeout did not advance the real core view (${event.wrapper.host})`);
      }
      arm(event.wrapper, at);
      return;
    }
    if (event.kind === "heartbeat") {
      const cached = heartbeats.get(event.wrapper);
      if (cached === undefined || cached.epoch !== event.epoch || cached.token !== event.token || cached.epoch !== epoch) {
        return;
      }
      if (assembly.network.deliverable(BigInt(event.from), event.wrapper.own)) {
        assembly.deliver(event.wrapper, event.from, cached.message, at);
        commitReceived(/** @type {any} */ ({ kind: "deliver", wrapper: event.wrapper, from: event.from, message: cached.message }), at);
      } else {
        assembly.drop(event.wrapper, event.from, cached.message.length, at);
      }
      if (cached.epoch === epoch) {
        const due = at + host.heartbeatIntervalMs;
        assembly.queue.schedule(/** @type {any} */ ({
          kind: "heartbeat", at: due, wrapper: event.wrapper, from: event.from,
          message: cached.message, epoch, token: cached.token,
        }), due);
      }
      return;
    }
    assembly.handle(event, at);
    commitReceived(event, at);
  };

  return Object.freeze({ prime, send, dispatch });
}
