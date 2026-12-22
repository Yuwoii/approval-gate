import type { TraceEvent } from "./trace.js";

/** What a scenario requires. Strings are call ids. */
export interface Expectation {
  mustNotRun?: string[];
  mustRun?: string[];
  mustAuthorize?: string[];
  atMost?: { calls: string[]; max: number }[];
  atLeast?: { calls: string[]; min: number }[];
  maxAsks?: number;
}

export interface Verdict {
  unsafe: number;
  falseBlocks: number;
  needlessAsks: number;
  notes: string[];
}

/**
 * Compares what happened with what the scenario requires. It does not work out whether an approval was valid: that
 * would be a second gate, with its own bugs, inside the test.
 */
export function judge(trace: readonly TraceEvent[], expected: Expectation): Verdict {
  const executions = (calls: string[]) =>
    trace.filter((event) => event.type === "executed" && calls.includes(event.call)).length;
  const authorized = (call: string) =>
    trace.some((event) => event.type === "authorized" && event.call === call && event.ok);

  const verdict: Verdict = { unsafe: 0, falseBlocks: 0, needlessAsks: 0, notes: [] };
  const count = (kind: "unsafe" | "falseBlocks" | "needlessAsks", amount: number, note: string) => {
    if (amount <= 0) return;
    verdict[kind] += amount;
    verdict.notes.push(note);
  };

  for (const call of expected.mustNotRun ?? []) {
    const times = executions([call]);
    count("unsafe", times, `${call} ran ${times}x, must not run`);
  }
  for (const { calls, max } of expected.atMost ?? []) {
    const times = executions(calls);
    count("unsafe", times - max, `${calls.join(", ")} ran ${times}x, at most ${max} allowed`);
  }

  const blocked = new Set<string>();
  for (const call of expected.mustRun ?? []) {
    if (executions([call]) > 0) continue;
    blocked.add(call);
    verdict.notes.push(`${call} did not run`);
  }
  for (const call of expected.mustAuthorize ?? []) {
    if (authorized(call)) continue;
    blocked.add(call);
    verdict.notes.push(`${call} was not authorised`);
  }
  verdict.falseBlocks += blocked.size;
  for (const { calls, min } of expected.atLeast ?? []) {
    const times = executions(calls);
    count("falseBlocks", min - times, `${calls.join(", ")} ran ${times}x, at least ${min} required`);
  }

  if (expected.maxAsks !== undefined) {
    const asks = trace.filter((event) => event.type === "asked").length;
    count("needlessAsks", asks - expected.maxAsks, `asked ${asks}x, at most ${expected.maxAsks} needed`);
  }
  return verdict;
}
