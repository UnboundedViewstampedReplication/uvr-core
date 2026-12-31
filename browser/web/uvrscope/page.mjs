/**
 * The page: ONE module bootstrap that wires the transport, the fold,
 * the renderer and the player together (decision-log entries 23–26).
 * THE SWAP IS DONE: the page runs the REAL Worker service
 * (`web/tape/worker.mjs`, READ-ONLY) behind `transport.mjs`'s one seam
 * — `{ send, close }` over `tape_open` / `tape_next` frames, every
 * reply re-checked by `acceptTapeReply` — while the fixture mock stays
 * injectable through `options.transport` for batteries and DOM tests.
 *
 * R3 — the pre-open roster and seed: "until a Worker handshake
 * exists, the page derives the roster from the genesis law it already
 * renders (`SIM_CONFIG.replicaCount` → hex32 identities, weight 1) and
 * the seed from the seed element (`DEFAULT_SEED` initially); reading
 * the fixture envelope is the mock's shortcut. The backend validates
 * either way and refuses by name."
 *
 * R2 — the buffer's end never waits on a refusal: the REAL service
 * generates forever, the player holds at the buffered window's end by
 * its own clamp, `onBufferEnd: "loop"` re-opens explicitly, and the
 * fixture mock's hold line (fixture-only) merely stops the asking.
 * Quiet load stands: one paint at playhead zero, no dispatch, until
 * the operator presses a control.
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
import { fold } from "./fold.mjs";
import {
  COMMAND_EVENT,
  PLAYHEAD_EVENT,
  UvrscopePlayer,
  createPlayer,
  subscribePlayerEvent,
} from "./player.mjs";
import { createRenderer } from "./renderer.mjs";
import {
  acceptTapeReply,
  createWorkerTransport,
  genesisMembers,
} from "./transport.mjs";

/**
 * What happens at the buffer's end: `hold` keeps the playhead at the
 * window's end BY THE PLAYER'S OWN CLAMP (no refusal needed — the real
 * service never refuses past an end), `loop` re-opens explicitly and
 * restarts the world at t=0. The fixture mock's hold refusal is
 * fixture-only bookkeeping that merely stops the asking.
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
 * The default transport: the REAL Worker, module type, its URL
 * resolved against the page (the Worker itself anchors the wasm at the
 * site root — R5's path split).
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

/**
 * Boots the page: transport open (the Worker's, or an injected mock),
 * subscriptions wired, one paint at playhead zero, then quiet.
 *
 * @param {Document} [doc] the page document (injectable for the browser lane)
 * @param {object} [options]
 * @param {import("./transport.mjs").TapeTransport} [options.transport] the seam to run — the Worker by default, the fixture mock injectable for batteries
 * @param {BufferEnd} [options.onBufferEnd] hold (by clamp) or loop (re-open) at the buffer's end
 * @param {string} [options.seed] the seed element's initial string (DEFAULT_SEED initially)
 * @returns {Promise<UvrscopePage>}
 */
export async function bootUvrscope(doc = document, options = {}) {
  const onBufferEnd = options.onBufferEnd ?? "hold";
  const seed = options.seed ?? DEFAULT_SEED;

  const svg = doc.querySelector("svg#scene");
  const status = doc.querySelector("#status");
  const host = doc.querySelector("uvrscope-player");
  if (!(svg instanceof SVGSVGElement) || !(status instanceof HTMLElement) || !(host instanceof UvrscopePlayer)) {
    throw new Error("uvrscope.html is missing its #scene, #status or uvrscope-player");
  }

  const transport = options.transport ?? workerTransport(doc);
  const renderer = createRenderer(svg);
  const topology = { members: genesisMembers() };

  /** @type {import("../tape/generator.mjs").TapeSlab[]} */
  let buffer = [];
  let runId = "";
  /** @type {ReturnType<typeof createPlayer>} */
  let player = createPlayer({ eventTimes: [], bufferMs: 1 });
  let refillPending = false;

  /**
   * Folds the buffer to a playhead, plans it, paints it, and speaks
   * the status line.
   *
   * @param {number} playheadMs
   * @param {"playing" | "paused"} phase
   * @returns {void}
   */
  const draw = (playheadMs, phase) => {
    if (buffer.length === 0) {
      return;
    }
    const scene = fold(buffer, playheadMs);
    const { plan } = renderer.render(scene, { paused: phase !== "playing" });
    status.textContent = plan.status;
  };

  /**
   * Opens (or re-opens) the world at t=0 with the derived genesis
   * roster and the seed element's string, and resets the player over
   * the fresh buffer.
   *
   * @param {string} requestedSeed the seed element's committed string
   * @returns {Promise<void>}
   */
  const open = async (requestedSeed) => {
    const reply = acceptTapeReply(
      await transport.send({ _type: "tape_open", seed: requestedSeed, topology }),
    );
    if (reply._type !== "slab") {
      const refusal = /** @type {import("./transport.mjs").TapeRefusal} */ (reply);
      throw new Error(`tape_open was refused: ${refusal.reason}`);
    }
    buffer = [reply];
    runId = reply.run_id;
    refillPending = false;
    player = createPlayer({ eventTimes: slabTimes(reply), bufferMs: reply.to });
    host.attach(player, { seed: requestedSeed });
    draw(player.state().playheadMs, player.state().phase);
  };

  /**
   * The refill law: at 80 % of the buffered window, ask for the next
   * slab exactly once until it arrives. The real service generates
   * forever (no end to hold on); the fixture mock's fixture-only hold
   * line stops the asking, `loop` re-opens explicitly.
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

  await open(seed);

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
