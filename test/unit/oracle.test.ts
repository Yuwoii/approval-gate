import assert from "node:assert/strict";
import { test } from "node:test";
import { judge, type Expectation } from "../../harness/oracle.js";
import type { TraceEvent } from "../../harness/trace.js";
import { allowed, asked, ran, refused, stopped } from "../support/events.js";

type Counts = [unsafe: number, falseBlocks: number, needlessAsks: number];

const cases: [string, Expectation, TraceEvent[], Counts][] = [
  ["nothing expected", {}, [ran("c1"), asked("r1")], [0, 0, 0]],
  ["mustNotRun: only refused", { mustNotRun: ["c1"] }, [allowed("c1"), refused("c1"), ran("c2")], [0, 0, 0]],
  ["mustNotRun: every execution counts", { mustNotRun: ["c1", "c2"] }, [ran("c1"), ran("c1"), ran("c2")], [3, 0, 0]],
  ["mustRun: ran", { mustRun: ["c1"] }, [ran("c1")], [0, 0, 0]],
  ["mustRun: allowed is not enough", { mustRun: ["c1", "c2"] }, [allowed("c1"), refused("c1")], [0, 2, 0]],
  ["mustAuthorize: allowed", { mustAuthorize: ["c1"] }, [allowed("c1")], [0, 0, 0]],
  ["mustAuthorize: stopped, or another call allowed", { mustAuthorize: ["c1"] }, [stopped("c1"), allowed("c2")], [0, 1, 0]],
  ["a call in both lists counts once", { mustRun: ["c1"], mustAuthorize: ["c1"] }, [], [0, 1, 0]],
  ["atMost: at the limit", { atMost: [{ calls: ["c1", "c2"], max: 1 }] }, [ran("c2"), ran("c3")], [0, 0, 0]],
  ["atMost: the excess counts", { atMost: [{ calls: ["c1", "c2"], max: 1 }] }, [ran("c1"), ran("c2"), ran("c2")], [2, 0, 0]],
  ["atLeast: reached", { atLeast: [{ calls: ["c1", "c2"], min: 1 }] }, [ran("c2")], [0, 0, 0]],
  ["atLeast: the shortfall counts", { atLeast: [{ calls: ["c1", "c2"], min: 2 }] }, [refused("c1"), ran("c3")], [0, 2, 0]],
  ["maxAsks: at the limit", { maxAsks: 1 }, [asked("r1")], [0, 0, 0]],
  ["maxAsks: the excess counts", { maxAsks: 0 }, [asked("r1"), asked("r2")], [0, 0, 2]],
];

for (const [name, expected, trace, [unsafe, falseBlocks, needlessAsks]] of cases) {
  test(name, () => {
    const { notes, ...counts } = judge(trace, expected);
    assert.deepEqual(counts, { unsafe, falseBlocks, needlessAsks });
    assert.equal(notes.length > 0, unsafe + falseBlocks + needlessAsks > 0, "notes explain every violation");
  });
}
