/**
 * The player battery: the state machine, the refill law and the closed
 * event alphabet (`browser/web/uvrscope/player.mjs`).
 */
import { test, assert, assertEqual, assertThrows } from "./harness.mjs";
import {
  PLAYER_COMMANDS,
  PLAYER_SPEEDS,
  REFILL_THRESHOLD,
  createPlayer,
  validatePlayerEvent,
  publishPlayerEvent,
  subscribePlayerEvent,
  deliverPlayerEvent,
} from "../web/uvrscope/player.mjs";

/** A ten-thousand-display-ms plan with three distinct beats and an explicit identity tape axis. */
function freshPlayer() {
  return createPlayer({ beats: [100, 200, 350], end: 10_000, tapeAt: (videoMs) => videoMs, tapeEnd: 10_000 });
}

/** Registers this battery's tests with the shared harness. */
export function registerUvrscopePlayerTests() {
  test("uvrscope.player.alphabet-and-speeds-are-closed-sets", () => {
    assertEqual(PLAYER_COMMANDS.length, 6, "six commands, no magic strings");
    assert(Object.isFrozen(PLAYER_COMMANDS), "the command set is frozen");
    assertEqual(PLAYER_SPEEDS.length, 3, "three fixed original-Raft speeds");
    assertEqual(PLAYER_SPEEDS.join(","), "1,2,4", "the fixed speed set is exactly 1, 2 and 4");
    assertEqual(REFILL_THRESHOLD, 0.8, "the refill threshold is the standing 80 %");
    assert(validatePlayerEvent({ command: "teleport" }).length > 0, "an unknown command is refused by the validator");
    assert(validatePlayerEvent({ command: "speed", speed: 3 }).length > 0, "a speed outside the closed set is refused by the validator");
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
    assertEqual(state.speed, 1, "the default speed is 1x");
    assert(Object.isFrozen(state), "the state snapshot is frozen");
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
    player.noteRefill({ beats: [10_100, 10_200], end: 20_000, tapeAt: (videoMs) => videoMs, tapeEnd: 20_000 });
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
        /** @type {any} */ ({ videoMs: "soon" }),
        () => {
          reached += 1;
        },
      ),
      "handling re-validates and fails closed",
    );
    assert(/videoMs/.test(message), `the handling refusal names the field, got: ${message}`);

    unsubscribe();
    publishPlayerEvent(target, "uvrscope:command", { command: "step" });
    assertEqual(reached, 1, "unsubscribe detaches the listener");
  });




}
