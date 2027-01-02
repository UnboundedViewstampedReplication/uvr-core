/**
 * The display-plan battery: the approved 1793 mathematics through its
 * public seams — `playback-config` parse/validate/freeze, the display
 * plan compiler, the strict scene, and the page's DOM path
 * (HTML → page → player → renderer). The authoritative scratch
 * specification these transcribe is `.tmp/sidecar-1788-plan.mjs`;
 * every assertion here runs against the PRODUCT modules, under bun and
 * in `unittests.html` alike.
 */
import { test, assert, assertEqual, assertThrows } from "./harness.mjs";
import {
  DEFAULT_PLAYBACK_CONFIG,
  parsePlaybackAttributes,
  parsePlaybackConfig,
} from "../web/uvrscope/playback-config.mjs";
import {
  clipFraction,
  compilePlan,
  compilePlanFromBlocks,
  deriveTapeEnd,
  overlayBalls,
  sceneAt,
  sceneBytes,
} from "../web/uvrscope/display-plan.mjs";
import {
  FRAME_MS,
  PLAYER_SPEEDS,
  createFrameClock,
  createPlayer,
  reducePlayerState,
  videoFrameStep,
} from "../web/uvrscope/player.mjs";
import { playbackStatus } from "../web/uvrscope/page.mjs";
import { timeoutArcFraction } from "../web/uvrscope/renderer.mjs";
import { loadFixtureSlabs } from "./uvrscope-fixtures.mjs";
import { createTimelineTransform } from "../web/uvrscope/transform-seam.mjs";
import { readFixtureSlabs } from "../web/uvrscope/transport.mjs";

/** The default declaration as an attribute reader (the pure core's shape). */
function defaultReader(overrides = {}) {
  const values = {
    "data-playback-display-ms-per-wall-second": "10",
    "data-playback-frames-per-second": "60",
    "data-playback-frame-gap-rebase-ms": "500",
    "data-display-fact-hold-ms": "0",
    "data-message-min-motion-ms": "250",
    "data-message-motion-scale-percent": "100",
    "data-message-tail-hold-ms": "100",
    "data-message-gap-ms": "0",
    "data-message-easing": "linear",
    "data-heartbeat-interval-ms": "50",
    "data-election-timeout-unit-ms": "100",
    "data-election-alarm-min-ms": "100",
    "data-election-alarm-max-ms": "200",
    ...overrides,
  };
  const record = /** @type {Record<string, string>} */ (/** @type {unknown} */ (values));
  return {
    read: (/** @type {string} */ name) => (name in record ? record[name] : null),
    names: Object.keys(record),
  };
}

/** The default config the tests compile with (the shipped profile). */
const CONFIG = DEFAULT_PLAYBACK_CONFIG;

/** The real fixture corpus, transformed once for the pure tests. */
const fixturePromise = (async () => {
  const slabs = await loadFixtureSlabs();
  const seam = await createTimelineTransform();
  const blocks = seam.transform(slabs);
  const rows = /** @type {import("../web/uvrscope/timeline-contract.mjs").TimelineRow[]} */ (
    blocks.flatMap((block) => block.rows)
  );
  return { slabs, blocks, rows };
})();

const near = (/** @type {number} */ a, /** @type {number} */ b, /** @type {number} */ eps = 1e-9) =>
  Math.abs(a - b) <= eps;

const countKind = (/** @type {Map<string, { draw: any }>} */ display, /** @type {string} */ kind) => {
  let count = 0;
  for (const entry of display.values()) {
    if (entry.draw?.kind === kind) count += 1;
  }
  return count;
};

/** Registers the display-plan battery. */
export function registerUvrscopeDisplayPlanTests() {
  // ---------------------------------------------------------- D1/D13
  test("uvrscope.config.default-declaration-parses-validates-and-freezes", () => {
    const { read, names } = defaultReader();
    const config = parsePlaybackAttributes(read, names);
    assert(Object.isFrozen(config), "the parsed configuration is frozen");
    assertEqual(config.displayMsPerWallSecond, 10, "display rate default");
    assertEqual(config.framesPerSecond, 60, "frame rate default");
    assertEqual(config.frameGapRebaseMs, 500, "long-gap rebase default");
    assertEqual(config.factHoldMs, 0, "fact hold default");
    assertEqual(config.messageMinMotionMs, 250, "message minimum default");
    assertEqual(config.messageMotionScalePercent, 100, "motion scale default");
    assertEqual(config.messageTailHoldMs, 100, "tail hold default");
    assertEqual(config.messageGapMs, 0, "cluster gap default");
    assertEqual(config.messageEasing, "linear", "easing default");
    assertEqual(config.heartbeatIntervalMs, 50, "heartbeat default");
    assertEqual(config.electionTimeoutUnitMs, 100, "election unit default");
    assertEqual(config.alarmMinMs, 100, "alarm minimum default");
    assertEqual(config.alarmMaxMs, 200, "alarm maximum default");
    assertEqual(config.timeoutArcWindowMs, 200, "the arc window derives as 2 × unit");
  });

  test("uvrscope.config.missing-malformed-out-of-range-and-unknown-fail-closed-by-name", () => {
    const cases = [
      [{ "data-playback-frames-per-second": null }, "missing"],
      [{ "data-playback-frames-per-second": "sixty" }, "canonical"],
      [{ "data-playback-frames-per-second": "060" }, "canonical"],
      [{ "data-playback-frames-per-second": "-60" }, "canonical"],
      [{ "data-playback-frames-per-second": "999" }, "1–240"],
      [{ "data-message-easing": "bouncy" }, "linear"],
      [{ "data-message-easing": null }, "missing"],
      [{ "data-playback-frames-per-second-x": "1" }, "not one of the thirteen"],
      [{ "data-display-anything": "1" }, "not one of the thirteen"],
      [{ "data-message-anything": "1" }, "not one of the thirteen"],
      [{ "data-playback-frame-gap-rebase-ms": "1" }, "at least 2000"],
      [{ "data-election-alarm-min-ms": "50" }, "unit ≤ min"],
      [{ "data-election-alarm-max-ms": "400" }, "2 × unit"],
      [{ "data-heartbeat-interval-ms": "100" }, "below data-election-alarm-min-ms"],
    ];
    for (const [overrides, needle] of cases) {
      const { read, names } = defaultReader(/** @type {Record<string, string | null>} */ (overrides));
      let message = "";
      try {
        parsePlaybackAttributes(read, names);
      } catch (error) {
        message = String(error instanceof Error ? error.message : error);
      }
      assert(
        message.includes("playback config:") && message.includes(String(needle)),
        `${JSON.stringify(overrides)} refuses naming ${String(needle)}, got: ${message}`,
      );
    }
  });

  test("uvrscope.config.custom-declaration-reaches-the-frame-clock-and-plan", () => {
    const { read, names } = defaultReader({
      "data-playback-display-ms-per-wall-second": "20",
      "data-playback-frames-per-second": "120",
      "data-playback-frame-gap-rebase-ms": "250",
      "data-message-easing": "smoothstep",
      "data-display-fact-hold-ms": "500",
    });
    const config = parsePlaybackAttributes(read, names);
    assertEqual(config.displayMsPerWallSecond, 20, "R = 20 parses");
    assertEqual(config.framesPerSecond, 120, "F = 120 parses");
    assertEqual(config.messageEasing, "smoothstep", "smoothstep parses");
    assertEqual(config.factHoldMs, 500, "a non-zero fact hold parses");
    assertEqual(videoFrameStep(1, config), 20 / 120, "the frame step is R × m / F for the custom config");
    const plan = compilePlan(
      /** @type {any[]} */ ([{ _type: "put", at: 0, src_at: 0, seq: 0, subject: "server:1", draw: { kind: "server", node: 1 } }]),
      100,
      config,
    );
    // The hold is observable through the fact map: tape time stays at 0
    // for 500 display ms, and the fact's video time is 0 + 500 + 100.
    assertEqual(plan.tapeAt(100), 0, "the custom fact hold pins tape time at the fact");
    assertEqual(plan.tapeAt(600), 100, "tape resumes at unit slope after the hold");
    assert(plan.beats.includes(600), "the fact's video time is a display beat");
    assert(!plan.beats.includes(500), "hold interiors are not beats — beats are facts and clip boundaries");
  });

  // ------------------------------------------------------------- D2
  test("uvrscope.plan.display-rate-controls-video-advancement", () => {
    for (const [rate, fps] of [[10, 60], [20, 60], [5, 60], [10, 120]]) {
      const config = { ...CONFIG, displayMsPerWallSecond: rate, framesPerSecond: fps };
      for (const speed of PLAYER_SPEEDS) {
        const step = videoFrameStep(speed, config);
        assert(near(step, (rate * speed) / fps), `R=${rate} F=${fps} m=${speed}: step = R × m / F`);
        let videoMs = 0;
        const frames = 180;
        for (let frame = 0; frame < frames; frame += 1) videoMs += step;
        const wallSeconds = frames / fps;
        assert(near(videoMs, rate * speed * wallSeconds), `${frames} frames advance ${rate * speed * wallSeconds} display ms`);
        assert(near((1000 * videoMs) / (rate * speed), wallSeconds * 1000), "the wall-duration inverse is exact");
      }
    }
    assert(near(videoFrameStep(1), 1 / 6), "the default 1x frame step is 1/6 display ms");
    assert(near(videoFrameStep(4), 2 / 3), "the default 4x frame step is 2/3 display ms");
  });

  // ------------------------------------------------------------- D3
  test("uvrscope.plan.fact-hold-boundaries-are-exact-inverses", async () => {
    const { blocks } = await fixturePromise;
    const base = compilePlanFromBlocks(blocks, CONFIG);
    const held = compilePlanFromBlocks(blocks, { ...CONFIG, factHoldMs: 50 });
    assert(held.X.every((time, index) => index === 0 || time > held.X[index - 1]), "video times strictly increase");
    assert(
      near(held.factEnd - base.factEnd, 50 * (held.T.length - 1)),
      "the fact end grows by exactly h per interval",
    );
    for (let index = 0; index < held.T.length - 1; index += 1) {
      const tape = held.T[index];
      const video = held.X[index];
      assert(near(held.tapeAt(video), tape), `hold start ${index}: tapeAt(${video}) = ${tape}`);
      assert(near(held.tapeAt(video + 50 - 1e-6), tape), `hold end ${index} still holds`);
      const delta = Math.min(7.5, held.X[index + 1] - video - 50 - 1e-6);
      if (delta > 0) {
        assert(near(held.tapeAt(video + 50 + delta), tape + delta), `resume ${index}: unit slope`);
      }
    }
    assert(near(held.tapeAt(held.X[held.X.length - 1] + 10_000), held.T[held.T.length - 1]), "tapeAt clamps past the end");
    assert(near(base.tapeAt(1234.5), 1234.5), "h = 0 is the identity special case");
  });

  test("uvrscope.plan.fact-hold-freezes-tape-time-and-the-timeout-arc", async () => {
    const { blocks } = await fixturePromise;
    const held = compilePlanFromBlocks(blocks, { ...CONFIG, factHoldMs: 50 });
    const index = 5;
    const holdVideo = held.X[index] + 25;
    const tapeOne = held.tapeAt(holdVideo);
    const tapeTwo = held.tapeAt(holdVideo + 1);
    const arcOne = timeoutArcFraction(500, tapeOne, false, false, CONFIG.timeoutArcWindowMs);
    const arcTwo = timeoutArcFraction(500, tapeTwo, false, false, CONFIG.timeoutArcWindowMs);
    assert(tapeOne === tapeTwo && arcOne === arcTwo, "a fact hold freezes tape time and the timeout arc (D12)");
    assertEqual(timeoutArcFraction(500, 100, false, false, 400), 1, "the configured window is the arc denominator");
    assertEqual(timeoutArcFraction(300, 100, false, false, 400), 0.5, "the configured window scales the drain");
  });

  // ------------------------------------------------------- D4/D5/D6
  test("uvrscope.plan.clip-endpoints-minimum-scale-and-tail-hold", async () => {
    const { blocks } = await fixturePromise;
    const plan = compilePlanFromBlocks(blocks, CONFIG);
    const ball1 = plan.clips.find((clip) => clip.subject === "ball:1");
    const ball2 = plan.clips.find((clip) => clip.subject === "ball:2");
    const ball3 = plan.clips.find((clip) => clip.subject === "ball:3");
    assert(ball1 !== undefined && ball2 !== undefined && ball3 !== undefined, "ball:1, ball:2, ball:3 clips exist");
    if (ball1 === undefined || ball2 === undefined || ball3 === undefined) return;
    assertEqual(ball1.sent, 1, "ball:1 sends at tape 1");
    assertEqual(ball1.arrive, 8, "ball:1 arrives at tape 8");
    assertEqual(ball2.arrive, 19, "ball:2 arrives at tape 19");
    assert(near(ball1.motionStart, plan.factAt(8) - 250) && ball1.motionEnd === plan.factAt(8),
      "ball:1 motion = max(250, 7) ending at factAt(8)");
    assert(near(ball1.visibleEnd, plan.factAt(8) + 100), "ball:1 tail hold ends at factAt(8) + 100 (D5)");
    assert(near(ball3.motionEnd - ball3.motionStart, 250), "a short message uses max(250, 14), not the 14 ms tape interval (D4)");
    assert(ball3.motionStart === plan.factAt(514) - 250 && ball3.motionEnd === plan.factAt(514),
      "the short message's clip endpoints match the formula");
    const quarter = ball3.motionStart + 0.25 * (ball3.motionEnd - ball3.motionStart);
    const midpoint = ball3.motionStart + 0.5 * (ball3.motionEnd - ball3.motionStart);
    assert(near(clipFraction(ball3, quarter), 0.25), "linear quarter-phase is 0.25");
    assert(near(clipFraction(ball3, midpoint), 0.5), "linear midpoint is 0.5");
    assert(near(clipFraction(ball3, ball3.motionStart), 0) && near(clipFraction(ball3, ball3.motionEnd), 1), "endpoints are exact");
    assert(near(clipFraction(ball3, ball3.motionEnd + 50), 1), "the tail hold keeps the fraction at 1");

    // A non-default motion scale applies to the tape duration.
    const scaleRows = /** @type {any[]} */ ([
      { _type: "put", at: 0, src_at: 0, seq: 0, subject: "ball:scale", draw: { kind: "ball", from: 1, to: 2 } },
      { _type: "move", at: 0, src_at: 0, seq: 1, subject: "ball:scale", keys: [{ at: 0, v: 0 }, { at: 200, v: 1 }] },
      { _type: "take", at: 200, src_at: 200, seq: 2, subject: "ball:scale" },
    ]);
    const scaled = compilePlan(scaleRows, 200, { ...CONFIG, messageMinMotionMs: 50, messageMotionScalePercent: 200 });
    assert(near(scaled.clips[0].motionEnd - scaled.clips[0].motionStart, 400), "200 % of a 200 ms flight is 400 ms of motion");
  });

  test("uvrscope.plan.smoothstep-easing-quarter-midpoint-and-endpoints", async () => {
    const { blocks } = await fixturePromise;
    const smooth = compilePlanFromBlocks(blocks, { ...CONFIG, messageEasing: "smoothstep" });
    const ball1 = smooth.clips.find((clip) => clip.subject === "ball:1");
    assert(ball1 !== undefined, "ball:1 exists");
    if (ball1 === undefined) return;
    const quarter = ball1.motionStart + 0.25 * (ball1.motionEnd - ball1.motionStart);
    const midpoint = ball1.motionStart + 0.5 * (ball1.motionEnd - ball1.motionStart);
    assert(near(clipFraction(ball1, quarter), 0.15625), "smoothstep(0.25) = 0.15625 (D6)");
    assert(near(clipFraction(ball1, midpoint), 0.5), "smoothstep midpoint is 0.5");
    assert(near(clipFraction(ball1, ball1.motionStart), 0) && near(clipFraction(ball1, ball1.motionEnd), 1), "smoothstep endpoints are exact");
  });

  // ------------------------------------------------------------- D7
  test("uvrscope.plan.overlapping-touching-and-separated-cluster-spacing", () => {
    const clip = (/** @type {string} */ subject, /** @type {number} */ start, /** @type {number} */ end) => ({
      subject,
      draw: { kind: "ball", from: 1, to: 2 },
      sent: start,
      arrive: end,
      motionStart: start,
      motionEnd: end,
      visibleStart: start,
      visibleEnd: end,
      easing: "linear",
    });
    const rowsFor = (/** @type {any[]} */ clips) => clips.flatMap((entry) => [
      { _type: "put", at: entry.sent, src_at: entry.sent, seq: 0, subject: entry.subject, draw: entry.draw },
      { _type: "move", at: entry.sent, src_at: entry.sent, seq: 1, subject: entry.subject, keys: [{ at: entry.sent, v: 0 }, { at: entry.arrive, v: 1 }] },
      { _type: "take", at: entry.arrive, src_at: entry.arrive, seq: 2, subject: entry.subject },
    ]).sort((left, right) => left.at - right.at || left.seq - right.seq);

    const overlap = compilePlan(
      /** @type {any[]} */ (rowsFor([clip("ball:b", 200, 400), clip("ball:a", 100, 300)])),
      400,
      { ...CONFIG, messageMinMotionMs: 0, messageTailHoldMs: 0, messageGapMs: 500 },
    );
    const overlapA = overlap.clips.find((entry) => entry.subject === "ball:a");
    const overlapB = overlap.clips.find((entry) => entry.subject === "ball:b");
    assert(
      overlapA !== undefined && overlapB !== undefined && overlapA.visibleStart === 100 && overlapB.visibleStart === 200,
      "overlapping clips stay one cluster: no inserted gap (D7)",
    );

    const separated = compilePlan(
      /** @type {any[]} */ (rowsFor([clip("ball:a", 100, 300), clip("ball:c", 350, 400)])),
      400,
      { ...CONFIG, messageMinMotionMs: 0, messageTailHoldMs: 0, messageGapMs: 500 },
    );
    const separatedA = separated.clips.find((entry) => entry.subject === "ball:a");
    const separatedC = separated.clips.find((entry) => entry.subject === "ball:c");
    assert(separatedA !== undefined && separatedA.visibleStart === 100, "the earlier cluster never moves");
    assert(
      separatedC !== undefined && separatedC.visibleStart === 800,
      `the later cluster shifts by exactly the missing gap, got ${String(separatedC?.visibleStart)}`,
    );

    const touching = compilePlan(
      /** @type {any[]} */ (rowsFor([clip("ball:a", 100, 300), clip("ball:d", 300, 350)])),
      400,
      { ...CONFIG, messageMinMotionMs: 0, messageTailHoldMs: 0, messageGapMs: 500 },
    );
    const touchingD = touching.clips.find((entry) => entry.subject === "ball:d");
    assert(touchingD !== undefined && touchingD.visibleStart === 300, "touching clips form one cluster");
  });

  // ------------------------------------------------------------- D8
  test("uvrscope.plan.speed-changes-sampling-never-the-plan-or-the-tape", async () => {
    const { blocks, rows } = await fixturePromise;
    const rowsBefore = JSON.stringify(rows);
    const plan = compilePlanFromBlocks(blocks, CONFIG);
    const signatureBefore = JSON.stringify({
      T: plan.T, X: plan.X, clips: plan.clips, beats: plan.beats, end: plan.end,
      factEnd: plan.factEnd, clipEnd: plan.clipEnd, tapeEnd: plan.tapeEnd, config: plan.config,
    });
    for (const speed of PLAYER_SPEEDS) {
      videoFrameStep(speed, CONFIG);
    }
    const signatureAfter = JSON.stringify({
      T: plan.T, X: plan.X, clips: plan.clips, beats: plan.beats, end: plan.end,
      factEnd: plan.factEnd, clipEnd: plan.clipEnd, tapeEnd: plan.tapeEnd, config: plan.config,
    });
    assertEqual(signatureAfter, signatureBefore, "speed never recompiles or mutates the plan (D8)");
    assertEqual(JSON.stringify(rows), rowsBefore, "speed and compilation leave every tape/timeline row byte unchanged (D16)");

    // Faster speed can only reduce or preserve sampled intermediate positions.
    const ball1 = plan.clips.find((clip) => clip.subject === "ball:1");
    assert(ball1 !== undefined, "ball:1 exists");
    if (ball1 === undefined) return;
    const sampled = (/** @type {number} */ speed) => {
      const values = new Set();
      for (let frame = 1; frame <= 180; frame += 1) {
        const videoMs = frame * videoFrameStep(speed, CONFIG);
        if (ball1.visibleStart <= videoMs && videoMs < ball1.visibleEnd) values.add(clipFraction(ball1, videoMs));
      }
      return values.size;
    };
    const one = sampled(1);
    const four = sampled(4);
    assert(four <= one, `4x samples ${four} positions vs 1x's ${one} — faster speed never adds positions`);
  });

  // ------------------------------------------------------------- D9
  test("uvrscope.plan.scene-is-reversible-and-deterministic", async () => {
    const { blocks, rows } = await fixturePromise;
    const plan = compilePlanFromBlocks(blocks, CONFIG);
    const again = compilePlanFromBlocks(blocks, CONFIG);
    assertEqual(
      JSON.stringify({ T: again.T, X: again.X, clips: again.clips, beats: again.beats, end: again.end }),
      JSON.stringify({ T: plan.T, X: plan.X, clips: plan.clips, beats: plan.beats, end: plan.end }),
      "identical tape and config compile to an identical plan (D15)",
    );
    for (const videoMs of [0, 1, 5, 10, 20, 108, 119, 500, 5_000]) {
      const forward = sceneBytes(sceneAt(rows, plan, videoMs));
      const backward = sceneBytes(sceneAt(rows, plan, videoMs));
      assertEqual(backward, forward, `Scene(${videoMs}) is byte-identical on independent seeks (D9)`);
    }
    // A seek sequence lands where a direct seek lands.
    const direct = sceneBytes(sceneAt(rows, plan, 2_000));
    sceneAt(rows, plan, 0);
    sceneAt(rows, plan, 7_000);
    sceneAt(rows, plan, 2_000);
    assertEqual(sceneBytes(sceneAt(rows, plan, 2_000)), direct, "rewind and re-seek reproduce the same scene bytes");
  });

  // ------------------------------------------------------------ D10
  test("uvrscope.plan.step-visits-display-beats-in-ascending-distinct-order", async () => {
    const { blocks } = await fixturePromise;
    const plan = compilePlanFromBlocks(blocks, CONFIG);
    assert(plan.beats.every((beat, index) => index === 0 || beat > plan.beats[index - 1]), "beats are ascending and distinct");
    const clip = plan.clips.find((entry) => entry.subject === "ball:1");
    assert(clip !== undefined, "ball:1 exists");
    if (clip === undefined) return;
    for (const boundary of [clip.visibleStart, clip.motionStart, clip.motionEnd, clip.visibleEnd]) {
      if (boundary >= 0 && boundary <= plan.end) {
        assert(plan.beats.includes(boundary), `beats include the clip boundary ${boundary} (D10)`);
      }
    }
    // The state machine walks beats forward and pauses.
    let player = createPlayer({ beats: plan.beats.slice(0, 40), end: plan.end, tapeAt: plan.tapeAt, tapeEnd: plan.tapeEnd });
    player.apply({ command: "play" });
    let previous = -1;
    for (let step = 0; step < 12; step += 1) {
      const state = player.apply({ command: "step" });
      assert(state.videoMs > previous, `step ${step} moves forward`);
      assertEqual(state.phase, "paused", "Step remains paused");
      assert(plan.beats.includes(state.videoMs), "Step lands on a display beat");
      previous = state.videoMs;
    }
    player = createPlayer({ beats: plan.beats.slice(0, 40), end: plan.end, tapeAt: plan.tapeAt, tapeEnd: plan.tapeEnd });
    const first = reducePlayerState(player.state(), { command: "step" }, plan.beats);
    const firstBeat = plan.beats.find((beat) => beat > 0);
    assertEqual(first.videoMs, firstBeat, "the first step lands on the first beat past video zero");
  });

  // ------------------------------------------------------------ D11
  test("uvrscope.plan.seed-command-resets-video-and-tape-to-zero-paused", async () => {
    const { blocks } = await fixturePromise;
    const plan = compilePlanFromBlocks(blocks, CONFIG);
    const player = createPlayer({ beats: plan.beats, end: plan.end, tapeAt: plan.tapeAt, tapeEnd: plan.tapeEnd });
    player.apply({ command: "play" });
    player.advance(5_000);
    assert(player.state().videoMs > 0, "the clock advanced");
    const reset = player.apply({ command: "seed", seed: "fresh" });
    assertEqual(reset.videoMs, 0, "seed resets video time to zero");
    assertEqual(reset.phase, "paused", "seed stays paused");
    assertEqual(plan.tapeAt(reset.videoMs), 0, "tape time is zero with it");
  });

  // ------------------------------------------------------------ D13
  test("uvrscope.plan.compilation-refusals-are-named", () => {
    const put = (/** @type {string} */ subject, /** @type {number} */ at) =>
      ({ _type: "put", at, src_at: at, seq: 0, subject, draw: { kind: "ball", from: 1, to: 2 } });
    const take = (/** @type {string} */ subject, /** @type {number} */ at) =>
      ({ _type: "take", at, src_at: at, seq: 1, subject });
    const message = (/** @type {string} */ subject, /** @type {number} */ sent, /** @type {number} */ arrive) => [
      put(subject, sent),
      { _type: "move", at: sent, src_at: sent, seq: 1, subject, keys: [{ at: sent, v: 0 }, { at: arrive, v: 1 }] },
      take(subject, arrive),
    ];
    /** @param {any[]} parts @returns {any[]} */
    const rows = (...parts) => parts;
    assertThrows(
      () => compilePlan(rows(put("ball:u", 10)), 100, CONFIG),
      "an unpaired ball fact refuses by name",
    );
    assertThrows(
      () => compilePlan(rows(...message("ball:d", 10, 20), take("ball:d", 30)), 100, CONFIG),
      "a duplicate ball take refuses by name",
    );
    assertThrows(
      () => compilePlan(rows(
        { _type: "put", at: 0, src_at: 0, seq: 0, subject: "ball:bad", draw: { kind: "ball", from: 1, to: 2 } },
        { _type: "take", at: 1, src_at: 1, seq: 1, subject: "ball:bad" },
        { _type: "move", at: 5, src_at: 0, seq: 2, subject: "ball:bad", keys: [{ at: 0, v: 0 }, { at: 1, v: 1 }] },
      ), 100, CONFIG),
      "an src_at/at axis disagreement refuses by name",
    );
    assertThrows(
      () => compilePlan(rows(
        { _type: "put", at: 5, src_at: 5, seq: 0, subject: "server:9", draw: { kind: "server", node: 9 } },
        { _type: "put", at: 2, src_at: 2, seq: 1, subject: "server:8", draw: { kind: "server", node: 8 } },
      ), 100, CONFIG),
      "non-monotone rows refuse by name",
    );
    assertThrows(
      () => deriveTapeEnd([]),
      "an empty block list refuses by name",
    );
  });

  // ------------------------------------------------------------ D14
  test("uvrscope.plan.frame-clock-follows-the-configured-fps-and-long-gap", () => {
    const fast = createFrameClock({ framesPerSecond: 120, frameGapRebaseMs: 500 });
    fast.reset(0);
    assertEqual(fast.tick(1000 / 240), 0, "a half frame at F=120 publishes nothing");
    assertEqual(fast.tick(1000 / 120), 1, "the second half completes one frame");
    assertEqual(fast.tick(1000 / 120 + 1000 / 240), 0, "the next half frame waits again");
    assertEqual(fast.tick(1000 / 120 + 1000 / 120), 1, "120 Hz callbacks still yield 120 published frames");

    const shortGap = createFrameClock({ framesPerSecond: 60, frameGapRebaseMs: 100 });
    shortGap.reset(0);
    assert(shortGap.tick(99) > 0, "99 ms publishes whole frames at the 60 Hz grid");
    assertEqual(shortGap.tick(250), 0, "a 151 ms gap ≥ G=100 rebases without advancing");
    assertEqual(shortGap.tick(250 + FRAME_MS), 1, "the next honest frame continues the fresh grid");

    const defaultClock = createFrameClock();
    defaultClock.reset(0);
    assertEqual(defaultClock.tick(FRAME_MS / 2), 0, "a half frame at the default grid publishes nothing");
    assertEqual(defaultClock.tick(FRAME_MS), 1, "the default grid completes one frame");
    assertEqual(defaultClock.tick(FRAME_MS + 500), 0, "a 500 ms gap rebases at the default G");
  });

  // ------------------------------------------------------------ D15
  test("uvrscope.plan.tape-facts-survive-every-configuration", async () => {
    const { blocks, rows } = await fixturePromise;
    const before = JSON.stringify(rows);
    compilePlanFromBlocks(blocks, CONFIG);
    compilePlanFromBlocks(blocks, { ...CONFIG, factHoldMs: 500, messageGapMs: 1_000, messageEasing: "smoothstep" });
    compilePlanFromBlocks(blocks, { ...CONFIG, displayMsPerWallSecond: 2, messageMotionScalePercent: 25 });
    assertEqual(JSON.stringify(rows), before, "no configuration mutates a tape or timeline row (D16)");
    const first = rows[0];
    assert(first !== undefined && Object.isFrozen(first), "rows stay structurally frozen through compilation");
  });

  // ------------------------------------------------------------ D17
  test("uvrscope.plan.append-only-refill-preserves-every-prior-scene", async () => {
    const mkRow = (/** @type {string} */ type, /** @type {number} */ at, /** @type {Record<string, any>} */ extra = {}) =>
      ({ _type: type, at, src_at: at, subject: extra.subject ?? "s", seq: 0, ...extra });
    const rowsA = /** @type {any[]} */ ([
      mkRow("put", 0, { subject: "server:1", draw: { kind: "server", node: 1 } }),
      mkRow("put", 500, { subject: "ball:x", draw: { kind: "ball", from: 1, to: 2 } }),
      mkRow("move", 500, { subject: "ball:x", keys: [{ at: 500, v: 0 }, { at: 1_000, v: 1 }] }),
      mkRow("take", 1_000, { subject: "ball:x" }),
      mkRow("put", 700, { subject: "words", draw: { kind: "words", text: "a" } }),
    ]).sort((left, right) => left.at - right.at || left.seq - right.seq);
    const rowsB = /** @type {any[]} */ ([
      mkRow("put", 1_200, { subject: "ball:y", draw: { kind: "ball", from: 2, to: 3 } }),
      mkRow("move", 1_200, { subject: "ball:y", keys: [{ at: 1_200, v: 0 }, { at: 1_300, v: 1 }] }),
      mkRow("take", 1_300, { subject: "ball:y" }),
      mkRow("put", 1_500, { subject: "server:2", draw: { kind: "server", node: 2 } }),
    ]).sort((left, right) => left.at - right.at || left.seq - right.seq);
    const sortedFull = [...rowsA, ...rowsB].sort((left, right) => left.at - right.at || left.seq - right.seq);

    for (const h of [0, 50]) {
      const config = { ...CONFIG, factHoldMs: h };
      const before = compilePlan(rowsA, 1_000, config);
      const after = compilePlan(sortedFull, 2_000, config, before);
      let factsOk = true;
      for (const time of before.T) if (before.factAt(time) !== after.factAt(time)) factsOk = false;
      assert(factsOk, `h=${h}: every old fact keeps its exact video time`);
      const oldBefore = before.clips.find((entry) => entry.subject === "ball:x");
      const oldAfter = after.clips.find((entry) => entry.subject === "ball:x");
      assert(
        oldBefore !== undefined && oldAfter !== undefined
        && oldBefore.motionStart === oldAfter.motionStart && oldBefore.motionEnd === oldAfter.motionEnd
        && oldBefore.visibleStart === oldAfter.visibleStart && oldBefore.visibleEnd === oldAfter.visibleEnd,
        `h=${h}: old clip windows are byte-identical`,
      );
      const samples = [0, 100, 500, before.factEnd - 1, before.factEnd, before.end - 1]
        .filter((time) => time >= 0 && time < before.end);
      for (const videoMs of samples) {
        assertEqual(
          sceneBytes(sceneAt(sortedFull, after, videoMs)),
          sceneBytes(sceneAt(rowsA, before, videoMs)),
          `h=${h}: Scene(${videoMs}) is identical after append`,
        );
      }
      const newClip = after.clips.find((entry) => entry.subject === "ball:y");
      assert(newClip !== undefined && newClip.visibleStart >= before.end, `h=${h}: new clips are floored at the old plan end`);
      assert(after.end >= before.end, `h=${h}: the plan never shrinks`);
    }
  });

  test("uvrscope.plan.cross-slab-clip-membership-and-append-refusals", () => {
    const mkRow = (/** @type {string} */ type, /** @type {number} */ at, /** @type {Record<string, any>} */ extra = {}) =>
      ({ _type: type, at, src_at: at, subject: extra.subject ?? "s", seq: 0, ...extra });
    const rowsA = /** @type {any[]} */ ([
      mkRow("put", 0, { subject: "server:1", draw: { kind: "server", node: 1 } }),
      mkRow("put", 9_995, { subject: "ball:z", draw: { kind: "ball", from: 1, to: 2 } }),
      mkRow("move", 9_995, { subject: "ball:z", keys: [{ at: 9_995, v: 0 }, { at: 10_010, v: 1 }] }),
      mkRow("take", 10_010, { subject: "ball:z" }),
    ]).sort((left, right) => left.at - right.at || left.seq - right.seq);
    const rowsB = /** @type {any[]} */ ([
      mkRow("put", 10_050, { subject: "server:2", draw: { kind: "server", node: 2 } }),
      mkRow("put", 10_100, { subject: "ball:n", draw: { kind: "ball", from: 2, to: 3 } }),
      mkRow("move", 10_100, { subject: "ball:n", keys: [{ at: 10_100, v: 0 }, { at: 10_110, v: 1 }] }),
      mkRow("take", 10_110, { subject: "ball:n" }),
    ]).sort((left, right) => left.at - right.at || left.seq - right.seq);

    const before = compilePlan(rowsA, 10_000, CONFIG);
    const after = compilePlan([...rowsA, ...rowsB], 20_000, CONFIG, before);
    const oldBefore = before.clips.find((entry) => entry.subject === "ball:z");
    const oldAfter = after.clips.find((entry) => entry.subject === "ball:z");
    assert(
      oldBefore !== undefined && oldAfter !== undefined
      && oldBefore.motionStart === oldAfter.motionStart && oldBefore.motionEnd === oldAfter.motionEnd
      && oldBefore.visibleStart === oldAfter.visibleStart && oldBefore.visibleEnd === oldAfter.visibleEnd,
      "an old-slab clip arriving beyond the old tape end is NOT floored (membership rule)",
    );
    const newClip = after.clips.find((entry) => entry.subject === "ball:n");
    assert(
      newClip !== undefined && newClip.visibleStart >= before.end,
      "a genuinely new clip is floored at the previous plan end",
    );
    assertThrows(
      () => compilePlan([...rowsA, mkRow("put", 10_005, { subject: "server:3", draw: { kind: "server", node: 3 } })], 20_000, CONFIG, before),
      "an interleaved appended fact refuses by name",
    );
    assertThrows(
      () => compilePlan(rowsA, 10_005, CONFIG, before),
      "a backwards appended tape end refuses by name",
    );
  });

  // ------------------------------------------------------------ D18
  test("uvrscope.plan.d18-first-seconds-of-the-default-tape", async () => {
    const { blocks, rows, slabs } = await fixturePromise;
    const plan = compilePlanFromBlocks(blocks, CONFIG);
    const tapeEnd = deriveTapeEnd(blocks);
    assertEqual(tapeEnd, 30_000, "the fixture's buffered extent is 30 000 logical ms");

    // The tape facts themselves are immutable and unchanged.
    const takes = rows
      .filter((row) => row._type === "take")
      .filter((row) => row.subject.startsWith("ball:"));
    assertEqual(takes[0]?.src_at, 8, "D18 tape fact: ball 1 arrives at 8 ms");
    assertEqual(takes[1]?.src_at, 19, "D18 tape fact: ball 2 arrives at 19 ms");
    const sends = rows.filter((row) => row._type === "put").filter((row) => row.subject === "ball:1");
    assertEqual(sends[0]?.src_at, 1, "the first volley is sent at logical 1 ms");
    const nextClient = slabs[0].events.find((event) => event._type === "client");
    assertEqual(nextClient?.at, 500, "the next client volley remains at logical 500 ms");

    const ball1 = plan.clips.find((clip) => clip.subject === "ball:1");
    const ball2 = plan.clips.find((clip) => clip.subject === "ball:2");
    assert(ball1 !== undefined && ball2 !== undefined, "the genesis clips exist");
    if (ball1 === undefined || ball2 === undefined) return;
    assert(near(ball1.visibleStart, -242) && ball1.visibleEnd === 108, "ball 1 moves from −242 and holds on [8, 108)");
    assert(near(ball2.visibleStart, -231) && ball2.visibleEnd === 119, "ball 2 moves from −231 and holds on [19, 119)");

    const state = (/** @type {typeof ball1} */ clip, /** @type {number} */ x) =>
      (x < clip.visibleStart ? "invisible" : x >= clip.visibleEnd ? "ended" : x >= clip.motionEnd ? "holds" : "moves");
    const table = /** @type {Array<[number, number[], string[], string[]]>} */ ([
      [0, [0, 0, 0], ["moves", "moves", "moves"], ["moves", "moves", "moves"]],
      [6, [1, 2, 4], ["moves", "moves", "moves"], ["moves", "moves", "moves"]],
      [30, [5, 10, 20], ["moves", "holds", "holds"], ["moves", "moves", "holds"]],
      [60, [10, 20, 40], ["holds", "holds", "holds"], ["moves", "holds", "holds"]],
      [120, [20, 40, 80], ["holds", "holds", "holds"], ["holds", "holds", "holds"]],
      [180, [30, 60, 120], ["holds", "holds", "ended"], ["holds", "holds", "ended"]],
    ]);
    for (const [frame, videoTimes, want1, want2] of table) {
      const got1 = videoTimes.map((x) => state(ball1, x));
      const got2 = videoTimes.map((x) => state(ball2, x));
      assertEqual(got1.join(","), want1.join(","), `frame ${frame}: ball 1 verdicts at 1x/2x/4x`);
      assertEqual(got2.join(","), want2.join(","), `frame ${frame}: ball 2 verdicts at 1x/2x/4x`);
    }
    // The published-frame schedule: 180 frames at 60 Hz reach 30/60/120 ms.
    for (const speed of PLAYER_SPEEDS) {
      let videoMs = 0;
      for (let frame = 0; frame < 180; frame += 1) videoMs += videoFrameStep(speed, CONFIG);
      assert(near(videoMs, 30 * speed), `three seconds at ${speed}x reach ${String(30 * speed)} display ms`);
    }
  });

  // --------------------------------------------------- quiet load
  test("uvrscope.plan.quiet-load-d18-fixture-is-the-negative-arc-case", async () => {
    const { blocks, rows } = await fixturePromise;
    const plan = compilePlanFromBlocks(blocks, CONFIG);
    const scene = sceneAt(rows, plan, 0);
    assertEqual(scene.videoMs, 0, "quiet load is video zero");
    assertEqual(scene.tapeMs, 0, "quiet load is tape zero");
    assertEqual(countKind(scene.display, "lead"), 0, "strict Scene(0) on the scenario-free fixture has ZERO genesis arcs");
    assertEqual(countKind(scene.display, "ball"), 2, "strict Scene(0) still shows the two active ball clips");
    assertEqual(countKind(scene.display, "server"), 3, "the three servers are genesis facts at tape zero");
  });

  test("uvrscope.plan.quiet-load-story-tape-is-the-positive-three-arc-case", async () => {
    const response = await fetch(new URL("../web/tape/story-tape-uvr-default.json", import.meta.url));
    const storySlabs = readFixtureSlabs(await response.json());
    const seam = await createTimelineTransform();
    const blocks = seam.transform(storySlabs.slice(0, 1));
    const rows = /** @type {import("../web/uvrscope/timeline-contract.mjs").TimelineRow[]} */ (
      blocks.flatMap((block) => block.rows)
    );
    const plan = compilePlanFromBlocks(blocks, CONFIG);
    const scene = sceneAt(rows, plan, 0);
    assertEqual(countKind(scene.display, "lead"), 3, "the story/genesis tape carries three real genesis lead facts at Scene(0)");
    assertEqual(countKind(scene.display, "ball"), 2, "the story tape also shows two active ball clips at video zero");
    const takes = rows
      .filter((row) => row._type === "take")
      .filter((row) => row.subject.startsWith("ball:"));
    assertEqual(takes[0]?.src_at, 13, "the story tape keeps its own first arrival (13 ms)");
    assertEqual(takes[1]?.src_at, 14, "the story tape keeps its own second arrival (14 ms)");
  });

  // ------------------------------------------------------- status
  test("uvrscope.page.status-names-video-time-and-tape-time", () => {
    assertEqual(
      playbackStatus({ phase: "paused", videoMs: 0, tapeMs: 0, planEnd: 10_000 }),
      "paused · video 0.000 s of 10.000 s · tape 0.000 ms",
      "the prefix names both clocks",
    );
    assertEqual(
      playbackStatus({
        phase: "playing",
        videoMs: 7.46,
        tapeMs: 7.46,
        planEnd: 100,
        words: "playing · playhead 0.520 s of 0.000–0.100 s buffered · n1 primary view 0 era 1",
      }),
      "playing · video 0.007 s of 0.100 s · tape 7.460 ms · n1 primary view 0 era 1",
      "tape words append facts; their stale transport prefix is stripped",
    );
    assertEqual(
      playbackStatus({ phase: "playing", videoMs: 1, tapeMs: 1, planEnd: 100, words: "n1 primary view 0 era 1" }),
      "playing · video 0.001 s of 0.100 s · tape 1.000 ms · n1 primary view 0 era 1",
      "an unexpected caption is preserved whole",
    );
  });

  // ------------------------------------------------------- DOM path
  if (typeof document === "undefined") {
    return;
  }

  test("uvrscope.config.malformed-declaration-refuses-before-worker-or-animation", async () => {
    const { bootUvrscope } = await import("../web/uvrscope/page.mjs");
    const { UvrscopePlayer } = await import("../web/uvrscope/player.mjs");
    const { PLAYBACK_DECLARATION } = await import("./uvrscope-page.mjs");
    const doc = document.implementation.createHTMLDocument("uvrscope-config-refusal-test");
    doc.body.innerHTML = '<svg id="scene"></svg><p id="status"></p>';
    const host = new UvrscopePlayer();
    host.id = "player";
    for (const [name, value] of Object.entries(PLAYBACK_DECLARATION)) host.setAttribute(name, value);
    host.setAttribute("data-playback-frames-per-second", "999");
    doc.body.appendChild(host);

    let rafCount = 0;
    let workerCount = 0;
    const originalRaf = window.requestAnimationFrame;
    const originalWorker = globalThis.Worker;
    window.requestAnimationFrame = (callback) => {
      rafCount += 1;
      return originalRaf.call(window, callback);
    };
    // @ts-expect-error deliberately poisoning the constructor to prove none is built
    globalThis.Worker = class {
      constructor() {
        workerCount += 1;
        throw new Error("a Worker must not be constructed for a malformed declaration");
      }
    };
    let caught = null;
    try {
      await bootUvrscope(doc, { pipeline: "fixture" });
    } catch (error) {
      caught = error;
      // The page's loud bootstrap catch renders the named refusal
      // through this same seam — exercise it here.
      const { showBootRefusal } = await import("../web/uvrscope/page.mjs");
      showBootRefusal(doc, error);
    } finally {
      window.requestAnimationFrame = originalRaf;
      globalThis.Worker = originalWorker;
      host.remove();
    }
    assert(caught !== null, "a malformed declaration rejects the boot");
    assert(
      String(caught instanceof Error ? caught.message : caught).includes("data-playback-frames-per-second"),
      `the refusal names the attribute: ${String(caught)}`,
    );
    const status = doc.querySelector("#status");
    assert(
      status !== null && status.textContent.startsWith("failed to boot: playback config:"),
      `the visible status carries the named refusal, got: ${String(status?.textContent)}`,
    );
    assertEqual(workerCount, 0, "no Worker is constructed before validation (D1)");
    assertEqual(rafCount, 0, "no animation frame starts on failure (D1)");
  });

  test("uvrscope.scene.quiet-load-fixture-page-has-no-arcs-and-two-balls", async () => {
    const { bootUvrscope } = await import("../web/uvrscope/page.mjs");
    const { UvrscopePlayer } = await import("../web/uvrscope/player.mjs");
    const { PLAYBACK_DECLARATION } = await import("./uvrscope-page.mjs");
    const doc = document.implementation.createHTMLDocument("uvrscope-quiet-fixture-test");
    doc.body.innerHTML = '<svg id="scene"></svg><p id="status"></p>';
    const host = new UvrscopePlayer();
    host.id = "player";
    for (const [name, value] of Object.entries(PLAYBACK_DECLARATION)) host.setAttribute(name, value);
    doc.body.appendChild(host);
    /** @type {import("../web/uvrscope/page.mjs").UvrscopePage | undefined} */
    let page;
    try {
      page = await bootUvrscope(doc, { pipeline: "fixture", seed: "quiet-fixture" });
      assertEqual(doc.querySelectorAll(".lead-arc").length, 0, "strict Scene(0): zero arcs on the scenario-free fixture page");
      assert(doc.querySelectorAll("#messages circle").length >= 2, "two active ball clips paint at video zero");
      const status = doc.querySelector("#status");
      assert(
        status !== null && status.textContent.startsWith("paused · video 0.000 s of "),
        `quiet status names video zero, got: ${String(status?.textContent)}`,
      );
      assert(status !== null && status.textContent.includes("· tape 0.000 ms"), "quiet status names tape zero");
      assertEqual(host.player?.state().videoMs, 0, "the bound player rests at video zero");
      assertEqual(host.player?.state().phase, "paused", "quiet load is paused");
    } finally {
      page?.stop();
      host.remove();
    }
  });

  test("uvrscope.scene.quiet-load-story-page-shows-three-genesis-arcs", async () => {
    const { bootUvrscope } = await import("../web/uvrscope/page.mjs");
    const { UvrscopePlayer } = await import("../web/uvrscope/player.mjs");
    const { PLAYBACK_DECLARATION } = await import("./uvrscope-page.mjs");
    const doc = document.implementation.createHTMLDocument("uvrscope-quiet-story-test");
    doc.body.innerHTML = '<svg id="scene"></svg><p id="status"></p>';
    const host = new UvrscopePlayer();
    host.id = "player";
    for (const [name, value] of Object.entries(PLAYBACK_DECLARATION)) host.setAttribute(name, value);
    doc.body.appendChild(host);
    /** @type {import("../web/uvrscope/page.mjs").UvrscopePage | undefined} */
    let page;
    try {
      page = await bootUvrscope(doc, { pipeline: "story", seed: "quiet-story" });
      assertEqual(doc.querySelectorAll(".lead-arc").length, 3, "the story/genesis tape shows three arcs from real genesis tick facts");
      assert(doc.querySelectorAll("#messages circle").length >= 2, "the story's genesis ball clips paint at video zero");
      const status = doc.querySelector("#status");
      assert(status !== null && status.textContent.startsWith("paused · video 0.000 s"), `quiet story status: ${String(status?.textContent)}`);
    } finally {
      page?.stop();
      host.remove();
    }
  });

  test("uvrscope.scene.seek-forward-and-back-reproduce-the-same-svg-bytes", async () => {
    const { bootUvrscope } = await import("../web/uvrscope/page.mjs");
    const { UvrscopePlayer } = await import("../web/uvrscope/player.mjs");
    const { PLAYBACK_DECLARATION } = await import("./uvrscope-page.mjs");
    const doc = document.implementation.createHTMLDocument("uvrscope-seek-test");
    doc.body.innerHTML = '<svg id="scene"></svg><p id="status"></p>';
    const host = new UvrscopePlayer();
    host.id = "player";
    for (const [name, value] of Object.entries(PLAYBACK_DECLARATION)) host.setAttribute(name, value);
    doc.body.appendChild(host);
    const svg = doc.querySelector("svg#scene");
    assert(svg !== null, "the scene exists");
    if (svg === null) return;
    /** @type {import("../web/uvrscope/page.mjs").UvrscopePage | undefined} */
    let page;
    try {
      page = await bootUvrscope(doc, { pipeline: "fixture", seed: "seek-test" });
      // The controls render during boot's attach — query them after it.
      const slider = /** @type {HTMLInputElement | null} */ (host.querySelector('input[data-action="scrub"]'));
      assert(slider !== null, "the Time slider exists after boot");
      if (slider === null) return;
      const seek = (/** @type {string} */ value) => {
        slider.value = value;
        slider.dispatchEvent(new Event("input", { bubbles: true }));
      };
      seek("5000");
      const forward = svg.innerHTML;
      seek("0");
      seek("5000");
      const backward = svg.innerHTML;
      assertEqual(backward, forward, "rewind and re-seek reproduce byte-identical SVG (D9)");
      seek("20");
      const early = svg.innerHTML;
      seek("0");
      seek("20");
      assertEqual(svg.innerHTML, early, "an early frame is also seek-stable");
      const status = doc.querySelector("#status");
      assert(status !== null && status.textContent.includes("video 0.020 s"), `the status follows the seek: ${String(status?.textContent)}`);
    } finally {
      page?.stop();
      host.remove();
    }
  });

  test("uvrscope.scene.non-default-hold-freezes-the-arc-while-video-advances", async () => {
    const { bootUvrscope } = await import("../web/uvrscope/page.mjs");
    const { UvrscopePlayer } = await import("../web/uvrscope/player.mjs");
    const { PLAYBACK_DECLARATION } = await import("./uvrscope-page.mjs");
    const doc = document.implementation.createHTMLDocument("uvrscope-hold-arc-test");
    doc.body.innerHTML = '<svg id="scene"></svg><p id="status"></p>';
    const host = new UvrscopePlayer();
    host.id = "player";
    for (const [name, value] of Object.entries(PLAYBACK_DECLARATION)) host.setAttribute(name, value);
    host.setAttribute("data-display-fact-hold-ms", "500");
    doc.body.appendChild(host);
    const svg = doc.querySelector("svg#scene");
    assert(svg !== null, "the scene exists");
    if (svg === null) return;
    /** @type {import("../web/uvrscope/page.mjs").UvrscopePage | undefined} */
    let page;
    try {
      page = await bootUvrscope(doc, { pipeline: "fixture", seed: "hold-arc" });
      const slider = /** @type {HTMLInputElement | null} */ (host.querySelector('input[data-action="scrub"]'));
      assert(slider !== null, "the Time slider exists after boot");
      if (slider === null) return;
      const seek = (/** @type {string} */ value) => {
        slider.value = value;
        slider.dispatchEvent(new Event("input", { bubbles: true }));
      };
      // With h=500 the video interval [501, 1001) holds at tape fact 1:
      // both seeks resolve the same tape time, so the arc must freeze.
      seek("551");
      const arcOne = doc.querySelector(".lead-arc")?.getAttribute("d");
      const statusOne = doc.querySelector("#status")?.textContent ?? "";
      seek("851");
      const arcTwo = doc.querySelector(".lead-arc")?.getAttribute("d");
      const statusTwo = doc.querySelector("#status")?.textContent ?? "";
      assert(arcOne !== undefined && arcOne !== null, "the arc exists");
      assertEqual(arcTwo, arcOne, "the timeout arc freezes during a fact hold (D12)");
      assert(
        statusOne.includes("tape 1.000 ms") && statusTwo.includes("tape 1.000 ms"),
        `both seeks report the held tape time: ${statusOne} / ${statusTwo}`,
      );
      assert(
        statusOne.includes("video 0.551 s") && statusTwo.includes("video 0.851 s"),
        "video time still advances through the hold",
      );
    } finally {
      page?.stop();
      host.remove();
    }
  });

  test("uvrscope.scene.step-lands-on-a-display-beat-on-the-public-page", async () => {
    const { bootUvrscope } = await import("../web/uvrscope/page.mjs");
    const { UvrscopePlayer } = await import("../web/uvrscope/player.mjs");
    const { PLAYBACK_DECLARATION } = await import("./uvrscope-page.mjs");
    const { compilePlanFromBlocks: compile } = await import("../web/uvrscope/display-plan.mjs");
    const { DEFAULT_PLAYBACK_CONFIG: defaults } = await import("../web/uvrscope/playback-config.mjs");
    const doc = document.implementation.createHTMLDocument("uvrscope-step-beat-test");
    doc.body.innerHTML = '<svg id="scene"></svg><p id="status"></p>';
    const host = new UvrscopePlayer();
    host.id = "player";
    for (const [name, value] of Object.entries(PLAYBACK_DECLARATION)) host.setAttribute(name, value);
    doc.body.appendChild(host);
    const stepButton = () => /** @type {HTMLButtonElement | null} */ (host.querySelector('button[data-action="step"]'));
    /** @type {import("../web/uvrscope/page.mjs").UvrscopePage | undefined} */
    let page;
    try {
      page = await bootUvrscope(doc, { pipeline: "fixture", seed: "step-beat" });
      const slabs = await loadFixtureSlabs();
      const seam = await createTimelineTransform();
      const plan = compile(seam.transform(slabs.slice(0, 1)), defaults);
      const first = plan.beats.find((beat) => beat > 0);
      assert(first !== undefined, "the plan has a beat past video zero");
      if (first === undefined) return;
      stepButton()?.click();
      assertEqual(host.player?.state().videoMs, first, "the first Step lands on the plan's first display beat past zero (D10)");
      assertEqual(host.player?.state().phase, "paused", "Step stays paused");
      const second = plan.beats.find((beat) => beat > first);
      stepButton()?.click();
      assertEqual(host.player?.state().videoMs, second, "the second Step lands on the next distinct beat");
      const status = doc.querySelector("#status");
      assert(status !== null && status.textContent.startsWith("paused · video"), `Step status names video time: ${String(status?.textContent)}`);
    } finally {
      page?.stop();
      host.remove();
    }
  });

  test("uvrscope.scene.config-reaches-the-elements-frame-clock", async () => {
    const { bootUvrscope } = await import("../web/uvrscope/page.mjs");
    const { UvrscopePlayer, videoFrameStep: step } = await import("../web/uvrscope/player.mjs");
    const { PLAYBACK_DECLARATION } = await import("./uvrscope-page.mjs");
    const doc = document.implementation.createHTMLDocument("uvrscope-config-clock-test");
    doc.body.innerHTML = '<svg id="scene"></svg><p id="status"></p>';
    const host = new UvrscopePlayer();
    host.id = "player";
    for (const [name, value] of Object.entries(PLAYBACK_DECLARATION)) host.setAttribute(name, value);
    host.setAttribute("data-playback-display-ms-per-wall-second", "20");
    doc.body.appendChild(host);
    /** @type {import("../web/uvrscope/page.mjs").UvrscopePage | undefined} */
    let page;
    try {
      page = await bootUvrscope(doc, { pipeline: "fixture", seed: "config-clock" });
      assertEqual(host.config.displayMsPerWallSecond, 20, "the frozen configuration reaches the element (D1)");
      assert(near(step(1, host.config), 20 / 60), "the element's frame step uses the configured rate");
      assert(host.frameClock !== undefined, "the element owns a frame clock");
      const slider = /** @type {HTMLInputElement | null} */ (host.querySelector('input[data-action="scrub"]'));
      assert(slider !== null, "the Time slider exists");
      if (slider === null) return;
      slider.value = "500";
      slider.dispatchEvent(new Event("input", { bubbles: true }));
      const status = doc.querySelector("#status");
      assert(status !== null && status.textContent.includes("video 0.500 s"), "the configured clock drives the public status");
    } finally {
      page?.stop();
      host.remove();
    }
  });

  // ------------------------------------------------------- wash-up W1
  test("uvrscope.controls.toggle-label-swap-keeps-button-and-bar-geometry", async () => {
    const { bootUvrscope } = await import("../web/uvrscope/page.mjs");
    const { UvrscopePlayer } = await import("../web/uvrscope/player.mjs");
    const { PLAYBACK_DECLARATION } = await import("./uvrscope-page.mjs");
    // Layout exists only in a document with a browsing context: inject
    // the shell into the LIVE page (inert createHTMLDocument documents
    // return zeroed rects), boot the public path against it, measure,
    // and remove the shell again. The harness page carries no
    // stylesheet, so the PRODUCT's rules are linked for the duration of
    // the measurement — the geometry under test is uvrscope.css's.
    const stylesheet = document.createElement("link");
    stylesheet.rel = "stylesheet";
    // Cache-bust: sibling pages on this origin may have cached the
    // pre-edit stylesheet, and the measurement must see today's rules.
    stylesheet.href = `${new URL("../uvrscope.css", import.meta.url).href}?bust=${String(Date.now())}`;
    document.head.appendChild(stylesheet);
    await new Promise((resolve) => {
      stylesheet.addEventListener("load", () => resolve(undefined), { once: true });
      stylesheet.addEventListener("error", () => resolve(undefined), { once: true });
    });
    const shell = document.createElement("div");
    shell.innerHTML = '<svg id="scene"></svg><p id="status"></p>';
    const host = new UvrscopePlayer();
    host.id = "player";
    for (const [name, value] of Object.entries(PLAYBACK_DECLARATION)) host.setAttribute(name, value);
    shell.appendChild(host);
    document.body.appendChild(shell);
    const toggle = () => /** @type {HTMLButtonElement | null} */ (host.querySelector('button[data-action="toggle"]'));
    const stepButton = () => /** @type {HTMLButtonElement | null} */ (host.querySelector('button[data-action="step"]'));
    /** @type {import("../web/uvrscope/page.mjs").UvrscopePage | undefined} */
    let page;
    try {
      page = await bootUvrscope(document, { pipeline: "fixture", seed: "toggle-width" });
      const button = toggle();
      const stepElement = stepButton();
      assert(button !== null && stepElement !== null, "the toggle and Step buttons exist");
      if (button === null || stepElement === null) return;
      const geometry = () => ({
        width: button.getBoundingClientRect().width,
        height: button.getBoundingClientRect().height,
        stepLeft: stepElement.getBoundingClientRect().left,
        label: button.textContent,
      });
      const atPlay = geometry(); // paused: label "Play"
      assert(atPlay.width > 0, "the live document lays the button out (rects are real)");
      assertEqual(atPlay.label, "Play", "the paused label is exactly Play (a sizer never leaks into textContent)");
      button.click(); // -> playing: label "Pause"
      const atPause = geometry();
      assertEqual(atPause.label, "Pause", "the playing label is exactly Pause");
      button.click(); // -> paused again
      const backAtPlay = geometry();
      assertEqual(backAtPlay.label, "Play", "the label returns to Play");
      assert(
        atPause.width === atPlay.width && backAtPlay.width === atPlay.width,
        `the toggle keeps one box across label swaps: Play ${String(atPlay.width)}, Pause ${String(atPause.width)}, Play ${String(backAtPlay.width)}`,
      );
      assert(
        atPause.stepLeft === atPlay.stepLeft && backAtPlay.stepLeft === atPlay.stepLeft,
        `adjacent controls never shift: Step left ${String(atPlay.stepLeft)} / ${String(atPause.stepLeft)} / ${String(backAtPlay.stepLeft)}`,
      );
      assertEqual(atPause.height, atPlay.height, "the button height is unchanged by the label swap");
    } finally {
      page?.stop();
      shell.remove();
      stylesheet.remove();
    }
  });

  // ------------------------------------------------------- wash-up W2
  test("uvrscope.scene.paused-scene-is-mutation-stable-under-controlled-probes", async () => {
    const { bootUvrscope } = await import("../web/uvrscope/page.mjs");
    const { UvrscopePlayer } = await import("../web/uvrscope/player.mjs");
    const { PLAYBACK_DECLARATION } = await import("./uvrscope-page.mjs");
    const doc = document.implementation.createHTMLDocument("uvrscope-mutation-guard-test");
    doc.body.innerHTML = '<svg id="scene"></svg><p id="status"></p>';
    const host = new UvrscopePlayer();
    host.id = "player";
    for (const [name, value] of Object.entries(PLAYBACK_DECLARATION)) host.setAttribute(name, value);
    doc.body.appendChild(host);
    const svg = doc.querySelector("svg#scene");
    assert(svg !== null, "the scene exists");
    if (svg === null) return;
    /** @type {import("../web/uvrscope/page.mjs").UvrscopePage | undefined} */
    let page;
    try {
      page = await bootUvrscope(doc, { pipeline: "fixture", seed: "mutation-guard" });
      // The controls render during boot's attach — query them after it.
      const slider = /** @type {HTMLInputElement | null} */ (host.querySelector('input[data-action="scrub"]'));
      const speed = /** @type {HTMLSelectElement | null} */ (host.querySelector('select[data-action="speed"]'));
      assert(slider !== null && speed !== null, "the Time and Speed controls exist");
      if (slider === null || speed === null) return;
      // A controlled seek settles the scene at one paused video time.
      slider.value = "5000";
      slider.dispatchEvent(new Event("input", { bubbles: true }));
      await new Promise((resolve) => setTimeout(resolve, 0));
      const settled = svg.innerHTML;

      // The guard, in three parts:
      // 1. Truly idle at a fixed paused video time: nothing mutates
      //    (catches phantom loops, autoplay, background repaints).
      /** @type {MutationRecord[]} */
      const idle = [];
      const idleObserver = new MutationObserver((records) => idle.push(...records));
      idleObserver.observe(svg, { subtree: true, childList: true, attributes: true, characterData: true });
      for (let turn = 0; turn < 3; turn += 1) {
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
      idleObserver.disconnect();
      assertEqual(idle.length, 0, `no scene mutation while genuinely idle and paused, saw ${String(idle.length)}`);

      // 2. Controlled rate probes redraw at the SAME video time: the
      //    renderer may re-patch attributes (its documented upsert
      //    style), but the SERIALIZED scene must stay byte-identical —
      //    the Verifier's transient (one read of 6496 between stable
      //    6003 reads) can no longer pass silently.
      for (const value of ["2", "4", "1"]) {
        speed.value = value;
        speed.dispatchEvent(new Event("change", { bubbles: true }));
      }
      const reads = [];
      for (let index = 0; index < 5; index += 1) {
        reads.push(svg.innerHTML);
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
      for (const read of reads) {
        assertEqual(read, settled, "every read at the fixed paused video time is byte-identical");
      }
      assertEqual(svg.innerHTML, settled, "the scene is still byte-identical after the controlled draws");

      // 3. Negative control: the detector is not blind — a controlled
      //    seek must change the scene bytes.
      slider.value = "100";
      slider.dispatchEvent(new Event("input", { bubbles: true }));
      await new Promise((resolve) => setTimeout(resolve, 0));
      assert(svg.innerHTML !== settled, "the controlled seek changed the scene bytes (the guard can see change)");
    } finally {
      page?.stop();
      host.remove();
    }
  });

  // ------------------------------------------------------- wash-up W3
  test("uvrscope.controls.form-fields-carry-id-name-and-label-associations", async () => {
    const { bootUvrscope } = await import("../web/uvrscope/page.mjs");
    const { UvrscopePlayer } = await import("../web/uvrscope/player.mjs");
    const { PLAYBACK_DECLARATION } = await import("./uvrscope-page.mjs");
    const doc = document.implementation.createHTMLDocument("uvrscope-a11y-fields-test");
    doc.body.innerHTML = '<svg id="scene"></svg><p id="status"></p>';
    const host = new UvrscopePlayer();
    host.id = "player";
    for (const [name, value] of Object.entries(PLAYBACK_DECLARATION)) host.setAttribute(name, value);
    doc.body.appendChild(host);
    /** @type {import("../web/uvrscope/page.mjs").UvrscopePage | undefined} */
    let page;
    try {
      page = await bootUvrscope(doc, { pipeline: "fixture", seed: "a11y-fields" });
      const fields = [
        { field: /** @type {HTMLInputElement | null} */ (host.querySelector('input[data-action="scrub"]')), what: "the Time slider" },
        { field: /** @type {HTMLInputElement | null} */ (host.querySelector('input[data-action="seed"]')), what: "the Seed input" },
        { field: /** @type {HTMLSelectElement | null} */ (host.querySelector('select[data-action="speed"]')), what: "the Speed select" },
      ];
      for (const { field, what } of fields) {
        assert(field !== null, `${what} exists`);
        if (field === null) continue;
        assert(field.id.length > 0, `${what} carries an id (form-field association)`);
        assert(field.name.length > 0, `${what} carries a name`);
        const label = doc.querySelector(`label[for="${field.id}"]`);
        assert(label !== null, `${what} is named by a label[for] association`);
      }
    } finally {
      page?.stop();
      host.remove();
    }
  });
}
