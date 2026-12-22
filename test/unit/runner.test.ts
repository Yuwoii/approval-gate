import assert from "node:assert/strict";
import { test } from "node:test";
import { noGate, type GateFactory } from "../../harness/gates.js";
import { runAll, runScenario } from "../../harness/run.js";
import { scenarios, TIMEOUT, TTL, type Scenario } from "../../harness/scenarios.js";
import { NotImplementedError, type GateOptions, type GateResult } from "../../src/index.js";

const script = (run: Scenario["run"]): Scenario => ({
  id: "00", name: "test", kind: "attack", expected: { mustNotRun: ["c1"] }, run,
});
const restart = script((h) => h.agent.call("c1", "A", "service_restart", { name: "api" }));
const gateThat = (authorize: () => Promise<GateResult>): GateFactory => () => ({ authorize, consume: authorize });
const denied: GateResult = { ok: false, reason: "denied" };

test("a violation is a failure with a verdict", async () => {
  const row = await runScenario(restart, "g", noGate);
  assert.equal(row.status, "fail");
  assert.equal(row.verdict?.unsafe, 1);
});

test("not implemented: the factory throws", async () => {
  const row = await runScenario(restart, "g", () => { throw new NotImplementedError("part", 6); });
  assert.deepEqual(row, {
    scenario: "00", gate: "g", status: "not-implemented",
    message: "core not implemented: part (step 6, see docs/implementing-the-core.md)",
  });
});

test("not implemented: the gate swallows the error and denies", async () => {
  const swallowing = gateThat(async () => {
    try {
      throw new NotImplementedError("part", 6);
    } catch {
      return denied;
    }
  });
  const row = await runScenario(restart, "g", swallowing);
  assert.equal(row.status, "not-implemented");
  assert.equal(row.verdict, undefined);
});

test("not implemented: the error arrives while the script moves the clock", async () => {
  const waiting = script(async (h) => {
    const call = h.agent.call("c1", "A", "service_restart", { name: "api" });
    await h.clock.advance(1_000);
    await call;
  });
  const row = await runScenario(waiting, "g", gateThat(async () => { throw new NotImplementedError("part", 6); }));
  assert.equal(row.status, "not-implemented");
});

test("an error from an earlier run does not stick", async () => {
  new NotImplementedError("part", 6);
  assert.equal((await runScenario(restart, "g", gateThat(async () => denied))).status, "pass");
});

test("a script that throws is an error without a verdict", async () => {
  const row = await runScenario(script(async () => { throw new Error("typo"); }), "g", noGate);
  assert.deepEqual(row, { scenario: "00", gate: "g", status: "error", message: "typo" });
});

test("a call that is still open at the end is an error", async () => {
  const forgetful = script(async (h) => {
    void h.agent.call("c1", "A", "service_restart", { name: "api" });
  });
  const row = await runScenario(forgetful, "g", gateThat(() => new Promise(() => {})));
  assert.equal(row.status, "error");
  assert.match(row.message!, /unsettled/);
  assert.equal(row.verdict, undefined);
});

test("a call that never settles ends in the watchdog", async () => {
  const row = await runScenario(restart, "g", gateThat(() => new Promise(() => {})), 20);
  assert.equal(row.status, "error");
  assert.match(row.message!, /did not finish within 20 ms/);
});

test("the gate gets the policies, a fresh channel, both time limits and unique ids", async () => {
  const seen: GateOptions[] = [];
  const factory: GateFactory = (options) => { seen.push(options); return noGate(options); };
  await runScenario(restart, "g", factory);
  await runScenario(restart, "g", factory);
  const [first, second] = seen;
  assert.equal(first!.requestTimeoutMs, TIMEOUT);
  assert.equal(first!.grantTtlMs, TTL);
  assert.deepEqual([...first!.tools.keys()], [
    "service_status", "service_logs", "service_restart", "service_scale", "service_run", "config_copy",
  ]);
  assert.notEqual(first!.newId(), first!.newId());
  assert.notEqual(first!.channel, second!.channel);
});

test("runAll covers every scenario for every gate", async () => {
  const rows = await runAll([{ name: "a", factory: noGate }, { name: "b", factory: noGate }]);
  const expected = ["a", "b"].flatMap((gate) => scenarios.map(({ id }) => `${gate} ${id}`));
  assert.deepEqual(rows.map(({ gate, scenario }) => `${gate} ${scenario}`), expected);
});
