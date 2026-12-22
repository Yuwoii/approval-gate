import type { ApprovalGate, DenyReason, GateResult } from "../../src/index.js";

export type Canned = "ok" | DenyReason;

/**
 * Plays back two prepared lists, one result per call, and ignores the call completely. `leftOver` tells whether the
 * script made exactly the expected number of calls: above 0 it made fewer, below 0 more.
 */
export function cannedGate(authorize: Canned[], consume: Canned[]): ApprovalGate & { leftOver(): [number, number] } {
  const next = { authorize: 0, consume: 0 };
  const result = (canned: Canned | undefined): GateResult =>
    canned === "ok" ? { ok: true } : { ok: false, reason: canned ?? "internal_error" };
  return {
    authorize: async () => result(authorize[next.authorize++]),
    consume: async () => result(consume[next.consume++]),
    leftOver: () => [authorize.length - next.authorize, consume.length - next.consume],
  };
}
