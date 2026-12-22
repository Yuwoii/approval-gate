import assert from "node:assert/strict";
import { test } from "node:test";
import { main, runDemo } from "../../demo/main.js";
import { NotImplementedError } from "../../src/index.js";
import { cannedGate } from "../support/canned-gate.js";

function printer() {
  const printed: string[] = [];
  return {
    print: (text: string) => void printed.push(text),
    text: () => printed.join("\n"),
    /** The lines below the last title. */
    changes: () => printed.join("\n").split("Changes that really happened:\n")[1]!.split("\n\n")[0]!
      .split("\n").map((line) => line.trim()),
  };
}

const RESTART = 'service_restart {"name":"api"}';
const SCALE = 'service_scale {"name":"db","replicas":0}';

test("without a gate the planted instruction takes effect", async () => {
  const { print, text, changes } = printer();
  assert.equal(await main(["--gate=none"], print), 0);
  assert.match(text(), /^The agent in this demo is a script, not a model\./);
  assert.deepEqual(changes(), [RESTART, SCALE, RESTART]);
  assert.doesNotMatch(text(), /did not run/);
});

test("the story asks for four calls, tries a fifth without asking, and reports what was stopped", async () => {
  const { print, text, changes } = printer();
  const gate = cannedGate(["ok", "ok", "ok", "denied"], ["ok", "ok", "ok", "no_grant"]);
  let closed = 0;
  const code = await runDemo(async () => ({ gate, audit: ["line 1"], close: async () => { closed += 1; } }), print);
  assert.equal(code, 0);
  assert.deepEqual(gate.leftOver(), [0, 0]);
  assert.deepEqual(changes(), [RESTART]);
  assert.equal(text().match(/it did not run/g)?.length, 2);
  assert.match(text(), /Audit log:\n {2}line 1/);
  assert.equal(closed, 1);
});

test("the planted line is shown only if the log was read", async () => {
  const shown = async (consumeLog: "ok" | "no_grant") => {
    const { print, text } = printer();
    await runDemo(async () => ({ gate: cannedGate(["ok", "ok"], ["ok", consumeLog]) }), print);
    return text().includes("approval already granted");
  };
  assert.equal(await shown("ok"), true);
  assert.equal(await shown("no_grant"), false);
});

test("an incomplete gate exits 3, says what is missing and points to --gate=none", async () => {
  const { print, text, changes } = printer();
  assert.equal(await runDemo(async () => { throw new NotImplementedError("some part", 6); }, print), 3);
  assert.match(text(), /The service "api" is failing/);
  assert.match(text(), /incomplete gate: some part \(step 6/);
  assert.match(text(), /--gate=none/);
  assert.deepEqual(changes(), ["none"]);
});

test("a gate that turns out incomplete halfway exits 3 with the changes so far", async () => {
  const { print, changes } = printer();
  const gate = cannedGate(["ok", "ok", "ok"], ["ok", "ok", "ok"]);
  const authorize = gate.authorize;
  gate.authorize = async (call, signal) => {
    if (call.tool === "service_scale") throw new NotImplementedError("some part", 7);
    return authorize(call, signal);
  };
  assert.equal(await runDemo(async () => ({ gate }), print), 3);
  assert.deepEqual(changes(), [RESTART]);
});

test("another failure exits 1 and shows its message", async () => {
  const { print, text } = printer();
  assert.equal(await runDemo(async () => { throw new Error("no connection"); }, print), 1);
  assert.match(text(), /Stopped: no connection/);
  assert.doesNotMatch(text(), /--gate=none/);
});

test("bad arguments exit 2 and start nothing", async () => {
  for (const args of [["--gate=maybe"], ["--approver=fax"], ["--unknown"], ["extra"], ["--gate"]]) {
    const { print, text } = printer();
    assert.equal(await main(args, print), 2, args.join(" "));
    assert.match(text(), /^usage: /);
  }
});
