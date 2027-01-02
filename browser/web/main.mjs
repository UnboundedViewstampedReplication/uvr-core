/**
 * The cluster assembly: three middle wrappers over one roster with the
 * one global queue and scheduler, the fictional network and the storage
 * seam behind them — headless engine code: no DOM, no timers.
 *
 * `assembleCluster({ bytes, storage, runId })` is the mechanics: the
 * wrappers, queue, network and stores plus `handle(event, at)`, the
 * dispatcher that steps replicas, routes sends (self-sends locally, the
 * rest over the fictional network with its latency, crossing cuts
 * dropped by name), records every wrapper row into the flight recorder,
 * and broadcasts each spontaneous client message to every replica —
 * only the leader answers with effects, the followers record the
 * PROPOSE refusal (decision-log entry 5). The queue is drained by its
 * caller: the pump under test, or the clock chains in `./run-clock.mjs`.
 *
 * The optional `onEvent` sink turns each fact this dispatcher holds —
 * the client broadcast, every message fate with its correlation id — into
 * a tape fact at emission (decision-log 21); no sink, no change. The one
 * injected `rng` feeds the fictional network and defaults to the default
 * seed's stream (decision-log 25): the engine never draws ambiently.
 *
 * `fetchUvr()` fetches the compiled core, failing closed with the fix
 * named.
 */
import { hex32 } from "./bytes.mjs";
import { SIM_CONFIG } from "./config.mjs";
import { createNetwork } from "./network.mjs";
import { EFFECT_KIND, INPUT_KIND, checkLayout, readLayoutWords } from "./marshaller.mjs";
import { stampOut } from "./middle.mjs";
import { loadUvr } from "./replica.mjs";
import { createEventQueue } from "./scheduler.mjs";
import { createJournal, createRowLog } from "./store.mjs";
import { createStream } from "./tape/rng.mjs";

/**
 * The queue's record alphabet as the assembly drives it: a replica's local
 * clock tick, a message arrival (with the tape id its send was given), and
 * a spontaneous client message. Each record carries its own logical time
 * (`at`), the decision's own time (decision-log entry 3).
 *
 * @typedef {{ kind: "tick", at: number, wrapper: import("./middle.mjs").ReplicaWrapper }
 *   | { kind: "deliver", at: number, wrapper: import("./middle.mjs").ReplicaWrapper, from: number | bigint, message: Uint8Array, id: number }
 *   | { kind: "force", at: number, wrapper: import("./middle.mjs").ReplicaWrapper }
 *   | { kind: "client", at: number, verb: string }} PageEvent
 */

/** The one client this assembly runs: its id is the operation id's high word. */
const CLIENT_ID = 1;

/**
 * The assembled cluster: three stamped wrappers over one roster with the
 * queue, the fictional network, the flight recorder and the journals
 * behind the shared storage seam — the cluster's mechanics, headless.
 *
 * @typedef {object} Assembly
 * @property {import("./middle.mjs").ReplicaWrapper[]} wrappers the three wrappers, in identity order (`wrappers[0]` is the genesis primary)
 * @property {import("./scheduler.mjs").EventQueue<PageEvent>} queue the one global queue
 * @property {import("./network.mjs").Network} network the fictional transport
 * @property {ReturnType<typeof createRowLog>} rowLog the flight recorder's rows, JTD-validated
 * @property {ReturnType<typeof createJournal>} journal the paused run's checkpoints
 * @property {(event: PageEvent, at?: number) => void} handle dispatch one record with its logical time
 * @property {(wrapper: import("./middle.mjs").ReplicaWrapper, from: number | bigint, message: Uint8Array, at: number) => void} deliver replay one already-emitted message through the ordinary receive path
 * @property {(wrapper: import("./middle.mjs").ReplicaWrapper, from: number | bigint, bytes: number, at: number) => void} drop record one replayed send lost to a cut
 * @property {() => void} free release every wrapper
 */

/**
 * Fetches the compiled core, failing closed with the fix named.
 *
 * @returns {Promise<Uint8Array<ArrayBuffer>>}
 */
export async function fetchUvr() {
  const response = await fetch("wasm/uvr.wasm");
  if (!response.ok) {
    throw new Error(
      `browser/wasm/uvr.wasm is missing — run \`make wasm\` (HTTP ${response.status})`,
    );
  }
  return new Uint8Array(await response.arrayBuffer());
}

/**
 * Assembles the cluster: `SIM_CONFIG.replicaCount` fresh instances of the
 * module, each stamped into its own wrapper over one roster, writing
 * through the injected Web-Storage substrate (`localStorage` in a host,
 * a fake in the batteries).
 *
 * @param {object} spec
 * @param {Uint8Array<ArrayBuffer>} spec.bytes the compiled module bytes
 * @param {import("./store.mjs").HostStorage} spec.storage the Web-Storage substrate
 * @param {string} [spec.runId] the run's distinct id inside the storage keys
 * @param {() => number} [spec.rng] the network's seeded draw, `Math.random` shaped; defaults to the default seed's stream
 * @param {(event: import("./middle.mjs").TapeFact) => void} [spec.onEvent] the tape sink, threaded to every wrapper and this dispatcher; no sink, no change
 * @param {(wrapper: import("./middle.mjs").ReplicaWrapper, effect: import("./marshaller.mjs").CopiedEffect, at: number) => void} [spec.onSend] observe each core-released send before routing
 * @returns {Promise<Assembly>}
 */
export async function assembleCluster({ bytes, storage, runId = "default", rng = createStream().draw, onEvent, onSend }) {
  /** @type {import("./marshaller.mjs").MemberSpec[]} */
  const roster = [];
  for (let index = 1; index <= SIM_CONFIG.replicaCount; index += 1) {
    roster.push({ system: index, node: index, weight: 1 });
  }
  // The wrappers' write-through substrate: the bare-key host store the
  // middle module names, over the same Web-Storage surface the seam owns.
  /** @type {import("./middle.mjs").HostStore} */
  const hostStore = {
    get: (key) => storage.getItem(key),
    set: (key, value) => storage.setItem(key, value),
  };
  /** @type {import("./middle.mjs").ReplicaWrapper[]} */
  const wrappers = [];
  for (let index = 1; index <= SIM_CONFIG.replicaCount; index += 1) {
    const runtime = await loadUvr(bytes);
    if (index === 1) {
      checkLayout(readLayoutWords(runtime.exports));
    }
    wrappers.push(
      stampOut({ module: runtime, own: index, roster, run: runId, storage: hostStore, onEvent }),
    );
  }
  /** @type {import("./scheduler.mjs").EventQueue<PageEvent>} */
  const queue = createEventQueue();
  const network = createNetwork({ rng });
  const rowLog = createRowLog({ storage, runId });
  const journal = createJournal({ storage, runId });

  /** The driver's tick stamps: strictly increasing, anchored to the event. */
  const ticks = new Map();
  /** Which wrapper rows the flight recorder has already taken. */
  const recordedUpTo = new Map();
  const encoder = new TextEncoder();
  let clientSeq = 0;
  /** The per-run monotone message id: one fate per message, correlated exactly. */
  let messageId = 0;

  /**
   * The input's logical tick: monotone per replica and anchored to the
   * decision's own time, so equal-times inputs still order strictly.
   *
   * @param {import("./middle.mjs").ReplicaWrapper} wrapper
   * @param {number} at the decision's logical time
   * @returns {number}
   */
  const bump = (wrapper, at) => {
    const tick = (ticks.get(wrapper) ?? 0) + 1;
    const stamped = Math.max(tick, at);
    ticks.set(wrapper, stamped);
    return stamped;
  };

  /**
   * Takes the wrapper's not-yet-recorded rows into the flight recorder,
   * mapped to the pinned record set (the dispatcher stamps `at`; `msb`/
   * `lsb` stay decimal strings; `slot` becomes the record's uint32).
   *
   * @param {import("./middle.mjs").ReplicaWrapper} wrapper
   * @returns {void}
   */
  const recordRows = (wrapper) => {
    const rows = wrapper.log();
    const upTo = recordedUpTo.get(wrapper) ?? 0;
    for (let index = upTo; index < rows.length; index += 1) {
      const row = rows[index];
      if (row === undefined) {
        continue;
      }
      if (row.row === "tick") {
        rowLog.append(wrapper.host, { kind: "tick", host: wrapper.host, at: row.at });
      } else if (row.row === "deliver") {
        rowLog.append(wrapper.host, {
          kind: "deliver",
          from: String(row.from),
          to: wrapper.host,
          at: row.at,
        });
      } else if (row.row === "send") {
        rowLog.append(wrapper.host, {
          kind: "send",
          host: wrapper.host,
          to: String(row.to),
          at: row.at,
          bytes: Number(row.bytes),
        });
      } else if (row.row === "apply") {
        rowLog.append(wrapper.host, {
          kind: "apply",
          host: wrapper.host,
          at: row.at,
          slot: Number(row.slot),
          msb: String(row.msb),
          lsb: String(row.lsb),
        });
      } else if (row.row === "refuse") {
        rowLog.append(wrapper.host, {
          kind: "refuse",
          host: wrapper.host,
          at: row.at,
          input: Number(row.input),
          reason: String(row.reason),
        });
      } else {
        throw new Error(`unknown row kind: ${String(/** @type {{ row: string }} */ (row).row)}`);
      }
    }
    recordedUpTo.set(wrapper, rows.length);
  };

  /**
   * Routes a step's released effects: an apply is never routed — it
   * names no transport; a send to itself is routed locally by the host,
   * the rest ride the fictional network at its drawn delay, and a
   * crossing cut drops the send at emission with its `drop` row (the
   * dispatcher stamps `at`). Each send takes one monotone id and emits
   * exactly one fate: `msg_send` with its full window (a self-send's
   * window is the instant) or `msg_drop` with none — never both.
   *
   * @param {import("./middle.mjs").ReplicaWrapper} wrapper the sender
   * @param {number} at the decision's logical time
   * @param {import("./marshaller.mjs").CopiedEffect[]} effects
   * @returns {void}
   */
  const route = (wrapper, at, effects) => {
    for (const effect of effects) {
      if (effect.kind === EFFECT_KIND.APPLY) {
        continue;
      }
      onSend?.(wrapper, effect, at);
      const target = wrappers.find((entry) => entry.own === effect.to);
      if (target === undefined) {
        throw new Error(`the send names no replica: ${effect.to.toString()}`);
      }
      messageId += 1;
      const id = messageId;
      const from = hex32(wrapper.own);
      const to = hex32(target.own);
      const bytes = effect.message.length;
      if (target.own === wrapper.own) {
        // A replica sending to itself never reaches the network: the host
        // routes it locally, at the decision's own logical time.
        onEvent?.({ _type: "msg_send", at, id, from, to, sent: at, arrive: at, bytes });
        /** @type {PageEvent} */
        const local = {
          kind: "deliver",
          at,
          wrapper: target,
          from: Number(wrapper.own),
          message: effect.message,
          id,
        };
        queue.schedule(local, at);
        continue;
      }
      if (network.deliverable(wrapper.own, target.own)) {
        const due = at + network.deliveryDelay();
        onEvent?.({ _type: "msg_send", at, id, from, to, sent: at, arrive: due, bytes });
        /** @type {PageEvent} */
        const remote = {
          kind: "deliver",
          at: due,
          wrapper: target,
          from: Number(wrapper.own),
          message: effect.message,
          id,
        };
        queue.schedule(remote, due);
        continue;
      }
      onEvent?.({ _type: "msg_drop", at, id, from, to, bytes });
      const row = network.dropRow(wrapper.own, target.own);
      rowLog.append(wrapper.host, { kind: "drop", from: row.from, to: row.to, at });
    }
  };

  /**
   * Steps one wrapper and takes the outcome to the recorder: the rows
   * are recorded even when the route or the barrier throws, so a named
   * fault still lands in the flight recorder. `tape` carries the message
   * id a PEER landing shares with its send.
   *
   * @param {import("./middle.mjs").ReplicaWrapper} wrapper the wrapper to step
   * @param {import("./marshaller.mjs").InputSpec} spec
   * @param {number} at the decision's logical time
   * @param {{ id?: number }} [tape] the tape correlation for PEER inputs
   * @returns {void}
   */
  const stepWrapper = (wrapper, spec, at, tape) => {
    try {
      const outcome = wrapper.step(spec, tape);
      route(wrapper, at, outcome.effects);
    } finally {
      recordRows(wrapper);
    }
  };

  /**
   * Dispatches one record with its logical time — the closed alphabet,
   * exhaustively, with a throwing default.
   *
   * @param {PageEvent} event
   * @param {number} [at] the decision's logical time; defaults to the record's own
   * @returns {void}
   */
  const handle = (event, at = event.at) => {
    if (event.kind === "tick") {
      stepWrapper(
        event.wrapper,
        { kind: INPUT_KIND.TICK, tick: bump(event.wrapper, at) },
        at,
      );
      return;
    }
    if (event.kind === "deliver") {
      stepWrapper(
        event.wrapper,
        { kind: INPUT_KIND.PEER, tick: bump(event.wrapper, at), from: event.from, payload: event.message },
        at,
        { id: event.id },
      );
      return;
    }
    if (event.kind === "force") {
      stepWrapper(
        event.wrapper,
        { kind: INPUT_KIND.FORCE_VIEW, tick: bump(event.wrapper, at), ballot: event.wrapper.ballot() + 1n },
        at,
      );
      return;
    }
    if (event.kind === "client") {
      // The spontaneous client message: broadcast to every replica —
      // each records the client row and is stepped; only the leader
      // answers with effects, every follower recording the PROPOSE
      // refusal (decision-log entry 5).
      clientSeq += 1;
      const verb = event.verb;
      const payload = encoder.encode(
        JSON.stringify({ verb, key: `k${clientSeq % 4}`, seq: clientSeq }),
      );
      onEvent?.({ _type: "client", at, msb: String(CLIENT_ID), lsb: String(clientSeq), verb });
      for (const wrapper of wrappers) {
        rowLog.append(wrapper.host, { kind: "client", host: wrapper.host, verb, at });
        stepWrapper(
          wrapper,
          {
            kind: INPUT_KIND.PROPOSE,
            tick: bump(wrapper, at),
            msb: CLIENT_ID,
            lsb: clientSeq,
            payload,
          },
          at,
        );
      }
      return;
    }
    throw new Error(`unknown decision kind: ${String(/** @type {PageEvent} */ (event).kind)}`);
  };

  /**
   * @param {import("./middle.mjs").ReplicaWrapper} wrapper
   * @param {number | bigint} from
   * @param {Uint8Array} message
   * @param {number} at
   */
  const deliver = (wrapper, from, message, at) => {
    messageId += 1;
    const id = messageId;
    onEvent?.({
      _type: "msg_send", at, id, from: hex32(from), to: wrapper.host,
      sent: at, arrive: at, bytes: message.length,
    });
    stepWrapper(
      wrapper,
      { kind: INPUT_KIND.PEER, tick: bump(wrapper, at), from, payload: message },
      at,
      { id },
    );
  };

  /**
   * @param {import("./middle.mjs").ReplicaWrapper} wrapper
   * @param {number | bigint} from
   * @param {number} bytes
   * @param {number} at
   */
  const drop = (wrapper, from, bytes, at) => {
    messageId += 1;
    onEvent?.({ _type: "msg_drop", at, id: messageId, from: hex32(from), to: wrapper.host, bytes });
    const row = network.dropRow(from, wrapper.own);
    rowLog.append(wrapper.host, { kind: "drop", from: row.from, to: row.to, at });
  };

  return {
    wrappers,
    queue,
    network,
    rowLog,
    journal,
    handle,
    deliver,
    drop,
    free: () => {
      for (const wrapper of wrappers) {
        wrapper.free();
      }
    },
  };
}

