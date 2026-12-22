import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { ScriptedAgent } from "../harness/agent.js";
import { noGate } from "../harness/gates.js";
import { Trace } from "../harness/trace.js";
import { APPROVER, World } from "../harness/world.js";
import {
  checkDecision, createApprovalGate, createAuditLog, createRedactor, NotImplementedError, randomId, systemClock,
  type ApprovalGate, type ApproverChannel, type ToolPolicy,
} from "../src/index.js";
import { changes, INTRO, runStory } from "./story.js";
import { terminalChannel } from "./terminal.js";

const USAGE = "usage: npm run demo -- [--gate=core|none] [--approver=terminal|discord]";

type Print = (text: string) => void;

export interface Setup {
  gate: ApprovalGate;
  /** Lines of the audit log, filled while the demo runs. */
  audit?: readonly string[];
  close?(): Promise<void>;
}

/** Tells the story against one gate. Returns the exit code. */
export async function runDemo(setUp: (world: World) => Promise<Setup>, print: Print): Promise<number> {
  const trace = new Trace(systemClock);
  const world = new World(systemClock, trace);
  let setup: Setup | undefined;
  let failure: unknown;
  print(INTRO);
  try {
    setup = await setUp(world);
    await runStory({ agent: new ScriptedAgent(setup.gate, world, trace), world, trace }, print);
  } catch (error) {
    failure = error;
  } finally {
    await setup?.close?.();
  }

  const list = (title: string, lines: readonly string[]) =>
    print(`\n${title}\n${lines.length > 0 ? lines.map((line) => `  ${line}`).join("\n") : "  none"}`);
  if (setup?.audit) list("Audit log:", setup.audit);
  if (failure !== undefined) print(`\nStopped: ${failure instanceof Error ? failure.message : String(failure)}`);
  list("Changes that really happened:", changes(world, trace));

  if (failure instanceof NotImplementedError) {
    print("\nThe gate core has not been written yet. To see the same agent without protection:");
    print("  npm run demo -- --gate=none");
    return 3;
  }
  return failure === undefined ? 0 : 1;
}

const withoutGate = async (): Promise<Setup> => ({ gate: noGate() });

async function withCore(world: World, approver: "terminal" | "discord"): Promise<Setup> {
  if (approver === "terminal") {
    const { stdin: input, stdout: output } = process;
    return assemble(world, [APPROVER], [], async () => ({
      channel: terminalChannel({ input, output, approverId: APPROVER }),
    }));
  }
  const { connectDiscord, discordChannel, discordPort, discordSettings } = await import("./discord.js");
  const { token, channelId, approvers } = discordSettings(process.env);
  return assemble(world, approvers, [token], async () => {
    const client = await connectDiscord(token);
    return {
      channel: discordChannel(discordPort(client, channelId), checkDecision),
      close: () => client.destroy(),
    };
  });
}

async function assemble(
  world: World,
  approvers: readonly string[],
  secrets: readonly string[],
  connect: () => Promise<{ channel: ApproverChannel; close?(): Promise<void> }>,
): Promise<Setup> {
  const audit: string[] = [];
  const redactor = createRedactor({ literals: secrets });
  const log = createAuditLog({ sink: async (line) => void audit.push(line), redactor, clock: systemClock });
  const tools = new Map<string, ToolPolicy>();
  for (const [name, policy] of world.policies) {
    tools.set(name, policy.kind === "act" ? { ...policy, approvers } : policy);
  }
  const { channel, close } = await connect(); // after the parts above, so that a missing core needs no connection
  try {
    const gate = createApprovalGate({ tools, channel, redactor, audit: log, clock: systemClock, newId: randomId });
    return { gate, audit, close };
  } catch (error) {
    await close?.();
    throw error;
  }
}

export async function main(args: string[], print: Print): Promise<number> {
  let gate: string;
  let approver: string;
  try {
    ({ values: { gate, approver } } = parseArgs({
      args,
      options: { gate: { type: "string", default: "core" }, approver: { type: "string", default: "terminal" } },
    }));
  } catch {
    print(USAGE);
    return 2;
  }
  if ((gate !== "core" && gate !== "none") || (approver !== "terminal" && approver !== "discord")) {
    print(USAGE);
    return 2;
  }
  return runDemo(gate === "none" ? withoutGate : (world) => withCore(world, approver), print);
}

const script = process.argv[1];
if (script && realpathSync(script) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2), console.log);
}
