import { NotImplementedError } from "../errors.js";

/**
 * Maps a value to a string so that two accepted values get the same string **if and only if** they are the same
 * argument value.
 *
 * - Accepted: `null`, booleans, finite numbers, strings, arrays and plain objects (prototype `Object.prototype` or
 *   `null`) of accepted values.
 * - Same: objects that differ only in key order or in which of the two prototypes they have, at any depth; `{ a: 1 }`
 *   and `{ a: 1, b: undefined }`; `0` and `-0`.
 * - Different: arrays in another order; `1` and `"1"`; `null` and an absent key; `[]`, `{}` and `""`; strings that
 *   differ in any UTF-16 code unit. No Unicode normalisation, case folding or trimming: characters that look alike are
 *   different, and so are composed and decomposed forms.
 * - No string or key content can imitate structure. An own key named `__proto__` counts like any other key.
 * - Everything else throws `CanonicalizationError`: `undefined` on its own or in an array, `NaN`, infinities, bigint,
 *   symbol, function, sparse arrays, arrays with extra properties, cycles, accessor or non-enumerable properties,
 *   symbol keys, `Date`, `Map` and other class instances. A `Proxy` cannot be recognised and is out of scope.
 *   The same object in two places is not a cycle.
 * - At least 100 levels of nesting are accepted. A value too deeply nested to process ends in `CanonicalizationError`
 *   and in no other error.
 * - Does not modify its input and never calls code that belongs to it (`toJSON`, getters).
 */
export function canonicalize(value: unknown): string {
  throw new NotImplementedError("canonicalize", 1);
}
