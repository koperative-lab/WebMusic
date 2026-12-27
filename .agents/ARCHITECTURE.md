# WebMusic architecture

> **2026-11-06, [DEC-068](DECISIONS.md#dec-068--modular-composition-is-the-only-composition-model):** modular composition is the only composition model. Kernel owns the five port families of DEC-068 (`audio`, `note`, `control`, `transport`, `source`), the `message` family (DEC-075) and the neutral Rack; its former `/sync` entry is a Session internal. The [modular composition contract](design/MODULAR-COMPOSITION.md#single-composition-model) owns it.

This document defines package dependencies, source layers, time models, resource
ownership and enforcement boundaries. Product scope belongs in
[PRODUCT.md](PRODUCT.md), component design in
[COMPONENT-DESIGN.md](design/COMPONENT-DESIGN.md), and the derived component inventory in
[COMPONENTS.md](COMPONENTS.md). Accepted decisions and their reasons belong in
[DECISIONS.md](DECISIONS.md); implementation progress belongs in
[STATUS.md](STATUS.md). Development commands live in
[.agents/DEVELOPMENT.md](DEVELOPMENT.md). This document does not maintain release
status or a second task list. The complete documentation routing map lives in
[.agents/DOCUMENTATION-MAP.md](DOCUMENTATION-MAP.md).

## Checkout and release boundary

DEC-021 records the original three-package first release. DEC-046 accepts
Kernel, UI Kit, Score, Audio and Bridge in the integrated `main` source tree.
The Score and Agent Toolkit baseline incorporates the approved Recorder and
Analyze demo composition (DEC-032/033), component framing (DEC-034), four elementary
Analyze tools (DEC-047), and domain-prefixed tags (DEC-045). Shared
Kernel/UI changes have explicit consumers and regression coverage.

The five-package source tree and site routes describe implementation, not npm
release readiness. [STATUS](STATUS.md) owns current verification. Historical
migration records retain their original scope and results without authorizing
extra public Score controllers, parked Elements or unrelated UI applications.

## Packages and deployment boundaries

WebMusic provides composable music interaction components. Score handles symbolic
music; Audio handles digital audio. Applications can use either independently or
combine them through Bridge to build DAWs, performance tools and musical
installations. A package may contain several capabilities; a source capability
boundary is not necessarily a separate npm package.

| Path | Package / responsibility |
|---|---|
| `packages/kernel` | `@webmusic/kernel`: domain-neutral contracts every family shares — events, Element discovery and lifecycle, workers, players, drivers and insert effects, the module graph and its processors, messages, metering, transport time, the Session, sequences and their React readings. |
| `packages/ui` | `@webmusic/ui`: DOM presenters, structural bindings and semantic styling hooks; no workspace dependencies. |
| `packages/score` | `@webmusic/score`: immutable Score model, MIDI/MusicXML/MXL/ABC I/O, playback, analysis, views and React composition. |
| `packages/audio` | `@webmusic/audio`: AudioClip, decoding, playback, recording, analysis, views and React composition; format support depends on the selected decoder. |
| `packages/bridge` | `@webmusic/bridge`: Score/Audio synchronization, rendering and model conversion at its root; the component runtime — components as data in `/component`, on a page in `/component/element` (DEC-174) — and an app's page in `/app` (DEC-142). |
| `doc` | Astro documentation app with its own page shell (`src/site/`, DEC-070); content is organized under `kernel/`, `uikit/`, `bridge/`, `score/` and `audio/`. |
| `doc/shared` | Shared documentation `ui.css`, `ui.ts` and `ui-catalog.ts`; not a separate workspace package. |
| `scripts/` | Package, source, component, documentation and release-manifest checks. |
| `test/` | Helpers the workspaces' tests share: a stand-in Web Audio graph, readers of a style contract and of an Element held to one, and a short notation for module records. `test/music/` holds openly licensed music in every format the packages read, with its catalogue, credits and reference facts. It holds no test of its own; each workspace keeps its tests in its own `test/`. No package source imports it and nothing publishes it. |
| `.agents/` | Development documentation, dated records, the archived release pipeline and the project's agent toolkit; no package or application reads it. |

Under DEC-072, `doc/` is the only application in this public repository.
Website, Library, Studio and Test (the manual acceptance runner) belong to the
separate closed-source `WebMusic-studio` repository. Private applications use
public package exports; they may read documentation catalogs, references and
approved media through their configured link to this checkout. The public
repository does not import private application source or include its workspaces
in the public build, TypeScript solution, lockfile or CI. Package unit tests and
documentation tests stay with their public owners. Manual device acceptance
retains its release gate and runs from the private repository.

The following table lists **workspace edges only**. Third-party dependencies are
specified by each package manifest.

| Package | Workspace dependencies | Workspace peer dependencies |
|---|---|---|
| Kernel | None | None (React optional, for `/react` only) |
| UI | None | None |
| Score | None | Kernel required; UI optional |
| Audio | None | Kernel required; UI optional |
| Bridge | None | Kernel, Score and Audio required; UI optional, for `/component/element` and `/app` only |

Required peers let the application select compatible Kernel/domain implementations
and keep those packages external to consumer builds. They do not allocate a shared
`AudioContext`, player or `TransportClock`, or replace checking actual package
resolution and object ownership. Headless paths do not reach UI. Applications
using visual Elements or a renderer that explicitly consumes UI install the
compatible UI peer; static optional-peer exceptions are enumerated per entry.

## Cross-package rules

1. **Score and Audio do not depend on each other.** Audio analysis emits
   domain-neutral note events; assembling them into a `Score` belongs in Bridge.
2. **Kernel knows no domain model.** No `Note`, `Score`, `TimeMap`, `AudioClip` or
   `BeatGrid`. Extraction requires existing duplicated implementations that drift,
   or a contract both domains implement. See the [Kernel ledger](design/KERNEL-LEDGER.md).
3. **Reusable cross-domain library logic belongs in Bridge.** It is the current
   source package that depends on both domains. Applications, examples and
   tests may compose both through public entries; this rule does not prohibit
   application-level workspaces.
4. **UI owns presentation.** Its small structural bindings do not import domain
   types or Kernel. It owns no domain scheduling, parsing, audio graph or custom
   element registration. Importing a UI entry must not access DOM globals;
   mounting a presenter may operate on a caller-provided DOM surface.

Before extending the system, inspect existing controllers, presenters, clock
contracts, worker utilities and effect recipes. Prefer configuring or composing
an existing resource when its responsibility fits. Add a module or public entry
when its contract differs. This does not move every shared-looking policy into
Kernel: context closure, parser cancellation and effect replacement remain with
their domain owners.

## Three usage levels and source layers

Consumers choose Components, Headless, or API + UI. These paths share domain
behavior; they are not three independent playback implementations or mandatory
wrapper stages. Their composition rules are defined in
[COMPONENT-DESIGN.md](design/COMPONENT-DESIGN.md).

The concrete `play`, `view` and `analyze` capabilities use four source
responsibilities. I/O, the domain root model and React composition do not each
have this complete four-directory structure.

| Source layer | Responsibility | Public form |
|---|---|---|
| Capability `core/` | Stateless algorithms, contracts and transforms; cannot depend on a higher layer. | Internal implementation, selectively exposed through API. |
| `headless/` | UI-free engines, sessions, controllers and state machines; may use non-visual resources such as Web Audio. | `/headless`; Play's also by function, e.g. `/play/headless/effect` (DEC-232) |
| `api/` | Supported functions, options, result types and selected Headless facades. | Capability root, e.g. `/play`; no `/play/api` entry. |
| `element/` | Browser composition of attributes, events, ownership, Headless and UI presenters. | `/element`; import does not register tags. |

A stateless function is the API's, even where a Headless class computes with
it; Headless holds the objects — engines, sessions, controllers, views and
state machines — and the clients of workers (DEC-172). An Element entry does
not repeat an API function; it exports its elements, their registration, their
types and the words their attributes take (DEC-173).

Dependencies point **from higher to lower layers**:
`element → api → headless → core`. Higher layers may directly reach lower ones;
Headless never depends back on API, and none of those three layers reaches Element.
Core/API/Headless do not create, accept or manipulate DOM/canvas/SVG UI or carry
markup and visual styles. Serializable color or dimension options are not a
packaged visual implementation.

These are the only forms a package has (DEC-097). A thing a graph places is a
module: a Headless class with typed ports, or an API function that a Headless
adapter gives ports, restored from a project's structured options by a
registration its own package supplies. No entry, export, identifier or saved
setting presents a package member as an object; object names and typed
argument text are Studio's. [Package forms](design/PACKAGE-FORMS.md) owns the
contract, [scripts/package-forms-policy.mjs](../scripts/package-forms-policy.mjs)
enforces it in package source, and STATUS FORM-01 records what remains.

Technical adapters are separate; imperative code is not automatically Headless:

- `/render`: DOM/canvas/SVG view renderers.
- `/play/drivers`: browser scroll, pointer, orientation and similar input
  mapped to transport. Both families carry Kernel's `/drivers` (DEC-173).
- `/worker-client`, `/worker-protocol`, `/worker`: client, protocol and runtime.
- `/auto`, `/global`: Element registration and browser distribution forms, one
  pair per capability with Elements in both families; each capability's
  `defineAll<Domain><Capability>Elements()` is what its `/auto` calls (DEC-173).
- `/react`: the framework adapter, the same shape in both families — a
  provider owning one player for one document, hooks, views, controls,
  analysis, recording, loading and presets (DEC-173).

The capability DAG is enforced by `capabilityDependencies` in
[scripts/package-policy.mjs](../scripts/package-policy.mjs).

| Score capability | May depend on |
|---|---|
| `core` | None |
| `io` | `core` |
| `view`, `play`, `analyze` | `core`, `io`; the three siblings do not import one another |
| `react` | `core`, `io`, `view`, `play`, `analyze`; editing has no React adapter yet |

| Audio capability | May depend on |
|---|---|
| `core` | None |
| `io` | `core` |
| `play` | `core`, `io` |
| `view`, `analyze` | `core`, `io`, `play` |
| `react` | `core`, `io`, `view`, `play`, `analyze`; editing has no React adapter yet |

Audio Play exposes a stable `AudioPlayer` command facade over its selected clip,
queue, mix or document sequence backend. Linked playlist/mixer/recorder Elements compose with that
owner; they do not add another set of playback controls or another clock. View draws along
time only — a recording's waveform, spectrogram or pitch, a live signal scrolling
past and the clip editor (DEC-169); it no longer carries the meter's names
(DEC-172). Audio reads and writes files at `io`, as Score does (DEC-172). The independent `audio-meter` tag is a compact Analyze monitor beside sampled
level dynamics, frequency-spectrum probing, time-domain oscilloscope inspection
and transient-cue inspection. These tools borrow the same player graph without
creating another player or clock. Analyze does not import View. See [Audio Play](design/AUDIO-PLAY-COMPONENTS.md),
[Audio Analyze](design/AUDIO-ANALYZE-COMPONENTS.md), DEC-029 and DEC-037.

### Document editing in View

Editing is part of View in both domains (DEC-055); there is no separate Edit
capability. The View API root exports semantic operations, position maps,
document contracts and Audio range-processor recipes. `/view/headless` exports
`ScoreEditor` and `AudioClipEditor` with their URL loaders `loadScoreEditor`
and `loadAudioClipEditor`. There is no document Element (DEC-057): applications
own the editor and lend it through each Element's `.editor` property. Rendering and WAV export
of an edited Audio sequence belong to the Play export API. Native Score Play,
Audio sequence Play and the editable Views borrow the Core document ports.
Score grid editing (`<score-grid>`, DEC-058) and Audio waveform editing
share this ownership; `<score-view>` borrows an editor only to display it. The detailed contract belongs to
[Editing components](design/EDIT-COMPONENTS.md), and [STATUS](STATUS.md), EDIT-01,
tracks implementation.

`ScoreEditor` and `AudioClipEditor` live in their domain's `view/headless` layer.
Each is the only owner that commits its document content, identity and monotonic
revision. Domain Core owns immutable snapshots, read/command ports and position
maps. Play consumes these Core contracts without importing View; View surfaces
borrow an editor through the same ports. An editor owns no player, transport or
visual surface. Retained history roots and a player's last applied snapshot can
coexist without creating additional commit authorities.

| Editing dependency | Boundary |
|---|---|
| Score `view` → `core`, `io` | Editors and semantic commands reuse the domain model; `loadScoreEditor` imports the I/O loader on demand. |
| Audio `view/headless` → `core` | Asset readers and processing services are injected through nonvisual ports. |
| Audio `view/headless` → `play` | `loadAudioClipEditor` loads a URL with Play's `loadClipFromUrl` over the existing View-to-Play edge. |
| Play → Core document ports | Play prepares content for sound without importing View or a concrete editor. |

The default `loadAudioClipEditor` loader fixes `streaming: false`, forwards
AbortSignal/resource limits and creates no implicit AudioContext. Native decoding
requires an injected loader closure that borrows the caller's context.
`forbiddenEntryReachability` keeps the View API root and Headless entries from
reaching the Element layer. The shared pure WAV codec resides in Audio Core;
public Play codec exports remain compatible, and sequence rendering in Play
depends only on Core.

Local history is optional and bounded to one document. Applications retain
project-wide commands, cross-document history and the choice of where a document
is kept: Kernel's module project and Bridge's app document are data, and `/app`
has a store for a browser and one for files (DEC-146). Audio documents
use shared immutable assets and contiguous segment/silence references from the
first editor. Undo retains structural roots rather than a complete PCM copy per
edit. Segment playback belongs to Play. Its binding owns one lazy engine/clock and
leases; revisions adopt references without PCM reads or context creation. Bounded
chunks are prepared only by explicit playback/preload, with a shared active/inactive
allocation budget. The facade's source snapshot distinguishes empty/clip/sequence,
including same-transport document revisions; a sequence exposes no fake clip.
Local processing creates explicit
new assets through a processing port. Export materializes output deliberately.
Existing `Region` semantics remain cues or spans rather than clip placement.

Document identity and revision are distinct from playback publication `revision`
and source-replacement `sourceRevision`. A Play binding observes a requested
document revision, pauses, prepares a candidate, then atomically installs it with
the mapped transport position and remains paused. It separately acknowledges the
applied revision; pending or failed application gates playback of stale content.
Preparation failure preserves the committed edit, while cancellation or a newer
transport command prevents stale asynchronous work from restoring old state.
Position maps compose from the last applied revision to the target revision,
including intervening undo or skipped applications; the design specifies the
reset policy when that mapping is unavailable. No editor allocates another clock
to hide this transition.

## Time: one authority per session

**Accepted rule: one music session has one authoritative timeline.** Score,
Audio, views and input controls in that session must agree on it. Multiple sessions
may play, pause and seek independently; a process-wide transport singleton must
not couple unrelated works. Sessions may share a hardware context while retaining
independent transports.

Four time layers must remain distinct:

| Layer | Representation | Boundary |
|---|---|---|
| Audio reference time | `AudioContext.currentTime`, seconds | Absolute audio scheduling reference; stops advancing when the context is suspended. It is neither work position nor wall time. Different contexts do not provide interchangeable timestamps. |
| Session transport time | `TransportClock` / `TransportClockReader` | Maps reference time to position, rate, pause state and a future origin. Kernel math does not assign domain units; a session must name its axis. |
| Score musical time | Rational quarter positions, beats, `TimeMap`, nominal seconds | `TimeMap` maps musical positions through tempo/meter; playback rate then maps nominal seconds onto reference time. |
| Audio media time | Clip seconds, sample index, `BeatGrid` | Sample indices need a sample rate; a BeatGrid beat index is not automatically a Score quarter position. |

The shared contracts are `TransportClock`, its read-only reader,
`TimelineMapping`, `TickSource` and `SessionTransport`. A Session is the one
position authority of its participants and coordinates their starts, rates,
seeks and loops; Bridge registers a Score and an Audio engine with it, each on
an axis of its own.

Native modular participants borrow `SessionSchedulingBinding` from one
`SessionTransport` authority. The
[Score scheduler](../packages/score/src/play/headless/internal/session-score-scheduler.ts)
and [Audio buffer engine](../packages/audio/src/play/headless/engines/buffer-engine.ts)
consume mapped, read-only anchors and future loop segments; synchronous epoch
invalidation retracts their owned scheduled work. Session-relative automation
and LFO phase use that same coordinate. A Headless player used without a
Session keeps a clock of its own, and media transports and external
participants keep their declared coordination limits. Shared scheduling does not eliminate lookahead
starvation or compensate device/plugin latency. The detailed consumption,
cancellation and fallback contracts live in
[.agents/design/SHARED-CLOCK-INJECTION.md](design/SHARED-CLOCK-INJECTION.md);
[STATUS.md](STATUS.md) links current delivery evidence.

A running `TransportClock` uses:

```text
position(t) = originPosition + (t - originTime) * rate
```

Pause holds position; `startAt` holds a scheduled origin until reference time reaches
`when`. `start`, `pause`, `seekTo` and `setRate` accept reference time explicitly,
without accumulating JS ticks. `timeAt` rejects paused states and positions that
cannot be mapped during a scheduled hold.

Ticks wake schedulers. Score backends supporting future attacks and cancellation,
and the Audio buffer engine, can submit absolute timestamps to Web Audio.
Readers, worker timers and UI events alone do not guarantee sample accuracy.
Workers reduce main-thread timer throttling effects, but browser suspension,
message delivery and preparation can still delay scheduling. Native participants
place each pass of a Session's loop ahead; the wrap of one that only follows
commands, such as a stream, is approximate
([continuous time and loops](design/SHARED-CLOCK-INJECTION.md#continuous-time-and-loops)).

## Bridge conversion boundaries

Bridge owns domain adaptation; Kernel owns domain-neutral roles and coordination:

- `SessionTransport` owns the one timeline; its internal follower group provides
  revisioned commands, command FIFO, generations, intent recovery, affine
  offset/scale mapping, native-loop phase mapping, drift correction, and going by
  or waiting for a member that plays a stream.
- `createScoreAudioSession` and `registerAudioParticipant` register Score and
  Audio engines as Session participants on their named axes (Score nominal
  seconds, clip seconds) with explicit offset/scale mappings (DEC-068).
- Domain adapters `timeMapMapping` / `beatGridMapping` implement `TimelineMapping`;
  Bridge pair adapters expose constant offsets. Kernel follower mappings do not
  implement arbitrary nonlinear score-to-recording alignment.
- `beatGridFromTimeMap` evaluates sampled beat positions exactly; tempo changes
  between those positions may not be recoverable.
- `timeMapFromBeatGrid` reconstructs interval tempos without preserving original
  meter or automatically retaining the grid's absolute start offset.
- `renderScoreToClip` produces samples; `scoreFromTranscription` constructs notation
  from estimated note events. Neither implies lossless Audio ↔ Score round-trips.

Calls, axis translations, limits and error behavior are detailed in
[Bridge contracts](design/BRIDGE-CONTRACTS.md).

## Ownership and lifetime

Creation, borrowing, replacement and disposal must be visible in an API contract.
Mounting UI must not silently create a second transport; synchronization should
reuse the domain engines and graphs already responsible for playback.

| Resource | Ownership rule |
|---|---|
| `AudioContext` | The creator manages closure; injected contexts remain caller-owned. Kernel only supplies construction utilities. |
| Player / Controller / Rack | Ownership normally follows creation. APIs supporting borrowing detach their bindings on unmount without destroying borrowed domain objects; exceptions must be explicit. |
| Effect recipe | Reusable across graph instances; live nodes and edges belong to a specific context/graph. |
| Presenter / DOM | A mount handle releases its subscriptions, listeners, drawing tasks and owned DOM; it does not thereby own the domain object. |
| Worker / TickSource | The creator stops and disposes each instance; a shared contract does not mean one worker for the entire page. |

Graph replacement validates a candidate before committing it. Failure preserves
the old graph and releases candidate-owned resources without removing nodes or
edges already shared with the live graph. Pause, disposal, property changes and
external callbacks may re-enter asynchronous work; resumed work must re-check its
generation and state before claiming ownership.

Kernel `WebMusicElement` owns only a connected-lifetime cleanup scope: a fresh scope
per connection, reverse cleanup order, once-only cleanup and continued release
after an individual failure. It owns no Shadow DOM, theme, domain graph or presenter.
Components requiring special release order or error routing may retain explicit
teardown. The choice of base class does not itself prove lifecycle correctness.

## Element and UI composition

Playback-connected Analyze and View should be able to borrow Play's loaded data,
state, and timeline through the [player binding design](design/PLAYER-BINDING.md).
The Components do, by containment or `input`; [STATUS](STATUS.md), BIND-01 and
BIND-02, lists the bindings the design still misses. A companion owns its projection and subscriptions;
Play retains playback mutation and resource ownership. Data-only analysis and
static views remain usable without a player.

For an edit-enabled composition, the editor owns committed content and Play
borrows it through the document source. View Elements gain an optional editor
binding; on the editing Views (`<score-grid>`, `<score-sheet>`,
`<audio-clip>`) `editable` enables mutation gestures against it, and
`<score-view>` and `<audio-view>` display it read-only.
The application creates and owns the editor (DEC-057); Elements borrow it only
through `.editor`, with no selector attribute. The View owns neither an implicit editor
nor the lifetime of a borrowed editor. These bindings preserve passive usage and
report explicit content-source conflicts instead of silently switching owners.

Implement the binding within the capability DAG: Score's View and Analyze must
not import Play implementation or types. The shared Score playback-source
contract belongs in Score core and its existing model export; Play implements it
and Analyze/View consume it. DOM selector discovery belongs to the browser
adapter. Use structural contracts and explicit composition; domain-neutral shared
primitives may live in Kernel only when they
satisfy its existing boundary. UI receives domain-neutral bindings. Following one
player's state does not create another clock and is separate from the multi-engine
shared-clock injection protocol.

```text
domain Headless instance + @webmusic/ui presenter
               composed directly by the Element class
                         = Component
```

The Element maps public attributes/properties/events, selects ownership and builds
a structural binding. This mapping lives in the class and its protected hooks,
without a separate per-component Element Adapter layer. An existing public
imperative mounter may remain as a compatibility facade over the same presenter.
Behavior/declaration elements may have no visual presenter when explicitly listed
in the composition policy.

Internal `wui-*__` classes are not UI API. Consumers use `[part~="…"]`, semantic
CSS tokens and public control references on presenter handles. A control holds
one value; automation, `AudioParam`, scaling and effect graphs stay with the
domain, and the strips, desks and racks of controls are the Components' own
(DEC-176). Timeline uses a domain-neutral numeric axis whose binding supplies the
meaning.
The presenter inventory belongs in [COMPONENTS.md](COMPONENTS.md) and the
[UI README](../packages/ui/README.md).

### Modular composition

[DEC-063](DECISIONS.md#dec-063--modular-composition-separates-resources-routing-and-session-authority)
introduced modular composition;
[DEC-068](DECISIONS.md#dec-068--modular-composition-is-the-only-composition-model)
makes it the only model: every Element and Headless runtime is a module with
typed audio, note, control, transport and source ports; DEC-075 adds message
ports for discrete values between objects. Kernel `/module`, `/session` and
`/effect` supply the shared runtime, `/message` the message modules (DEC-097
moved them out of the retired `/objects`), and `/element` scoped browser
discovery.
[Modular composition](design/MODULAR-COMPOSITION.md) owns the context, typed-port,
route-lease, effect/parameter and Session invariants. DOM layout, resource
ownership, audio routing and Session membership remain separate relationships.
The outer player can provide Session authority while a Rack owns the audio
master; nested players can own their sources while borrowing that Session.

Neutral audio/control ports may interoperate without either domain importing
the other. Bridge still owns domain-aware time/data adaptation, and UI still
consumes structural bindings without Kernel imports. Headless owns graphs and
commands; Elements add scoped discovery and presentation. Sharing a context or
controlling a group does not imply shared-clock injection. A standalone
player is a Session of one; there is no separate non-modular path.
[STATUS](STATUS.md) owns delivery and verification.

## Public entries and build contracts

Each package exports `.` and `/package.json`. Score/Audio capability roots are
APIs; `/element` is the only element spelling. `/elements` and `/api` are not
public aliases.

The two families organize their entries by capability and layer (`/play`,
`/play/headless`, `/play/element` and so on). Play's Headless classes also have
an address by function (DEC-232): `/play/headless/player`, `/instrument`,
`/effect`, `/mixer` and `/recorder` in both, `/modulation` and `/midi` in Score,
`/buffer` in Audio. A name belongs to one of them, `/play/headless` exports them
all, and [one list](../doc/shared/page-groups.ts) holds the export maps, the
inventories and the navigation equal. The documentation lists Analyze and View by
function too (DEC-235, DEC-236); their import addresses stay whole. The platform packages, Kernel
and Bridge, organize theirs by concern (DEC-174): each entry is one contract a
family or an application imports alone, and an entry that touches the DOM is
separate from one that does not. Kernel exports `/events`, `/element`,
`/worker`, `/audio-context`, `/player`, `/drivers`, `/effect`, the building
blocks of a sound (DEC-234), `/block`, `/source`, `/signal`, `/filter`,
`/dynamics`, `/channel` and `/tone`, then `/port`,
`/parameter`, `/modulation`, `/project`, `/module`, which exports those four
whole beside contexts, handles, racks and voices, `/meter`, `/transport`, `/tick`, `/session`, `/processor`,
`/processor-worklet`, `/sequence`, `/message` and `/react`; its root
re-exports every entry except `/react`, which needs React. Domain packages have
no `/session` alias. Bridge exports its Score/Audio coordination from its
package root; `/component`, the component runtime as data — manifests,
settings, themes, saved documents, plugins and exported code — with no DOM or
UI Kit; `/component/element`, a component on a page, with the UI Kit and the
families' Elements; `/app`, an app's page (DEC-142); and `/component/global`, the
three as one browser bundle (DEC-095). Exact entry sets are reconciled between manifests and
`expectedPublicEntries`.

Editing adds no entries of its own: its API, Headless and Element pieces ship
through the existing View entries, and Audio sequence export through Play.
Do not publish empty entries or require an unimplemented Element layer for
symmetry. Each increment updates manifests, tsup mappings, entry and layer
policy, composition membership, catalogs and owning references together.

Non-IIFE entries use nested conditions:

```text
import:  { types: *.d.ts,  default: *.js  }
require: { types: *.d.cts, default: *.cjs }
```

`/global` is a browser IIFE of `/auto`, with `types` + `default` only, not ESM/CJS
conditions. Bridge's `/component/global` is the IIFE of `/component`,
`/component/element` and `/app` together: it exposes `WebMusicComponent`, carries Kernel,
UI Kit, Score and Audio from source, and registers no element until a page
calls `defineComponentElement`. Score exposes `WebMusicScoreView`,
`WebMusicScorePlay` and `WebMusicScoreAnalyze`; Audio exposes
`WebMusicAudioView`, `WebMusicAudioPlay` and `WebMusicAudioAnalyze`. The
families' bundles register elements on evaluation and declare side effects. Worker runtimes also
declare registration effects, guarded by `dedicatedWorkerScope()` so SSR and
main-thread imports register no worker handler. Other public entries remain free
of import-time side effects.

Kernel is compiled to ES2022 class syntax, and its library stays ES2020, so no
newer function of JavaScript itself passes the type check. A static field written
after its class is a statement that a bundler has to keep, and those statements
brought the module system into every page. The other packages are compiled to
ES2020.

Packages use composite TypeScript projects, with root solution references matching
workspace dependencies. tsup builds the artifacts; family `moduleEntries` map
source to output. Kernel, Score and Audio split both their ESM and CJS passes so
root and capability entries share one Core implementation, and therefore runtime
class identity and error codes, within each module format. CJS worker clients use
the defined fallback without `import.meta.url`. Build entries and exports must match
in both directions. Relative source imports stay inside their package; cross-package
imports use public subpaths.

A bundler leaves out what a page does not use by file, so how a build divides its
source decides what a page loads. Score and Audio build each Element's module as a
file of its own, and Score each renderer of a view. Such a file publishes nothing,
and VexFlow is imported only by files that engrave a staff: a page that defines one
Element loads that one, and the library only if it draws notation. The packages'
`dist-exports` tests bundle each Element and bound its size.

## Executable policy and documentation authority

Architecture is enforced by several explicit sources. A change can be architectural
without changing `package-policy.mjs`.

| Contract being changed | Sources to review |
|---|---|
| Packages, entries, dependencies, layers, side effects, DOM-free/optional-peer reachability | [scripts/package-policy.mjs](../scripts/package-policy.mjs) |
| Element-to-presenter composition and behavior-only exceptions | [scripts/element-composition-policy.mjs](../scripts/element-composition-policy.mjs) |
| No objects in the packages: no objects entry, object-prefixed module type, list of object names or argument-text parsing (DEC-097) | [scripts/package-forms-policy.mjs](../scripts/package-forms-policy.mjs), run by the architecture checker |
| Every control a package Component shows is a UI Kit object: Score, Audio and Bridge create no native form control, widget role, 24-unit icon or text-editable node of their own; reviewed musical surfaces are listed with their reason (DEC-110, DEC-131–136); Score's element, render and React sources draw SVG or canvas only in its listed domain views, each with what it draws (DEC-156) | [scripts/component-controls-policy.mjs](../scripts/component-controls-policy.mjs), run by the architecture checker |
| Element/catalog membership, UI information classes and AST rules | Composition policy and [architecture checker](../scripts/check-architecture.mjs); reviewed membership determines the catalog |
| Installed API and type/runtime paths | Each package's `exports`, dependencies/peers and `sideEffects` in `package.json` |
| Output layout and source mapping | Package tsup configurations / build scripts; family `moduleEntries` |
| Documentation structure, examples and component presentation | [scripts/check-docs.mjs](../scripts/check-docs.mjs), [scripts/check-doc-snippets.mjs](../scripts/check-doc-snippets.mjs), documentation catalog |
| Demo and bundle notices | [scripts/site-notices.mjs](../scripts/site-notices.mjs) and [scripts/bundle-notices.mjs](../scripts/bundle-notices.mjs) |
| Packed artifacts and release manifests; built files name their sources relative to their maps and no directory of the build machine | [scripts/check-package-exports.mjs](../scripts/check-package-exports.mjs), [scripts/package-artifacts.mjs](../scripts/package-artifacts.mjs), [scripts/bundle-notices.mjs](../scripts/bundle-notices.mjs), [scripts/release-manifests.mjs](../scripts/release-manifests.mjs) |

`check:architecture` also checks cycles, orphan sources, the TypeScript solution,
application public imports and UI custom-element freedom. Static boundaries do not
prove runtime lifetimes, synchronization or conversion correctness; type contracts,
domain regressions and real-player integration tests cover those behaviors.

`check:packages` verifies build and `npm pack` contents, ESM imports, CJS requires,
IIFE globals/registration and worker fallbacks. The authoritative command graph and
CI jobs are [package.json](../package.json) and
[.github/workflows/ci.yml](../.github/workflows/ci.yml); operational guidance lives in
[.agents/DEVELOPMENT.md](DEVELOPMENT.md), without another copied command chain here.

## Scope of shared compatibility changes

Audio and Bridge use the existing domain-neutral public foundations. For a shared
change, identify the concrete consumer, keep the main Score behavior compatible,
and verify the consumer and the shared contract. A renderer gesture, lifecycle or
numeric-axis capability belongs in its existing owning entry when reusable;
it does not justify a second application framework or a broader export surface.
The public UI reference follows the canonical `/uikit` routes and four families.
