import assert from "node:assert/strict";
import { test } from "node:test";
import { ManualClock } from "../../harness/clock.js";
import { createAuditLog, createRedactor, type AuditEntry, type AuditSink, type Redactor } from "../../src/index.js";
import { deferred, gateSetup, no, now, OK, restart, settle, watch, type Deferred } from "../support/core.js";

const identity: Redactor = { text: (input) => input, value: (input) => structuredClone(input) };
const entry = (name = "api"): AuditEntry => ({
  phase: "authorize", scope: "A", tool: "restart", args: { name }, result: OK, requestId: "req-1", approverId: "alice",
});

function setup(redactor = identity, sink?: AuditSink) {
  const clock = new ManualClock();
  const lines: string[] = [];
  const log = createAuditLog({ clock, redactor, sink: sink ?? (async (line) => void lines.push(line)) });
  return { clock, lines, log };
}

/** A sink that finishes each write only when the test says so. */
function slowSink() {
  const writes: (Deferred<void> & { line: string })[] = [];
  const sink: AuditSink = (line) => {
    const write = { ...deferred<void>(), line };
    writes.push(write);
    return write.promise;
  };
  return { writes, sink, seqs: () => writes.map(({ line }) => JSON.parse(line).seq) };
}

test("10.1 one line of JSON per entry", async () => {
  const { clock, lines, log } = setup();
  const start = clock.now();
  await now(log.append(entry("line\nbreak\r\n")));
  await clock.advance(5);
  const refusal: AuditEntry = { phase: "consume", scope: "A", tool: "restart", args: {}, result: no("no_grant") };
  await now(log.append(refusal));
  assert.equal(lines.length, 2);
  for (const line of lines) assert.doesNotMatch(line, /[\r\n]/);
  assert.deepEqual(lines.map((line) => JSON.parse(line)), [
    { seq: 1, at: start, ...entry("line\nbreak\r\n") },
    { seq: 2, at: start + 5, ...refusal },
  ]);
});

test("10.2 overlapping entries are written one at a time, in order", async () => {
  const { writes, sink, seqs } = slowSink();
  const { clock, log } = setup(identity, sink);
  const start = clock.now();
  const names = ["api", "db", "web"];
  const all = [];
  for (const name of names) {
    all.push(log.append(entry(name)));
    await clock.advance(5);
  }
  for (let done = 0; done < 3; done++) {
    assert.deepEqual(seqs(), [1, 2, 3].slice(0, done + 1), "the next line did not wait, or did not come");
    writes[done]!.resolve();
    await settle();
  }
  await now(Promise.all(all));
  const records = writes.map(({ line }) => JSON.parse(line));
  assert.deepEqual(records.map(({ args }) => args.name), names);
  assert.deepEqual(records.map(({ at }) => at), [start, start + 5, start + 10], "at is the time of append");
});

test("10.3 no secret reaches the sink", async () => {
  // Quotes, a backslash and a line break look different once they are inside JSON.
  const secrets = ["correct-horse", 'pa"ss\\wo\nrd'];
  const { lines, log } = setup(createRedactor({ literals: secrets }));
  for (const secret of secrets) {
    await now(log.append({
      ...entry(), scope: secret, tool: `x${secret}`, requestId: secret, approverId: secret,
      args: { name: secret, [secret]: 1, nested: [{ deep: `x ${secret} y` }] },
    }));
    const line = lines.at(-1)!;
    for (const form of [secret, JSON.stringify(secret).slice(1, -1)]) {
      assert.ok(!line.includes(form), `the line contains ${JSON.stringify(form)}`);
    }
    const record = JSON.parse(line);
    assert.equal(record.scope, "[REDACTED]");
    assert.equal(record.args.nested[0].deep, "x [REDACTED] y");
    assert.deepEqual([record.phase, record.result], ["authorize", OK]);
  }
});

test("10.4 a value JSON cannot hold does not stop the entry", async () => {
  const { lines, log } = setup(createRedactor({ literals: [] }));
  const args: Record<string, unknown> = { name: "api", big: 1n, fn: () => 1, nan: NaN };
  args.self = args;
  await now(log.append({ ...entry(), args }));
  assert.equal(lines.length, 1);
  const record = JSON.parse(lines[0]!);
  assert.equal(record.args.name, "api");
  assert.equal(record.tool, "restart");
  for (const key of ["big", "fn", "nan", "self"]) {
    assert.ok(typeof record.args[key] === "string" && record.args[key] !== "", `${key} left no marker`);
  }
});

test("10.5 append settles with the sink", async () => {
  const { writes, sink } = slowSink();
  const { log } = setup(identity, sink);
  const good = log.append(entry());
  const state = watch(good);
  await settle();
  assert.equal(state.settled, false, "append did not wait for the sink");
  writes[0]!.resolve();
  await now(good);

  const bad = log.append(entry());
  watch(bad);
  await settle();
  writes[1]!.reject(new Error("disk full"));
  await assert.rejects(now(bad), /disk full/);
});

test("10.6 one failed write does not block later ones", async () => {
  const { writes, sink, seqs } = slowSink();
  const { log } = setup(identity, sink);
  const first = log.append(entry());
  const second = log.append(entry());
  watch(first);
  watch(second);
  await settle();
  writes[0]!.reject(new Error("disk full"));
  await assert.rejects(now(first), /disk full/);
  await settle();
  assert.deepEqual(seqs(), [1, 2]);
  writes[1]!.resolve();
  await now(second);

  const third = log.append(entry());
  watch(third);
  await settle();
  assert.deepEqual(seqs(), [1, 2, 3]);
  writes[2]!.resolve();
  await now(third);
});

test("10.7 later changes to an entry do not reach its line", async () => {
  const { writes, sink } = slowSink();
  const { log } = setup(identity, sink);
  watch(log.append(entry("api")));
  const second = entry("db");
  watch(log.append(second));
  (second.args as { name: string }).name = "web";
  await settle();
  writes[0]!.resolve();
  await settle();
  assert.equal(JSON.parse(writes[1]!.line).args.name, "db");
});

test("10.8 Unicode line separators are escaped", async () => {
  const { lines, log } = setup();
  await now(log.append(entry("a\u2028b\u2029c\u0085d")));
  assert.doesNotMatch(lines[0]!, /[\u0085\u2028\u2029]/);
  assert.equal(JSON.parse(lines[0]!).args.name, "a\u2028b\u2029c\u0085d");
});

test("10.9 control and direction characters are escaped", async () => {
  const { lines, log } = setup();
  const name = "a\u007fb\u009bc\u061cd\u200ee\u200ff\u202ag\u202eh\u2066i\u2069j";
  await now(log.append(entry(name)));
  assert.match(lines[0]!, /^[\x20-\x7e]*$/);
  assert.equal(JSON.parse(lines[0]!).args.name, name);
});

test("10.10 a password in escaped JSON is neither on the card nor in the log", async () => {
  let name = '{"user":"bob","password":"S3CRETxy"}';
  for (let depth = 1; depth <= 3; depth++) {
    name = JSON.stringify({ body: name });
    const redactor = createRedactor({ literals: [] });
    const { lines, log } = setup(redactor);
    const s = gateSetup({ redactor, audit: log });
    const { result, ask } = await s.open(restart(`curl -d ${name} https://example.com`));
    assert.equal(ask.request.redacted, true);
    assert.ok(!JSON.stringify(ask.request).includes("S3CRETxy"), `card, depth ${depth}`);
    ask.answer("approve");
    assert.deepEqual(await now(result), OK);
    assert.equal(lines.length, 1);
    assert.ok(!lines[0]!.includes("S3CRETxy"), `log, depth ${depth}`);
  }
});
