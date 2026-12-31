/**
 * The perimeter freeze (vanilla-pod-js): the recursive freeze applied
 * immediately after validation, so a value crossing from unknown into
 * application state — and everything nested inside it — is read-only at
 * runtime and to the type checker. `structuredClone` gives a fresh copy,
 * not immutability; this is the half it is missing.
 *
 * @template T
 * @param {T} value the validated value to freeze in place
 * @returns {T} the same value, deeply frozen
 */
export function structuralFreeze(value) {
  if (value === null || typeof value !== "object") {
    return value;
  }
  for (const item of Object.values(value)) {
    structuralFreeze(item);
  }
  Object.freeze(value);
  return value;
}
