import { CanonicalizationError } from "../errors.js";
import type { Clock, GateResult, ToolCall } from "../types.js";
import { canonicalize } from "./canonical.js";

interface Grant {
  fingerprint: string;
  expiresAt: number;
}

/**
 * A grant is permission for one execution of one call. A call matches only if scope, tool and canonical arguments are
 * all equal. The three are compared as separate things: moving characters from one to another never yields a match.
 *
 * - `n` identical `create` calls allow `n` executions. Of several identical grants the newest is spent
 *   first: it was given for the latest state of the target, and the older ones expire sooner.
 * - Expired grants do not accumulate without bound in a long-running process. No test covers this, because the class
 *   exposes no count. Every `create` drops all expired grants.
 */
export class GrantStore {
  readonly #clock: Clock;
  readonly #ttlMs: number;
  /** By call. The newest grant is the last of its list. */
  readonly #grants = new Map<string, Grant[]>();

  constructor(options: { clock: Clock; ttlMs: number }) {
    this.#clock = options.clock;
    this.#ttlMs = options.ttlMs;
  }

  /**
   * Records a grant that expires `ttlMs` after the clock's current time. Later changes to the caller's `args` object
   * do not affect it. Throws `CanonicalizationError` if the arguments cannot be canonicalised.
   */
  create(call: ToolCall, fingerprint: string): void {
    const key = keyOf(call);
    this.#dropExpired();
    const grant = { fingerprint, expiresAt: this.#clock.now() + this.#ttlMs };
    this.#grants.set(key, [...(this.#grants.get(key) ?? []), grant]);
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
  async consume(call: ToolCall, currentFingerprint: () => Promise<string>): Promise<GateResult> {
    let key: string;
    try {
      key = keyOf(call);
    } catch (error) {
      if (error instanceof CanonicalizationError) return { ok: false, reason: "bad_args" };
      throw error;
    }

    // Taken out before the first wait, and never put back: a call that overlaps this one finds nothing.
    const grant = this.#take(key);
    if (!grant) return { ok: false, reason: "no_grant" };

    let current: unknown;
    try {
      current = await currentFingerprint();
    } catch {
      // stays undefined
    }
    if (!this.#isLive(grant)) return { ok: false, reason: "no_grant" }; // reading may have taken long
    if (typeof current !== "string") return { ok: false, reason: "fingerprint_error" };
    return current === grant.fingerprint ? { ok: true } : { ok: false, reason: "target_changed" };
  }

  #take(key: string): Grant | undefined {
    const grants = this.#grants.get(key) ?? [];
    let grant = grants.pop();
    while (grant && !this.#isLive(grant)) grant = grants.pop();
    if (grants.length === 0) this.#grants.delete(key);
    return grant;
  }

  #isLive(grant: Grant): boolean {
    return this.#clock.now() < grant.expiresAt;
  }

  #dropExpired(): void {
    for (const [key, grants] of this.#grants) {
      const live = grants.filter((grant) => this.#isLive(grant));
      if (live.length > 0) this.#grants.set(key, live);
      else this.#grants.delete(key);
    }
  }
}

/** JSON keeps the three parts apart whatever characters they contain. */
const keyOf = ({ scope, tool, args }: ToolCall) => JSON.stringify([scope, tool, canonicalize(args)]);
