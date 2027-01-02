/**
 * The author-facing playback configuration: the thirteen attributes the
 * author of `uvrscope.html` declares on the player element (UX.md's
 * "Author-facing playback configuration"). Parse → validate → freeze,
 * fail closed BY NAME, before any Worker opens or any animation starts.
 *
 * This module touches no DOM at module load: `parsePlaybackAttributes`
 * is the pure core over a reader and a name list, and
 * `parsePlaybackConfig` is the thin element adapter. The frozen result
 * is reused verbatim on seed reopen — one declaration, one config, one
 * truth for the frame clock, the display-plan compiler and the host
 * alarms.
 *
 * The three frame-clock values satisfy `frameGapRebaseMs ×
 * framesPerSecond >= 2000` (two whole frame quanta). The four host
 * values retain the election constraints:
 * `unit <= min <= max <= 2 × unit`, `heartbeat < min`,
 * `2 × unit <= 4294967295`. RaftScope's 50/100–200 ms numbers and the
 * circular arc are demo configuration, never VRR/UVR requirements.
 */

/** The complete declaration's attribute names, in document order. */
export const PLAYBACK_ATTRIBUTE_NAMES = Object.freeze([
  "data-playback-display-ms-per-wall-second",
  "data-playback-frames-per-second",
  "data-playback-frame-gap-rebase-ms",
  "data-display-fact-hold-ms",
  "data-message-min-motion-ms",
  "data-message-motion-scale-percent",
  "data-message-tail-hold-ms",
  "data-message-gap-ms",
  "data-message-easing",
  "data-heartbeat-interval-ms",
  "data-election-timeout-unit-ms",
  "data-election-alarm-min-ms",
  "data-election-alarm-max-ms",
]);

/** The three managed prefixes whose unknown declarations refuse by name. */
const MANAGED_PREFIXES = Object.freeze(["data-playback-", "data-display-", "data-message-"]);

/** The closed easing enum. */
export const MESSAGE_EASINGS = Object.freeze(["linear", "smoothstep"]);

/** The uint32 ceiling every logical-millisecond host value obeys. */
const UINT32_MAX = 4_294_967_295;

/**
 * @typedef {object} PlaybackConfig
 * @property {number} displayMsPerWallSecond display ms per wall second at speed 1
 * @property {number} framesPerSecond published Play frames per wall second
 * @property {number} frameGapRebaseMs wall ms before a callback gap rebases
 * @property {number} factHoldMs display ms held at each non-tick tape fact
 * @property {number} messageMinMotionMs minimum display ms of message motion
 * @property {number} messageMotionScalePercent percentage of the tape flight used as motion
 * @property {number} messageTailHoldMs display ms held at the destination
 * @property {number} messageGapMs minimum display ms between message clusters
 * @property {string} messageEasing `linear` or `smoothstep`
 * @property {number} heartbeatIntervalMs logical ms between Commit heartbeats
 * @property {number} electionTimeoutUnitMs logical ms the alarm range scales by
 * @property {number} alarmMinMs logical ms the seeded alarm draw starts at
 * @property {number} alarmMaxMs logical ms the seeded alarm draw ends at
 * @property {number} timeoutArcWindowMs derived: `2 × electionTimeoutUnitMs`
 */

/** The declared defaults — the shipped profile, frozen. */
export const DEFAULT_PLAYBACK_CONFIG = Object.freeze({
  displayMsPerWallSecond: 10,
  framesPerSecond: 60,
  frameGapRebaseMs: 500,
  factHoldMs: 0,
  messageMinMotionMs: 250,
  messageMotionScalePercent: 100,
  messageTailHoldMs: 100,
  messageGapMs: 0,
  messageEasing: "linear",
  heartbeatIntervalMs: 50,
  electionTimeoutUnitMs: 100,
  alarmMinMs: 100,
  alarmMaxMs: 200,
  timeoutArcWindowMs: 200,
});

/** Attribute name to frozen field name, in declaration order. */
const FIELD_FOR = Object.freeze({
  "data-playback-display-ms-per-wall-second": "displayMsPerWallSecond",
  "data-playback-frames-per-second": "framesPerSecond",
  "data-playback-frame-gap-rebase-ms": "frameGapRebaseMs",
  "data-display-fact-hold-ms": "factHoldMs",
  "data-message-min-motion-ms": "messageMinMotionMs",
  "data-message-motion-scale-percent": "messageMotionScalePercent",
  "data-message-tail-hold-ms": "messageTailHoldMs",
  "data-message-gap-ms": "messageGapMs",
  "data-message-easing": "messageEasing",
  "data-heartbeat-interval-ms": "heartbeatIntervalMs",
  "data-election-timeout-unit-ms": "electionTimeoutUnitMs",
  "data-election-alarm-min-ms": "alarmMinMs",
  "data-election-alarm-max-ms": "alarmMaxMs",
});

/**
 * Integer ranges: attribute name -> `[minimum, maximum]` (inclusive).
 * The frame-gap maximum is the standing 60 s bound; the cross-field
 * `G × F >= 2000` rule is checked separately.
 * @type {Readonly<Record<string, readonly [number, number]>>}
 */
const RANGES = Object.freeze({
  "data-playback-display-ms-per-wall-second": [1, 1_000],
  "data-playback-frames-per-second": [1, 240],
  "data-playback-frame-gap-rebase-ms": [1, 60_000],
  "data-display-fact-hold-ms": [0, 60_000],
  "data-message-min-motion-ms": [0, 60_000],
  "data-message-motion-scale-percent": [1, 1_000],
  "data-message-tail-hold-ms": [0, 60_000],
  "data-message-gap-ms": [0, 60_000],
  "data-heartbeat-interval-ms": [1, UINT32_MAX],
  "data-election-timeout-unit-ms": [1, UINT32_MAX],
  "data-election-alarm-min-ms": [1, UINT32_MAX],
  "data-election-alarm-max-ms": [1, UINT32_MAX],
});

/** Canonical unsigned decimal: no sign, no leading zero, digits only. */
const CANONICAL = /^(0|[1-9][0-9]*)$/;

/**
 * Parses one canonical unsigned decimal integer within `[min, max]`.
 *
 * @param {string} name the attribute's name, for the refusal
 * @param {string | null} raw the attribute's value
 * @param {readonly [number, number]} range the inclusive bounds
 * @returns {number} the parsed value
 */
function parseUint(name, raw, range) {
  if (raw === null || raw === undefined) {
    throw new Error(`playback config: ${name} is missing`);
  }
  if (!CANONICAL.test(raw)) {
    throw new Error(`playback config: ${name} must be a canonical unsigned decimal integer, got ${JSON.stringify(raw)}`);
  }
  const value = Number(raw);
  if (!Number.isSafeInteger(value)) {
    throw new Error(`playback config: ${name} exceeds the safe-integer range: ${raw}`);
  }
  if (value < range[0] || value > range[1]) {
    throw new Error(`playback config: ${name} must be within ${String(range[0])}–${String(range[1])}, got ${String(value)}`);
  }
  return value;
}

/**
 * The pure core: read the thirteen declarations through `read`, scan
 * `attributeNames` for unknown managed declarations, cross-check the
 * frame-clock and host constraints, and return the frozen config.
 *
 * @param {(name: string) => string | null} read one attribute's value
 * @param {Iterable<string>} attributeNames every attribute name present (for the unknown scan)
 * @returns {PlaybackConfig} the frozen, validated configuration
 * @throws {Error} naming the first attribute that is missing, malformed,
 *   out of range, inconsistent or unknown
 */
export function parsePlaybackAttributes(read, attributeNames) {
  for (const name of attributeNames) {
    if (MANAGED_PREFIXES.some((prefix) => name.startsWith(prefix)) && !(name in FIELD_FOR)) {
      throw new Error(`playback config: ${name} is not one of the thirteen declared attributes`);
    }
  }

  /** @type {Record<string, number | string>} */
  const values = {};
  for (const [name, field] of Object.entries(FIELD_FOR)) {
    if (field === "messageEasing") {
      const raw = read(name);
      if (raw === null) {
        throw new Error(`playback config: ${name} is missing`);
      }
      if (!MESSAGE_EASINGS.includes(raw)) {
        throw new Error(`playback config: ${name} must be one of ${JSON.stringify(MESSAGE_EASINGS)}, got ${JSON.stringify(raw)}`);
      }
      values[field] = raw;
      continue;
    }
    const range = RANGES[name];
    if (range === undefined) {
      throw new Error(`playback config: ${name} has no declared range`);
    }
    values[field] = parseUint(name, read(name), range);
  }

  const displayMsPerWallSecond = /** @type {number} */ (values.displayMsPerWallSecond);
  const framesPerSecond = /** @type {number} */ (values.framesPerSecond);
  const frameGapRebaseMs = /** @type {number} */ (values.frameGapRebaseMs);
  const heartbeatIntervalMs = /** @type {number} */ (values.heartbeatIntervalMs);
  const electionTimeoutUnitMs = /** @type {number} */ (values.electionTimeoutUnitMs);
  const alarmMinMs = /** @type {number} */ (values.alarmMinMs);
  const alarmMaxMs = /** @type {number} */ (values.alarmMaxMs);

  if (frameGapRebaseMs * framesPerSecond < 2_000) {
    throw new Error(
      `playback config: data-playback-frame-gap-rebase-ms × data-playback-frames-per-second must be at least 2000, got ${String(frameGapRebaseMs * framesPerSecond)}`,
    );
  }
  if (!(electionTimeoutUnitMs <= alarmMinMs && alarmMinMs <= alarmMaxMs && alarmMaxMs <= 2 * electionTimeoutUnitMs)) {
    throw new Error(
      `playback config: election timeouts must satisfy unit ≤ min ≤ max ≤ 2 × unit, got ${String(electionTimeoutUnitMs)}/${String(alarmMinMs)}/${String(alarmMaxMs)}`,
    );
  }
  if (heartbeatIntervalMs >= alarmMinMs) {
    throw new Error(
      `playback config: data-heartbeat-interval-ms must be below data-election-alarm-min-ms, got ${String(heartbeatIntervalMs)} ≥ ${String(alarmMinMs)}`,
    );
  }
  if (2 * electionTimeoutUnitMs > UINT32_MAX) {
    throw new Error(
      `playback config: 2 × data-election-timeout-unit-ms must fit the tape's uint32 range, got ${String(2 * electionTimeoutUnitMs)}`,
    );
  }

  return Object.freeze({
    displayMsPerWallSecond,
    framesPerSecond,
    frameGapRebaseMs,
    factHoldMs: /** @type {number} */ (values.factHoldMs),
    messageMinMotionMs: /** @type {number} */ (values.messageMinMotionMs),
    messageMotionScalePercent: /** @type {number} */ (values.messageMotionScalePercent),
    messageTailHoldMs: /** @type {number} */ (values.messageTailHoldMs),
    messageGapMs: /** @type {number} */ (values.messageGapMs),
    messageEasing: /** @type {string} */ (values.messageEasing),
    heartbeatIntervalMs,
    electionTimeoutUnitMs,
    alarmMinMs,
    alarmMaxMs,
    timeoutArcWindowMs: 2 * electionTimeoutUnitMs,
  });
}

/**
 * The element adapter: read the thirteen declarations off the live
 * player element. Any missing, malformed, out-of-range, inconsistent or
 * unknown `data-playback-*`, `data-display-*` or `data-message-*`
 * declaration throws by name — before a Worker is opened and before any
 * animation frame is requested.
 *
 * @param {Element} host the `<uvrscope-player>` element
 * @returns {PlaybackConfig} the frozen, validated configuration
 */
export function parsePlaybackConfig(host) {
  const names = [...host.attributes].map((attribute) => attribute.name);
  return parsePlaybackAttributes((name) => host.getAttribute(name), names);
}
