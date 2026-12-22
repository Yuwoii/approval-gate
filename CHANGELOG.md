# Changelog

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/). The project will use
[Semantic Versioning](https://semver.org/) from its first release.

## [Unreleased]

The idea is extracted from a private project the author runs; the code here is new.

### Added

- gate core: canonical arguments, one-time grants, approver check, target check, limits, redaction and audit log. Claude
  wrote it after the first 93 contract tests, none of which had to be changed
- Claude Agent SDK adapter: `makeCanUseTool` for the permission callback, `guardHandler` for the tool handler
- evaluation harness with 20 scenarios and two baselines, `no-gate` and `deny-all`; results in `docs/results.md`
- contract tests for the core. Added together with it: 4.7, 7.14, 8.14, 9.15 to 9.18, 10.7 and 10.8, for cases the
  contracts left open
- contract of the redactor, precise for two more cases: a literal that overlaps the edge of `[REDACTED]` is hidden together with that
  marker, and keys that become equal are numbered
- after a review by Claude, 22 more contract tests (1.13, 2.12, 6.6, 7.15 to 7.20, 8.15 to 8.19, 9.19 to 9.24, 10.9, 10.10)
  and these changes to the core:
  - `consume` checks abort, lifetime and target again after its audit entry, and logs a refusal at that point
  - a decision is read once, so the log names the approver that was checked; the scope on the card is redacted
  - a clock that fails after the audit entry gives `internal_error` instead of a rejection
  - the redactor finds keys in escaped JSON, `authorization` and `cookie` members, and `name`/`value` pairs; it leaves no rest
    of a value behind a closing quotation mark, and a sparse array becomes a marker
  - the audit log escapes control characters and those that change the direction of text
- demo with a scripted agent, a terminal approver and a Discord approver
- threat model, design and a one-page description of the core
