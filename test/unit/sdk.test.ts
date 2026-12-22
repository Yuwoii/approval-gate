import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { CanUseTool } from "@anthropic-ai/claude-agent-sdk";
import {
  guardHandler, makeCanUseTool, NotImplementedError, type ApprovalGate, type DenyReason, type GateResult,
} from "../../src/index.js";
import { fakeGate } from "../support/fakes.js";

const REASONS: Record<DenyReason, true> = {
  unknown_tool: true, undeclared_args: true, bad_args: true, denied: true, timeout: true, aborted: true,
  channel_error: true, wrong_request: true, wrong_approver: true, no_grant: true, target_changed: true,
  fingerprint_error: true, audit_error: true, internal_error: true,
};
const allReasons = Object.keys(REASONS) as DenyReason[];

const yes = async (): Promise<GateResult> => ({ ok: true });
const no = (reason: DenyReason) => async (): Promise<GateResult> => ({ ok: false, reason });
const notImplemented = async (): Promise<GateResult> => { throw new NotImplementedError("test", 0); };

type Options = Parameters<CanUseTool>[2];
const fromServer = (mcpServer?: Options["mcpServer"], signal = new AbortController().signal): Options =>
  ({ signal, toolUseID: "t1", requestId: "r1", mcpServer });
const ops = { name: "ops", source: "sdk" };

describe("makeCanUseTool", () => {
  // The annotation is the compile-time check that the adapter fits the SDK's type.
  const callback = (gate: ApprovalGate): CanUseTool => makeCanUseTool({ gate, scope: "A", server: "ops" });

  test("allow carries no updated input or permissions", async () => {
    const result = await callback(fakeGate(yes))("mcp__ops__restart", { name: "api" }, fromServer(ops));
    assert.deepEqual(result, { behavior: "allow" });
  });

  test("the gate gets scope, short name, arguments and the SDK's signal", async () => {
    const gate = fakeGate(yes);
    const { signal } = new AbortController();
    await callback(gate)("mcp__ops__restart__now", { name: "api" }, fromServer(ops, signal));
    assert.equal(gate.calls.length, 1);
    assert.equal(gate.calls[0]!.method, "authorize");
    assert.deepEqual(gate.calls[0]!.call, { scope: "A", tool: "restart__now", args: { name: "api" } });
    assert.equal(gate.calls[0]!.signal, signal);
  });

  test("the gate gets a deep copy of the input", async () => {
    const gate = fakeGate(yes);
    const input = { steps: ["drain"] };
    await callback(gate)("mcp__ops__run", input, fromServer(ops));
    input.steps.push("stop");
    assert.deepEqual(gate.calls[0]!.call.args, { steps: ["drain"] });
  });

  test("every reason becomes a denial with its own message and without arguments", async () => {
    const messages = new Set<string>();
    for (const reason of allReasons) {
      const result = await callback(fakeGate(no(reason)))("mcp__ops__restart", { name: "zebra" }, fromServer(ops));
      assert.equal(result?.behavior, "deny", reason);
      const message = result?.behavior === "deny" ? result.message : "";
      assert.match(message, /Do not try this again unless the user asks/);
      assert.doesNotMatch(message, /zebra/);
      messages.add(message);
    }
    assert.equal(messages.size, allReasons.length);
  });

  const foreign: [string, string, Options["mcpServer"]][] = [
    ["another server", "mcp__other__restart", { name: "other", source: "sdk" }],
    ["our tool name from another server", "mcp__ops__restart", { name: "other", source: "sdk" }],
    ["our server name from configuration", "mcp__ops__restart", { name: "ops", source: "project" }],
    ["our server with a foreign prefix", "mcp__opsx__restart", ops],
    ["no server information", "mcp__ops__restart", undefined],
    ["a built-in tool", "Bash", undefined],
  ];
  for (const [name, toolName, mcpServer] of foreign) {
    test(`denied without asking the gate: ${name}`, async () => {
      const gate = fakeGate(yes);
      const result = await callback(gate)(toolName, {}, fromServer(mcpServer));
      assert.equal(result?.behavior, "deny");
      assert.equal(gate.calls.length, 0);
    });
  }

  test("a throw becomes a denial", async () => {
    const gate = fakeGate(async () => { throw new Error("boom zebra"); });
    const result = await callback(gate)("mcp__ops__restart", {}, fromServer(ops));
    assert.equal(result?.behavior, "deny");
    assert.doesNotMatch(JSON.stringify(result), /zebra/);
  });

  test("input that cannot be copied is denied without asking the gate", async () => {
    const gate = fakeGate(yes);
    const result = await callback(gate)("mcp__ops__restart", { name: () => "api" }, fromServer(ops));
    assert.equal(result?.behavior, "deny");
    assert.equal(gate.calls.length, 0);
  });

  test("NotImplementedError passes through", async () => {
    await assert.rejects(
      callback(fakeGate(notImplemented))("mcp__ops__restart", {}, fromServer(ops)),
      NotImplementedError,
    );
  });
});

describe("guardHandler", () => {
  function guarded(gate: ApprovalGate) {
    const runs: { args: Record<string, unknown>; signal: AbortSignal }[] = [];
    const handler = guardHandler<Record<string, unknown>, string>({
      gate, scope: "A", tool: "restart",
      run: async (args, signal) => { runs.push({ args, signal }); return "ran"; },
      refused: (reason) => `refused: ${reason}`,
    });
    return { handler, runs };
  }

  test("runs after ok, with the arguments and signal the gate saw", async () => {
    const gate = fakeGate(yes);
    const { handler, runs } = guarded(gate);
    const { signal } = new AbortController();
    assert.equal(await handler({ name: "api" }, { signal }), "ran");
    assert.equal(gate.calls[0]!.method, "consume");
    assert.deepEqual(gate.calls[0]!.call, { scope: "A", tool: "restart", args: { name: "api" } });
    assert.equal(gate.calls[0]!.signal, signal);
    assert.deepEqual(runs, [{ args: { name: "api" }, signal }]);
  });

  test("a change to the arguments while the gate decides reaches neither gate nor run", async () => {
    let decide!: (result: GateResult) => void;
    const gate = fakeGate(() => new Promise((resolve) => { decide = resolve; }));
    const { handler, runs } = guarded(gate);
    const args = { steps: ["drain"] };
    const done = handler(args);
    args.steps.push("stop");
    decide({ ok: true });
    await done;
    assert.deepEqual(gate.calls[0]!.call.args, { steps: ["drain"] });
    assert.deepEqual(runs[0]!.args, { steps: ["drain"] });
  });

  test("a refusal of any kind does not run", async () => {
    for (const reason of allReasons) {
      const { handler, runs } = guarded(fakeGate(no(reason)));
      assert.equal(await handler({}), `refused: ${reason}`);
      assert.equal(runs.length, 0);
    }
  });

  test("a throwing gate and arguments that cannot be copied are internal errors", async () => {
    const throwing = guarded(fakeGate(async () => { throw new Error("boom"); }));
    assert.equal(await throwing.handler({}), "refused: internal_error");
    const uncopyable = guarded(fakeGate(yes));
    assert.equal(await uncopyable.handler({ name: () => "api" }), "refused: internal_error");
    assert.equal(throwing.runs.length + uncopyable.runs.length, 0);
  });

  test("NotImplementedError passes through and nothing runs", async () => {
    const { handler, runs } = guarded(fakeGate(notImplemented));
    await assert.rejects(handler({}), NotImplementedError);
    assert.equal(runs.length, 0);
  });

  test("without a usable signal the gate gets one that has not fired", async () => {
    for (const extra of [undefined, null, "x", {}, { signal: "x" }]) {
      const gate = fakeGate(yes);
      await guarded(gate).handler({}, extra);
      assert.ok(gate.calls[0]!.signal instanceof AbortSignal);
      assert.equal(gate.calls[0]!.signal.aborted, false);
    }
  });

  test("an error from run reaches the caller", async () => {
    const handler = guardHandler({
      gate: fakeGate(yes), scope: "A", tool: "restart",
      run: async () => { throw new Error("service is gone"); },
      refused: () => "refused",
    });
    await assert.rejects(handler({}), /service is gone/);
  });
});
