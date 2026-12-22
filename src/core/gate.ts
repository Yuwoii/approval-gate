import { NotImplementedError } from "../errors.js";
import type { ApprovalGate, ApproverChannel, AuditLog, Clock, IdSource, Redactor, ToolPolicy } from "../types.js";

export interface GateOptions {
  /** Policy per tool name. A tool that is not listed is refused. */
  tools: ReadonlyMap<string, ToolPolicy>;
  channel: ApproverChannel;
  redactor: Redactor;
  audit: AuditLog;
  clock: Clock;
  newId: IdSource;
  /** No decision within this time means no. Default 600_000. */
  requestTimeoutMs?: number;
  /** How long an approval can be used. Default 120_000. */
  grantTtlMs?: number;
}

/**
 * Outcomes of `authorize`:
 *
 * | Situation | Result | Is the channel asked? |
 * |---|---|---|
 * | Tool not in `tools` | `unknown_tool` | no |
 * | `read` tool | ok | no |
 * | `act` tool with a top-level key not in `args`, even if its value is `undefined` | `undeclared_args` | no |
 * | `act` tool, arguments cannot be canonicalised | `bad_args` | no |
 * | Signal already aborted | `aborted` | no |
 * | Fingerprint cannot be read | `fingerprint_error` | no |
 * | Channel rejects or throws | `channel_error` | yes |
 * | No decision before `expiresAt` | `timeout` | yes |
 * | Signal aborts while waiting | `aborted` | yes |
 * | Decision fails `checkDecision` | its reason | yes |
 * | Valid approval | ok, and one grant exists | yes |
 *
 * - If several of the first five rows apply, the upper one is reported.
 * - A missing declared argument is not the gate's business; the tool's schema handles it.
 * - Every `authorize` of an `act` tool asks anew. An existing grant never answers it.
 * - The fingerprint a grant carries was read **before** the request was shown. A change while the card is open
 *   therefore counts as a change.
 * - The timeout covers everything up to the decision, including the fingerprint: `createdAt` is the time at which
 *   `authorize` was called. A decision that arrives when `now >= expiresAt` is too late. A timeout or an abort while
 *   the fingerprint is being read gives `timeout` or `aborted` without a request, and the signal passed to
 *   `fingerprint` is aborted.
 * - Once a valid approval has arrived in time, a later timeout or abort no longer changes the result.
 * - After a timeout or an abort, a late decision has no effect: no grant, no unhandled rejection. The signal passed to
 *   `ask` is aborted, and no timer is left running after any outcome.
 * - A wrong approver or wrong request ends the request. The channel is expected to filter earlier; this is the second
 *   check.
 * - The request's `args` are redacted for display. Grants and `fingerprint` use the real arguments.
 * - The call is fixed when `authorize` or `consume` is entered; later changes to the caller's objects have no effect.
 * - Concurrent requests are independent. Each gets its own id from `newId`.
 *
 * Outcomes of `consume`: `read` tools are ok without a grant. `unknown_tool`, `undeclared_args`, `bad_args` and
 * `aborted` as above, with the same precedence and without touching any grant. Otherwise the result of the grant, using
 * the policy's `fingerprint` for the current state. `consume` does not hang on a slow target: an abort while the
 * fingerprint is being read gives `aborted`, and a fingerprint that has not settled `grantTtlMs` after the call gives
 * `no_grant`. The grant is gone in both cases, the signal passed to `fingerprint` is aborted, and no timer is left.
 *
 * Audit: every `authorize` and `consume` call appends exactly one entry before it returns. If appending fails, a result
 * that would have been ok becomes `audit_error`; a refusal keeps its reason. After an `audit_error`, no usable grant
 * from that call remains, and a grant that was consumed stays consumed. An approval cannot be used before its audit
 * entry has been written: until then `consume` gives `no_grant`, and the grant's lifetime starts when it can be used. A
 * sink that never settles blocks the call; it never lets it through.
 *
 * An entry holds the scope, tool and real arguments of the call (the audit log redacts them) and the result as it
 * stands before the write. An `authorize` entry has a `requestId` if the channel was asked, and an `approverId` if a
 * decision arrived in time, also when that decision was refused. All other entries, including every `consume` entry,
 * have neither.
 *
 * Neither method rejects. A failure with no reason of its own, such as a redactor that throws, is `internal_error`. The
 * one exception is `NotImplementedError`, which passes through while the core is incomplete.
 */
export function createApprovalGate(options: GateOptions): ApprovalGate {
  throw new NotImplementedError("createApprovalGate", 6);
}
