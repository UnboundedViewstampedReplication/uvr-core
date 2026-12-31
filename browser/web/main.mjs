/**
 * The lin-kv page's entry (`browser/README.md`, The pages): the three-node
 * cluster actually running, assembled from what exists — three middle
 * wrappers (1610) over one roster, the one global queue and scheduler
 * (1609), the fictional network (1611), and the storage seam (1612/1619)
 * — driven by one main loop, with the four-view switcher's wiring
 * (decision-log entry 6, comment 2717).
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
 * `boot(root, options)` is the page half: it refuses by name when a page
 * piece is missing, assembles, wires the components through the validated
 * `sim:command` bus, and returns a controller (`start`, `pause`,
 * `setSpeed`, `verdict`, `queueSize`, `free`). The page's policies live
 * here: each replica's tick chains at `nextTickDelay`, client messages
 * broadcast at a gentle rate, a paused run checkpoints its journals (the
 * state-sync accounting a paused run reports), and a fault from the
 * barrier is named on the status line instead of killing the loop. It
 * never auto-starts; the page's inline bootstrap calls `start()`.
 */
import { SIM_CONFIG } from "./config.mjs";
import { SIM_COMMAND, parseCommand } from "./components/events.mjs";
import { createNetwork } from "./network.mjs";
import { EFFECT_KIND, INPUT_KIND, checkLayout, readLayoutWords } from "./marshaller.mjs";
import { nextTickDelay, stampOut } from "./middle.mjs";
import { loadUvr } from "./replica.mjs";
import { createEventQueue, createScheduler } from "./scheduler.mjs";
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

/** The gentle client rate: one spontaneous message every this many sim ms. */
const CLIENT_INTERVAL_MS = 500;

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
 * @property {(speed: number) => void} setSpeed rebase the run's speed
 * @property {() => ReturnType<typeof deriveVerdict>} verdict the four-way verdict
 * @property {() => number} queueSize records left in the queue
 * @property {() => void} free stop the loop and release the wrappers
 */

/**
 * The page's boot: require every piece by name, assemble the cluster,
 * wire the components through the validated `sim:command` bus, and pace
 * the queue with the scheduler against `setTimeout`. It refuses, with the
 * missing piece's name, when the page lacks what it needs; it never
 * auto-starts — the caller (the page's bootstrap, or a battery) decides.
 *
 * @param {Document | Element | null} [root=document] the page root to require pieces from
 * @param {object} [options]
 * @param {import("./store.mjs").HostStorage} [options.storage] the substrate; defaults to the page's localStorage
 * @param {string} [options.runId] the run's distinct id inside the storage keys
 * @param {number} [options.speed] the initial speed; sim ms per real ms
 * @returns {Promise<Controller>}
 */
export async function boot(root = document, options = {}) {
  if (root === null || root === undefined || typeof root.querySelector !== "function") {
    throw new Error("the page needs a document root to find its pieces");
  }
  /**
   * Requires one page piece by selector, refusing with its name. Every
   * piece is an element in the light DOM.
   *
   * @param {string} selector
   * @returns {HTMLElement}
   */
  const need = (selector) => {
    const element = root.querySelector(selector);
    if (element === null) {
      throw new Error(`the page is missing ${selector}`);
    }
    return /** @type {HTMLElement} */ (element);
  };
  const status = need("#status");
  const switcherElement = need("sim-switcher");
  need("sim-controls");
  const clusterElement = need("sim-cluster");
  const replicasElement = need("sim-replicas");
  const logElement = need("sim-log");
  const analysisElement = need("sim-analysis");
  /** @type {Map<string, HTMLElement>} */
  const views = new Map([
    ["run", need("#view-run")],
    ["cluster", need("#view-cluster")],
    ["logs", need("#view-logs")],
    ["analysis", need("#view-analysis")],
  ]);
  const storage = options.storage ?? globalThis.localStorage;
  const runId = options.runId ?? "demo";
  const bytes = await fetchUvr();
  const assembly = await assembleCluster({ bytes, storage, runId });

  const clock = {
    now: () => Date.now(),
    sleep: (/** @type {number} */ ms, /** @type {() => void} */ fn) => setTimeout(fn, ms),
    cancel: (/** @type {unknown} */ id) => clearTimeout(/** @type {number} */ (id)),
  };

  let started = false;
  let paused = false;
  let speed = options.speed ?? 1;
  let activeView = "run";
  let checkpointSeq = 0;
  /** @type {string[]} */
  const faults = [];
  let renderQueued = false;
  let lastStoreRead = 0;

  /**
   * Names a fault for the status line; the loop survives it (the
   * barrier already logged the node's refuse row).
   *
   * @param {unknown} fault
   * @returns {void}
   */
  const nameFault = (fault) => {
    const message = fault instanceof Error ? fault.message : String(fault);
    faults.push(message);
    if (faults.length > 3) {
      faults.shift();
    }
  };

  const scheduler = createScheduler({
    queue: assembly.queue,
    clock,
    speed,
    handler: (event, at) => {
      try {
        assembly.handle(event, at);
      } catch (fault) {
        nameFault(fault);
      } finally {
        // The page's chains: every dispatched tick arms its replica's
        // next tick at one drawn delay; every dispatched client arms the
        // next spontaneous message at the gentle rate. While paused no
        // record dispatches, so both chains hold their sim time.
        if (event.kind === "tick") {
          const due = at + nextTickDelay();
          assembly.queue.schedule({ kind: "tick", at: due, wrapper: event.wrapper }, due);
        } else if (event.kind === "client") {
          const due = at + CLIENT_INTERVAL_MS;
          assembly.queue.schedule({ kind: "client", at: due, verb: "write" }, due);
        }
        markDirty();
      }
    },
  });

  /** Asks for a render on the next frame, at most one per frame. */
  const markDirty = () => {
    if (renderQueued) {
      return;
    }
    renderQueued = true;
    requestAnimationFrame(() => {
      renderQueued = false;
      render(false);
    });
  };

  /**
   * Renders the active views from live state: the status line, the
   * ring's nodes and event dots, and the frontier table always; the
   * store-reading views (logs, analysis) when active, their reads
   * throttled unless forced (a view switch, a command).
   *
   * @param {boolean} force read the store now, not on the throttle
   * @returns {void}
   */
  const render = (force) => {
    const now = Date.now();
    const storeRead = force || now - lastStoreRead > 500;
    if (storeRead) {
      lastStoreRead = now;
    }
    const verdict = assembly.verdict();
    const label = !started ? "assembled" : paused ? "paused" : "running";
    let text = `${label} · t = ${Math.round(scheduler.simNow())} ms · queue ${assembly.queue.size} · verdict: ${verdict}`;
    if (faults.length > 0) {
      text += ` · fault: ${faults[faults.length - 1]}`;
    }
    const statusElement = /** @type {import("./components/sim-status.mjs").SimStatus | null} */ (status);
    statusElement?.render({ text });
    const clusterView = /** @type {import("./components/sim-cluster.mjs").SimCluster | null} */ (clusterElement);
    clusterView?.render({
      nodes: assembly.wrappers.map((wrapper, index) => ({
        label: `n${index + 1}`,
        host: wrapper.host,
        leader: wrapper.isPrimary(),
        applied: wrapper.progress().applied.toString(),
      })),
      activity: assembly.activitySince(),
    });
    const replicasView = /** @type {import("./components/sim-replicas.mjs").SimReplicas | null} */ (replicasElement);
    replicasView?.render({
      rows: assembly.wrappers.map((wrapper, index) => {
        const progress = wrapper.progress();
        return {
          label: `n${index + 1}`,
          host: wrapper.host,
          role: wrapper.isPrimary() ? "leader" : "follower",
          committed: progress.committed.toString(),
          applied: progress.applied.toString(),
        };
      }),
    });
    if (activeView === "logs" && storeRead) {
      const logView = /** @type {import("./components/sim-log.mjs").SimLog | null} */ (logElement);
      logView?.render({
        hosts: assembly.wrappers.map((wrapper, index) => {
          try {
            return {
              label: `n${index + 1}`,
              host: wrapper.host,
              rows: assembly.rowLog.readAll(wrapper.host),
              fault: /** @type {string | null} */ (null),
            };
          } catch (refusal) {
            return {
              label: `n${index + 1}`,
              host: wrapper.host,
              rows: [],
              fault: refusal instanceof Error ? refusal.message : String(refusal),
            };
          }
        }),
      });
    }
    if (activeView === "analysis" && storeRead) {
      const analysisView = /** @type {import("./components/sim-analysis.mjs").SimAnalysis | null} */ (analysisElement);
      analysisView?.render({
        verdict,
        queueSize: assembly.queue.size,
        outstanding: assembly.outstandingCount(),
        speed,
        nodes: assembly.wrappers.map((wrapper, index) => {
          let checkpoint = /** @type {string | null} */ (null);
          let fault = /** @type {string | null} */ (null);
          try {
            const records = assembly.journal.readAll(wrapper.host);
            const last = records[records.length - 1];
            checkpoint =
              last === undefined
                ? "no checkpoint yet"
                : `slot ${last.applied_slot} at t = ${last.saved_at} ms (seq ${last.seq})`;
          } catch (refusal) {
            fault = refusal instanceof Error ? refusal.message : String(refusal);
          }
          return {
            label: `n${index + 1}`,
            host: wrapper.host,
            applied: wrapper.progress().applied.toString(),
            checkpoint,
            fault,
          };
        }),
      });
    }
  };

  /**
   * Switches the active view: hide the others, mark the switcher's
   * control, and restore focus into the newly shown view (its section
   * takes focus, so keyboard and screen-reader users land with it).
   *
   * @param {string} view one of the four views, re-checked here
   * @returns {void}
   */
  const switchView = (view) => {
    const section = views.get(view);
    if (section === undefined) {
      throw new Error(`sim:command refused: unknown view ${JSON.stringify(view)}`);
    }
    activeView = view;
    for (const [name, element] of views) {
      element.hidden = name !== view;
    }
    const switcher = /** @type {import("./components/sim-switcher.mjs").SimSwitcher | null} */ (switcherElement);
    switcher?.setActive(view);
    const target = /** @type {HTMLElement | null} */ (section);
    target?.focus();
    render(true);
  };

  /**
   * Handles one validated command — re-validated against the closed
   * alphabet at the point of use (the second of the two validations).
   *
   * @param {import("./components/events.mjs").Command} command
   * @returns {void}
   */
  const applyCommand = (command) => {
    if (command.command === "view") {
      if (typeof command.value !== "string") {
        throw new Error("sim:command refused: view needs a string value");
      }
      switchView(command.value);
      return;
    }
    if (command.command === "start") {
      start();
      render(true);
      return;
    }
    if (command.command === "pause") {
      pause();
      render(true);
      return;
    }
    if (command.value !== 0.5 && command.value !== 1 && command.value !== 4) {
      throw new Error(`sim:command refused: speed must be one of 0.5, 1, 4, got ${String(command.value)}`);
    }
    speed = command.value;
    scheduler.setSpeed(speed);
    render(true);
  };

  root.addEventListener(SIM_COMMAND, (event) => {
    try {
      const custom = /** @type {CustomEvent} */ (event);
      applyCommand(parseCommand(custom.detail));
    } catch (refusal) {
      nameFault(refusal);
      render(true);
    }
  });

  /**
   * The first start schedules each replica's first tick (the genesis
   * primary's first, so its promotion leads) and the first client
   * message; a later start resumes a paused run.
   *
   * @returns {void}
   */
  function start() {
    if (started) {
      scheduler.resume();
      paused = false;
      return;
    }
    started = true;
    paused = false;
    const base = scheduler.simNow();
    for (const wrapper of assembly.wrappers) {
      const due = base + 1;
      assembly.queue.schedule({ kind: "tick", at: due, wrapper }, due);
    }
    const firstClient = base + CLIENT_INTERVAL_MS;
    assembly.queue.schedule({ kind: "client", at: firstClient, verb: "write" }, firstClient);
  }

  /**
   * Pausing holds sim time (speed zero is not a speed), and each paused
   * run checkpoints its journals: the state-sync accounting a paused run
   * reports (`browser/README.md`, the storage seam).
   *
   * @returns {void}
   */
  function pause() {
    if (!started || paused) {
      return;
    }
    scheduler.pause();
    paused = true;
    checkpointSeq += 1;
    const savedAt = Math.round(scheduler.simNow());
    for (const wrapper of assembly.wrappers) {
      try {
        assembly.journal.append(wrapper.host, {
          host: wrapper.host,
          seq: checkpointSeq,
          applied_slot: Number(wrapper.progress().applied),
          saved_at: savedAt,
          journal_b64: journalB64(wrapper.journal()),
        });
      } catch (fault) {
        nameFault(fault);
      }
    }
  }

  // The initial view: only the run view shows.
  for (const [, element] of views) {
    element.hidden = element.id !== "view-run";
  }
  render(true);

  return {
    start,
    pause,
    setSpeed: (next) => {
      speed = next;
      scheduler.setSpeed(next);
    },
    verdict: () => assembly.verdict(),
    queueSize: () => assembly.queue.size,
    free: () => {
      scheduler.pause();
      assembly.free();
    },
  };
}

/**
 * The run's journals as base64 — the checkpoint digest, in chunks so no
 * call-site hits the engine's argument-count ceiling (`btoa` exists in
 * the page and in the batteries' browsers alike).
 *
 * @param {Uint8Array} bytes the journal bytes to encode
 * @returns {string} the base64 of the bytes
 */
function journalB64(bytes) {
  let text = "";
  for (let index = 0; index < bytes.length; index += 0x8000) {
    const chunk = bytes.subarray(index, index + 0x8000);
    text += String.fromCharCode(...chunk);
  }
  return btoa(text);
}
