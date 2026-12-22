export type Args = Readonly<Record<string, unknown>>;

export interface ToolCall {
  /** Conversation or thread. */
  scope: string;
  /** Short name, without the `mcp__<server>__` prefix. */
  tool: string;
  args: Args;
}

export type ToolPolicy =
  | { kind: "read" }
  | {
      kind: "act";
      /** Every top-level argument name the tool declares. */
      args: readonly string[];
      /** Identities that may decide. */
      approvers: readonly string[];
      /** Opaque description of the target state the approval depends on. Rejects if it can't be read. */
      fingerprint(args: Args, signal: AbortSignal): Promise<string>;
    };

export interface ApprovalRequest {
  id: string;
  /** For display: redacted. */
  scope: string;
  tool: string;
  /** For display: redacted. */
  args: Args;
  /** True if redaction changed `args`. */
  redacted: boolean;
  approvers: readonly string[];
  createdAt: number;
  /** `createdAt` plus the request timeout. */
  expiresAt: number;
}

export interface Decision {
  requestId: string;
  /** As authenticated by the channel. */
  approverId: string;
  verdict: "approve" | "deny";
}

export interface ApproverChannel {
  /**
   * Show the request and resolve with a person's decision. Reject if it can't be shown.
   * `signal` aborts when the gate no longer wants an answer; the channel should then retire the card.
   */
  ask(request: ApprovalRequest, signal: AbortSignal): Promise<Decision>;
}

export type DenyReason =
  | "unknown_tool"
  | "undeclared_args"
  | "bad_args"
  | "denied"
  | "timeout"
  | "aborted"
  | "channel_error"
  | "wrong_request"
  | "wrong_approver"
  | "no_grant"
  | "target_changed"
  | "fingerprint_error"
  | "audit_error"
  | "internal_error";

export type GateResult = { ok: true } | { ok: false; reason: DenyReason };

export interface ApprovalGate {
  /** Before the tool runs. May wait for a person. */
  authorize(call: ToolCall, signal: AbortSignal): Promise<GateResult>;
  /** In the handler, immediately before the side effect. Never asks anyone. */
  consume(call: ToolCall, signal: AbortSignal): Promise<GateResult>;
}

export interface Clock {
  /** Milliseconds. */
  now(): number;
  /** Returns a function that cancels the timer. */
  setTimer(ms: number, fire: () => void): () => void;
}

export type IdSource = () => string;

export interface Redactor {
  text(input: string): string;
  /** Returns a new value and leaves the input untouched. */
  value(input: unknown): unknown;
}

export interface AuditEntry {
  phase: "authorize" | "consume";
  scope: string;
  tool: string;
  args: Args;
  result: GateResult;
  requestId?: string;
  approverId?: string;
}

export interface AuditRecord extends AuditEntry {
  seq: number;
  at: number;
}

export type AuditSink = (line: string) => Promise<void>;

export interface AuditLog {
  append(entry: AuditEntry): Promise<void>;
}
