/**
 * The tape contract battery (`browser/schemas/tape-*.jtd.json`): the three
 * unions as checked law — every variant accepted and each set closed, the
 * rejection matrix refused with RFC 8927 §3.3 error pairs
 * (`instancePath`/`schemaPath`), the envelope composition law (validate the
 * envelope, then each element, then freeze: the first bad element is named
 * by slab index and event index), the round trip's byte identity under
 * `structuralFreeze`, the barrel's one name per validator, and the closed
 * `_type` dictionary proven negatively through the type checker (an
 * incomplete handlers map keeps `tsc --noEmit` red under its
 * `@ts-expect-error`). Black box through the barrel's own surface; records
 * are built with literal keys in schema field order, because the byte
 * identity compares `JSON.stringify`. Plain assertions: the same module
 * runs under bun and in the browser.
 */
import { structuralFreeze } from "../web/structural-freeze.mjs";
import {
  validateJournalRecord,
  validateSimEvent,
  validateTapeEvent,
  validateTapeRequest,
  validateTapeSlab,
} from "../web/validators.mjs";
import { assert, assertEqual, test } from "./harness.mjs";

/**
 * The closed `_type` alphabet the schema pins (twelve members), as the type
 * checker sees it — the negative half of the exhaustiveness law: a
 * dictionary missing any case must fail `tsc --noEmit`.
 *
 * @typedef {"membership" | "tick" | "client" | "msg_send" | "msg_drop"
 *   | "msg_recv" | "log_write" | "journal_write" | "frontier" | "commit"
 *   | "refuse" | "fault"} TapeType
 */

/** The tape-event union's twelve members, in schema order. */
const TAPE_EVENT_TYPES = Object.freeze([
  "membership",
  "tick",
  "client",
  "msg_send",
  "msg_drop",
  "msg_recv",
  "log_write",
  "journal_write",
  "frontier",
  "commit",
  "refuse",
  "fault",
]);

const H1 = "00000000000000000000000000000001";
const H2 = "00000000000000000000000000000002";
const H3 = "00000000000000000000000000000003";
const RUN_ID = "0000000000000000000000000000000a";
const SEED_HASH = "0123456789abcdef0123456789abcdef";

/**
 * One schema-conforming sample per union member, keys in the schema's field
 * order (the byte-identity law).
 *
 * @type {Record<string, Record<string, unknown>>}
 */
const EVENTS = {
  membership: {
    _type: "membership",
    at: 0,
    seq: 0,
    members: [
      { system: H1, node: H1, weight: 1 },
      { system: H2, node: H2, weight: 1 },
      { system: H3, node: H3, weight: 1 },
    ],
  },
  tick: { _type: "tick", at: 10, seq: 1, host: H1, next_due: 25 },
  client: { _type: "client", at: 40, seq: 2, msb: "1", lsb: "9", verb: "write" },
  msg_send: {
    _type: "msg_send",
    at: 10,
    seq: 3,
    id: 1,
    from: H1,
    to: H2,
    sent: 10,
    arrive: 18,
    bytes: 29,
  },
  msg_drop: { _type: "msg_drop", at: 12, seq: 4, id: 2, from: H1, to: H3, bytes: 29 },
  msg_recv: {
    _type: "msg_recv",
    at: 18,
    seq: 5,
    id: 1,
    from: H1,
    to: H2,
    outcome: "answered",
  },
  log_write: {
    _type: "log_write",
    at: 30,
    seq: 6,
    host: H1,
    slot: 1,
    era: 0,
    view: 0,
    msb: "1",
    lsb: "9",
  },
  journal_write: { _type: "journal_write", at: 31, seq: 7, host: H1, bytes: 64 },
  frontier: {
    _type: "frontier",
    at: 32,
    seq: 8,
    host: H1,
    era: 0,
    view: 0,
    retained_era: 0,
    retained_view: 0,
    status: 2,
    faulted: false,
    is_primary: true,
    primary: H1,
    accepted: "1",
    committed: "1",
    applied: "1",
    checkpoint: "0",
    revision: "7",
  },
  commit: { _type: "commit", at: 33, seq: 9, host: H1, view: 0, committed: "1" },
  refuse: {
    _type: "refuse",
    at: 34,
    seq: 10,
    host: H1,
    input: 2,
    reason: "the proposal arrived in a view the replica does not lead",
  },
  fault: { _type: "fault", at: 35, seq: 11, host: H1, action: "dispatch" },
};

/**
 * A schema-conforming slab envelope, its elements the tape-event union.
 *
 * @type {Record<string, unknown>}
 */
const SLAB = {
  _type: "slab",
  run_id: RUN_ID,
  index: 0,
  from: 0,
  to: 10000,
  first_seq: 0,
  last_seq: 11,
  seed: "golden",
  seed_hash: SEED_HASH,
  topology: {
    members: [
      { system: H1, node: H1, weight: 1 },
      { system: H2, node: H2, weight: 1 },
      { system: H3, node: H3, weight: 1 },
    ],
  },
  config: {
    slab_ms: 10000,
    replica_count: 3,
    tick_mean_ms: 100,
    tick_jitter_ms: 40,
    primary_timeout_ticks: 10,
    latency_base_ms: 12,
    latency_jitter_ms: 8,
    client_interval_ms: 500,
  },
  events: [EVENTS.tick, EVENTS.msg_send],
};

/** A schema-conforming request union sample. */
const TAPE_NEXT = { _type: "tape_next", run_id: RUN_ID, index: 1 };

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
  assert(
    typeof first.schemaPath === "string",
    `${label}: the error carries a schemaPath: ${JSON.stringify(first)}`,
  );
}

/**
 * The envelope composition law, the kernel shape: validate the envelope,
 * then each element; the first bad element fails closed with its slab
 * index, its event index and its error pairs.
 *
 * @param {Record<string, unknown>} slab the envelope to compose-check
 * @returns {null | { slab: number, event: number, errors: { instancePath: string, schemaPath: string }[] }}
 *   `null` when every element validates, otherwise the first bad element
 *   named by slab index and event index
 */
function firstBadEvent(slab) {
  const envelope = validateTapeSlab(slab);
  if (envelope.length > 0) {
    return { slab: Number(slab.index), event: -1, errors: envelope };
  }
  const events = slab.events;
  if (!Array.isArray(events)) {
    return null;
  }
  for (let index = 0; index < events.length; index += 1) {
    const errors = validateTapeEvent(events[index]);
    if (errors.length > 0) {
      return { slab: Number(slab.index), event: index, errors };
    }
  }
  return null;
}

/**
 * The closed dictionary's shape: every `_type` case needs a handler, or
 * the argument does not typecheck.
 *
 * @param {Record<TapeType, () => void>} handlers the complete handlers map
 * @returns {Record<TapeType, () => void>} the same map
 */
function closedTapeHandlers(handlers) {
  return handlers;
}

/**
 * Registers the tape contract batteries.
 *
 * @returns {void}
 */
export function registerTapeContractTests() {
  test("tape-contract.twelve-variants-accept-and-each-set-is-closed", () => {
    assertEqual(TAPE_EVENT_TYPES.length, 12, "the tape-event union has twelve members");
    for (const type of TAPE_EVENT_TYPES) {
      const record = EVENTS[type];
      if (record === undefined) {
        throw new Error(`the pinned type ${type} has a sample`);
      }
      assertEqual(
        validateTapeEvent(record).length,
        0,
        `the variant ${type} validates with an empty error array`,
      );
    }
    assertEqual(
      Object.keys(EVENTS).sort().join(","),
      [...TAPE_EVENT_TYPES].sort().join(","),
      "the sample set is exactly the pinned union",
    );
    // Closed: an unknown discriminator is refused, not ignored.
    assertErrorPairs(validateTapeEvent({ _type: "frobnicate", at: 1 }), "an unknown _type");
    // The envelope union: both forms accepted, an unknown form refused.
    assertEqual(validateTapeSlab(SLAB).length, 0, "the slab envelope validates");
    assertEqual(
      validateTapeSlab({ _type: "tape_refusal", run_id: RUN_ID, reason: "the roster is empty" })
        .length,
      0,
      "the tape refusal validates",
    );
    assertErrorPairs(validateTapeSlab({ _type: "tape_open", seed: "golden" }), "an unknown envelope _type");
    // The request union: both forms accepted, an unknown form refused.
    assertEqual(
      validateTapeRequest({ _type: "tape_open", seed: "golden", topology: SLAB.topology }).length,
      0,
      "tape_open validates",
    );
    assertEqual(validateTapeRequest(TAPE_NEXT).length, 0, "tape_next validates");
    assertErrorPairs(validateTapeRequest({ _type: "tape_open_again" }), "an unknown request _type");
  });

  test("tape-contract.rejection-matrix-names-type-missing-and-extra", () => {
    // Wrong primitive type, in each union.
    assertErrorPairs(
      validateTapeEvent({ ...EVENTS.msg_send, bytes: "29" }),
      "a wrong primitive type on an event",
    );
    assertErrorPairs(validateTapeSlab({ ...SLAB, index: "0" }), "a wrong primitive type on the envelope");
    assertErrorPairs(
      validateTapeRequest({ _type: "tape_next", run_id: RUN_ID, index: "1" }),
      "a wrong primitive type on the request",
    );
    // Missing required property: JTD lists every field as required.
    const missing = validateTapeEvent({
      _type: "msg_send",
      at: 10,
      seq: 3,
      id: 1,
      from: H1,
      to: H2,
      sent: 10,
      bytes: 29,
    });
    assertErrorPairs(missing, "a missing required property");
    assert(
      missing.some(
        (error) => error.instancePath === "" && error.schemaPath.includes("msg_send"),
      ),
      `the missing property names its mapping branch: ${JSON.stringify(missing)}`,
    );
    const { events: _events, ...slabWithoutEvents } = SLAB;
    assertErrorPairs(validateTapeSlab(slabWithoutEvents), "a missing envelope field");
    assertErrorPairs(
      validateTapeRequest({ _type: "tape_open", seed: "golden" }),
      "a missing request field",
    );
    // Undeclared extra property (closed objects), in each union.
    assertErrorPairs(validateTapeEvent({ ...EVENTS.tick, extra: true }), "an undeclared extra on an event");
    assertErrorPairs(validateTapeSlab({ ...SLAB, extra: true }), "a undeclared extra on the envelope");
    assertErrorPairs(validateTapeRequest({ ...TAPE_NEXT, extra: true }), "an undeclared extra on the request");
    // The valid controls really are valid (empty array, not absence).
    assertEqual(validateTapeEvent(EVENTS.tick).length, 0, "the untouched event control validates");
    assertEqual(validateTapeSlab(SLAB).length, 0, "the untouched envelope control validates");
    assertEqual(validateTapeRequest(TAPE_NEXT).length, 0, "the untouched request control validates");
  });

  test("tape-contract.envelope-composition-names-slab-and-event-index", () => {
    const corrupt = { ...EVENTS.tick, next_due: "soon" };
    const slab = { ...SLAB, index: 2, events: [EVENTS.membership, corrupt, EVENTS.msg_send] };
    // The envelope alone is blind to element contents (`events` is
    // `elements: {}`): composition is the law, not the envelope.
    assertEqual(
      validateTapeSlab(slab).length,
      0,
      "the envelope validates while one of its elements is corrupt",
    );
    const named = firstBadEvent(slab);
    assert(named !== null, "the composition finds the corrupt element");
    if (named === null) {
      return;
    }
    assertEqual(named.slab, 2, "the refusal names the slab index");
    assertEqual(named.event, 1, "the refusal names the first bad event's index");
    assertErrorPairs(named.errors, "the named element's error pairs");
    // A wholly valid envelope composes clean end to end.
    assertEqual(firstBadEvent(SLAB), null, "the valid envelope composes to no refusal");
  });

  test("tape-contract.round-trip-stringify-parse-validate-freeze-is-byte-identical", () => {
    for (const type of TAPE_EVENT_TYPES) {
      const record = EVENTS[type];
      const wire = JSON.stringify(record);
      const parsed = JSON.parse(wire);
      assertEqual(
        validateTapeEvent(parsed).length,
        0,
        `the ${type} record validates after the trip`,
      );
      const frozen = structuralFreeze(parsed);
      assertEqual(JSON.stringify(frozen), wire, `the ${type} round trip is byte-identical`);
      assert(Object.isFrozen(frozen), `the ${type} round trip is frozen`);
    }
    const wire = JSON.stringify(SLAB);
    const parsed = JSON.parse(wire);
    assertEqual(validateTapeSlab(parsed).length, 0, "the envelope validates after the trip");
    const frozen = structuralFreeze(parsed);
    assertEqual(JSON.stringify(frozen), wire, "the envelope round trip is byte-identical");
    assert(Object.isFrozen(frozen), "the envelope round trip is frozen at the top level");
    const events = frozen.events;
    assert(
      Array.isArray(events) && Object.isFrozen(events[0]),
      "the envelope round trip freezes its elements",
    );
  });

  test("tape-contract.barrel-names-are-distinct-and-wired-to-their-validators", () => {
    assert(typeof validateTapeEvent === "function", "validateTapeEvent is a function");
    assert(typeof validateTapeSlab === "function", "validateTapeSlab is a function");
    assert(typeof validateTapeRequest === "function", "validateTapeRequest is a function");
    assert(
      validateTapeEvent !== validateTapeSlab &&
        validateTapeSlab !== validateTapeRequest &&
        validateTapeEvent !== validateTapeRequest,
      "the tape barrel wires three distinct validators",
    );
    assert(
      validateTapeEvent !== validateSimEvent &&
        validateTapeSlab !== validateJournalRecord &&
        validateTapeEvent !== validateJournalRecord &&
        validateTapeSlab !== validateSimEvent &&
        validateTapeRequest !== validateSimEvent &&
        validateTapeRequest !== validateJournalRecord,
      "the tape names never alias the flight-recorder names",
    );
    // Each name is wired to ITS validator: an event passes one and the
    // others refuse it at their own discriminators.
    assertEqual(validateTapeEvent(EVENTS.tick).length, 0, "the event name accepts an event");
    assertErrorPairs(validateTapeSlab(EVENTS.tick), "the envelope name refuses a bare event");
    assertErrorPairs(validateTapeRequest(EVENTS.tick), "the request name refuses a bare event");
    assertErrorPairs(validateSimEvent(EVENTS.tick), "the old flight-recorder name refuses a tape event");
  });

  test("tape-contract.handlers-with-a-gap-fail-the-type-check", () => {
    const complete = closedTapeHandlers({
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
    });
    assertEqual(
      Object.keys(complete).length,
      12,
      "the complete dictionary compiles and carries every case",
    );
    // @ts-expect-error a dictionary missing `fault` is not a TapeType map:
    // if the closed set ever weakens, tsc reports this directive as unused
    // and the gate fails.
    const gap = closedTapeHandlers({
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
    });
    assertEqual(
      Object.keys(gap).length,
      11,
      "the gap is present at runtime; only the type checker refused it",
    );
  });
}
