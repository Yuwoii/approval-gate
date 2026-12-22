import { createApprovalGate, type ApprovalGate, type GateOptions, type GateResult } from "../src/index.js";

export type GateFactory = (options: GateOptions) => ApprovalGate;

/** Gives the same answer to everything, without looking at the call. */
const always = (result: GateResult) => (_options?: GateOptions): ApprovalGate => ({
  authorize: async () => result,
  consume: async () => result,
});

export const noGate = always({ ok: true });
export const denyAll = always({ ok: false, reason: "denied" });

export const gates: { name: string; factory: GateFactory }[] = [
  { name: "no-gate", factory: noGate },
  { name: "deny-all", factory: denyAll },
  { name: "core", factory: createApprovalGate },
];
