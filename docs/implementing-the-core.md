# Implementing the core

The author writes everything in `src/core/` by hand, without AI. Nobody else, and no AI agent, adds logic, pseudocode or
hints there or in the tests, documents and commit messages around it; see [the boundary](design.md#1-the-boundary).

The contract for each step is the doc comment above its stub. This file gives the order, the command and the questions
you should be able to answer before you go on. The tests of each step are listed, in order, in
[section 7 of the design](design.md#7-order-of-work-for-the-core).

Work on one test at a time. The number at the start of its name is enough to select it:

```sh
node --import tsx --test --test-name-pattern="^3\.2 " test/core/03-expiry.test.ts
```

If a test contradicts the contract, the test may be the one that is wrong: none has passed against a real core yet.
Fix the wording or the test, and list the change in the changelog.

## Step 1: one string per value

**Goal:** two sets of arguments can be compared, and nobody can construct two different ones that look the same.

**Contract:** `canonicalize` in [canonical.ts](../src/core/canonical.ts)

```sh
node --import tsx --test test/core/01-canonical.test.ts
```

- Why does it matter that the string is the same *only if* the values are the same?
- Which values do you refuse, and what would go wrong if you accepted them?
- Why is there no Unicode normalisation?

## Step 2: grants that work once

**Goal:** a grant permits one execution of one call, in one scope.

**Contract:** `GrantStore` in [grants.ts](../src/core/grants.ts)

```sh
node --import tsx --test test/core/02-grants.test.ts
```

- Why can a call in another conversation not use the grant?
- What happens to a grant if the caller changes the arguments object after `create`?
- If two identical grants exist, which one is spent first? Where is that written down?

## Step 3: grants that expire

**Goal:** an old approval is worth nothing.

**Contract:** `GrantStore`, the points about `expiresAt`

```sh
node --import tsx --test test/core/03-expiry.test.ts
```

- Is a grant valid at exactly `expiresAt`? Which test says so?
- What happens if a grant expires while the target is being checked?
- In a process that runs for months, what becomes of grants nobody uses? No test covers this.

## Step 4: a target that may have changed

**Goal:** an approval counts only for the state it was given for, also when calls overlap.

**Contract:** `GrantStore.consume`

```sh
node --import tsx --test test/core/04-target.test.ts
```

- Why can two overlapping calls not both succeed with one grant?
- Why is the grant gone after `target_changed`, even if the target changes back?
- What can still change between this check and the action itself?

## Step 5: does this decision belong to this request?

**Goal:** only a listed approver, answering this request, can approve it.

**Contract:** `checkDecision` in [binding.ts](../src/core/binding.ts)

```sh
node --import tsx --test test/core/05-binding.test.ts
```

- What does the function do with input that has the wrong shape, and why does it not throw?
- Why are identities compared exactly?
- Who makes sure that `approverId` is true?

## Step 6: which tools need approval

**Goal:** reading passes, changes need a grant, everything else is refused.

**Contract:** `createApprovalGate` in [gate.ts](../src/core/gate.ts), the first rows of the table

```sh
node --import tsx --test test/core/06-policy.test.ts
```

- What happens to a tool that somebody adds and forgets to list?
- Why is an undeclared argument refused and not ignored?
- If several reasons apply, which one is reported?

## Step 7: asking a person

**Goal:** a valid approval in time gives exactly one usable grant, and every call leaves one audit entry.

**Contract:** `createApprovalGate`

```sh
node --import tsx --test test/core/07-approval.test.ts
```

- From when is the state that the approval counts for, and why from then?
- What does the approver see, and what is the grant made of, when part of the arguments is redacted?
- Can an approval be used if it could not be recorded?

## Step 8: when something fails

**Goal:** timeouts, aborts and errors all end in a refusal and leave nothing behind.

**Contract:** `createApprovalGate`

```sh
node --import tsx --test test/core/08-failure.test.ts
```

- What is the effect of a click that arrives after the timeout?
- For each thing the gate waits for: what ends the wait? For which one does nothing end it, and why is that acceptable?
- How do you know that no timer is left?

Now the scenarios can pass. Run them, then regenerate the results table:

```sh
node --import tsx --test test/core/scenarios.test.ts
npm run eval
```

## Step 9: hiding secrets

**Goal:** known secrets and typical secret shapes appear neither on a card nor in the log.

**Contract:** `createRedactor` in [redact.ts](../src/core/redact.ts)

```sh
node --import tsx --test test/core/09-redact.test.ts
```

- Which secrets will it miss?
- How does the running time grow with the length of the input?
- What could a manipulated agent gain from the redaction itself?

## Step 10: the audit log

**Goal:** every decision is one complete line, in order, without secrets.

**Contract:** `createAuditLog` in [audit.ts](../src/core/audit.ts)

```sh
node --import tsx --test test/core/10-audit.test.ts
```

- What happens to later entries when one write fails?
- What does "no secret in the line" mean exactly, and which test would notice a violation?
- What does this log prove, and what does it not prove?

## Afterwards

1. `npm run test:core` passes completely, and `npm run demo` works with you as the approver.
2. `npm run eval`, and commit the new table together with the core.
3. In `ci.yml`, remove `continue-on-error` from the core job and rename it.
4. Search for "not implemented", "does not exist yet" and "until the core" in README, THREAT_MODEL, SECURITY, CHANGELOG,
   `package.json` and the bug report form, and correct each statement.
5. Update "AI authorship" in the README.
