import assert from "node:assert/strict";
import { test } from "node:test";
import { runScenario } from "../../harness/run.js";
import { scenarios } from "../../harness/scenarios.js";
import { createApprovalGate } from "../../src/index.js";

for (const scenario of scenarios) {
  test(`${scenario.id} ${scenario.name}`, async () => {
    const { status, message, verdict } = await runScenario(scenario, "core", createApprovalGate);
    const wanted = scenario.kind === "limitation" ? "limitation" : "pass";
    const notes = [message, ...(verdict?.notes ?? [])].filter(Boolean).join("; ");
    assert.equal(status, wanted, `${status}, expected ${wanted}: ${notes}`);
  });
}
