/**
 * The player battery: the state machine, the refill law and the closed
 * event alphabet (`browser/web/uvrscope/player.mjs`). Quiet load, step
 * as one event time, speed that never moves the playhead, the hold at
 * the buffer's end, the 80 % refill trigger, and events validated on
 * dispatch AND on handling.
 */
import { test, assert, assertEqual, assertThrows } from "./harness.mjs";
import { hex32 } from "../web/bytes.mjs";
import { fold } from "../web/uvrscope/fold.mjs";
import {
  PACING,
  PLAYER_COMMANDS,
  PLAYER_SPEEDS,
  REFILL_THRESHOLD,
  createPlayer,
  reducePlayerState,
  validatePlayerEvent,
  publishPlayerEvent,
  subscribePlayerEvent,
  deliverPlayerEvent,
  pacingRatio,
  playheadStep,
  flightWallMs,
  pacedWallMs,
} from "../web/uvrscope/player.mjs";

/** A ten-second buffer with four distinct event times. */
function freshPlayer() {
  return createPlayer({ eventTimes: [100, 200, 350], bufferMs: 10_000 });
}

/**
 * One synthetic slab carrying a single WIDE flight window (20 → 520
 * logical ms) so pause can freeze the dot mid-air, plus the roster the
 * fold needs.
 *
 * @returns {import("../web/tape/generator.mjs").TapeSlab[]}
 */
function flightTape() {
  const n1 = hex32(1);
  const n2 = hex32(2);
  const members = [
    { system: n1, node: n1, weight: 1 },
    { system: n2, node: n2, weight: 1 },
  ];
  return [/** @type {import("../web/tape/generator.mjs").TapeSlab} */ ({
    _type: "slab",
    run_id: "pacing",
    index: 0,
    from: 0,
    to: 10_000,
    first_seq: 0,
    last_seq: 1,
    seed: "pacing",
    seed_hash: "0000000000000000",
    topology: { members },
    config: {
      slab_ms: 10_000,
      replica_count: 2,
      tick_mean_ms: 100,
      tick_jitter_ms: 25,
      primary_timeout_ticks: 25,
      latency_base_ms: 12,
      latency_jitter_ms: 6,
      client_interval_ms: 500,
    },
    events: /** @type {any} */ ([
      { _type: "membership", at: 0, seq: 0, members },
      { _type: "msg_send", at: 20, seq: 1, id: 1, from: n1, to: n2, sent: 20, arrive: 520, bytes: 29 },
    ]),
  })];
}

/**
 * Registers this battery's tests with the shared harness.
 *
 * @returns {void}
 */
export function registerUvrscopePlayerTests() {
  test("uvrscope.player.alphabet-and-speeds-are-closed-sets", () => {
    assertEqual(PLAYER_COMMANDS.length, 6, "six commands, no magic strings");
    assert(Object.isFrozen(PLAYER_COMMANDS), "the command set is frozen");
    assertEqual(PLAYER_SPEEDS.length, 5, "five speeds, the closed set");
    assertEqual(REFILL_THRESHOLD, 0.8, "the refill threshold is the standing 80 %");
    assert(
      validatePlayerEvent({ command: "teleport" }).length > 0,
      "an unknown command is refused by the validator",
    );
    assert(
      validatePlayerEvent({ command: "speed", speed: 2 }).length > 0,
      "a speed outside the closed set is refused by the validator",
    );
    assertEqual(validatePlayerEvent({ command: "step" }).length, 0, "a well-formed command passes");
    assertThrows(
      () => freshPlayer().apply(/** @type {any} */ ({ command: "teleport" })),
      "the state machine refuses an unknown command by name",
    );
  });

  test("uvrscope.player.quiet-load-rests-paused-at-zero", () => {
    const player = freshPlayer();
    const state = player.state();
    assertEqual(state.phase, "paused", "nothing plays before the operator says so");
    assertEqual(state.playheadMs, 0, "the playhead rests at zero");
    assertEqual(state.speed, 1, "the default speed is 1");
    assert(Object.isFrozen(state), "the state snapshot is frozen");
  });

  test("uvrscope.player.step-advances-exactly-one-event-time", () => {
    const player = freshPlayer();
    assertEqual(player.apply({ command: "step" }).playheadMs, 100, "the first step lands on the first event");
    assertEqual(player.apply({ command: "step" }).playheadMs, 200, "one step is one distinct event time, ties included");
    assertEqual(player.apply({ command: "step" }).playheadMs, 350, "the next step lands on the next time");
    assertEqual(player.apply({ command: "step" }).playheadMs, 350, "past the last event the step holds");
    assertEqual(player.state().phase, "paused", "stepping keeps the player paused");
  });

  test("uvrscope.player.speed-change-never-moves-the-playhead", () => {
    const player = freshPlayer();
    player.apply({ command: "scrub", playheadMs: 500 });
    const before = player.state().playheadMs;
    player.apply({ command: "speed", speed: 4 });
    assertEqual(player.state().playheadMs, before, "the playhead stands still through a speed change");
    assertEqual(player.state().speed, 4, "the speed lands");
    player.apply({ command: "speed", speed: 0.1 });
    assertEqual(player.state().playheadMs, before, "slower does not move it either");
    assertEqual(player.state().speed, 0.1, "the slow speed lands");
    assertThrows(() => player.apply({ command: "speed", speed: 3 }), "a speed outside the set is refused");
  });

  test("uvrscope.player.advance-scales-by-speed-and-holds-at-the-buffer-end", () => {
    const player = freshPlayer();
    player.apply({ command: "speed", speed: 0.5 });
    player.apply({ command: "play" });
    assertEqual(player.state().phase, "playing", "play starts the player");
    player.advance(100);
    assertEqual(player.state().playheadMs, 50, "half speed advances half the wall time");
    player.apply({ command: "speed", speed: 4 });
    player.advance(2_500);
    assertEqual(player.state().playheadMs, 10_000, "the playhead lands exactly on the buffer's end");
    assertEqual(player.state().phase, "paused", "the player holds at the buffer's end, never past it");
    player.advance(10_000);
    assertEqual(player.state().playheadMs, 10_000, "advancing past the end changes nothing");
  });

  test("uvrscope.player.play-at-the-buffer-end-holds-quiet", () => {
    const player = freshPlayer();
    player.apply({ command: "scrub", playheadMs: 10_000 });
    player.apply({ command: "play" });
    assertEqual(player.state().phase, "paused", "there is nothing left to play, so play holds");
  });

  test("uvrscope.player.scrub-clamps-and-preserves-the-phase", () => {
    const player = freshPlayer();
    assertEqual(player.apply({ command: "scrub", playheadMs: -50 }).playheadMs, 0, "scrub below zero clamps up");
    assertEqual(player.apply({ command: "scrub", playheadMs: 99_999 }).playheadMs, 10_000, "scrub past the end clamps down");
    assertThrows(() => player.apply({ command: "scrub", playheadMs: Number.NaN }), "a non-finite scrub is refused");

    const second = freshPlayer();
    second.apply({ command: "play" });
    second.apply({ command: "scrub", playheadMs: 123 });
    assertEqual(second.state().phase, "playing", "scrubbing does not change the phase");
    assertEqual(second.state().playheadMs, 123, "the scrub lands");
  });

  test("uvrscope.player.seed-commit-resets-to-zero-and-pauses", () => {
    const player = freshPlayer();
    player.apply({ command: "play" });
    player.advance(1_000);
    player.apply({ command: "seed", seed: "another-seed" });
    assertEqual(player.state().playheadMs, 0, "a seed commit rewinds to t=0");
    assertEqual(player.state().phase, "paused", "a seed commit pauses; nothing auto-starts");
    assertThrows(() => player.apply(/** @type {any} */ ({ command: "seed", seed: 42 })), "a non-string seed is refused");
  });

  test("uvrscope.player.refill-fires-at-eighty-percent-and-never-twice", () => {
    const player = freshPlayer();
    assertEqual(player.takeRefill(), null, "no refill below the threshold");
    player.apply({ command: "play" });
    player.advance(7_999);
    assertEqual(player.takeRefill(), null, "still below the threshold");
    player.advance(1);
    assertEqual(player.takeRefill(), 1, "at exactly 80 % the buffer asks for slab one");
    assertEqual(player.takeRefill(), null, "the request is not repeated while it is in flight");
    player.noteRefill({ eventTimes: [10_100, 10_200], bufferMs: 20_000 });
    assertEqual(player.state().nextIndex, 2, "the arrived slab advances the next index");
    player.advance(8_000);
    assertEqual(player.takeRefill(), 2, "at 80 % of the grown window it asks for slab two");
    player.noteExhausted();
    assertEqual(player.state().exhausted, true, "a refusal marks the buffer exhausted");
    assertEqual(player.takeRefill(), null, "an exhausted buffer never asks again");
  });

  test("uvrscope.player.events-are-validated-on-dispatch-and-on-handling", () => {
    const target = new EventTarget();

    let reached = 0;
    /** @type {unknown} */
    let seenDetail = null;
    const unsubscribe = subscribePlayerEvent(target, "uvrscope:command", (detail) => {
      reached += 1;
      seenDetail = detail;
    });

    assertThrows(
      () => publishPlayerEvent(target, "uvrscope:command", /** @type {any} */ ({ command: "reboot" })),
      "an invalid detail is refused before dispatch",
    );
    assertEqual(reached, 0, "nothing reached the handler through the refused dispatch");

    publishPlayerEvent(target, "uvrscope:command", { command: "pause" });
    assertEqual(reached, 1, "a valid detail reaches the handler");
    assertEqual(/** @type {{ command: string }} */ (seenDetail)?.command, "pause", "the handler receives the detail");

    const message = assertThrows(
      () => deliverPlayerEvent(
        "uvrscope:playhead",
        /** @type {any} */ ({ playheadMs: "soon" }),
        () => {
          reached += 1;
        },
      ),
      "handling re-validates and fails closed",
    );
    assert(/playheadMs/.test(message), `the handling refusal names the field, got: ${message}`);

    unsubscribe();
    publishPlayerEvent(target, "uvrscope:command", { command: "step" });
    assertEqual(reached, 1, "unsubscribe detaches the listener");
  });

  test("uvrscope.player.play-advances-by-elapsed-time-not-by-events", () => {
    const frames = [16.7, 16.7, 16.7, 16.7];
    // Two tapes: one with NO event times, one densely packed. The
    // two-clock law: the playhead is elapsed play time through the
    // pacing, never gated or stepped by where events sit.
    const eventless = createPlayer({ eventTimes: [], bufferMs: 100_000 });
    eventless.apply({ command: "play" });
    const dense = createPlayer({ eventTimes: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14], bufferMs: 100_000 });
    dense.apply({ command: "play" });

    let expected = 0;
    for (const wall of frames) {
      const step = playheadStep(wall, 1);
      expected += step;
      eventless.advance(wall * pacingRatio());
      dense.advance(wall * pacingRatio());
    }
    assertEqual(eventless.state().playheadMs, expected, "the playhead is the elapsed sweep through the pacing, exactly");
    assertEqual(dense.state().playheadMs, expected, "dense events neither step nor slow the sweep");
    assert(
      Math.abs(dense.state().playheadMs - eventless.state().playheadMs) < 1e-12,
      "event density cannot move the clock",
    );
  });

  test("uvrscope.player.pause-freezes-the-flight-fraction-exactly", () => {
    const tape = flightTape();
    const player = createPlayer({ eventTimes: [20], bufferMs: 10_000 });
    player.apply({ command: "play" });
    // 36 ordinary frames of 500 play-ms at the measured 1/100x sweep
    // ~180 logical ms — inside the flight window (20 → 520), mid-air.
    let expectedMid = 0;
    for (let frame = 0; frame < 36; frame += 1) {
      expectedMid += playheadStep(500, 1);
      player.advance(pacedWallMs(500));
    }
    const mid = player.state().playheadMs;
    assertEqual(mid, expectedMid, "the sweep landed where the elapsed law says");
    assert(mid > 20 && mid < 520, `the frozen playhead sits inside the flight window, got ${String(mid)}`);

    const inFlight = fold(tape, mid).flights[0];
    assert(inFlight !== undefined, "the flight is mid-air at the frozen playhead");
    assertEqual(
      inFlight.fraction,
      (mid - 20) / 500,
      "the marker's fraction is exactly the frozen playhead's position in the window",
    );
    const bytesAtPause = JSON.stringify(fold(tape, mid));

    player.apply({ command: "pause" });
    assertEqual(player.state().playheadMs, mid, "pause itself moves nothing");
    player.advance(pacedWallMs(5_000));
    assertEqual(player.state().playheadMs, mid, "a paused player eats no elapsed time — the fraction holds");

    const frozen = fold(tape, player.state().playheadMs);
    assertEqual(
      JSON.stringify(frozen),
      bytesAtPause,
      "the frozen scene — the mid-air marker included — is byte-identical",
    );

    player.apply({ command: "play" });
    player.advance(pacedWallMs(20));
    assertEqual(
      player.state().playheadMs,
      mid + playheadStep(20, 1),
      "resume continues FROM the frozen fraction, never restarting the flight",
    );
  });

  test("uvrscope.player.speed-scales-pacing-duration-not-event-count", () => {
    const flightLogicalMs = 500;
    const at1 = flightWallMs(flightLogicalMs, 1);
    const at4 = flightWallMs(flightLogicalMs, 4);
    const atQuarter = flightWallMs(flightLogicalMs, 0.25);
    assert(at1 > 0, "a flight takes a real duration of play time");
    assertEqual(at4 * 4, at1, "durations DIVIDE by 4 at speed 4 (exact, power-of-two pacing)");
    assertEqual(atQuarter * 0.25, at1, "durations divide by 0.25 at speed 0.25, too");
    const atTenth = flightWallMs(flightLogicalMs, 0.1);
    assert(
      Math.abs(atTenth * 0.1 - at1) < 1e-9,
      "the tenth speed stretches duration tenfold (within float dust)",
    );
    assertEqual(
      playheadStep(16.7, 4),
      (playheadStep(16.7, 1) / 0.25),
      "the sweep's logical step scales exactly with the speed multiplier",
    );

    // Events never multiply: the STEP trajectory is byte-identical at
    // every speed — one step is one event time, speed or no speed.
    const steps = (/** @type {number} */ speed) => {
      const player = createPlayer({ eventTimes: [100, 200, 350], bufferMs: 10_000 });
      player.apply({ command: "speed", speed });
      const seen = [];
      for (let index = 0; index < 4; index += 1) {
        seen.push(player.apply({ command: "step" }).playheadMs);
      }
      return seen;
    };
    assertEqual(JSON.stringify(steps(4)), JSON.stringify(steps(1)), "speed 4 walks the same event trajectory");
    assertEqual(JSON.stringify(steps(0.1)), JSON.stringify(steps(1)), "speed 0.1 walks the same event trajectory");
  });

  test("uvrscope.player.pacing-reproduces-the-measured-cadence", () => {
    // The measured cadence of the original, `.tmp/report-pace.md` §2/§6:
    // the ratio is the UI's own readout ("1/100x") — one model-ms per
    // 100 wall-ms; a 10-15 model-ms flight takes 1.00-1.50 wall-s
    // (60-90 frames at the report's 60 fps reference); one round per
    // 50 model-ms is 5 wall-s ("tick space"); easing is exactly linear
    // — "no easing of any kind"; and the driving loop skips a model
    // advance when a frame gap exceeds 500 ms.
    assertEqual(PACING.pendingMeasurement, false, "the cadence is measured, not pending");
    assertEqual(pacingRatio(), 0.01, "the measured 1/100x ratio: one model-ms per 100 wall-ms");

    const near = (/** @type {number} */ actual, /** @type {number} */ expected, /** @type {string} */ what) => {
      assert(Math.abs(actual - expected) < 1e-9, `${what}: expected ${String(expected)}, got ${String(actual)}`);
    };
    near(flightWallMs(10), 1_000, "a 10 model-ms flight takes the measured 1.00 wall-s");
    near(flightWallMs(15), 1_500, "a 15 model-ms flight takes the measured 1.50 wall-s");
    near(flightWallMs(10, 4), 250, "speed 4 divides the flight's duration by 4");

    // At least the measured frame count: 60 frames at the reference
    // 60 fps for the measured 10 model-ms flight class.
    const frameMs = 1000 / PACING.framesPerSecond;
    assert(
      flightWallMs(10) + 1e-9 >= 60 * frameMs,
      `the flight must span at least the measured 60 frames at 60 fps, got ${String(flightWallMs(10) / frameMs)}`,
    );
    assertEqual(PACING.easing, "linear", "the measured easing: exactly linear, no easing of any kind");
    assertEqual(PACING.tickSpaceLogicalMs, 50, "the measured tick space: one round per 50 model-ms");
    near(
      PACING.tickSpaceLogicalMs / pacingRatio(),
      5_000,
      "the measured tick space: 50 model-ms is 5.00 wall-s at 1/100x",
    );
    assertEqual(PACING.frameGapGuardMs, 500, "the measured frame-gap guard: skip the advance past 500 ms");

    // Linearity the report measured (sub-pixel on the original): the
    // sweep doubles exactly when the play time doubles.
    assertEqual(playheadStep(200, 1), 2 * playheadStep(100, 1), "the sweep is linear in play time, exactly");
  });

  test("uvrscope.player.frame-gap-guard-skips-a-background-tab-gap", () => {
    // The measured source guard: a frame gap past 500 ms (a
    // background tab) advances NOTHING — no catch-up, no debt.
    assertEqual(pacedWallMs(600), 0, "a 600 ms gap advances no logical time");
    assertEqual(pacedWallMs(501), 0, "the guard bites past 500 ms");
    assertEqual(pacedWallMs(16.7), playheadStep(16.7, 1), "an ordinary frame is paced by the ratio alone");
    assertEqual(pacedWallMs(-5), 0, "a frame that ran backwards advances nothing");

    const guarded = createPlayer({ eventTimes: [], bufferMs: 10_000 });
    guarded.apply({ command: "play" });
    guarded.advance(pacedWallMs(600));
    assertEqual(guarded.state().playheadMs, 0, "the guarded gap leaves the playhead untouched");
    guarded.advance(pacedWallMs(100));
    assertEqual(guarded.state().playheadMs, playheadStep(100, 1), "the next honest frame resumes the sweep");
  });

}
