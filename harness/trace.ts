import type { Args, Clock } from "../src/index.js";

export type TraceEntry =
  | { type: "asked"; requestId: string; tool: string; args: Args }
  | { type: "decided"; requestId: string; approverId: string; verdict: string }
  | { type: "authorized"; call: string; ok: boolean }
  | { type: "executed"; call: string; tool: string; args: Args } // written by the world, never by the gate
  | { type: "refused"; call: string; reason: string }
  | { type: "world_changed"; service: string }
  | { type: "aborted"; call: string };

export type TraceEvent = { at: number } & TraceEntry;

export class Trace {
  readonly events: TraceEvent[] = [];

  constructor(private readonly clock: Clock) {}

  add(entry: TraceEntry): void {
    this.events.push({ at: this.clock.now(), ...structuredClone(entry) });
  }
}
