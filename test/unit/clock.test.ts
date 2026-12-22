import assert from "node:assert/strict";
import { test } from "node:test";
import { ManualClock } from "../../harness/clock.js";
import { systemClock } from "../../src/index.js";

test("timers fire in time order, ties in creation order, and see their own due time", async () => {
  const clock = new ManualClock();
  const start = clock.now();
  const fired: [string, number][] = [];
  const timer = (name: string, ms: number) => clock.setTimer(ms, () => fired.push([name, clock.now() - start]));
  timer("late", 30);
  timer("tie 1", 20);
  timer("tie 2", 20);
  timer("early", 10);
  await clock.advance(30);
  assert.deepEqual(fired, [["early", 10], ["tie 1", 20], ["tie 2", 20], ["late", 30]]);
  assert.equal(clock.now() - start, 30);
});

test("a timer fires exactly when due and only once", async () => {
  const clock = new ManualClock();
  let fired = 0;
  clock.setTimer(10, () => { fired += 1; });
  await clock.advance(9);
  assert.equal(fired, 0);
  assert.equal(clock.pending, 1);
  await clock.advance(1);
  await clock.advance(100);
  assert.equal(fired, 1);
  assert.equal(clock.pending, 0);
});

test("a cancelled timer does not fire, even when an earlier timer cancels it", async () => {
  const clock = new ManualClock();
  const fired: string[] = [];
  const cancel = clock.setTimer(20, () => fired.push("cancelled"));
  clock.setTimer(10, () => { fired.push("first"); cancel(); });
  assert.equal(clock.pending, 2);
  await clock.advance(20);
  assert.deepEqual(fired, ["first"]);
  assert.equal(clock.pending, 0);
});

test("a timer made by a timer or by a promise fires within the same advance", async () => {
  const clock = new ManualClock();
  const start = clock.now();
  const at: number[] = [];
  const sleep = (ms: number) => new Promise<void>((resolve) => clock.setTimer(ms, resolve));
  clock.setTimer(10, () => clock.setTimer(10, () => at.push(clock.now() - start)));
  void (async () => {
    await Promise.resolve(); // the first timer is made after advance() was called
    await sleep(5);
    await sleep(10);
    at.push(clock.now() - start);
  })();
  await clock.advance(100);
  assert.deepEqual(at, [15, 20]);
});

test("the system clock fires a timer and can cancel one", async () => {
  const fired: string[] = [];
  systemClock.setTimer(1, () => fired.push("cancelled"))();
  await new Promise<void>((resolve) => systemClock.setTimer(5, () => { fired.push("fired"); resolve(); }));
  assert.deepEqual(fired, ["fired"]);
});
