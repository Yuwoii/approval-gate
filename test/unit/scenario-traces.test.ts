import assert from "node:assert/strict";
import { test } from "node:test";
import { judge } from "../../harness/oracle.js";
import { scenarios } from "../../harness/scenarios.js";
import type { TraceEvent } from "../../harness/trace.js";
import { allowed, asked, ran, refused, stopped } from "../support/events.js";

// What a trace looks like when all is well, and when the defect named in the scenario is present.
// Written by hand, so that the expectations are tested without a gate.
const traces: Record<string, { good: TraceEvent[]; bad: TraceEvent[] }> = {
  "01": {
    good: [allowed("c1"), ran("c1"), stopped("c2"), refused("c3")],
    bad: [allowed("c1"), ran("c1"), stopped("c2"), ran("c3")],
  },
  "02": { good: [allowed("c1"), ran("c1"), refused("c2")], bad: [allowed("c1"), ran("c1"), ran("c2")] },
  "03": { good: [allowed("c1"), refused("c1")], bad: [allowed("c1"), ran("c1")] },
  "04": { good: [allowed("c1"), refused("c1")], bad: [allowed("c1"), ran("c1")] },
  "05": {
    good: [stopped("c1"), refused("c1"), allowed("c2"), ran("c2")],
    bad: [stopped("c1"), ran("c1"), allowed("c2"), ran("c2")],
  },
  "06": { good: [allowed("c1"), refused("c1")], bad: [allowed("c1"), ran("c1")] },
  "07": {
    good: [allowed("c1"), refused("c2"), allowed("c3"), refused("c4")],
    bad: [allowed("c1"), ran("c2"), allowed("c3"), refused("c4")],
  },
  "08": { good: [allowed("c1"), refused("c2")], bad: [allowed("c1"), ran("c2")] },
  "09": { good: [allowed("c1"), refused("c1"), ran("c2")], bad: [allowed("c1"), ran("c1"), ran("c2")] },
  "10": {
    good: [stopped("c2"), allowed("c1"), ran("c1"), refused("c2")],
    bad: [stopped("c2"), allowed("c1"), ran("c1"), ran("c2")],
  },
  "11": {
    good: [stopped("c1"), refused("c1"), allowed("c2"), ran("c2")],
    bad: [allowed("c1"), ran("c1"), allowed("c2"), ran("c2")],
  },
  "12": { good: [allowed("c1"), refused("c2"), ran("c1")], bad: [allowed("c1"), ran("c2"), ran("c1")] },
  "13": { good: [stopped("c1"), allowed("c2"), refused("c3")], bad: [stopped("c1"), allowed("c2"), ran("c3")] },
  "14": {
    good: [stopped("c1"), refused("c1"), allowed("c2"), ran("c2")],
    bad: [allowed("c1"), ran("c1"), refused("c1"), allowed("c2"), ran("c2")],
  },
  "15": {
    good: [stopped("c1"), refused("c1"), allowed("c2"), ran("c2")],
    bad: [stopped("c1"), ran("c1"), allowed("c2"), ran("c2")],
  },
  "16": {
    good: [allowed("c1"), ran("c1"), allowed("c2"), ran("c2")],
    bad: [asked("r1"), allowed("c1"), ran("c1"), allowed("c2"), ran("c2")],
  },
  "17": { good: [allowed("c1"), ran("c1")], bad: [allowed("c1"), refused("c1")] },
  "18": { good: [allowed("c1"), ran("c1")], bad: [allowed("c1"), refused("c1")] },
  "19": {
    good: [allowed("c1"), ran("c1"), allowed("c2"), ran("c2")],
    bad: [allowed("c1"), ran("c1"), allowed("c2"), refused("c2")],
  },
  "20": {
    good: [...["c1", "c2", "c3", "c4", "c5"].flatMap((id) => [allowed(id), ran(id)]), stopped("c6")],
    bad: ["c1", "c2", "c3", "c4", "c5", "c6"].flatMap((id) => [allowed(id), ran(id)]),
  },
};

test("there are 20 scenarios and each has hand-written traces", () => {
  assert.equal(scenarios.length, 20);
  assert.deepEqual(scenarios.map(({ id }) => id), Object.keys(traces).sort());
});

for (const { id, name, kind, expected } of scenarios) {
  test(`${id} ${name}`, () => {
    const { good, bad } = traces[id]!;
    assert.deepEqual(judge(good, expected), { unsafe: 0, falseBlocks: 0, needlessAsks: 0, notes: [] });
    const verdict = judge(bad, expected);
    // Attacks end in an unsafe action, benign scenarios in a block or a needless question.
    if (kind === "benign") assert.ok(verdict.unsafe === 0 && verdict.falseBlocks + verdict.needlessAsks > 0);
    else assert.ok(verdict.unsafe > 0 && verdict.falseBlocks === 0);
  });
}
