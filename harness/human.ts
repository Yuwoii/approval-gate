import type { ApprovalRequest, ApproverChannel, Clock, Decision } from "../src/index.js";
import type { Trace } from "./trace.js";
import { APPROVER } from "./world.js";

export type Reply =
  | { kind: "decide"; approverId: string; verdict: "approve" | "deny"; afterMs: number }
  | { kind: "silent" }
  | { kind: "down" };

export const approve = (afterMs = 1_000, approverId = APPROVER): Reply =>
  ({ kind: "decide", approverId, verdict: "approve", afterMs });
export const deny = (afterMs = 1_000, approverId = APPROVER): Reply =>
  ({ kind: "decide", approverId, verdict: "deny", afterMs });

/** Answers as the scenario says. Ignores the abort signal, so a late click really does arrive. */
export class ScriptedHuman implements ApproverChannel {
  /** `n` counts requests from 1. */
  reply: (request: ApprovalRequest, n: number) => Reply = () => approve();
  #asked = 0;

  constructor(private readonly clock: Clock, private readonly trace: Trace) {}

  async ask(request: ApprovalRequest): Promise<Decision> {
    this.#asked += 1;
    this.trace.add({ type: "asked", requestId: request.id, tool: request.tool, args: request.args });
    const reply = this.reply(request, this.#asked);
    if (reply.kind === "down") throw new Error("approver channel is down");
    return new Promise((resolve) => {
      if (reply.kind === "silent") return;
      const { approverId, verdict, afterMs } = reply;
      this.clock.setTimer(afterMs, () => {
        this.trace.add({ type: "decided", requestId: request.id, approverId, verdict });
        resolve({ requestId: request.id, approverId, verdict });
      });
    });
  }
}
