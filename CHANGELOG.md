# Changelog

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/). The project will use
[Semantic Versioning](https://semver.org/) from its first release.

## [Unreleased]

The idea is extracted from a private project the author runs; the code here is new.

**Not implemented: the gate core.** Every function in `src/core/` throws `NotImplementedError`, so the library protects
nothing yet.

### Added

- types and contracts of the gate core, with throwing stubs
- Claude Agent SDK adapter: `makeCanUseTool` for the permission callback, `guardHandler` for the tool handler
- evaluation harness with 20 scenarios and two baselines, `no-gate` and `deny-all`; results in `docs/results.md`
- contract tests for the core, all failing until it is written
- demo with a scripted agent, a terminal approver and a Discord approver
- threat model, design and order of work for the core
