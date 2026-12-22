import type { ApprovalRequest, Decision, GateResult } from "../types.js";

/**
 * Does this decision approve this request?
 *
 * - `wrong_request` unless the decision names exactly this request; malformed input that names none is `wrong_request`
 *   too. Otherwise `wrong_approver` if the identity is not exactly one of `request.approvers`. Otherwise `denied`
 *   unless the verdict is exactly `"approve"`. Otherwise ok.
 * - Pure and total: malformed input from a channel (missing fields, other types) is a refusal, not an exception.
 * - Identities are compared exactly, without trimming or case folding.
 * - It does not look at the clock.
 */
export function checkDecision(request: ApprovalRequest, decision: Decision): GateResult {
  let requestId: unknown;
  let approverId: unknown;
  let verdict: unknown;
  try {
    ({ requestId, approverId, verdict } = decision);
  } catch {
    return { ok: false, reason: "wrong_request" }; // null, undefined or a getter that throws
  }
  // The type checks keep a missing field from matching a request or a list that is itself incomplete.
  if (typeof requestId !== "string" || requestId !== request.id) return { ok: false, reason: "wrong_request" };
  if (typeof approverId !== "string" || !request.approvers.includes(approverId)) {
    return { ok: false, reason: "wrong_approver" };
  }
  return verdict === "approve" ? { ok: true } : { ok: false, reason: "denied" };
}
