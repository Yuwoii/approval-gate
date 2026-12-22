import assert from "node:assert/strict";
import { PassThrough } from "node:stream";
import { setTimeout as sleep } from "node:timers/promises";
import { test } from "node:test";
import { terminalChannel, type TerminalInput } from "../../demo/terminal.js";
import { request } from "../support/request.js";

const never = () => new AbortController().signal;

function setUp(isTTY = true) {
  const input: PassThrough & TerminalInput = Object.assign(new PassThrough(), { isTTY });
  const output = new PassThrough();
  let text = "";
  output.on("data", (chunk) => { text += chunk; });
  const channel = terminalChannel({ input, output, approverId: "alice" });
  const cards = () => text.split("Approval needed").length - 1;
  /** Waits until this many requests have been printed. */
  const shown = async (count: number) => {
    for (let tries = 0; cards() < count; tries += 1) {
      assert.ok(tries < 500, `only ${cards()} of ${count} cards were printed`);
      await sleep(2);
    }
  };
  return { input, channel, cards, shown, text: () => text };
}

for (const [line, verdict] of [
  ["y", "approve"], ["yes", "approve"], ["yes\r", "approve"],
  ["", "deny"], ["n", "deny"], ["yes please", "deny"], ["Y", "deny"], [" y", "deny"], ["ye", "deny"],
] as const) {
  test(`${JSON.stringify(line)} means ${verdict}`, async () => {
    const { input, channel, shown } = setUp();
    const answer = channel.ask(request(), never());
    await shown(1);
    input.write(`${line}\n`);
    assert.deepEqual(await answer, { requestId: "r1", approverId: "alice", verdict });
  });
}

test("an answer can arrive in pieces", async () => {
  const { input, channel, shown } = setUp();
  const answer = channel.ask(request(), never());
  await shown(1);
  input.write("ye");
  await sleep(5);
  input.write("s\n");
  assert.equal((await answer).verdict, "approve");
});

test("lines typed before the card is visible approve nothing", async () => {
  const { input, channel, shown } = setUp();
  input.write("y\ny\n");
  const first = channel.ask(request(), never());
  input.write("yes\n");
  await shown(1);
  input.write("n\ny\n"); // the second line is ahead of the next card
  assert.equal((await first).verdict, "deny");
  const second = channel.ask(request({ id: "r2" }), never());
  await shown(2);
  input.write("n\n");
  assert.deepEqual(await second, { requestId: "r2", approverId: "alice", verdict: "deny" });
});

/** Holds input back until Enter, like a terminal in line mode. Raw mode releases it. */
function lineMode(input: PassThrough & TerminalInput) {
  let raw = false;
  let held = "";
  const release = (end: number) => {
    if (end > 0) input.write(held.slice(0, end));
    held = held.slice(end);
  };
  input.setRawMode = (on) => {
    raw = on;
    if (raw) release(held.length);
  };
  return {
    isRaw: () => raw,
    type(keys: string) {
      held += keys;
      release(raw ? held.length : held.lastIndexOf("\n") + 1);
    },
  };
}

test("a y typed without Enter before the card is not completed by a later Enter", async () => {
  const { input, channel, shown } = setUp();
  const keyboard = lineMode(input);
  keyboard.type("y");
  const first = channel.ask(request(), never());
  await shown(1);
  assert.equal(keyboard.isRaw(), false, "the person cannot correct the line");
  keyboard.type("\ny"); // the y is ahead of the next card
  assert.equal((await first).verdict, "deny");
  const second = channel.ask(request({ id: "r2" }), never());
  await shown(2);
  keyboard.type("\n");
  assert.equal((await second).verdict, "deny");
  const third = channel.ask(request({ id: "r3" }), never());
  await shown(3);
  keyboard.type("y\n");
  assert.equal((await third).verdict, "approve");
});

test("overlapping requests are asked one after another", async () => {
  const { input, channel, cards, shown } = setUp();
  const first = channel.ask(request(), never());
  const second = channel.ask(request({ id: "r2" }), never());
  await shown(1);
  await sleep(20);
  assert.equal(cards(), 1);
  input.write("y\n");
  assert.deepEqual(await first, { requestId: "r1", approverId: "alice", verdict: "approve" });
  await shown(2);
  input.write("n\n");
  assert.deepEqual(await second, { requestId: "r2", approverId: "alice", verdict: "deny" });
});

test("rejects without a terminal, and without showing anything", async () => {
  const { channel, cards } = setUp(false);
  await assert.rejects(channel.ask(request(), never()), /not a terminal/);
  assert.equal(cards(), 0);
});

test("rejects when the terminal closes, and afterwards too", async () => {
  const { input, channel, shown } = setUp();
  const answer = channel.ask(request(), never());
  await shown(1);
  input.end("y"); // no line end, so no answer
  await assert.rejects(answer, /terminal was closed/);
  await assert.rejects(channel.ask(request(), never()), /terminal is closed/);
});

test("an abort closes the prompt, and the next request can be answered", async () => {
  const { input, channel, shown, text } = setUp();
  const abort = new AbortController();
  const first = channel.ask(request(), abort.signal);
  await shown(1);
  abort.abort();
  await assert.rejects(first, /no longer open/);
  assert.match(text(), /no longer open/);
  const second = channel.ask(request({ id: "r2" }), never());
  await shown(2);
  input.write("y\n");
  assert.equal((await second).requestId, "r2");
});

test("a request aborted before its turn is never shown", async () => {
  const { channel, cards } = setUp();
  await assert.rejects(channel.ask(request(), AbortSignal.abort()), /no longer open/);
  assert.equal(cards(), 0);
});

test("the input is released after an answer", async () => {
  const { input, channel, shown } = setUp();
  const listeners = () => ["data", "end", "close"].map((name) => input.listenerCount(name));
  const before = listeners();
  const answer = channel.ask(request(), never());
  await shown(1);
  input.write("y\n");
  await answer;
  assert.equal(input.isPaused(), true);
  assert.deepEqual(listeners(), before);
});
