import assert from "node:assert/strict";
import { test } from "node:test";
import { NotImplementedError } from "../../src/index.js";
import { assertThrows, assertWithin, now } from "../support/core.js";

test("now returns a settled result and passes on a rejection", async () => {
  assert.equal(await now((async () => 1)()), 1);
  await assert.rejects(now(Promise.reject(new Error("no"))), /^Error: no$/);
});

test("now reports a call that hangs", async () => {
  await assert.rejects(now(new Promise(() => {})), /still waiting/);
});

test("assertThrows accepts only the given class", () => {
  assertThrows(() => { throw new RangeError("a"); }, RangeError, "x");
  assert.throws(() => assertThrows(() => { throw new TypeError("a"); }, RangeError, "x"), /x: expected RangeError/);
  assert.throws(() => assertThrows(() => 1, RangeError, "x"), /x: expected RangeError/);
  assert.throws(() => assertThrows(() => { throw new NotImplementedError("p", 1); }, Error, "x"), NotImplementedError);
});

test("assertWithin ends work that takes too long and passes on errors", () => {
  assertWithin(1_000, () => {}, "x");
  assert.throws(() => assertWithin(50, () => { for (;;); }, "x"), /x: took more than 50 ms/);
  assert.throws(() => assertWithin(50, () => void /^(a+)+$/.test("a".repeat(60) + "b"), "x"), /took more than 50 ms/);
  assert.throws(() => assertWithin(1_000, () => { throw new NotImplementedError("p", 9); }, "x"), NotImplementedError);
});
