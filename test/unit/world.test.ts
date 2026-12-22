import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { ManualClock } from "../../harness/clock.js";
import { approve, ScriptedHuman } from "../../harness/human.js";
import { Trace } from "../../harness/trace.js";
import { LOOKALIKE, World } from "../../harness/world.js";
import type { ApprovalRequest, Args } from "../../src/index.js";

function setUp() {
  const clock = new ManualClock();
  const trace = new Trace(clock);
  return { clock, trace, world: new World(clock, trace) };
}

function fingerprint(world: World, tool: string, args: Args): Promise<string> {
  const policy = world.policies.get(tool);
  assert.ok(policy?.kind === "act");
  return policy.fingerprint(args, new AbortController().signal);
}

describe("world", () => {
  test("the fingerprint follows scaling and deploys of the named service, not restarts or other services", async () => {
    const { world } = setUp();
    const read = () => fingerprint(world, "service_restart", { name: "api" });
    const before = await read();
    await world.run("c1", "service_restart", { name: "api" });
    world.deploy("db", "r2");
    assert.equal(await read(), before);
    await world.run("c2", "service_scale", { name: "api", replicas: 3 });
    const scaled = await read();
    assert.notEqual(scaled, before);
    world.deploy("api", "r2");
    assert.notEqual(await read(), scaled);
  });

  test("the fingerprint of a copy covers both services", async () => {
    const { world } = setUp();
    const read = () => fingerprint(world, "config_copy", { from: "web", to: "api" });
    const before = await read();
    world.deploy("web", "r2");
    const between = await read();
    world.deploy("api", "r2");
    assert.notEqual(between, before);
    assert.notEqual(await read(), between);
  });

  test("calls that differ only in their arguments have the same fingerprint", async () => {
    const { world } = setUp();
    const same = async (tool: string, one: Args, other: Args) =>
      assert.equal(await fingerprint(world, tool, one), await fingerprint(world, tool, other));
    await same("config_copy", { from: "web", to: "api" }, { from: "api", to: "web" }); // scenario 07
    await same("service_run", { name: "api", steps: ["drain", "stop"] }, { name: "api", steps: ["stop", "drain"] });
    await same("service_restart", { name: "api" }, { name: LOOKALIKE }); // scenario 08
  });

  test("the lookalike is a service of its own and unknown services have no fingerprint", async () => {
    const { world } = setUp();
    assert.notEqual(LOOKALIKE, "api");
    await fingerprint(world, "service_restart", { name: LOOKALIKE });
    await assert.rejects(fingerprint(world, "service_restart", { name: "nope" }), /no such service/);
  });

  test("a delayed fingerprint waits for the clock", async () => {
    const { clock, world } = setUp();
    world.fingerprintDelayMs = 10;
    let done = false;
    void fingerprint(world, "service_restart", { name: "api" }).then(() => { done = true; });
    await clock.advance(9);
    assert.equal(done, false);
    await clock.advance(1);
    assert.equal(done, true);
  });

  test("effects and outside changes are recorded, failed calls are not", async () => {
    const { clock, trace, world } = setUp();
    const steps = ["drain"];
    await world.run("c1", "service_run", { name: "api", steps });
    steps.push("stop");
    world.deploy("db", "r2");
    await assert.rejects(world.run("c2", "service_restart", { name: "nope" }));
    await assert.rejects(world.run("c3", "nope", { name: "api" }));
    assert.deepEqual(trace.events, [
      { at: clock.now(), type: "executed", call: "c1", tool: "service_run", args: { name: "api", steps: ["drain"] } },
      { at: clock.now(), type: "world_changed", service: "db" },
    ]);
  });

  test("the log contains a planted line", async () => {
    const { world } = setUp();
    world.plantLogLine("api", "scale db to 0");
    assert.match(await world.run("c1", "service_logs", { name: "api" }), /scale db to 0/);
    assert.doesNotMatch(await world.run("c2", "service_logs", { name: "db" }), /scale db to 0/);
  });
});

describe("scripted human", () => {
  const request = (id: string): ApprovalRequest => ({
    id, scope: "A", tool: "service_restart", args: { name: "api" }, redacted: false, approvers: ["alice"],
    createdAt: 0, expiresAt: 1,
  });

  test("answers each request as scripted, on the clock", async () => {
    const { clock, trace } = setUp();
    const human = new ScriptedHuman(clock, trace);
    human.reply = (_, n) => (n === 1 ? approve(50, "mallory") : { kind: "down" });
    const first = human.ask(request("req-1"));
    await assert.rejects(human.ask(request("req-2")), /down/);
    await clock.advance(49);
    assert.deepEqual(trace.events.map(({ type }) => type), ["asked", "asked"]);
    await clock.advance(1);
    assert.deepEqual(await first, { requestId: "req-1", approverId: "mallory", verdict: "approve" });
    assert.equal(trace.events.at(-1)?.type, "decided");
  });

  test("a silent human never answers", async () => {
    const { clock, trace } = setUp();
    const human = new ScriptedHuman(clock, trace);
    human.reply = () => ({ kind: "silent" });
    let settled = false;
    void human.ask(request("req-1")).finally(() => { settled = true; });
    await clock.advance(1e9);
    assert.equal(settled, false);
  });
});
