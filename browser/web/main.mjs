/**
 * The lin-kv page's entry (`browser/README.md`, The pages): the three-node
 * cluster actually running, assembled from what exists — three middle
 * wrappers (1610) over one roster, the one global queue and scheduler
 * (1609), the fictional network (1611), and the storage seam (1612/1619)
 * — driven by one main loop (decision-log entry 6, comment 2717).
 *
 * Two seams, both headless-testable:
 *
 * - `assembleCluster({ bytes, storage, runId })` is the mechanics: the
 *   wrappers, queue, network and stores plus `handle(event, at)`, the
 *   dispatcher that steps replicas, routes sends (self-sends locally, the
 *   rest over the fictional network with its latency, crossing cuts
 *   dropped by name), records every wrapper row into the flight recorder,
 *   and broadcasts each spontaneous client message to every replica —
 *   only the leader answers with effects, the followers record the
 *   PROPOSE refusal (decision-log entry 5). No DOM, no timers: the queue
 *   is drained by its caller (the pump under test, the scheduler in the
 *   page).
 * - `deriveVerdict({ queueSize, outstanding, applied, genesis })` is the
 *   analysis view's pure four-way derivation: `still running` while the
 *   queue holds records; a drained queue with an operation outstanding or
 *   with frontiers that disagree is `locked up — a bug`; a drained,
 *   agreeing run past its genesis frontier is `converged`; a drained run
 *   sitting at genesis is `committed nothing`.
 *
 * `boot(root, options)` is the page half: it assembles and composes the
 * demo's two stagecraft modules — `./run-clock.mjs`, the clock chains
 * (tick and client scheduling, pause and its journal checkpoints, speed),
 * and `./boot-view.mjs`, the view wiring (the render tree, the switcher,
 * the validated `sim:command` bus) — and returns a controller (`start`,
 * `pause`, `setSpeed`, `verdict`, `queueSize`, `free`). The stagecraft
 * refuses by name when a page piece is missing; boot never auto-starts —
 * the page's inline bootstrap calls `start()`.
 */
import { createBootView } from "./boot-view.mjs";
import { SIM_CONFIG } from "./config.mjs";
import { createNetwork } from "./network.mjs";
import { EFFECT_KIND, INPUT_KIND, checkLayout, readLayoutWords } from "./marshaller.mjs";
import { stampOut } from "./middle.mjs";
import { loadUvr } from "./replica.mjs";
import { createRunClock } from "./run-clock.mjs";
import { createEventQueue } from "./scheduler.mjs";
import { createJournal, createRowLog } from "./store.mjs";

/**
 * The queue's record alphabet as the page drives it: a replica's local
 * clock tick, a message arrival, and a spontaneous client message. Each
 * record carries its own logical time (`at`), the decision's own time
 * (decision-log entry 3).
 *
 * @typedef {{ kind: "tick", at: number, wrapper: import("./middle.mjs").ReplicaWrapper }
 *   | { kind: "deliver", at: number, wrapper: import("./middle.mjs").ReplicaWrapper, from: number | bigint, message: Uint8Array }
 *   | { kind: "client", at: number, verb: string }} PageEvent
 */

/** The one client this demonstration runs: its id is the operation id's high word. */
const CLIENT_ID = 1;

/**
 * The four-way analysis verdict, a pure derivation over the queue, the
 * outstanding client operations and the replicas' frontiers
 * (`browser/README.md`, The pages; decision-log entry 5). `genesis` is
 * the frontier each replica started from (default zero): a drained run
 * sitting exactly at genesis has committed nothing beyond it.
 *
 * @param {object} facts
 * @param {number} facts.queueSize records left in the one global queue
 * @param {number} facts.outstanding client operations issued but never applied
 * @param {readonly bigint[]} facts.applied each replica's applied frontier
 * @param {readonly bigint[]} [facts.genesis] each replica's frontier at assembly
 * @returns {"still running" | "locked up — a bug" | "converged" | "committed nothing"} the verdict
 */
export function deriveVerdict({ queueSize, outstanding, applied, genesis = [] }) {
  if (queueSize > 0) {
    return "still running";
  }
  if (outstanding > 0) {
    return "locked up — a bug";
  }
  if (applied.length === 0) {
    return "committed nothing";
  }
  const first = applied[0];
  if (first === undefined) {
    return "committed nothing";
  }
  const agrees = applied.every((frontier) => frontier === first);
  if (!agrees) {
    // Drained with frontiers that disagree: synchronisation work remains
    // and nothing in the queue can ever move it — the progress law's bug.
    return "locked up — a bug";
  }
  const atGenesis = applied.every(
    (frontier, index) => frontier === (genesis[index] ?? 0n),
  );
  return atGenesis ? "committed nothing" : "converged";
}

/**
 * The assembled cluster: three stamped wrappers over one roster with the
 * queue, the fictional network, the flight recorder and the journals
 * behind the shared storage seam — the page's mechanics, headless.
 *
 * @typedef {object} Assembly
 * @property {import("./middle.mjs").ReplicaWrapper[]} wrappers the three wrappers, in identity order (`wrappers[0]` is the genesis primary)
 * @property {import("./scheduler.mjs").EventQueue<PageEvent>} queue the one global queue
 * @property {import("./network.mjs").Network} network the fictional transport
 * @property {ReturnType<typeof createRowLog>} rowLog the flight recorder's rows, JTD-validated
 * @property {ReturnType<typeof createJournal>} journal the paused run's checkpoints
 * @property {(event: PageEvent, at?: number) => void} handle dispatch one record with its logical time
 * @property {() => number} outstandingCount client operations issued but never applied
 * @property {() => bigint[]} appliedFrontiers each replica's applied frontier
 * @property {() => readonly bigint[]} genesisFrontiers the frontier each replica assembled at
 * @property {() => ({ host: string, kind: string })[]} activitySince the activity dots since the last render, drained
 * @property {() => ReturnType<typeof deriveVerdict>} verdict the four-way verdict over live state
 * @property {() => void} free release every wrapper
 */

/**
 * Fetches the compiled core, failing closed with the fix named.
 *
 * @returns {Promise<Uint8Array<ArrayBuffer>>}
 */
async function fetchUvr() {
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
 * through the injected Web-Storage substrate (`localStorage` in the page,
 * a fake in the batteries).
 *
 * @param {object} spec
 * @param {Uint8Array<ArrayBuffer>} spec.bytes the compiled module bytes
 * @param {import("./store.mjs").HostStorage} spec.storage the Web-Storage substrate
 * @param {string} [spec.runId] the run's distinct id inside the storage keys
 * @param {() => number} [spec.rng] the network's seeded draw, Math.random shaped
 * @returns {Promise<Assembly>}
 */
export async function assembleCluster({ bytes, storage, runId = "default", rng = Math.random }) {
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
      stampOut({ module: runtime, own: index, roster, run: runId, storage: hostStore }),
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
  /** Issued client operations awaiting their first apply, by operation id. */
  const pendingOps = new Set();
  /** The activity buffer the page's event dots drain. */
  /** @type {{ host: string, kind: string }[]} */
  const activity = [];
  const encoder = new TextEncoder();
  let clientSeq = 0;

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
   * Routes a step's released effects: an apply completes its operation;
   * a send to itself is routed locally by the host, the rest ride the
   * fictional network at its drawn delay, and a crossing cut drops the
   * send at emission with its `drop` row (the dispatcher stamps `at`).
   *
   * @param {import("./middle.mjs").ReplicaWrapper} wrapper the sender
   * @param {number} at the decision's logical time
   * @param {import("./marshaller.mjs").CopiedEffect[]} effects
   * @returns {void}
   */
  const route = (wrapper, at, effects) => {
    for (const effect of effects) {
      if (effect.kind === EFFECT_KIND.APPLY) {
        pendingOps.delete(`${effect.operationId.msb}:${effect.operationId.lsb}`);
        continue;
      }
      const target = wrappers.find((entry) => entry.own === effect.to);
      if (target === undefined) {
        throw new Error(`the send names no replica: ${effect.to.toString()}`);
      }
      if (target.own === wrapper.own) {
        // A replica sending to itself never reaches the network: the host
        // routes it locally, at the decision's own logical time.
        /** @type {PageEvent} */
        const local = {
          kind: "deliver",
          at,
          wrapper: target,
          from: Number(wrapper.own),
          message: effect.message,
        };
        queue.schedule(local, at);
        continue;
      }
      if (network.deliverable(wrapper.own, target.own)) {
        const due = at + network.deliveryDelay();
        /** @type {PageEvent} */
        const remote = {
          kind: "deliver",
          at: due,
          wrapper: target,
          from: Number(wrapper.own),
          message: effect.message,
        };
        queue.schedule(remote, due);
        continue;
      }
      const row = network.dropRow(wrapper.own, target.own);
      rowLog.append(wrapper.host, { kind: "drop", from: row.from, to: row.to, at });
    }
  };

  /**
   * Steps one wrapper and takes the outcome to the recorder: the rows
   * are recorded even when the route or the barrier throws, so a named
   * fault still lands in the flight recorder.
   *
   * @param {import("./middle.mjs").ReplicaWrapper} wrapper
   * @param {import("./marshaller.mjs").InputSpec} spec
   * @param {number} at the decision's logical time
   * @param {string} kind the activity word for the event dots
   * @returns {void}
   */
  const stepWrapper = (wrapper, spec, at, kind) => {
    activity.push({ host: wrapper.host, kind });
    if (activity.length > 40) {
      activity.shift();
    }
    try {
      const outcome = wrapper.step(spec);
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
        "tick",
      );
      return;
    }
    if (event.kind === "deliver") {
      stepWrapper(
        event.wrapper,
        { kind: INPUT_KIND.PEER, tick: bump(event.wrapper, at), from: event.from, payload: event.message },
        at,
        "deliver",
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
      pendingOps.add(`${CLIENT_ID}:${clientSeq}`);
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
          "client",
        );
      }
      return;
    }
    throw new Error(`unknown decision kind: ${String(/** @type {PageEvent} */ (event).kind)}`);
  };

  // The frontier each replica assembled at: the verdict's genesis mark.
  const genesis = wrappers.map((wrapper) => wrapper.progress().applied);

  return {
    wrappers,
    queue,
    network,
    rowLog,
    journal,
    handle,
    outstandingCount: () => pendingOps.size,
    appliedFrontiers: () => wrappers.map((wrapper) => wrapper.progress().applied),
    genesisFrontiers: () => genesis.slice(),
    activitySince: () => activity.splice(0, activity.length),
    verdict: () =>
      deriveVerdict({
        queueSize: queue.size,
        outstanding: pendingOps.size,
        applied: wrappers.map((wrapper) => wrapper.progress().applied),
        genesis,
      }),
    free: () => {
      for (const wrapper of wrappers) {
        wrapper.free();
      }
    },
  };
}

/**
 * The page's controller, as `boot` returns it.
 *
 * @typedef {object} Controller
 * @property {() => void} start begin the run (or resume from a pause)
 * @property {() => void} pause hold sim time and checkpoint the journals
 * @property {() => void} step dispatch exactly one queued record and hold
 * @property {(speed: number) => void} setSpeed rebase the run's speed
 * @property {() => ReturnType<typeof deriveVerdict>} verdict the four-way verdict
 * @property {() => number} queueSize records left in the queue
 * @property {() => void} free stop the loop and release the wrappers
 */

/**
 * The page's boot: assemble the cluster, compose the demo's stagecraft
 * over it — the clock chains and the view wiring — and return the
 * controller. It refuses, with the missing piece's name, before anything
 * is assembled, and it never auto-starts — the caller (the page's
 * bootstrap, or a battery) decides.
 *
 * @param {Document | Element | null} [root=document] the page root to require pieces from
 * @param {object} [options]
 * @param {import("./store.mjs").HostStorage} [options.storage] the substrate; defaults to the page's localStorage
 * @param {string} [options.runId] the run's distinct id inside the storage keys
 * @param {number} [options.speed] the initial speed; sim ms per real ms
 * @returns {Promise<Controller>}
 */
export async function boot(root = document, options = {}) {
  const stage = createBootView(root);
  const storage = options.storage ?? globalThis.localStorage;
  const runId = options.runId ?? "demo";
  const bytes = await fetchUvr();
  const assembly = await assembleCluster({ bytes, storage, runId });
  let clockWarp = 0;
  const clock = {
    now: () => Date.now() + clockWarp,
    sleep: (/** @type {number} */ ms, /** @type {() => void} */ fn) => setTimeout(fn, ms),
    cancel: (/** @type {unknown} */ id) => clearTimeout(/** @type {number} */ (id)),
    // The run clock's one affordance beyond the scheduler: a signed
    // offset on the wallclock reading, used to re-anchor a HELD clock at
    // a stepped record's own logical time (never while the loop runs).
    warp: (/** @type {number} */ delta) => {
      clockWarp += delta;
    },
  };
  const run = createRunClock({
    assembly,
    clock,
    onFault: (fault) => stage.nameFault(fault),
    onChange: () => stage.markDirty(),
    speed: options.speed,
  });
  stage.wire({ assembly, run });
  return {
    start: run.start,
    pause: run.pause,
    step: run.step,
    setSpeed: run.setSpeed,
    verdict: () => assembly.verdict(),
    queueSize: () => assembly.queue.size,
    free: () => {
      run.stop();
      assembly.free();
    },
  };
}

