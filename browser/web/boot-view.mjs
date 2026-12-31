/**
 * The page's view wiring (`browser/README.md`, The pages): the page pieces
 * found by name and refused by name when missing, the four-view switcher,
 * the render tree over the light-DOM components, and the validated
 * `sim:command` bus (validated before dispatch and again at the point of
 * use). Pure presentation over the assembly's live state and the run's
 * phase: no dispatch policy and no timers of its own beyond the render
 * throttle.
 */
import { SIM_COMMAND, parseCommand } from "./components/events.mjs";

/**
 * The page's stage: its pieces, its named faults and its render tree.
 * `wire` holds the assembly and the clock chains, opens the command bus
 * and renders the initial view; until then nothing renders.
 *
 * @typedef {object} BootView
 * @property {(fault: unknown) => void} nameFault name a fault for the status line; the loop survives it
 * @property {() => void} markDirty ask for a render on the next frame, at most one per frame
 * @property {(wiring: { assembly: import("./main.mjs").Assembly, run: import("./run-clock.mjs").RunClock }) => void} wire hold the assembly and the run, open the command bus, show the initial view
 */

/**
 * Builds the page's stage: every page piece is an element in the light
 * DOM, required by selector up front so a page that lacks one is refused
 * by name before anything is assembled.
 *
 * @param {Document | Element | null} [root=document] the page root to require pieces from
 * @returns {BootView}
 */
export function createBootView(root = document) {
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
  /** @type {{ assembly: import("./main.mjs").Assembly, run: import("./run-clock.mjs").RunClock } | null} */
  let wired = null;
  let activeView = "run";
  /** @type {string[]} */
  const faults = [];
  let renderQueued = false;
  let lastStoreRead = 0;

  /** The wired assembly and run: the stage renders and commands only once wired. */
  const live = () => {
    if (wired === null) {
      throw new Error("the view is not wired to the run");
    }
    return wired;
  };

  /**
   * Names a fault for the status line; the loop survives it (the barrier
   * already logged the node's refuse row).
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
    const { assembly, run: held } = live();
    const now = Date.now();
    const storeRead = force || now - lastStoreRead > 500;
    if (storeRead) {
      lastStoreRead = now;
    }
    const verdict = assembly.verdict();
    let text = `${held.phase()} · t = ${Math.round(held.simNow())} ms · queue ${assembly.queue.size} · verdict: ${verdict}`;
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
        speed: held.speed(),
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
    const { run: held } = live();
    if (command.command === "view") {
      if (typeof command.value !== "string") {
        throw new Error("sim:command refused: view needs a string value");
      }
      switchView(command.value);
      return;
    }
    if (command.command === "start") {
      held.start();
      render(true);
      return;
    }
    if (command.command === "pause") {
      held.pause();
      render(true);
      return;
    }
    if (command.value !== 0.5 && command.value !== 1 && command.value !== 4) {
      throw new Error(`sim:command refused: speed must be one of 0.5, 1, 4, got ${String(command.value)}`);
    }
    held.setSpeed(command.value);
    render(true);
  };

  return {
    nameFault,
    markDirty,
    wire: (wiring) => {
      wired = wiring;
      root.addEventListener(SIM_COMMAND, (event) => {
        try {
          const custom = /** @type {CustomEvent} */ (event);
          applyCommand(parseCommand(custom.detail));
        } catch (refusal) {
          nameFault(refusal);
          render(true);
        }
      });
      // The initial view: only the run view shows.
      for (const [, element] of views) {
        element.hidden = element.id !== "view-run";
      }
      render(true);
    },
  };
}
