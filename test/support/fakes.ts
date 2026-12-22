import type { ApprovalGate, GateResult, ToolCall } from "../../src/index.js";

interface GateCall {
  method: "authorize" | "consume";
  call: ToolCall;
  signal: AbortSignal;
}

/** A gate that records how it was called and always answers the same. */
export function fakeGate(answer: () => Promise<GateResult>): ApprovalGate & { calls: GateCall[] } {
  const calls: GateCall[] = [];
  return {
    calls,
    authorize(call, signal) {
      calls.push({ method: "authorize", call, signal });
      return answer();
    },
    consume(call, signal) {
      calls.push({ method: "consume", call, signal });
      return answer();
    },
  };
}
