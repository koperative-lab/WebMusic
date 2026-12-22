# Release guides

These guides own the current manual release procedure and version policy.
They do not establish registry availability, remote tag state or deployment.

| Document | Purpose |
| --- | --- |
| [Publishing](PUBLISHING.md) | Verify release identity, validate the checkout, publish in dependency order and verify delivery. |
| [Releasing](RELEASING.md) | Shared version policy, local quality gates and the active CI boundary. |
| [0.5.0 preparation](0.5.0.md) | In preparation, not a release: what the parameter framework and the style framework add, what changes for a host upgrading from `0.4.0`, and what is still open. |
| [0.4.0 release preparation and migration](0.4.0.md) | Current release: version and registry baseline, license, new entries, breaking changes from `0.2.0` and release prerequisites. |
| [0.3.0 modular release preparation](0.3.0.md) | Dated preparation record of the modular release, which was never published as `0.3.0` and ships in `0.4.0`. |
| [Editing migration](EDITING-MIGRATION.md) | Upgrade from published 0.2.0 to `0.4.0`'s editing: Score JSON, Audio source details, existing members with changed behavior and new Edit entry points. |
| [0.2.1 preparation notes](0.2.1.md) | Review corrections, shared version metadata and compatibility notes for the next source update. |
| [0.2.0 release preparation and migration](0.2.0.md) | Earlier five-package upgrade notes and publication procedure; preserve as historical preparation guidance. |
| [Archived pipeline](pipeline-archive/README.md) and its [design](pipeline-archive/DESIGN.md) | Historical release scripts and tests with their candidate, staging, promotion and deployment design; not an active runbook. |

Current release gaps belong to [STATUS](../STATUS.md). Development commands and
final acceptance belong to [DEVELOPMENT](../DEVELOPMENT.md); accepted policy
changes belong to [DECISIONS](../DECISIONS.md).

Return to the [development entry point](../README.md).
