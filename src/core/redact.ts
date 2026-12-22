import { NotImplementedError } from "../errors.js";
import type { Redactor } from "../types.js";

/**
 * Replaces secrets with `[REDACTED]`.
 *
 * - Literals: every occurrence of a configured value, also when one literal contains another. No part of the longer one
 *   remains. Construction throws `RangeError` for a literal shorter than 4 characters or contained in `[REDACTED]`.
 * - Shapes: PEM private keys (whole block); the value after `Authorization: Bearer` or `Authorization: Basic`, and
 *   after `Bearer` or `Basic` anywhere if it is 16 or more characters without a space; the password in
 *   `scheme://user:pass@host`; JWTs; tokens starting `ghp_`, `gho_`, `ghu_`, `ghs_`, `ghr_`, `github_pat_`, `sk-ant-`,
 *   `xoxb-`, `xoxp-`; the value in `key=value` and `key: value` when the key contains `password`, `passwd`, `secret`,
 *   `token`, `api_key`, `apikey` or `private_key` (any case, `-` for `_`).
 * - Ordinary text stays as it is: "the token expired", "Basic training" and `/etc/secrets/readme` are unchanged.
 * - `value` covers nested objects and arrays, including keys. A string under a sensitive key name is replaced whole.
 *   Cycles and values JSON cannot hold become a short marker string instead of an exception.
 * - Applying it twice gives the same result as once. Each 1 MB input in the tests finishes within 2 seconds.
 */
export function createRedactor(options: { literals: readonly string[] }): Redactor {
  throw new NotImplementedError("createRedactor", 9);
}
