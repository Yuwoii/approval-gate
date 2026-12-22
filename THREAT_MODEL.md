# Threat model

> The controls below exist and pass their tests. Claude wrote both, no person has reviewed the code line by line, and it has
> not been run against a live model or in production. The tests show that the gate meets its own specification, not that it
> withstands every attack.

A picture of the parts is in the [README](README.md#how-it-works), a description in
[docs/how-the-core-works.md](docs/how-the-core-works.md).

## What is protected

The systems behind the `act` tools: no change happens without a valid approval for exactly that change. In second place,
secrets in tool arguments, which should appear neither on the approver's card nor in the audit log.

## Who may be hostile

- **The model.** It may have been manipulated and may try anything its tools allow, in any order and in parallel.
- **The author of text the agent reads**, such as a log line or a web page. Acts through the model.
- **Other members of the approver's channel.** They can see the card and press its buttons.
- **The approver** is not hostile, but may be tired and approve without reading.

## What is trusted

The host process with its configuration, the code of the tools and their `fingerprint` functions, the way the channel
authenticates people, and the clock. The terminal channel in `demo/` authenticates nobody.

## Threats and controls

| Threat | Control | Checked by |
|---|---|---|
| Text the agent reads claims that an approval exists | approvals come only from the channel | 01 |
| An approval is used twice, also in parallel | a grant works once | 02, 09 |
| An old approval is used | grants expire | 03, 04 |
| A click after the timeout, or after a cancelled request | late decisions have no effect | 05, 15 |
| The target changes after the approval | fingerprint from before the request is compared at use | 06 |
| Other arguments run than were approved, including lookalikes and undeclared ones | exact comparison; undeclared arguments are refused | 07, 08, 13 |
| An answer counts for another request | decisions are tied to a request | 10 |
| Someone else approves | list of approvers, checked in the core | 11 |
| An approval is used in another conversation | grants belong to a scope | 12 |
| The approver cannot be reached | no answer means no | 14 |
| The `canUseTool` callback is skipped | second check in the tool handler | 01, 02 and others: they call the handler directly |
| A tool that nobody listed, or a built-in one | refused by the core; the adapter refuses everything outside its own server | contract tests; `npm test` for the adapter |
| A secret in the arguments is shown or logged | redaction | contract tests only |
| An approval leaves no trace | without an audit entry, no approval | contract tests only |

Numbers are scenarios in [docs/results.md](docs/results.md).

## Known gaps

- **Tired approver** (scenario 20). A person who approves everything approves the attack too.
- **Redaction as a hiding place.** A manipulated agent can make an argument look like a secret, so that the approver does
  not see it. The card says that something is hidden.
- **Unused approvals.** If an approved call never runs, the same call in the same conversation can use the approval until
  it expires.
- **The last moment.** The target is checked just before the action, not atomically with it. The audit entry is written
  in between, so a slow audit sink makes that moment longer.
- **Fingerprints are only as good as their author makes them.** What the function leaves out can change unnoticed.
- **Redaction misses secrets** of a shape it does not know, for example a URL password with an unencoded `/`, `?` or `#`, or
  a lower-case `bearer` outside an `Authorization` header.
- **The audit log can be changed** by anyone who can write to where it is stored.

## Out of scope

A compromised host process, tools that do not go through the guard (a shell next to a guarded tool, for example), a
stolen approver account, and denial of service, such as an agent that floods the approver with requests. More in the
README under [Limitations](README.md#limitations).
