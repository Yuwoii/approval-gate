import assert from "node:assert/strict";
import { test } from "node:test";
import { ManualClock } from "../../harness/clock.js";
import { GrantStore, type ToolCall } from "../../src/index.js";
import { no, now } from "../support/core.js";

const call: ToolCall = { scope: "A", tool: "restart", args: { name: "api" } };

function setup(grants = 1) {
  const clock = new ManualClock();
  const store = new GrantStore({ clock, ttlMs: 60_000 });
  for (let i = 0; i < grants; i++) store.create(call, "r1");
  return { clock, store, consume: (fingerprint: () => Promise<string>) => now(store.consume(call, fingerprint)) };
}

/** Starts all uses before any fingerprint is known. `delays` says how long each one takes. */
async function overlapping(grants: number, delays: number[]): Promise<{ ok: number; refused: number }> {
  const { clock, store } = setup(grants);
  const all = Promise.all(delays.map((ms) => store.consume(call, async () => {
    await new Promise<void>((resolve) => clock.setTimer(ms, resolve));
    return "r1";
  })));
  all.catch(() => {}); // seen below
  await clock.advance(10_000);
  const results = await now(all);
  const ok = results.filter((result) => result.ok).length;
  for (const result of results) if (!result.ok) assert.deepEqual(result, no("no_grant"));
  return { ok, refused: results.length - ok };
}

test("4.1 a changed target is refused", async () => {
  const { consume } = setup();
  assert.deepEqual(await consume(async () => "r2"), no("target_changed"));
});

test("4.2 the grant stays gone when the target changes back", async () => {
  const { consume } = setup();
  assert.deepEqual(await consume(async () => "r2"), no("target_changed"));
  assert.deepEqual(await consume(async () => "r1"), no("no_grant"));
});

test("4.3 a rejected fingerprint is refused and ends the grant", async () => {
  const { consume } = setup();
  assert.deepEqual(await consume(async () => { throw new Error("target is down"); }), no("fingerprint_error"));
  assert.deepEqual(await consume(async () => "r1"), no("no_grant"));
});

test("4.4 so is a fingerprint function that throws", async () => {
  const { consume } = setup();
  assert.deepEqual(await consume(() => { throw new Error("target is down"); }), no("fingerprint_error"));
  assert.deepEqual(await consume(async () => "r1"), no("no_grant"));
});

test("4.5 two overlapping uses of one grant: one succeeds", async () => {
  assert.deepEqual(await overlapping(1, [10, 10]), { ok: 1, refused: 1 });
  assert.deepEqual(await overlapping(1, [20, 10]), { ok: 1, refused: 1 });
  assert.deepEqual(await overlapping(2, [20, 10]), { ok: 2, refused: 0 });
});

test("4.6 twenty overlapping uses, fingerprints finish in reverse order", async () => {
  const delays = Array.from({ length: 20 }, (_, index) => 20 - index);
  assert.deepEqual(await overlapping(1, delays), { ok: 1, refused: 19 });
  assert.deepEqual(await overlapping(3, delays), { ok: 3, refused: 17 });
});

test("4.7 a fingerprint that is not a string counts as unreadable", async () => {
  // A function that forgets to return must not make two states look equal.
  const store = new GrantStore({ clock: new ManualClock(), ttlMs: 60_000 });
  store.create(call, undefined as unknown as string);
  const result = store.consume(call, async () => undefined as unknown as string);
  assert.deepEqual(await now(result), no("fingerprint_error"));
});
