/**
 * The contracts' edge batteries (`browser/README.md`, Contracts), pinned
 * observe-first from the probe `.tmp/probe-validators.mjs` (tee `_57`):
 * the numeric and structural edges the landed rejection matrix does not
 * name.
 *
 * 1. `contracts.uint32-fails-closed-above-two-power-32` — every uint32
 *    field accepts exactly the whole numbers in [0, 4294967295] and
 *    rejects 2^32 itself, anything above, negatives, non-integers and NaN,
 *    each with its error pair.
 * 2. `contracts.empty-form-and-prototype-injection-fail-closed` — the
 *    empty form (null, an array, a primitive, the bare empty object) is
 *    rejected with an error pair; a `__proto__` or `constructor` member
 *    smuggled through `JSON.parse` — the reload path's realistic shape of
 *    the attack — is rejected as an undeclared property, never treated as
 *    prototype wiring.
 *
 * Plain assertions: the same module runs under bun and in the browser.
 */
import { validateJournalRecord, validateSimEvent } from "../web/validators.mjs";
import { assert, assertEqual, test } from "./harness.mjs";

const HOST = "00000000000000000000000000000001";

/**
 * One sample tick record at the caller's `at`.
 *
 * @param {number} at
 * @returns {Record<string, unknown>}
 */
function tickAt(at) {
  return { kind: "tick", host: HOST, at };
}

/**
 * Registers the contracts' edge batteries.
 *
 * @returns {void}
 */
export function registerContractsEdgesTests() {
  test("contracts.uint32-fails-closed-above-two-power-32", () => {
    for (const at of [0, 1, 4294967294, 4294967295]) {
      assertEqual(
        validateSimEvent(tickAt(at)).length,
        0,
        `the uint32 bound accepts ${at}`,
      );
    }
    for (const at of [4294967296, 4294967297, -1, 10.5, 9007199254740992]) {
      const errors = validateSimEvent(tickAt(at));
      assert(
        errors.length > 0,
        `the uint32 bound rejects ${at} with an error pair`,
      );
      assert(
        errors[0]?.instancePath === "/at",
        `the rejection names the field: ${JSON.stringify(errors)}`,
      );
    }
    // NaN is a number that is no whole number, and the journal record's
    // uint32 fields obey the same bound.
    assert(validateSimEvent(tickAt(Number.NaN)).length > 0, "NaN is rejected");
    assertEqual(
      validateJournalRecord({ host: HOST, seq: 4294967295, applied_slot: 1, saved_at: 1, journal_b64: "AA==" }).length,
      0,
      "the journal's uint32 accepts its own bound",
    );
    assert(
      validateJournalRecord({ host: HOST, seq: 4294967296, applied_slot: 1, saved_at: 1, journal_b64: "AA==" }).length > 0,
      "the journal's uint32 rejects 2^32",
    );
    assert(
      validateJournalRecord({ host: HOST, seq: 1, applied_slot: 1, saved_at: -1, journal_b64: "AA==" }).length > 0,
      "the journal's uint32 rejects a negative",
    );
  });

  test("contracts.empty-form-and-prototype-injection-fail-closed", () => {
    for (const instance of [null, [], 7, "tick", {}, true]) {
      const errors = validateSimEvent(instance);
      assert(
        errors.length > 0,
        `the empty form is rejected: ${JSON.stringify(instance)}`,
      );
      const first = errors[0];
      if (first === undefined) {
        throw new Error("the refusal carries an error");
      }
      assert(
        typeof first.instancePath === "string" && typeof first.schemaPath === "string",
        `the refusal carries its pairs: ${JSON.stringify(errors)}`,
      );
    }
    // The journal record's null instance is rejected too.
    assert(validateJournalRecord(null).length > 0, "the journal records reject null");
    // A parsed `__proto__` is an own enumerable property, and the closed
    // mapping rejects it as an undeclared property.
    const parsed = JSON.parse(`{"kind":"tick","host":"${HOST}","at":1,"__proto__":{"polluted":true}}`);
    assert(
      Object.prototype.propertyIsEnumerable.call(parsed, "__proto__"),
      "the parsed __proto__ is an own enumerable property",
    );
    const protoRefusal = validateSimEvent(parsed);
    assert(
      protoRefusal.some((error) => error.instancePath === "/__proto__"),
      `parsed __proto__ is rejected by name: ${JSON.stringify(protoRefusal)}`,
    );
    const constructorRefusal = validateSimEvent(
      JSON.parse(`{"kind":"tick","host":"${HOST}","at":1,"constructor":{"polluted":true}}`),
    );
    assert(
      constructorRefusal.some((error) => error.instancePath === "/constructor"),
      `parsed constructor is rejected by name: ${JSON.stringify(constructorRefusal)}`,
    );
    // And the object-literal shape of the attack.
    const literal = /** @type {Record<string, unknown>} */ ({ kind: "tick", host: HOST, at: 1 });
    Object.defineProperty(literal, "__proto__", {
      value: { polluted: true },
      enumerable: true,
      configurable: true,
    });
    assert(
      validateSimEvent(literal).length > 0,
      "the literal __proto__ is rejected",
    );
  });
}
