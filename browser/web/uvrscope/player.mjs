/**
 * The player: play, step, speed, scrub, the time slider over the
 * buffer, and the seed element (decision-log entries 23 and 26). The
 * state machine is pure — quiet load at (paused, 0), one step is one
 * distinct event time, a speed change never moves the playhead, the
 * advance holds exactly at the buffer's end, and the buffer asks for
 * the next slab at 80 % and never twice while the request is in
 * flight. The component is light-DOM: ordinary buttons, a range input
 * and a text input, talking to the page through namespaced
 * `CustomEvent`s whose JSON detail is validated BEFORE dispatch and
 * again AT HANDLING.
 *
 * The time slider and pause-glyph shapes are ported from RaftScope,
 * <https://github.com/ongardie/raftscope> (index.html, script.js); the
 * player itself is this project's tape replay.
 *
 * Copyright (c) 2014 Stanford University
 *
 * Permission to use, copy, modify, and distribute this software for any
 * purpose with or without fee is hereby granted, provided that the above
 * copyright notice and this permission notice appear in all copies.
 *
 * THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR(S) DISCLAIM ALL WARRANTIES
 * WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF
 * MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL AUTHORS BE LIABLE FOR
 * ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
 * WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
 * ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF
 * OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.
 */
import { clamp } from "./geometry.mjs";
import { DEFAULT_PLAYBACK_CONFIG } from "./playback-config.mjs";

/**
 * The player's closed command alphabet — this ticket's FICTIONAL
 * EXTENSION (no B0 schema carries it), named for the merge: the
 * command bus is the player's own, not the tape contract's.
 *
 * @type {readonly string[]}
 */
export const PLAYER_COMMANDS = Object.freeze(["play", "pause", "step", "speed", "scrub", "seed"]);

/** The closed speed set: fixed multipliers of the original 1/100x base. */
export const PLAYER_SPEEDS = Object.freeze([1, 2, 4]);

/** The refill trigger: the buffer asks at 80 % of its window (entry 26). */
export const REFILL_THRESHOLD = 0.8;

/** One deterministic Play frame at the default declaration's frame rate. */
export const FRAME_MS = 1000 / DEFAULT_PLAYBACK_CONFIG.framesPerSecond;

/**
 * The video milliseconds one published Play frame advances: the
 * browser-owned frame clock's `R × m / F` (UX.md's
 * `DISPLAY_MS_PER_FRAME`). Speed changes this step for subsequent
 * frames only; they never move the current video time and never
 * recompile the display plan.
 *
 * @param {number} speed the closed speed set's multiplier (1, 2, 4)
 * @param {Readonly<{ displayMsPerWallSecond: number, framesPerSecond: number }>} [config] the frozen playback configuration
 * @returns {number} display milliseconds
 */
export function videoFrameStep(speed, config = DEFAULT_PLAYBACK_CONFIG) {
  return (config.displayMsPerWallSecond * speed) / config.framesPerSecond;
}

/**
 * The fixed frame clock. `requestAnimationFrame` supplies timestamps; this
 * clock decides when a whole frame has elapsed. Half frames publish nothing,
 * a 120 Hz callback stream yields 60 Play frames per second at the default
 * `F`, and a gap of `frameGapRebaseMs` or more rebases without advancing.
 *
 * @param {Readonly<{ framesPerSecond: number, frameGapRebaseMs: number }>} [config] the frozen playback configuration
 * @returns {{ reset: (now: number) => void, tick: (now: number) => number }}
 */
export function createFrameClock(config = DEFAULT_PLAYBACK_CONFIG) {
  const quantumMs = 1000 / config.framesPerSecond;
  /** @type {number | null} */
  let lastAt = null;
  let carryMs = 0;
  return {
    reset: (now) => {
      lastAt = now;
      carryMs = 0;
    },
    tick: (now) => {
      if (lastAt === null) {
        lastAt = now;
        return 0;
      }
      const wallMs = now - lastAt;
      if (!Number.isFinite(wallMs) || wallMs <= 0) {
        return 0;
      }
      lastAt = now;
      if (wallMs + 1e-7 >= config.frameGapRebaseMs) {
        carryMs = 0;
        return 0;
      }
      carryMs += wallMs;
      const frames = Math.floor((carryMs + 1e-7) / quantumMs);
      carryMs = Math.max(0, carryMs - frames * quantumMs);
      return frames;
    },
  };
}

/** The command bus's event name. */
export const COMMAND_EVENT = "uvrscope:command";

/** The playhead bus's event name. */
export const PLAYHEAD_EVENT = "uvrscope:playhead";

/**
 * One command detail: a closed, discriminated union — the FICTIONAL
 * EXTENSION's contract, validated by `validatePlayerEvent`.
 *
 * @typedef {{ command: "play" | "pause" | "step" }
 *   | { command: "speed", speed: number }
 *   | { command: "scrub", videoMs: number }
 *   | { command: "seed", seed: string }} CommandDetail
 */

/**
 * One playhead detail: where the player is, in words a receiver can
 * check.
 *
 * @typedef {{ videoMs: number, phase: "playing" | "paused", speed: number }} PlayheadDetail
 */

/**
 * The player's state: everything the controls need, nothing else.
 *
 * @typedef {object} PlayerState
 * @property {"playing" | "paused"} phase
 * @property {number} videoMs the video clock's current position (the plan's axis)
 * @property {number} speed
 * @property {number} bufferMs the compiled plan's video end (the slider maximum)
 * @property {number} nextIndex the slab index the buffer asks for next
 * @property {boolean} awaitingRefill a request is in flight
 * @property {boolean} exhausted the backend has no more slabs to give
 */

/**
 * The event map: name to detail, so publish and subscribe agree.
 *
 * @typedef {{ "uvrscope:command": CommandDetail, "uvrscope:playhead": PlayheadDetail }} PlayerEventMap
 */

/**
 * @typedef {"uvrscope:command" | "uvrscope:playhead"} PlayerEventType
 */

/**
 * Validates one command detail: the closed alphabet, the closed speed
 * set, the right field for the right command, and no undeclared
 * properties. Returns every error; an empty array means valid.
 *
 * @param {unknown} detail
 * @returns {string[]} the errors, empty when valid
 */
export function validatePlayerEvent(detail) {
  if (typeof detail !== "object" || detail === null || Array.isArray(detail)) {
    return [`detail: must be a plain object, got ${JSON.stringify(detail)}`];
  }
  const record = /** @type {Record<string, unknown>} */ (detail);
  if (typeof record.command !== "string" || !PLAYER_COMMANDS.includes(record.command)) {
    return [`command: ${JSON.stringify(record.command)} is outside the closed alphabet ${JSON.stringify(PLAYER_COMMANDS)}`];
  }
  /** @type {Record<string, readonly string[]>} */
  const allowed = {
    play: ["command"],
    pause: ["command"],
    step: ["command"],
    speed: ["command", "speed"],
    scrub: ["command", "videoMs"],
    seed: ["command", "seed"],
  };
  const keys = allowed[record.command] ?? ["command"];
  /** @type {string[]} */
  const errors = [];
  for (const key of Object.keys(record)) {
    if (!keys.includes(key)) {
      errors.push(`${key}: undeclared property for the ${record.command} command`);
    }
  }
  if (record.command === "speed") {
    if (typeof record.speed !== "number" || !PLAYER_SPEEDS.includes(record.speed)) {
      errors.push(`speed: ${JSON.stringify(record.speed)} is outside the closed set ${JSON.stringify(PLAYER_SPEEDS)}`);
    }
  }
  if (record.command === "scrub") {
    if (typeof record.videoMs !== "number" || !Number.isFinite(record.videoMs)) {
      errors.push(`videoMs: must be a finite number, got ${JSON.stringify(record.videoMs)}`);
    }
  }
  if (record.command === "seed") {
    if (typeof record.seed !== "string") {
      errors.push(`seed: must be a string, got ${JSON.stringify(record.seed)}`);
    }
  }
  return errors;
}

/**
 * Validates one playhead detail — the receiver's half of the same
 * contract.
 *
 * @param {unknown} detail
 * @returns {string[]} the errors, empty when valid
 */
export function validatePlayheadEvent(detail) {
  if (typeof detail !== "object" || detail === null || Array.isArray(detail)) {
    return [`detail: must be a plain object, got ${JSON.stringify(detail)}`];
  }
  const record = /** @type {Record<string, unknown>} */ (detail);
  /** @type {string[]} */
  const errors = [];
  if (typeof record.videoMs !== "number" || !Number.isFinite(record.videoMs) || record.videoMs < 0) {
    errors.push(`videoMs: must be a finite number of at least 0, got ${JSON.stringify(record.videoMs)}`);
  }
  if (record.phase !== "playing" && record.phase !== "paused") {
    errors.push(`phase: ${JSON.stringify(record.phase)} is outside the closed set`);
  }
  if (typeof record.speed !== "number" || !PLAYER_SPEEDS.includes(record.speed)) {
    errors.push(`speed: ${JSON.stringify(record.speed)} is outside the closed set`);
  }
  return errors;
}

/**
 * The validator for one bus name: unknown names fail closed.
 *
 * @param {PlayerEventType} type
 * @returns {(detail: unknown) => string[]}
 */
function validatorFor(type) {
  switch (type) {
    case COMMAND_EVENT:
      return validatePlayerEvent;
    case PLAYHEAD_EVENT:
      return validatePlayheadEvent;
    default:
      throw new Error(`unknown uvrscope player event: ${JSON.stringify(type)}`);
  }
}

/**
 * Validates a detail and dispatches it — validation BEFORE dispatch,
 * so an invalid detail never leaves this process.
 *
 * @template {PlayerEventType} T
 * @param {EventTarget} target where to dispatch
 * @param {T} type the bus name
 * @param {PlayerEventMap[T]} detail the JSON detail
 * @returns {void}
 */
export function publishPlayerEvent(target, type, detail) {
  const errors = validatorFor(type)(detail);
  if (errors.length > 0) {
    throw new Error(`invalid uvrscope player event ${type}: ${JSON.stringify(errors[0])}`);
  }
  target.dispatchEvent(new CustomEvent(type, { detail, bubbles: true }));
}

/**
 * Validates a detail and only then hands it to the handler —
 * validation AT HANDLING, because any code in the page can construct
 * an event. An invalid detail throws here and never reaches the
 * handler.
 *
 * @template {PlayerEventType} T
 * @param {T} type the bus name
 * @param {PlayerEventMap[T]} detail the received detail
 * @param {(detail: PlayerEventMap[T]) => void} handler the consumer
 * @returns {void}
 */
export function deliverPlayerEvent(type, detail, handler) {
  const errors = validatorFor(type)(detail);
  if (errors.length > 0) {
    throw new Error(`invalid uvrscope player event ${type}: ${JSON.stringify(errors[0])}`);
  }
  handler(detail);
}

/**
 * Subscribes one handler to one bus name; the returned function
 * unsubscribes (call it on disconnect).
 *
 * @template {PlayerEventType} T
 * @param {EventTarget} target where to listen
 * @param {T} type the bus name
 * @param {(detail: PlayerEventMap[T]) => void} handler the consumer
 * @returns {() => void} the unsubscribe function
 */
export function subscribePlayerEvent(target, type, handler) {
  const listener = (/** @type {Event} */ event) => {
    const custom = /** @type {CustomEvent} */ (event);
    deliverPlayerEvent(type, /** @type {PlayerEventMap[T]} */ (custom.detail), handler);
  };
  target.addEventListener(type, listener);
  return () => target.removeEventListener(type, listener);
}

/**
 * The pure state machine: one command in, one frozen state out. Step
 * selects the next distinct display beat greater than the current
 * video time and stays paused; scrub clamps video time to the plan and
 * pauses; seed resets video time to zero and stays paused.
 *
 * @param {PlayerState} state the current state
 * @param {CommandDetail} detail the command
 * @param {readonly number[]} beats the plan's display beats, ascending
 * @returns {PlayerState} the next state
 */
export function reducePlayerState(state, detail, beats) {
  const errors = validatePlayerEvent(detail);
  if (errors.length > 0) {
    throw new Error(`invalid player command: ${JSON.stringify(errors[0])}`);
  }
  switch (detail.command) {
    case "play":
      return structuralState({
        ...state,
        phase: state.videoMs >= state.bufferMs ? "paused" : "playing",
      });
    case "pause":
      return structuralState({ ...state, phase: "paused" });
    case "step": {
      const next = beats.find((beat) => beat > state.videoMs);
      return structuralState({
        ...state,
        videoMs: next === undefined ? state.videoMs : next,
        phase: "paused",
      });
    }
    case "speed":
      return structuralState({ ...state, speed: detail.speed });
    case "scrub":
      return structuralState({
        ...state,
        videoMs: clamp(detail.videoMs, 0, state.bufferMs),
        phase: "paused",
      });
    case "seed":
      return structuralState({ ...state, videoMs: 0, phase: "paused" });
    default:
      throw new Error(`invalid player command: ${JSON.stringify(/** @type {{ command: string }} */ (detail).command)}`);
  }
}

/**
 * Freezes one state snapshot (the union is small and closed: check
 * every field once, then freeze).
 *
 * @param {PlayerState} state
 * @returns {PlayerState}
 */
function structuralState(state) {
  return Object.freeze(state);
}

/**
 * Merges a slab's event times into an ascending, de-duplicated list.
 *
 * @param {readonly number[]} existing
 * @param {readonly number[]} added
 * @returns {number[]}
 */
function mergeTimes(existing, added) {
  return [...new Set([...existing, ...added])].sort((left, right) => left - right);
}

/**
 * The player instance: the state machine bound to one compiled
 * display plan's explicit shape — beats, the plan's video end, and the
 * tape axis (`tapeAt`/`tapeEnd`) the 80 % refill law reads. There is
 * no silent default equating video time with tape time; a direct unit
 * test constructs an identity plan explicitly. The buffer ALREADY
 * holds slab zero when the player is created (`nextIndex` starts at 1),
 * matching the opened transport.
 *
 * @param {object} spec
 * @param {readonly number[]} spec.beats the plan's display beats, ascending
 * @param {number} spec.end the plan's video end
 * @param {(videoMs: number) => number} spec.tapeAt the plan's tape-time inverse
 * @param {number} spec.tapeEnd the buffered tape's logical extent
 * @returns {{
 *   state: () => PlayerState,
 *   apply: (detail: CommandDetail) => PlayerState,
 *   advance: (videoMs: number) => PlayerState,
 *   takeRefill: () => number | null,
 *   noteRefill: (arrived: { beats: readonly number[], end: number, tapeAt: (videoMs: number) => number, tapeEnd: number }) => void,
 *   noteExhausted: () => void,
 *   noteRefillFailed: () => void,
 *   beats: () => readonly number[],
 * }}
 */
export function createPlayer({ beats, end, tapeAt, tapeEnd }) {
  if (!Number.isFinite(end) || end <= 0) {
    throw new Error(`createPlayer: end must be a positive finite plan end, got ${String(end)}`);
  }
  if (typeof tapeAt !== "function") {
    throw new Error("createPlayer: tapeAt must be the plan's tape-time inverse");
  }
  if (!Number.isFinite(tapeEnd) || tapeEnd <= 0) {
    throw new Error(`createPlayer: tapeEnd must be a positive finite tape extent, got ${String(tapeEnd)}`);
  }
  /** @type {number[]} */
  let beatList = mergeTimes([], beats);
  /** @type {(videoMs: number) => number} */
  let tapeAxis = tapeAt;
  let tapeExtent = tapeEnd;
  /** @type {PlayerState} */
  let state = structuralState({
    phase: "paused",
    videoMs: 0,
    speed: 1,
    bufferMs: end,
    nextIndex: 1,
    awaitingRefill: false,
    exhausted: false,
  });

  return {
    state: () => state,

    apply: (detail) => {
      state = reducePlayerState(state, detail, beatList);
      return state;
    },

    advance: (videoMs) => {
      if (state.phase !== "playing") {
        return state;
      }
      if (!Number.isFinite(videoMs) || videoMs < 0) {
        throw new Error(`advance: videoMs must be a finite duration, got ${String(videoMs)}`);
      }
      const moved = state.videoMs + videoMs;
      if (moved >= state.bufferMs) {
        state = structuralState({ ...state, videoMs: state.bufferMs, phase: "paused" });
      } else {
        state = structuralState({ ...state, videoMs: moved });
      }
      return state;
    },

    takeRefill: () => {
      if (state.exhausted || state.awaitingRefill) {
        return null;
      }
      // The refill law is transport policy over the TAPE extent: at
      // 80 % of the buffered tape the buffer asks for the next slab.
      if (tapeAxis(state.videoMs) < REFILL_THRESHOLD * tapeExtent) {
        return null;
      }
      state = structuralState({ ...state, awaitingRefill: true });
      return state.nextIndex;
    },

    noteRefill: (arrived) => {
      beatList = mergeTimes(beatList, arrived.beats);
      tapeAxis = arrived.tapeAt;
      tapeExtent = arrived.tapeEnd;
      state = structuralState({
        ...state,
        bufferMs: arrived.end,
        nextIndex: state.nextIndex + 1,
        awaitingRefill: false,
      });
    },

    noteExhausted: () => {
      state = structuralState({ ...state, awaitingRefill: false, exhausted: true });
    },

    noteRefillFailed: () => {
      // Q6-D2: a REJECTED refill must release the latch — otherwise
      // one transport failure parks `awaitingRefill` forever and no
      // refill ever fires again (the observed stall).
      state = structuralState({ ...state, awaitingRefill: false });
    },

    beats: () => beatList,
  };
}

/**
 * A non-DOM element constructor, so this module IMPORTS AND TYPE-CHECKS
 * under bun (the batteries' runner) exactly as it runs in the page:
 * the real base exists where a DOM exists.
 */
const elementBase = /** @type {typeof HTMLElement} */ (
  typeof HTMLElement !== "undefined"
    ? HTMLElement
    : class {
      }
);

/**
 * `<uvrscope-player>`: the light-DOM controls — play/pause, step, the
 * closed speed set, the time slider over the compiled plan, and the
 * seed element. Quiet on connect: nothing dispatches and nothing animates
 * until the operator acts (NO auto-start). Every user action reduces
 * the state machine first, then publishes a validated command event
 * and a validated playhead event; while playing, a `requestAnimationFrame`
 * loop advances video time by whole configured frame quanta
 * (`R × m / F`) and holds exactly at the plan's end. The frozen
 * configuration the page parsed reaches this clock through `attach`.
 */
export class UvrscopePlayer extends elementBase {
  constructor() {
    super();
    /** @type {ReturnType<typeof createPlayer> | null} */
    this.player = null;
    /** @type {number} */
    this.frame = 0;
    /** @type {import("./playback-config.mjs").PlaybackConfig} the frozen playback configuration */
    this.config = DEFAULT_PLAYBACK_CONFIG;
    /** @type {ReturnType<typeof createFrameClock>} */
    this.frameClock = createFrameClock(DEFAULT_PLAYBACK_CONFIG);
    /** @type {boolean} */
    this.wired = false;
    /** @type {string} */
    this.seed = "";
    /** @type {HTMLElement | null} */
    this.toggleButton = null;
    /** @type {HTMLSpanElement | null} the toggle's visible label (the box is sized by the CSS sizer, not by this text) */
    this.toggleLabel = null;
    /** @type {HTMLInputElement | null} */
    this.slider = null;
    /** @type {HTMLOutputElement | null} */
    this.output = null;
    /** @type {HTMLSelectElement | null} */
    this.speedSelect = null;
    /** @type {HTMLInputElement | null} */
    this.seedInput = null;
  }

  /** The connected callback: attach is a no-op until the page binds a player. */
  connectedCallback() {
    if (this.player !== null) {
      this.render();
      this.wire();
      this.sync();
    }
  }

  /**
   * Binds the player instance and draws the controls. Re-binding
   * swaps the instance under the same listeners (`this.player` is
   * read at event time). The page passes the frozen configuration it
   * parsed from the element's thirteen attributes; it reaches the
   * frame clock and the per-frame video step.
   *
   * @param {ReturnType<typeof createPlayer>} player the state machine
   * @param {{ seed?: string, config?: import("./playback-config.mjs").PlaybackConfig }} [settings] the seed element's initial string and the frozen configuration
   * @returns {void}
   */
  attach(player, settings) {
    this.player = player;
    this.seed = settings?.seed ?? this.seed;
    if (settings?.config !== undefined) {
      this.config = settings.config;
      this.frameClock = createFrameClock(settings.config);
      this.stopLoop();
    }
    this.render();
    this.wire();
    if (this.seedInput !== null && settings?.seed !== undefined) {
      // The seed element shows what the page opened — the operator's
      // same-seed / new-seed restart verbs start from what is true.
      this.seedInput.value = settings.seed;
    }
    this.sync();
  }

  /**
   * Re-reads the state into the controls (after a refill or a seed
   * restart, the page calls this).
   *
   * @returns {void}
   */
  sync() {
    const player = this.player;
    if (player === null) {
      return;
    }
    const state = player.state();
    if (this.slider !== null) {
      this.slider.max = String(state.bufferMs);
      this.slider.value = String(state.videoMs);
    }
    if (this.output !== null) {
      this.output.value = `${(state.videoMs / 1000).toFixed(3)} s of ${(state.bufferMs / 1000).toFixed(3)} s`;
    }
    if (this.toggleLabel !== null) {
      this.toggleLabel.textContent = state.phase === "playing" ? "Pause" : "Play";
    }
    if (this.speedSelect !== null) {
      this.speedSelect.value = String(state.speed);
    }
  }

  /**
   * Renders the controls into this element's light DOM (once).
   *
   * @returns {void}
   */
  render() {
    if (this.wired) {
      return;
    }
    const bar = document.createElement("div");
    bar.className = "player-bar";
    bar.setAttribute("role", "group");
    bar.setAttribute("aria-label", "Playback controls");

    const toggle = document.createElement("button");
    toggle.type = "button";
    toggle.dataset.action = "toggle";
    // The visible label lives in its own span: the CSS sizer shares the
    // toggle's grid cell with it, so the Play/Pause swap never changes
    // the button's box (and textContent stays the pure label).
    const toggleLabel = document.createElement("span");
    toggleLabel.className = "toggle-label";
    toggleLabel.textContent = "Play";
    toggle.appendChild(toggleLabel);

    const step = document.createElement("button");
    step.type = "button";
    step.dataset.action = "step";
    step.textContent = "Step";

    const speedLabel = document.createElement("label");
    speedLabel.textContent = "Speed";
    const speed = document.createElement("select");
    speed.dataset.action = "speed";
    // Form-field associations: every control carries an id and name and
    // is named by its label, so accessibility tooling sees no anonymous
    // field (the wrapping label already associates; `for` states it).
    speed.id = "uvrscope-speed";
    speed.name = "uvrscope-speed";
    speedLabel.htmlFor = "uvrscope-speed";
    for (const optionSpeed of PLAYER_SPEEDS) {
      const option = document.createElement("option");
      option.value = String(optionSpeed);
      option.textContent = `${String(optionSpeed)}×`;
      speed.appendChild(option);
    }
    speedLabel.appendChild(speed);

    const timeLabel = document.createElement("label");
    timeLabel.className = "time-label";
    timeLabel.textContent = "Time";
    const slider = document.createElement("input");
    slider.type = "range";
    slider.dataset.action = "scrub";
    slider.id = "uvrscope-time";
    slider.name = "uvrscope-time";
    timeLabel.htmlFor = "uvrscope-time";
    slider.min = "0";
    slider.step = "any";
    const output = document.createElement("output");
    output.className = "time-output";

    timeLabel.appendChild(slider);
    timeLabel.appendChild(output);

    const seedLabel = document.createElement("label");
    seedLabel.className = "seed-label";
    seedLabel.textContent = "Seed";
    const seedInput = document.createElement("input");
    seedInput.type = "text";
    seedInput.dataset.action = "seed";
    seedInput.id = "uvrscope-seed";
    seedInput.name = "uvrscope-seed";
    seedLabel.htmlFor = "uvrscope-seed";
    seedInput.autocomplete = "off";
    const applySeed = document.createElement("button");
    applySeed.type = "button";
    applySeed.dataset.action = "apply-seed";
    applySeed.textContent = "Apply seed";
    seedLabel.appendChild(seedInput);
    seedLabel.appendChild(applySeed);

    bar.append(toggle, step, speedLabel, timeLabel, seedLabel);
    this.append(bar);

    this.toggleButton = toggle;
    this.toggleLabel = toggleLabel;
    this.slider = slider;
    this.output = output;
    this.speedSelect = speed;
    this.seedInput = seedInput;
  }

  /**
   * Wires the controls once: every user action reduces the state
   * machine, then publishes the validated command and playhead events.
   *
   * @returns {void}
   */
  wire() {
    if (this.wired || this.toggleButton === null || this.slider === null || this.speedSelect === null || this.seedInput === null) {
      return;
    }
    this.wired = true;

    const run = (/** @type {CommandDetail} */ detail) => {
      const player = this.player;
      if (player === null) {
        return;
      }
      player.apply(detail);
      publishPlayerEvent(this, COMMAND_EVENT, detail);
      this.publishPlayhead();
      this.sync();
      if (detail.command === "play" && player.state().phase === "playing") {
        this.startLoop();
      } else if (player.state().phase !== "playing") {
        this.stopLoop();
      }
    };

    this.toggleButton.addEventListener("click", () => {
      const player = this.player;
      const detail = /** @type {CommandDetail} */ ({
        command: player !== null && player.state().phase === "playing" ? "pause" : "play",
      });
      run(detail);
    });

    const stepElement = this.querySelector('button[data-action="step"]');
    stepElement?.addEventListener("click", () => {
      run(/** @type {CommandDetail} */ ({ command: "step" }));
    });

    this.slider.addEventListener("input", () => {
      run(/** @type {CommandDetail} */ ({ command: "scrub", videoMs: Number(this.slider?.value ?? 0) }));
    });

    this.speedSelect.addEventListener("change", () => {
      run(/** @type {CommandDetail} */ ({ command: "speed", speed: Number(this.speedSelect?.value ?? 1) }));
    });

    const applyButton = this.querySelector('button[data-action="apply-seed"]');
    applyButton?.addEventListener("click", () => {
      const value = this.seedInput?.value ?? "";
      this.seed = value;
      run(/** @type {CommandDetail} */ ({ command: "seed", seed: value }));
    });
    this.seedInput.addEventListener("change", () => {
      this.seed = this.seedInput?.value ?? "";
    });
  }

  /**
   * Publishes the current playhead detail, validated on dispatch.
   *
   * @returns {void}
   */
  publishPlayhead() {
    const player = this.player;
    if (player === null) {
      return;
    }
    const state = player.state();
    publishPlayerEvent(this, PLAYHEAD_EVENT, {
      videoMs: state.videoMs,
      phase: state.phase,
      speed: state.speed,
    });
  }

  /**
   * The play loop: consume whole configured frame quanta from the
   * frozen configuration, advance video time by `R × m / F` per
   * quantum, publish once per rendered frame and hold exactly at the
   * plan's end. A callback gap at or above `frameGapRebaseMs` rebases
   * without advance; paused wall time never accumulates.
   *
   * @returns {void}
   */
  startLoop() {
    if (this.frame !== 0) {
      return;
    }
    this.frameClock.reset(performance.now());
    const step = (/** @type {number} */ now) => {
      this.frame = 0;
      const player = this.player;
      if (player === null) {
        return;
      }
      const frames = this.frameClock.tick(now);
      if (frames > 0) {
        const quantum = videoFrameStep(player.state().speed, this.config);
        for (let index = 0; index < frames; index += 1) {
          player.advance(quantum);
        }
        this.publishPlayhead();
        this.sync();
      }
      if (player.state().phase === "playing") {
        this.frame = window.requestAnimationFrame(step);
      }
    };
    this.frame = window.requestAnimationFrame(step);
  }

  /** Stops the play loop (pause, step, hold at the buffer's end). */
  stopLoop() {
    if (this.frame !== 0) {
      window.cancelAnimationFrame(this.frame);
      this.frame = 0;
    }
  }

  /** Cancels the loop on disconnect. */
  disconnectedCallback() {
    this.stopLoop();
  }
}

if (typeof customElements !== "undefined" && customElements.get("uvrscope-player") === undefined) {
  customElements.define("uvrscope-player", UvrscopePlayer);
}
