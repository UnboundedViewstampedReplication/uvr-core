/**
 * The page: ONE module bootstrap over the TIMELINE pipeline (design v2
 * §5/§8): transport (tape) -> transform seam (timeline rows) -> the
 * player and the upsert renderer. NO FOLD ON ANY PATH — `fold.mjs`
 * retires with this rewrite; per-frame work is the resolver's cursor
 * over newly-crossed rows plus the key lerp (Q6-A/B/C dead by
 * construction), and the refill latch releases on a rejected send
 * (Q6-D2).
 *
 * THE DEFAULT IS THE LIVE STORY PIPE: a plain load boots the REAL
 * Worker transport and the REAL `uvr-timeline.wasm` transform (ABI 2,
 * cursor threaded), and the open frame carries the STORY seed, the
 * genesis roster and the SCENARIO (the nemesis instants — cut, arm,
 * heal — the golden request uses): the backend spools THE story live,
 * byte-reproducible, and a fresh seed with the same scenario tells a
 * fresh story. `pipeline: "fixture"` keeps the rendering corpus behind
 * the fixture seams; `pipeline: "story"` keeps the pre-recorded story
 * tape through the real wasm seam. Any `{ transport }` / `{
 * transform }` injection overrides the pipeline: same shapes either
 * way — page, player and renderer cannot tell.
 *
 * R3 still stands: the pre-open roster is the derived genesis law and
 * the seed comes from the seed element (the recorded story's seed on
 * the live pipe initially; `DEFAULT_SEED` on the fixture corpora).
 * `onBufferEnd: "hold"` (default) holds by the player's own clamp;
 * `"loop"` re-opens explicitly. Quiet load: one paint at video zero,
 * no dispatch, until the operator presses a control.
 *
 * Carried under the RaftScope port's ISC carriage law (decision-log
 * entry 19), <https://github.com/ongardie/raftscope>: the SVG skeleton
 * this page boots is the ported rendering set's.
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
import { DEFAULT_SEED } from "../tape/rng.mjs";
import { parsePlaybackConfig } from "./playback-config.mjs";
import { compilePlanFromBlocks, overlayBalls } from "./display-plan.mjs";
import {
  COMMAND_EVENT,
  PLAYHEAD_EVENT,
  UvrscopePlayer,
  createPlayer,
  subscribePlayerEvent,
} from "./player.mjs";
import { createRowResolver, createTimelineRenderer } from "./renderer.mjs";
import {
  acceptTapeReply,
  createFixtureTransport,
  createWorkerTransport,
  genesisMembers,
  readFixtureSlabs,
  tapeOpenFrame,
} from "./transport.mjs";
import { readTimelineBlocks } from "./timeline-contract.mjs";
import { createFixtureTransform, createTimelineTransform } from "./transform-seam.mjs";

/** The committed tape fixture: the mock transport's blocks. */
const TAPE_FIXTURE_URL = new URL("fixtures/tape-fixture-uvr-default.json", import.meta.url);

/** The committed rendering-corpus fixture: the fixture pipeline's rows. */
const TIMELINE_FIXTURE_URL = new URL("fixtures/timeline-fixture-uvr-default.json", import.meta.url);

/** The backend lane's pre-recorded STORY tape: run 3's default corpus (read-only). */
const STORY_TAPE_URL = new URL("../tape/story-tape-uvr-default.json", import.meta.url);

/**
 * What happens at the buffer's end: `hold` keeps the playhead at the
 * window's end BY THE PLAYER'S OWN CLAMP (no refusal needed), `loop`
 * re-opens explicitly and restarts the world at t=0.
 *
 * @typedef {"hold" | "loop"} BufferEnd
 */

/**
 * The page's handle: where the video clock is, which end law runs, and
 * how to detach the subscriptions.
 *
 * @typedef {object} UvrscopePage
 * @property {() => number} videoMs the current video time, display ms
 * @property {BufferEnd} bufferEnd the end law this page runs
 * @property {() => void} stop detach every subscription and close the seams
 */

/**
 * Fetches a committed fixture array and runs it through its
 * perimeter (parse, validate, freeze, fail closed and name).
 *
 * @param {URL} url
 * @param {(parsed: unknown) => any[]} read the perimeter for this fixture kind
 * @returns {Promise<any[]>}
 */
async function loadFixture(url, read) {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`fixture missing at ${url.pathname} (HTTP ${String(response.status)})`);
  }
  return read(await response.json());
}

/**
 * The default transport: the REAL Worker (tape blocks), its URL
 * resolved against the page — the Worker itself anchors the wasm at the
 * site root (R5's path split).
 *
 * @param {Document} doc
 * @returns {import("./transport.mjs").TapeTransport}
 */
function workerTransport(doc) {
  const worker = new Worker(new URL("web/tape/worker.mjs", doc.baseURI), { type: "module" });
  return createWorkerTransport({
    worker: /** @type {import("./transport.mjs").WorkerLike} */ (worker),
  });
}

/** The recorded story's seed (the golden request's law). */
export const STORY_SEED = "story-tape";

/** The nemesis script as it rides the open frame: cut, arm, heal. */
export const STORY_SCENARIO = Object.freeze({ cut_at: 1_800, fault_arm_at: 4_300, heal_at: 8_000 });

/** The pipeline a plain page load runs: the LIVE story pipe. */
export const DEFAULT_PIPELINE = "real";

/**
 * The scenario policy: the LIVE story pipe's opens carry the scripted
 * nemesis (the backend spools THE story from it); the fixture corpora
 * open without one.
 *
 * @param {string} pipeline
 * @returns {import("./transport.mjs").TapeScenario | undefined}
 */
export function scenarioForPipeline(pipeline) {
  return pipeline === "real" ? STORY_SCENARIO : undefined;
}

/**
 * The seed policy: the live story pipe opens THE recorded story's
 * seed; the fixture corpora open the engine's default seed.
 *
 * @param {string} pipeline
 * @returns {string}
 */
export function seedForPipeline(pipeline) {
  return pipeline === "real" ? STORY_SEED : DEFAULT_SEED;
}

/**
 * The plain-load open frame: the DEFAULT pipe's seed, genesis roster
 * and scenario — the frame the batteries pin to the golden.
 *
 * @param {{ members: Array<{ system: string, node: string, weight: number }> }} topology
 * @returns {import("./transport.mjs").TapeOpenFrame}
 */
export function defaultOpenFrame(topology) {
  return tapeOpenFrame({
    seed: seedForPipeline(DEFAULT_PIPELINE),
    topology,
    scenario: scenarioForPipeline(DEFAULT_PIPELINE),
  });
}

/**
 * The page-owned status projection. The prefix names BOTH clocks —
 * video time (the slider's axis) and tape time (`tapeAt(videoMs)`) —
 * and tape words append facts only: they never override the phase,
 * video time or tape time.
 *
 * @param {object} spec
 * @param {"playing" | "paused"} spec.phase
 * @param {number} spec.videoMs the video clock
 * @param {number} spec.tapeMs tape time at the video clock
 * @param {number} spec.planEnd the compiled plan's video end
 * @param {string} [spec.words]
 * @returns {string}
 */
export function playbackStatus({ phase, videoMs, tapeMs, planEnd, words }) {
  const prefix = `${phase} · video ${(videoMs / 1000).toFixed(3)} s of ${(planEnd / 1000).toFixed(3)} s · tape ${tapeMs.toFixed(3)} ms`;
  if (typeof words !== "string" || words.length === 0) {
    return prefix;
  }
  const parts = words.split(" · ");
  const hasTransportPrefix = parts[0] === "playing" && parts[1]?.startsWith("playhead ") === true;
  const facts = hasTransportPrefix ? parts.slice(2).join(" · ") : words;
  return facts.length === 0 ? prefix : `${prefix} · ${facts}`;
}

/**
 * A thrown value's stable user-facing reason.
 *
 * @param {unknown} value
 * @returns {string}
 */
function errorReason(value) {
  return value instanceof Error ? value.message : String(value);
}

/**
 * The visible status for a rejected refill.
 *
 * @param {unknown} fault
 * @returns {string}
 */
export function refillFailureStatus(fault) {
  return `refill failed: ${errorReason(fault)}`;
}

/**
 * The visible status for an exhausted tape.
 *
 * @param {number} videoMs the video clock at exhaustion
 * @returns {string}
 */
export function exhaustedStatus(videoMs) {
  return `tape exhausted at display ${(videoMs / 1000).toFixed(3)} s`;
}

/**
 * The visible status for a named boot refusal.
 *
 * @param {unknown} error
 * @returns {string}
 */
export function bootRefusalStatus(error) {
  return `failed to boot: ${errorReason(error)}`;
}

/**
 * Displays a named boot refusal in the page's existing live status region.
 *
 * @param {Document} doc
 * @param {unknown} error
 * @returns {string}
 */
export function showBootRefusal(doc, error) {
  const message = bootRefusalStatus(error);
  const status = doc.querySelector("#status");
  if (status instanceof HTMLElement) {
    status.textContent = message;
  }
  return message;
}

/**
 * Bootstraps the page over the timeline pipeline, quiet.
 *
 * @param {Document} [doc] the page document (injectable for the browser lane)
 * @param {object} [options]
 * @param {import("./transport.mjs").TapeTransport} [options.transport] the tape seam — the real Worker by default, the fixture mock injectable
 * @param {{ transform: (tapeBlocks: unknown[]) => import("./timeline-contract.mjs").TimelineBlock[] }} [options.transform] the transform seam — the real wasm seam by default, the fixture mock injectable
 * @param {"story" | "fixture" | "real"} [options.pipeline] which corpus/seams to run — "real" (default) runs the LIVE story pipe: Worker + real wasm, the open frame carrying the story seed and the scenario; "fixture" runs the rendering corpus behind the fixture seams; "story" plays the pre-recorded story tape through the real wasm seam
 * @param {boolean} [options.useFixtures] deprecated alias for `pipeline: "fixture"`
 * @param {BufferEnd} [options.onBufferEnd] hold (by clamp) or loop (re-open) at the buffer's end
 * @param {string} [options.seed] the seed element's initial string
 * @returns {Promise<UvrscopePage>}
 */
export async function bootUvrscope(doc = document, options = {}) {
  const onBufferEnd = options.onBufferEnd ?? "hold";

  const svg = doc.querySelector("svg#scene");
  const status = doc.querySelector("#status");
  const host = doc.querySelector("uvrscope-player");
  if (!(svg instanceof SVGSVGElement) || !(status instanceof HTMLElement) || !(host instanceof UvrscopePlayer)) {
    throw new Error("uvrscope.html is missing its #scene, #status or uvrscope-player");
  }

  // D1/D13: parse, validate and freeze the author's thirteen
  // attributes BEFORE any Worker is constructed and before any
  // animation frame exists. A malformed declaration fails closed by
  // name here — the loud catch below shows it in #status, no rAF and
  // no transport follow.
  const config = parsePlaybackConfig(host);

  // THE DEFAULT IS THE LIVE STORY PIPE: the real Worker (which spools
  // THE story from the scenario channel) and the REAL wasm transform.
  // `pipeline: "story"` keeps the pre-recorded tape, `pipeline:
  // "fixture"` the rendering corpus; any injection wins — the shapes
  // never differ.
  const pipeline = options.pipeline ?? (options.useFixtures === true ? "fixture" : DEFAULT_PIPELINE);
  const seed = options.seed ?? seedForPipeline(pipeline);
  /** @type {import("./transport.mjs").TapeTransport} */
  let transport;
  if (options.transport !== undefined) {
    transport = options.transport;
  } else if (pipeline === "real") {
    transport = workerTransport(doc);
  } else if (pipeline === "story") {
    transport = createFixtureTransport({ slabs: await loadFixture(STORY_TAPE_URL, readFixtureSlabs) });
  } else {
    const tapeSlabs = await loadFixture(TAPE_FIXTURE_URL, readFixtureSlabs);
    transport = createFixtureTransport({ slabs: tapeSlabs });
  }
  /** @type {{ transform: (tapeBlocks: unknown[], displayFrom?: number) => import("./timeline-contract.mjs").TimelineBlock[] }} */
  let seam;
  if (options.transform !== undefined) {
    seam = options.transform;
  } else if (pipeline === "fixture") {
    seam = createFixtureTransform({ blocks: await loadFixture(TIMELINE_FIXTURE_URL, readTimelineBlocks) });
  } else {
    // "real" (default) and "story": the REAL wasm seam — the slabs
    // are warped live, cursor threaded through the whole buffer.
    seam = await createTimelineTransform();
  }
  const renderer = createTimelineRenderer(svg);
  const topology = { members: genesisMembers() };

  /** @type {import("../tape/generator.mjs").TapeSlab[]} */
  let tapeBuffer = [];
  let runId = "";
  /** @type {import("./timeline-contract.mjs").TimelineBlock[]} */
  let blocks = [];
  /** @type {import("./renderer.mjs").TimelineRow[]} */
  let rows = [];
  let resolver = createEmptyResolver();
  /** @type {import("./display-plan.mjs").DisplayPlan | null} the compiled display plan */
  let plan = null;
  /** @type {ReturnType<typeof createPlayer>} */
  let player = createPlayer({ beats: [], end: 1, tapeAt: (videoMs) => videoMs, tapeEnd: 1 });
  let refillPending = false;
  let generation = 0;
  /** @type {string | null} */
  let statusNotice = null;

  /**
   * A resolver over no rows — boot placeholder (quiet load paints once
   * the first open lands).
   *
   * @returns {{ at: (t: number) => import("./renderer.mjs").Display, rows: () => number }}
   */
  function createEmptyResolver() {
    return { at: () => new Map(), rows: () => 0 };
  }

  /**
   * Installs a resolved TIMELINE and compiles the display plan over
   * it: blocks, the flat row stream, the resolver, and the frozen
   * plan (append-only when a previous plan is supplied). Blocks only —
   * the PLAYER is grown through `noteRefill` on refill (recreating it
   * would leave the component bound to a stale instance: the observed
   * clamp/max staleness), and created fresh only by an OPEN.
   *
   * @param {import("./timeline-contract.mjs").TimelineBlock[]} nextBlocks
   * @param {import("./display-plan.mjs").DisplayPlan | null} [previousPlan] the prior plan on refill (append-only compile)
   * @returns {import("./display-plan.mjs").DisplayPlan} the frozen plan just installed
   */
  const installTimeline = (nextBlocks, previousPlan = null) => {
    blocks = nextBlocks;
    rows = /** @type {import("./timeline-contract.mjs").TimelineRow[]} */ (
      blocks.flatMap((block) => block.rows)
    );
    plan = compilePlanFromBlocks(blocks, config, previousPlan);
    resolver = createRowResolver(rows);
    return plan;
  };

  /**
   * An OPEN creates the player over the fresh plan: the plan's display
   * beats, its video end, and its tape axis for the refill law.
   *
   * @param {import("./display-plan.mjs").DisplayPlan} compiled
   * @returns {void}
   */
  const installPlayer = (compiled) => {
    player = createPlayer({
      beats: compiled.beats,
      end: compiled.end,
      tapeAt: compiled.tapeAt,
      tapeEnd: compiled.tapeEnd,
    });
  };

  /**
   * Strict `Scene(x)`: resolve facts at `tapeAt(videoMs)`, overlay the
   * active ball clips at `videoMs`, upsert into the DOM
   * (identity-preserving), and speak the `words` subject into the live
   * region. No preview, no look-ahead.
   *
   * @param {number} videoMs
   * @param {"playing" | "paused"} phase
   * @returns {void}
   */
  const draw = (videoMs, phase) => {
    if (plan === null) {
      return;
    }
    const tapeMs = plan.tapeAt(videoMs);
    const display = resolver.at(tapeMs);
    overlayBalls(display, plan, videoMs);
    renderer.apply(display, {
      paused: phase !== "playing",
      t: videoMs,
      tapeMs,
      arcWindowMs: config.timeoutArcWindowMs,
    });
    const wordsEntry = display.get("words");
    const wordsDraw = wordsEntry === undefined ? null : wordsEntry.draw;
    const playback = playbackStatus({
      phase,
      videoMs,
      tapeMs,
      planEnd: plan.end,
      words: wordsDraw !== null && wordsDraw.kind === "words" ? wordsDraw.text : undefined,
    });
    status.textContent = statusNotice === null ? playback : `${statusNotice} · ${playback}`;
  };

  /**
   * Opens (or re-opens) the world at t=0 with the derived genesis
   * roster and the seed element's string, transforms the tape once,
   * and resets the player over the fresh timeline.
   *
   * @param {string} requestedSeed the seed element's committed string
   * @returns {Promise<void>}
   */
  const open = async (requestedSeed) => {
    const openGeneration = ++generation;
    statusNotice = null;
    refillPending = false;
    const reply = acceptTapeReply(
      await transport.send(tapeOpenFrame({
        seed: requestedSeed,
        topology,
        scenario: scenarioForPipeline(pipeline),
        // The four HTML-author host timeout attributes ride the open
        // frame to the generator: tape_open -> schema -> backend ->
        // generator -> createTimeoutHost. Absent (fixture corpora) the
        // generator keeps its defaults; present they are validated by
        // the same JTD contract at every seam.
        timeouts: {
          heartbeat_interval_ms: config.heartbeatIntervalMs,
          election_timeout_unit_ms: config.electionTimeoutUnitMs,
          election_alarm_min_ms: config.alarmMinMs,
          election_alarm_max_ms: config.alarmMaxMs,
        },
      })),
    );
    if (openGeneration !== generation) return;
    if (reply._type !== "slab") {
      const refusal = /** @type {import("./transport.mjs").TapeRefusal} */ (reply);
      throw new Error(`tape_open was refused: ${refusal.reason}`);
    }
    tapeBuffer = [reply];
    runId = reply.run_id;
    const compiled = installTimeline(seam.transform(tapeBuffer));
    installPlayer(compiled);
    host.attach(player, { seed: requestedSeed, config });
    draw(player.state().videoMs, player.state().phase);
  };

  /**
   * The refill law: at 80 % of the buffered TAPE extent ask for the
   * next TAPE block, transform the whole buffer ONCE (I7), and
   * recompile the plan APPEND-ONLY — the previous plan's fact map and
   * clip windows are preserved byte-for-byte, so every previously
   * available `Scene(x)` is unchanged. The latch releases in `finally`
   * and a rejected send releases the player's latch too (Q6-D2); the
   * real service generates forever, and the fixture mock's named
   * refusal marks the tape exhausted (design §5).
   *
   * @returns {Promise<void>}
   */
  const maybeRefill = async () => {
    if (refillPending) {
      return;
    }
    const refillGeneration = generation;
    const index = player.takeRefill();
    if (index === null) {
      return;
    }
    refillPending = true;
    try {
      const reply = acceptTapeReply(await transport.send({ _type: "tape_next", run_id: runId, index }));
      if (refillGeneration !== generation) return;
      if (reply._type !== "slab") {
        player.noteExhausted();
        statusNotice = exhaustedStatus(player.state().videoMs);
        draw(player.state().videoMs, player.state().phase);
        if (onBufferEnd === "loop") {
          refillPending = false;
          await open(seed);
        }
        return;
      }
      const previousPlan = plan;
      tapeBuffer.push(reply);
      const grown = seam.transform(tapeBuffer);
      const compiled = installTimeline(grown, previousPlan); // append-only: the prefix never moves (I7)
      player.noteRefill({
        beats: compiled.beats,
        end: compiled.end,
        tapeAt: compiled.tapeAt,
        tapeEnd: compiled.tapeEnd,
      });
      statusNotice = null;
      host.sync();
      draw(player.state().videoMs, player.state().phase);
    } catch (fault) {
      // Q6-D2: never leave either latch set on a rejected send.
      if (refillGeneration === generation) {
        player.noteRefillFailed();
        statusNotice = refillFailureStatus(fault);
        draw(player.state().videoMs, player.state().phase);
      }
      console.error("refill rejected", fault);
    } finally {
      if (refillGeneration === generation) refillPending = false;
    }
  };

  const playheadSubscription = subscribePlayerEvent(host, PLAYHEAD_EVENT, (detail) => {
    draw(detail.videoMs, detail.phase);
    void maybeRefill();
  });
  const seedSubscription = subscribePlayerEvent(host, COMMAND_EVENT, (detail) => {
    if (detail.command === "seed") {
      statusNotice = null;
      void open(detail.seed).catch((fault) => {
        statusNotice = bootRefusalStatus(fault);
        draw(player.state().videoMs, "paused");
        console.error("uvrscope failed to boot", fault);
      });
    } else {
      statusNotice = null;
    }
  });

  await open(seed);

  return {
    videoMs: () => player.state().videoMs,
    bufferEnd: onBufferEnd,
    stop: () => {
      generation += 1;
      refillPending = false;
      playheadSubscription();
      seedSubscription();
      transport.close();
    },
  };
}

// The page's one module bootstrap: on uvrscope.html the import IS
// the start (quiet — one paint, no dispatch). Anywhere else — a
// battery importing this module for its policy constants — the
// import is a library import and boots nothing, so the entry module
// stays free of side effects outside its own page. Under bun there
// is no document and nothing runs. The real page keeps the loud
// catch: a broken shell there still fails with the reason named.
if (
  typeof document !== "undefined" &&
  document.location.pathname.endsWith("/uvrscope.html")
) {
  void bootUvrscope().catch((error) => {
    const message = showBootRefusal(document, error);
    console.error(message, error);
  });
}
