# @webmusic/bridge

Compose `@webmusic/score` and `@webmusic/audio` under one Session, with offline
rendering and timeline/note conversion, and run components and apps made of
their modules. Score and Audio remain independent packages; Bridge supplies the
integration between them.

```sh
npm install @webmusic/bridge                 # npm adds its required peers: Kernel, Score and Audio
npm install @webmusic/bridge @webmusic/ui    # and the UI Kit, for /component/element and /app
```

| Entry | What it holds |
|---|---|
| `@webmusic/bridge` | One Session for Score and Audio, conversions, offline render, transcription and the standard project plugins |
| `@webmusic/bridge/component` | Components as data: manifests, settings, themes, saved scores, plugins and exported code; no DOM |
| `@webmusic/bridge/component/element` | A component on a page: mounted, defined as a custom element or made a Web Audio Module; needs `@webmusic/ui` |
| `@webmusic/bridge/app` | An app as a page: `mountApp` draws its page and runs it over its project, beside the app's document and the one HTML page it is exported as; needs `@webmusic/ui` |
| `@webmusic/bridge/component/global` | `/component`, `/component/element` and `/app` as the `WebMusicComponent` browser bundle, with the five packages inside |

## Playback

`createScoreAudioSession(score, clip, options?)` puts a Score engine and an Audio
clip player under one `SessionTransport` — the single command authority of
modular composition (DEC-068). Each engine is a Session participant mapped onto
its own axis (`score-nominal-seconds`, `clip-seconds`) with explicit
`scoreOffsetSeconds`/`scorePositionScale` and
`clipOffsetSeconds`/`clipPositionScale`. Command it through `session.play(when?)`,
`pause()`, `stop()`, `seek()`, `setRate()`, `setLoop()` or `dispatch(command)`;
`dispose()` releases both engines, the Session and a context it created.
`registerAudioParticipant(session, player, options)` registers any Headless Audio
engine on the shared `clip-seconds` axis.

The former `ScoreAudioSync` master/follower family (`createSyncedPlayback`,
`createAudioMasteredPlayback`, `clipAsMaster`, `scoreAsFollower`) is removed in
0.4.0. Buffer and stretch participants schedule from the Session's shared anchor.
Other engines follow its commands with explicit timing limits, and the Session
waits for a stream that has no data and ends with it.

`renderScoreToClip(score)` includes a short tail by default, or a longer effect
tail when an effect is selected; render with `{tailSeconds: 0}` when the clip
must end with the score. A `tempo` override changes the clip's time axis — set
`clipPositionScale`, or render at the base tempo and change speed with
`session.setRate()`. For repeated notation, call `expandRepeats(score)` first and
compose that expanded Score.

## Modular projects

`createWebMusicProjectPlugins()` returns the standard set of exact-version
trusted factories: the Bridge's Score players, Audio players, Rack, bus,
effects and Session-relative LFO, with the module types Kernel, Score and
Audio register — message functions and classes, nested components, the
sequencer, MIDI and sound modules and named buffers.
Register them in Kernel's `ProjectPluginRegistry` and supply an application asset
resolver to `ModuleProjectRuntime`. The runtime owns a staged graph and Session,
borrows the audio environment, preserves missing-plugin specifications and
restores paused by default, also a project saved while it played. File storage, asset retrieval and undo remain with
the application.

A project may hold code: scripts and drawings, which run in Workers of your site,
and processors on the audio thread. Restore and mount only projects you trust, and
show the others in a sandboxed frame of another origin
([how](../../doc/src/content/docs/bridge/components.mdx#mount-only-projects-you-trust)).

Native participants consume mapped read-only Session anchors with invalidation
epochs and future loop segments. Backend lookahead, media fallback, effect tails
and device latency retain explicit limits. The
[public factory reference](../../doc/src/content/docs/bridge/api/index.mdx)
owns exact IDs, configuration and ports; the
[runnable guide](../../doc/src/content/docs/bridge/modular-composition.mdx)
shows save and load, the recovery of a project with a missing plugin, and a route
that is changed while it plays.

## Components and apps

A component is a project of modules with a presentation (DEC-078, DEC-081).
The runtime is two entries (DEC-174), and an app's page a third (DEC-142).

`@webmusic/bridge/component` holds a component as data, with no DOM:
`createComponentPlugins` registers everything such a project may use,
including the official Components a graph can hold, placed by their
manifests; `componentModuleSource` and `componentPageSource` write exported
code and list what it needs beyond the packages. A placed component is set by
its Element's own attributes and `--wm-` tokens, kept in its module's config
(DEC-085). A score a view edits in a graph is saved in the config of the box
that plays it, as the Score's JSON gzipped into base64 text (DEC-087).

`@webmusic/bridge/component/element` puts it on a page: `mountComponent`
shows its presentation, with no transport of its own round it (DEC-098);
`defineComponentElement` makes it a custom element; `createComponentWam`
makes it a Web Audio Module; `ComponentHandle.save()` resolves to the project
with the boxes' current values. Which settings an Element takes is checked
against the attributes it observes. The
[component guide](../../doc/src/content/docs/bridge/components.mdx) and
[reference](../../doc/src/content/docs/bridge/api/component.mdx) own the
contract.

`@webmusic/bridge/app` runs an app: a page of boxes, text, images and
components over one project on one Session. `mountApp` draws the page the
project keeps, puts each component in its place and does what the page says.
The [app reference](../../doc/src/content/docs/bridge/api/app.mdx) owns its
contract.

## Conversion

| API | Output and information boundary |
|---|---|
| `renderScoreToClip(score)` | Offline audio samples in an `AudioClip`; notation metadata is not recoverable from samples in general. |
| `beatGridFromTimeMap` | Exact evaluation at sampled beat positions; intervening tempo changes may be lost. |
| `timeMapFromBeatGrid` | Per-interval tempo segments with quarter zero at second zero; callers retain absolute grid offset separately. Original meter is not recovered. |
| `scoreFromTranscription(notes)` | Validated Score from estimated note events, preserving supplied performed timing while quantizing notation; cannot restore information missing from transcription. |

These conversions do not guarantee lossless Audio ↔ Score round-trips. Timeline
sampling is bounded by `maxBeats` (1,000,000 by default); transcription assembly
uses `maxNotes` and `maxMeasures` to bound work.

## Ownership and dependencies

`dispose()` on the composition releases the engines it created and an owned
context. A context passed in `options.context` stays caller-owned.

| Peer | Needed by |
|---|---|
| `@webmusic/kernel`, `@webmusic/score`, `@webmusic/audio` | Every module entry (required) |
| `@webmusic/ui` | `/component/element` and `/app` (optional: the root and `/component` never reach it) |

`/component/global` is a classic script with all of them inside. A component
that plays a SoundFont or reads a compressed file with no AudioContext also
needs the optional peer Score or Audio names for that. Install compatible
versions in the application; Bridge externalizes them. Sharing package
implementations does not itself share live clocks, contexts or players. Bridge
boundaries live in
[Bridge contracts](../../.agents/design/BRIDGE-CONTRACTS.md). Accepted session
time requirements and remaining injection work are described in the
[clock design note](../../.agents/design/SHARED-CLOCK-INJECTION.md) and
[STATUS.md](../../.agents/STATUS.md).

## License

Apache-2.0
