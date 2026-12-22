import assert from "node:assert/strict";
import { test } from "node:test";
import { ManualClock } from "../../harness/clock.js";
import { GrantStore, type ToolCall } from "../../src/index.js";
import { no, now, OK, watch } from "../support/core.js";

const call: ToolCall = { scope: "A", tool: "restart", args: { name: "api" } };

function setup() {
  const clock = new ManualClock();
  const store = new GrantStore({ clock, ttlMs: 1_000 });
  return { clock, store, consume: () => now(store.consume(call, async () => "r1")) };
}

test("3.1 valid 1 ms before it expires", async () => {
  const { clock, store, consume } = setup();
  store.create(call, "r1");
  await clock.advance(999);
  assert.deepEqual(await consume(), OK);
});

test("3.2 refused at the exact expiry", async () => {
  const { clock, store, consume } = setup();
  store.create(call, "r1");
  await clock.advance(1_000);
  assert.deepEqual(await consume(), no("no_grant"));
});

test("3.3 refused after the expiry", async () => {
  const { clock, store, consume } = setup();
  store.create(call, "r1");
  await clock.advance(1_001);
  assert.deepEqual(await consume(), no("no_grant"));
  await clock.advance(3_600_000);
  assert.deepEqual(await consume(), no("no_grant"));
});

test("3.4 expires while the fingerprint is being read", async () => {
  const outcomes: Record<string, () => string> = {
    unchanged: () => "r1",
    changed: () => "r2",
    unreadable: () => { throw new Error("target is down"); },
  };
  for (const [label, outcome] of Object.entries(outcomes)) {
    const { clock, store, consume } = setup();
    store.create(call, "r1");
    await clock.advance(999);
    const result = store.consume(call, async () => {
      await new Promise<void>((resolve) => clock.setTimer(1, resolve));
      return outcome();
    });
    watch(result);
    await clock.advance(1);
    assert.deepEqual(await now(result), no("no_grant"), label);
    assert.deepEqual(await consume(), no("no_grant"), label);
  }
});

test("3.5 one expired and one live grant allow exactly one use", async () => {
  const { clock, store, consume } = setup();
  store.create(call, "r1");
  await clock.advance(600);
  store.create(call, "r1");
  await clock.advance(400);
  assert.deepEqual(await consume(), OK);
  assert.deepEqual(await consume(), no("no_grant"));
});
