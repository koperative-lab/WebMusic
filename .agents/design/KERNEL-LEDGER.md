# Kernel ledger: shared contracts and implementation ownership

> **2026-11-07 (DEC-068, MOD-15 round 8):** Kernel's public
> `@webmusic/kernel/sync` entry and Bridge's master/follower factories were
> removed; Score and Audio play together under one Session. The follower group
> that entry published is now a private part of `SessionTransport`. The
> [0.2 sync design](../plans/bridge-sync-design-0.2.md) is kept as a
> historical record.

`packages/kernel` is the source and build boundary of `@webmusic/kernel`. This
ledger records extracted capabilities, their consumers and policies that remain
with the domains. Package usage belongs in [kernel/README.md](../../packages/kernel/README.md).
The [Score architecture](../../packages/score/ARCHITECTURE.md) describes the domain's
composition and timing boundaries. Cross-package rules live in
[ARCHITECTURE.md](../ARCHITECTURE.md), decision reasons in
[DECISIONS.md](../DECISIONS.md), and delivery gaps in
[STATUS.md](../STATUS.md).

## Admission and extension

Kernel admits the common part of existing duplicated implementations that drift,
or a contract Score and Audio both implement. Reuse an existing module before
introducing another mechanism for time, events or resource correlation. Being
domain-neutral is necessary; a hypothetical future consumer alone is insufficient.

Kernel knows no `Note`, `Score`, `TimeMap`, `AudioClip` or `BeatGrid` and has no
workspace or third-party dependencies; React is an optional peer of its `/react`
entry alone (DEC-173). Domain packages use its public subpaths;
UI remains independent of Kernel. The zero-domain dependency boundary is checked
by [package-policy.mjs](../../scripts/package-policy.mjs) and
[check-architecture.mjs](../../scripts/check-architecture.mjs). Admission still needs
review; an import check cannot prove the justification for an extraction.

## Extracted capabilities and retained boundaries

Former `@webscore/*` and `@webaudio/*` names describe historical origins only;
current consumers use `@webmusic/*`. This is an extraction record, not an unfinished
migration checklist.

| Kernel entry | Shared capability / origin | Policy retained by domains or callers |
|---|---|---|
| `/events` | Typed `EventEmitter`, unified from the hardened Score implementation; Score core re-exports it. | Event names, payloads and the choice of `emit` versus `emitSafely`. |
| `/element` | `HTMLElementBase`, `WebMusicElement`, `upgradeProperty/Properties`, attribute readers, `defineOnce` (a further tag of a registered class gets a subclass of it) and scoped ModuleContext/target discovery. `isTyping`, whose key a press is, which `KeySource` and Bridge's two key listeners share (`src/typing.ts`). Implementation is `src/elements.ts`; public spelling is `/element`. | Shadow DOM presentation, themes, attributes, domain state and special teardown order. Discovery lends capabilities without preparing audio. |
| `/worker` | `WorkerLike`, `RequestTracker` correlation, `dedicatedWorkerScope()` detection, and `postAnswer()` with `onWorkerFailure()`, so that a request whose answer cannot be sent or read is rejected and never left waiting. | Protocol versions, cancellation, latest-wins, restart and replacement; Score analyze's session model remains distinct. |
| `/audio-context` | SSR-safe `getAudioContextConstructor` and `createWebAudioContext`, and `resumeAudioContext`: ask for sound inside the press, and wait until it is granted. | Liveness, when to resume, creation versus borrowing, and closure; sharing the helper does not share a context instance. |
| `/player` | Structural `PlayerLike`, timed/stateful/rate/volume/disposable capability interfaces and guards. | Musical time, backends, loading and domain events; `InteractivePlayer` need not pretend to own a timeline. |
| `/drivers` | Browser scroll, pointer, orientation and value drivers over a structural `PlaybackTransport`, extracted from Score's `/play/drivers` (DEC-173); both families' `/play/drivers` carry them. | The players that satisfy the transport, their rate limits and what a caller binds. |
| `/effect` | `Effect` / `EffectNodes` over `BaseAudioContext`, plus the modular `InsertChain` and effect-instance lifecycle used by both domains. | Effect catalogs, DSP algorithms, backend-specific switching/tail policies and legacy chain adapters. Sharing a recipe does not share its live instance. |
| `/block`, `/source`, `/signal`, `/filter`, `/dynamics`, `/channel` | The building blocks of a sound (DEC-234), at the owner's request and not extracted from a family: the contract of a block, its connections, the providers, and the browser's own nodes behind parameters that every panel and modulation reads. They live in `src/block/`. | Instruments, which play notes; a comb filter or a string, whose loops need a processor; an app's choice of a provider. |
| `/tone` | Tone.js as a provider of those blocks and of effects (DEC-234), over structural types. No package imports Tone.js. | Installing Tone.js, its versions, and its instruments, which enter through Score's `Sound.tone()`. |
| `/module` | Module contexts, handles, registries and capabilities, racks, sinks, voices and offline graph rendering; it exports `/port`, `/parameter`, `/modulation` and `/project` whole (DEC-232), so the same names have two addresses; a Session's musical time and the one reading of it ahead, through the passes of its loop, for everything that follows it (DEC-143). | Instrument capabilities and what each domain module does. Registration does not grant disposal rights. |
| `/port` | The ports of the six families, note events, messages and their clocks, source publishers and relays, and connection leases. `src/port.ts` gathers them from `src/module/`. | The payload of a source, which Kernel names by schema and never imports; what an instrument does with a note. |
| `/parameter` | `ParamHandle` and `ParamSurface`, published parameters, presets, mappings, bindings, curves, and the modules behind a control of a parameter. | Parameter-to-DSP adapters, the names and ranges a domain gives its parameters, and the drawing of a control. |
| `/modulation` | The LFO, envelope and follower, the bus that adds them to an `AudioParam`, macros, and a modulation's depth, routes and matrix. `SessionLFO` is `/session`'s, since it follows the Session's schedule. | Score's `ParamLfoController`, `ParameterMacroController` and timer-driven `LfoController`. |
| `/project` | Versioned project schema, staged runtime, exact plugin registry, automation access, watchpoints and structural editor projection. | Domain factories, asset loading, storage and undo. |
| `/transport` | `TransportClock` affine anchors and `TimelineMapping`. The input clock, and `outputStampOf`, the one reading of a browser's output timestamp, which Audio's player position shares (`src/input-clock.ts`). | Score quarters/nominal seconds, Audio clip seconds/samples, duration clamping and loop policy. |
| `/tick` | Worker-backed wakeups and main-thread fallback. | Lookahead horizons, note commitments, boundaries and UI refresh cadence; each instance has an owner responsible for stopping it. |
| `/meter` | `AnalyserMeter`: the window of an analyser without its broken samples, RMS/peak, subtractive peak hold, the spectrum of that window and `aggregateSpectrumBars`, extracted from Score/Audio analyser taps. | Public frames, default scale/decay, spectrum-bar floors and error policy; Audio PCM `calculateLevelMeter` belongs in Audio when migrated. |
| `/session` | Source-free SessionTransport, mapped read-only scheduling anchors, invalidation epochs and Session-relative automation/phase; its private follower group serializes commands, guards generations, reconciles rate and drift, and goes by or waits for a member that plays a stream. | Domain participant adapters, content/time conversions, audio routing and backend scheduling precision. A Session does not fabricate source data or an audio master output. |
| `/processor` | Authored DSP (DEC-073): the processor definition, its preparation and protocol, the ring buffer, and processor modules, effects, instruments and plugins on the module graph. | The DSP each processor computes, its worklet file and binary, and where an application serves them. |
| `/processor-worklet` | What a worklet imports on the audio thread: the worklet kit, the ring, FFT frames and drawn curves (DEC-109). No main-thread code. | The processor's own algorithm and its messages' meaning. |
| `/sequence` | Timed events on tracks (DEC-095): the data and its edits as pure functions, a document that owns committed content, and a player that follows a borrowed transport. | What an event plays; the packages ship no sequence editor. |
| `/message` | Message modules (DEC-097): functions given ports and Headless classes for timers, counters, values, control sources, scripts and device, network and Session sources. The message port family itself is `/port`'s. | Object names, argument text and palettes, which are Studio's. |
| `/react` | `useSessionSnapshot` and `useModulePorts`, extracted from Score's React entry (DEC-173); React is Kernel's optional peer, and both families' `/react` carry them. | The provider, players, views and controls each family's React entry owns. |

`dedicatedWorkerScope()` serves the `io` and `analyze` runtimes of Score and
Audio, and the scan of attacks that Audio `play` runs in a Blob Worker.
It prevents accidental registration on the main thread, during SSR or in
Shared/Service worker scopes. Protocol and request-completion policy remain
with each client.

Meter extraction unifies the algorithm and tap. Score's
`LevelMeterController` publishes `{level, peak, peakHold}`. The Audio adapter's
`{rms, peak, peakHold, level}` frame and PCM analysis's multiplicative retention
remain distinct from an analyser's absolute per-read peak decay.

The modular entries follow
[DEC-063](../DECISIONS.md#dec-063--modular-composition-separates-resources-routing-and-session-authority)
and the [composition contract](MODULAR-COMPOSITION.md). Their
admission is based on the common contract used by Score and Audio, rather than
moving either domain's models into Kernel. The new InsertChain does not replace
every legacy effect helper: adapters preserve the existing effect stage, public
catalog and owned/borrowed cleanup policy. Audio environments close only contexts
they create; registries and Sessions do not dispose borrowed players. Graph
readiness, resource ownership and Session membership remain separate.

## Keeping contracts aligned

Public shims re-export Kernel implementations instead of maintaining a second copy.
Objects that need a shared shape rather than a shared base class use type-only
`*-contract.ts` assertions:

- [Score playerlike-contract](../../packages/score/src/play/headless/playerlike-contract.ts)
  and [Audio playerlike-contract](../../packages/audio/src/play/headless/playerlike-contract.ts)
  pin the capability tiers implemented by real players.

Public type imports/exports keep these assertions in the checked
reachability graph without runtime code. Structural compatibility does not
establish timing accuracy, cleanup or concurrency ordering; those require
behavioral tests. Bridge's parity suites (`player-parity`, `effect-parity`,
`analyze-parity`, `desk-recorder-parity`) hold Score's and Audio's
same-named members to the same behavior, and `session.test.ts` runs both
engines as participants of one Session.

## Session-time contract boundary

The accepted rule is one authoritative timeline per session, with independent
sessions. The Score scheduler and Audio buffer engine keep private clocks for
playback outside a Session.

The source-free SessionTransport conductor owns the Session position axis and
coordinates explicitly mapped participants without selecting the first source
as a hidden master. It does not connect their audio
outputs. Native participants borrow `SessionSchedulingBinding`: one mapped,
read-only authority with invalidation epochs and future loop segments. Domain-aware mappings still
belong in Bridge; sharing neutral audio/control ports does not require them.

`TransportClock` remains pure math; `SessionSchedulingBinding` supplies the
write-ownership/invalidation protocol around it. Native consumers retract and
re-arm their own submitted work, while media/external followers keep approximate
coordination. [The shared-clock design](SHARED-CLOCK-INJECTION.md) states loop,
lookahead, latency and tail boundaries. [DEC-064](../DECISIONS.md#dec-064--session-scheduling-is-a-borrowed-anchor-projects-store-declarative-identity)
also adds versioned project restoration without moving domain factories or app
storage into Kernel. Evidence belongs in [STATUS.md](../STATUS.md).
