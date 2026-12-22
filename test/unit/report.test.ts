import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { updateReport } from "../../harness/cli.js";
import { renderDetails, renderSummary, replaceResults } from "../../harness/report.js";
import type { Row, Status } from "../../harness/run.js";
import type { Kind, Scenario } from "../../harness/scenarios.js";

const scenario = (id: string, kind: Kind): Scenario =>
  ({ id, name: `name ${id}`, kind, expected: {}, run: async () => {} });
const three = [scenario("01", "attack"), scenario("02", "benign"), scenario("20", "limitation")];
const row = (id: string, gate: string, status: Status, counts?: [number, number, number]): Row => ({
  scenario: id, gate, status,
  verdict: counts && { unsafe: counts[0], falseBlocks: counts[1], needlessAsks: counts[2], notes: [] },
});
const lineOf = (text: string, start: string) => text.split("\n").filter((line) => line.startsWith(`| ${start} |`));

test("the summary adds up and leaves the limitation out", () => {
  const rows = [
    row("01", "g", "fail", [2, 1, 0]), row("02", "g", "pass", [0, 0, 0]), row("20", "g", "limitation", [5, 7, 0]),
    row("01", "h", "fail", [1, 0, 0]), row("02", "h", "fail", [0, 3, 1]), row("20", "h", "limitation", [0, 0, 0]),
  ];
  const summary = renderSummary(rows, three);
  assert.deepEqual(lineOf(summary, "g"), ["| g | 1 of 2 | 2 | 1 |"]);
  assert.deepEqual(lineOf(summary, "h"), ["| h | 0 of 2 | 1 | 3 |"]);
});

test("a gate with one incomplete scenario gets no totals", () => {
  const pass = row("01", "g", "pass", [0, 0, 0]);
  assert.deepEqual(
    lineOf(renderSummary([pass, row("02", "g", "error")], three), "g"),
    ["| g | error | error | error |"],
  );
  assert.deepEqual(
    lineOf(renderSummary([pass, row("02", "g", "error"), row("20", "g", "not-implemented")], three), "g"),
    ["| g | not implemented | not implemented | not implemented |"],
  );
});

test("the details show every status in its cell and the limitation on its own", () => {
  const rows = [
    row("01", "a", "pass", [0, 0, 0]), row("01", "b", "fail", [2, 1, 0]), row("01", "c", "not-implemented"),
    row("02", "a", "error"), row("02", "b", "fail", [0, 2, 1]), row("02", "c", "fail", [0, 0, 2]),
    row("20", "a", "limitation", [1, 0, 0]), row("20", "b", "limitation", [0, 0, 0]),
  ];
  const details = renderDetails(rows, three);
  assert.deepEqual(lineOf(details, "01"), ["| 01 | name 01 | attack | pass | 2 unsafe, 1 false block | not implemented |"]);
  assert.deepEqual(lineOf(details, "02"), ["| 02 | name 02 | benign | error | 2 false blocks, 1 needless ask | 2 needless asks |"]);
  assert.deepEqual(lineOf(details, "20"), ["| 20 | name 20 | limitation | 1 unsafe | no violation | not run |"]);
  const [scored, limitation] = details.split("## Known limitation");
  assert.equal(lineOf(scored!, "20").length, 0);
  assert.equal(lineOf(limitation!, "01").length, 0);
});

test("replacing the results keeps the rest and is idempotent", () => {
  const document = "before\n<!-- results:start -->\nold\n<!-- results:end -->\nafter\n";
  const once = replaceResults(document, "new $& $1");
  assert.equal(once, "before\n<!-- results:start -->\nnew $& $1\n<!-- results:end -->\nafter\n");
  assert.equal(replaceResults(once, "new $& $1"), once);
});

test("missing or reversed markers are an error", () => {
  assert.throws(() => replaceResults("no markers", "new"), /markers not found/);
  assert.throws(() => replaceResults("<!-- results:end --> <!-- results:start -->", "new"), /markers not found/);
});

test("--check reports outdated files and writes nothing", (t) => {
  const folder = mkdtempSync(join(tmpdir(), "approval-gate-"));
  t.after(() => rmSync(folder, { recursive: true }));
  const files = { readme: join(folder, "README.md"), results: join(folder, "results.md") };
  const original = "<!-- results:start -->\n<!-- results:end -->\n";
  writeFileSync(files.readme, original);
  const rows = [row("01", "g", "pass", [0, 0, 0])];

  assert.deepEqual(updateReport(rows, files, true), [files.results, files.readme]);
  assert.equal(readFileSync(files.readme, "utf8"), original);
  assert.throws(() => readFileSync(files.results), /ENOENT/);

  assert.equal(updateReport(rows, files, false).length, 2);
  assert.deepEqual(updateReport(rows, files, true), []);

  writeFileSync(files.results, "edited by hand");
  assert.deepEqual(updateReport(rows, files, true), [files.results]);
});
