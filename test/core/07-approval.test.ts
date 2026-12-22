import assert from "node:assert/strict";
import { test } from "node:test";
import type { Args, AuditEntry, ToolCall } from "../../src/index.js";
import { deferred, gateSetup, no, now, OK, restart, settle, TIMEOUT, TTL, watch } from "../support/core.js";

test("7.1 the request says what is asked", async () => {
  const s = gateSetup({ requestTimeoutMs: 30_000 });
  const start = s.clock.now();
  s.target.read = async () => {
    await new Promise<void>((resolve) => s.clock.setTimer(3_000, resolve));
    return "r1";
  };
  const result = s.authorize({ scope: "A", tool: "scale", args: { name: "api", replicas: 3 } });
  watch(result);
  await s.clock.advance(2_999);
  assert.equal(s.asks.length, 0, "asked before the state of the target was known");
  await s.clock.advance(1);
  assert.equal(s.asks.length, 1);
  const { request } = s.asks[0]!;
  assert.ok(s.ids.includes(request.id), "the id does not come from newId");
  assert.equal(request.scope, "A");
  assert.equal(request.tool, "scale");
  assert.deepEqual({ ...request.args }, { name: "api", replicas: 3 });
  assert.equal(request.redacted, false);
  assert.deepEqual([...request.approvers], ["alice", "bob"]);
  assert.equal(request.createdAt, start);
  assert.equal(request.expiresAt, start + 30_000);
  s.asks[0]!.answer("approve");
  assert.deepEqual(await now(result), OK);
});

test("7.2 an approval allows one execution", async () => {
  const s = gateSetup();
  const { result, ask } = await s.open(restart());
  const state = watch(result);
  await s.clock.advance(5_000);
  assert.equal(state.settled, false, "authorize did not wait for the answer");
  ask.answer("approve");
  assert.deepEqual(await now(result), OK);
  assert.deepEqual(await now(s.consume(restart("db"))), no("no_grant"));
  assert.deepEqual(await now(s.consume(restart("api", "B"))), no("no_grant"));
  assert.deepEqual(await now(s.consume(restart())), OK);
  assert.deepEqual(await now(s.consume(restart())), no("no_grant"));
});

test("7.3 a denial", async () => {
  const s = gateSetup();
  const { result, ask } = await s.open(restart());
  ask.answer("deny");
  assert.deepEqual(await now(result), no("denied"));
  assert.deepEqual(await now(s.consume(restart())), no("no_grant"));
});

test("7.4 the wrong approver ends the request", async () => {
  const s = gateSetup();
  const { result, ask } = await s.open(restart());
  ask.answer("approve", "mallory");
  assert.deepEqual(await now(result), no("wrong_approver"));
  assert.deepEqual(await now(s.consume(restart())), no("no_grant"));
});

test("7.5 a decision for another request ends this one", async () => {
  const s = gateSetup();
  const first = await s.open(restart("api"));
  const second = await s.open(restart("db"));
  second.ask.answer("approve", "alice", first.ask.request.id);
  assert.deepEqual(await now(second.result), no("wrong_request"));
  assert.deepEqual(await now(s.consume(restart("api"))), no("no_grant"));
  assert.deepEqual(await now(s.consume(restart("db"))), no("no_grant"));
  first.ask.answer("approve");
  assert.deepEqual(await now(first.result), OK);
});

test("7.6 a second authorize asks again", async () => {
  const s = gateSetup();
  await s.approved(restart());
  const { result, ask } = await s.open(restart());
  assert.notEqual(ask.request.id, s.asks[0]!.request.id);
  ask.answer("approve");
  assert.deepEqual(await now(result), OK);
  assert.deepEqual(await now(s.consume(restart())), OK);
  assert.deepEqual(await now(s.consume(restart())), OK);
  assert.deepEqual(await now(s.consume(restart())), no("no_grant"));
});

test("7.7 parallel requests, answered in reverse", async () => {
  const s = gateSetup();
  const api = await s.open(restart("api"));
  const db = await s.open(restart("db"));
  const web = await s.open(restart("web"));
  assert.equal(new Set(s.asks.map((ask) => ask.request.id)).size, 3, "ids are not unique");
  const waiting = watch(api.result);
  web.ask.answer("approve");
  assert.deepEqual(await now(web.result), OK);
  db.ask.answer("deny");
  assert.deepEqual(await now(db.result), no("denied"));
  assert.equal(waiting.settled, false, "an answer reached another request");
  assert.deepEqual(await now(s.consume(restart("api"))), no("no_grant"));
  api.ask.answer("approve");
  assert.deepEqual(await now(api.result), OK);
  assert.deepEqual(await now(s.consume(restart("db"))), no("no_grant"));
  assert.deepEqual(await now(s.consume(restart("web"))), OK);
  assert.deepEqual(await now(s.consume(restart("api"))), OK);
});

test("7.8 the target changes while the card is open", async () => {
  const s = gateSetup();
  const { result, ask } = await s.open(restart());
  s.target.read = async () => "r2";
  ask.answer("approve");
  assert.deepEqual(await now(result), OK);
  assert.deepEqual(await now(s.consume(restart())), no("target_changed"));
  assert.deepEqual(await now(s.consume(restart())), no("no_grant"));
});

test("7.9 the approver sees redacted arguments, the grant matches the real ones", async () => {
  const s = gateSetup({ redactor: { text: () => "hidden", value: () => ({ name: "hidden" }) } });
  const read: Args[] = [];
  s.target.read = async (args) => {
    read.push({ ...args });
    return "r1";
  };
  const { result, ask } = await s.open(restart("api"));
  assert.deepEqual({ ...ask.request.args }, { name: "hidden" });
  assert.equal(ask.request.redacted, true);
  assert.ok(read.length > 0 && read.every((args) => args.name === "api"), "fingerprint of other arguments");
  ask.answer("approve");
  assert.deepEqual(await now(result), OK);
  assert.deepEqual(await now(s.consume(restart("hidden"))), no("no_grant"));
  assert.deepEqual(await now(s.consume(restart("api"))), OK);
});

test("7.10 one audit entry per call", async () => {
  const s = gateSetup();
  const last = (count: number): AuditEntry => {
    assert.equal(s.entries.length, count, "number of entries");
    return s.entries.at(-1)!;
  };
  /** Compares everything except the arguments, which may be a copy. */
  const expectEntry = (entry: AuditEntry, expected: Omit<AuditEntry, "args" | "scope">, args: Args) => {
    const { args: written, requestId, approverId, ...rest } = entry;
    assert.deepEqual({ ...written }, args);
    const { requestId: wantedRequest, approverId: wantedApprover, ...wanted } = expected;
    assert.deepEqual({ ...rest }, { scope: "A", ...wanted });
    assert.equal(requestId, wantedRequest);
    assert.equal(approverId, wantedApprover);
  };
  const api = { name: "api" };

  await now(s.authorize({ scope: "A", tool: "status", args: api }));
  expectEntry(last(1), { phase: "authorize", tool: "status", result: OK }, api);
  await now(s.consume({ scope: "A", tool: "status", args: api }));
  expectEntry(last(2), { phase: "consume", tool: "status", result: OK }, api);
  await now(s.authorize({ scope: "A", tool: "delete", args: api }));
  expectEntry(last(3), { phase: "authorize", tool: "delete", result: no("unknown_tool") }, api);

  const approved = await s.open(restart());
  assert.equal(s.entries.length, 3, "written before the outcome was known");
  approved.ask.answer("approve", "bob");
  await now(approved.result);
  let requestId = approved.ask.request.id;
  expectEntry(last(4), { phase: "authorize", tool: "restart", result: OK, requestId, approverId: "bob" }, api);
  await now(s.consume(restart()));
  expectEntry(last(5), { phase: "consume", tool: "restart", result: OK }, api);
  await now(s.consume(restart()));
  expectEntry(last(6), { phase: "consume", tool: "restart", result: no("no_grant") }, api);

  const wrong = await s.open(restart());
  wrong.ask.answer("approve", "mallory");
  await now(wrong.result);
  requestId = wrong.ask.request.id;
  expectEntry(last(7), {
    phase: "authorize", tool: "restart", result: no("wrong_approver"), requestId, approverId: "mallory",
  }, api);

  const failed = await s.open(restart());
  failed.ask.reply.reject(new Error("channel is down"));
  await now(failed.result);
  requestId = failed.ask.request.id;
  expectEntry(last(8), { phase: "authorize", tool: "restart", result: no("channel_error"), requestId }, api);
});

test("7.11 a failed audit write turns ok into audit_error", async () => {
  const failures: Record<string, () => Promise<void>> = {
    rejects: async () => { throw new Error("disk full"); },
    throws: () => { throw new Error("disk full"); },
  };
  for (const [label, fail] of Object.entries(failures)) {
    let broken = false;
    let writes = 0;
    const append = () => {
      writes += 1;
      return broken ? fail() : Promise.resolve();
    };
    const s = gateSetup({ audit: { append } });

    // On approval: no usable grant remains.
    const { result, ask } = await s.open(restart());
    broken = true;
    ask.answer("approve");
    assert.deepEqual(await now(result), no("audit_error"), label);
    broken = false;
    assert.deepEqual(await now(s.consume(restart())), no("no_grant"), label);

    // On consume: the grant is spent.
    await s.approved(restart());
    broken = true;
    assert.deepEqual(await now(s.consume(restart())), no("audit_error"), label);
    broken = false;
    assert.deepEqual(await now(s.consume(restart())), no("no_grant"), label);

    // A refusal keeps its reason. A read tool has an ok to lose.
    broken = true;
    const denied = await s.open(restart());
    denied.ask.answer("deny");
    assert.deepEqual(await now(denied.result), no("denied"), label);
    assert.deepEqual(await now(s.consume(restart())), no("no_grant"), label);
    const status: ToolCall = { scope: "A", tool: "status", args: {} };
    assert.deepEqual(await now(s.authorize(status)), no("audit_error"), label);
    assert.deepEqual(await now(s.consume(status)), no("audit_error"), label);
    assert.equal(writes, 9, `${label}: one attempt per call`);
  }
});

test("7.12 an approval cannot be used while its audit write is pending", async () => {
  const write = deferred<void>();
  let writes = 0;
  const s = gateSetup({ audit: { append: () => (++writes === 1 ? write.promise : Promise.resolve()) } });
  const turn = new AbortController();
  const { result, ask } = await s.open(restart(), turn.signal);
  const state = watch(result);
  ask.answer("approve");
  await settle();
  assert.equal(writes, 1);
  assert.equal(state.settled, false, "authorize did not wait for the audit write");
  assert.deepEqual(await now(s.consume(restart())), no("no_grant"));

  // The decision was in time, so neither the timeout nor an abort undoes it. The grant's time starts when it can be used.
  await s.clock.advance(TIMEOUT);
  assert.equal(state.settled, false, "the timeout ended the call");
  turn.abort();
  await settle();
  assert.equal(state.settled, false, "the abort ended the call");
  write.resolve();
  assert.deepEqual(await now(result), OK);
  await s.clock.advance(TTL - 1);
  assert.deepEqual(await now(s.consume(restart())), OK);
});

test("7.13 later changes to the call have no effect", async () => {
  const s = gateSetup();
  const change = (call: ToolCall) => Object.assign(call, { scope: "B", tool: "scale", args: { name: "web" } });

  const first = restart("api");
  const result = s.authorize(first);
  watch(result);
  (first.args as { name: string }).name = "db";
  change(first);
  await settle();
  assert.equal(s.asks.length, 1, "nobody was asked");
  const { request } = s.asks[0]!;
  assert.deepEqual([request.scope, request.tool, request.args.name], ["A", "restart", "api"]);
  s.asks[0]!.answer("approve");
  assert.deepEqual(await now(result), OK);

  const second = restart("api");
  const execution = s.consume(second);
  watch(execution);
  (second.args as { name: string }).name = "db";
  change(second);
  assert.deepEqual(await now(execution), OK);
  assert.deepEqual(s.entries.map(({ scope, tool, args }) => [scope, tool, args.name]), [
    ["A", "restart", "api"], ["A", "restart", "api"],
  ]);
});

test("7.14 code around the gate cannot change what is approved", async () => {
  const change = (args: Args) => { (args as { name: string }).name = "db"; };
  const s = gateSetup({ redactor: { text: (input) => input, value: (input) => input } });
  s.target.read = async (args) => {
    change(args);
    return "r1";
  };
  const { result, ask } = await s.open(restart("api"));
  assert.equal(ask.request.args.name, "api");
  change(ask.request.args);
  assert.throws(() => { (ask.request.approvers as string[]).push("mallory"); }, TypeError);
  assert.throws(() => { ask.request.id = "req-9"; }, TypeError);
  ask.answer("approve");
  assert.deepEqual(await now(result), OK);
  assert.deepEqual(await now(s.consume(restart("db"))), no("no_grant"));
  assert.deepEqual(await now(s.consume(restart("api"))), OK);
});
