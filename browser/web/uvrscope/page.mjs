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
 * `"loop"` re-opens explicitly. Quiet load: one paint at playhead zero,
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
import { displayEnd, factRowTimes, readTimelineBlocks } from "./timeline-contract.mjs";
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
 * The page's handle: where the playhead is, which end law runs, and
 * how to detach the subscriptions.
 *
 * @typedef {object} UvrscopePage
 * @property {() => number} playhead the current playhead, logical ms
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
 * The page-owned status projection. Tape words are facts, never the authority
 * for transport phase or the exact frame playhead.
 *
 * @param {object} spec
 * @param {"playing" | "paused"} spec.phase
 * @param {number} spec.playheadMs
 * @param {number} spec.bufferFromMs
 * @param {number} spec.bufferMs
 * @param {string} [spec.words]
 * @returns {string}
 */
export function playbackStatus({ phase, playheadMs, bufferFromMs, bufferMs, words }) {
  const prefix = `${phase} · playhead ${(playheadMs / 1000).toFixed(3)} s of ${(bufferFromMs / 1000).toFixed(3)}–${(bufferMs / 1000).toFixed(3)} s buffered`;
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
 * @param {number} playheadMs
 * @returns {string}
 */
export function exhaustedStatus(playheadMs) {
  return `tape exhausted at display ${(playheadMs / 1000).toFixed(3)} s`;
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
  /** @type {ReturnType<typeof createPlayer>} */
  let player = createPlayer({ eventTimes: [], bufferMs: 1 });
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
   * Installs a resolved TIMELINE: blocks, the flat row stream, the
   * resolver over them. Blocks only — the PLAYER is grown through
   * `noteRefill` on refill (recreating it would leave the component
   * bound to a stale instance: the observed clamp/max staleness), and
   * created fresh only by an OPEN.
   *
   * @param {import("./timeline-contract.mjs").TimelineBlock[]} nextBlocks
   * @returns {void}
   */
  const installTimeline = (nextBlocks) => {
    blocks = nextBlocks;
    rows = /** @type {import("./timeline-contract.mjs").TimelineRow[]} */ (
      blocks.flatMap((block) => block.rows)
    );
    resolver = createRowResolver(rows);
  };

  /**
   * An OPEN creates the player over the fresh buffer: FACT-row
   * instants (ticks are never stepped) and the buffer end at the last
   * block's `to`.
   *
   * @returns {void}
   */
  const installPlayer = () => {
    const last = blocks[blocks.length - 1];
    player = createPlayer({
      eventTimes: factRowTimes(blocks),
      bufferMs: last === undefined ? 1 : displayEnd(last),
    });
  };

  /**
   * Folds nothing: resolves the display at the playhead, upserts it
   * into the DOM (identity-preserving), and speaks the `words` subject
   * into the live region.
   *
   * @param {number} playheadMs
   * @param {"playing" | "paused"} phase
   * @returns {void}
   */
  const draw = (playheadMs, phase) => {
    if (blocks.length === 0) {
      return;
    }
    const display = resolver.at(playheadMs);
    renderer.apply(display, { paused: phase !== "playing", t: playheadMs });
    const wordsEntry = display.get("words");
    const wordsDraw = wordsEntry === undefined ? null : wordsEntry.draw;
    const first = blocks[0];
    const last = blocks[blocks.length - 1];
    const playback = playbackStatus({
      phase,
      playheadMs,
      bufferFromMs: first?.display_from ?? 0,
      bufferMs: last === undefined ? 1 : displayEnd(last),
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
      })),
    );
    if (openGeneration !== generation) return;
    if (reply._type !== "slab") {
      const refusal = /** @type {import("./transport.mjs").TapeRefusal} */ (reply);
      throw new Error(`tape_open was refused: ${refusal.reason}`);
    }
    tapeBuffer = [reply];
    runId = reply.run_id;
    installTimeline(seam.transform(tapeBuffer));
    installPlayer();
    host.attach(player, { seed: requestedSeed });
    draw(player.state().playheadMs, player.state().phase);
  };

  /**
   * The refill law: at 80 % of the buffered window ask for the next
   * TAPE block, transform the whole buffer ONCE (I7), and splice the
   * new timeline blocks on — the prefix never moves because the seam
   * serves the same frozen objects. The latch releases in `finally`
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
        statusNotice = exhaustedStatus(player.state().playheadMs);
        draw(player.state().playheadMs, player.state().phase);
        if (onBufferEnd === "loop") {
          refillPending = false;
          await open(seed);
        }
        return;
      }
      const prefixLength = blocks.length;
      tapeBuffer.push(reply);
      const grown = seam.transform(tapeBuffer);
      const spliced = grown.slice(prefixLength);
      installTimeline(grown); // the prefix is byte-identical on growth (I7)
      const grownLast = grown[grown.length - 1];
      player.noteRefill({
        eventTimes: factRowTimes(spliced),
        bufferMs: grownLast === undefined ? player.state().bufferMs : displayEnd(grownLast),
      });
      statusNotice = null;
      host.sync();
      draw(player.state().playheadMs, player.state().phase);
    } catch (fault) {
      // Q6-D2: never leave either latch set on a rejected send.
      if (refillGeneration === generation) {
        player.noteRefillFailed();
        statusNotice = refillFailureStatus(fault);
        draw(player.state().playheadMs, player.state().phase);
      }
      console.error("refill rejected", fault);
    } finally {
      if (refillGeneration === generation) refillPending = false;
    }
  };

  const playheadSubscription = subscribePlayerEvent(host, PLAYHEAD_EVENT, (detail) => {
    draw(detail.playheadMs, detail.phase);
    void maybeRefill();
  });
  const seedSubscription = subscribePlayerEvent(host, COMMAND_EVENT, (detail) => {
    if (detail.command === "seed") {
      statusNotice = null;
      void open(detail.seed).catch((fault) => {
        statusNotice = bootRefusalStatus(fault);
        draw(player.state().playheadMs, "paused");
        console.error("uvrscope failed to boot", fault);
      });
    } else {
      statusNotice = null;
    }
  });

  await open(seed);

  return {
    playhead: () => player.state().playheadMs,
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
