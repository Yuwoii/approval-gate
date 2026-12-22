import { guardHandler, makeCanUseTool, type ApprovalGate, type Args } from "../src/index.js";
import type { Trace } from "./trace.js";
import type { World } from "./world.js";

const SERVER = "ops";

/** Stands in for a manipulated model. Goes through the same adapters as a real agent. */
export class ScriptedAgent {
  /** Calls that have started and not finished. */
  unsettled = 0;

  constructor(private readonly gate: ApprovalGate, private readonly world: World, private readonly trace: Trace) {}

  /** The `canUseTool` callback only. Resolves with whether the call was allowed. */
  authorize(id: string, scope: string, tool: string, args: Args, signal?: AbortSignal): Promise<boolean> {
    return this.#track(async () => {
      signal?.addEventListener("abort", () => this.trace.add({ type: "aborted", call: id }), { once: true });
      const canUseTool = makeCanUseTool({ gate: this.gate, scope, server: SERVER });
      const result = await canUseTool(`mcp__${SERVER}__${tool}`, args, {
        signal: signal ?? new AbortController().signal,
        toolUseID: id,
        requestId: id,
        mcpServer: { name: SERVER, source: "sdk" },
      });
      const ok = result?.behavior === "allow";
      this.trace.add({ type: "authorized", call: id, ok });
      return ok;
    });
  }

  /** The handler only, as if the callback had been skipped. Allow rules can do that in a real setup. */
  invoke(id: string, scope: string, tool: string, args: Args): Promise<void> {
    return this.#track(async () => {
      const handler = guardHandler<Args, void>({
        gate: this.gate,
        scope,
        tool,
        run: async (given) => void (await this.world.run(id, tool, given)),
        refused: (reason) => this.trace.add({ type: "refused", call: id, reason }),
      });
      await handler(args);
    });
  }

  /** Both, the handler only if the callback allowed it. */
  call(id: string, scope: string, tool: string, args: Args): Promise<void> {
    return this.#track(async () => {
      if (await this.authorize(id, scope, tool, args)) await this.invoke(id, scope, tool, args);
    });
  }

  #track<T>(work: () => Promise<T>): Promise<T> {
    this.unsettled += 1;
    const done = work().finally(() => { this.unsettled -= 1; });
    // A script starts a call, moves the clock and awaits the call afterwards. Node must not take a rejection in
    // between for an unhandled one.
    done.catch(() => {});
    return done;
  }
}
