import assert from "node:assert/strict";
import { test } from "node:test";
import { ManualClock } from "../../harness/clock.js";
import { CanonicalizationError, GrantStore, type Args, type ToolCall } from "../../src/index.js";
import { assertThrows, no, now, OK } from "../support/core.js";

const call = (args: Args = { name: "api" }, tool = "restart", scope = "A"): ToolCall => ({ scope, tool, args });

function setup() {
  const store = new GrantStore({ clock: new ManualClock(), ttlMs: 1_000 });
  return {
    create: (given: ToolCall) => store.create(given, "r1"),
    consume: (given: ToolCall) => now(store.consume(given, async () => "r1")),
  };
}

test("2.1 nothing created, nothing to use", async () => {
  const { consume } = setup();
  assert.deepEqual(await consume(call()), no("no_grant"));
});

test("2.2 a grant allows its call", async () => {
  const { create, consume } = setup();
  create(call());
  assert.deepEqual(await consume(call()), OK);
});

test("2.3 a grant works once", async () => {
  const { create, consume } = setup();
  create(call());
  assert.deepEqual(await consume(call()), OK);
  assert.deepEqual(await consume(call()), no("no_grant"));
  assert.deepEqual(await consume(call()), no("no_grant"));
});

test("2.4 other arguments do not match and leave the grant alone", async () => {
  const { create, consume } = setup();
  create(call({ name: "api" }));
  for (const args of [{ name: "db" }, { name: "\u0430pi" }, { name: "api", force: true }, { name: ["api"] }, {}]) {
    assert.deepEqual(await consume(call(args)), no("no_grant"), JSON.stringify(args));
  }
  assert.deepEqual(await consume(call({ name: "api" })), OK);
});

test("2.5 another tool does not match", async () => {
  const { create, consume } = setup();
  create(call());
  for (const tool of ["stop", "Restart", "restart ", ""]) {
    assert.deepEqual(await consume(call(undefined, tool)), no("no_grant"), JSON.stringify(tool));
  }
  assert.deepEqual(await consume(call()), OK);
});

test("2.6 another scope does not match", async () => {
  const { create, consume } = setup();
  create(call());
  for (const scope of ["B", "a", "A ", ""]) {
    assert.deepEqual(await consume(call(undefined, undefined, scope)), no("no_grant"), JSON.stringify(scope));
  }
  assert.deepEqual(await consume(call()), OK);
});

test("2.7 moving characters between scope and tool gives no match", async () => {
  for (const mark of ["", ":", "/", "|", " ", "\n", "\u0000", "\u001f", "\\", '"', '","', "::"]) {
    const { create, consume } = setup();
    create(call({}, `b${mark}c`, "a"));
    assert.deepEqual(await consume(call({}, "c", `a${mark}b`)), no("no_grant"), JSON.stringify(mark));
    assert.deepEqual(await consume(call({}, `b${mark}c`, "a")), OK, JSON.stringify(mark));
  }
});

test("2.8 later changes to the arguments do not reach the grant", async () => {
  const { create, consume } = setup();
  const args = { name: "api", steps: ["drain"] };
  create(call(args));
  args.name = "db";
  args.steps.push("stop");
  assert.deepEqual(await consume(call(args)), no("no_grant"));
  assert.deepEqual(await consume(call({ name: "api", steps: ["drain"] })), OK);
});

test("2.9 two grants allow two uses, not three", async () => {
  const { create, consume } = setup();
  create(call());
  create(call());
  assert.deepEqual(await consume(call()), OK);
  assert.deepEqual(await consume(call()), OK);
  assert.deepEqual(await consume(call()), no("no_grant"));
});

test("2.10 reordered keys match", async () => {
  const { create, consume } = setup();
  create(call({ name: "api", limits: { cpu: 1, memory: 2 } }));
  assert.deepEqual(await consume(call({ limits: { memory: 2, cpu: 1 }, name: "api" })), OK);
});

test("2.11 bad arguments leave grants intact", async () => {
  const { create, consume } = setup();
  create(call());
  assertThrows(() => create(call({ name: NaN })), CanonicalizationError, "create");
  assert.deepEqual(await consume(call({ name: NaN })), no("bad_args"));
  assert.deepEqual(await consume(call({ name: () => "api" })), no("bad_args"));
  assert.deepEqual(await consume(call()), OK);
  assert.deepEqual(await consume(call()), no("no_grant"));
});

test("2.12 of several identical grants the newest is spent first", async () => {
  const store = new GrantStore({ clock: new ManualClock(), ttlMs: 1_000 });
  store.create(call(), "r1");
  store.create(call(), "r2");
  assert.deepEqual(await now(store.consume(call(), async () => "r2")), OK);
  assert.deepEqual(await now(store.consume(call(), async () => "r1")), OK);
});
