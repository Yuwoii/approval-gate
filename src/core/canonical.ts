import { CanonicalizationError } from "../errors.js";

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
  return write(value, []);
}

/**
 * Deepest nesting of arrays and objects that is accepted. A fixed number, because the depth at which the stack runs out
 * depends on the caller. The gate copies, redacts and logs what is accepted here, so it must be safe for that too.
 */
export const MAX_DEPTH = 200;

/** `ancestors` are the containers around `value`: meeting one again is a cycle, meeting a sibling again is not. */
function write(value: unknown, ancestors: readonly object[]): string {
  if (value === null || typeof value === "boolean") return String(value);
  // JSON.stringify escapes quotes, backslashes and lone surrogates, so different strings stay different.
  if (typeof value === "string") return JSON.stringify(value);
  if (typeof value === "number" && Number.isFinite(value)) return String(value); // "0" for -0
  if (typeof value !== "object") throw new CanonicalizationError(`unsupported value: ${typeof value}`);

  if (ancestors.includes(value)) throw new CanonicalizationError("the value contains itself");
  if (ancestors.length >= MAX_DEPTH) throw new CanonicalizationError(`more than ${MAX_DEPTH} levels of nesting`);
  const inside = [...ancestors, value];

  if (Array.isArray(value)) {
    // Own keys of a plain dense array: its indices and "length". Counting first avoids walking a huge sparse one.
    if (Object.getPrototypeOf(value) !== Array.prototype || Reflect.ownKeys(value).length !== value.length + 1) {
      throw new CanonicalizationError("not a plain array");
    }
    const items: string[] = [];
    for (let i = 0; i < value.length; i++) items.push(write(dataProperty(value, i), inside));
    return `[${items.join(",")}]`;
  }

  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) throw new CanonicalizationError("not a plain object");
  const members: string[] = [];
  for (const key of Reflect.ownKeys(value).sort(byCodeUnit)) {
    if (typeof key === "symbol") throw new CanonicalizationError("symbol as a key");
    const member = dataProperty(value, key);
    if (member !== undefined) members.push(`${JSON.stringify(key)}:${write(member, inside)}`);
  }
  return `{${members.join(",")}}`;
}

/** Reads through the descriptor, so that a getter is refused and not run. */
function dataProperty(target: object, key: string | number): unknown {
  const property = Object.getOwnPropertyDescriptor(target, key);
  if (!property?.enumerable || !("value" in property)) {
    throw new CanonicalizationError("a missing, hidden or computed property");
  }
  return property.value;
}

/** Any fixed order works. Not `localeCompare`: it treats some different strings as equal. */
function byCodeUnit(a: string | symbol, b: string | symbol): number {
  if (typeof a === "symbol" || typeof b === "symbol") return 0; // refused by the caller
  return a < b ? -1 : a > b ? 1 : 0;
}
