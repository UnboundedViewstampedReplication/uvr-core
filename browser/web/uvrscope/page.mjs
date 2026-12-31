/**
 * The page: ONE module bootstrap that wires the mocked transport, the
 * fold, the renderer and the player together (decision-log entries
 * 23–26). It loads the committed fixture tape, opens the transport
 * with the fixture's own roster and seed, paints the scene at playhead
 * zero — and then DOES NOTHING: no auto-start, no dispatch, until the
 * operator presses a control. Refill asks for the next slab at 80 % of
 * the buffered window; on the adapter's end-of-buffer refusal the page
 * either holds (the default) or loops by re-opening, and a seed commit
 * discards the buffer and restarts the world at t=0.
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
import { fold } from "./fold.mjs";
import {
  COMMAND_EVENT,
  PLAYHEAD_EVENT,
  UvrscopePlayer,
  createPlayer,
  subscribePlayerEvent,
} from "./player.mjs";
import { createRenderer } from "./renderer.mjs";
import { acceptTapeReply, createFixtureTransport, readFixtureSlabs } from "./transport.mjs";

/** The committed fixture tape, resolved against THIS module's URL. */
const FIXTURE_URL = new URL("fixtures/tape-fixture-uvr-default.json", import.meta.url);

/**
 * What happens at the buffer's end when the adapter refuses the next
 * slab: `hold` keeps the playhead at the window's end (the default,
 * entry 26), `loop` restarts the world at t=0 (re-open, never fork).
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
 * @property {() => void} stop detach every subscription and close the transport
 */

/**
 * The distinct event times of one slab, ascending — what the player's
 * step walks.
 *
 * @param {import("../tape/generator.mjs").TapeSlab} slab
 * @returns {number[]}
 */
function slabTimes(slab) {
  return [...new Set(slab.events.map((event) => event.at))].sort((left, right) => left - right);
}

/**
 * Boots the page: fixtures in, transport open, subscriptions wired,
 * one paint at playhead zero, then quiet.
 *
 * @param {Document} [doc] the page document (injectable for the browser lane)
 * @param {object} [options]
 * @param {BufferEnd} [options.onBufferEnd] hold or loop at the adapter's refusal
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

  const fixtureResponse = await fetch(FIXTURE_URL);
  if (!fixtureResponse.ok) {
    throw new Error(
      `fixture tape is missing — run \`bun browser/test/uvrscope-cut.mjs\` (HTTP ${String(fixtureResponse.status)})`,
    );
  }
  const seedSlabs = readFixtureSlabs(await fixtureResponse.json());
  const genesis = seedSlabs[0];
  if (genesis === undefined) {
    throw new Error("the fixture tape carries no slab zero");
  }

  const transport = createFixtureTransport({ slabs: seedSlabs });
  const renderer = createRenderer(svg);

  /** @type {import("../tape/generator.mjs").TapeSlab[]} */
  let buffer = [];
  let runId = "";
  /** @type {ReturnType<typeof createPlayer>} */
  let player = createPlayer({ eventTimes: [], bufferMs: genesis.to });
  let refillPending = false;
  let seed = genesis.seed;

  /**
   * Folds the buffer to a playhead, plans it, paints it, and speaks
   * the status line.
   *
   * @param {number} playheadMs
   * @param {"playing" | "paused"} phase
   * @returns {void}
   */
  const draw = (playheadMs, phase) => {
    const scene = fold(buffer, playheadMs);
    const { plan } = renderer.render(scene, { paused: phase !== "playing" });
    status.textContent = plan.status;
  };

  /**
   * Opens (or re-opens) the world at t=0 and resets the player over
   * the fresh buffer.
   *
   * @param {string} requestedSeed the seed element's committed string
   * @returns {Promise<void>}
   */
  const open = async (requestedSeed) => {
    seed = requestedSeed;
    const reply = acceptTapeReply(
      await transport.send({ _type: "tape_open", seed: requestedSeed, topology: genesis.topology }),
    );
    if (reply._type !== "slab") {
      const refusal = /** @type {import("./transport.mjs").TapeRefusal} */ (reply);
      throw new Error(`tape_open was refused: ${refusal.reason}`);
    }
    buffer = [reply];
    runId = reply.run_id;
    refillPending = false;
    player = createPlayer({ eventTimes: slabTimes(reply), bufferMs: reply.to });
    host.attach(player, { seed });
    draw(player.state().playheadMs, player.state().phase);
  };

  /**
   * The refill law: at 80 % of the buffered window, ask for the next
   * slab exactly once until it arrives; on the adapter's refusal the
   * page holds at the end or loops by re-opening.
   *
   * @returns {Promise<void>}
   */
  const maybeRefill = async () => {
    if (refillPending) {
      return;
    }
    const index = player.takeRefill();
    if (index === null) {
      return;
    }
    refillPending = true;
    const reply = acceptTapeReply(await transport.send({ _type: "tape_next", run_id: runId, index }));
    refillPending = false;
    if (reply._type === "slab") {
      buffer.push(reply);
      player.noteRefill({ eventTimes: slabTimes(reply), bufferMs: reply.to });
      host.sync();
      draw(player.state().playheadMs, player.state().phase);
      return;
    }
    player.noteExhausted();
    if (onBufferEnd === "loop") {
      await open(seed);
    }
  };

  const playheadSubscription = subscribePlayerEvent(host, PLAYHEAD_EVENT, (detail) => {
    draw(detail.playheadMs, detail.phase);
    void maybeRefill();
  });
  const seedSubscription = subscribePlayerEvent(host, COMMAND_EVENT, (detail) => {
    if (detail.command === "seed") {
      void open(detail.seed);
    }
  });

  await open(genesis.seed);

  return {
    playhead: () => player.state().playheadMs,
    bufferEnd: onBufferEnd,
    stop: () => {
      playheadSubscription();
      seedSubscription();
      transport.close();
    },
  };
}

// The page's one module bootstrap: in a browser the import IS the
// start (quiet — one paint, no dispatch); under bun there is no
// document and nothing runs.
if (typeof document !== "undefined") {
  void bootUvrscope().catch((error) => {
    console.error("uvrscope failed to boot", error);
  });
}
