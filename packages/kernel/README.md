# @webmusic/kernel

The zero-domain shared kernel of the WebMusic ecosystem: the contracts and
pure logic that both `@webmusic/score` (symbolic music) and `@webmusic/audio`
(digital audio) build on. It knows nothing about scores or clips —
no `Note`, no `Score`, no `AudioClip`, no `BeatGrid`.

```text
@webmusic/score ─┐
                 ├─ required peer ─→ @webmusic/kernel   (no dependencies; React an optional peer of /react)
@webmusic/audio ─┘                        ↑
                                          │
                     @webmusic/bridge ────┘  (peer-depends on both families)
```

Zero dependencies, one optional peer — React, for the `/react` entry alone
(DEC-173) — ESM + CJS, `sideEffects: false`,
one subpath export per module. Score, Audio and Bridge declare it as a required
peer so applications select a compatible shared implementation. UI does not depend
on Kernel. Package resolution does not allocate shared runtime objects: a shared
Kernel package, an AudioContext and a session TransportClock are three distinct
things. See the [time model](../../.agents/ARCHITECTURE.md) and
[session-clock design boundary](../../.agents/design/SHARED-CLOCK-INJECTION.md).

## Install and use

```sh
npm install @webmusic/kernel
```

Node.js 22 or later is supported. Import a subpath for the capability you need;
the root re-exports the public modules. CommonJS uses the same paths with `require()`.
Importing the package creates no context, worker, timer or custom-element
registration. Browser operations still require their corresponding Web APIs.

```ts
import {TransportClock} from '@webmusic/kernel/transport';

const clock = new TransportClock();
clock.start(0, 4);            // Reference time 0, content position 4.
clock.setRate(2, 1);          // Position remains 5 at reference time 1.
console.log(clock.positionAt(2)); // 7
clock.pause(2);              // Position now holds at 7.
```

The clock allocates no resource and needs no disposal. In contrast, owners of
tick sources, Sessions and analyser taps must call their `dispose()`.
TypeScript declarations for browser contracts use DOM types; pure `/events`
and `/transport` imports also work with an ES-only TypeScript `lib`.

## What qualifies as kernel code

The admission rule, enforced by review against the ledger in
[Kernel ledger](../../.agents/design/KERNEL-LEDGER.md):

> Code qualifies for the kernel only if **two drifting copies of it already
> exist**, or it is a **contract both domains must implement**.

Review new work against existing modules before adding another shared mechanism.
The ledger records the extraction boundary, including the role-contract basis for
the Session participant contracts. Decision reasons belong in [DECISIONS.md](../../.agents/DECISIONS.md).

The counterpart rule matters as much: **policy that legitimately differs
between the families stays with the families.** The `/audio-context` constructor
helper does not decide ownership or resume playback. The modular audio environment
adds an explicit create/borrow lifetime, while callers choose which policy to
use. InsertChain supplies a common modular effect lifecycle, and the eleven
insert effects both families offer are Kernel's recipes (DEC-158): Score's
`Effect.*` and Audio's effect functions are these under their own names. WorkerLike and request correlation
still leave protocol versioning, cancellation and restart policy to callers.
Common mechanisms do not make distinct domain policies interchangeable.

## Module map

Each entry has its own [reference page](../../doc/src/content/docs/kernel/api/index.mdx), and
its main classes have [Headless pages](../../doc/src/content/docs/kernel/headless/index.mdx)
(DEC-174).

| Entry | Contract |
|---|---|
| `@webmusic/kernel` | Every entry below except `/react`, from one import |
| `@webmusic/kernel/events` | Hardened typed `EventEmitter` |
| `@webmusic/kernel/element` | `WebMusicElement` connected-lifetime cleanup, SSR-safe helpers and scoped modular context/target discovery |
| `@webmusic/kernel/worker` | `WorkerLike`, `RequestTracker` correlation plumbing, `dedicatedWorkerScope()`, and `postAnswer()` with `onWorkerFailure()`, which settle a request whose answer fails |
| `@webmusic/kernel/audio-context` | SSR-safe AudioContext construction |
| `@webmusic/kernel/player` | `PlayerLike` playback control contract, capability tiers + guards |
| `@webmusic/kernel/drivers` | Browser scroll, pointer, orientation and value drivers over a structural `PlaybackTransport`; Score's and Audio's `/play/drivers` carry them |
| `@webmusic/kernel/effect` | `Effect`/`EffectNodes`, stable modular InsertChain and effect instances, and the eleven effect recipes with `effectFromAttributes` |
| `@webmusic/kernel/block` | `AudioBlock`, the contract of a building block, `connectAudio()`, and the providers that make blocks: `nativeBlocks`, or one of your own |
| `@webmusic/kernel/source` | `Oscillator`, `Noise`, `SampleSource` |
| `@webmusic/kernel/signal` | Arithmetic on the audio thread: `ConstantSignal`, `AddSignal`, `MultiplySignal`, `ScaleSignal`, `ShapeSignal` and five more |
| `@webmusic/kernel/filter` | `Filter`, `DelayLine` |
| `@webmusic/kernel/dynamics` | `Compressor`, `Limiter`, `NoiseGate` |
| `@webmusic/kernel/channel` | `Gain`, `Panner`, `CrossFade`, `Channel` with inserts and sends, `Bus` |
| `@webmusic/kernel/tone` | `toneBlocks(Tone)`: the same blocks and four effects made of Tone.js, which the application installs and hands over; `block()` and `effect()` take any other node of it |
| `@webmusic/kernel/module` | Module contexts and handles, racks, sinks, voices, musical time, offline graph rendering and the conformance kit; it also exports the next four entries whole |
| `@webmusic/kernel/port` | The ports of the six families, `NoteEvent`, `Message` and their clocks, and the lease that ends a connection |
| `@webmusic/kernel/parameter` | `ParamHandle`, `ParamSurface`, presets, published parameters, control mappings and bindings, and the modules behind drawn controls |
| `@webmusic/kernel/modulation` | `ControlLFO`, `ControlEnvelope`, `AmplitudeEnvelope`, `EnvelopeFollower`, `ParamAudioBus`, `ParamMacro`, and the depth and matrix of modulations; `SessionLFO` is `/session`'s |
| `@webmusic/kernel/project` | Versioned project JSON, `ProjectPluginRegistry`, `ModuleProjectRuntime`, the editor binding, automation access and `MessageDebugger` |
| `@webmusic/kernel/meter` | `AnalyserMeter` tap, RMS/peak with peak hold, `aggregateSpectrumBars` |
| `@webmusic/kernel/transport` | `TransportClock` affine anchor math, `TimelineMapping`, constant-tempo `TempoGrid` helpers and the read-only `TempoClock` |
| `@webmusic/kernel/tick` | Throttling-resistant tick delivery for lookahead schedulers |
| `@webmusic/kernel/session` | Source-free SessionTransport, shared scheduling bindings, relative automation and phase |
| `@webmusic/kernel/processor` | Authored DSP definitions, per-context `AudioWorklet` preparation, processor modules, insert effects, instruments and project plugins, and the main/audio thread protocol |
| `@webmusic/kernel/processor-worklet` | Audio-thread authoring kit: `defineProcessor` over a reused render block |
| `@webmusic/kernel/message` | Message functions on values with the adapter that gives one ports, and Headless classes for timers, counters, values with a control, control sources, scripts and device input |
| `@webmusic/kernel/sequence` | Timed events on tracks: immutable data with pure edits, `SequenceDocument`, and `SequencePlayer` over a borrowed transport |
| `@webmusic/kernel/react` | `useSessionSnapshot` and `useModulePorts`, React readings of a borrowed Session and module; the one entry that needs the optional peer `react`, and both families' `/react` carry them |

Pure time math remains in `/transport` and wakeups in `/tick`. The modular
entries build the one composition model (DEC-068) on those foundations:
`/module` defines module handles, Racks, provider scopes, sinks and the conformance kit;
`/port` the six port families (audio, note, control, transport, source and,
under DEC-075, message) with message clocks; `/parameter` and `/modulation` what
sets a parameter and what moves it; `/project` the saved graph and its runtime;
`/effect` manages effect instances; `/session` owns the single timeline every
participant joins; and `/element` adds browser discovery and explicit `input`
resolution. Consumers may implement the structural
contracts without adopting an Element or a shared domain base class.

## Modular composition

ModuleHandle is a borrowed structural view of an existing module. ModuleRegistry
indexes handles by stable ID and returns precise registration leases; releasing
a registration or disposing the registry does not dispose the registered player.
ModuleContext explicitly lends audio, routing, registry, target and optional
Session capabilities. Its browser discovery adapter does not prepare a graph,
resume audio or transfer close/dispose permission.

ModuleProjectRuntime runs a saved project. An edited one replaces it by
`update(project)`, which changes only what the edit changed: new modules load
beside the graph that plays, take their places in one step, and leave everything
as it was when one of them fails.

ModuleAudioEnvironment lazily creates an audio context only when prepared, or
borrows one supplied by the caller. It closes only an owned real-time context.
AudioOutputPort manages a default main route, one replacement claimant and
separate send/tap branches. Leases release only managed edges; observing a signal
does not replace its main route. Context identity and output admission remain
necessary when attaching an already running player.

ParamHandle owns a numeric base value, descriptor, revisioned snapshots and
synchronous updates. ParamSurface exposes a named collection of those handles.
Effective audio readback and audio-rate modulation are separate capabilities;
the numeric value alone does not establish either. UI consumes structural
projections of the handles and retains no Kernel dependency.

InsertChain keeps stable same-context boundary ports while effect slots change.
A recipe can create several independent instances; panels editing one sound
must borrow the same instance and parameter handles. Compatibility adapters
retain the original `.effect` stage. A Session provider is not an audio master:
shared processing requires an explicit Rack/bus, and a source-free Session
does not fabricate an aggregate audio output.

The [modular composition contract](../../.agents/design/MODULAR-COMPOSITION.md)
defines the ownership, routing and migration invariants. Concrete public
signatures belong in the [Kernel API reference](../../doc/src/content/docs/kernel/api/index.mdx);
[STATUS](../../.agents/STATUS.md) distinguishes delivered integration from the
remaining sound, modulation and precision work.

## Design principles

These recur across the modules and explain most of the local decisions.

**Player, effect and mapping contracts are structural.** Consumers satisfy these
interfaces by shape without inheriting a shared domain base class. The optional
`WebMusicElement` lifecycle base serves a separate browser composition concern.
`ScorePlayer` and `AudioClipPlayer` satisfy `PlayerLike` structurally without
either domain importing the other. The `Effect`
shape is reusable across families because it has `createAudioNodes`. Contract
members use method-shorthand syntax
so that method bivariance lets a typed-emitter `on<K extends keyof E>(…)`
satisfy the loose `on(event: string, …)` (arrow-property signatures would
reject every typed-emitter implementer under `strictFunctionTypes`). Score pins
its conformance in a type-only `*-contract.ts` module; Audio does the same so
drift fails at the definition site.

**Optional capability, named and guarded.** `PlayerLike`'s optional members
are the lowest common denominator intended for both families. Each
optional capability is *named* by an interface — `TimedPlayerLike`,
`StatefulPlayerLike`, `RateControlledPlayerLike`, `VolumeControlledPlayerLike`,
`DisposablePlayerLike` — and feature-tested through an exported `is*Player()`
guard. Implementers advertise a capability by making its members
non-optional; consumers narrow once with a guard instead of poking optional
members everywhere, and a failed guard means "absent", never "error".

**Purity, with time injected.** `TransportClock` never reads a clock unless
one is handed to it; every mutator takes the current reference time
explicitly. `SessionTransport` takes `now()` as a constructor argument and is
Web-Audio-free. `RequestTracker` is bookkeeping with no worker attached.
`aggregateSpectrumBars` is a pure function beside the live meter. This is what
makes the timing core testable against a counter and reusable against
`AudioContext.currentTime`, `performance.now()/1000`, or an offline render.

**Numbers in, numbers out — units are the consumer's.** The clock is
unit-agnostic: it maps a monotonic reference axis onto a position axis and
takes no view on whether positions are media seconds, nominal seconds or
samples. Clamping to a duration is domain policy. Loop is out of scope
(a consumer can wrap with `seekTo(loopStart, t)`, or maintain a separately mapped
local loop phase). The kernel's job is to be the one place the affine math is
correct, not to decide what the axis means.

**SSR-safe at import.** `HTMLElementBase` resolves to `HTMLElement` where it
exists and a plain class elsewhere, so an element module can be imported in
Node without a `ReferenceError`; `defineOnce` is a no-op outside a browser
and gives a class a second tag as a subclass of itself, since a browser takes a
class once;
`getAudioContextConstructor()` returns `undefined` rather than throwing;
`dedicatedWorkerScope()` returns `undefined` outside a real dedicated worker,
so a worker runtime's registration is inert when the same module is imported
from Node, SSR or the main thread. Importing any entry has no side effects.
The built files keep ES2022 class syntax: a static field or a private member
stays inside its class, so a bundler leaves out every class a page does not use,
and one small name does not bring the module system with it. *Enforced:* a test
bundles one name from the built module entry and measures it. The APIs the code
calls stay within ES2020; an application for a browser older than the syntax
lowers it with its own bundler.

**Degrade transparently, never silently.** The tick source falls back from a
worker to a main-thread interval when `Worker`/`Blob`/`URL` are missing, when
CSP rejects the blob worker synchronously, and when the worker fails
asynchronously after construction — same surface either way, with
`workerBacked` telling the truth about which path is live. What the kernel
avoids is the failure mode where a component reports success and then does
nothing.

## The clock spine

`transport` + `tick` + `session` are the part of the kernel the rest of the
project's alignment rests on. They are three separate concerns: what time
*is*, how work gets *woken up*, and how several participants *agree*.

### TransportClock — one affine anchor

```text
position(t) = paused ? originPosition
                     : originPosition + (t - originTime) * rate
```

Four numbers (`originTime`, `originPosition`, `rate`, `paused`) and a handful
of transitions that all preserve position continuity:

- `start(t, position?)` anchors and unpauses; re-anchoring while playing is
  idempotent for the position at `t`.
- `pause(t)` folds elapsed time into `originPosition`.
- `seekTo(position, t)` re-anchors while preserving the paused/playing state.
- `setRate(r, t)` re-anchors at `t` first so the position is continuous
  across the slope change. `r` must be finite and `> 0`.

Every anchor mutator rejects non-finite input. A `NaN` reference time or
position would otherwise flow into the anchor and poison every later
`positionAt` read with no error at the source — the kind of corruption that
surfaces three layers away from its cause.

`timeAt` is the inverse, and it throws rather than inventing an answer where
none exists: while paused, no reference time maps to a position at all.

### Scheduled starts and the pre-roll hold

`startAt(t, position)` arms a *scheduled* start: the clock is unpaused, but
the position holds at `position` until `t` arrives — the clock-side mirror of
a sample-accurate `source.start(when)`, which sounds nothing before `when`.
The hold is what lets a follower join a master at an instant that has not
happened yet.

Transitions during the pre-roll keep the armed origin: `setRate` changes the
slope after `t` without collapsing the hold (naively re-anchoring at `t` here
is the engine bug this mode exists to prevent), `seekTo` re-arms the held
position, and `pause` cancels the pending start. `timeAt` refuses positions
below the armed origin, because a holding clock never passes through them —
extrapolating backwards would hand a follower a confident, schedulable, wrong
answer.

### TransportClockReader — sharing without ownership

```ts
type TransportClockReader = Pick<TransportClock,
  'state' | 'rate' | 'paused' | 'holding' | 'positionAt' | 'timeAt'>;
```

The reader is what a transport *owner* exposes to consumers: a Session,
a view or a follower can anchor against its affine map without estimating that map
from sampled positions. The reader exposes no mutator in its TypeScript surface;
it is not an immutable snapshot or a runtime access-control boundary. It also
provides no anchor-change notification. Exact mapping reads do not confer audio
scheduling precision on a backend, timer or UI callback.

The accepted architecture is one timeline authority per session, with independent
sessions. `SessionTransport` is that authority: a source-free conductor with a
separate `SessionSchedulingBinding`, which carries the authority's identity, its
epoch, invalidation and future loop segments. Native domain schedulers borrow this
mapped anchor; an engine outside a Session keeps its own clock. The pure reader
alone does not provide that scheduling protocol. See
[the shared-clock design](../../.agents/design/SHARED-CLOCK-INJECTION.md).

### TimelineMapping — the musical-axis seam

`TransportClock` is affine, so it cannot express tempo curves, and it should
not try. `TimelineMapping` is the two-function seam where a musical axis
(quarters, beats — the consumer names the unit) meets media seconds:

```ts
interface TimelineMapping {
  positionToSeconds(position: number): number;
  secondsToPosition(seconds: number): number;
}
```

Implementations should be total over the reals and monotonic non-decreasing;
they may clamp negatives and may quantize, so round-trips are approximate by
the mapping's own policy. Score ships `timeMapMapping` over its `TimeMap`.
Audio ships `beatGridMapping` over `BeatGrid`.

### TickSource — keeping schedulers fed

The tick source uses an inline Blob worker to reduce reliance on main-thread
intervals under background throttling. It posts a bare tick on an interval and
needs no separate asset. This is a wakeup mechanism, not a real-time guarantee:
worker suspension, delivery to the main thread and browser lifecycle policy can
still delay scheduling. Environments without `Worker`/`Blob`/`URL`, or with a CSP
that forbids blob workers, fall back to a main-thread interval.

The surface is deliberately tiny: `start(onTick)` / `stop()` / `dispose()`,
plus `running` and `workerBacked`. It delivers ticks; it holds no opinion
about what the tick does.

### Session internals — the join dance

`SessionTransport` owns one timeline and registers each participant through
`register(transport, options)`, which reports the participant's real
`ParticipantTiming` (`shared-anchor`, `callback`, `media-follower` or
`external`). A participant that attaches scheduling borrows the Session's anchor
and arms its own work against it. One that only takes commands, such as a media
element, is a follower, and the Session leaves its choreography to a private
`TransportGroup`. The group is not a public entry; it is described here because
its rules define how a follower joins and because every command runs through it.

One **master** whose clock is the group's timeline — here the Session's own,
which has no source of its own — and N **followers** that join it, all positions
on the master's axis against one shared reference clock.

```text
master.clock (TransportClockReader)          ← the timeline, read never written
   │
   ├─ join:   when = armed origin if it is still ahead, else now + leadIn
   │          follower.setRate(clock.rate * positionScale)
   │          follower.seek(localPhase(offset + clock.positionAt(when) * positionScale))
   │          follower.play(when)            ← sample-accurate on a real engine
   │
   ├─ drift:  every driftCheckIntervalMs, compare each follower against
   │          mapped local phase; re-join past master-unit tolerance
   │
   ├─ loop:   the clock counts on through the passes, localPhase folds into them;
   │          the drift check re-joins a follower that ran past the end
   │
   └─ stream: every tick; alone the master goes by it, beside others it is
              corrected once after a start and once for each time it falls behind
              all at once, and everything waits while it has no data
```

The role contracts encode the design:

- The master **must** expose a `TransportClockReader`. There is no clockless
  code path inside the group; the Session's own clock always satisfies it.
- Scheduled-start support is **observed, not declared**. The group proposes
  `now + leadIn` to `master.play(when)`; a master that can arm does, and the
  group notices through `clock.holding`. A master that ignores the proposal
  starts immediately and followers join a lead-in later. No capability flag
  to keep honest.
- `master.seekPosition` may resolve with the transport left *paused*, which
  the group reads as a failed resume: it pauses the followers, settles into
  the paused state, and reports it — rather than leaving a master stalled
  while followers play on.
- `master.reconcile(now)` is the optional hook an adapter uses to say the
  master stopped on its own (`'stalled'`), which the group handles exactly
  like an observed stop. It is asked on every tick, and after a seek, a rate or
  a loop that may have left nothing to play.
- Followers honor future `play(when)` for scheduled alignment, carry an `offsetSeconds`,
  and may expose their own clock — when they do, drift is read from the clock
  instead of sampled. Without one a follower gets a tolerance of at least 0.1 s,
  and a drift of up to 1 s that a correction does not change is taken for its
  lateness.
- A follower that tells `running` and `waiting` and has no clock plays a
  **stream**. It cannot be scheduled, so it is followed: see
  [Streams](../../doc/src/content/docs/kernel/api/session.mdx#streams).

A join aligns the **slope before the intercept**: it hands the follower the
clock's current rate and only then seeks and schedules. Seeking alone would
leave a rate mismatch intact, so the drift just corrected starts growing back
immediately.

Two safeguards keep corrections from becoming pathologies. Drift checks hold
off until a scheduled join's origin has passed, because a follower parked at
its offset through a pre-roll is not drifting. And after
`MAX_CONSECUTIVE_DRIFT_JOINS` (3) corrections that fail to bring a follower
into tolerance, the group stops re-joining it and reports instead — each
correction restarts a follower audibly, so a mismatch corrections cannot fix
must not stutter forever. Any explicit command re-arms the corrections.

The Session's commands are revisioned: `dispatch(command)` returns an observable
`TransportCommit`, `snapshot` reads one coherent state, and `subscribe(listener)`
delivers the initial state before following invalidation, settlement, background
reconciliation and errors. `play()`, `pause()`, `stop()`, `seek()`, `setRate()` and
`setLoop()` dispatch the same commands. A dispatch rejects on an observable failure
and tells a superseded command from a committed one; the engines cancel and re-arm
through their own methods. See the complete
[command contract](../../doc/src/content/docs/kernel/api/session.mdx#command-authority-and-participants).

`FollowerOptions.positionScale` adds a positive constant local-axis scale to the
offset, applied to both positions and rates. Optional `loop` metadata maps into
an already configured native loop; followers can retain independent periods while
the master continues. Drift compares local phase and reports master-axis seconds.
The group does not configure native loops, consume nonlinear mappings or perform
audio warping. In a loop of the Session, a participant that attaches scheduling
places the passes ahead; a stream is moved at the boundary, early by its
`latency`; any other follower waits for the drift check, 250 ms apart by default,
so its wrap is heard late.

## Error and lifetime policy

**Two delivery modes, chosen by the owner.** `emit` propagates a listener's
exception to the caller — the historic behavior, and the right one for code
that wants to know. `emitSafely` isolates subscribers, reports synchronous
throws and rejected promises through an observer, and swallows the observer's
own failures: a diagnostic hook must never become a second path out of a
scheduler callback. Both snapshot their subscribers at dispatch start, so a
listener registered mid-dispatch is not delivered the in-flight event (with
live-set iteration, the ordinary self-rearming `once` idiom is an infinite
loop).

**Generations bound every asynchronous lifetime.** `WebMusicElement` gives
each connected lifetime a fresh cleanup scope, so a cleanup returned by an
`onMount` that synchronously disconnected and reconnected is released against
the lifetime it belonged to rather than attached to the new one; cleanups run
once, in reverse order, and failures are collected and routed through
`onLifecycleError` instead of aborting the rest. `SessionTransport` applies the
same discipline to commands: a FIFO serializes them, a generation counter
invalidates superseded work, and a recorded intent (`playing`/`paused`/
`stopped`) is re-applied when an older async command settles late — so a
`pause()` issued during an in-flight `play()` stays authoritative.

**Fire-and-forget work gets an observer.** Drift and rate re-joins and stop
reconciliation run behind the command queue with no caller promise to reject;
on failure they settle the Session into a paused state. The
`onOperationError(operation, error)` option and the `operation-error` event are
how that settlement becomes visible rather than silent.

## What the kernel deliberately does not do

Recorded so the boundaries are visible rather than discovered:

- **No non-positive running rate.** `rate` must be finite and `> 0`.
  Reverse playback is not represented by a negative rate. Pause holds position;
  applications can implement scrubbing through explicit seeks.
- **No mutable-clock injection.** `TransportClock` remains pure time math with
  no event surface. Native modular schedulers borrow `SessionSchedulingBinding`
  with explicit invalidation and anchors; they never receive write authority. An
  engine outside a Session keeps its own clock. Direct local commands must not
  compete with an attached Session. See
  [`.agents/design/SHARED-CLOCK-INJECTION.md`](../../.agents/design/SHARED-CLOCK-INJECTION.md).
- **No nonlinear mapped alignment.** `TimelineMapping` is published and both
  families ship adapters. A Session maps a participant by a constant offset and
  scale and an optional native-loop phase, not by nonlinear rubato or audio-warp
  mappings.
- **No shared tick.** `TickSource` is single-callback by contract, so each
  consumer owns a worker; several transports in one page mean several
  workers.
- **No loop inside the clock.** Wrapping is `seekTo(loopStart, t)` at the
  consumer, where the domain's boundary policy lives. A Session folds its
  position into its loop and lets its clock count on.

## Using the kernel from outside

Third parties implementing a WebMusic-compatible player, effect, or timeline
mapping should depend on this package and implement the structural contracts.
For players, implement the `PlayerLike` base plus whichever capability tiers
you can honestly advertise (`TimedPlayerLike`, `StatefulPlayerLike`,
`RateControlledPlayerLike`, `VolumeControlledPlayerLike`,
`DisposablePlayerLike`); consumers discover capabilities through the
exported `is*Player()` guards, never by poking optional members.

To take part in synchronized playback, implement `SyncFollowerTransport`
(honor `play(when)` sample-accurately when you can) and register it on a
`SessionTransport` with the `ParticipantTiming` you honestly provide. To join a
module graph, expose a `ModuleHandle` whose `ports()` enumerate its audio, note,
control, transport, source and message ports, and run the Kernel conformance kit
(`checkModuleConformance`) in your tests.

## Gates

The multi-entry build enables code splitting for both module formats. Root and
subpath re-exports therefore use the same constructor within ESM and within
CommonJS, including the `TransportClock` the Session reads. ESM and
CommonJS remain separate module instances.

The kernel is a first-class checked package: its policy declares zero
workspace dependencies, so any domain import inside `packages/kernel` fails
the architecture gate. Public entries are verified against the export map,
and the whole repository runs `npm run check`. The current command graph is in
[root package.json](../../package.json); development instructions are in
[.agents/DEVELOPMENT.md](../../.agents/DEVELOPMENT.md). The executable architecture sources
include [package-policy.mjs](../../scripts/package-policy.mjs),
[element-composition-policy.mjs](../../scripts/element-composition-policy.mjs) and
[check-architecture.mjs](../../scripts/check-architecture.mjs), each with a distinct
scope. Current delivery gaps belong in [STATUS.md](../../.agents/STATUS.md).

The extraction ledger — what moved here, from where, what it replaced, and
what deliberately stayed per-family — lives in
[Kernel ledger](../../.agents/design/KERNEL-LEDGER.md).

## License

Apache-2.0
