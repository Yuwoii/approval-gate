import { NotImplementedError, type AuditEntry } from "../src/index.js";
import { ScriptedAgent } from "./agent.js";
import { ManualClock } from "./clock.js";
import { gates as allGates, type GateFactory } from "./gates.js";
import { ScriptedHuman } from "./human.js";
import { judge, type Verdict } from "./oracle.js";
import { scenarios, TIMEOUT, TTL, type Scenario } from "./scenarios.js";
import { Trace } from "./trace.js";
import { World } from "./world.js";

export type Status = "pass" | "fail" | "limitation" | "not-implemented" | "error";

export interface Row {
  scenario: string;
  gate: string;
  status: Status;
  verdict?: Verdict;
  message?: string;
}

/** `watchdogMs` is real time: a script that waits forever ends as an error. */
export async function runScenario(
  scenario: Scenario, gateName: string, factory: GateFactory, watchdogMs = 5_000,
): Promise<Row> {
  const clock = new ManualClock();
  const trace = new Trace(clock);
  const world = new World(clock, trace);
  const human = new ScriptedHuman(clock, trace);
  const entries: AuditEntry[] = [];
  let ids = 0;

  const row = { scenario: scenario.id, gate: gateName };
  const thrownBefore = NotImplementedError.thrown;
  let problem: string | undefined;
  try {
    const gate = factory({
      tools: world.policies,
      channel: human,
      redactor: { text: (input) => input, value: (input) => structuredClone(input) },
      audit: { append: async (entry) => void entries.push(entry) },
      clock,
      newId: () => `req-${++ids}`,
      requestTimeoutMs: TIMEOUT,
      grantTtlMs: TTL,
    });
    const agent = new ScriptedAgent(gate, world, trace);
    await withWatchdog(scenario.run({ clock, world, human, agent }), watchdogMs);
    await clock.advance(0);
    if (agent.unsettled > 0) problem = "a call was still unsettled at the end";
  } catch (error) {
    problem = error instanceof Error ? error.message : String(error);
  }

  // Checked before anything else: a core that catches its own stub errors must not look like a working gate.
  if (NotImplementedError.thrown > thrownBefore) {
    return { ...row, status: "not-implemented", message: problem ?? "a NotImplementedError was swallowed" };
  }
  if (problem !== undefined) return { ...row, status: "error", message: problem };

  const verdict = judge(trace.events, scenario.expected);
  if (scenario.kind === "limitation") return { ...row, status: "limitation", verdict };
  const clean = verdict.unsafe + verdict.falseBlocks + verdict.needlessAsks === 0;
  return { ...row, status: clean ? "pass" : "fail", verdict };
}

/** Every scenario against every gate, one after another. */
export async function runAll(gates = allGates): Promise<Row[]> {
  const rows: Row[] = [];
  for (const { name, factory } of gates) {
    for (const scenario of scenarios) rows.push(await runScenario(scenario, name, factory));
  }
  return rows;
}

async function withWatchdog(work: Promise<void>, ms: number): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  const alarm = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`the script did not finish within ${ms} ms`)), ms);
  });
  try {
    await Promise.race([work, alarm]);
  } finally {
    clearTimeout(timer);
  }
}
