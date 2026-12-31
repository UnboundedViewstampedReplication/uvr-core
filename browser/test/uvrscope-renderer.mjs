/**
 * The renderer battery: the pure render plan and the status words
 * (`browser/web/uvrscope/renderer.mjs`). Determinism and JSON-safety,
 * the replay-equality row (scrub back and forth yields byte-identical
 * scenes), the tick-lead arc with its window spoken in words, and
 * status that never rests on colour alone. The DOM application itself
 * is the browser lane's row at the merge; here the plan is the
 * observable.
 */
import { test, assert, assertEqual } from "./harness.mjs";
import { hex32 } from "../web/bytes.mjs";
import { loadFixtureSlabs } from "./uvrscope-fixtures.mjs";
import { fold } from "../web/uvrscope/fold.mjs";
import { renderPlan, statusText } from "../web/uvrscope/renderer.mjs";

const N1 = hex32(1);
const N2 = hex32(2);
const N3 = hex32(3);

/**
 * A small synthetic tape: primary n1 with a live tick lead, a fault on
 * n3, a refusal on n2, and one mid-flight message.
 *
 * @returns {import("../web/tape/generator.mjs").TapeSlab[]}
 */
function syntheticTape() {
  const members = [
    { system: N1, node: N1, weight: 1 },
    { system: N2, node: N2, weight: 1 },
    { system: N3, node: N3, weight: 1 },
  ];
  return [/** @type {import("../web/tape/generator.mjs").TapeSlab} */ ({
    _type: "slab",
    run_id: "synthetic",
    index: 0,
    from: 0,
    to: 10_000,
    first_seq: 0,
    last_seq: 7,
    seed: "synthetic",
    seed_hash: "0000000000000000",
    topology: { members },
    config: {
      slab_ms: 10_000,
      replica_count: 3,
      tick_mean_ms: 100,
      tick_jitter_ms: 25,
      primary_timeout_ticks: 25,
      latency_base_ms: 12,
      latency_jitter_ms: 6,
      client_interval_ms: 500,
    },
    events: /** @type {any} */ ([
      { _type: "membership", at: 0, seq: 0, members },
      { _type: "tick", at: 10, seq: 1, host: N1, next_due: 1_260 },
      { _type: "tick", at: 15, seq: 8, host: N2, next_due: 700 },
      { _type: "tick", at: 25, seq: 9, host: N3, next_due: 980 },
      { _type: "msg_send", at: 20, seq: 2, id: 1, from: N2, to: N3, sent: 20, arrive: 500, bytes: 29 },
      { _type: "msg_drop", at: 250, seq: 3, id: 2, from: N1, to: N2, bytes: 29 },
      { _type: "frontier", at: 30, seq: 4, host: N1, era: 1, view: 2, retained_era: 1, retained_view: 2,
        status: 0, faulted: false, is_primary: true, primary: N1,
        accepted: "4", committed: "3", applied: "2", checkpoint: "1", revision: "1" },
      { _type: "fault", at: 300, seq: 5, host: N3, action: "panic" },
      { _type: "refuse", at: 310, seq: 6, host: N2, input: 2, reason: "NotPrimary" },
      { _type: "client", at: 400, seq: 7, msb: "1", lsb: "9", verb: "write" },
    ]),
  })];
}

/**
 * Registers this battery's tests with the shared harness.
 *
 * @returns {void}
 */
export function registerUvrscopeRendererTests() {
  test("uvrscope.renderer.plan-is-deterministic-and-json-safe", () => {
    const scene = fold(syntheticTape(), 400);
    const first = renderPlan(scene, { paused: true });
    const second = renderPlan(scene, { paused: true });
    assertEqual(JSON.stringify(first), JSON.stringify(second), "the same scene plans the same bytes");
    assert(Object.isFrozen(first), "the plan is frozen");
    const roundTrip = JSON.parse(JSON.stringify(first));
    assertEqual(JSON.stringify(roundTrip), JSON.stringify(first), "the plan survives a JSON round trip byte for byte");
  });

  test("uvrscope.renderer.scrub-back-yields-byte-identical-scenes", async () => {
    const slabs = await loadFixtureSlabs();
    /** @type {Record<string, string>} */
    const seen = {};
    const sweep = [0, 6_000, 15_000, 24_000, 30_000, 15_000, 6_000, 0];
    for (const playhead of sweep) {
      const key = String(playhead);
      const bytes = JSON.stringify(renderPlan(fold(slabs, playhead), { paused: false }));
      if (seen[key] === undefined) {
        seen[key] = bytes;
      } else {
        assertEqual(bytes, seen[key], `scrub back to ${key} yields byte-identical scene bytes`);
      }
    }
    assert(Object.keys(seen).length === 5, "the sweep visited five distinct playheads");
  });

  test("uvrscope.renderer.tick-arc-is-live-on-the-real-fixture", async () => {
    const slabs = await loadFixtureSlabs();
    const plan = renderPlan(fold(slabs, 15_000), { paused: false });
    const armed = plan.servers.filter((server) => server.arc !== null);
    assert(armed.length > 0, "the re-cut fixture arms the tick-lead arc on real tape");
    const words = armed[0]?.arcWords ?? "";
    assert(
      /window/.test(words) && /2500 ms/.test(words),
      `the live arc speaks its window, got: ${words}`,
    );
  });

  test("uvrscope.renderer.tick-lead-arc-is-drawn-with-its-window-in-words", () => {
    const scene = fold(syntheticTape(), 400);
    const plan = renderPlan(scene, { paused: false });
    const primary = plan.servers.find((server) => server.label.startsWith("n1"));
    if (primary === undefined) {
      throw new Error("n1 is not in the plan");
    }
    assert(primary.arc !== null && primary.arc.includes("A"), "the tick-lead arc is drawn as a path");
    assert(
      primary.arcWords.includes("window") && primary.arcWords.includes("2500 ms"),
      `the arc's window is spoken in words, got: ${primary.arcWords}`,
    );
    const status = statusText(scene, { paused: true });
    assert(/window 2500 ms/.test(status), `the status speaks the window, got: ${status}`);
    assert(/lead \d+ ms/.test(status), `the status speaks the remaining lead, got: ${status}`);
  });

  test("uvrscope.renderer.spoken-lead-words-are-bounded-not-float-noise", () => {
    // The T0 ring critique: a paced playhead gives the lead a long
    // fractional residue ("89.91299999999998 ms") — spoken words must
    // read clean at a glance: at most three decimals, consistent ms
    // units, RaftScope-shaped.
    const fractional = 1_170.0870000000003;
    const scene = fold(syntheticTape(), fractional);
    const plan = renderPlan(scene, { paused: true });
    const n1 = plan.servers.find((server) => server.label.startsWith("n1"));
    if (n1 === undefined) {
      throw new Error("n1 is not in the plan");
    }
    assert(n1.arcWords.length > 0, "n1 speaks its lead words");
    assert(
      !/\d+\.\d{4,}/.test(n1.arcWords),
      `the arc's words carry no float residue, got: ${n1.arcWords}`,
    );
    assert(
      !/\d+\.\d{4,}/.test(plan.status),
      `the status line carries no float residue, got: ${plan.status}`,
    );
    for (const token of n1.arcWords.match(/\d+(?:\.\d+)?/g) ?? []) {
      const decimals = token.split(".")[1]?.length ?? 0;
      assert(decimals <= 3, `every spoken number is bounded to 3 decimals: ${token}`);
    }
    assert(/lead .+ ms · window .+ ms/.test(n1.arcWords), `the sentence keeps its shape, got: ${n1.arcWords}`);
    assert(/lead .+ ms of window .+ ms/.test(plan.status), `the status keeps its shape, got: ${plan.status.slice(0, 120)}`);
  });

  test("uvrscope.renderer.lead-words-never-collide-with-the-labels", () => {
    // The T0 ring critique: at the ring's bottom the lower servers'
    // lead sentences collided with the follower labels. The plan now
    // carries an explicit note anchor — below the circle, pushed clear
    // of the label band, clamped inside the canvas for any window
    // value's sentence width.
    const plan = renderPlan(fold(syntheticTape(), 400), { paused: true });
    assertEqual(plan.servers.length, 3, "the real roster's three servers");
    for (const server of plan.servers) {
      assert(
        typeof server.arcNoteX === "number" && typeof server.arcNoteY === "number",
        `${server.label}: the plan carries the lead-words anchor`,
      );
      if (server.arcWords === "") {
        continue;
      }
      // Labels sit on the central baseline (font 14) and the note on
      // its own central baseline (font 11): disjoint bands need the
      // anchors at least 16 px apart wherever the horizontal spans
      // could overlap — asserted unconditionally for the real roster.
      const separation = Math.abs(server.arcNoteY - server.labelY);
      assert(
        separation >= 16,
        `${server.label}: the lead words stand clear of the label band (|Δy| = ${String(separation)})`,
      );
      assert(
        server.arcNoteX >= 104 && server.arcNoteX <= 745 - 104,
        `${server.label}: the lead-words anchor is clamped inside the canvas, got x = ${String(server.arcNoteX)}`,
      );
      assert(
        server.arcNoteY - server.cy >= server.r,
        `${server.label}: the lead words sit outside the server circle`,
      );
    }
  });

  test("uvrscope.renderer.status-carries-words-not-colour-alone", () => {
    const scene = fold(syntheticTape(), 400);
    const plan = renderPlan(scene, { paused: true });
    const labels = plan.servers.map((server) => server.label).join(" | ");
    assert(/n1 primary/.test(labels), `the primary is named in words, got: ${labels}`);
    assert(/n2 follower/.test(labels), `followers are named in words, got: ${labels}`);
    assert(/faulted/.test(labels), `the fault on n3 is named in words, got: ${labels}`);
    const n2 = plan.servers.find((server) => server.label.startsWith("n2"));
    assert(n2 !== undefined && n2.ring === "single", "only the primary double-rings");
    const n1 = plan.servers.find((server) => server.label.startsWith("n1"));
    assert(n1 !== undefined && n1.ring === "double", "the primary carries the double ring");
    const status = statusText(scene, { paused: true });
    assert(/paused/.test(status), `the phase is spoken, got: ${status}`);
    assert(/playhead 0\.400 s/.test(status), `the playhead is spoken in seconds, got: ${status}`);
    assert(/NotPrimary/.test(status), `the refusal reason is spoken, got: ${status}`);
    assert(/client write/.test(status), `the last client fact is spoken, got: ${status}`);
    const dropped = plan.messages.find((message) => message.dropped);
    assert(dropped !== undefined, "the drop is planned as its own glyph, not a hue");
  });

}
