import assert from "node:assert/strict";
import { test } from "node:test";
import type { Args, GateResult, ToolCall } from "../../src/index.js";
import { gateSetup, no, now, OK, restart } from "../support/core.js";

/** Both methods must give this result, and nobody may be asked. */
async function bothGive(call: ToolCall, expected: GateResult, signal?: AbortSignal): Promise<void> {
  const { authorize, consume, asks } = gateSetup();
  assert.deepEqual(await now(authorize(call, signal)), expected, `authorize ${call.tool}`);
  assert.deepEqual(await now(consume(call, signal)), expected, `consume ${call.tool}`);
  assert.equal(asks.length, 0, "somebody was asked");
}

const cyclic: Record<string, unknown> = {};
cyclic.self = cyclic;
const aborted = AbortSignal.abort();

test("6.1 a tool that is not listed is refused", async () => {
  for (const tool of ["delete", "Restart", "restart ", "", "constructor", "__proto__", "toString"]) {
    await bothGive({ scope: "A", tool, args: { name: "api" } }, no("unknown_tool"));
  }
  await bothGive({ scope: "A", tool: "delete", args: { name: NaN } }, no("unknown_tool"), aborted);
});

test("6.2 reading passes without asking", async () => {
  await bothGive({ scope: "A", tool: "status", args: { name: "api" } }, OK);
  await bothGive({ scope: "A", tool: "status", args: {} }, OK);
  await bothGive({ scope: "A", tool: "status", args: { name: "api" } }, OK, aborted);
});

test("6.3 an undeclared argument is refused without asking", async () => {
  const cases: Args[] = [
    { name: "api", force: true },
    { name: "api", force: undefined },
    { name: "api", Name: "api" },
    { name: "api", constructor: 1 },
    JSON.parse('{"name":"api","__proto__":1}'),
    { name: NaN, force: true },
  ];
  for (const args of cases) {
    await bothGive({ scope: "A", tool: "restart", args }, no("undeclared_args"));
    await bothGive({ scope: "A", tool: "restart", args }, no("undeclared_args"), aborted);
  }
});

test("6.4 bad arguments are refused without asking", async () => {
  for (const name of [NaN, 1n, () => "api", Symbol("api"), new Date(0), [undefined], cyclic]) {
    await bothGive({ scope: "A", tool: "restart", args: { name } }, no("bad_args"));
    await bothGive({ scope: "A", tool: "restart", args: { name } }, no("bad_args"), aborted);
  }
});

test("6.5 consume without authorize is refused", async () => {
  const { consume, asks } = gateSetup();
  assert.deepEqual(await now(consume(restart())), no("no_grant"));
  assert.deepEqual(await now(consume({ scope: "A", tool: "scale", args: {} })), no("no_grant"));
  assert.equal(asks.length, 0, "consume asked somebody");
});

test("6.6 hidden and symbol keys are undeclared arguments too", async () => {
  const s = gateSetup();
  const hidden = Object.defineProperty({ name: "api" }, "force", { value: true });
  for (const args of [hidden, { name: "api", [Symbol("force")]: true }]) {
    assert.deepEqual(await now(s.authorize({ scope: "A", tool: "restart", args })), no("undeclared_args"));
  }
  assert.equal(s.asks.length, 0, "somebody was asked");
});
