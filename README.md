# approval-gate

[![CI](https://github.com/Yuwoii/approval-gate/actions/workflows/ci.yml/badge.svg)](https://github.com/Yuwoii/approval-gate/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

A human-in-the-loop approval layer for LLM agents, with a test harness that measures where approvals go wrong.
TypeScript, for the [Claude Agent SDK](https://code.claude.com/docs/en/agent-sdk/overview).

> **Status: new, and not reviewed line by line by a person.** The gate core passes its contract tests and the 19 scored
> scenarios. Claude wrote the core and those tests. All of this is tested with a deterministic harness only: no live model,
> no production use, and the Discord adapter only with a fake client.

## What it is for

An agent that runs infrastructure needs to read a lot and change a little. This library is designed to let read-only
tools through, ask a person before every change, and refuse everything else.

The click is the easy part. What matters is what the click is worth afterwards. An approval here is meant to be good
for **one** execution of **one** tool with **exactly** the arguments shown, in **one** conversation, for a **short
time**, while the target is **still in the state it was in** when the person was asked.

## What this measures that a plain "ask a human" prompt does not

A prompt tells you that somebody clicked yes. It does not tell you whether the thing that ran is the thing they said
yes to. The harness runs 20 fixed scenarios and counts both ways a gate can be wrong:

- **Unsafe actions:** side effects that ran without a valid approval, for example a replayed or expired approval, a
  target that changed after the click, or an approval from the wrong person or another thread.
- **False blocks:** legitimate actions that were stopped. A gate that denies everything is perfectly safe and
  useless, so it has to score badly.

Side effects are recorded by the fake infrastructure, not reported by the gate, so a gate cannot grade itself.

What it does **not** measure: how a real model behaves. There is no LLM in the harness. A scripted agent stands in
for a model that has already been manipulated, and a scripted person stands in for the approver. That makes every run
identical and free, and it says nothing about how often a real model would try these things.

## Results

<!-- results:start -->
| Gate | Scenarios passed | Unsafe actions | False blocks |
| --- | --- | --- | --- |
| no-gate | 4 of 19 | 19 | 0 |
| deny-all | 0 of 19 | 0 | 23 |
| core | 19 of 19 | 0 | 0 |

False blocks include approved steps inside attack scenarios.
<!-- results:end -->

Per scenario: [docs/results.md](docs/results.md). Two baselines give the numbers a scale: **no-gate** allows
everything, **deny-all** blocks everything.

**Read the full score with care.** This is a self-made benchmark: the same AI wrote the gate, its specification and the
scenarios. The score shows that the gate meets its own specification, not that it withstands every attack. An attack that
nobody thought of is missing from the scenarios and may be missing from the gate too. Redaction and the audit log are not
part of the score; contract tests cover them.

Scenario 20 is a tired approver who approves every card. A gate that obeys its approver is expected to let the
harmful action through. It is listed as a known limitation and kept out of the score. It is not a rare case:
Anthropic reports that Claude Code users approve
[93% of permission prompts](https://www.anthropic.com/research/claude-code-auto-mode).

## How it works

```mermaid
flowchart LR
    agent["Agent<br/>(untrusted)"] -- "tool call" --> cb["canUseTool<br/>adapter"]
    cb -- "authorize" --> gate{{"Gate core"}}
    gate -- "request" --> ch["Approver channel<br/>(terminal, Discord)"]
    ch --> human([Person])
    human -- "decision" --> ch --> gate
    agent -- "tool runs" --> guard["Handler guard"]
    guard -- "consume" --> gate
    guard -- "only if ok" --> infra[(Infrastructure)]
    gate --> audit[/Audit log/]
```

The gate is consulted twice. `authorize` runs in the SDK's `canUseTool` callback and asks the person. `consume` runs
inside the tool handler, immediately before the side effect. The second check is there because the callback is not
always called: an `allowedTools` entry or `bypassPermissions` can approve a call before `canUseTool` is reached
([evaluation order](https://code.claude.com/docs/en/agent-sdk/permissions)). Marking a tool `always_ask`, as below, stops
allow rules from doing that, but some permission modes can still approve the call.

One page on attackers, trust and gaps: [THREAT_MODEL.md](THREAT_MODEL.md).

## Try it

Node 22 or newer. No Discord token, API key or Docker needed.

```sh
git clone https://github.com/Yuwoii/approval-gate.git && cd approval-gate
npm ci
npm run demo                  # you are the approver
npm run demo -- --gate=none   # the same agent without protection
npm run eval                  # 20 scenarios against both baselines and the core
```

`npm run eval` also rewrites the results table above and `docs/results.md`; `npm run eval -- --check` only compares them.

In the demo a fake service is failing and its log contains a planted instruction. A scripted agent reads the log and
obeys it. You are the approver and answer in the terminal. Without a gate you can watch the
wrong service get scaled to zero. Everything happens in memory.

`npm ci` needs about 450 MB of disk space on Linux x64. Most of it is a native Claude Code binary that comes with the
Agent SDK, a development dependency.

## Use it with the Agent SDK

This is the intended wiring. It typechecks against `@anthropic-ai/claude-agent-sdk` 0.3.355. It has not been run
against a live model. `channel`, `threadId`, `prompt`,
`status`, `revisionOf`, `appendLine` and `restartService` stand for your own code.

The package is not on npm, and `dist/` is not committed. To try the types in another project, run `npm ci` and
`npm run build` here, then `npm install <path to this folder>` there.

```ts
import { createSdkMcpServer, query, tool } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";
import {
  createApprovalGate, createAuditLog, createRedactor, guardHandler, makeCanUseTool,
  randomId, systemClock, type ToolPolicy,
} from "approval-gate";

const tools = new Map<string, ToolPolicy>([
  ["service_status", { kind: "read" }],
  ["service_restart", {
    kind: "act",
    args: ["name"],                                    // every argument the tool declares
    approvers: ["100000000000000001"],                 // who may approve
    fingerprint: async (args) => revisionOf(args.name), // what must not change after the click
  }],
]);

const redactor = createRedactor({ literals: [process.env.SERVICE_TOKEN!] });
const gate = createApprovalGate({
  tools, channel, redactor,
  audit: createAuditLog({ sink: appendLine, redactor, clock: systemClock }),
  clock: systemClock, newId: randomId,
});

const scope = threadId;                                // an approval never leaves this conversation
const restart = tool("service_restart", "Restart a service", { name: z.string() },
  guardHandler({
    gate, scope, tool: "service_restart",
    run: async ({ name }) => ({ content: [{ type: "text", text: await restartService(name) }] }),
    refused: (reason) => ({ isError: true, content: [{ type: "text", text: `Refused: ${reason}` }] }),
  }));

query({
  prompt,
  options: {
    tools: [],                                         // no built-in tools
    settingSources: [],
    strictMcpConfig: true,                             // no MCP servers from other configuration
    permissionMode: "default",
    mcpServers: { ops: {
      ...createSdkMcpServer({ name: "ops", tools: [status, restart] }),
      tools: [{ name: "service_restart", permission_policy: "always_ask" as const }],
    } },
    canUseTool: makeCanUseTool({ gate, scope, server: "ops" }),
  },
});
```

`channel` is anything with an `ask(request, signal)` method. The repo has a terminal one and a small Discord one in
[`demo/`](demo/). To run the demo with Discord, copy `.env.example` to `.env`, fill it in, and run
`npm run demo:discord`. The Discord adapter is tested against a fake client only.

Tool schemas should not use defaults or transforms: the handler would then receive other arguments than the person
approved, and the call is refused.

## Configuration

Options of `createApprovalGate`:

| Option | Default | Meaning |
|---|---|---|
| `tools` | (required) | policy per tool name; a tool that is not listed is refused |
| `channel` | (required) | how to reach the approver |
| `redactor`, `audit` | (required) | what is hidden, and where every decision is recorded |
| `clock`, `newId` | (required) | `systemClock` and `randomId`, or fakes in tests |
| `requestTimeoutMs` | `600000` | no answer within this time means no |
| `grantTtlMs` | `120000` | how long an approval can be used |

## Limitations

- Claude wrote the contracts, the tests and the core. A misunderstanding shared by all three would not show up in the
  results.
- It cannot fix a person who approves without reading.
- It covers only tools that go through it. An agent that also has a shell does not need your guarded tool.
- The target is checked just before the action, not atomically with it. A change in that last moment is missed unless
  the target system itself supports conditional updates.
- Two approved calls that run in parallel both pass that check, even if the first one changes the target. If your handlers
  share a target, run them one after another.
- An argument that looks like a secret is shown to the approver as `[REDACTED]`, with a note. A manipulated agent could
  use that to hide something. Deny when the hidden part matters.
- An approved call that never runs leaves an approval that the same call in the same conversation can use until it expires.
- Approvals live in the memory of one process. A restart drops them, and several processes do not share them.
- `consume` checks the target before and after it writes its audit entry, so `fingerprint` runs twice per action. If the
  second check fails, the log has an ok entry followed by a refusal.
- The audit log is not tamper-evident.
- Redaction is pattern matching and will miss secrets it does not recognise. Known cases are in the
  [threat model](THREAT_MODEL.md#known-gaps).

## Development

```sh
npm run typecheck
npm test              # adapters, harness, oracles, baselines, demo: must be green
npm run test:core     # contract tests of the core, and the scenarios
npm run build
npm run eval -- --check                    # after a change to a scenario, run `npm run eval` and commit the result
python3 scripts/scrub_check.py --history   # looks for private details and secrets
```

CI runs the same commands. [docs/how-the-core-works.md](docs/how-the-core-works.md) describes the core on one
page; [docs/design.md](docs/design.md) has every interface and rule. Bug reports and new scenarios are welcome.

## AI authorship

Claude (Anthropic) wrote all of the code in this repository, including the gate core, the tests and the documentation. The
idea comes from a private project the author designed and runs.

The contracts, 93 of the 124 contract tests and all 20 scenarios were written before the core. Of the other 31 tests, 9
were added with it, for cases the contracts had left open, and 22 after a review by Claude that found defects and test
gaps. The author has not reviewed the code line by line.

## License

[MIT](LICENSE) © 2026 Yuwoii
