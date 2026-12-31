/**
 * The page's event bus (`browser/README.md`, The pages): one namespaced
 * CustomEvent, `sim:command`, carrying plain-JSON detail from the
 * components to the page — validated before dispatch here and again
 * before handling in `web/main.mjs` (comment 2709's double-validation
 * law). The alphabet is closed: a view change, start, pause, step and
 * the five speeds — the slow range included, the pacing modes of
 * decision-log entry 7's revision. A detail outside it is refused by
 * name, never dispatched, never handled.
 *
 * The JTD schemas pin the cross-boundary record sets; this bus is the
 * page's inner seam, and its closed guard is the same discipline in
 * miniature — no free strings reach a handler.
 */

/** The one namespaced event the components dispatch. */
export const SIM_COMMAND = "sim:command";

/** Refuses a detail by name; `never` so the flow after it is the valid path. */
/** @type {(why: string) => never} */
const refuseCommand = (why) => {
  throw new Error(`sim:command refused: ${why}`);
};

/** The closed view alphabet: the four views of the one page. */
const VIEWS = Object.freeze(["run", "cluster", "logs", "analysis"]);

/** The closed speed alphabet: the slow range through the fast one, as the page's speed buttons offer them. */
const SPEEDS = Object.freeze([0.1, 0.25, 0.5, 1, 4]);

/** The closed command alphabet. */
const COMMANDS = Object.freeze(["view", "start", "pause", "step", "speed"]);

/**
 * One validated command.
 *
 * @typedef {object} Command
 * @property {"view" | "start" | "pause" | "step" | "speed"} command the closed verb
 * @property {string | number | null} value the closed value, null where the verb carries none
 */

/**
 * Validates one `sim:command` detail against the closed alphabet and
 * returns it frozen — the parse every dispatch and every handling takes.
 * Any refusal is thrown by name, prefix `sim:command refused:`.
 *
 * @param {unknown} detail the raw CustomEvent detail
 * @returns {Command} the frozen, validated command
 */
export function parseCommand(detail) {
  if (detail === null || typeof detail !== "object" || Array.isArray(detail)) {
    refuseCommand(`the detail must be a plain object, got ${JSON.stringify(detail) ?? String(detail)}`);
  }
  const record = /** @type {Record<string, unknown>} */ (detail);
  const keys = Object.keys(record);
  const command = record.command;
  if (typeof command !== "string" || !COMMANDS.includes(command)) {
    refuseCommand(`unknown command ${JSON.stringify(command)}`);
  }
  if (command === "start" || command === "pause" || command === "step") {
    // The command's own output carries `value: null`, and the second
    // validation must accept what the first produced: exactly `command`,
    // or `command` with an explicit null. Anything else is a value or an
    // extra field where the verb carries none.
    const bare = keys.length === 1 && keys[0] === "command";
    const nulled =
      keys.length === 2 &&
      record.value === null &&
      keys.every((key) => key === "command" || key === "value");
    if (!bare && !nulled) {
      refuseCommand(`${command} carries no value or extra fields: ${keys.join(", ")}`);
    }
    return Object.freeze({
      command: /** @type {Command["command"]} */ (command),
      value: null,
    });
  }
  if (!("value" in record)) {
    refuseCommand(`${command} needs a value`);
  }
  if (keys.length !== 2) {
    refuseCommand(`unexpected fields: ${keys.join(", ")}`);
  }
  const value = record.value;
  if (command === "view") {
    if (typeof value !== "string" || !VIEWS.includes(value)) {
      refuseCommand(`unknown view ${JSON.stringify(value)}`);
    }
    return Object.freeze({
      command: /** @type {Command["command"]} */ (command),
      value,
    });
  }
  if (typeof value !== "number" || !SPEEDS.includes(value)) {
    refuseCommand(`speed must be one of ${SPEEDS.join(", ")}, got ${JSON.stringify(value)}`);
  }
  return Object.freeze({
    command: /** @type {Command["command"]} */ (command),
    value,
  });
}

/**
 * Validates a detail against the closed alphabet, then dispatches it as
 * a bubbling `sim:command` from `target` — validation before dispatch,
 * by construction.
 *
 * @param {EventTarget} target the component dispatching
 * @param {unknown} detail the plain-JSON detail
 * @returns {Command} the parsed command that was dispatched
 */
export function dispatchCommand(target, detail) {
  const parsed = parseCommand(detail);
  target.dispatchEvent(
    new CustomEvent(SIM_COMMAND, { detail: parsed, bubbles: true }),
  );
  return parsed;
}

/**
 * Wires a component's `[data-command]` buttons with one delegated click
 * listener: each click reads the button's closed `data-command` and its
 * `value` attribute (coerced to the closed speed number where the verb is
 * `speed`) and goes out through `dispatchCommand`, so every dispatch is
 * validated first. A button outside the alphabet throws by name at the
 * click — the page's controls are static and drift-pinned, so this is a
 * programming error, not runtime input.
 *
 * The unsubscribe law: this returns an unsubscribe function, and the
 * owning component calls it from `disconnectedCallback` — one listener
 * per connection, so a mount→move→click cycle dispatches exactly once
 * (ticket 1624's green).
 *
 * @param {HTMLElement} host the component owning the buttons
 * @returns {() => void} the unsubscribe: removes the delegated listener
 */
export function wireCommandButtons(host) {
  /** @param {MouseEvent} event */
  const onClick = (event) => {
    const from = event.target;
    if (!(from instanceof Element)) {
      return;
    }
    const button = from.closest("[data-command]");
    if (!(button instanceof HTMLButtonElement)) {
      return;
    }
    const command = button.getAttribute("data-command") ?? "";
    if (button.hasAttribute("value")) {
      const raw = button.value;
      dispatchCommand(host, {
        command,
        value: command === "speed" ? Number(raw) : raw,
      });
      return;
    }
    dispatchCommand(host, { command });
  };
  host.addEventListener("click", onClick);
  return () => {
    host.removeEventListener("click", onClick);
  };
}
