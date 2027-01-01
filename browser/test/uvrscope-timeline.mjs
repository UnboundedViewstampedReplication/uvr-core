/**
 * The timeline conformance battery: the front end as a TIMELINE
 * consumer (design v2 `.tmp/report-design-timeline.md` — sections 1.2,
 * 2, 3, 5, 6). Against the REAL generated barrel (re-exported by
 * `web/uvrscope/timeline-contract.mjs`; the local fictional copy is
 * gone from the import graph) and the committed timeline fixture —
 * cut from the default tape through the REAL wasm transform, so the
 * front end runs and tests WITHOUT the backend.
 *
 * Red-first rows: upsert identity preserved across rows, every
 * intermediate fraction hit by the lerp, step consumes exactly one
 * FACT row (ticks never), pause freezes a move mid-keys, scrub
 * revisits byte-identically, the splice keeps the prefix, and the
 * Q6 flicker latches stay dead.
 */
import { test, assert, assertEqual, assertThrows } from "./harness.mjs";
import {
  TIMELINE_ROW_TYPES,
  TIMELINE_DRAW_KINDS,
  validateTimelineRow,
  readTimelineBlocks,
  factRowTimes,
} from "../web/uvrscope/timeline-contract.mjs";
import { createFixtureTransform, createTimelineTransform, assertAbiVersion } from "../web/uvrscope/transform-seam.mjs";
import {
  createRowResolver,
  resolveDisplay,
  displayBytes,
  dispatchRow,
  lerpKeys,
} from "../web/uvrscope/renderer.mjs";
import { createPlayer, pacedWallMs } from "../web/uvrscope/player.mjs";
import { loadFixtureSlabs } from "./uvrscope-fixtures.mjs";

/** The committed fixture's bytes' SHA-256 — pinned from the cut. */
const FIXTURE_SHA256 = "9a66ce02f08d71d236b76249ec36c881528f7a72b7f766c38d10aeb28acdb9d2";

/**
 * The conformance goldens at DERIVED display playheads (first row
 * instant, mid-glide, first cell) — bytes pinned from the real
 * re-cut's observed output (re-pinned red-first on canonical drift).
 *
 * @type {[string, string, string]}
 */
const CONF_GOLDENS = [
  `[["server:1",{"subject":"server:1","draw":{"kind":"server","node":1,"label":"n1 primary","role":"primary","down":false,"view":0,"tint":0},"keys":null}],["server:2",{"subject":"server:2","draw":{"kind":"server","node":2,"label":"n2 follower","role":"follower","down":false,"view":0,"tint":0},"keys":null}],["server:3",{"subject":"server:3","draw":{"kind":"server","node":3,"label":"n3 follower","role":"follower","down":false,"view":0,"tint":0},"keys":null}],["ball:1",{"subject":"ball:1","draw":{"kind":"ball","from":1,"to":2},"keys":[{"at":0,"v":0},{"at":155,"v":1}]}],["ball:2",{"subject":"ball:2","draw":{"kind":"ball","from":1,"to":3},"keys":[{"at":0,"v":0},{"at":400,"v":1}]}],["lead:1",{"subject":"lead:1","draw":{"kind":"lead","node":1,"window":2500},"keys":[{"at":0,"v":0.0384},{"at":400,"v":0}]}],["lead:2",{"subject":"lead:2","draw":{"kind":"lead","node":2,"window":2500},"keys":[{"at":0,"v":0.0468},{"at":400,"v":0}]}],["lead:3",{"subject":"lead:3","draw":{"kind":"lead","node":3,"window":2500},"keys":[{"at":0,"v":0.0496},{"at":400,"v":0}]}]]`,
  `[["server:1",{"subject":"server:1","draw":{"kind":"server","node":1,"label":"n1 primary","role":"primary","down":false,"view":0,"tint":0},"keys":null}],["server:2",{"subject":"server:2","draw":{"kind":"server","node":2,"label":"n2 follower","role":"follower","down":false,"view":0,"tint":0},"keys":null}],["server:3",{"subject":"server:3","draw":{"kind":"server","node":3,"label":"n3 follower","role":"follower","down":false,"view":0,"tint":0},"keys":null}],["ball:2",{"subject":"ball:2","draw":{"kind":"ball","from":1,"to":3},"keys":[{"at":0,"v":0},{"at":400,"v":1}]}],["lead:1",{"subject":"lead:1","draw":{"kind":"lead","node":1,"window":2500},"keys":[{"at":0,"v":0.0384},{"at":400,"v":0}]}],["lead:2",{"subject":"lead:2","draw":{"kind":"lead","node":2,"window":2500},"keys":[{"at":0,"v":0.0468},{"at":400,"v":0}]}],["lead:3",{"subject":"lead:3","draw":{"kind":"lead","node":3,"window":2500},"keys":[{"at":0,"v":0.0496},{"at":400,"v":0}]}]]`,
  `[["server:1",{"subject":"server:1","draw":{"kind":"server","node":1,"label":"n1 primary","role":"primary","down":false,"view":0,"tint":0},"keys":null}],["server:2",{"subject":"server:2","draw":{"kind":"server","node":2,"label":"n2 follower","role":"follower","down":false,"view":0,"tint":0},"keys":null}],["server:3",{"subject":"server:3","draw":{"kind":"server","node":3,"label":"n3 follower","role":"follower","down":false,"view":0,"tint":0},"keys":null}],["lead:1",{"subject":"lead:1","draw":{"kind":"lead","node":1,"window":2500},"keys":[{"at":400,"v":0.0368},{"at":920,"v":0}]}],["lead:2",{"subject":"lead:2","draw":{"kind":"lead","node":2,"window":2500},"keys":[{"at":400,"v":0.0316},{"at":790,"v":0}]}],["lead:3",{"subject":"lead:3","draw":{"kind":"lead","node":3,"window":2500},"keys":[{"at":400,"v":0.0416},{"at":920,"v":0}]}],["words",{"subject":"words","draw":{"kind":"words","text":"playing · playhead 0.520 s of 0.000–11.960 s buffered · n1 primary view 0 era 1 · n2 follower view 0 era 1 · n3 follower view 0 era 1 · n1 lead 400 ms of window 520 ms · n2 lead 270 ms of window 390 ms · n3 lead 400 ms of window 520 ms"},"keys":null}],["ball:3",{"subject":"ball:3","draw":{"kind":"ball","from":1,"to":2},"keys":[{"at":520,"v":0},{"at":700,"v":1}]}],["cell:1:3",{"subject":"cell:1:3","draw":{"kind":"cell","node":1,"slot":3,"view":0,"tint":0,"committed":true,"applied":true},"keys":null}],["ball:6",{"subject":"ball:6","draw":{"kind":"ball","from":1,"to":2},"keys":[{"at":687,"v":0},{"at":894,"v":1}]}],["ball:7",{"subject":"ball:7","draw":{"kind":"ball","from":1,"to":3},"keys":[{"at":687,"v":0},{"at":778,"v":1}]}]]`
];

/** The worked example's rows, verbatim from design §2.1. */
const WORKED_BALL_PUT = {
  _type: "put", at: 5712, seq: 901, src_at: 5712, subject: "ball:41",
  draw: { kind: "ball", from: 1, to: 2 },
};
const WORKED_BALL_MOVE = {
  _type: "move", at: 5712, seq: 902, src_at: 5712, subject: "ball:41",
  keys: [{ at: 5712, v: 0 }, { at: 5719, v: 1 }],
};
const WORKED_TICK = { _type: "tick", at: 5715, seq: 903 };
const WORKED_BALL_TAKE = { _type: "take", at: 5719, seq: 904, src_at: 5719, subject: "ball:41" };
const WORKED_CELL_PUT = {
  _type: "put", at: 5720, seq: 905, src_at: 5720, subject: "cell:2:7",
  draw: { kind: "cell", node: 2, slot: 7, view: 1, tint: 1, committed: false, applied: false },
};

/**
 * Loads the committed timeline fixture through the local contract's
 * perimeter.
 *
 * @returns {Promise<Array<import("../web/uvrscope/timeline-contract.mjs").TimelineBlock>>}
 */
async function loadTimelineFixture() {
  const response = await fetch(new URL("../web/uvrscope/fixtures/timeline-fixture-uvr-default.json", import.meta.url));
  if (!response.ok) {
    throw new Error(
      `timeline fixture is missing — run \`bun browser/test/uvrscope-timeline-cut.mjs\` (HTTP ${String(response.status)})`,
    );
  }
  return readTimelineBlocks(await response.json());
}

/**
 * All rows of the fixture, in block order (the buffer's row stream).
 *
 * @param {Array<{ rows: unknown[] }>} blocks
 * @returns {import("../web/uvrscope/timeline-contract.mjs").TimelineRow[]}
 */
function flatRows(blocks) {
  return /** @type {any} */ (blocks.flatMap((block) => block.rows));
}

/**
 * Registers the timeline battery.
 *
 * @returns {void}
 */
export function registerUvrscopeTimelineTests() {
  test("uvrscope.timeline.fixture-bytes-are-pinned", async () => {
    const response = await fetch(new URL("../web/uvrscope/fixtures/timeline-fixture-uvr-default.json", import.meta.url));
    assert(response.ok, "the committed timeline fixture exists");
    const digest = await crypto.subtle.digest("SHA-256", await response.arrayBuffer());
    const hex = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
    assertEqual(hex, FIXTURE_SHA256, "the timeline fixture is byte-pinned");
  });

  test("uvrscope.timeline.worked-example-rows-validate-against-the-local-contract", () => {
    for (const row of [WORKED_BALL_PUT, WORKED_BALL_MOVE, WORKED_TICK, WORKED_BALL_TAKE, WORKED_CELL_PUT]) {
      assertEqual(validateTimelineRow(row).length, 0, `the worked row validates: ${row._type}`);
    }
    assertEqual(TIMELINE_ROW_TYPES.length, 4, "four row kinds: tick, put, take, move");
    assertEqual(TIMELINE_DRAW_KINDS.length, 6, "six draw kinds: server, lead, ball, drop, cell, words");
    assert(validateTimelineRow({ _type: "teleport", at: 1, seq: 1 }).length > 0, "an unknown row kind is refused");
    assert(
      validateTimelineRow({ ...WORKED_BALL_PUT, subject: 42 }).length > 0,
      "a wrong-typed subject is refused",
    );
    assert(
      validateTimelineRow({ ...WORKED_CELL_PUT, draw: { kind: "cell", node: "2", slot: 7, view: 1, tint: 1, committed: false, applied: false } }).length > 0,
      "a wrong-typed draw field is refused",
    );
    assert(
      validateTimelineRow({ _type: "tick", at: 1, seq: 1, effect: "x" }).length > 0,
      "tick rows are closed: no effect may ride on them (I4)",
    );
    assert(
      validateTimelineRow({ _type: "move", at: 1, seq: 1, subject: "ball:1", keys: [{ at: 5, v: Number.NaN }] }).length > 0,
      "a non-finite key value is refused",
    );
  });

  test("uvrscope.timeline.block-composition-names-the-bad-row", async () => {
    const blocks = await loadTimelineFixture();
    assert(blocks.length >= 2, "the fixture carries at least two blocks for the splice");
    const broken = {
      contract: "timeline/2",
      index: 9,
      logical_from: 0,
      logical_to: 10,
      display_from: 0,
      display_to: 10,
      first_seq: 0,
      last_seq: 1,
      rows: [{ _type: "put", at: 0, seq: 0 }, { _type: "tick", at: 1, seq: 1 }],
    };
    const message = assertThrows(() => readTimelineBlocks([broken]), "a put without a draw fails closed");
    assert(
      /block 0, row 0/.test(message),
      `the refusal names the block and row, got: ${message}`,
    );
    assertThrows(() => readTimelineBlocks("nope"), "a non-array fixture is refused");
    assertThrows(
      () => readTimelineBlocks([{ rows: [] }]),
      "a block missing its contract fields is refused",
    );
  });

  test("uvrscope.timeline.schedule-laws-monotone-unticked-and-faithful", async () => {
    const blocks = await loadTimelineFixture();
    // The crate's numbering law (lib.rs): rows are stably sorted by
    // display `at` INSIDE the block, and `seq` is contiguous and
    // BLOCK-LOCAL (0..len-1 — the seam reboots it). The global claim
    // across the whole stream: `at` never decreases.
    let previousAt = -1;
    let ticks = 0;
    for (const block of blocks) {
      for (const [index, row] of block.rows.entries()) {
        const typed = /** @type {{ _type: string, at: number, seq: number }} */ (row);
        assert(
          typed.at >= previousAt,
          `display at never decreases across the stream: ${JSON.stringify(typed)}`,
        );
        assertEqual(
          typed.seq,
          index,
          `seq is the block-local row index: ${JSON.stringify({ at: typed.at, seq: typed.seq })}`,
        );
        previousAt = typed.at;
        if (typed._type === "tick") {
          ticks += 1;
          assertEqual(
            Object.keys(typed).length,
            3,
            "a tick row carries ONLY _type, at and seq — no effect may ride (I4)",
          );
        }
      }
    }
    assert(ticks > 0, "the fixture carries UI ticks");
    const rows = flatRows(blocks);
    for (const block of blocks) {
      assertEqual(block.contract, "timeline/2", "every block carries the v3 contract word");
      for (const field of ["logical_from", "logical_to", "display_from", "display_to"]) {
        assert(
          typeof /** @type {any} */ (block)[field] === "number",
          `every block carries ${field} (R6 delta c)`,
        );
      }
      const first = block.rows[0];
      const last = block.rows[block.rows.length - 1];
      if (first !== undefined) {
        assertEqual(
          /** @type {{ seq: number }} */ (first).seq,
          block.first_seq,
          "first_seq is the block's first row's seq",
        );
      }
      if (last !== undefined) {
        assertEqual(
          /** @type {{ seq: number }} */ (last).seq,
          block.last_seq,
          "last_seq is the block's last row's seq",
        );
      }
    }
    const boundary = blocks[1];
    const previousLast = blocks[0];
    if (boundary !== undefined && previousLast !== undefined) {
      assertEqual(
        boundary.first_seq,
        0,
        "the seam reboots seq block-locally (the crate's numbering law)",
      );
      assertEqual(boundary.display_from, previousLast.display_to, "blocks are contiguous on the display axis");
      assertEqual(boundary.logical_from, previousLast.logical_to, "…and on the logical axis");
    }
    const words = rows.filter((row) => /** @type {{ _type: string }} */ (row)._type === "put"
      && /** @type {{ draw: { kind: string } }} */ (row).draw.kind === "words");
    assert(words.length > 0, "the fixture speaks words rows");
    for (const row of words) {
      const text = /** @type {{ draw: { text: string } }} */ (row).draw.text;
      assert(!/\d+\.\d{4,}/.test(text), `spoken words carry no float residue: ${text}`);
    }
  });

  test("uvrscope.timeline.real-warp-carries-the-worked-facts", async () => {
    // The worked example, RE-BASED onto the real warp: same facts,
    // warped coordinates. Fact fidelity (I3 prime): src_at names the
    // tape instant exactly; the motion is the flight's affine share
    // of its OWN glide beat — strictly positive, never past G = 400.
    const blocks = await loadTimelineFixture();
    const rows = flatRows(blocks);
    const tape = await loadFixtureSlabs();

    // The tape's own msg id 41 send and host-2 slot-7 log write.
    const send41 = tape
      .flatMap((slab) => slab.events)
      .find((event) => event._type === "msg_send" && /** @type {{ id: number }} */ (/** @type {unknown} */ (event)).id === 41);
    const write7 = tape
      .flatMap((slab) => slab.events)
      .find(
        (event) =>
          event._type === "log_write"
          && /** @type {{ host: string, slot: number }} */ (/** @type {unknown} */ (event)).slot === 7
          && /** @type {{ host: string }} */ (/** @type {unknown} */ (event)).host === tape[0]?.topology.members[1]?.node,
      );
    assert(send41 !== undefined && write7 !== undefined, "the tape carries the worked facts");

    const put41 = rows.find((row) => row._type === "put" && row.subject === "ball:41");
    if (put41 === undefined || put41._type !== "put") {
      throw new Error("the warp emits the ball's put");
    }
    assertEqual(
      put41.src_at,
      /** @type {{ at: number }} */ (send41).at,
      "the put's src_at is the tape's own send instant",
    );
    const move41 = rows.find((row) => row._type === "move" && row.subject === "ball:41");
    if (move41 === undefined || move41._type !== "move" || move41.keys === undefined) {
      throw new Error("the ball's motion is keyed");
    }
    const keys = move41.keys;
    const first = keys[0];
    const last = keys[keys.length - 1];
    assert(first !== undefined && last !== undefined, "the keys exist");
    const span = last.at - first.at;
    assert(
      span > 0 && span <= 400,
      `the flight's share of its glide beat: 0 < span <= G = 400, got ${String(span)}`,
    );
    assertEqual(first.at, put41.at, "the motion starts at the put instant");
    const take41 = rows.find((row) => row._type === "take" && row.subject === "ball:41");
    if (take41 === undefined || take41._type !== "take") {
      throw new Error("the ball is taken at the flight's end");
    }
    assertEqual(take41.at, last.at, "the take lands exactly at the motion's end");

    const cellPut = rows.find((row) => row._type === "put" && row.subject === "cell:2:7");
    if (cellPut === undefined || cellPut._type !== "put") {
      throw new Error("the warp emits the cell's put");
    }
    assertEqual(
      cellPut.src_at,
      /** @type {{ at: number }} */ (write7).at,
      "the cell's src_at is the tape's own log_write instant",
    );
  });

  test("uvrscope.timeline.resolver-is-exhaustive-pure-and-byte-stable", async () => {
    const blocks = await loadTimelineFixture();
    const rows = flatRows(blocks);

    // Exhaustive four-kind dispatch: a missing case is a COMPILE error
    // (the @ts-expect-error below) and a runtime refusal that names it.
    const moveRow = { _type: "move", at: 1, seq: 1, subject: "ball:1", keys: [{ at: 1, v: 0 }] };
    /** @type {import("../web/uvrscope/renderer.mjs").TimelineRowHandlers} */
    const full = { tick: () => {}, put: () => {}, take: () => {}, move: () => {} };
    const partial = { tick: () => {}, put: () => {}, take: () => {} };
    // @ts-expect-error a handler map missing `move` is not a TimelineRowHandlers — this line is the compile-time exhaustiveness proof
    const missingCase = () => dispatchRow(/** @type {any} */ (moveRow), partial);
    const message = assertThrows(missingCase, "the missing case is refused at runtime too");
    assert(/move/.test(message), `the refusal names the missing case, got: ${message}`);
    dispatchRow(/** @type {any} */ ({ _type: "tick", at: 1, seq: 1 }), full);
    const unknown = assertThrows(
      () => dispatchRow(/** @type {any} */ ({ _type: "fault", at: 1, seq: 1 }), full),
      "an unknown row kind fails closed and is named",
    );
    assert(/unknown timeline row/.test(unknown), `the refusal names the kind, got: ${unknown}`);

    // Purity and byte stability: fresh resolvers agree, and a forward
    // sweep reaches the same bytes as a fresh resolve.
    const fresh = displayBytes(resolveDisplay(rows, 5_715));
    assertEqual(
      displayBytes(resolveDisplay(rows, 5_715)),
      fresh,
      "the same rows and playhead give byte-identical displays",
    );
    const resolver = createRowResolver(rows);
    for (const t of [0, 100, 5_715, 5_720, 12_000, 25_000]) {
      resolver.at(t);
    }
    assertEqual(
      displayBytes(resolver.at(5_715)),
      fresh,
      "sweeping forward and back to t reaches the fresh-resolve bytes",
    );
    assertThrows(() => resolver.at(-1), "a negative playhead is refused");
  });

  test("uvrscope.timeline.upsert-identity-is-preserved-across-rows", async () => {
    const blocks = await loadTimelineFixture();
    const rows = flatRows(blocks);

    // Derived positions on the REAL rows: the first volley's instant,
    // and a cell subject that is re-put (the commit flip).
    const ballPut = rows.find((row) => row._type === "put" && row.draw?.kind === "ball");
    if (ballPut === undefined || ballPut._type !== "put") {
      throw new Error("the real rows carry a volley");
    }
    const resolver = createRowResolver(rows);
    const before = resolver.at(ballPut.at);
    const ball = before.get(String(ballPut.subject));
    const server = before.get("server:1");
    assert(ball !== undefined, "the ball is displayed at its put instant");
    assert(server !== undefined, "server:1 is displayed");

    // Crossing MORE rows mutates entries IN PLACE. The playhead lands
    // INSIDE the ball's own flight (real glides end on `arrive`, well
    // before any fixed offset), past the display tick it crosses.
    const moveOfBall = rows.find((row) => row._type === "move" && row.subject === ballPut.subject);
    if (moveOfBall === undefined || moveOfBall._type !== "move" || moveOfBall.keys === undefined) {
      throw new Error("the ball's motion is keyed");
    }
    const endKey = moveOfBall.keys[moveOfBall.keys.length - 1];
    if (endKey === undefined || endKey.at <= ballPut.at) {
      throw new Error("the flight has a span");
    }
    const inside = resolver.at(endKey.at - 1);
    assert(inside.get(String(ballPut.subject)) === ball, "the ball's entry keeps its identity across rows");
    assert(inside.get("server:1") === server, "the server's entry keeps its identity across rows");
    assert(!Object.isFrozen(ball), "resolver entries are mutable working state (identity over freeze)");
    const muchLater = resolver.at(5_715);
    assert(
      muchLater.get("server:1") === server,
      "server:1's entry survives thousands of later rows — identity preserved, never rebuilt",
    );

    // A re-put of a subject (a cell's commit flip) lands on the SAME entry.
    /** @type {{ subject: string, first: number, second: number } | null} */
    let rePut = null;
    /** @type {Map<string, number>} */
    const firstPutAt = new Map();
    for (const row of rows) {
      if (row._type !== "put" || row.draw?.kind !== "cell" || typeof row.subject !== "string") continue;
      const seenAt = firstPutAt.get(row.subject);
      if (seenAt === undefined) {
        firstPutAt.set(row.subject, row.at);
      } else if (rePut === null) {
        rePut = { subject: row.subject, first: seenAt, second: row.at };
      }
    }
    if (rePut === null) {
      throw new Error("the real rows re-put a cell (its commit flip)");
    }
    const resolver2 = createRowResolver(rows);
    const early = resolver2.at(rePut.first);
    const cellBefore = early.get(rePut.subject);
    if (cellBefore === undefined) {
      throw new Error("the cell exists at its first put instant");
    }
    const late2 = resolver2.at(rePut.second);
    const cellAfter = late2.get(rePut.subject);
    if (cellAfter === undefined) {
      throw new Error("the cell survives to its re-put");
    }
    assert(cellAfter === cellBefore, "a re-put updates the same entry — identity preserved");
  });

  test("uvrscope.timeline.lerp-hits-every-intermediate-fraction", () => {
    const keys = WORKED_BALL_MOVE.keys;
    for (let t = 5_712; t <= 5_719; t += 1) {
      assertEqual(
        lerpKeys(keys, t),
        (t - 5_712) / (5_719 - 5_712),
        `the lerp hits the exact fraction at t = ${String(t)}`,
      );
    }
    assertEqual(lerpKeys(keys, 5_710), 0, "before the first key the motion holds its first value");
    assertEqual(lerpKeys(keys, 5_725), 1, "after the last key the motion holds its last value");
    const shaped = [{ at: 0, v: 0.43 - 0.43 }, { at: 10, v: 0.43 }, { at: 20, v: 1 }];
    assertEqual(lerpKeys(shaped, 10), 0.43, "a shaped key lands exactly");
    assertEqual(lerpKeys(shaped, 5), 0.215, "the first segment is linear");
    assert(
      Math.abs((lerpKeys(shaped, 15) ?? 0) - 0.715) < 1e-12,
      `the second segment is linear, got ${String(lerpKeys(shaped, 15))}`,
    );
    assertEqual(lerpKeys([], 5), null, "no keys means no motion value");
  });

  test("uvrscope.timeline.golden-frames-resolve-byte-identically-on-roll-back", async () => {
    const blocks = await loadTimelineFixture();
    const rows = flatRows(blocks);
    // Derived display playheads: the first row, the first volley's
    // mid-glide, the first cell's stamp — the real warp's own beats.
    const firstRow = rows[0];
    assert(firstRow !== undefined, "the fixture has rows");
    const firstBall = rows.find((row) => row._type === "put" && row.draw?.kind === "ball");
    const firstCell = rows.find((row) => row._type === "put" && row.draw?.kind === "cell");
    assert(firstBall !== undefined && firstCell !== undefined, "the real warp carries a volley and a cell");
    const playheads = [
      firstRow.at,
      /** @type {{ at: number }} */ (firstBall).at + 200,
      /** @type {{ at: number }} */ (firstCell).at,
    ];
    const goldens = playheads.map((playhead) => displayBytes(resolveDisplay(rows, playhead)));
    for (let index = 0; index < goldens.length; index += 1) {
      assertEqual(
        goldens[index],
        CONF_GOLDENS[index],
        `the display golden #${String(index)} at playhead ${String(playheads[index])} is pinned (re-pinned from the real re-cut)`,
      );
    }
    const resolver = createRowResolver(rows);
    const sweep = [...playheads, ...[...playheads].reverse(), playheads[0]];
    for (const playhead of sweep) {
      assertEqual(
        displayBytes(resolver.at(playhead)),
        goldens[playheads.indexOf(playhead)] ?? displayBytes(resolveDisplay(rows, playhead)),
        `scrub back to ${String(playhead)} display ms reproduces its golden bytes`,
      );
    }
  });

  test("uvrscope.timeline.step-walks-fact-rows-and-never-ticks", async () => {
    const blocks = await loadTimelineFixture();
    const rows = flatRows(blocks);
    const facts = factRowTimes(blocks);
    const tickTimes = new Set(
      rows
        .filter((row) => /** @type {{ _type: string }} */ (row)._type === "tick")
        .map((row) => /** @type {{ at: number }} */ (row).at),
    );
    assert(facts.length > 0, "the fixture carries fact rows");
    // COALESCE: a fact may share an instant with a tick — the law is
    // that every stepped instant carries at least one FACT row, and
    // that pure UI-tick instants exist which stepping never lands on.
    const factSet = new Set(facts);
    for (const row of rows) {
      const typed = /** @type {{ _type: string, at: number }} */ (row);
      if (typed._type !== "tick") {
        assert(factSet.has(typed.at), `fact row at ${String(typed.at)} is a stepable instant`);
      }
    }
    const pureTicks = [...tickTimes].filter((time) => !factSet.has(time));
    assert(pureTicks.length > 0, "pure UI-tick instants exist for stepping to avoid");

    const factsSet = new Set(facts);
    const player = createPlayer({ eventTimes: facts, bufferMs: 30_000 });
    const landed = [];
    for (let index = 0; index < 10; index += 1) {
      landed.push(player.apply({ command: "step" }).playheadMs);
    }
    let last = -1;
    for (const at of landed) {
      assert(factsSet.has(at), `step lands on a fact row instant (${String(at)})`);
      assert(at > last, "each step consumes exactly one fact row, forward");
      last = at;
    }
    const tickOnlyTimes = [...tickTimes].filter((time) => !factsSet.has(time));
    assert(
      tickOnlyTimes.length > 0,
      "the fixture carries pure UI-tick instants that stepping never lands on",
    );
  });

  test("uvrscope.timeline.pause-freezes-a-move-mid-keys-byte-stably", async () => {
    const blocks = await loadTimelineFixture();
    const rows = flatRows(blocks);
    // Derived: the first ball's motion window on the REAL rows.
    const move = rows.find(
      (row) => row._type === "move" && typeof row.subject === "string" && row.subject.startsWith("ball:"),
    );
    if (move === undefined || move._type !== "move" || move.keys === undefined) {
      throw new Error("the real rows carry a ball's motion");
    }
    const keys = move.keys;
    const startKey = keys[0];
    const endKey = keys[keys.length - 1];
    assert(startKey !== undefined && endKey !== undefined, "the keys exist");
    const midTarget = (startKey.at + endKey.at) / 2;

    const player = createPlayer({ eventTimes: factRowTimes(blocks), bufferMs: 100_000 });
    player.apply({ command: "play" });
    player.advance(midTarget);
    const mid = player.state().playheadMs;
    assert(mid > startKey.at && mid < endKey.at, `the playhead sits mid-keys, got ${String(mid)}`);
    assertEqual(
      lerpKeys(keys, mid),
      (mid - startKey.at) / (endKey.at - startKey.at),
      "the frozen playhead's fraction is exact",
    );
    const bytesAtPause = JSON.stringify(displayBytes(resolveDisplay(rows, mid)));
    player.apply({ command: "pause" });
    player.advance(4_000);
    assertEqual(player.state().playheadMs, mid, "a paused player eats no elapsed time");
    assertEqual(
      JSON.stringify(displayBytes(resolveDisplay(rows, player.state().playheadMs))),
      bytesAtPause,
      "the mid-move display is byte-stable across the pause",
    );
  });

  test("uvrscope.timeline.splice-keeps-the-prefix-byte-identical", async () => {
    const timelineBlocks = await loadTimelineFixture();
    const tapeBlocks = await loadFixtureSlabs();
    const seam = createFixtureTransform({ blocks: timelineBlocks });

    const first = seam.transform(tapeBlocks.slice(0, 1));
    assertEqual(first.length, 1, "one tape block yields one timeline block");
    const grown = seam.transform(tapeBlocks.slice(0, 2));
    assertEqual(grown.length, 2, "two tape blocks yield two timeline blocks");
    assertEqual(
      JSON.stringify(grown[0]),
      JSON.stringify(first[0]),
      "the grown buffer's prefix is byte-identical (I7)",
    );
    const grownMore = seam.transform(tapeBlocks.slice(0, 3));
    assertEqual(
      JSON.stringify(grownMore.slice(0, 2)),
      JSON.stringify(grown),
      "the prefix never moves as the buffer grows",
    );
    assertEqual(Object.isFrozen(grownMore[0]), true, "the seam validates and freezes every block");

    const smallSeam = createFixtureTransform({ blocks: timelineBlocks.slice(0, 2) });
    const message = assertThrows(
      () => smallSeam.transform(tapeBlocks),
      "asking for a timeline block the sub-fixture lacks is refused by name",
    );
    assert(/timeline block/.test(message), `the refusal names the block, got: ${message}`);
    const badMessage = assertThrows(
      () => seam.transform([{ _type: "slab" }]),
      "a tape block that fails the perimeter is refused before serving",
    );
    assert(/tape block 0/.test(badMessage), `the refusal names the tape block, got: ${badMessage}`);
  });

  test("uvrscope.timeline.real-seam-output-passes-the-real-barrel", async () => {
    // THE SWAP: tape blocks through the real `uvr-timeline.wasm`
    // (contract IN in Rust), the output through the REAL JS barrel
    // (contract OUT), frozen by the same perimeter.
    const tapeBlocks = await loadFixtureSlabs();
    const seam = await createTimelineTransform();
    const blocks = seam.transform(tapeBlocks.slice(0, 1));
    assertEqual(blocks.length, 1, "one tape slab yields one timeline block");
    const checked = readTimelineBlocks([blocks[0]]);
    assertEqual(checked.length, 1, "the real seam's output validates through the real barrel");
    assertEqual(checked[0]?.contract, "timeline/2", "the contract word is stamped (v3)");
    assertEqual(checked[0]?.logical_from, tapeBlocks[0]?.from, "the block's LOGICAL window mirrors its slab's");
    assertEqual(checked[0]?.logical_to, tapeBlocks[0]?.to, "…to included");
    assertEqual(checked[0]?.display_from, 0, "the cursor chain starts at display zero");
    const rows = checked[0]?.rows ?? [];
    assert(rows.length > 0, "the real transform emits rows");
    let previous = { at: -1, seq: -1 };
    for (const row of rows) {
      const typed = /** @type {{ _type: string, at: number, seq: number }} */ (row);
      const after =
        typed.at > previous.at || (typed.at === previous.at && typed.seq > previous.seq);
      assert(after, `real rows are monotone in (at, seq): ${JSON.stringify(typed)}`);
      previous = { at: typed.at, seq: typed.seq };
    }
    const kinds = new Set(rows.map((row) => /** @type {{ _type: string }} */ (row)._type));
    assert(kinds.has("put"), "the real output carries put rows");
    assert(kinds.has("move"), "the real output carries move rows");
    assert(kinds.has("tick"), "the real output carries UI ticks");
    assert(Object.isFrozen(checked[0]), "the seam's blocks leave frozen");
    const wordsRow = rows.find(
      (row) => /** @type {{ _type: string }} */ (row)._type === "put"
        && /** @type {{ draw: { kind: string } }} */ (row).draw?.kind === "words",
    );
    if (wordsRow !== undefined) {
      const text = /** @type {{ draw: { text: string } }} */ (wordsRow).draw.text;
      assert(!/\d+\.\d{4,}/.test(text), `the real seam's words carry no float residue: ${text}`);
    }
  });

  test("uvrscope.timeline.real-seam-refusals-are-named", async () => {
    const tapeBlocks = await loadFixtureSlabs();
    const seam = await createTimelineTransform();

    const message = assertThrows(
      () => seam.transform([{ _type: "slab" }]),
      "a slab missing its envelope is refused by the crate, named",
    );
    assert(/tape slab|tape block/.test(message), `the refusal carries the crate's name, got: ${message}`);

    const notArray = assertThrows(
      () => seam.transform(/** @type {any} */ ("nope")),
      "a non-array input to the seam is refused",
    );
    assert(/array/.test(notArray), `the refusal names the shape, got: ${notArray}`);

    const version = assertThrows(() => assertAbiVersion(99), "a version mismatch refuses by name before the first call");
    assert(/version/i.test(version), `the refusal names the version, got: ${version}`);
    assertAbiVersion(2);

    // A refusal names WHICH tape block failed.
    const indexed = assertThrows(
      () => seam.transform([tapeBlocks[0], /** @type {any} */ ({ _type: "slab" })]),
      "the second block's failure is refused",
    );
    assert(/tape block 1/.test(indexed), `the refusal names the block index, got: ${indexed}`);
  });

  test("uvrscope.timeline.real-seam-prefix-is-byte-identical-on-growth", async () => {
    // I7 through the REAL seam: the pure, idempotent call means the
    // grown buffer's prefix equals the earlier answer, byte for byte.
    const tapeBlocks = await loadFixtureSlabs();
    const seam = await createTimelineTransform();
    const one = seam.transform(tapeBlocks.slice(0, 1));
    const two = seam.transform(tapeBlocks.slice(0, 2));
    assertEqual(two.length, 2, "two tape slabs yield two timeline blocks");
    assertEqual(
      JSON.stringify(two[0]),
      JSON.stringify(one[0]),
      "the real transform's prefix is byte-identical across growth (I1/I2)",
    );
    assertEqual(
      two[1]?.display_from,
      two[0]?.display_to,
      "the cursor chain: block 1 continues exactly where block 0 ended",
    );
    const again = seam.transform(tapeBlocks.slice(0, 1));
    assertEqual(
      JSON.stringify(again[0]),
      JSON.stringify(one[0]),
      "the real transform is idempotent: the same input bytes give the same output bytes",
    );
  });

  test("uvrscope.timeline.q6-flicker-latches-stay-dead", async () => {
    // D1 (design Q6): the gap guard used to ZERO the advance — the
    // stall. It now BOUNDS it: a 600 ms gap advances exactly what
    // 500 ms would, never nothing.
    assertEqual(pacedWallMs(600), pacedWallMs(500), "a long gap is clamped to the guard, not zeroed");
    assert(pacedWallMs(600) > 0, "a long gap still advances — the stall mechanism is dead");
    assertEqual(pacedWallMs(501), pacedWallMs(500), "the bound is exact at the guard");
    assertEqual(pacedWallMs(-5), 0, "a backwards frame still advances nothing");

    // D2: a REJECTED refill clears the latch on both sides.
    const player = createPlayer({ eventTimes: [0], bufferMs: 10_000 });
    player.apply({ command: "scrub", playheadMs: 9_000 });
    assertEqual(player.takeRefill(), 1, "the first ask fires at 80 %");
    assertEqual(player.takeRefill(), null, "the latch holds while in flight");
    player.noteRefillFailed();
    assertEqual(player.state().awaitingRefill, false, "the failed latch resets");
    assertEqual(player.takeRefill(), 1, "a rejected refill can ask again — never a permanent stall");

    // A/B/C: no fold on any path, no signature gate, no group teardown.
    const shipped = ["renderer.mjs", "player.mjs", "page.mjs", "transport.mjs", "timeline-contract.mjs", "transform-seam.mjs", "geometry.mjs"];
    const forbidden = ["/fold.mjs", "/web/main.mjs", "/web/middle.mjs", "/web/tape/generator.mjs", "/web/tape/backend.mjs", "/web/tape/worker.mjs"];
    for (const file of shipped) {
      const response = await fetch(new URL(`../web/uvrscope/${file}`, import.meta.url));
      assert(response.ok, `${file} exists`);
      const source = await response.text();
      const specifiers = [...source.matchAll(/from\s+"([^"]+)"/g)].map((match) => match[1] ?? "");
      for (const specifier of specifiers) {
        const resolved = new URL(specifier, `file:///site/web/uvrscope/${file}`).pathname;
        for (const suffix of forbidden) {
          assert(!resolved.endsWith(suffix), `${file} imports ${specifier} — no fold, no engine (Q6-A dead)`);
        }
      }
      if (file === "renderer.mjs") {
        assert(!/JSON\.stringify\(plan\)/.test(source), "the unmatchable plan signature is gone (Q6-B)");
        assert(!/clear\(servers\)/.test(source), "no whole-group teardown exists (Q6-C)");
        assert(!/clear\(messages\)/.test(source), "no messages teardown exists (Q6-C)");
      }
    }
  });
}
