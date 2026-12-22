import { NotImplementedError } from "../errors.js";
import type { Redactor } from "../types.js";

/**
 * Replaces secrets with `[REDACTED]`.
 *
 * - Literals: every occurrence of a configured value, also when one literal contains another or two occurrences
 *   overlap. No part of any of them remains. Construction throws `RangeError` for a literal shorter than 4 characters
 *   or contained in `[REDACTED]`.
 * - Shapes: PEM private keys (whole block); the value after `Authorization: Bearer` or `Authorization: Basic`, and
 *   after `Bearer` or `Basic` anywhere if it is 16 or more characters without a space; the password in
 *   `scheme://user:pass@host`; JWTs; tokens starting `ghp_`, `gho_`, `ghu_`, `ghs_`, `ghr_`, `github_pat_`, `sk-ant-`,
 *   `xoxb-`, `xoxp-`; the value in `key=value` and `key: value` when the key contains `password`, `passwd`, `secret`,
 *   `token`, `api_key`, `apikey` or `private_key` (any case, `-` for `_`).
 * - Only the secret is replaced; the key, the scheme and the text around it stay. After a header or a key, a value ends
 *   at the next whitespace or, if it starts with a quotation mark, at the closing one. Whether those marks stay is
 *   open.
 * - Ordinary text stays as it is: "the token expired", "Basic training" and `/etc/secrets/readme` are unchanged.
 * - `value` covers nested objects and arrays, including keys. An own key named `__proto__` is kept like any other. A
 *   value under a sensitive key name is replaced whole, whatever its type. Elsewhere, cycles and values JSON cannot
 *   hold, `NaN` included, become a marker string of 1 to 40 characters instead of an exception. The marker repeats
 *   nothing from the value.
 * - Applying it twice gives the same result as once. Each 1 MB input in the tests finishes within 2 seconds.
 */
export function createRedactor(options: { literals: readonly string[] }): Redactor {
  throw new NotImplementedError("createRedactor", 9);
}
