# WebMusic

[![CI and Pages](https://github.com/koperative-lab/WebMusic/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/koperative-lab/WebMusic/actions/workflows/ci.yml)
[![Documentation](https://img.shields.io/badge/docs-website-blue)](https://koperative-lab.github.io/WebMusic/)
[![License](https://img.shields.io/github/license/koperative-lab/WebMusic)](LICENSE)

Composable TypeScript building blocks for music software, interactive demos,
and web-based musical installations.

Use **Components** for ready-made workflows, **Headless classes** for
behavior behind your own interface, or **APIs and UI presenters** for deeper
composition. The same data and runtime contracts should support a small demo,
a custom instrument, and eventually a full online music workstation.

The source tree contains five package workspaces, released together under one
shared version. The source can be ahead of the registry: the
[changelog](CHANGELOG.md) separates released from unreleased work, and current
gaps and verification belong in [implementation status](.agents/STATUS.md).

The public repository contains the toolkit and its [Doc application](doc/README.md).
Website, Library, Studio and the manual acceptance runner are maintained in the
separate closed-source `WebMusic-studio` repository.

## Packages

| Package | Responsibility |
|---|---|
| [@webmusic/score](packages/score/README.md) | Symbolic music: Score data, MIDI/MusicXML/MXL/ABC, playback, analysis, and views |
| [@webmusic/audio](packages/audio/README.md) | Digital audio: clips, decoding, playback, mixing, recording, analysis, and views |
| [@webmusic/bridge](packages/bridge/README.md) | Cross-domain synchronization, time mapping, score rendering, and transcription-result assembly; the runtime of components and apps made of the packages' modules |
| [@webmusic/ui](packages/ui/README.md) | Domain-neutral presenters, accessible interaction, and public styling hooks |
| [@webmusic/kernel](packages/kernel/README.md) | Domain-neutral timing, lifecycle, events, worker, and interoperability contracts |

Score and Audio retain independent models. Participants performing together
follow one Kernel Session, with explicit mappings between musical positions
and audio time. Score's and Audio's own engines schedule their sound against
the Session's clock; a media stream follows it approximately. See
[architecture](.agents/ARCHITECTURE.md) and [current status](.agents/STATUS.md).

An online DAW and expressive musical installations are product goals. The
packages hold parts of them: saved projects of modules, an arrangement of clips,
the document of an app, and an undo for each score, recording or sequence that is
edited. Undo across them, hosted storage and collaboration are the application's.
[Product definition](.agents/PRODUCT.md) explains the intended scope.

## Use the toolkit

The [documentation site sources](doc/src/content/docs/index.mdx)
cover both families and all integration choices. Start with
[Quick Start](doc/src/content/docs/quick-start.mdx), then
[Score](doc/src/content/docs/score/index.mdx) or
[Audio](doc/src/content/docs/audio/index.mdx).
The [component index](.agents/COMPONENTS.md) links every reviewed tag, presenter,
Headless reference owner, and manifest entry.

Registry and CDN examples require the requested package versions to be
available. This repository supports local workspace development; consult
[PUBLISHING.md](.agents/release/PUBLISHING.md) before making claims about remote publication.

## Develop locally

Use the Node.js range declared in [package.json](package.json). Node 24.21.0 is suitable; see
[checkout setup](.agents/DEVELOPMENT.md#prepare-and-inspect-the-checkout).

~~~bash
npm ci
npm run dev
~~~

The dev command builds the packages and starts the unified documentation site
at http://localhost:4321. Each Git worktree needs its own `npm ci`; a sibling
checkout's dependencies do not install build tools here. [doc/README.md](doc/README.md)
explains documentation development and debugging.

~~~bash
npm run docs:sync       # refresh derived component/document inventories
npm run check           # source, docs, types, tests, package and release gates
npm run docs:build      # production documentation build
~~~

## Understand and extend the design

Start at [.agents/README.md](.agents/README.md) for the documentation ownership map:
[product](.agents/PRODUCT.md), [design principles](.agents/DESIGN-PRINCIPLES.md),
[accepted decisions](.agents/DECISIONS.md), [architecture](.agents/ARCHITECTURE.md),
[component design template](.agents/design/COMPONENT-DESIGN.md), and
[development workflow](.agents/DEVELOPMENT.md).

Repository-wide guidance is grouped into [component design](.agents/design/README.md),
[documentation authoring](.agents/docs/README.md) and [release operations](.agents/release/README.md).
Agents use [AGENTS.md](AGENTS.md) for task routing and repository guidance.

The [repository documentation map](.agents/DOCUMENTATION-MAP.md) separates current
contracts, user reference, operational guides, and historical evidence.
Versions, dependencies, and exports remain authoritative in package manifests
and reviewed policies, not copied prose inventories.

## License

The project source is available under the [Apache License 2.0](LICENSE);
see [NOTICE](NOTICE) for the copyright notice. Optional
engines have their own licensing and installation requirements;
the [license gate](scripts/license-gate.mjs) checks the repository's declared
restricted-package policy. It is not a comprehensive legal audit.
