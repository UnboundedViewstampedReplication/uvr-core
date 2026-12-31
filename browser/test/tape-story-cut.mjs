/**
 * The story tape cutter (design v3 R4): re-records THE ONE tape as a
 * scripted story through the real engine — the deterministic universe
 * (decision-log 20–23), one seeded stream at both draw sites, the
 * pop-one drain with phase hooks. The scripted opening, inside the
 * first 15 display-seconds of the warp: S1 a complete client round
 * (the volley, the fills, the commits), S2 the nemesis at the
 * host-obligation seams — a network cut at 1 800 lm (msg_drop), the
 * one-shot write-through fault armed at 4 300 lm (fault — the timer
 * fire) — and the election the silence forces (a new view, vote
 * volleys, drops across the cut), S3 recovery after the heal at 8 000
 * lm (fills and commits resume). The span: 80 000 logical ms of
 * rounds, which the content-driven warp plays as roughly 85-95 seconds
 * of display (the R2 budget: 80-135 s with every round visible).
 *
 * Command: `bun browser/test/tape-story-cut.mjs >
 * browser/web/tape/story-tape-uvr-default.json` — byte-reproducible,
 * pinned by `browser/test/tape-story.mjs`.
 */
import { SIM_CONFIG } from "../web/config.mjs";
import { assembleCluster } from "../web/main.mjs";
import { createRunClock } from "../web/run-clock.mjs";
import { hex32 } from "../web/bytes.mjs";
import { createStream } from "../web/tape/rng.mjs";
import { hash64 } from "../web/tape/rng.mjs";
import { structuralFreeze } from "../web/structural-freeze.mjs";
import { validateTapeSlab } from "../web/validators.mjs";
import { uvrWasmBytes } from "./artifact.mjs";
import { pageStorage } from "./wrapper-driver.mjs";

/** The story's logical span: 8 slabs of the standing window. */
export const STORY_TOTAL_MS = 80_000;
/** The slab window the story is cut into (the standing default law's
 * conformance window, entry 26's original recording shape). */
export const STORY_SLAB_MS = 10_000;
/** The nemesis script (logical ms): cut, arm the one-shot fault, heal. */
export const SCRIPT = Object.freeze({
  cutAt: 1_800,
  faultArmAt: 4_300,
  healAt: 8_000,
});

/**
 * A substrate whose write-through (three-part keys) throws ONCE after
 * the script arms it — the fault seam, deterministic by phase.
 *
 * @returns {{
 *   length: number,
 *   key: (index: number) => string | null,
 *   getItem: (key: string) => string | null,
 *   setItem: (key: string, value: string) => void,
 *   removeItem: (key: string) => void,
 *   raw: Map<string, string>,
 *   arm: () => void,
 *   spent: () => boolean,
 * }}
 */
function nemesisStorage() {
  const raw = pageStorage();
  let armed = false;
  let didSpend = false;
  return {
    get length() {
      return raw.length;
    },
    key: (index) => raw.key(index),
    getItem: (key) => raw.getItem(key),
    setItem: (key, value) => {
      if (armed && !didSpend && key.split(":").length === 3) {
        didSpend = true;
        armed = false;
        throw new Error("the scripted nemesis: the write-through refused once");
      }
      raw.setItem(key, value);
    },
    removeItem: (key) => raw.removeItem(key),
    raw: raw.raw,
    arm: () => {
      armed = true;
    },
    spent: () => didSpend,
  };
}

/**
 * Cuts the story tape: nine phase-driven windows over the live engine,
 * every fact stamped `seq` in emission order, every envelope validated
 * and frozen (the generator's law).
 *
 * @returns {Promise<string>} the fixture file's bytes (pretty, 1-space)
 */
export async function cutStoryTape() {
  const bytes = await uvrWasmBytes();
  const storage = nemesisStorage();
  /** ONE stream at both draw sites (the B2 law). */
  const rng = createStream("story-tape").draw;
  /** @type {Array<Record<string, unknown>>} */
  const all = [];
  let nextSeq = 0;

  /**
   * Stamps `seq` in emission order and collects (the B2 seam).
   *
   * @param {{ _type: string, at: number } & Record<string, unknown>} raw
   * @returns {void}
   */
  const stamp = (raw) => {
    const { _type, at, ...rest } = raw;
    all.push({ _type, at, seq: nextSeq, ...rest });
    nextSeq += 1;
  };
  /**
   * The emitters' sink.
   *
   * @param {{ _type: string, at: number } & Record<string, unknown>} raw
   * @returns {void}
   */
  const collect = (raw) => {
    stamp(raw);
  };

  /** The inert clock: arms nothing; the drive is the step loop. */
  let warped = 0;
  const clock = {
    now: () => warped,
    sleep: () => 0,
    cancel: () => {},
    warp: (/** @type {number} */ delta) => {
      warped += delta;
    },
  };

  const assembly = await assembleCluster({
    bytes,
    storage,
    runId: "story",
    rng,
    onEvent: collect,
  });
  /** The dispatch the guard sits inside (the fault fact's stamp). */
  let currentAt = 0;
  let currentHost = "";
  const run = createRunClock({
    assembly,
    clock,
    onFault: (cause) => {
      // A client broadcast's barrier belongs to the PUBLISHING wrapper —
      // the primary (followers refuse before the write-through). The
      // queue head cannot name it, so fall back to the live primary.
      const host =
        currentHost !== ""
          ? currentHost
          : assembly.wrappers.find((wrapper) => wrapper.isPrimary())?.host ?? hex32(1);
      stamp({
        _type: "fault",
        at: currentAt,
        host,
        action: cause instanceof Error ? cause.message : String(cause),
      });
    },
    onChange: () => {},
    rng,
    onEvent: collect,
  });

  try {
    // The genesis membership leads the tape (the generator's law).
    /** @type {Array<{ system: string, node: string, weight: number }>} */
    const members = [];
    for (let index = 1; index <= SIM_CONFIG.replicaCount; index += 1) {
      members.push({ system: hex32(index), node: hex32(index), weight: 1 });
    }
    stamp({ _type: "membership", at: 0, members });

    const [n1, n2, n3] = assembly.wrappers;
    if (n1 === undefined || n2 === undefined || n3 === undefined) {
      throw new Error("the story needs the three genesis wrappers");
    }
    let cutDone = false;
    let healed = false;
    let armed = false;

    /** The seq watermark each window starts at (contiguous slices). */
    const marks = [];

    for (let slabIndex = 0; slabIndex * STORY_SLAB_MS < STORY_TOTAL_MS; slabIndex += 1) {
      const from = slabIndex * STORY_SLAB_MS;
      const to = from + STORY_SLAB_MS;
      marks.push(slabIndex === 0 ? 0 : nextSeq);
      // The pop-one drain with the scripted nemesis hooks: each action
      // fires at the first dispatch at or past its scripted instant.
      for (;;) {
        const head = assembly.queue.peek();
        if (head === null) {
          if (run.phase() !== "assembled") {
            break;
          }
          if (!(1 < to)) {
            break;
          }
          currentAt = 1;
          currentHost = n1.host;
          run.step();
          continue;
        }
        if (!(head.due < to)) {
          break;
        }
        if (!cutDone && head.due >= SCRIPT.cutAt) {
          assembly.network.cut(n1.own, n2.own);
          assembly.network.cut(n1.own, n3.own);
          cutDone = true;
        }
        if (!armed && head.due >= SCRIPT.faultArmAt) {
          storage.arm();
          armed = true;
        }
        if (cutDone && !healed && head.due >= SCRIPT.healAt) {
          assembly.network.heal(n1.own, n2.own);
          assembly.network.heal(n1.own, n3.own);
          healed = true;
        }
        currentAt = head.due;
        currentHost = head.event.kind === "client" ? "" : head.event.wrapper.host;
        run.step();
      }
    }

    // Build the envelopes from the window watermarks: contiguous by
    // construction (the windowed pop-one drive), validated and frozen
    // before they leave (the generator's law).
    const slabCount = Math.floor(STORY_TOTAL_MS / STORY_SLAB_MS);
    const seedHash = hash64("story-tape").toString(16).padStart(16, "0");
    /** @type {Array<Record<string, unknown>>} */
    const envelopes = [];
    for (let slabIndex = 0; slabIndex < slabCount; slabIndex += 1) {
      const from = slabIndex * STORY_SLAB_MS;
      const to = from + STORY_SLAB_MS;
      const start = marks[slabIndex] ?? 0;
      const end = slabIndex + 1 < slabCount ? (marks[slabIndex + 1] ?? all.length) : all.length;
      const events = all.slice(start, end);
      /** @type {Record<string, unknown>} */
      const envelope = {
        _type: "slab",
        run_id: "story",
        index: slabIndex,
        from,
        to,
        first_seq: start,
        last_seq: end - 1,
        seed: "story-tape",
        seed_hash: seedHash,
        topology: {
          members: [1, 2, 3].map((node) => ({
            system: hex32(node),
            node: hex32(node),
            weight: 1,
          })),
        },
        config: {
          slab_ms: STORY_SLAB_MS,
          replica_count: SIM_CONFIG.replicaCount,
          tick_mean_ms: SIM_CONFIG.tickMeanMs,
          tick_jitter_ms: SIM_CONFIG.tickJitterMs,
          primary_timeout_ticks: SIM_CONFIG.primaryTimeoutTicks,
          latency_base_ms: SIM_CONFIG.latencyBaseMs,
          latency_jitter_ms: SIM_CONFIG.latencyJitterMs,
          client_interval_ms: 500,
        },
        events,
      };
      const errors = validateTapeSlab(envelope);
      if (errors.length > 0) {
        throw new Error(
          `story slab ${String(slabIndex)} is invalid: ${JSON.stringify(errors.slice(0, 3))}`,
        );
      }
      envelopes.push(structuralFreeze(envelope));
    }
    if (!storage.spent()) {
      throw new Error("the scripted fault never fired: the story lost its S2 beat");
    }
    return JSON.stringify(envelopes, null, 1);
  } finally {
    run.stop();
    assembly.free();
  }
}

/** The CLI: the fixture bytes on stdout (a raw write — no newline law).
 * Guarded on the runtime's presence: the module also loads in the
 * browser batteries, where there is no `process`. */
if (
  import.meta.url.endsWith("tape-story-cut.mjs") &&
  typeof /** @type {any} */ (globalThis).process !== "undefined"
) {
  const runtime = /** @type {{ stdout: { write: (chunk: string) => void } }} */ (
    /** @type {any} */ (globalThis).process
  );
  runtime.stdout.write(await cutStoryTape());
}
