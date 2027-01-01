/**
 * The story tape cutter (ticket 1670 — the story INSIDE the backend):
 * a thin frame driver over the REAL service. `tape_open` carries the
 * seed, the genesis topology and the SCENARIO (the nemesis instants),
 * and `tape_next` walks the eight slabs of the recorded span; the
 * nemesis hooks, the one-shot fault and the windows all live behind the
 * request now (the cutter's own hooks retired — report-33's seam
 * answer). Byte-parity law: this driver's output equals the committed
 * `browser/web/tape/story-tape-uvr-default.json` byte for byte, which
 * the scenario-channel battery proves through the service AND the
 * Worker.
 *
 * Command: `bun browser/test/tape-story-cut.mjs >
 * browser/web/tape/story-tape-uvr-default.json` — byte-reproducible.
 */
import { hex32 } from "../web/bytes.mjs";
import { SIM_CONFIG } from "../web/config.mjs";
import { createTapeBackend } from "../web/tape/backend.mjs";
import { uvrWasmBytes } from "./artifact.mjs";
import { pageStorage } from "./wrapper-driver.mjs";

/** The story's logical span: eight recorded slabs. */
export const STORY_TOTAL_MS = 80_000;
/** The recorded slab window (the golden's law; a scenario forces it). */
export const STORY_SLAB_MS = 10_000;
/** The nemesis script in the cutter's historical names (the battery's
 * assertions read these), mirrored onto the request as the snake_case
 * scenario fields. */
export const SCRIPT = Object.freeze({
  cutAt: 1_800,
  faultArmAt: 4_300,
  healAt: 8_000,
});
/** The scenario as it rides the request frame. */
export const STORY_SCENARIO = Object.freeze({
  cut_at: SCRIPT.cutAt,
  fault_arm_at: SCRIPT.faultArmAt,
  heal_at: SCRIPT.healAt,
});
/** The recorded story's seed. */
export const STORY_SEED = "story-tape";

/**
 * Spools the story through the service and returns the fixture bytes.
 *
 * @returns {Promise<string>} the fixture file's bytes (pretty, 1-space)
 */
export async function cutStoryTape() {
  const bytes = await uvrWasmBytes();
  const backend = await createTapeBackend({ bytes, storage: pageStorage() });
  try {
    /** @type {Array<Record<string, unknown>>} */
    const frames = [];
    const first = await backend.handle({
      _type: "tape_open",
      seed: STORY_SEED,
      topology: {
        members: [1, 2, 3].map((node) => ({
          system: hex32(node),
          node: hex32(node),
          weight: 1,
        })),
      },
      scenario: { ...STORY_SCENARIO },
    });
    if (first._type !== "slab") {
      throw new Error(`story cut: tape_open refused: ${JSON.stringify(first)}`);
    }
    frames.push(first);
    const runId = String(first.run_id);
    for (let index = 1; index * STORY_SLAB_MS < STORY_TOTAL_MS; index += 1) {
      const frame = await backend.handle({ _type: "tape_next", run_id: runId, index });
      if (frame._type !== "slab") {
        throw new Error(`story cut: tape_next ${String(index)} refused: ${JSON.stringify(frame)}`);
      }
      frames.push(frame);
    }
    // Fail closed: the story must carry its timer fire (R4's S2 beat).
    const hasFault = frames.some((frame) =>
      (/** @type {{ events: Array<{ _type: string }> }} */ (frame).events ?? []).some(
        (event) => event._type === "fault",
      ),
    );
    if (!hasFault) {
      throw new Error("story cut: the scripted fault never fired — the story lost its S2 beat");
    }
    return JSON.stringify(frames, null, 1);
  } finally {
    backend.close();
  }
}

/** The CLI: the fixture bytes on stdout (guarded — the module also
 * loads in the browser batteries, where there is no `process`). */
if (
  import.meta.url.endsWith("tape-story-cut.mjs") &&
  typeof /** @type {any} */ (globalThis).process !== "undefined"
) {
  const runtime = /** @type {{ stdout: { write: (chunk: string) => void } }} */ (
    /** @type {any} */ (globalThis).process
  );
  runtime.stdout.write(await cutStoryTape());
}
