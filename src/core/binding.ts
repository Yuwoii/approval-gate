import { NotImplementedError } from "../errors.js";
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
  throw new NotImplementedError("checkDecision", 5);
}
