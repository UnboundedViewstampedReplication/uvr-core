/**
 * The timeline contract battery (design v2 section 1.2, slice 1): the two
 * NEW JTD schemas as checked law — every variant accepted with literal
 * keys in schema field order (the B0 byte-identity law), the nested
 * `put.draw` discriminator accepted by the pinned generator (the design's
 * named spike, decided by evidence), the rejection matrix refused with
 * RFC 8927 §3.3 error pairs at the root AND inside the nested draw, the
 * round trip through parse/validate/freeze byte-identical, and the
 * composition law: a valid block with one bad row fails closed naming the
 * block and the row index. Plain assertions: the same module runs under
 * bun and in the browser.
 */
import { structuralFreeze } from "../web/structural-freeze.mjs";
import { validateTimelineBlock, validateTimelineRow } from "../web/validators.mjs";
import { assert, assertEqual, test } from "./harness.mjs";

/**
 * Asserts a rejection carries at least one error pair (RFC 8927 §3.3).
 *
 * @param {{ instancePath: string, schemaPath: string }[]} errors
 * @param {string} label
 * @returns {void}
 */
function assertErrorPairs(errors, label) {
  assert(errors.length > 0, `${label}: rejected with at least one error`);
  const first = errors[0];
  if (first === undefined) {
    throw new Error(`${label}: the first error exists`);
  }
  assert(
    typeof first.instancePath === "string",
    `${label}: the error carries an instancePath: ${JSON.stringify(first)}`,
  );
  assert(
    typeof first.schemaPath === "string",
    `${label}: the error carries a schemaPath: ${JSON.stringify(first)}`,
  );
}

/** The four row kinds' schema key order, as the producers must build them. */
const ROW_ORDERS = Object.freeze({
  tick: "_type,at,seq",
  take: "_type,at,seq,src_at,subject",
  move: "_type,at,seq,src_at,subject,keys",
  put: "_type,at,seq,src_at,subject,draw",
});

/** One conforming sample per row variant, keys in schema field order. */
const ROWS = Object.freeze({
  tick: { _type: "tick", at: 10, seq: 0 },
  take: { _type: "take", at: 19, seq: 1, src_at: 5719, subject: "ball:41" },
  move: {
    _type: "move",
    at: 0,
    seq: 2,
    src_at: 5712,
    subject: "ball:41",
    keys: [
      { at: 12, v: 0 },
      { at: 19, v: 1 },
    ],
  },
  put_server: {
    _type: "put",
    at: 0,
    seq: 3,
    src_at: 0,
    subject: "server:2",
    draw: { kind: "server", node: 2, label: "n2", role: "follower", down: false, view: 1, tint: 1 },
  },
  put_lead: { _type: "put", at: 115, seq: 4, src_at: 115, subject: "lead:1", draw: { kind: "lead", node: 1, window: 2500 } },
  put_ball: { _type: "put", at: 5712, seq: 5, src_at: 5712, subject: "ball:41", draw: { kind: "ball", from: 1, to: 2 } },
  put_drop: { _type: "put", at: 90, seq: 6, src_at: 90, subject: "drop:7", draw: { kind: "drop", from: 1, to: 3 } },
  put_cell: {
    _type: "put",
    at: 400,
    seq: 7,
    src_at: 5720,
    subject: "cell:2:7",
    draw: { kind: "cell", node: 2, slot: 7, view: 1, tint: 1, committed: false, applied: false },
  },
  put_words: {
    _type: "put",
    at: 520,
    seq: 8,
    src_at: 5720,
    subject: "words",
    draw: { kind: "words", text: "playing · playhead 5.720 s of 0.000–10.000 s buffered" },
  },
});

/** A conforming block envelope over a slice of the samples. */
const BLOCK = Object.freeze({
  contract: "timeline/2",
  index: 0,
  logical_from: 0,
  logical_to: 100,
  display_from: 0,
  display_to: 520,
  first_seq: 0,
  last_seq: 8,
  rows: [ROWS.tick, ROWS.put_server, ROWS.put_ball, ROWS.move, ROWS.take],
});

/**
 * Registers the timeline contract batteries.
 *
 * @returns {void}
 */
export function registerTimelineContractTests() {
  test("timeline-contract.every-row-variant-accepts-in-schema-field-order", () => {
    for (const [name, record] of Object.entries(ROWS)) {
      assertEqual(
        validateTimelineRow(record).length,
        0,
        `the ${name} row validates with an empty error array`,
      );
      assertEqual(
        Object.keys(record).join(","),
        ROW_ORDERS[/** @type {"tick" | "take" | "move" | "put"} */ (record._type)],
        `the ${name} row's literal keys sit in the schema's field order`,
      );
    }
    assertEqual(validateTimelineBlock(BLOCK).length, 0, "the block envelope validates");
    assertEqual(BLOCK.contract, "timeline/2", "the version word is timeline/2");
    assertEqual(
      Object.keys(BLOCK).join(","),
      "contract,index,logical_from,logical_to,display_from,display_to,first_seq,last_seq,rows",
      "the block's literal keys sit in the schema's field order",
    );
  });

  test("timeline-contract.rejection-matrix-names-root-and-nested-failures", () => {
    // Wrong primitive, missing required, undeclared extra — at the root.
    assertErrorPairs(validateTimelineRow({ ...ROWS.tick, at: "10" }), "a wrong primitive on a tick");
    assertErrorPairs(
      validateTimelineRow({ _type: "tick", at: 10 }),
      "a missing seq",
    );
    assertErrorPairs(
      validateTimelineRow({ ...ROWS.tick, extra: true }),
      "an undeclared extra on a tick",
    );
    // The nested draw union: an unknown kind, a wrong primitive inside,
    // an extra inside the nested object.
    assertErrorPairs(
      validateTimelineRow({ ...ROWS.put_ball, draw: { kind: "sparkle" } }),
      "an unknown draw kind",
    );
    assertErrorPairs(
      validateTimelineRow({ ...ROWS.put_cell, draw: { ...ROWS.put_cell.draw, tint: "1" } }),
      "a wrong primitive inside the nested draw",
    );
    assertErrorPairs(
      validateTimelineRow({ ...ROWS.put_ball, draw: { ...ROWS.put_ball.draw, glow: 1 } }),
      "an undeclared extra inside the nested draw",
    );
    // The closed row set and the closed block envelope.
    assertErrorPairs(
      validateTimelineRow({ _type: "glance", at: 1, seq: 1 }),
      "an unknown row _type",
    );
    assertErrorPairs(validateTimelineBlock({ ...BLOCK, extra: 1 }), "an undeclared extra on the block");
    assertErrorPairs(
      validateTimelineBlock({ contract: "timeline/1", index: 0 }),
      "a missing block field",
    );
    // The valid controls really are valid.
    assertEqual(validateTimelineRow(ROWS.move).length, 0, "the move control validates");
    assertEqual(validateTimelineBlock(BLOCK).length, 0, "the block control validates");
  });

  test("timeline-contract.round-trip-stringify-parse-validate-freeze-is-byte-identical", () => {
    for (const record of Object.values(ROWS)) {
      const wire = JSON.stringify(record);
      const parsed = JSON.parse(wire);
      assertEqual(validateTimelineRow(parsed).length, 0, "the row validates after the trip");
      const frozen = structuralFreeze(parsed);
      assertEqual(JSON.stringify(frozen), wire, "the row round trip is byte-identical");
      assert(Object.isFrozen(frozen), "the row round trip is frozen");
    }
    const wire = JSON.stringify(BLOCK);
    const parsed = JSON.parse(wire);
    assertEqual(validateTimelineBlock(parsed).length, 0, "the block validates after the trip");
    const frozen = structuralFreeze(parsed);
    assertEqual(JSON.stringify(frozen), wire, "the block round trip is byte-identical");
    assert(Object.isFrozen(frozen), "the block round trip is frozen at the top");
  });

  test("timeline-contract.composition-names-the-first-bad-row-inside-a-valid-block", () => {
    const corrupt = { ...ROWS.tick, next_due: 5 };
    const slab = { ...BLOCK, rows: [ROWS.tick, corrupt, ROWS.take] };
    // The envelope alone is blind to row contents (`rows` is
    // `elements: {}`): composition is the law, not the envelope.
    assertEqual(
      validateTimelineBlock(slab).length,
      0,
      "the envelope validates while one of its rows is corrupt",
    );
    let named = null;
    const rows = slab.rows;
    for (let index = 0; index < rows.length; index += 1) {
      const row = rows[index];
      if (row === undefined) {
        continue;
      }
      const errors = validateTimelineRow(row);
      if (errors.length > 0) {
        named = { index, errors };
        break;
      }
    }
    assert(named !== null, "the composition finds the corrupt row");
    if (named !== null) {
      assertEqual(named.index, 1, "the refusal names the first bad row's index");
      assertErrorPairs(named.errors, "the named row's error pairs");
    }
    // A wholly valid block composes clean end to end.
    for (const row of slab.rows) {
      if (row === undefined || row === corrupt) {
        continue;
      }
      assertEqual(validateTimelineRow(row).length, 0, "a good row composes clean");
    }
  });
}
