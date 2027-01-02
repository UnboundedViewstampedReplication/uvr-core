/**
 * The display plan: the deterministic compilation of immutable tape
 * facts into the video-time presentation the player consumes
 * (`.tmp/report-1793.md`'s corrected architecture).
 *
 * Two parts, both pure and both frozen:
 *
 * 1. THE FACT MAP — `T` (ascending tape fact times: zero, every
 *    non-tick `src_at`, the slab logical extent, and on append the
 *    previous plan's whole prefix) mapped to `X` (video times) by
 *    `x[i+1] = x[i] + factHoldMs + (t[i+1] − t[i])`. `factAt` is the
 *    forward map, `tapeAt` its deterministic inverse. Identity is the
 *    `factHoldMs = 0` special case, never an assumption: fact times
 *    come from `src_at` and the slab's logical bounds, and the shipped
 *    identity projector's display coordinates are asserted equal.
 *
 * 2. MESSAGE CLIPS — ball `put`/`take` pairs read their `sent` and
 *    `arrive` tape instants from `src_at`, compile to a motion window
 *    `motionEnd − max(minimum, scale × tape duration)` with a tail
 *    hold, then cluster and space independently of playback rate.
 *
 * Append is prefix-invariant: the previous plan's `T`/`X` are copied
 * byte-for-byte, the suffix anchors at the previous plan end, and only
 * clips whose subjects were absent from the previous plan are floored
 * there — so every previously available `Scene(x)` is unchanged.
 *
 * `Scene(x)` is strict: facts resolve at `tapeAt(x)`, active clips
 * overlay at `x`. There is no preview and no look-ahead.
 */
import { structuralFreeze } from "../structural-freeze.mjs";
import { resolveDisplay } from "./renderer.mjs";

/**
 * One compiled message clip, frozen.
 *
 * @typedef {object} MessageClip
 * @property {string} subject the ball's subject (`ball:<id>`)
 * @property {any} draw the ball's put draw (`{ kind: "ball", from, to }`)
 * @property {number} sent tape send instant (`src_at`)
 * @property {number} arrive tape arrival instant (`src_at`)
 * @property {number} motionStart video time motion starts
 * @property {number} motionEnd video time motion ends (`factAt(arrive)`)
 * @property {number} visibleStart video time the ball first appears
 * @property {number} visibleEnd video time the ball leaves (`motionEnd + tail hold`)
 * @property {string} easing `linear` or `smoothstep`
 */

/**
 * The compiled display plan, deeply frozen.
 *
 * @typedef {object} DisplayPlan
 * @property {{ T: number[], X: number[], factAt: (time: number) => number, tapeAt: (videoMs: number) => number, boundary: number, tapeEnd: number, holdMs: number }} factMap
 * @property {number[]} T ascending distinct tape fact times
 * @property {number[]} X the matching video times
 * @property {(time: number) => number} factAt video time of a tape fact
 * @property {(videoMs: number) => number} tapeAt tape time at a video time (deterministic inverse)
 * @property {MessageClip[]} clips the spaced message clips
 * @property {number[]} beats ascending distinct display beats (Step's targets)
 * @property {number} end the plan's video end (the slider maximum)
 * @property {number} factEnd the fact map's video end
 * @property {number} clipEnd the last clip's `visibleEnd`
 * @property {number} tapeEnd the buffered tape's logical extent (separate from `T.at(-1)`)
 * @property {Readonly<Record<string, unknown>>} config the frozen configuration this plan was compiled with
 */

const safeNonNegativeInteger = (/** @type {number} */ value) => Number.isSafeInteger(value) && value >= 0;
const clamp01 = (/** @type {number} */ value) => (value < 0 ? 0 : value > 1 ? 1 : value);
const ease = (/** @type {number} */ u, /** @type {string} */ kind) => (kind === "smoothstep" ? u * u * (3 - 2 * u) : u);
const compareSubjects = (/** @type {string} */ left, /** @type {string} */ right) => (left < right ? -1 : left > right ? 1 : 0);

/**
 * One block's logical slab extent, asserting the shipped identity fact
 * projector: display coordinates must equal logical coordinates.
 *
 * @param {{ index?: number, logical_from?: number, logical_to?: number, from?: number, to?: number, display_from?: number, display_to?: number }} block
 * @returns {{ from: number, to: number }}
 */
function blockLogicalBounds(block) {
  const from = block.logical_from ?? block.from;
  const to = block.logical_to ?? block.to;
  if (typeof from !== "number" || typeof to !== "number" || !safeNonNegativeInteger(from) || !safeNonNegativeInteger(to) || to < from) {
    throw new Error(`display plan: block ${String(block.index)} has invalid logical extent ${String(from)}..${String(to)}`);
  }
  if (block.display_from !== undefined && block.display_from !== from) {
    throw new Error(`display plan: block ${String(block.index)} display_from ${String(block.display_from)} != logical_from ${String(from)}`);
  }
  if (block.display_to !== undefined && block.display_to !== to) {
    throw new Error(`display plan: block ${String(block.index)} display_to ${String(block.display_to)} != logical_to ${String(to)}`);
  }
  return { from, to };
}

/**
 * Derive the buffered tape end from contiguous slab logical extents —
 * tape authority, never a row's display coordinate.
 *
 * @param {Array<{ index?: number, logical_from?: number, logical_to?: number, from?: number, to?: number, display_from?: number, display_to?: number }>} blocks
 * @returns {number}
 */
export function deriveTapeEnd(blocks) {
  if (!Array.isArray(blocks) || blocks.length === 0) {
    throw new Error("display plan: at least one block is required");
  }
  /** @type {number | null} */
  let expectedFrom = null;
  let tapeEnd = 0;
  for (const block of blocks) {
    const { from, to } = blockLogicalBounds(block);
    if (expectedFrom !== null && from !== expectedFrom) {
      throw new Error(`display plan: block ${String(block.index)} starts at ${String(from)}, expected ${String(expectedFrom)}`);
    }
    expectedFrom = to;
    tapeEnd = to;
  }
  return tapeEnd;
}

/**
 * FactMap construction.
 *
 * Initial buffer: `T = sorted distinct({0} ∪ factTimes ∪ {tapeEnd})`,
 * `X[0] = 0`, `X[i+1] = X[i] + h + (T[i+1] − T[i])`.
 *
 * Append: the previous plan's entire `T`/`X` prefix is copied
 * byte-for-byte; the suffix starts at
 * `max(previous fact video time, previous plan end)`; the intervening
 * interval remains a hold at the previous last fact. A newly appended
 * fact at or before the previous last fact is refused: with `h > 0` it
 * would insert a new hold into the frozen prefix.
 *
 * @param {number[]} factTimes non-tick fact instants (`src_at`)
 * @param {number} tapeEnd the buffered tape's logical extent
 * @param {number} h factHoldMs
 * @param {{ T: number[], X: number[], end: number } | null} [previous] the prior plan on append
 * @returns {{ T: number[], X: number[], factAt: (time: number) => number, tapeAt: (videoMs: number) => number, boundary: number, tapeEnd: number, holdMs: number }}
 */
function compileFactMap(factTimes, tapeEnd, h, previous = null) {
  if (!safeNonNegativeInteger(tapeEnd)) {
    throw new Error(`display plan: tapeEnd must be a non-negative safe integer, got ${String(tapeEnd)}`);
  }
  if (!safeNonNegativeInteger(h)) {
    throw new Error(`display plan: factHoldMs must be a non-negative safe integer, got ${String(h)}`);
  }
  for (const time of factTimes) {
    if (!safeNonNegativeInteger(time)) {
      throw new Error(`display plan: fact time must be a non-negative safe integer, got ${String(time)}`);
    }
  }

  const T = [...new Set([0, ...factTimes, tapeEnd, ...(previous === null ? [] : previous.T)])]
    .sort((left, right) => left - right);
  const indexByTime = new Map(T.map((time, index) => [time, index]));

  /** @type {number[]} */
  let X;
  let boundary = -1;
  if (previous === null) {
    X = [0];
    for (let index = 1; index < T.length; index += 1) {
      X.push(X[index - 1] + h + (T[index] - T[index - 1]));
    }
  } else {
    const previousLast = previous.T[previous.T.length - 1];
    const found = previousLast === undefined ? undefined : indexByTime.get(previousLast);
    if (found === undefined || found !== previous.T.length - 1) {
      throw new Error("display plan: the previous plan prefix is not preserved by append");
    }
    boundary = found;
    for (let index = 0; index < previous.T.length; index += 1) {
      if (T[index] !== previous.T[index]) {
        throw new Error("display plan: the previous plan prefix is not preserved by append");
      }
    }
    X = previous.X.slice(0, boundary + 1);
    let x = Math.max(X[boundary], previous.end);
    for (let index = boundary + 1; index < T.length; index += 1) {
      x += h + (T[index] - T[index - 1]);
      X.push(x);
    }
  }

  const anchorAt = (/** @type {number} */ index) => (
    previous !== null && index === boundary ? Math.max(X[index], previous.end) : X[index]
  );
  const factAt = (/** @type {number} */ time) => {
    const index = indexByTime.get(time);
    if (index === undefined) throw new Error(`display plan: factAt(${String(time)}) is not a fact time`);
    return X[index];
  };
  const tapeAt = (/** @type {number} */ videoMs) => {
    if (!Number.isFinite(videoMs) || videoMs < 0) {
      throw new Error(`display plan: tapeAt video time must be finite and non-negative, got ${String(videoMs)}`);
    }
    const last = T.length - 1;
    if (videoMs >= X[last]) return T[last];
    let low = 0;
    let high = last;
    while (high - low > 1) {
      const middle = (low + high) >> 1;
      if (X[middle] <= videoMs) low = middle;
      else high = middle;
    }
    const holdEnd = anchorAt(low) + h;
    if (videoMs < holdEnd) return T[low];
    return T[low] + (videoMs - holdEnd);
  };

  return { T, X, factAt, tapeAt, boundary, tapeEnd, holdMs: h };
}

/**
 * Pair ball `put`/`take` facts by subject and build raw clips before
 * cluster spacing. `sent` and `arrive` are read from `src_at` — the
 * tape's own instants. A self-send (`sent === arrive`) has no chord
 * and no clip; an unpaired or duplicate ball fact refuses by name.
 *
 * @param {import("./timeline-contract.mjs").TimelineRow[]} rows
 * @param {(time: number) => number} factAt
 * @param {Record<string, any>} config the frozen configuration
 * @returns {MessageClip[]}
 */
function rawClips(rows, factAt, config) {
  /** @type {Map<string, import("./timeline-contract.mjs").TimelineRow>} */
  const puts = new Map();
  /** @type {Map<string, import("./timeline-contract.mjs").TimelineRow>} */
  const takes = new Map();
  for (const row of rows) {
    if (row._type === "put" && row.draw?.kind === "ball") {
      if (puts.has(row.subject)) throw new Error(`display plan: duplicate ball put ${row.subject}`);
      puts.set(row.subject, row);
    }
    if (row._type === "take" && typeof row.subject === "string" && row.subject.startsWith("ball:")) {
      if (takes.has(row.subject)) throw new Error(`display plan: duplicate ball take ${row.subject}`);
      takes.set(row.subject, row);
    }
  }

  /** @type {MessageClip[]} */
  const clips = [];
  for (const [subject, put] of puts) {
    const take = takes.get(subject);
    if (take === undefined || put._type !== "put" || take._type !== "take") {
      throw new Error(`display plan: unpaired ball fact ${subject}`);
    }
    const sent = put.src_at;
    const arrive = take.src_at;
    if (!safeNonNegativeInteger(sent) || !safeNonNegativeInteger(arrive) || arrive < sent) {
      throw new Error(`display plan: ball ${subject} has invalid sent/arrive ${String(sent)}/${String(arrive)}`);
    }
    if (sent === arrive) continue;
    const scale = config.messageMotionScalePercent / 100;
    const motionMs = Math.max(config.messageMinMotionMs, scale * (arrive - sent));
    if (!(motionMs > 0)) throw new Error(`display plan: non-positive motion duration for ${subject}`);
    const motionEnd = factAt(arrive);
    const motionStart = motionEnd - motionMs;
    clips.push({
      subject,
      draw: put.draw,
      sent,
      arrive,
      motionStart,
      motionEnd,
      visibleStart: motionStart,
      visibleEnd: motionEnd + config.messageTailHoldMs,
      easing: config.messageEasing,
    });
  }
  return clips;
}

/**
 * Deterministic cluster spacing: overlapping or touching clips form
 * one cluster; a later cluster shifts by the missing display time so
 * the configured minimum gap holds. Code-unit subject order is
 * locale-independent. Clips within a cluster keep their offsets.
 *
 * @param {MessageClip[]} raw
 * @param {number} gap messageGapMs
 * @returns {MessageClip[]} the same clip objects, in sorted order, shifted in place
 */
function spaceClips(raw, gap) {
  const sorted = [...raw].sort((left, right) => (
    left.visibleStart - right.visibleStart
    || left.visibleEnd - right.visibleEnd
    || compareSubjects(left.subject, right.subject)
  ));
  /** @type {MessageClip[][]} */
  const clusters = [];
  for (const clip of sorted) {
    const last = clusters[clusters.length - 1];
    const clusterEnd = last === undefined ? Number.NEGATIVE_INFINITY : Math.max(...last.map((entry) => entry.visibleEnd));
    if (last !== undefined && clip.visibleStart <= clusterEnd) last.push(clip);
    else clusters.push([clip]);
  }

  let offset = 0;
  let previousEnd = Number.NEGATIVE_INFINITY;
  for (const cluster of clusters) {
    const start = Math.min(...cluster.map((clip) => clip.visibleStart)) + offset;
    if (start < previousEnd + gap) offset += previousEnd + gap - start;
    for (const clip of cluster) {
      clip.visibleStart += offset;
      clip.motionStart += offset;
      clip.visibleEnd += offset;
      clip.motionEnd += offset;
    }
    previousEnd = Math.max(...cluster.map((clip) => clip.visibleEnd));
  }
  return sorted;
}

/**
 * Compile a frozen, deterministic display plan over validated fact
 * rows. Refuses by name: non-monotone rows, `src_at`/`at` axis
 * disagreement, unsafe coordinates, duplicate or unpaired ball facts,
 * an interleaved appended fact and a backwards appended tape end.
 *
 * @param {import("./timeline-contract.mjs").TimelineRow[]} rows the buffer's rows, (at, seq)-ordered
 * @param {number} tapeEnd the buffered tape's logical extent
 * @param {Record<string, any>} config the frozen playback configuration
 * @param {DisplayPlan | null} [previous] the prior plan on append
 * @returns {DisplayPlan} the frozen plan
 */
export function compilePlan(rows, tapeEnd, config, previous = null) {
  if (!Array.isArray(rows)) throw new Error("display plan: rows must be an array");
  let previousAt = -1;
  for (const row of rows) {
    if (row.at < previousAt) {
      throw new Error(`display plan: rows are not monotone at ${String(row.at)} after ${String(previousAt)}`);
    }
    previousAt = row.at;
    if (row._type !== "tick" && row.src_at !== row.at) {
      throw new Error(`display plan: row ${String(row.seq)} ${row._type} has src_at ${String(row.src_at)} != at ${String(row.at)} — the axes are not identity`);
    }
  }
  const factTimes = rows.filter((row) => row._type !== "tick").map((row) => row.src_at);

  if (previous !== null) {
    const previousLast = previous.T[previous.T.length - 1];
    if (tapeEnd < previousLast) {
      throw new Error(`display plan: appended tape end ${String(tapeEnd)} precedes the previous last fact ${String(previousLast)}`);
    }
    for (const time of factTimes) {
      if (!previous.T.includes(time) && time <= previousLast) {
        throw new Error(`display plan: appended fact ${String(time)} interleaves the previous plan (last fact ${String(previousLast)})`);
      }
    }
  }

  const factMap = compileFactMap(factTimes, tapeEnd, config.factHoldMs, previous);
  let raw = rawClips(rows, factMap.factAt, config);
  if (previous !== null) {
    // New clips are classified by previous-plan subject membership: a
    // clip already present is never floored, even when its arrival
    // lies beyond the previous tape end.
    const oldSubjects = new Set(previous.clips.map((clip) => clip.subject));
    raw = raw.map((clip) => (oldSubjects.has(clip.subject)
      ? clip
      : {
        ...clip,
        motionStart: Math.max(clip.motionStart, previous.end),
        visibleStart: Math.max(clip.visibleStart, previous.end),
      }));
  }
  const clips = spaceClips(raw, config.messageGapMs);
  const factEnd = factMap.X[factMap.X.length - 1];
  const clipEnd = clips.reduce((maximum, clip) => Math.max(maximum, clip.visibleEnd), 0);
  const end = Math.max(factEnd, clipEnd);
  const beats = [...new Set([
    ...factMap.X.filter((time) => time >= 0 && time <= end),
    ...clips.flatMap((clip) => [clip.visibleStart, clip.motionStart, clip.motionEnd, clip.visibleEnd]),
  ])].filter((time) => time >= 0 && time <= end).sort((left, right) => left - right);

  return structuralFreeze({
    factMap,
    T: factMap.T,
    X: factMap.X,
    factAt: factMap.factAt,
    tapeAt: factMap.tapeAt,
    clips,
    beats,
    end,
    factEnd,
    clipEnd,
    tapeEnd,
    config,
  });
}

/**
 * Compile directly from timeline blocks, deriving the tape extent
 * from the contiguous slab logical bounds.
 *
 * @param {Array<{ index?: number, logical_from?: number, logical_to?: number, from?: number, to?: number, display_from?: number, display_to?: number, rows: unknown[] }>} blocks
 * @param {Record<string, any>} config the frozen playback configuration
 * @param {DisplayPlan | null} [previous] the prior plan on append
 * @returns {DisplayPlan} the frozen plan
 */
export function compilePlanFromBlocks(blocks, config, previous = null) {
  const rows = /** @type {import("./timeline-contract.mjs").TimelineRow[]} */ (
    blocks.flatMap((block) => block.rows)
  );
  return compilePlan(rows, deriveTapeEnd(blocks), config, previous);
}

/**
 * A clip's eased motion fraction at a video time: clamped 0..1 over
 * the motion window, then the clip's easing. The tail hold holds 1.
 *
 * @param {MessageClip} clip
 * @param {number} videoMs
 * @returns {number} the 0..1 chord fraction
 */
export function clipFraction(clip, videoMs) {
  const u = clamp01((videoMs - clip.motionStart) / (clip.motionEnd - clip.motionStart));
  return ease(u, clip.easing);
}

/**
 * Overlay the active ball clips onto a resolved display. Balls are
 * clip-driven: a tape `take` cannot prematurely remove a ball whose
 * compiled tail hold still runs, and a ball may appear before its tape
 * send as presentation. Inactive ball subjects are removed.
 *
 * @param {import("./renderer.mjs").Display} display the resolved fact display (mutated in place)
 * @param {DisplayPlan} plan
 * @param {number} videoMs
 * @returns {import("./renderer.mjs").Display} the same display
 */
export function overlayBalls(display, plan, videoMs) {
  const active = plan.clips.filter((clip) => clip.visibleStart <= videoMs && videoMs < clip.visibleEnd);
  const activeSubjects = new Set(active.map((clip) => clip.subject));
  for (const subject of [...display.keys()]) {
    if (subject.startsWith("ball:") && !activeSubjects.has(subject)) display.delete(subject);
  }
  for (const clip of active) {
    display.set(clip.subject, {
      subject: clip.subject,
      draw: clip.draw,
      keys: [{ at: videoMs, v: clipFraction(clip, videoMs) }],
    });
  }
  return display;
}

/**
 * Strict `Scene(x)`: facts at `tapeAt(x)`, then active clips at `x`.
 * No preview, no look-ahead — a pure function of (tape, plan, video).
 *
 * @param {import("./timeline-contract.mjs").TimelineRow[]} rows
 * @param {DisplayPlan} plan
 * @param {number} videoMs
 * @returns {{ videoMs: number, tapeMs: number, display: import("./renderer.mjs").Display }}
 */
export function sceneAt(rows, plan, videoMs) {
  const tapeMs = plan.tapeAt(videoMs);
  const display = overlayBalls(resolveDisplay(rows, tapeMs), plan, videoMs);
  return { videoMs, tapeMs, display };
}

/**
 * One scene's bytes: video time, tape time and the display map — the
 * seek-reversibility and append-prefix comparisons.
 *
 * @param {{ videoMs: number, tapeMs: number, display: import("./renderer.mjs").Display }} scene
 * @returns {string}
 */
export function sceneBytes(scene) {
  return JSON.stringify({ videoMs: scene.videoMs, tapeMs: scene.tapeMs, display: [...scene.display] });
}
