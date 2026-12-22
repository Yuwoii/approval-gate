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
- demo with a scripted agent, a terminal approver and a Discord approver
- threat model, design and a one-page description of the core
