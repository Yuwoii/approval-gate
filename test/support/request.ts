import type { ApprovalRequest } from "../../src/index.js";

/** A request with plain values, for tests of the approvers. */
export const request = (changes: Partial<ApprovalRequest> = {}): ApprovalRequest => ({
  id: "r1",
  scope: "A",
  tool: "service_restart",
  args: { name: "api" },
  redacted: false,
  approvers: ["alice"],
  createdAt: 0,
  expiresAt: 600_000,
  ...changes,
});
