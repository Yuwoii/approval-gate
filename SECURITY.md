# Security policy

**This is new code that no person has reviewed. Do not rely on it alone to protect anything that matters.** There is no
release yet, so there is no version with security support.

## Reporting a vulnerability

Please do not open a public issue. Report it through GitHub's private advisories:
<https://github.com/Yuwoii/approval-gate/security/advisories/new>

Say what you found, how to reproduce it and what an attacker could do with it. Fixes are made on `main`.

## Scope

In scope, for example:

- a way to run a guarded handler although the gate refused, or a tool of another server that the adapter lets through
- a contract, contract test or scenario that a gate can satisfy although it lets an unapproved action run
- a card in the terminal or in Discord that hides or misrepresents part of a request
- in the demo, a press by someone else, or input typed ahead, that counts as an approval

Out of scope: the gaps listed in the [threat model](THREAT_MODEL.md#known-gaps), and problems in
the Claude Agent SDK or Discord themselves.
