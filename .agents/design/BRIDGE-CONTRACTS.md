# Bridge integration contracts

The reusable integration layer between `@webmusic/score` and `@webmusic/audio`.
The package lives in [`packages/bridge`](../../packages/bridge/) and is named **`@webmusic/bridge`**.
Applications may also compose both domains through public entries; within the
publishable library graph, reusable cross-domain assembly belongs here.

This document states what each entry owns, its time axes, conversion limits
and resource ownership. The [package README](../../packages/bridge/README.md) introduces
the capabilities, and the public
[Bridge reference](../../doc/src/content/docs/bridge/index.mdx) owns members,
defaults and examples. Repository rules belong in
[ARCHITECTURE.md](../ARCHITECTURE.md), decision reasons in
[DECISIONS.md](../DECISIONS.md), and delivery gaps in
[STATUS.md](../STATUS.md). The 0.2 master/follower design this document
used to describe is kept as a
[historical record](../plans/bridge-sync-design-0.2.md).

## 1. Position in the system

```
                    @webmusic/kernel          domain-neutral contracts:
                   (peer of the three below)     Session, modules, effects
                      ▲       ▲       ▲
                      │       │       │
        @webmusic/score   @webmusic/audio      the two families —
              ▲                   ▲            they never import each other
              └────── peer ───────┘
                        │
                 @webmusic/bridge               the only package that may
                (packages/bridge)           import both families
```

Three rules from [ARCHITECTURE.md](../ARCHITECTURE.md) shape this package:

1. **Domain isolation.** Score and Audio never depend on each other.
2. **Kernel knows no domain.** No `Note`, `Score`, `TimeMap`, `AudioClip` or
   `BeatGrid`. Kernel's Session conducts participants on named axes; Bridge
   says how Score's and Audio's axes meet.
3. **Reusable cross-domain logic lives here.** A function or module that needs
   both families belongs in Bridge, not in an application's private copy.

Bridge has no workspace dependencies of its own. Kernel, Score and Audio are
required peers; the UI Kit is an optional peer that `/component/element` and
`/app` use.

## 2. Entries

The platform packages organize their entries by concern (DEC-174): each entry
is one contract an application imports alone, and the entry that touches the
DOM is separate from the one that does not.

| Entry | Contract | DOM |
|---|---|---|
| `@webmusic/bridge` | Score and Audio under one Session, conversions between their time models, offline render, transcription to a Score, and the standard project plugins | Free at import; the Session's engines use Web Audio when they play |
| `@webmusic/bridge/component` | Components as data: manifests of the official components, box settings, themes and the rules a project keeps, decorations, style assets, what each level shows and the frame and stage round it, saved scores, devices, the plugins a component runs on, and the code an exporter writes | Free; reaches no Element and no UI Kit module |
| `@webmusic/bridge/component/element` | A component on a page: mounted in a host or defined as a custom element, the Elements its manifests name, controls drawn by the UI Kit, settings applied to Elements, compiled rules and skins, a theme's fonts, and a component as a Web Audio Module | Uses the DOM, the UI Kit and the families' Elements |
| `@webmusic/bridge/app` | An app as a page (DEC-142): its page read from data, drawn and run over its project by `mountApp`, the app's document, and the one HTML page it is exported as | Uses the DOM, the UI Kit and, through `/component/element`, the families' Elements |
| `@webmusic/bridge/component/global` | Both component entries and `/app` as one classic browser bundle, the `WebMusicComponent` global, with the five packages inside (DEC-095) | Browser only; registers no element by being loaded: the first component mounted, or a `define…` function, does |

The architecture checker holds the first two entries DOM-free and keeps
`/component` from reaching `/component/element`'s modules
([package-policy.mjs](../../scripts/package-policy.mjs)).

## 3. Score and Audio under one Session

`createScoreAudioSession(score, clip, options)` composes a Score engine and an
Audio player under one Kernel `SessionTransport` (DEC-068). The Session is
the only command authority: play, pause, stop, seek, rate and loop go to
`session`, never to the participants.

| Participant | Axis | Mapping from Session seconds |
|---|---|---|
| Score (`ScorePlayerModule`) | `score-nominal-seconds` | `score = session × scorePositionScale + scoreOffsetSeconds` |
| Audio (`AudioPlayer`) | `clip-seconds` | `clip = session × clipPositionScale + clipOffsetSeconds` |

`registerAudioParticipant(session, player, options)` registers any Headless
Audio engine on the `clip-seconds` axis, the same axis `<audio-player>` uses,
so a Score mapping and an Audio mapping agree. Buffer and stretch clips and
editor documents attach to the Session's shared scheduling anchor; a media stream, a
borrowed queue or a mix is commanded by the Session. Whatever plays, no start is
anchored before the context it is heard in runs: until the browser allows that, the
Session waits. The Session follows a media stream, also in a queue or a mix: it waits
while the stream has no data. It ends with a stream of its own
([waiting, streams and ends](SHARED-CLOCK-INJECTION.md#waiting-streams-and-ends)); a
borrowed queue takes part as its selected entry, and a Session that plays nothing else
ends with that entry, wherever the queue has gone on to by itself.
The player's `unlock` is called inside every play, while the browser still knows
the user's press. `prepare` loads and routes the player before the Session anchors
a start.

Everything here that starts sound asks for it in the press itself and waits
afterwards: a mounted component's `play()` before the project is restored, an app's
`session` actions and `exportAudio()` before the app is made ready.

Nothing is allocated until the Session prepares or plays. A failure in a
participant's operation goes to `onOperationError(operation, error)`.

Mappings are affine. Arbitrary rubato or nonlinear score-to-recording
alignment is not implemented; derive a constant offset and scale from the
conversions below. Native participants place each pass of a loop ahead; the wrap
of one that only follows commands, such as a stream, is approximate.
[The shared-clock design](SHARED-CLOCK-INJECTION.md#continuous-time-and-loops)
states the loop, lookahead, latency and tail boundaries.

## 4. Conversions and their limits

Conversions are data functions. Each loses information it cannot carry:

- **`beatGridFromTimeMap(timeMap, options)`** evaluates the chosen beat
  positions exactly; tempo changes between sampled beats may be lost.
  Sampling stops at `maxBeats` (`DEFAULT_MAX_MAPPED_BEATS`, 1,000,000).
- **`timeMapFromBeatGrid(grid)`** makes one tempo segment per inter-beat
  interval. Its quarter zero is second zero, so the caller keeps
  `grid.beats[0]` as an offset; it supplies 4/4 rather than recovering the
  original meter.
- **`renderScoreToClip(score, options)`** renders samples, not a reversible
  container. A positive tail (the default, 0.15 seconds, or 1.5 seconds with
  an effect) keeps sound after the score ends; `tailSeconds: 0` ends with it.
  A tempo override changes the clip's time axis relative to the score.
- **`scoreFromTranscription(events, options)`** quantizes estimated note
  events into a validated Score and keeps their performed timing on the
  notes. It cannot recover what the transcription lacks. `maxNotes`
  (`DEFAULT_MAX_TRANSCRIPTION_NOTES`, 100,000) and `maxMeasures`
  (`DEFAULT_MAX_TRANSCRIPTION_MEASURES`, 4,096) bound the work.

Audio ↔ Score is an integration seam, not a lossless round trip.

## 5. Project plugins

`createWebMusicProjectPlugins(options)` returns the standard set of trusted
project plugin factories (DEC-097): the Bridge's players, rack, bus, effect
and LFO, which need both domains, with the module types each package
registers — Kernel's message, structure and sequence modules, Score's MIDI and
sound modules, and Audio's buffer modules. Factories are exact-version and
explicit. The application resolves assets and owns storage; `modules` takes
Kernel's `ModuleEnvironment` (print and script output, module failures, the
clock for timed messages) and `midi` a Web MIDI source, asked for access only
when a module needs a device.

## 6. The component runtime

A component is a project of modules with a presentation (DEC-078, DEC-081).
`@webmusic/bridge/component` holds everything about it that is data: a build
script, a server or an editor's document model can use it with no DOM.

- **Manifests.** `OFFICIAL_COMPONENTS` lists the packages' Components a graph
  can hold: each manifest names its Element by tag, its ports, parameters,
  published parameters, the asset it plays and how it fits a box.
  `projectManifest` derives a graph-authored component's manifest from its
  inlet and outlet modules. A manifest is plain data and registers nothing.
- **Layout as data.** Which control a module shows and its natural size
  (`controlKindOf`, `controlSize`), what one level shows (`componentContents`),
  and the frame and stage round it (`componentFrame`, `componentStage`), as
  `mountComponent` draws them (DEC-175).
- **Settings and style as data.** Box attributes and `--wm-` tokens
  (DEC-085), themes (DEC-088), the rules a theme and a box keep (DEC-101),
  decorations (DEC-102) and style assets are read from and written into a
  project; a setting, token or decoration that would load something the
  project does not declare is refused. Rules are kept unchecked: what may be
  applied is checked against the UI Kit's style contracts on the page.
- **Exported code.** `componentModuleSource` and `componentPageSource` write a
  module and a page that import `@webmusic/bridge/component/element`;
  the standalone writers carry the global bundle, the project and its
  embedded assets in one file (DEC-095).

`@webmusic/bridge/component/element` puts a component on a page:
`mountComponent` runs a project in a host and shows its presentation;
`defineComponentElement` makes it a custom element; `createComponentWam`
makes it a Web Audio Module (DEC-100). Which Element a manifest's tag names is
this entry's registry: `defineManifestElement(manifest)` registers it, and
`defineComponentElements()` registers every official one. Which of a box's
settings an Element takes reads the Element's observed attributes, so
`settableAttributes` and `componentSettings` are here too, and so are the
rule checks, the stylesheet and the skins, which read the UI Kit's style
contracts.

## 7. Ownership and lifetime

| Resource | Created by | Released by |
|---|---|---|
| `AudioContext` of a Score/Audio Session | Borrowed from `options.context`, or created lazily by the Session's audio environment | The caller for a borrowed context; `dispose()` for one the Session created |
| Score and Audio participants, their routes and the Session | `createScoreAudioSession` | `dispose()`, which releases all of them even when one release throws, then rethrows the first failure |
| A participant registered by `registerAudioParticipant` | The caller's Session | The returned lease's `release()`; the player stays the caller's |
| A mounted component's runtime, Session and plugins | `mountComponent` | The handle's `dispose()`; a custom element disposes its mount when disconnected |
| Object URLs and font faces a component's style loads | The mount | The mount's disposal; a face another component still uses stays |

A borrowed view or presenter attaches to the Session that already plays; it
never creates a second player or clock.

## 8. How the contracts are held

| Layer | Mechanism |
|---|---|
| Entry policy | [package-policy.mjs](../../scripts/package-policy.mjs) lists the entries, keeps `@webmusic/bridge` and `/component` DOM-free, keeps `/component` from reaching the page modules, and allows only `/component/element` and `/app` to import the UI Kit |
| Session | `test/session.test.ts` drives one Session with both participants: mappings, preparation, ownership and disposal |
| Parity | `test/player-parity.test.ts`, `effect-parity`, `analyze-parity` and `desk-recorder-parity` hold Score's and Audio's same-named members to the same behavior |
| Conversions | `test/mapping.test.ts` and `test/transcription.test.ts` cover the limits above |
| Component runtime | `test/component*.test.ts` cover manifests, settings, style, export, the global bundle and the Web Audio Module |
