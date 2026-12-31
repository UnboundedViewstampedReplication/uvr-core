/**
 * The fold battery: the pure (tape, playhead) fold and its exhaustive
 * `_type` dictionary (`browser/web/uvrscope/fold.mjs`). Twelve variants,
 * one case each — a missing case is a type error proven with
 * `@ts-expect-error` and a runtime refusal that names the miss. The
 * roll-back row proves scrub and roll back are replay: byte-identical
 * scenes on every revisit. The boundary row scans the shipped front-end
 * files for forbidden imports. One row runs the fold over the REAL
 * committed fixture tape.
 */
import { test, assert, assertEqual, assertThrows } from "./harness.mjs";
import { hex32 } from "../web/bytes.mjs";
import { loadFixtureSlabs } from "./uvrscope-fixtures.mjs";
import { TAPE_EVENT_TYPES, DROP_GLYPH_HOLD_MS, dispatchTapeEvent, fold } from "../web/uvrscope/fold.mjs";

const N1 = hex32(1);
const N2 = hex32(2);
const N3 = hex32(3);

/** The frozen config block every synthetic slab carries. */
const CONFIG = Object.freeze({
  slab_ms: 10_000,
  replica_count: 3,
  tick_mean_ms: 100,
  tick_jitter_ms: 25,
  primary_timeout_ticks: 25,
  latency_base_ms: 12,
  latency_jitter_ms: 6,
  client_interval_ms: 500,
});

/**
 * Builds one synthetic slab around events: contract-shaped input for
 * the fold (the transport perimeter is what validates JTD; the fold
 * consumes already-valid tape).
 *
 * @param {Array<{ _type: string, at: number, seq: number } & Record<string, unknown>>} events
 * @returns {import("../web/tape/generator.mjs").TapeSlab}
 */
function syntheticTape(events) {
  return /** @type {import("../web/tape/generator.mjs").TapeSlab} */ ({
    _type: "slab",
    run_id: "synthetic",
    index: 0,
    from: 0,
    to: 10_000,
    first_seq: 0,
    last_seq: events.length - 1,
    seed: "synthetic",
    seed_hash: "0000000000000000",
    topology: {
      members: [
        { system: N1, node: N1, weight: 1 },
        { system: N2, node: N2, weight: 1 },
        { system: N3, node: N3, weight: 1 },
      ],
    },
    config: CONFIG,
    events,
  });
}

/** One event of every one of the twelve variants, in time order. */
function twelveVariants() {
  return [
    { _type: "membership", at: 0, seq: 0, members: [
      { system: N1, node: N1, weight: 1 },
      { system: N2, node: N2, weight: 1 },
      { system: N3, node: N3, weight: 1 },
    ] },
    { _type: "tick", at: 10, seq: 1, host: N1, next_due: 110 },
    { _type: "client", at: 50, seq: 2, msb: "1", lsb: "1", verb: "write" },
    { _type: "msg_send", at: 20, seq: 3, id: 1, from: N1, to: N2, sent: 20, arrive: 120, bytes: 29 },
    { _type: "msg_drop", at: 30, seq: 4, id: 2, from: N2, to: N3, bytes: 29 },
    { _type: "log_write", at: 60, seq: 5, host: N1, slot: 1, era: 1, view: 3, msb: "1", lsb: "1" },
    { _type: "journal_write", at: 61, seq: 6, host: N1, bytes: 64 },
    { _type: "frontier", at: 70, seq: 7, host: N1, era: 1, view: 3, retained_era: 1, retained_view: 3,
      status: 0, faulted: false, is_primary: true, primary: N1,
      accepted: "1", committed: "1", applied: "1", checkpoint: "0", revision: "1" },
    { _type: "commit", at: 75, seq: 8, host: N1, view: 3, committed: "1" },
    { _type: "refuse", at: 80, seq: 9, host: N2, input: 7, reason: "boom" },
    { _type: "fault", at: 90, seq: 10, host: N3, action: "trap" },
    { _type: "msg_recv", at: 120, seq: 11, id: 1, from: N1, to: N2, outcome: "answered" },
  ];
}

/** The twelve-event tape, ready for `fold`. */
function twelveTape() {
  return [syntheticTape(/** @type {any} */ (twelveVariants()))];
}

/**
 * The roster's scene server by node, or undefined.
 *
 * @param {import("../web/uvrscope/fold.mjs").Scene} scene
 * @param {string} node
 * @returns {import("../web/uvrscope/fold.mjs").SceneServer | undefined}
 */
function serverByNode(scene, node) {
  return scene.servers.find((entry) => entry.node === node);
}

/**
 * Registers this battery's tests with the shared harness.
 *
 * @returns {void}
 */
export function registerUvrscopeFoldTests() {
  test("uvrscope.fold-dictionary-is-exhaustive-over-twelve-variants", () => {
    assertEqual(TAPE_EVENT_TYPES.length, 12, "the closed set is the schema's twelve variants");
    assert(Object.isFrozen(TAPE_EVENT_TYPES), "the closed set is frozen");

    const faultEvent = { _type: "fault", at: 90, seq: 10, host: N3, action: "trap" };
    /** @type {import("../web/uvrscope/fold.mjs").TapeEventHandlers} */
    const full = {
      membership: () => {},
      tick: () => {},
      client: () => {},
      msg_send: () => {},
      msg_drop: () => {},
      msg_recv: () => {},
      log_write: () => {},
      journal_write: () => {},
      frontier: () => {},
      commit: () => {},
      refuse: () => {},
      fault: () => {},
    };
    dispatchTapeEvent(/** @type {any} */ (faultEvent), full);

    /** A dictionary missing exactly one case: eleven of twelve. */
    const partial = {
      membership: () => {},
      tick: () => {},
      client: () => {},
      msg_send: () => {},
      msg_drop: () => {},
      msg_recv: () => {},
      log_write: () => {},
      journal_write: () => {},
      frontier: () => {},
      commit: () => {},
      refuse: () => {},
      // fault is deliberately absent.
    };
    // @ts-expect-error a dictionary missing `fault` is not a TapeEventHandlers — this line is the compile-time exhaustiveness proof; if the error ever stops appearing, tsc rejects this directive.
    const missingCase = () => dispatchTapeEvent(/** @type {any} */ (faultEvent), partial);
    const message = assertThrows(missingCase, "the missing case is refused at runtime too");
    assert(/fault/.test(message), `the refusal names the missing case, got: ${message}`);
  });

  test("uvrscope.fold-unknown-type-fails-closed-and-names", () => {
    const tape = [syntheticTape(/** @type {any} */ ([
      { _type: "membership", at: 0, seq: 0, members: [{ system: N1, node: N1, weight: 1 }] },
      { _type: "teleported", at: 5, seq: 1 },
    ]))];
    const message = assertThrows(() => fold(tape, 100), "an unknown _type is refused");
    assert(/teleported/.test(message), `the refusal names the unknown type, got: ${message}`);
  });

  test("uvrscope.fold-every-variant-transitions-the-scene", () => {
    const tape = twelveTape();
    const mid = fold(tape, 100);
    assertEqual(mid.roster.length, 3, "membership fixes the roster");
    assertEqual(mid.servers.length, 3, "the roster renders as servers");
    const n1 = serverByNode(mid, N1);
    if (n1 === undefined) {
      throw new Error("n1 is not in the scene");
    }
    assertEqual(n1.role, "primary", "frontier is_primary sets the role");
    assertEqual(n1.view, 3, "frontier view lands on the server");
    assertEqual(n1.era, 1, "frontier era lands on the server");
    assertEqual(n1.committed, 1, "the frontier's decimal committed parses");
    assertEqual(n1.tick?.nextDue, 110, "tick stamps the next due");
    assertEqual(n1.tick?.leadMs, 10, "the tick lead is next_due minus the playhead");
    assertEqual(n1.journal.writes, 1, "journal_write counts the write");
    assertEqual(n1.journal.bytes, 64, "journal_write counts the bytes");
    assertEqual(n1.cells.length, 1, "log_write stamps a cell");
    assertEqual(n1.cells[0]?.view, 3, "the cell carries its stamped view");
    assertEqual(n1.cells[0]?.committed, true, "the commit point marks the cell committed");
    assertEqual(n1.lastCommit?.committed, 1, "commit lands on the server");
    const n2 = serverByNode(mid, N2);
    if (n2 === undefined) {
      throw new Error("n2 is not in the scene");
    }
    assertEqual(n2.refusal?.reason, "boom", "refuse lands on the server with its reason");
    assertEqual(mid.flights.length, 1, "the sent flight is in the air at 100");
    assertEqual(mid.flights[0]?.id, 1, "the flight carries its correlation id");
    assertEqual(mid.drops.length, 1, "the drop is held in view inside its window");
    assertEqual(mid.lastClient?.verb, "write", "client lands as the last client fact");
    assertEqual(mid.clientCount, 1, "client counts the arrivals");
    assertEqual(mid.tickWindowMs, 2500, "the window is the timeout conversion");

    const late = fold(tape, 10_000);
    assertEqual(late.flights.length, 0, "the flight has landed by 10 000");
    assertEqual(late.recv.answered, 1, "msg_recv records its outcome");
    assertEqual(late.recv.ignored, 0, "only the outcomes that happened count");
    assertEqual(late.drops.length, 0, "the drop leaves the view after the timeout window");
    assertEqual(DROP_GLYPH_HOLD_MS, 2500, "the drop's hold window is named");
    const n3 = serverByNode(late, N3);
    if (n3 === undefined) {
      throw new Error("n3 is not in the scene");
    }
    assertEqual(n3.fault?.action, "trap", "fault lands on the server with its action");
  });

  test("uvrscope.fold-is-pure-frozen-and-never-mutates-the-tape", () => {
    const tape = twelveTape();
    const before = JSON.stringify(tape);
    const first = fold(tape, 70);
    const second = fold(tape, 70);
    assertEqual(JSON.stringify(first), JSON.stringify(second), "same tape and playhead, same bytes");
    assert(Object.isFrozen(first), "the scene is frozen");
    assert(Object.isFrozen(first.servers), "the server list is frozen");
    assert(Object.isFrozen(first.servers[0]), "each server is frozen");
    assert(Object.isFrozen(first.flights), "the flight list is frozen");
    assertEqual(JSON.stringify(tape), before, "the tape is byte-identical after the fold");
  });

  test("uvrscope.fold-roll-back-reproduces-the-earlier-scene-bytes", () => {
    const tape = twelveTape();
    /** @type {Record<string, string>} */
    const seen = {};
    for (const playhead of [0, 20, 70, 100, 120, 10_000]) {
      seen[String(playhead)] = JSON.stringify(fold(tape, playhead));
    }
    for (const playhead of [10_000, 120, 100, 70, 20, 0, 100, 0]) {
      assertEqual(
        JSON.stringify(fold(tape, playhead)),
        seen[String(playhead)],
        `scrub back to ${String(playhead)} reproduces the earlier scene byte for byte`,
      );
    }
  });

  test("uvrscope.fold-front-end-modules-import-no-backend-machinery", async () => {
    const shipped = [
      "../web/uvrscope/geometry.mjs",
      "../web/uvrscope/fold.mjs",
      "../web/uvrscope/renderer.mjs",
      "../web/uvrscope/player.mjs",
      "../web/uvrscope/transport.mjs",
      "../web/uvrscope/page.mjs",
    ];
    const forbidden = [
      "/web/middle.mjs",
      "/web/seam.mjs",
      "/web/replica.mjs",
      "/web/marshaller.mjs",
      "/web/main.mjs",
      "/web/run-clock.mjs",
      "/web/tape/generator.mjs",
      "/web/tape/backend.mjs",
      "/web/tape/worker.mjs",
    ];
    for (const file of shipped) {
      const response = await fetch(new URL(file, import.meta.url));
      assert(response.ok, `${file} is missing`);
      const source = await response.text();
      const specifiers = [...source.matchAll(/from\s+"([^"]+)"/g)].map((match) => match[1] ?? "");
      for (const specifier of specifiers) {
        const resolved = new URL(specifier, `file:///site/web/uvrscope/${file.split("/").pop() ?? ""}`).pathname;
        for (const suffix of forbidden) {
          assert(
            !resolved.endsWith(suffix),
            `${file} imports ${specifier} — the front end renders the tape only`,
          );
        }
      }
    }
  });

  test("uvrscope.fold-renders-the-real-fixture-tape", async () => {
    const slabs = await loadFixtureSlabs();
    assertEqual(slabs.length, 3, "three consecutive slabs are committed");
    assertEqual(slabs[0]?.from, 0, "the fixture starts at logical zero");
    assertEqual(slabs[2]?.to, 30_000, "three default slabs cover 30 000 logical ms");
    assertEqual(slabs[1]?.first_seq, (slabs[0]?.last_seq ?? -1) + 1, "the seam continues seq without a reboot");

    const scene = fold(slabs, 15_000);
    assertEqual(scene.window.from, 0, "the buffered window opens at zero");
    assertEqual(scene.window.to, 30_000, "the buffered window closes at the last slab's to");
    assertEqual(scene.servers.length, 3, "the real roster renders as three servers");
    assertEqual(scene.servers[0]?.label, "n1", "the label law reads n1");
    assertEqual(scene.tickWindowMs, 2500, "the real config converts to the 2500 ms window");
    assert(scene.lastClient !== null, "the gentle client has already arrived by 15 000");
    assert(scene.recv.answered + scene.recv.ignored > 0, "receives have happened");
    const withRefusal = scene.servers.filter((entry) => entry.refusal !== null);
    assert(withRefusal.length > 0, "a refusal is on record");
    const withCells = scene.servers.filter((entry) => entry.cells.length > 0);
    assert(withCells.length > 0, "log writes have stamped cells");
    const withTick = scene.servers.filter((entry) => entry.tick !== null);
    assert(withTick.length > 0, "the re-cut fixture carries live tick facts for the arc");

    let flightHead = -1;
    for (let playhead = 100; playhead <= 30_000; playhead += 100) {
      if (fold(slabs, playhead).flights.length > 0) {
        flightHead = playhead;
        break;
      }
      if (playhead === 30_000 && flightHead < 0) {
        throw new Error("no playhead in the fixture shows a flight in the air");
      }
    }
    assert(flightHead > 0, "some playhead in the real tape shows a message in flight");
  });

}
