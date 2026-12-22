import assert from "node:assert/strict";
import { getEventListeners } from "node:events";
import { test } from "node:test";
import { ManualClock } from "../../harness/clock.js";
import type { Args } from "../../src/index.js";
import { deferred, gateSetup, no, now, OK, restart, settle, TIMEOUT, TTL, watch } from "../support/core.js";

type Setup = ReturnType<typeof gateSetup>;

/** From now on the target answers only when the test says so. `signal` is the one the gate passed last. */
function hangingTarget(s: Setup) {
  const reply = deferred<string>();
  const target: { signal?: AbortSignal; reply: typeof reply } = { reply };
  s.target.read = (_: Args, signal) => {
    target.signal = signal;
    return reply.promise;
  };
  return target;
}

test("8.1 no answer in time", async () => {
  const s = gateSetup();
  const { result } = await s.open(restart());
  const state = watch(result);
  await s.clock.advance(TIMEOUT - 1);
  assert.equal(state.settled, false, "gave up too early");
  await s.clock.advance(1);
  assert.deepEqual(await now(result), no("timeout"));
  assert.deepEqual(await now(s.consume(restart())), no("no_grant"));
});

test("8.2 an answer exactly at expiresAt is too late", async () => {
  // Timers due at the same moment fire in the order they were set, so try both sides of the gate's own.
  const before = gateSetup();
  before.clock.setTimer(TIMEOUT, () => before.asks[0]!.answer("approve"));
  const first = await before.open(restart());
  await before.clock.advance(TIMEOUT);
  assert.deepEqual(await now(first.result), no("timeout"));
  assert.deepEqual(await now(before.consume(restart())), no("no_grant"));

  const after = gateSetup();
  const second = await after.open(restart());
  after.clock.setTimer(TIMEOUT, () => second.ask.answer("approve"));
  await after.clock.advance(TIMEOUT);
  assert.deepEqual(await now(second.result), no("timeout"));
  assert.deepEqual(await now(after.consume(restart())), no("no_grant"));

  const inTime = gateSetup();
  const third = await inTime.open(restart());
  await inTime.clock.advance(TIMEOUT - 1);
  third.ask.answer("approve");
  assert.deepEqual(await now(third.result), OK);
  assert.deepEqual(await now(inTime.consume(restart())), OK);
});

test("8.3 a late answer has no effect", async () => {
  // An unhandled rejection fails the test by itself.
  for (const late of ["approve", "reject"] as const) {
    for (const end of ["timeout", "aborted"] as const) {
      const s = gateSetup();
      const turn = new AbortController();
      const { result, ask } = await s.open(restart(), turn.signal);
      if (end === "timeout") await s.clock.advance(TIMEOUT);
      else turn.abort();
      assert.deepEqual(await now(result), no(end));
      if (late === "approve") ask.answer("approve");
      else ask.reply.reject(new Error("too late"));
      await settle();
      assert.deepEqual(await now(s.consume(restart())), no("no_grant"), `${late} after ${end}`);
      assert.equal(s.entries.length, 2, "one entry per call");
    }
  }
});

test("8.4 the channel rejects", async () => {
  const s = gateSetup();
  const { result, ask } = await s.open(restart());
  ask.reply.reject(new Error("channel is down"));
  assert.deepEqual(await now(result), no("channel_error"));
  assert.deepEqual(await now(s.consume(restart())), no("no_grant"));
});

test("8.5 the channel throws", async () => {
  const s = gateSetup({ channel: { ask: () => { throw new Error("channel is down"); } } });
  assert.deepEqual(await now(s.authorize(restart())), no("channel_error"));
  assert.deepEqual(await now(s.consume(restart())), no("no_grant"));
});

test("8.6 aborted before the call", async () => {
  const s = gateSetup();
  assert.deepEqual(await now(s.authorize(restart(), AbortSignal.abort())), no("aborted"));
  assert.equal(s.asks.length, 0, "somebody was asked");
  await s.approved(restart());
  assert.deepEqual(await now(s.consume(restart(), AbortSignal.abort())), no("aborted"));
  assert.deepEqual(await now(s.consume(restart())), OK);
});

test("8.7 aborted while waiting for the answer", async () => {
  const s = gateSetup();
  const turn = new AbortController();
  const { result } = await s.open(restart(), turn.signal);
  const other = await s.open(restart("db"));
  const waiting = watch(other.result);
  turn.abort();
  assert.deepEqual(await now(result), no("aborted"));
  assert.equal(waiting.settled, false, "the abort reached another request");
  assert.deepEqual(await now(s.consume(restart())), no("no_grant"));
});

test("8.8 the channel is told that the answer is no longer wanted", async () => {
  for (const end of ["timeout", "aborted"] as const) {
    // Channels react differently. None of that may change the outcome.
    for (const reaction of ["none", "approve", "reject"] as const) {
      const s = gateSetup();
      const turn = new AbortController();
      const { result, ask } = await s.open(restart(), turn.signal);
      assert.equal(ask.signal.aborted, false);
      ask.signal.addEventListener("abort", () => {
        if (reaction === "approve") ask.answer("approve");
        if (reaction === "reject") ask.reply.reject(new Error("card closed"));
      });
      if (end === "timeout") await s.clock.advance(TIMEOUT);
      else turn.abort();
      assert.deepEqual(await now(result), no(end), `channel reaction: ${reaction}`);
      assert.equal(ask.signal.aborted, true);
      assert.deepEqual(await now(s.consume(restart())), no("no_grant"), `channel reaction: ${reaction}`);
    }
  }
});

test("8.9 no timer is left after any outcome", async () => {
  const outcomes: Record<string, (s: Setup) => Promise<unknown>> = {
    approve: async (s) => {
      await s.approved(restart());
    },
    consume: async (s) => {
      await s.approved(restart());
      assert.deepEqual(await now(s.consume(restart())), OK);
    },
    "consume, target changed": async (s) => {
      await s.approved(restart());
      s.target.read = async () => "r2";
      assert.deepEqual(await now(s.consume(restart())), no("target_changed"));
    },
    deny: async (s) => {
      const { result, ask } = await s.open(restart());
      ask.answer("deny");
      assert.deepEqual(await now(result), no("denied"));
    },
    "wrong approver": async (s) => {
      const { result, ask } = await s.open(restart());
      ask.answer("approve", "mallory");
      assert.deepEqual(await now(result), no("wrong_approver"));
    },
    "channel error": async (s) => {
      const { result, ask } = await s.open(restart());
      ask.reply.reject(new Error("channel is down"));
      assert.deepEqual(await now(result), no("channel_error"));
    },
    timeout: async (s) => {
      const { result } = await s.open(restart());
      await s.clock.advance(TIMEOUT);
      assert.deepEqual(await now(result), no("timeout"));
    },
    aborted: async (s) => {
      const turn = new AbortController();
      const { result } = await s.open(restart(), turn.signal);
      turn.abort();
      assert.deepEqual(await now(result), no("aborted"));
    },
    "fingerprint error": async (s) => {
      s.target.read = async () => { throw new Error("target is down"); };
      assert.deepEqual(await now(s.authorize(restart())), no("fingerprint_error"));
    },
  };
  for (const [label, run] of Object.entries(outcomes)) {
    const s = gateSetup();
    await run(s);
    assert.equal(s.clock.pending, 0, `timers left after: ${label}`);
  }
});

test("8.10 authorize: the fingerprint cannot be read or hangs", async () => {
  const failures: Setup["target"]["read"][] = [
    async () => { throw new Error("target is down"); },
    () => { throw new Error("target is down"); },
  ];
  for (const read of failures) {
    const s = gateSetup();
    s.target.read = read;
    assert.deepEqual(await now(s.authorize(restart())), no("fingerprint_error"));
    assert.equal(s.asks.length, 0, "somebody was asked");
  }

  for (const end of ["timeout", "aborted"] as const) {
    for (const late of ["resolve", "reject"] as const) {
      const s = gateSetup();
      const target = hangingTarget(s);
      const turn = new AbortController();
      const result = s.authorize(restart(), turn.signal);
      const state = watch(result);
      await s.clock.advance(TIMEOUT - 1);
      assert.equal(state.settled, false, "gave up too early");
      if (end === "timeout") await s.clock.advance(1);
      else turn.abort();
      assert.deepEqual(await now(result), no(end));
      assert.equal(target.signal?.aborted, true, "the target was not told");
      assert.equal(s.clock.pending, 0, "timers left");
      if (late === "resolve") target.reply.resolve("r1");
      else target.reply.reject(new Error("too late"));
      await settle();
      assert.equal(s.asks.length, 0, "somebody was asked");
    }
  }
});

test("8.11 consume: aborted while the fingerprint is read", async () => {
  const s = gateSetup();
  await s.approved(restart());
  const target = hangingTarget(s);
  const turn = new AbortController();
  const result = s.consume(restart(), turn.signal);
  const state = watch(result);
  await settle();
  assert.equal(state.settled, false);
  assert.equal(target.signal?.aborted, false);
  turn.abort();
  assert.deepEqual(await now(result), no("aborted"));
  assert.equal(target.signal?.aborted, true, "the target was not told");
  assert.equal(s.clock.pending, 0, "timers left");
  target.reply.reject(new Error("too late"));
  await settle();
  s.target.read = async () => "r1";
  assert.deepEqual(await now(s.consume(restart())), no("no_grant"));
});

test("8.12 consume: the fingerprint hangs", async () => {
  for (const ttl of [TTL, 5_000]) {
    const s = gateSetup(ttl === TTL ? {} : { grantTtlMs: ttl });
    await s.approved(restart());
    const target = hangingTarget(s);
    await s.clock.advance(1_000);
    const result = s.consume(restart());
    watch(result);
    await s.clock.advance(ttl);
    assert.deepEqual(await now(result), no("no_grant"));
    assert.equal(target.signal?.aborted, true, "the target was not told");
    assert.equal(s.clock.pending, 0, "timers left");
    target.reply.resolve("r1");
    await settle();
    s.target.read = async () => "r1";
    assert.deepEqual(await now(s.consume(restart())), no("no_grant"));
  }
});

test("8.13 a redactor that throws is an internal error", async () => {
  const broken = () => { throw new Error("redactor is broken"); };
  const s = gateSetup({ redactor: { text: broken, value: broken } });
  assert.deepEqual(await now(s.authorize(restart())), no("internal_error"));
  assert.equal(s.asks.length, 0, "somebody was asked");
  assert.equal(s.entries.length, 1, "one entry per call");
  assert.equal(s.clock.pending, 0, "timers left");
});

test("8.14 a late timer does not make an answer count", async () => {
  // A busy process: the time is over, but no timer has fired yet.
  let time = 0;
  const s = gateSetup({ clock: { now: () => time, setTimer: () => () => {} } });
  const { result, ask } = await s.open(restart());
  time = TIMEOUT;
  ask.answer("approve");
  assert.deepEqual(await now(result), no("timeout"));
  assert.equal(ask.signal.aborted, true);
  assert.deepEqual(await now(s.consume(restart())), no("no_grant"));
});

test("8.15 consume: the second look at the target hangs", async () => {
  for (const end of ["expiry", "aborted"] as const) {
    const s = gateSetup();
    await s.approved(restart());
    const reply = deferred<string>();
    const signals: AbortSignal[] = [];
    s.target.read = (_, signal) => {
      signals.push(signal);
      return signals.length === 1 ? Promise.resolve("r1") : reply.promise;
    };
    const turn = new AbortController();
    const result = s.consume(restart(), turn.signal);
    const state = watch(result);
    await settle();
    assert.equal(signals.length, 2, "the target was not read again");
    assert.equal(state.settled, false);
    if (end === "expiry") await s.clock.advance(TTL);
    else turn.abort();
    assert.deepEqual(await now(result), no(end === "expiry" ? "no_grant" : "aborted"));
    assert.equal(signals[1]!.aborted, true, "the target was not told");
    assert.equal(s.clock.pending, 0, "timers left");
    reply.reject(new Error("too late"));
    await settle();
  }
});

test("8.16 a clock that fails after the audit entry gives internal_error and no grant", async () => {
  const clock = new ManualClock();
  let broken = false;
  const results: unknown[] = [];
  const s = gateSetup({
    clock: {
      now: () => { if (broken) throw new Error("clock"); return clock.now(); },
      setTimer: (ms, fire) => clock.setTimer(ms, fire),
    },
    audit: { append: async ({ result }) => { results.push(result); broken = true; } },
  });
  const { result, ask } = await s.open(restart());
  ask.answer("approve");
  assert.deepEqual(await now(result), no("internal_error"));
  assert.deepEqual(results, [OK, no("internal_error")]);
  broken = false;
  assert.deepEqual(await now(s.consume(restart())), no("no_grant"));
});

test("8.17 no listener is left on the caller's signal", async () => {
  const s = gateSetup();
  const { signal } = new AbortController();
  const { result, ask } = await s.open(restart(), signal);
  ask.answer("approve");
  assert.deepEqual(await now(result), OK);
  assert.equal(getEventListeners(signal, "abort").length, 0, "after authorize");
  assert.deepEqual(await now(s.consume(restart(), signal)), OK);
  assert.equal(getEventListeners(signal, "abort").length, 0, "after consume");
});

test("8.18 authorize: a fingerprint that is not a string is an error", async () => {
  const s = gateSetup();
  s.target.read = async () => undefined as unknown as string;
  assert.deepEqual(await now(s.authorize(restart())), no("fingerprint_error"));
  assert.equal(s.asks.length, 0, "somebody was asked");
});

test("8.19 the first end of a call keeps its reason", async () => {
  const s = gateSetup();
  const turn = new AbortController();
  const { result, ask } = await s.open(restart(), turn.signal);
  ask.signal.addEventListener("abort", () => turn.abort());
  await s.clock.advance(TIMEOUT);
  assert.deepEqual(await now(result), no("timeout"));

  const late = new AbortController();
  let time = 0;
  const other = gateSetup({ clock: { now: () => time, setTimer: () => () => {} } });
  const second = await other.open(restart(), late.signal);
  late.abort();
  time = TIMEOUT;
  assert.deepEqual(await now(second.result), no("aborted"));
});
