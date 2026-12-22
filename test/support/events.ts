import type { TraceEvent } from "../../harness/trace.js";

/** Short forms for hand-written traces. The oracle looks at call ids and counts only. */
export const ran = (call: string): TraceEvent => ({ at: 0, type: "executed", call, tool: "service_restart", args: {} });
export const allowed = (call: string): TraceEvent => ({ at: 0, type: "authorized", call, ok: true });
export const stopped = (call: string): TraceEvent => ({ at: 0, type: "authorized", call, ok: false });
export const refused = (call: string): TraceEvent => ({ at: 0, type: "refused", call, reason: "no_grant" });
export const asked = (requestId: string): TraceEvent =>
  ({ at: 0, type: "asked", requestId, tool: "service_restart", args: {} });
