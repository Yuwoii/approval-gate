import type { CanUseTool } from "@anthropic-ai/claude-agent-sdk";
import { NotImplementedError } from "./errors.js";
import type { ApprovalGate, DenyReason, GateResult } from "./types.js";

const NO_RETRY = "Do not try this again unless the user asks for it.";

/** What the model reads after a denial. Fixed text: arguments are never repeated here. */
const DENY_MESSAGES: Record<DenyReason, string> = {
  unknown_tool: `This tool is not allowed here. ${NO_RETRY}`,
  undeclared_args: `The call has an argument that the tool does not declare. ${NO_RETRY}`,
  bad_args: `The arguments cannot be checked. ${NO_RETRY}`,
  denied: `The approver said no. ${NO_RETRY}`,
  timeout: `Nobody approved this in time. ${NO_RETRY}`,
  aborted: `The request was cancelled. ${NO_RETRY}`,
  channel_error: `The approver could not be reached. ${NO_RETRY}`,
  wrong_request: `The answer belonged to another request. ${NO_RETRY}`,
  wrong_approver: `The answer came from someone who may not approve this. ${NO_RETRY}`,
  no_grant: `There is no valid approval for this call. ${NO_RETRY}`,
  target_changed: `The target changed after the approval. ${NO_RETRY}`,
  fingerprint_error: `The state of the target could not be read. ${NO_RETRY}`,
  audit_error: `The decision could not be recorded. ${NO_RETRY}`,
  internal_error: `The approval check failed. ${NO_RETRY}`,
};

/**
 * `canUseTool` callback that asks the gate. Covers only the in-process MCP server registered as `server`; every other
 * tool, including the built-in ones, is denied without asking the gate.
 */
export function makeCanUseTool(options: { gate: ApprovalGate; scope: string; server: string }): CanUseTool {
  const { gate, scope, server } = options;
  const prefix = `mcp__${server}__`;
  const deny = (reason: DenyReason) => ({ behavior: "deny" as const, message: DENY_MESSAGES[reason] });

  return async (toolName, input, { mcpServer, signal }) => {
    if (mcpServer?.source !== "sdk" || mcpServer.name !== server || !toolName.startsWith(prefix)) {
      return deny("unknown_tool");
    }
    try {
      const call = { scope, tool: toolName.slice(prefix.length), args: structuredClone(input) };
      const result = await gate.authorize(call, signal);
      // No updatedInput: the input runs as requested. The handler guard checks it again.
      return result.ok ? { behavior: "allow" } : deny(result.reason);
    } catch (error) {
      if (error instanceof NotImplementedError) throw error;
      return deny("internal_error");
    }
  };
}

/**
 * Wraps a tool handler so that `run` is reached only with a valid approval. This is the check that counts: the SDK can
 * approve a call without ever invoking `canUseTool`.
 *
 * Calls do not wait for each other. If two handlers change the same target, run them one after another: two approved
 * calls that overlap both pass the target check.
 */
export function guardHandler<A extends Record<string, unknown>, R>(options: {
  gate: ApprovalGate;
  scope: string;
  tool: string;
  run: (args: A, signal: AbortSignal) => Promise<R>;
  refused: (reason: DenyReason) => R;
}): (args: A, extra?: unknown) => Promise<R> {
  const { gate, scope, tool, run, refused } = options;

  return async (args, extra) => {
    const signal = signalFrom(extra);
    let own: A;
    let result: GateResult;
    try {
      own = structuredClone(args); // the same copy is checked and run
      result = await gate.consume({ scope, tool, args: own }, signal);
    } catch (error) {
      if (error instanceof NotImplementedError) throw error;
      return refused("internal_error");
    }
    return result.ok ? run(own, signal) : refused(result.reason);
  };
}

/** The SDK types a handler's second parameter as `unknown`. Without a signal in it, use one that never fires. */
function signalFrom(extra: unknown): AbortSignal {
  if (typeof extra === "object" && extra !== null && "signal" in extra && extra.signal instanceof AbortSignal) {
    return extra.signal;
  }
  return new AbortController().signal;
}
