/**
 * The player battery: the state machine, the refill law and the closed
 * event alphabet (`browser/web/uvrscope/player.mjs`). Quiet load, step
 * as one event time, speed that never moves the playhead, the hold at
 * the buffer's end, the 80 % refill trigger, and events validated on
 * dispatch AND on handling.
 */
import { test, assert, assertEqual, assertThrows } from "./harness.mjs";
import {
  PLAYER_COMMANDS,
  PLAYER_SPEEDS,
  REFILL_THRESHOLD,
  createPlayer,
  reducePlayerState,
  validatePlayerEvent,
  publishPlayerEvent,
  subscribePlayerEvent,
  deliverPlayerEvent,
} from "../web/uvrscope/player.mjs";

/** A ten-second buffer with four distinct event times. */
function freshPlayer() {
  return createPlayer({ eventTimes: [100, 200, 350], bufferMs: 10_000 });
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

}
