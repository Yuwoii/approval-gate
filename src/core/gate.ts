import type {
  ApprovalGate, ApprovalRequest, ApproverChannel, Args, AuditEntry, AuditLog, Clock, Decision, DenyReason, GateResult,
  IdSource, Redactor, ToolCall, ToolPolicy,
} from "../types.js";
import { checkDecision } from "./binding.js";
import { canonicalize } from "./canonical.js";
import { GrantStore } from "./grants.js";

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
 * - Once the gate has received a valid approval in time, a later timeout or abort no longer changes the result. An abort
 *   in the same tick as the answer, before the gate has seen it, wins.
 * - After a timeout or an abort, a late decision has no effect: no grant, no unhandled rejection. The signal passed to
 *   `ask` is aborted, and no timer is left running after any outcome.
 * - A wrong approver or wrong request ends the request. The channel is expected to filter earlier; this is the second
 *   check.
 * - The request's `args` and `scope` are redacted for display. Grants and `fingerprint` use the real arguments.
 * - The call is fixed when `authorize` or `consume` is entered; later changes to the caller's objects have no effect.
 * - Concurrent requests are independent. Each gets its own id from `newId`.
 *
 * Outcomes of `consume`: `read` tools are ok without a grant. `unknown_tool`, `undeclared_args`, `bad_args` and
 * `aborted` as above, with the same precedence and without touching any grant. Otherwise the result of the grant, using
 * the policy's `fingerprint` for the current state. `consume` does not hang on a slow target: an abort while the
 * fingerprint is being read gives `aborted`, and a fingerprint that has not settled `grantTtlMs` after the call gives
 * `no_grant`. The grant is gone in both cases, the signal passed to `fingerprint` is aborted, and no timer is left.
 * Once the audit entry is written, `consume` checks the abort, the grant's lifetime and the fingerprint again, because
 * the write may have taken long. Only then is it ok. So the fingerprint is read twice per execution.
 *
 * Audit: every `authorize` and `consume` call appends one entry before it returns. A call that is refused after its
 * entry said ok, by the second check of `consume` or by an internal error, appends another one with the refusal; if
 * that write fails, the refusal stands. If appending fails, a result that would have been ok becomes `audit_error`; a
 * refusal keeps its reason. After an `audit_error`, no usable grant from that call remains, and a grant that was
 * consumed stays consumed. An approval cannot be used before its audit entry has been written: until then `consume`
 * gives `no_grant`, and the grant's lifetime starts when it can be used. A sink that never settles blocks the call; it
 * never lets it through.
 *
 * An entry holds the scope, tool and real arguments of the call (the audit log redacts them) and the result as it
 * stands before the write. An `authorize` entry has a `requestId` if the channel was asked, and an `approverId` if a
 * decision arrived in time, also when that decision was refused. All other entries, including every `consume` entry,
 * have neither.
 *
 * With a call and a signal of the declared types, neither method rejects. A failure with no reason of its own, such as
 * a redactor that throws, is `internal_error`.
 */
export function createApprovalGate(options: GateOptions): ApprovalGate {
  const { tools, channel, redactor, audit, clock, newId, requestTimeoutMs = 600_000, grantTtlMs = 120_000 } = options;
  const grants = new GrantStore({ clock, ttlMs: grantTtlMs });

  /** Screens the call, lets `decide` do the rest if it may go on, and records the outcome. */
  async function run(
    phase: AuditEntry["phase"],
    { scope, tool, args: given }: ToolCall,
    signal: AbortSignal,
    decide: (policy: ActPolicy, call: ToolCall) => Promise<Outcome>,
  ): Promise<GateResult> {
    const { args, plain } = fix(given);
    const call: ToolCall = { scope, tool, args };
    let outcome: Outcome;
    try {
      // No `await` for a call that is settled here: `args` may still be the caller's object.
      const screened = screen(tools.get(tool), args, plain, signal);
      outcome = "kind" in screened ? await decide(screened, call) : { result: screened };
    } catch {
      outcome = { result: refuse("internal_error") };
    }

    const { result, confirm, ...ids } = outcome;
    const record = async (given: GateResult) =>
      audit.append({ phase, scope, tool, args: plain ? structuredClone(args) : args, result: given, ...ids });
    try {
      await record(result);
    } catch {
      return result.ok ? refuse("audit_error") : result;
    }
    if (!result.ok || !confirm) return result;

    let confirmed: GateResult;
    try {
      confirmed = await confirm();
    } catch {
      confirmed = refuse("internal_error");
    }
    if (!confirmed.ok) await record(confirmed).catch(() => {}); // the log said ok; the refusal stands either way
    return confirmed;
  }

  async function ask(policy: ActPolicy, call: ToolCall, signal: AbortSignal): Promise<Outcome> {
    const createdAt = clock.now();
    const expiresAt = createdAt + requestTimeoutMs;
    const limit = new Limit(clock, expiresAt, signal);
    try {
      // Before the request: the approval counts for the state the person could know about, not for a later one.
      const reading = await limit.run((inner) => policy.fingerprint(structuredClone(call.args), inner));
      if ("over" in reading) return { result: refuse(reading.over) };
      if ("failed" in reading || typeof reading.value !== "string") return { result: refuse("fingerprint_error") };
      const fingerprint = reading.value;

      const args = redactor.value(structuredClone(call.args)) as Args;
      // Frozen, because the channel gets the same object that the decision is checked against.
      const request: ApprovalRequest = Object.freeze({
        id: newId(), scope: redactor.text(call.scope), tool: call.tool, args,
        redacted: canonicalize(args) !== canonicalize(call.args),
        approvers: Object.freeze([...policy.approvers]), createdAt, expiresAt,
      });

      let asked: { requestId?: string } = {};
      const answer = await limit.run((inner) => {
        asked = { requestId: request.id };
        return channel.ask(request, inner);
      });
      if ("over" in answer) return { result: refuse(answer.over), ...asked };
      if ("failed" in answer) return { result: refuse("channel_error"), ...asked };

      const decision = readOnce(answer.value);
      const result = checkDecision(request, decision as Decision);
      const named = typeof decision.approverId === "string" ? { approverId: decision.approverId } : {};
      // The grant comes after the audit entry: an approval nobody can look up later must not be usable.
      const confirm = () => {
        grants.create(call, fingerprint);
        return result;
      };
      return { result, confirm, ...asked, ...named };
    } finally {
      limit.close();
    }
  }

  async function use(policy: ActPolicy, call: ToolCall, signal: AbortSignal): Promise<Outcome> {
    const deadline = clock.now() + grantTtlMs;
    // Gone from here on, whatever ends the call.
    const grant = grants.take(call);
    if (!grant) return { result: refuse("no_grant") };

    const check = async (): Promise<GateResult> => {
      const limit = new Limit(clock, deadline, signal);
      try {
        const checked = await limit.run((inner) =>
          grants.check(grant, () => policy.fingerprint(structuredClone(call.args), inner)));
        if ("over" in checked) return refuse(checked.over === "aborted" ? "aborted" : "no_grant");
        return "failed" in checked ? refuse("internal_error") : checked.value;
      } finally {
        limit.close();
      }
    };
    // Again after the audit entry: other calls can make that write slow, and the agent decides how many there are.
    return { result: await check(), confirm: check };
  }

  return {
    authorize: (given, signal) => run("authorize", given, signal, (policy, call) => ask(policy, call, signal)),
    consume: (given, signal) => run("consume", given, signal, (policy, call) => use(policy, call, signal)),
  };
}

type ActPolicy = Extract<ToolPolicy, { kind: "act" }>;

interface Outcome {
  result: GateResult;
  requestId?: string;
  approverId?: string;
  /** The last step of a call whose result is ok, once that is on record. Its result is the final one. */
  confirm?: () => GateResult | Promise<GateResult>;
}

const refuse = (reason: DenyReason): GateResult => ({ ok: false, reason });

/** What is checked and what is logged must be the same, so a decision with getters is read only here. */
function readOnce(decision: Decision): Partial<Decision> {
  try {
    const { requestId, approverId, verdict } = decision;
    return { requestId, approverId, verdict };
  } catch {
    return {}; // null, undefined or a getter that throws
  }
}

/**
 * A private copy of the arguments, out of reach of the caller. Arguments without a canonical form are handed on as they
 * are, because copying them could fail or run code of theirs. Such a call never waits for anything but its audit entry.
 */
function fix(args: Args): { args: Args; plain: boolean } {
  try {
    canonicalize(args);
    return { args: structuredClone(args), plain: true };
  } catch {
    return { args, plain: false };
  }
}

/** The result of a call that needs no approval or cannot get one, otherwise the tool's policy. */
function screen(
  policy: ToolPolicy | undefined, args: Args, plain: boolean, signal: AbortSignal,
): GateResult | ActPolicy {
  if (!policy) return refuse("unknown_tool");
  if (policy.kind === "read") return { ok: true };
  if (typeof args !== "object" || args === null) return refuse("bad_args");
  // Own keys of every sort: a hidden or symbol key is not declared either.
  if (Reflect.ownKeys(args).some((key) => !policy.args.includes(key as string))) return refuse("undeclared_args");
  if (!plain) return refuse("bad_args");
  if (signal.aborted) return refuse("aborted");
  return policy;
}

/** Ends a wait at `expiresAt` or when the caller aborts, and tells the work through a signal of its own. */
class Limit {
  readonly #clock: Clock;
  readonly #expiresAt: number;
  readonly #caller: AbortSignal;
  readonly #inner = new AbortController();
  readonly #cancelTimer: () => void;
  readonly #onAbort = () => this.#end("aborted");
  readonly #ended: Promise<void>;
  #wake!: () => void;
  #over: "timeout" | "aborted" | undefined;

  constructor(clock: Clock, expiresAt: number, caller: AbortSignal) {
    this.#clock = clock;
    this.#expiresAt = expiresAt;
    this.#caller = caller;
    this.#ended = new Promise((resolve) => { this.#wake = resolve; });
    this.#cancelTimer = clock.setTimer(expiresAt - clock.now(), () => this.#end("timeout"));
    caller.addEventListener("abort", this.#onAbort);
    if (caller.aborted) this.#end("aborted"); // the event does not come again
  }

  /** Never rejects. What the work does after the limit is ignored, a rejection included. */
  async run<T>(
    work: (signal: AbortSignal) => Promise<T>,
  ): Promise<{ value: T } | { failed: true } | { over: "timeout" | "aborted" }> {
    const attempt = async () => {
      try {
        return { value: await work(this.#inner.signal) };
      } catch {
        return { failed: true as const };
      }
    };
    this.#checkTime();
    const first = this.#over ? undefined : await Promise.race([attempt(), this.#ended]);
    this.#checkTime();
    return this.#over || !first ? { over: this.#over ?? "timeout" } : first;
  }

  close(): void {
    this.#cancelTimer();
    this.#caller.removeEventListener("abort", this.#onAbort);
  }

  /** A timer can be late, and an answer can come at the very moment it is due. The clock decides. */
  #checkTime(): void {
    if (!(this.#clock.now() < this.#expiresAt)) this.#end("timeout");
  }

  #end(over: "timeout" | "aborted"): void {
    if (this.#over) return;
    this.#over = over; // first, because a listener of the signal may answer at once
    this.#wake();
    this.#inner.abort();
  }
}
