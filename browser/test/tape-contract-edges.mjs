/**
 * The tape-contract edge battery (the contract's outer ring over
 * `browser/test/tape-contract.mjs`): the uint32 ceiling and its bounds at
 * nested and dormant variants, the DEPTH of object closure (extra keys in
 * members, topology, config), the enum form and the prototype-key
 * injections contained without polluting `Object.prototype`, the empty
 * `events` form (the empty form is the consumer's composition law), the
 * true-index naming at odd slab and event indices, the key-order law (the
 * freeze never reorders; canonical order is the producer's discipline),
 * the designed cross-field non-laws the downstream service owns
 * (`first_seq > last_seq`, empty rosters, empty seeds), the exact nested
 * error pairs for the member elements, and the unicode/RTL/emoji seeds.
 * Every row was written observe-first against the landed validator (the
 * probe `probe-tape-edges.mjs` runs preceded these pins); coverage pins,
 * not new behaviour. Plain assertions: the same module runs under bun and
 * in the browser.
 */
import { structuralFreeze } from "../web/structural-freeze.mjs";
import {
  validateTapeEvent,
  validateTapeRequest,
  validateTapeSlab,
} from "../web/validators.mjs";
import { assert, assertEqual, test } from "./harness.mjs";

const H1 = "00000000000000000000000000000001";
const H2 = "00000000000000000000000000000002";
const H3 = "00000000000000000000000000000003";
const RUN_ID = "0000000000000000000000000000000a";
const SEED_HASH = "0123456789abcdef0123456789abcdef";
const U32_MAX = 4294967295;
const U32_OVER = 4294967296;

/** A schema-conforming membership event, its members rebuilt per row. */
const MEMBERSHIP = {
  _type: "membership",
  at: 0,
  seq: 0,
  members: [
    { system: H1, node: H1, weight: 1 },
    { system: H2, node: H2, weight: 1 },
    { system: H3, node: H3, weight: 1 },
  ],
};

/** A schema-conforming slab envelope (its events set per row). */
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
  events: [],
};

/** A valid tick event with fields at their bounds. */
const BOUND_TICK = {
  _type: "tick",
  at: U32_MAX,
  seq: U32_MAX,
  host: H1,
  next_due: U32_MAX,
};

/**
 * The envelope composition law, mirrored from the contract battery: the
 * envelope, then each element; the first bad element is named by its true
 * slab and event indices.
 *
 * @param {Record<string, unknown>} slab the envelope to compose-check
 * @returns {null | { slab: number, event: number, errors: { instancePath: string, schemaPath: string }[] }}
 *   `null` when every element validates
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
 * Asserts a refusal carries at least one error pair, both JSON Pointers.
 *
 * @param {{ instancePath: string, schemaPath: string }[]} errors
 * @param {string} label
 * @returns {void}
 */
function assertErrorPairs(errors, label) {
  assert(errors.length > 0, `${label}: refused with at least one error`);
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
 * Registers the tape-contract edge batteries.
 *
 * @returns {void}
 */
export function registerTapeContractEdgesTests() {
  test("tape-contract-edges.uint32-ceiling-and-bounds-on-nested-and-dormant-variants", () => {
    // The 1612 lesson, at the tape schemas: the ceiling itself is accepted,
    // one past it is refused, as are the negative and the fraction; the
    // nested members' weight is the same validator shape as the top level,
    // and a dormant variant's uint32 fields reach the ceiling too.
    const atCeiling = { ...MEMBERSHIP, members: [{ system: H1, node: H1, weight: U32_MAX }] };
    assertEqual(
      validateTapeEvent(atCeiling).length,
      0,
      "a members weight at 2^32-1 validates",
    );
    for (const weight of [U32_OVER, -1, 1.5]) {
      const errors = validateTapeEvent({ ...MEMBERSHIP, members: [{ system: H1, node: H1, weight }] });
      assertErrorPairs(errors, `a members weight of ${weight}`);
      const first = errors[0];
      assert(
        first !== undefined && first.instancePath === "/members/0/weight",
        `the weight refusal names the nested path: ${JSON.stringify(errors)}`,
      );
      assert(
        first !== undefined && (first.schemaPath.includes("/members/elements/properties/weight/type")),
        `the weight refusal names its schema branch: ${JSON.stringify(errors)}`,
      );
    }
    assertEqual(
      validateTapeEvent({ ...BOUND_TICK, at: 0, seq: 0, next_due: 0 }).length,
      0,
      "the zero bounds validate",
    );
    assertEqual(
      validateTapeEvent({
        _type: "msg_drop",
        at: U32_MAX,
        seq: U32_MAX,
        id: U32_MAX,
        from: H1,
        to: H3,
        bytes: U32_MAX,
      }).length,
      0,
      "the dormant msg_drop variant takes every field to the ceiling",
    );
  });

  test("tape-contract-edges.nested-objects-are-closed-too", () => {
    // The landed matrix closes the three unions' top level; the closure is
    // deep: an undeclared key inside members, topology or config is
    // refused with the path naming the nesting.
    const memberExtra = validateTapeEvent({
      ...MEMBERSHIP,
      members: [{ system: H1, node: H1, weight: 1, extra: 1 }, ...MEMBERSHIP.members.slice(1)],
    });
    assertErrorPairs(memberExtra, "an undeclared key inside members");
    const firstMember = memberExtra[0];
    assert(
      firstMember !== undefined && firstMember.instancePath === "/members/0/extra",
      `the members refusal names the nested key: ${JSON.stringify(memberExtra)}`,
    );
    for (const [label, slab] of [
      ["topology", { ...SLAB, topology: { ...SLAB.topology, extra: true } }],
      ["config", { ...SLAB, config: { ...SLAB.config, extra: 7 } }],
    ]) {
      const errors = validateTapeSlab(slab);
      assertErrorPairs(errors, `an undeclared key inside ${label}`);
      const first = errors[0];
      assert(
        first !== undefined && first.instancePath.startsWith(`/${label}/`),
        `the ${label} refusal names its nested key: ${JSON.stringify(errors)}`,
      );
    }
    assertEqual(
      validateTapeEvent({ ...MEMBERSHIP, members: [{ system: H1, node: H1, weight: 1 }] }).length,
      0,
      "the without-extras control validates",
    );
  });

  test("tape-contract-edges.enum-outcome-refused-and-prototype-keys-contained", () => {
    // The enum form: only the two words of the contract.
    const dropped = validateTapeEvent({
      _type: "msg_recv",
      at: 1,
      seq: 1,
      id: 1,
      from: H1,
      to: H2,
      outcome: "dropped",
    });
    assertErrorPairs(dropped, "an outcome outside the enum");
    const first = dropped[0];
    assert(
      first !== undefined && first.schemaPath.includes("/outcome/enum"),
      `the enum refusal names the enum: ${JSON.stringify(dropped)}`,
    );
    assertEqual(
      validateTapeEvent({
        _type: "msg_recv",
        at: 1,
        seq: 1,
        id: 1,
        from: H1,
        to: H2,
        outcome: "ignored",
      }).length,
      0,
      "the ignored outcome validates",
    );
    // The injection keys, as JSON-parsed own properties (parse never
    // invokes a setter, so a `__proto__` key lands as an own data
    // property): refused as undeclared extras, and Object.prototype is
    // untouched afterwards.
    assert(!("polluted" in Object.prototype), "the prototype starts unpolluted");
    for (const key of ["__proto__", "constructor", "hasOwnProperty", "polluted"]) {
      const record = JSON.parse(
        `{"_type":"tick","at":0,"seq":0,"host":"x","next_due":1,"${key}":{"poison":1}}`,
      );
      const errors = validateTapeEvent(record);
      assertErrorPairs(errors, `an own ${key} key`);
      const firstError = errors[0];
      assert(
        firstError !== undefined && firstError.instancePath === `/${key}`,
        `the ${key} injection is refused as an undeclared extra: ${JSON.stringify(errors)}`,
      );
    }
    assert(
      !("polluted" in Object.prototype),
      "no injection reached Object.prototype",
    );
    // The unknown-discriminator injection, contained by the closed union.
    assertErrorPairs(
      validateTapeEvent(JSON.parse('{"_type":"__proto__","at":1}')),
      "a _type of __proto__",
    );
  });

  test("tape-contract-edges.empty-form-elements-and-empties-compose-cleanly", () => {
    // The empty form: the envelope is blind to element contents; the
    // composition law is the consumer's. Empty arrays are valid forms.
    const empty = { ...SLAB, events: [] };
    assertEqual(validateTapeSlab(empty).length, 0, "an empty events array validates");
    assertEqual(firstBadEvent(empty), null, "the empty envelope composes to no refusal");
    const nonObjects = [null, 42, "tick", [1], { _type: "tick", at: 0, seq: 0, host: H1, next_due: 1 }];
    const mixed = { ...SLAB, events: nonObjects };
    assertEqual(
      validateTapeSlab(mixed).length,
      0,
      "the envelope accepts non-object elements (the empty form)",
    );
    const named = firstBadEvent(mixed);
    assert(named !== null, "the composition names the first non-object element");
    if (named === null) {
      return;
    }
    assertEqual(named.event, 0, "the true index of the first non-object element");
    assert(
      named.errors.some((error) => error.schemaPath.includes("/discriminator")),
      `the non-object element carries the discriminator refusal: ${JSON.stringify(named.errors)}`,
    );
    const notAnArray = validateTapeSlab({ ...SLAB, events: "nope" });
    assertErrorPairs(notAnArray, "a non-array events field");
    const firstEnvelope = notAnArray[0];
    assert(
      firstEnvelope !== undefined && firstEnvelope.instancePath === "/events",
      `the non-array refusal names events: ${JSON.stringify(notAnArray)}`,
    );
    assertEqual(
      validateTapeEvent({ ...MEMBERSHIP, members: [] }).length,
      0,
      "an empty members array validates structurally (the empty-roster law is the service's)",
    );
  });

  test("tape-contract-edges.first-bad-event-named-at-odd-slab-and-event-indices", () => {
    // The fail-closed naming gives the TRUE indices wherever the bad
    // element sits: slab 7, and the bad event at index 5 of six.
    const corrupt = { _type: "msg_send", at: 5, seq: 5, id: 1, from: H1, to: H2, sent: 5, bytes: 29 };
    const slate = {
      ...SLAB,
      index: 7,
      events: [
        { _type: "tick", at: 0, seq: 0, host: H1, next_due: 1 },
        { _type: "tick", at: 1, seq: 1, host: H1, next_due: 2 },
        { _type: "tick", at: 2, seq: 2, host: H1, next_due: 3 },
        { _type: "tick", at: 3, seq: 3, host: H1, next_due: 4 },
        { _type: "tick", at: 4, seq: 4, host: H1, next_due: 5 },
        corrupt,
      ],
    };
    const named = firstBadEvent(slate);
    assert(named !== null, "the composition finds the odd-position element");
    if (named === null) {
      return;
    }
    assertEqual(named.slab, 7, "the true odd slab index");
    assertEqual(named.event, 5, "the true odd event index");
    const first = named.errors[0];
    assert(
      first !== undefined && first.schemaPath.includes("/arrive"),
      `the refusal names the missing field: ${JSON.stringify(named.errors)}`,
    );
    // A later index with earlier corruption absent: the naming walks.
    const late = { ...slate, events: [...slate.events.slice(0, 5)] };
    assertEqual(firstBadEvent(late), null, "removing the corrupt element composes clean");
  });

  test("tape-contract-edges.key-order-is-producer-discipline-freeze-never-reorders", () => {    // The byte identity compares JSON.stringify, so it is exact for the
    // order the producer wrote — and the freeze NEVER reorders: a record
    // built with shuffled keys validates, round trips byte-identical to
    // its own wire, and stays frozen.
    const canonical = { _type: "tick", at: 10, seq: 1, host: H1, next_due: 25 };
    const shuffled = { next_due: 25, host: H1, seq: 1, at: 10, _type: "tick" };
    const wire = JSON.stringify(shuffled);
    assert(wire !== JSON.stringify(canonical), "the shuffled wire differs from the canonical wire");
    assertEqual(
      validateTapeEvent(shuffled).length,
      0,
      "a shuffled-key record validates (order is not law at validation)",
    );
    const frozen = structuralFreeze(JSON.parse(wire));
    assertEqual(JSON.stringify(frozen), wire, "the freeze preserves the producer's key order");
    assert(Object.isFrozen(frozen), "the shuffled record is frozen");
    // Reversed twice is canonical again: the discipline is positional, not
    // alphabetical.
    const reversed = {
      next_due: 25,
      host: H1,
      seq: 1,
      at: 10,
      _type: "tick",
    };
    assertEqual(
      JSON.stringify(structuralFreeze(JSON.parse(JSON.stringify(reversed)))),
      JSON.stringify(reversed),
      "the reversed round trip preserves the reversed order",
    );
  });

  test("tape-contract-edges.cross-field-laws-live-downstream-first-seq-above-last-seq", () => {
    // DISPOSITION (observe-first): the contract layer is structural only —
    // JTD cannot express cross-field invariants, so `first_seq > last_seq`,
    // an empty roster and an empty seed are ACCEPTED here by design. The
    // continuity laws (`first_seq` = prior `last_seq` + 1, the roster and
    // seed refusals) are the backend service's named `tape_refusal` path
    // (plan section 1.2 protocol 1 and 3); this row pins the boundary so a
    // surprise refusal at this layer surfaces immediately.
    const crossed = { ...SLAB, first_seq: 100, last_seq: 10 };
    assertEqual(
      validateTapeSlab(crossed).length,
      0,
      "first_seq above last_seq is structurally accepted (cross-field laws live downstream)",
    );
    assertEqual(firstBadEvent(crossed), null, "the crossed envelope composes to no refusal");
    assertEqual(
      validateTapeRequest({ _type: "tape_open", seed: "", topology: { members: [] } }).length,
      0,
      "an empty seed and roster are structurally accepted at the request layer",
    );
  });

  test("tape-contract-edges.nested-members-error-pairs-name-the-element-path", () => {
    // The RFC 8927 §3.3 pairs inside a nested elements form name the
    // element index and the field: the observed shapes for a wrong-typed
    // and a missing weight inside members[1].
    const wrong = validateTapeEvent({
      ...MEMBERSHIP,
      members: [
        { system: H1, node: H1, weight: 1 },
        { system: H2, node: H2, weight: "1" },
      ],
    });
    assertErrorPairs(wrong, "a wrong-typed nested weight");
    const first = wrong[0];
    assert(
      first !== undefined && first.instancePath === "/members/1/weight",
      `the wrong-typed pair names the element index: ${JSON.stringify(wrong)}`,
    );
    assert(
      first !== undefined && first.schemaPath.endsWith("/elements/properties/weight/type"),
      `the wrong-typed pair names the schema branch: ${JSON.stringify(wrong)}`,
    );
    const absent = validateTapeEvent({
      ...MEMBERSHIP,
      members: [{ system: H2, node: H2 }],
    });
    assertErrorPairs(absent, "a missing nested weight");
    const firstAbsent = absent[0];
    assert(
      firstAbsent !== undefined && firstAbsent.instancePath === "/members/0",
      `a missing property is refused at the element itself: ${JSON.stringify(absent)}`,
    );
    assert(
      firstAbsent !== undefined && firstAbsent.schemaPath.includes("/elements/properties/weight"),
      `the missing property names its nested branch: ${JSON.stringify(absent)}`,
    );
  });

  test("tape-contract-edges.unicode-rtl-emoji-seeds-validate-and-round-trip", () => {
    // The seed is an arbitrary string the operator types (the plan's law):
    // emoji (a surrogate pair), Arabic (RTL), an RTL override, a lone
    // high surrogate, a combining accent and the empty string. Each must
    // validate and round trip through stringify, parse, validate and
    // freeze byte-identically.
    const seeds = ["🎲", "مفتاح", "seed‮evil", "\uD800lone", "caf\u00e9\u0301", ""];
    for (const seed of seeds) {
      const slab = { ...SLAB, seed };
      assertEqual(
        validateTapeSlab(slab).length,
        0,
        `the seed ${JSON.stringify(seed)} validates`,
      );
      const wire = JSON.stringify(slab);
      assertEqual(
        validateTapeSlab(JSON.parse(wire)).length,
        0,
        `the seed ${JSON.stringify(seed)} validates after the trip`,
      );
      const frozen = structuralFreeze(JSON.parse(wire));
      assertEqual(
        JSON.stringify(frozen),
        wire,
        `the seed ${JSON.stringify(seed)} round trips byte-identically`,
      );
    }
  });
}
