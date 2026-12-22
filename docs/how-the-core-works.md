# How the core works

A way into `src/core/`, for reading the code. The exact rules are the doc comments there, repeated in
[section 4 of the design](design.md#4-core-contracts). This page says how the parts work together and why.

## Two calls per action

`authorize` runs before the tool and may wait for a person. `consume` runs in the tool handler, immediately before the
side effect, and never asks anyone. What connects the two is a *grant*: permission for one execution of one call.

`authorize`, for a tool of kind `act` ([gate.ts](../src/core/gate.ts)):

1. Copy the arguments, so that nobody can change them later.
2. Refuse an unknown tool, undeclared arguments, arguments that cannot be compared, and a call that is already aborted.
3. Read the *fingerprint*, a string from your code that describes the state of the target. This happens before the
   question, so a change while the card is open counts as a change.
4. Redact the arguments and send the request to the channel.
5. Check the answer: this request, a listed approver, exactly `"approve"`.
6. Write the audit entry, and only then create the grant. An approval that is not on record cannot be used.

Steps 3 and 4 share one time limit and end early on an abort. An answer after that has no effect.

`consume` repeats steps 1 and 2, takes the matching grant, reads the fingerprint again, compares and writes its audit entry.
That write can take long, so it then checks the abort, the grant's lifetime and the fingerprint once more. The handler
runs only if the result is ok.

A tool of kind `read` passes both calls without a question or a grant. Every call, also a refused one, leaves an audit
entry. If a call is refused after its entry said ok, a second entry says so. Every error ends in a refusal.

## The parts

| File | Task | The idea behind it |
|---|---|---|
| [canonical.ts](../src/core/canonical.ts) | turn arguments into one string | Equal strings mean equal arguments. Whatever has no clear form, such as a `Date`, a getter or more than 200 levels of nesting, is refused. Lookalike characters stay different. |
| [grants.ts](../src/core/grants.ts) | keep grants, in memory | A grant is stored under scope, tool and arguments. It is taken out **before** the fingerprint is read and never put back, so two overlapping calls cannot both use it. |
| [binding.ts](../src/core/binding.ts) | does this answer approve this request? | A malformed answer is a refusal, not an exception. |
| [gate.ts](../src/core/gate.ts) | the order above, time limits, aborts | The clock decides, not the timer: if a timer fires late, an answer after the limit still does not count. |
| [redact.ts](../src/core/redact.ts) | hide secrets on cards and in the log | All secrets are located first and cut afterwards, so overlapping ones cannot protect parts of each other. This repeats until the text no longer changes; after six passes the whole text is hidden. |
| [audit.ts](../src/core/audit.ts) | one JSON line per call, in order | Redaction comes before JSON, because escaping could hide a secret from the redactor. |

## What it does not do

- Between the last fingerprint check in `consume` and the action, the target can still change. Two approved calls that
  run at the same time both pass the check, even if the first one changes the target.
- Nothing links a grant to one particular tool call of the SDK, because the handler gets no documented call id. An
  identical call in the same scope can use the grant.
- The redactor knows the values you configure and some typical shapes. It misses, for example, a URL password that contains
  an unencoded `/`, `?` or `#`, and a password given as `--password x`.

More: [known gaps](../THREAT_MODEL.md#known-gaps) and [limitations](../README.md#limitations).

## Checking a part

The number at the start of a contract test is enough to run it alone:

```sh
node --import tsx --test --test-name-pattern="^3\.2 " test/core/03-expiry.test.ts
```

[Section 7 of the design](design.md#7-contract-tests-of-the-core) lists all of them.
