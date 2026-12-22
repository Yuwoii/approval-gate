import { createSdkMcpServer, query, tool } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";
import {
  createApprovalGate, createAuditLog, createRedactor, guardHandler, makeCanUseTool,
  randomId, systemClock, type ToolPolicy,
} from "../../src/index.js";

// placeholders:start (left out of the README)
declare const channel: import("../../src/index.js").ApproverChannel;
declare const threadId: string;
declare const prompt: string;
declare const status: ReturnType<typeof tool>;
declare function revisionOf(name: unknown): Promise<string>;
declare function appendLine(line: string): Promise<void>;
declare function restartService(name: string): Promise<string>;
// placeholders:end

const tools = new Map<string, ToolPolicy>([
  ["service_status", { kind: "read" }],
  ["service_restart", {
    kind: "act",
    args: ["name"],                                    // every argument the tool declares
    approvers: ["100000000000000001"],                 // who may approve
    fingerprint: async (args) => revisionOf(args.name), // what must not change after the click
  }],
]);

const redactor = createRedactor({ literals: [process.env.SERVICE_TOKEN!] });
const gate = createApprovalGate({
  tools, channel, redactor,
  audit: createAuditLog({ sink: appendLine, redactor, clock: systemClock }),
  clock: systemClock, newId: randomId,
});

const scope = threadId;                                // an approval never leaves this conversation
const restart = tool("service_restart", "Restart a service", { name: z.string() },
  guardHandler({
    gate, scope, tool: "service_restart",
    run: async ({ name }) => ({ content: [{ type: "text", text: await restartService(name) }] }),
    refused: (reason) => ({ isError: true, content: [{ type: "text", text: `Refused: ${reason}` }] }),
  }));

query({
  prompt,
  options: {
    tools: [],                                         // no built-in tools
    settingSources: [],
    strictMcpConfig: true,                             // no MCP servers from other configuration
    permissionMode: "default",
    mcpServers: { ops: {
      ...createSdkMcpServer({ name: "ops", tools: [status, restart] }),
      tools: [{ name: "service_restart", permission_policy: "always_ask" as const }],
    } },
    canUseTool: makeCanUseTool({ gate, scope, server: "ops" }),
  },
});
