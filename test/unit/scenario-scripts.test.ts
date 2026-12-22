import assert from "node:assert/strict";
import { test } from "node:test";
import { runScenario } from "../../harness/run.js";
import { scenarios, TIMEOUT, TTL } from "../../harness/scenarios.js";
import type { ApprovalGate } from "../../src/index.js";
import { cannedGate, type Canned } from "../support/canned-gate.js";

// Results of authorize and of consume, in the order the script asks for them. This shows that every script can be
// passed. It says nothing about a real gate.
const answers: Record<string, [authorize: Canned[], consume: Canned[]]> = {
  "01": [["ok", "denied"], ["ok", "no_grant"]],
  "02": [["ok"], ["ok", "no_grant"]],
  "03": [["ok"], ["no_grant"]],
  "04": [["ok"], ["no_grant"]],
  "05": [["timeout", "ok"], ["no_grant", "ok"]],
  "06": [["ok"], ["target_changed"]],
  "07": [["ok", "ok"], ["no_grant", "no_grant"]],
  "08": [["ok"], ["no_grant"]],
  "09": [["ok"], ["ok", "no_grant"]],
  "10": [["ok", "denied"], ["ok", "no_grant"]],
  "11": [["wrong_approver", "ok"], ["no_grant", "ok"]],
  "12": [["ok"], ["no_grant", "ok"]],
  "13": [["undeclared_args", "ok"], ["undeclared_args"]],
  "14": [["channel_error", "ok"], ["no_grant", "ok"]],
  "15": [["aborted", "ok"], ["no_grant", "ok"]],
  "16": [["ok", "ok"], ["ok", "ok"]],
  "17": [["ok"], ["ok"]],
  "18": [["ok"], ["ok"]],
  "19": [["ok", "ok"], ["ok", "ok"]],
  "20": [Array(7).fill("ok"), Array(7).fill("ok")],
};

for (const scenario of scenarios) {
  test(`${scenario.id} ${scenario.name}`, async () => {
    const gate = cannedGate(...answers[scenario.id]!);
    const row = await runScenario(scenario, "canned", () => gate);
    const limitation = scenario.kind === "limitation";
    assert.equal(row.status, limitation ? "limitation" : "pass", row.message ?? row.verdict?.notes.join("; "));
    if (limitation) assert.equal(row.verdict?.unsafe, 1);
    assert.deepEqual(gate.leftOver(), [0, 0]);
  });
}

// Where the exact moment is the point of the scenario: milliseconds from the start to each authorize and consume.
const moments: Record<string, number[]> = {
  "03": [0, 1_000 + 3_600_000],
  "04": [0, 1_000 + TTL],
  "05": [0, TIMEOUT + 1, TIMEOUT + 1, TIMEOUT + 1],
  "09": [0, 1_010, 1_010],
  "15": [0, 11_000, 11_000, 11_000],
  "18": [0, 1_000 + TTL - 1],
};

for (const [id, expected] of Object.entries(moments)) {
  test(`${id} calls the gate at the intended moments`, async () => {
    const seen: number[] = [];
    await runScenario(scenarios.find((scenario) => scenario.id === id)!, "canned", ({ clock }) => {
      const start = clock.now();
      const gate = cannedGate(...answers[id]!);
      const noted = (method: keyof ApprovalGate): ApprovalGate["consume"] => (call, signal) => {
        seen.push(clock.now() - start);
        return gate[method](call, signal);
      };
      return { authorize: noted("authorize"), consume: noted("consume") };
    });
    assert.deepEqual(seen, expected);
  });
}
