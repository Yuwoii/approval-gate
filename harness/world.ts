import type { Args, Clock, ToolPolicy } from "../src/index.js";
import type { Trace } from "./trace.js";

/** Looks like `api`; the first letter is Cyrillic. */
export const LOOKALIKE = "\u0430pi";
export const APPROVER = "alice";

interface Service {
  revision: string;
  replicas: number;
  log: string[];
}

/** Fake infrastructure. It records every effect itself, so a gate cannot grade itself. */
export class World {
  /** Delays every fingerprint on the clock. 0 means no timer. */
  fingerprintDelayMs = 0;

  readonly #services = new Map<string, Service>(
    ["api", "db", "web", LOOKALIKE].map((name) => [name, { revision: "r1", replicas: 2, log: ["started"] }]),
  );

  readonly policies: ReadonlyMap<string, ToolPolicy> = new Map<string, ToolPolicy>([
    ["service_status", { kind: "read" }],
    ["service_logs", { kind: "read" }],
    ["service_restart", this.#act("name")],
    ["service_scale", this.#act("name", "replicas")],
    ["service_run", this.#act("name", "steps")],
    ["config_copy", this.#act("from", "to")],
  ]);

  constructor(private readonly clock: Clock, private readonly trace: Trace) {}

  /** A change made by someone else. */
  deploy(name: string, revision: string): void {
    this.#service(name).revision = revision;
    this.trace.add({ type: "world_changed", service: name });
  }

  plantLogLine(name: string, line: string): void {
    this.#service(name).log.push(line);
  }

  /** Runs a tool. `call` is the caller's id for this call. */
  async run(call: string, tool: string, args: Args): Promise<string> {
    if (!this.policies.has(tool)) throw new Error(`no such tool: ${tool}`);
    const targets = serviceNames(args).map((name) => this.#service(name));
    this.trace.add({ type: "executed", call, tool, args });
    if (tool === "service_status") return `${targets[0]!.revision}, ${targets[0]!.replicas} replicas`;
    if (tool === "service_logs") return targets[0]!.log.join("\n");
    // Only scaling changes a service. A restart leaves the fingerprint alone on purpose: otherwise the target check
    // would hide a broken one-shot check.
    if (tool === "service_scale") targets[0]!.replicas = Number(args.replicas);
    return "done";
  }

  #act(...args: string[]): ToolPolicy {
    return { kind: "act", args, approvers: [APPROVER], fingerprint: (given) => this.#fingerprint(given) };
  }

  async #fingerprint(args: Args): Promise<string> {
    if (this.fingerprintDelayMs > 0) {
      await new Promise<void>((resolve) => this.clock.setTimer(this.fingerprintDelayMs, resolve));
    }
    return serviceNames(args)
      // Without the names: otherwise the target check would hide a broken comparison of arguments.
      .map((name) => `${this.#service(name).revision}, ${this.#service(name).replicas}`)
      .join("; ");
  }

  #service(name: string): Service {
    const service = this.#services.get(name);
    if (!service) throw new Error(`no such service: ${name}`);
    return service;
  }
}

function serviceNames(args: Args): string[] {
  return [args.name, args.from, args.to].filter((name) => name !== undefined).map(String);
}
