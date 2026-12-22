import { NotImplementedError } from "../errors.js";
import type { Clock, GateResult, ToolCall } from "../types.js";

/**
 * A grant is permission for one execution of one call. A call matches only if scope, tool and canonical arguments are
 * all equal. The three are compared as separate things: moving characters from one to another never yields a match.
 *
 * - `n` identical `create` calls allow `n` executions. If identical grants differ in fingerprint or age, which one is
 *   spent first is open; document the choice.
 * - Expired grants do not accumulate without bound in a long-running process. No test covers this, because the class
 *   exposes no count.
 */
export class GrantStore {
  constructor(options: { clock: Clock; ttlMs: number }) {
    throw new NotImplementedError("GrantStore", 2);
  }

  /**
   * Records a grant that expires `ttlMs` after the clock's current time. Later changes to the caller's `args` object
   * do not affect it. Throws `CanonicalizationError` if the arguments cannot be canonicalised.
   */
  create(call: ToolCall, fingerprint: string): void {
    throw new NotImplementedError("GrantStore.create", 2);
  }

  /**
   * - Returns ok at most once per grant, no matter how many calls overlap or how long their fingerprints take.
   * - A grant is valid while `now < expiresAt`. At `expiresAt` it is expired. This must hold when `consume` is called
   *   and when it returns ok.
   * - Never created, used, expired, or belonging to another scope, tool or arguments: `no_grant`. In that case
   *   `currentFingerprint` need not be called.
   * - A grant that has expired by the time the result is decided gives `no_grant`, whatever the fingerprint did.
   * - Fingerprint differs from the one given to `create`: `target_changed`. Fingerprint rejects or throws:
   *   `fingerprint_error`. In both cases the grant is gone, even if the target later changes back.
   * - Arguments that cannot be canonicalised: `bad_args`. No grant is affected.
   */
  consume(call: ToolCall, currentFingerprint: () => Promise<string>): Promise<GateResult> {
    throw new NotImplementedError("GrantStore.consume", 2);
  }
}
