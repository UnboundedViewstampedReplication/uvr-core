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

/**
 * The player's closed command alphabet — this ticket's FICTIONAL
 * EXTENSION (no B0 schema carries it), named for the merge: the
 * command bus is the player's own, not the tape contract's.
 *
 * @type {readonly string[]}
 */
export const PLAYER_COMMANDS = Object.freeze(["play", "pause", "step", "speed", "scrub", "seed"]);

/** The closed speed set: logical ms per real ms. */
export const PLAYER_SPEEDS = Object.freeze([0.1, 0.25, 0.5, 1, 4]);

/** The refill trigger: the buffer asks at 80 % of its window (entry 26). */
export const REFILL_THRESHOLD = 0.8;

/**
 * THE PACING CONFIG — the two-clock law's ONE object, now on DISPLAY
 * time (design v3, R2/R5 — `.tmp/report-design-timeline.md` v3): THE
 * PLAYHEAD IS DISPLAY MS. `logicalMsPerPlayMs` RETIRES — the warp owns
 * the logical-to-display mapping and keeping a second one here would
 * warp twice (the 1:100 mapping turned a 29 973-logical-ms tape into
 * ~50 minutes of video: the operator's silence, cause 1). Display time
 * accrues ONLY at the beats, whose calibration is the design's ONE
 * retune home:
 *
 * - G = 400 display ms — one message exchange's glide (linear, keys at
 *   the ends);
 * - T = 120 display ms — the tick-space beat where the words speak
 *   once (also the display tick grid: tick rows land at its multiples);
 * - Θ = 300 display ms — one timeout's breath (the arc drains, briefly);
 * - H = 200 display ms — one drop glyph's hold.
 *
 * One plain exchange beat = G + T = 520 display ms. Speed divides
 * these display durations and never re-transforms anything; the frame
 * loop's 500 ms gap bound and the linear easing stand unchanged.
 *
 * @type {Readonly<{
 *   source: string,
 *   displayMsPerWallMs: number,
 *   beats: Readonly<{ glideMs: number, tickMs: number, timeoutMs: number, dropHoldMs: number }>,
 *   framesPerSecond: number,
 *   frameGapGuardMs: number,
 *   easing: string,
 * }>}
 */
export const PACING = Object.freeze({
  source: ".tmp/report-design-timeline.md v3, R2 — the content-driven time warp's calibration",
  displayMsPerWallMs: 1,
  beats: Object.freeze({ glideMs: 400, tickMs: 120, timeoutMs: 300, dropHoldMs: 200 }),
  framesPerSecond: 60,
  frameGapGuardMs: 500,
  easing: "linear",
});

/**
 * The clock ratio: how many DISPLAY ms the playhead sweeps per 1 ms
 * of PLAY time at speed 1 — now 1:1, because the rows arrive
 * pre-warped (the warp owns the mapping). The component's frame loop
 * multiplies every wall-clock frame by this before the state machine
 * scales by speed — so speed divides display DURATIONS and never
 * re-transforms.
 *
 * @param {Readonly<{ displayMsPerWallMs: number }>} [pacing]
 * @returns {number} display ms per play ms
 */
export function pacingRatio(pacing = PACING) {
  return pacing.displayMsPerWallMs;
}

/**
 * One FRAME's wall time to the logical window it may sweep — the
 * guard included, as a BOUND: a gap past `frameGapGuardMs` (the
 * measured 500 ms background-tab guard) advances exactly the guard's
 * worth — never nothing. Design Q6-D1 killed the old zeroing guard
 * (once frames churned past 500 ms the playhead froze forever); with
 * the churn mechanisms (A/B/C) dead the bound is a pure safety net:
 * bounded catch-up, no teleport past 500 ms of play time, and no
 * stall possible. A frame that ran backwards still advances nothing.
 *
 * @param {number} wallMs the frame's elapsed wall time
 * @param {Readonly<{ displayMsPerWallMs: number, frameGapGuardMs: number }>} [pacing]
 * @returns {number} the display window to hand the state machine
 */
export function pacedWallMs(wallMs, pacing = PACING) {
  if (!(wallMs > 0)) {
    return 0;
  }
  const bounded = Math.min(wallMs, pacing.frameGapGuardMs);
  return bounded * pacingRatio(pacing);
}

/**
 * THE two-clock step: the logical window one slice of PLAY time is
 * worth, at one speed — bit-for-bit the same arithmetic the frame
 * loop and `advance` perform, so batteries can assert exact equality.
 *
 * @param {number} playMs elapsed play time, wall ms
 * @param {number} [speed] the closed speed set's multiplier
 * @param {Readonly<{ displayMsPerWallMs: number }>} [pacing]
 * @returns {number} the logical ms to advance
 */
export function playheadStep(playMs, speed = 1, pacing = PACING) {
  return (playMs * pacingRatio(pacing)) * speed;
}

/**
 * How much PLAY time a logical span of flight takes at one speed —
 * the duration half of the law (speed divides it; the tape's logical
 * window never moves).
 *
 * @param {number} logicalMs the flight's logical window
 * @param {number} [speed] the closed speed set's multiplier
 * @param {Readonly<{ displayMsPerWallMs: number }>} [pacing]
 * @returns {number} wall ms of play time
 */
export function flightWallMs(logicalMs, speed = 1, pacing = PACING) {
  return (logicalMs / pacingRatio(pacing)) / speed;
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
 *   | { command: "scrub", playheadMs: number }
 *   | { command: "seed", seed: string }} CommandDetail
 */

/**
 * One playhead detail: where the player is, in words a receiver can
 * check.
 *
 * @typedef {{ playheadMs: number, phase: "playing" | "paused", speed: number }} PlayheadDetail
 */

/**
 * The player's state: everything the controls need, nothing else.
 *
 * @typedef {object} PlayerState
 * @property {"playing" | "paused"} phase
 * @property {number} playheadMs
 * @property {number} speed
 * @property {number} bufferMs the buffered window's end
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
    scrub: ["command", "playheadMs"],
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
    if (typeof record.playheadMs !== "number" || !Number.isFinite(record.playheadMs)) {
      errors.push(`playheadMs: must be a finite number, got ${JSON.stringify(record.playheadMs)}`);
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
  if (typeof record.playheadMs !== "number" || !Number.isFinite(record.playheadMs) || record.playheadMs < 0) {
    errors.push(`playheadMs: must be a finite number of at least 0, got ${JSON.stringify(record.playheadMs)}`);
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
 * The pure state machine: one command in, one frozen state out.
 *
 * @param {PlayerState} state the current state
 * @param {CommandDetail} detail the command
 * @param {readonly number[]} eventTimes the tape's distinct event times, ascending
 * @returns {PlayerState} the next state
 */
export function reducePlayerState(state, detail, eventTimes) {
  const errors = validatePlayerEvent(detail);
  if (errors.length > 0) {
    throw new Error(`invalid player command: ${JSON.stringify(errors[0])}`);
  }
  switch (detail.command) {
    case "play":
      return structuralState({
        ...state,
        phase: state.playheadMs >= state.bufferMs ? "paused" : "playing",
      });
    case "pause":
      return structuralState({ ...state, phase: "paused" });
    case "step": {
      const next = eventTimes.find((time) => time > state.playheadMs);
      return structuralState({
        ...state,
        playheadMs: next === undefined ? state.playheadMs : next,
        phase: "paused",
      });
    }
    case "speed":
      return structuralState({ ...state, speed: detail.speed });
    case "scrub":
      return structuralState({
        ...state,
        playheadMs: clamp(detail.playheadMs, 0, state.bufferMs),
      });
    case "seed":
      return structuralState({ ...state, playheadMs: 0, phase: "paused" });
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
 * The player instance: the state machine bound to one buffer's shape.
 * The buffer ALREADY holds slab zero when the player is created
 * (`nextIndex` starts at 1), matching the opened transport.
 *
 * @param {object} spec
 * @param {readonly number[]} spec.eventTimes the buffered tape's distinct event times, ascending
 * @param {number} spec.bufferMs the buffered window's end
 * @returns {{
 *   state: () => PlayerState,
 *   apply: (detail: CommandDetail) => PlayerState,
 *   advance: (wallMs: number) => PlayerState,
 *   takeRefill: () => number | null,
 *   noteRefill: (arrived: { eventTimes: readonly number[], bufferMs: number }) => void,
 *   noteExhausted: () => void,
 *   noteRefillFailed: () => void,
 *   eventTimes: () => readonly number[],
 * }}
 */
export function createPlayer({ eventTimes, bufferMs }) {
  if (!Number.isFinite(bufferMs) || bufferMs <= 0) {
    throw new Error(`createPlayer: bufferMs must be a positive finite window, got ${String(bufferMs)}`);
  }
  /** @type {number[]} */
  let times = mergeTimes([], eventTimes);
  /** @type {PlayerState} */
  let state = structuralState({
    phase: "paused",
    playheadMs: 0,
    speed: 1,
    bufferMs,
    nextIndex: 1,
    awaitingRefill: false,
    exhausted: false,
  });

  return {
    state: () => state,

    apply: (detail) => {
      state = reducePlayerState(state, detail, times);
      return state;
    },

    advance: (wallMs) => {
      if (state.phase !== "playing") {
        return state;
      }
      if (!Number.isFinite(wallMs) || wallMs < 0) {
        throw new Error(`advance: wallMs must be a finite duration, got ${String(wallMs)}`);
      }
      const moved = state.playheadMs + wallMs * state.speed;
      if (moved >= state.bufferMs) {
        state = structuralState({ ...state, playheadMs: state.bufferMs, phase: "paused" });
      } else {
        state = structuralState({ ...state, playheadMs: moved });
      }
      return state;
    },

    takeRefill: () => {
      if (state.exhausted || state.awaitingRefill) {
        return null;
      }
      if (state.playheadMs < REFILL_THRESHOLD * state.bufferMs) {
        return null;
      }
      state = structuralState({ ...state, awaitingRefill: true });
      return state.nextIndex;
    },

    noteRefill: (arrived) => {
      times = mergeTimes(times, arrived.eventTimes);
      state = structuralState({
        ...state,
        bufferMs: arrived.bufferMs,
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

    eventTimes: () => times,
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
 * closed speed set, the time slider over the buffer, and the seed
 * element. Quiet on connect: nothing dispatches and nothing animates
 * until the operator acts (NO auto-start). Every user action reduces
 * the state machine first, then publishes a validated command event
 * and a validated playhead event; while playing, a `requestAnimationFrame`
 * loop advances the playhead by wall time × speed and holds at the
 * buffer's end.
 */
export class UvrscopePlayer extends elementBase {
  constructor() {
    super();
    /** @type {ReturnType<typeof createPlayer> | null} */
    this.player = null;
    /** @type {number} */
    this.frame = 0;
    /** @type {number} */
    this.lastFrameAt = 0;
    /** @type {boolean} */
    this.wired = false;
    /** @type {string} */
    this.seed = "";
    /** @type {HTMLElement | null} */
    this.toggleButton = null;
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
   * read at event time).
   *
   * @param {ReturnType<typeof createPlayer>} player the state machine
   * @param {{ seed?: string }} [settings] the seed element's initial string
   * @returns {void}
   */
  attach(player, settings) {
    this.player = player;
    this.seed = settings?.seed ?? this.seed;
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
      this.slider.value = String(state.playheadMs);
    }
    if (this.output !== null) {
      this.output.value = `${(state.playheadMs / 1000).toFixed(3)} s of ${(state.bufferMs / 1000).toFixed(3)} s`;
    }
    if (this.toggleButton !== null) {
      this.toggleButton.textContent = state.phase === "playing" ? "Pause" : "Play";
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
    toggle.textContent = "Play";

    const step = document.createElement("button");
    step.type = "button";
    step.dataset.action = "step";
    step.textContent = "Step";

    const speedLabel = document.createElement("label");
    speedLabel.textContent = "Speed";
    const speed = document.createElement("select");
    speed.dataset.action = "speed";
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
    slider.min = "0";
    slider.step = "1";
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
      run(/** @type {CommandDetail} */ ({ command: "scrub", playheadMs: Number(this.slider?.value ?? 0) }));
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
      playheadMs: state.playheadMs,
      phase: state.phase,
      speed: state.speed,
    });
  }

  /**
   * The play loop: wall time × speed per frame, publishing every
   * playhead, holding exactly at the buffer's end (entry 26: it holds
   * rather than skipping). The FIRST frame's rAF timestamp can
   * PRECEDE the `performance.now()` that armed the loop (the stamp is
   * the frame's start, the arming happened mid-frame), so a non-
   * positive wall is a frame that moved no time — `advance` stays
   * strict and the call site skips it rather than throwing the loop
   * dead.
   *
   * @returns {void}
   */
  startLoop() {
    if (this.frame !== 0) {
      return;
    }
    this.lastFrameAt = performance.now();
    const step = (/** @type {number} */ now) => {
      this.frame = 0;
      const player = this.player;
      if (player === null) {
        return;
      }
      const wall = now - this.lastFrameAt;
      this.lastFrameAt = now;
      if (Number.isFinite(wall)) {
        // THE TWO-CLOCK LAW: one frame's wall time maps to a logical
        // window through the MEASURED pacing (`pacedWallMs`, guard
        // included); `advance` then scales it by the speed. The
        // playhead moves CONTINUOUSLY, so the fold's flight
        // fractions interpolate every frame and nothing teleports.
        // Pause simply stops this loop: the playhead — and with it
        // the mid-air fraction — holds exactly where it was, and play
        // resumes from that same fraction with no catch-up.
        const logical = pacedWallMs(wall);
        if (logical !== 0) {
          player.advance(logical);
        }
      }
      this.publishPlayhead();
      this.sync();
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
