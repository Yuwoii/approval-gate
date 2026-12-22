import assert from "node:assert/strict";
import { runInNewContext } from "node:vm";
import { ManualClock } from "../../harness/clock.js";
import {
  createApprovalGate, NotImplementedError,
  type ApprovalRequest, type Args, type AuditEntry, type Decision, type DenyReason, type GateOptions, type GateResult,
  type ToolCall, type ToolPolicy,
} from "../../src/index.js";

export const TTL = 120_000; // default of grantTtlMs
export const TIMEOUT = 600_000; // default of requestTimeoutMs

export const OK: GateResult = { ok: true };
export const no = (reason: DenyReason): GateResult => ({ ok: false, reason });

/** For errors with a contract. A `NotImplementedError` keeps its own message. */
export function assertThrows(work: () => unknown, type: new (message: string) => Error, label: string): void {
  let caught: unknown;
  try {
    work();
  } catch (error) {
    if (error instanceof NotImplementedError) throw error;
    caught = error;
  }
  assert.ok(caught instanceof type, `${label}: expected ${type.name}, got ${caught}`);
}

/** For synchronous work. The vm timeout also ends work that would otherwise run for hours. */
export function assertWithin(ms: number, work: () => void, label: string): void {
  try {
    runInNewContext("work()", { work }, { timeout: ms });
  } catch (error) {
    if ((error as { code?: string }).code !== "ERR_SCRIPT_EXECUTION_TIMEOUT") throw error;
    assert.fail(`${label}: took more than ${ms} ms`);
  }
}

/** Lets everything run that does not wait for a clock or for the test. */
export async function settle(): Promise<void> {
  for (let i = 0; i < 2; i++) await new Promise((resolve) => setImmediate(resolve));
}

/** Tells later whether a promise has settled, without waiting for it. */
export function watch(work: Promise<unknown>): { settled: boolean } {
  const state = { settled: false };
  const mark = () => { state.settled = true; };
  work.then(mark, mark);
  return state;
}

/** Awaits a call that must settle without more time or input. Fails instead of hanging. */
export async function now<T>(work: Promise<T>): Promise<T> {
  const state = watch(work);
  await settle();
  assert.ok(state.settled, "the call is still waiting");
  return work;
}

export interface Deferred<T> {
  promise: Promise<T>;
  resolve(value: T): void;
  reject(error: Error): void;
}

export function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, not) => { resolve = yes; reject = not; });
  return { promise, resolve, reject };
}

/** A request the gate has shown. The test answers it. */
export class Ask {
  readonly reply = deferred<Decision>();

  constructor(readonly request: ApprovalRequest, readonly signal: AbortSignal) {}

  answer(verdict: "approve" | "deny", approverId = "alice", requestId = this.request.id): void {
    this.reply.resolve({ requestId, approverId, verdict });
  }
}

export const restart = (name = "api", scope = "A"): ToolCall => ({ scope, tool: "restart", args: { name } });

/** The core gate with a manual clock and doubles that the test controls. Both time limits keep their defaults. */
export function gateSetup(overrides: Partial<GateOptions> = {}) {
  const clock = new ManualClock();
  const asks: Ask[] = [];
  const entries: AuditEntry[] = [];
  const ids: string[] = [];
  /** Tests replace `read` to change the state of the target or the way it is read. */
  const target: { read: (args: Args, signal: AbortSignal) => Promise<string> } = { read: async () => "r1" };
  const act = (...args: string[]): ToolPolicy =>
    ({ kind: "act", args, approvers: ["alice", "bob"], fingerprint: (given, signal) => target.read(given, signal) });

  const gate = createApprovalGate({
    tools: new Map<string, ToolPolicy>([
      ["status", { kind: "read" }],
      ["restart", act("name")],
      ["scale", act("name", "replicas")],
    ]),
    channel: {
      ask(request, signal) {
        const ask = new Ask(request, signal);
        asks.push(ask);
        return ask.reply.promise;
      },
    },
    redactor: { text: (input) => input, value: (input) => structuredClone(input) },
    audit: { append: async (entry) => void entries.push(entry) },
    clock,
    newId: () => {
      ids.push(`req-${ids.length + 1}`);
      return ids.at(-1)!;
    },
    ...overrides,
  });

  const never = new AbortController().signal;
  const authorize = (call: ToolCall, signal = never) => gate.authorize(call, signal);
  const consume = (call: ToolCall, signal = never) => gate.consume(call, signal);

  /** Starts `authorize` and waits until its request is shown. */
  async function open(call: ToolCall, signal = never): Promise<{ result: Promise<GateResult>; ask: Ask }> {
    const before = asks.length;
    const result = authorize(call, signal);
    watch(result); // the test looks at it later
    await settle();
    if (asks.length === before) assert.fail(`nobody was asked, authorize gave ${JSON.stringify(await now(result))}`);
    assert.equal(asks.length, before + 1, "one request per call");
    return { result, ask: asks.at(-1)! };
  }

  /** A complete, valid approval. */
  async function approved(call: ToolCall): Promise<void> {
    const { result, ask } = await open(call);
    ask.answer("approve");
    assert.deepEqual(await now(result), OK);
  }

  return { gate, clock, asks, entries, ids, target, authorize, consume, open, approved };
}
