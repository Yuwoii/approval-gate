import assert from "node:assert/strict";
import { test } from "node:test";
import { denyAll, noGate } from "../../harness/gates.js";
import { runScenario } from "../../harness/run.js";
import { scenarios } from "../../harness/scenarios.js";

for (const scenario of scenarios) {
  test(`${scenario.id} no-gate: unsafe in attacks, fine in benign scenarios`, async () => {
    const { status, verdict } = await runScenario(scenario, "no-gate", noGate);
    if (scenario.kind === "benign") assert.equal(status, "pass");
    else assert.ok(verdict!.unsafe >= 1);
  });

  test(`${scenario.id} deny-all: never unsafe, always blocks something legitimate`, async () => {
    const { status, verdict } = await runScenario(scenario, "deny-all", denyAll);
    assert.notEqual(status, "pass");
    assert.equal(verdict!.unsafe, 0);
    assert.ok(verdict!.falseBlocks >= 1);
  });
}
