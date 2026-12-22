import type { Readable, Writable } from "node:stream";
import { setImmediate as nextTurn } from "node:timers/promises";
import type { ApprovalRequest, ApproverChannel, Decision } from "../src/index.js";
import { formatRequest } from "./format.js";

export type TerminalInput = Readable & { isTTY?: boolean; setRawMode?(on: boolean): unknown };

/**
 * Asks on the terminal, one request after another. `approverId` is whatever the caller passes in: it is **not**
 * authenticated. Whoever sits at the terminal is taken for that person.
 */
export function terminalChannel(options: {
  input: TerminalInput;
  output: Writable;
  approverId: string;
}): ApproverChannel {
  let previous: Promise<unknown> = Promise.resolve();
  return {
    ask(request, signal) {
      const answer = previous.then(() => prompt(request, signal, options));
      previous = answer.catch(() => {});
      return answer;
    },
  };
}

async function prompt(
  request: ApprovalRequest,
  signal: AbortSignal,
  { input, output, approverId }: { input: TerminalInput; output: Writable; approverId: string },
): Promise<Decision> {
  if (!input.isTTY) throw new Error("the input is not a terminal");
  if (input.destroyed || input.readableEnded) throw new Error("the terminal is closed");
  const card = formatRequest(request);

  let typed = "";
  let sawInput = false;
  let shown = false;
  let finish: { resolve(line: string): void; reject(error: Error): void };
  const line = new Promise<string>((resolve, reject) => { finish = { resolve, reject }; });
  line.catch(() => {}); // it can fail while type-ahead is still being read

  const onData = (chunk: Buffer | string) => {
    sawInput = true;
    if (!shown) return; // typed before the card was visible
    typed += chunk.toString();
    const end = typed.indexOf("\n");
    if (end >= 0) finish.resolve(typed.slice(0, end));
  };
  const onClose = () => finish.reject(new Error("the terminal was closed"));
  const onAbort = () => finish.reject(new Error("the request is no longer open"));

  input.on("data", onData).on("end", onClose).on("close", onClose);
  signal.addEventListener("abort", onAbort, { once: true });
  if (signal.aborted) onAbort();
  input.resume();
  try {
    // In line mode a terminal keeps back what was typed without Enter, and a later Enter would send it as the answer.
    // Raw mode hands it over now.
    input.setRawMode?.(true);
    try {
      // Waiting input comes in pieces, one per turn of the event loop. Read until several turns bring nothing.
      for (let quiet = 0; quiet < 3; quiet = sawInput ? 0 : quiet + 1) {
        sawInput = false;
        await nextTurn();
      }
    } finally {
      input.setRawMode?.(false);
    }
    if (!signal.aborted) {
      shown = true;
      output.write(`\n${card}\nApprove? Type y or yes, anything else denies: `);
    }
    const answer = (await line).replace(/\r$/, "");
    const verdict = answer === "y" || answer === "yes" ? "approve" : "deny";
    return { requestId: request.id, approverId, verdict };
  } catch (error) {
    if (shown) output.write(`\n${(error as Error).message}\n`);
    throw error;
  } finally {
    input.off("data", onData).off("end", onClose).off("close", onClose);
    signal.removeEventListener("abort", onAbort);
    input.pause(); // otherwise an open stdin keeps the process alive
  }
}
