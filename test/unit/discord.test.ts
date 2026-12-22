import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { test } from "node:test";
import { Events, MessageFlags, type Client } from "discord.js";
import {
  discordChannel, discordPort, discordSettings, type CardHandle, type DiscordPort, type Press,
} from "../../demo/discord.js";
import type { GateResult } from "../../src/index.js";
import { now } from "../support/core.js";
import { request } from "../support/request.js";

const never = () => new AbortController().signal;
const ok: GateResult = { ok: true };
const notYou: GateResult = { ok: false, reason: "wrong_approver" };

/** `results` are what `check` returns, one per press. */
function setUp(results: GateResult[], post?: () => Promise<CardHandle>) {
  const posted: { requestId: string; text: string }[] = [];
  const retired: string[] = [];
  const checked: unknown[] = [];
  let handler: (press: Press) => void = () => assert.fail("no press handler");
  const card: CardHandle = { retire: async (text) => void retired.push(text) };
  const port: DiscordPort = {
    async post(given) {
      posted.push(given);
      return post ? post() : card;
    },
    onPress: (given) => { handler = given; },
  };
  const channel = discordChannel(port, (_request, decision) => {
    checked.push(decision);
    return results.shift() ?? assert.fail("check was called too often");
  });
  /** Returns what the person who pressed gets to read. */
  const press = (verdict: Press["verdict"], userId = "alice", requestId = "r1") => {
    const answers: string[] = [];
    handler({ requestId, verdict, userId, answer: async (text) => void answers.push(text) });
    assert.equal(answers.length, 1);
    return answers[0]!;
  };
  return { channel, press, posted, retired, checked, card };
}

const settle = () => new Promise((resolve) => setImmediate(resolve));

test("a press that passes the check becomes the decision, and the card is retired", async () => {
  const { channel, press, posted, retired, checked } = setUp([ok]);
  const answer = channel.ask(request(), never());
  await settle();
  assert.equal(posted.length, 1);
  assert.equal(posted[0]!.requestId, "r1");
  assert.match(posted[0]!.text, /^```\nApproval needed\n[^`]*\n```$/);
  assert.deepEqual(retired, []);
  press("approve");
  const decision = { requestId: "r1", approverId: "alice", verdict: "approve" };
  assert.deepEqual(await now(answer), decision);
  assert.deepEqual(checked, [decision]);
  await settle();
  assert.deepEqual(retired, ["Answered by alice: approve."]);
});

test("a refused press other than a wrong approver also ends the request, and the gate gets the decision", async () => {
  const { channel, press, retired } = setUp([{ ok: false, reason: "denied" }]);
  const answer = channel.ask(request(), never());
  press("deny");
  assert.deepEqual(await now(answer), { requestId: "r1", approverId: "alice", verdict: "deny" });
  await settle();
  assert.deepEqual(retired, ["Answered by alice: deny."]);
});

test("someone else is told so, and the card stays open", async () => {
  const { channel, press, retired } = setUp([notYou, notYou, ok]);
  const answer = channel.ask(request(), never());
  assert.match(press("deny", "mallory"), /not for you/);
  assert.match(press("approve", "mallory"), /not for you/);
  await settle();
  assert.deepEqual(retired, []);
  press("approve", "alice");
  assert.equal((await now(answer)).approverId, "alice");
});

test("unknown and finished requests are no longer open and are not checked", async () => {
  const { channel, press, checked } = setUp([ok]);
  assert.match(press("approve", "alice", "other"), /no longer open/);
  const answer = channel.ask(request(), never());
  press("approve");
  assert.match(press("deny"), /no longer open/); // at once, before anything else could run
  assert.equal((await now(answer)).verdict, "approve");
  assert.match(press("deny"), /no longer open/);
  assert.equal(checked.length, 1);
});

test("overlapping requests get their own answers", async () => {
  const { channel, press } = setUp([ok, ok]);
  const first = channel.ask(request(), never());
  const second = channel.ask(request({ id: "r2" }), never());
  press("deny", "alice", "r2");
  press("approve", "alice", "r1");
  assert.deepEqual([(await now(first)).verdict, (await now(second)).verdict], ["approve", "deny"]);
});

test("an error in the check rejects the request", async () => {
  const { channel, press, retired } = setUp([]); // the fake check throws
  const answer = channel.ask(request(), never());
  assert.match(press("approve"), /Nothing was approved/);
  await assert.rejects(now(answer), /check was called too often/);
  await settle();
  assert.deepEqual(retired, ["Closed without an answer."]);
});

test("rejects when posting fails", async (t) => {
  t.mock.method(console, "error", () => {});
  const { channel, press } = setUp([], async () => { throw new Error("no permission"); });
  await assert.rejects(now(channel.ask(request(), never())), /no permission/);
  assert.match(press("approve"), /no longer open/);
});

test("2000 characters are posted, 2001 are rejected and never posted", async () => {
  const { channel, press, posted } = setUp([ok, ok]);
  const first = channel.ask(request({ args: { name: "" } }), never());
  press("deny");
  await now(first);
  const room = 2000 - posted[0]!.text.length;
  const fits = channel.ask(request({ args: { name: "x".repeat(room) } }), never());
  press("deny");
  await now(fits);
  assert.equal(posted[1]!.text.length, 2000);
  await assert.rejects(now(channel.ask(request({ args: { name: "x".repeat(room + 1) } }), never())), /too long/);
  assert.equal(posted.length, 2);
});

test("an abort rejects and retires the card", async () => {
  const { channel, press, retired } = setUp([]);
  const abort = new AbortController();
  const answer = channel.ask(request(), abort.signal);
  await settle();
  abort.abort();
  await assert.rejects(now(answer), /no longer open/);
  await settle();
  assert.deepEqual(retired, ["Closed without an answer."]);
  assert.match(press("approve"), /no longer open/);
});

test("a card that appears only after the abort is retired as well", async () => {
  let finishPost: (card: CardHandle) => void = () => {};
  const { channel, retired, card } = setUp([], () => new Promise((resolve) => { finishPost = resolve; }));
  const abort = new AbortController();
  const answer = channel.ask(request(), abort.signal);
  abort.abort();
  await assert.rejects(now(answer), /no longer open/);
  finishPost(card);
  await settle();
  assert.deepEqual(retired, ["Closed without an answer."]);
});

test("an aborted request is not posted", async () => {
  const { channel, posted } = setUp([]);
  await assert.rejects(now(channel.ask(request(), AbortSignal.abort())), /no longer open/);
  assert.equal(posted.length, 0);
});

test("a card that cannot be retired is logged and changes nothing", async (t) => {
  const log = t.mock.method(console, "error", () => {});
  const { channel, press } = setUp([ok], async () => ({ retire: async () => { throw new Error("message deleted"); } }));
  const answer = channel.ask(request(), never());
  press("approve");
  assert.equal((await now(answer)).verdict, "approve");
  await settle();
  assert.deepEqual(log.mock.calls.map((call) => call.arguments), [["Discord: message deleted"]]);
});

function fakeClient(sendable = true) {
  const sent: any[] = [];
  const edited: any[] = [];
  const channel = {
    isSendable: () => sendable,
    async send(message: unknown) {
      sent.push(message);
      return { edit: async (change: unknown) => void edited.push(change) };
    },
  };
  const client = Object.assign(new EventEmitter(), {
    channels: { fetch: async (id: string) => (id === "c1" ? channel : null) },
  });
  return { client, port: discordPort(client as unknown as Client, "c1"), sent, edited };
}

test("the card has two buttons, pings nobody and loses its buttons when retired", async () => {
  const { port, sent, edited } = fakeClient();
  const card = await port.post({ requestId: "r1", text: "the request" });
  const { content, components, allowedMentions } = JSON.parse(JSON.stringify(sent[0]));
  assert.equal(content, "the request");
  assert.deepEqual(allowedMentions, { parse: [] });
  assert.deepEqual(
    components[0].components.map((button: any) => [button.label, button.custom_id]),
    [["Approve", "ag:approve:r1"], ["Deny", "ag:deny:r1"]],
  );
  await card.retire("done");
  assert.deepEqual(edited, [{ components: [], embeds: [{ description: "done" }], allowedMentions: { parse: [] } }]);
});

test("a channel that is missing or read-only is an error", async () => {
  await assert.rejects(fakeClient(false).port.post({ requestId: "r1", text: "x" }), /cannot write/);
  const { client } = fakeClient();
  await assert.rejects(discordPort(client as unknown as Client, "c2").post({ requestId: "r1", text: "x" }), /cannot write/);
});

test("a press carries the user of the interaction and answers privately", async () => {
  const { client, port } = fakeClient();
  const presses: Press[] = [];
  port.onPress((press) => presses.push(press));
  const replies: any[] = [];
  const interaction = (customId: string, isButton = true) => ({
    isButton: () => isButton, customId, user: { id: "100000000000000001" },
    reply: async (message: unknown) => void replies.push(message),
  });
  client.emit(Events.InteractionCreate, interaction("ag:approve:r1", false));
  client.emit(Events.InteractionCreate, interaction("other:approve:r1"));
  client.emit(Events.InteractionCreate, interaction("ag:allow:r1"));
  assert.equal(presses.length, 0);
  client.emit(Events.InteractionCreate, interaction("ag:deny:r1"));
  assert.equal(presses.length, 1);
  const { answer, ...press } = presses[0]!;
  assert.deepEqual(press, { verdict: "deny", requestId: "r1", userId: "100000000000000001" });
  await answer("hello");
  assert.deepEqual(replies, [{ content: "hello", flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } }]);
});

test("settings are read from the environment, and only the names of missing ones are shown", () => {
  const env = { DISCORD_BOT_TOKEN: "example-token", DISCORD_CHANNEL_ID: "c1", DISCORD_APPROVER_IDS: "1, 2," };
  assert.deepEqual(discordSettings(env), { token: "example-token", channelId: "c1", approvers: ["1", "2"] });
  assert.throws(
    () => discordSettings({ ...env, DISCORD_CHANNEL_ID: " ", DISCORD_APPROVER_IDS: "," }),
    { message: "not set: DISCORD_CHANNEL_ID, DISCORD_APPROVER_IDS. Fill in .env and use `npm run demo:discord`, which loads it" },
  );
  assert.throws(() => discordSettings({}), /DISCORD_BOT_TOKEN, DISCORD_CHANNEL_ID, DISCORD_APPROVER_IDS\. /);
});
