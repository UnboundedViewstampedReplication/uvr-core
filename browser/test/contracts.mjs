/**
 * The trust-boundary batteries (`browser/README.md`, Contracts): the RFC
 * 8927 contracts as checked law — the generated validators' acceptance and
 * rejection matrix, the pinned flight-recorder record set, the barrel's one
 * name per validator, and the perimeter freeze. Black box through the
 * barrel's own surface; the generated modules are tested for behaviour, not
 * for how they are written (vanilla-pod-js). Plain assertions: the same
 * module runs under bun and in the browser.
 */
import { structuralFreeze } from "../web/structural-freeze.mjs";
import { validateJournalRecord, validateSimEvent } from "../web/validators.mjs";
import { assert, assertEqual, test } from "./harness.mjs";

/**
 * The pinned flight-recorder record set (comment 2716 reshape): the closed
 * `kind` alphabet every persisted row must name.
 */
const PINNED_KINDS = ["tick", "deliver", "send", "apply", "refuse", "client", "fault", "drop"];

/**
 * One schema-conforming sample per pinned kind, each with the fields its
 * mapping states (the drop row is `at`-stamped by the dispatcher at
 * append; apply carries the operation id for client correlation).
 *
 * @type {Record<string, Record<string, unknown>>}
 */
const SAMPLES = {
  tick: { kind: "tick", host: "00000000000000000000000000000001", at: 10 },
  deliver: {
    kind: "deliver",
    from: "00000000000000000000000000000002",
    to: "00000000000000000000000000000001",
    at: 30,
  },
  send: { kind: "send", host: "00000000000000000000000000000001", to: "00000000000000000000000000000002", at: 10, bytes: 29 },
  apply: {
    kind: "apply",
    host: "00000000000000000000000000000001",
    slot: 3,
    at: 30,
    msb: "7",
    lsb: "9",
  },
  refuse: { kind: "refuse", host: "00000000000000000000000000000001", at: 5, input: 2, reason: "the peer payload did not decode" },
  client: { kind: "client", host: "00000000000000000000000000000001", verb: "write", at: 40 },
  fault: { kind: "fault", host: "00000000000000000000000000000001", action: "kill", at: 50 },
  drop: { kind: "drop", from: "00000000000000000000000000000001", to: "00000000000000000000000000000002", at: 60 },
};

/**
 * A schema-conforming journal checkpoint.
 *
 * @type {Record<string, unknown>}
 */
const CHECKPOINT = {
  host: "00000000000000000000000000000001",
  seq: 1,
  applied_slot: 3,
  saved_at: 30,
  journal_b64: "AAAA",
};

/**
 * Asserts a rejection carries at least one error whose pair of JSON
 * Pointers is present (`instancePath`, `schemaPath` — RFC 8927 §3.3).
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
  // RFC 8927 §3.3: both members are present; an empty schemaPath is the
  // root JSON Pointer, which is what an undeclared property at the root
  // correctly reports.
  assert(
    typeof first.schemaPath === "string",
    `${label}: the error carries a schemaPath: ${JSON.stringify(first)}`,
  );
}

/**
 * Registers the contract batteries.
 *
 * @returns {void}
 */
export function registerContractsTests() {
  test("contracts.every-pinned-kind-validates-and-the-set-is-closed", () => {
    assertEqual(
      Object.keys(SAMPLES).sort().join(","),
      [...PINNED_KINDS].sort().join(","),
      "the sample set is exactly the pinned record set",
    );
    for (const kind of PINNED_KINDS) {
      const sample = SAMPLES[kind];
      if (sample === undefined) {
        throw new Error(`the pinned kind ${kind} has a sample`);
      }
      assertEqual(
        validateSimEvent(sample).length,
        0,
        `the pinned kind ${kind} validates with an empty error array`,
      );
    }
    // Closed: an unknown discriminator is rejected, not ignored.
    assertErrorPairs(validateSimEvent({ kind: "frobnicate", at: 1 }), "an unknown kind");
  });

  test("contracts.rejection-matrix-covers-type-missing-and-extra", () => {
    // Wrong primitive type.
    assertErrorPairs(
      validateSimEvent({ kind: "tick", host: "00000000000000000000000000000001", at: "ten" }),
      "a wrong primitive type",
    );
    assertErrorPairs(
      validateJournalRecord({ ...CHECKPOINT, seq: "1" }),
      "a wrong primitive type on the journal record",
    );
    // Missing required property.
    const missingTick = validateSimEvent({ kind: "tick", host: "00000000000000000000000000000001" });
    assertErrorPairs(missingTick, "a missing required property");
    assert(
      missingTick.some((error) => error.instancePath === "" && error.schemaPath.includes("tick")),
      `the missing property names its mapping branch: ${JSON.stringify(missingTick)}`,
    );
    assertErrorPairs(validateJournalRecord({ host: CHECKPOINT.host, seq: 1, applied_slot: 3, saved_at: 30 }), "a missing journal field");
    // Undeclared extra property (closed objects).
    assertErrorPairs(
      validateSimEvent({ ...SAMPLES.tick, extra: true }),
      "an undeclared extra property",
    );
    assertErrorPairs(
      validateJournalRecord({ ...CHECKPOINT, extra: true }),
      "an undeclared extra property on the journal record",
    );
    // The valid controls really are valid (empty array, not absence).
    assertEqual(validateSimEvent(SAMPLES.tick).length, 0, "the untouched control validates");
    assertEqual(validateJournalRecord(CHECKPOINT).length, 0, "the journal control validates");
  });

  test("contracts.barrel-names-are-distinct-functions", () => {
    assert(typeof validateSimEvent === "function", "validateSimEvent is a function");
    assert(typeof validateJournalRecord === "function", "validateJournalRecord is a function");
    assert(
      validateSimEvent !== validateJournalRecord,
      "the barrel wires two distinct validators, never two `validate`s in one scope",
    );
  });

  test("contracts.structural-freeze-is-recursive-and-returns-the-value", () => {
    const value = { row: "tick", at: 10, nested: { tags: [{ deep: 1 }] } };
    const returned = structuralFreeze(value);
    assert(returned === value, "structuralFreeze returns the same value");
    assert(Object.isFrozen(value), "the top level is frozen");
    assert(Object.isFrozen(value.nested), "the nested object is frozen");
    assert(Object.isFrozen(value.nested.tags), "the nested array is frozen");
    assert(Object.isFrozen(value.nested.tags[0]), "the deeply nested object is frozen");
    assertEqual(structuralFreeze(7), 7, "a primitive passes through");
    assertEqual(structuralFreeze(null), null, "null passes through");
  });
}
