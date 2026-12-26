# Developer tools: observing, scripting, plugins and export

> **2026-11-24, DEC-097.** The packages hold no objects. What this document
> calls an object is, in the packages, a Headless class or an API function
> with options by name; Kernel `/objects` and argument text in `config.args`
> are gone, and object names and their typed text are Studio's.
> [Package forms](PACKAGE-FORMS.md) owns that contract and lists each module's
> name and home. The text below keeps the design reasoning and the object
> vocabulary it was written in; read an object's name there as Studio's word
> for the module, and the Kernel, Score and Audio references for members.

Status: implemented, published in `0.4.0`
([DEC-078](../DECISIONS.md#dec-078--observing-scripting-plugins-and-exporting-components)).
Layers and public entries: Kernel `/module` (`observe`, `probeSignal`,
`MessageDebugger`, clock `hold`/`resume`/`step`, `wamPlugin`), Kernel
`/message` (`ScriptSandbox`, `ScriptModule`) and Bridge `/component`.
Source: [observe.ts](../../packages/kernel/src/module/observe.ts),
[project-runtime.ts](../../packages/kernel/src/module/project-runtime.ts),
[message.ts](../../packages/kernel/src/module/message.ts),
[script.ts](../../packages/kernel/src/message/script.ts),
[wam.ts](../../packages/kernel/src/module/wam.ts) and
[packages/bridge/src/component/](../../packages/bridge/src/component/).
Owning references: [Kernel API](../../doc/src/content/docs/kernel/api/index.mdx) and
[Bridge API](../../doc/src/content/docs/bridge/api/index.mdx).
Delivery owner: [STATUS](../STATUS.md), DEVX-01 and LAYER-01.

This is the fourth group of Max features: what a developer needs to see a
component work, to write code inside one, to host plugins, and to take a
component out of Studio as portable code (the component layer of DEC-074).

## Observing a running project

`runtime.observe(listener)` reports a `ProbeEvent` for every message or note
about to cross a cord of the active graph:

| Field | Meaning |
|---|---|
| `kind` | `message` or `note` |
| `connectionId`, `from`, `to` | The project connection and its endpoints |
| `message` / `event` | The value, as the receiver will get it |
| `depth` | For messages: 1 for a send from outside delivery, more for each nested send |
| `sequence` | One more per observed delivery of the runtime |

The runtime installs a tap on each source port just before the cord, so a
listener runs before the receiver, in delivery order, even among several cords
from one outlet. Delivery is unchanged; a listener cannot stop or alter it and
its errors are reported, not propagated. Observers survive rebuilds.

`runtime.probeSignal({moduleId, port}, {fftSize})` gives an analyser that
listens to an audio output (as a send) or a control output, reconnected after
every rebuild; `connected` says whether the endpoint exists now. The probe
owns the analyser.

Editor cords carry `recordId`, the project connection they show, so an editor
can place probe values on its own cords without knowing adapter IDs.

## Watchpoints

Message clocks (`AudioMessageClock`, `ManualMessageClock`) can `hold()`,
`resume()` and `step()`. Holding stops scheduled events after the event being
delivered finishes; untimed messages (clicks, typed values) still flow and
audio keeps playing. `resume()` moves held events later by the time spent
holding, so a metro continues its rhythm rather than catching up. `step()`
delivers one held event now.

`new MessageDebugger(runtime, clock)` holds watchpoints `{id, connectionId,
mode: 'trace' | 'break', condition?}`. Every hit is reported to `onHit`; a
`break` also holds the clock. `continue()`, `step()` and `paused` drive a
debugger view. A break holds the shared clock of the AudioContext, so every
runtime on that context pauses its timed objects together.

## Scripts

`ScriptSandbox` runs user code in a Worker made from a Blob URL. The host
offers functions as `<namespace>.<name>(…)`, called by message and answered
with a promise; the script writes with `post(…)` and, as an object, sends with
`outlet(index, …values)`. `evaluate(code)` runs REPL input in the Worker's
global scope; input with `await` runs as a browser console runs it, keeping
top-level declarations and returning the last expression. `terminate()`
stops the thread and rejects pending calls.

The `js` object (`js [inlets] [outlets]`, code in `config.state.code`) calls
the function named by a message's selector (`bang`, `msg_int`, `msg_float`,
`list`, or any word), else `anything(selector, …values)`, with `inlet` and
`messagename` set. Its outputs arrive asynchronously and untimed.

A message finds a function in the script's own scope only. The Worker's source
notes every function its global scope has before the script comes, and a name
that leads to one of those is not the script's: `close`, `eval` or `postMessage`
as a message goes to `anything`, and a script's own `function close()` is
called. A drawing follows the same rule, and is never sent the names it calls
itself (`setup`, `draw`, `param`, `noteEvent`, `pointer`, `resourceReady`).

Neither thread waits for the other, so each end counts what the other has not
taken yet ([thread-link.ts](../../packages/kernel/src/thread-link.ts), and
[worker-link.ts](../../packages/kernel/src/message/worker-link.ts) for the
Worker's end; a processor's end is in its worklet kit). At
`MAX_WAITING_MESSAGES` the exchange is cut: what waits is dropped, the author is
told once, and both ends begin again when the thread has come to the end of its
queue. A message that holds more than may wait by itself, as a dictionary does
that doubles at each round, is refused alone. What a script says while it
handles a message carries that message's descent, so a loop through several
scripts ends as a whole. Code that waits for something before it answers cannot
say it; after a flood of such answers the exchange rests, up to five seconds,
and drops what threads bring about meanwhile. A person's message waits and is
delivered.

A script has no time limit: it may compute for as long as it likes, and a loop
stalls only its thread. A drawing has one, because its page waits for each
picture: a Worker that has owed an answer for five seconds is ended, and one
whose code was replaced after one.

Isolation: a script cannot reach the page, the editor or the audio graph
except through what it is given. `fetch`, `XMLHttpRequest`, `WebSocket`,
`EventSource` and `importScripts` are removed as a convenience. This is not a
security boundary: the Worker is of the page's origin, so a script can load
modules, start a Worker of its own that has all of these, send requests with the
visitor's session and read the origin's storage. A host mounts projects it
trusts, and shows others in a sandboxed frame of another origin.

## Web Audio Modules

`wamPlugin({hostGroup, load?, allow?, id?})` makes `webmusic.wam` modules
from `config.url`. `hostGroup(context)` returns the group ID from
`initializeWamHost` of `@webaudiomodules/sdk`, called once per AudioContext
and again only after it failed; `load(url)` defaults to a dynamic import;
`allow(url)` defaults to http(s) and same-site paths. A module has `input`
and `output` when the WAM declares audio, `notes` when it takes MIDI (sent
as `wam-midi` events at the note's time), one Kernel parameter per WAM
parameter, and lends `WAM_MODULE` with the plugin's own GUI. `config.state`
passes to `createInstance` and is refreshed after parameter changes. A WAM
that fails to load leaves the module unresolved with the reason. A WAM's
code runs in the page: load only plugins you trust.

## Components outside Studio

The component runtime is two entries (DEC-174). `@webmusic/bridge/component`
holds components as data: it touches no DOM and reaches no Element or UI Kit
module, so a build script, a server or an editor's document model can use it.

| Export | Role |
|---|---|
| `createComponentPlugins(options)` | Every plugin a component may use: Bridge players and effects (the score player with its `source` outlet), `mc.` effects, Kernel modules, sampler and MIDI modules, the official components, WAMs when configured, and `extra` |
| `OFFICIAL_COMPONENTS`, `ComponentManifest`, `projectManifest` | The [component manifests](#component-manifest) of the official components a graph can hold, and a graph-authored component's derived ports; a manifest names its Element by tag and registers nothing |
| `ComponentSurfaces`, `SurfaceSlot` | One project plugin per manifest, and the slots the Elements borrow from |
| `readComponentProject` | A component's project from untrusted data, one saved by `0.4.0` in today's form; `COMPONENT_PLUGIN_VERSION` is the version of that form |
| `resolveComponentAsset` | MIDI and MusicXML as a Score, audio files as an AudioClip, by URI |
| `componentModuleSource`, `componentPageSource`, `componentResources` | Exported code: a module defining the element, a standalone page, and what either needs beyond the packages |
| `componentStandalonePageSource`, `componentStandaloneModuleSource` | A component complete in one file (DEC-095): the runtime, the project, embedded assets and processors |
| `componentAssetDataUri`, `componentAssetMediaType`, `embeddedProcessorPlugin` | An asset as a `data:` URI typed by its file name; a processor plugin from worklet text |
| `controlKindOf`, `controlSize`, `componentContents`, `componentFrame`, `componentStage` | Which control a module shows and its natural size, what a level shows, and the frame and stage round it, computed with no page (DEC-175) |
| `keepComponentSessionPreloaded` | A host's own runtime preloading its Session as members join |
| `componentRules`, `withComponentRules`, `ownRules`, `withOwnRules`, `withStyleRule` | The rules a theme and a box keep, read and written unchecked (DEC-101, DEC-175) |

`@webmusic/bridge/component/element` puts a component on a page. It uses the
UI Kit and the families' Elements, so it needs `@webmusic/ui` installed:

| Export | Role |
|---|---|
| `mountComponent(host, project, options)` | Run a project and show its presentation, with no transport or room of its own round it (DEC-098) |
| `defineComponentElement(tag, project, options)` | A custom element that mounts the project in its shadow root while connected |
| `createComponentWam(project, options)` | The component as a Web Audio Module (DEC-100) |
| `defineManifestElement`, `defineComponentElements` | Register the Element a manifest names by its tag, or every official component's |
| `createComponentElement`, `bindComponentElement`, `fitComponentElement`, `bindBufferView` | A component's Element made, bound and fitted to its box from its manifest (DEC-080); a shared buffer in a clip view |
| `settableAttributes`, `componentSettings`, `applyComponentStyle` | Which of a box's settings its Element takes, read from the attributes it observes, and a style written on an element |
| `mountModuleControl` | The UI Kit control of an interface module, filling its host |

A mounted component shows the modules placed in the project's presentation,
or every official component and interface object at its editing position when
nothing is placed. Copies of a poly's voices are not shown. The first pointer
or key in the component resumes its AudioContext and opens the microphone of its
project, which mounting never does.

An exported module imports `@webmusic/bridge/component/element`, so a project
that installs the five packages can import it and write the element. An exported
page imports the published entry from jsDelivr's ESM build, so every package
loads once from the same URLs; it works only once the version it names is
published. Plugins outside the standard set (DSP processors such as Studio's
reference synth) are listed in the code as resources to supply through
`extra`; assets keep their URIs relative to the page.

Under [DEC-095](../DECISIONS.md#dec-095--the-packages-are-what-a-component-runs-on-editors-are-tools-built-on-them)
a component exported from an editor must run as it is. A complete export is
one HTML page or one JavaScript module that carries
`@webmusic/bridge/component/global` — `/component` and `/component/element`
as the `WebMusicComponent` browser bundle with the five packages inside — the project, the assets the
exporter embeds as `data:` URIs and the DSP processors it embeds as worklet
text. The project keeps its own asset URIs; the bytes reach the element
through `embedded`, an option of `mountComponent`. It installs nothing, loads nothing it does not carry, and does not
depend on a published version. What the file does not hold is listed in it:
assets left as URIs and plugins nobody supplied. The exporter decides what to
embed; a large recording is better served beside the page. Optional engines
and SoundFont playback stay outside the bundle and are imported by name only
when used.

## Component manifest

Status: implemented in Bridge `/component` under
[DEC-081](../DECISIONS.md#dec-081--a-layer-is-a-contract-a-component-in-a-graph-is-an-object)
and DEC-084 and used by Studio: the manifests, the official components placed
through them, the players and desks that borrow a graph's Session, and the
split `buffer`. An app places the same components (DEC-092, DEC-093).
[STATUS](../STATUS.md), LAYER-01, lists what is open.

A component can be placed in a graph, where it is a box with ports. A
component built in Studio is a `component` object whose ports follow its edge
objects ([Organization](ORGANIZATION.md#nested-components));
`projectManifest(project, contextId?)` derives the same ports, `in<n>` and
`out<n>` by family, and lists the parameters the project publishes
([Parameters](PARAMETERS.md#published-parameters)) and its assets. An official component is
placed by its `ComponentManifest`, declared in Bridge `/component` beside the
Elements it names — the only layer that may import both domains and the UI
Kit:

| Part | Declares |
|---|---|
| `name`, `summary`, `tag`, `plugin` | The box's name, its Element and its project plugin |
| `ports` | Each port's ID, family and direction, and the Element member that carries it |
| `parameters` | The box's arguments by position: config key, kind, fallback, range, and the attribute it is written to or the shared buffer it names |
| `params` | The parameters it publishes (DEC-100): each a name, range, unit and starting value, bound to an attribute the manifest marks as live or to a parameter of the `ParamSurface` the Element's `module` holds. The box's module holds a handle for each; nothing else is a parameter ([Parameters](PARAMETERS.md#official-components)) |
| `asset` | For a player: the project asset role its box loads (a Score or an AudioClip) and the Element property it is given to |
| `attributes`, `locked` | Attributes the Element starts with in a graph, which a setting may replace; and those a setting never writes |
| `width`, `fit` | Its natural width, and how it follows a resized box in place of the fit its Element declares as `hostFit` (DEC-094): a height token measured against a part, or its `height` attribute. Only `keys` gives one, for the piano layout its box is held to. A box too small for a component shows it scaled down (DEC-099) |
| `scrolls` | Set when the Element shows music longer or wider than itself and scrolls it inside its own frame (DEC-099): `roll`, `lanes`, `sheet`, `view` and `clip`. Every other component shows all of itself in its box and nothing in it scrolls |
| `edits` | Set to `score` when the Element edits a Score through `.editor` and `editable`: its box is lent the document of the box its `source` cord comes from (DEC-086) |

A port is carried by a public member the Element already has. An audio input
is connected to an `AnalyserNode` that the host hands to `analyser`. A source
input hands the upstream module to `inputModule` (DEC-063). A note output
forwards the note port of the Element's `module`. `inputModule` names a player
or source module, not an audio signal, so an audio cord is never handed to it.
A value that is not a port — the clip view's buffer name — is a parameter the
host binds.

A player or desk plays inside the graph (DEC-084). Its audio output is bound
through `context`: the box lends the Element, on the box itself, a module
context with the graph's audio environment, Session and registry whose
default destination is the box's output bus, so a player's engine joins the
graph's Session and its own transport commands it. A `playbar` box is that
Session's transport alone (DEC-098): `mountComponent` draws none, so a
component that is played by hand places one, a `player` or a `track`. A desk's audio inputs are
bound through `admit`: each is one numbered channel, admitted through the
Element's `module`. A player's `source` output carries its own `module` to a
companion's `inputModule`. A host binds such an Element on its box before the
box is shown, and removes it before releasing the binding, so it never starts
a Session of its own. The host owns the graph's Session and preloads it as
members join (`keepComponentSessionPreloaded`, DEC-069). A note input is bound
through `inputModule`: the Element is handed a module whose `notes` output
repeats the notes cabled to the box, and whose `source` port publishes the
notes held as a Score playback source with no score and no position
(DEC-107), so an Element that follows a player shows them the same way. A box
that takes a source and notes through `inputModule` follows the source while a
cord brings one, the notes while a note cord reaches it, and nothing with no
cord, as a box with a source input alone does; a note input may name `attributes`
the Element has while its notes are what it follows, and a setting for one
of them waits until then. A panel's source input is bound through
`moduleTarget`: the upstream module, or explicit `null` without a cord. One
generic project plugin per manifest makes the ports, and one
generic binding connects the Element; nothing branches on which component it
is.

| Box | Element | Ports | Fit |
|---|---|---|---|
| `keys` | `<score-note-input>` | `notes` note out, from `module` | `--wm-note-height` |
| `pads` | `<score-note-input layout="grid">`, its `map` thirty pads a semitone apart from C2 | `notes` note out, from `module` | none |
| `chordpad` | `<score-note-input layout="chords">` | `notes` note out, from `module` | none |
| `roll` | `<score-grid>` | `source` source in, to `inputModule` | `height` |
| `lanes` | `<score-view type="waterfall">`, `lanes` of them (1–16, default 4) | `source` source in, to `inputModule` | `height` |
| `scope` | `<audio-oscilloscope>` | `input` audio in, to `analyser` | `height` |
| `meter` | `<audio-meter>` | `input` audio in, to `analyser`; `level` message out | `height` |
| `spectrum` | `<audio-spectrum>` | `input` audio in, to `analyser`; `pitch` and `bands` message out | `height` |
| `level` | `<audio-level>` | `input` audio in, to `analyser`; `level` message out | `height` |
| `clip` | `<audio-clip>` | — (its optional `buffer` parameter names a shared buffer; unnamed, it binds nothing) | `height`, measured |
| `sheet` | `<score-sheet>`, `layout="flow"` | `source` source in, to `inputModule` | `height` |
| `view` | `<score-view>`; `type` staff, piano-roll, waterfall or tab | `source` source in, to `inputModule` | `height` |
| `pitch` | `<score-pitch>`; `type` keyboard, staff or fretboard | `source` source in and `notes` note in, both to `inputModule` | none |
| `played` | `<score-live>`; `type` piano-roll or waterfall | `source` source in and `notes` note in, both to `inputModule` | `height` |
| `chords` | `<score-chord>`; `type`; `mode="live"` while it follows notes | `source` source in and `notes` note in, both to `inputModule`; `chord` message out | `height` |
| `intervals` | `<score-interval>`; `type` | `source` source in, to `inputModule` | `height` |
| `rhythm` | `<score-rhythm>`; `type` | `source` source in, to `inputModule` | `height` |
| `degrees` | `<score-scale>`; `type`, `scale`, then `tonic` | `source` source in, to `inputModule` | `height` |
| `transients` | `<audio-transient>` | `input` audio in, to `analyser`; `onset` message out | `height` |
| `live` | `<audio-live>`; `type` waveform, spectrogram or pitch | `input` audio in, to `analyser` | `height` |
| `player` | `<score-player>`, `controls="show"`; asset `source`, a Score | `output` audio out, through `context`; `source` source out, from `module`; `scored` note out | none |
| `playbar` | `<score-player session="conduct">`, `controls="show"`: the graph's transport | — | none |
| `track` | `<audio-player>`, `controls="show"`; asset `source`, an AudioClip | `output` audio out, through `context`; `source` source out, from `module` | none |
| `rack` | `<score-rack-control>` | `in1`–`in<n>` audio in, admitted as channels 1–n, for `inputs` n (1–16, default 4; DEC-094); `output` audio out, through `context` | none |
| `mixer` | `<audio-mixer>` | `in1`–`in<n>` audio in, admitted as channels 1–n, for `inputs` n (1–16, default 4; DEC-094); `output` audio out, through `context` | none |
| `recorder` | `<score-recorder>` | `notes` note in, to `inputModule`; `output` audio out, through `context` | none |
| `panel` | `<score-synth-panel>`, `sections="sound,envelope,effects"` | `target` source in, to `moduleTarget` | none |
| `wave` | `<audio-view>`; its `buffer` parameter names a shared buffer shown read-only; `type` waveform, spectrogram (computed by the host) or pitch (tracked by the Element) | `source` source in, to `inputModule` | `height` |
| `take` | `<audio-recorder>`; its `buffer` parameter names the shared buffer each take is written to; lent the graph's context | `player` source in, to `player` | none |
| `playlist` | `<audio-playlist>`; asset roles `entry1`, `entry2`, … as its entries | `player` source in, to `player`; `output` audio out, through `context` | none |
| `eq` | `<score-synth-panel mode="insert">`; `effects`, a comma-separated list of Score effect types, before its EQ | `input` and `output` audio, through `insert` | none |
| `effect` | `<score-effect>`; `type` | `target` source in, to `moduleTarget`: one insert on that player | none |
| `audio-effect` | `<audio-effect>`; `type` | `target` source in, to `moduleTarget`: one insert on that track | none |
| `audio-panel` | `<audio-panel>`: the track's parameters and each insert's | `target` source in, to `moduleTarget` | none |
| `mic` | `<audio-microphone>`; lent the graph's context | `output` audio out, through `source`: the Element's module's port sent into a bus with no default route | none |
| `metronome` | `<score-metronome>`; lent the graph's context and its musical time | `output` audio out, through `context` | none |
| `part` | `<score-rack-part>` inside a `<score-rack-control>` of its own; `sound`; asset `source`, a Score | `output` audio out, through `context`; `source` source out, from `module` | none |
| `arrange` | `<arrangement-view>`; asset roles `media1`, `media2`, … as what its regions play; keeps its sequence with the box | `output` audio out, through `context`; with `outputs` n (1–16), `track1`–`track<n>` in its place, through `source` | none |

`level` is the first component outside the five view objects of DEC-078 and
was added with its manifest alone; the nine after `clip` were added the same
way. A `word` parameter may list its `choices`, and a box naming another is an
error that keeps the fallback. Every one of them draws its surface
before a cord brings its data (DEC-082). The four players and desks after
them borrow the graph's Session (DEC-084); Studio places them with Arabesque
No. 1 as their asset. `recorder` and `panel` were added with their manifests
and one binding each. `wave`, `take` and `playlist` complete the set: every
Component with an interface of its own is placed. A companion of an audio
player (`take`, `playlist`) has a source input bound through `player`: the
host hands it the Element of the box its cord comes from, and an explicit
link to no player without a cord, so it never plays by itself outside the
graph. A playlist plays into its own box, on the graph's AudioContext. A
parameter that names a shared buffer says how the Element uses it: `true`
edits it, `'clip'` shows it read-only, `'take'` writes each recorded take to
it. A manifest's `scope` lends the context to an Element with no audio output.
An Audio view's source input is bound through `inputModule`, as a Score
view's is (DEC-094): the view follows the Element that owns the module its
cord carries; `spectrogram` has the host compute the view's spectrogram from
the clip it shows (`resolvedClip`). Audio ports bound through `insert` put the Element's
`input` and `output` between the box's ends, with the graph's `context`.
The effect and rack-part declarations
are placed too (DEC-089): an effect is one insert on the player its cord comes
from, and a part sits in a desk of its own, named by the manifest's
`container`. A manifest's word parameter may be a comma-separated `list`, and
its `configure` sets Element properties a config describes. Every Component of
the packages is now placed.

One Element may be more than one box, each held to one use of it by `locked`
attributes: `playbar` beside `player`, `eq` beside `panel`, and under DEC-107
`pads` and `chordpad` beside `keys`, so every layout of the note input is
placed. A grid plays only the cells its `map` names, so the manifest gives
`pads` all thirty; a setting may give another. Neither has a height of its
own to follow a box with: each keeps its height, and a box too small shows it
scaled down. `pitch` and `chords` take notes as well as a source (DEC-107),
through the binding above, so what a `keys`, `pads` or `chordpad` box plays
is shown without a player between them; a `chords` box names the chord held
for as long as notes are what it follows.

DEC-108 places three more (DEC-111 withdrew its fourth, `render`: rendering a
score is Score's API `renderScoreToBuffer`, a computation that runs once). A
port bound through `source` is audio out of a source: the host sends the port
of that name on the Element's `module` into the box's bus whenever the Element
has a module — the microphone while it is open — and the bus has no default
route, so `mic` reaches only its cords. `metronome` needs
nothing new: the context its box lends carries the graph's `MUSICAL_TIME`, whose
`setTempo` makes a tempo tapped into it the project's.

**The listing.** `componentPorts(record)` reads any placed component's ports:
an official one's from its manifest, a graph-authored one's from the channel
kinds its config lists (DEC-093). The studio site keeps one listing of
components (DEC-081 rule 6, DEC-089): the official components from these manifests and the user's
component files. Studio's Component Library and Library both read it; a file
placed from it is followed by reference in Studio. A component made of objects
reaches every port family through its edge objects (see
[Organization](ORGANIZATION.md#nested-components)). Compatibility: the five keep their
`webmusic.surface.*` plugin IDs and configs, and what changed in the saved form
of a component since `0.4.0` is read by `readComponentProject`
([Styling](STYLING.md#compatibility)), so saved projects and exported
components keep every box. The kind-based functions of DEC-078 and DEC-080
(`createViewElement`, `bindViewElement`, `fitViewElement`, `viewWidth`,
`SurfaceKind`) gave way to the manifest-based ones before `0.4.0` published
the entry.

### Component settings

Status: implemented in Bridge `/component` under DEC-085 and used by Studio's
Inspector.

A component in a graph is set as it is on a page: by the attributes its
Element documents and the tokens it reads. Its module's config holds them in
two records, `attributes` (attribute name to value) and `style` (custom
property to value), beside the keys its box arguments write:

```json
{"low": 48, "high": 71, "attributes": {"keyboard": ""}, "style": {"--wm-note-height": "96px"}}
```

`componentSettings(manifest, config)` reads the ones that may be applied, and
`configureComponentElement` writes them to the Element, in Studio and in an
exported component alike. A project file may come from anyone, so the Bridge
decides what is written, not the file:

| Setting | Written when | Never written |
|---|---|---|
| An attribute | The Element observes it (`settableAttributes(manifest)`) | Graph-owned names (`GRAPH_ATTRIBUTES`: sources, connections, identity); a box argument's attribute; a name in the manifest's `locked`; an attribute the manifest marks as a published parameter, whose value is the parameter's (DEC-100); anything the Element does not observe, such as an event handler |
| A custom property | Its name starts with `--wm-` and its value loads nothing (`isStyleSetting`) | Other properties; a value with `url()`, an image function or a declaration separator |

A setting replaces an attribute the manifest gives the Element, and removing
the setting gives it back. While a resized box sizes the Element (DEC-080) a
setting for the height the fit writes waits, and returns with the natural
size. A setting never lends what the host does not: `editable="false"` turns
off a clip view's editing, and nothing turns on editing a host did not allow.
`keys` locks `layout` and `routing`. A `roll` or `sheet` is editable where its
author turns `editable` on ([below](#editing-a-score-from-a-view)).

A host that lets an author edit settings lists `settableAttributes(manifest)`
and describes each from the Element's own reference;
`withComponentSetting(config, kind, name, value)` writes or removes one.
Interface objects have no settings of this kind.

| ID | Scenario |
|---|---|
| SET-A1 | A config's unknown, graph-owned, argument-bound and locked attributes, and unsafe or non-`--wm-` properties, are not written to the Element |
| SET-A2 | A setting is written over the manifest's attribute and the manifest's value returns when the setting is removed |
| SET-A3 | A height setting waits while a resized box sizes the Element and returns at the natural size |
| SET-A4 | An exported component has the settings its project holds |
| SET-A5 | In Studio a setting made in the Inspector changes the box at once and is there when the component is reopened |

Bridge tests cover SET-A1–A4; SET-A5 is checked in Studio.

### Editing a score from a view

Status: implemented in Bridge `/component` and Score Play under DEC-086.

A `roll` or `sheet` follows the box its `source` cord comes from. With its
`editable` setting on it also edits what that box plays:

| Step | Who | What happens |
|---|---|---|
| The view asks | The view's binding, when its `editable` attribute is on | It calls its slot's `lender`, which the `source` cord offers |
| The score becomes a document | `ComponentSurfaces.document(id)` | One `ScoreEditor` is made from the source's score, the first time only, and kept |
| The source plays it | The `score` object's plugin, or a `player` component's binding | `setDocumentSource(editor)`, or the Element's `.editor` in place of `.score` |
| The view edits it | The Element | `.editor` is the document; its toolbar and gestures commit to it |
| An edit is applied | The player, through its Session member | The Session pauses, keeps its position and takes the new timeline; play is pressed again |

A manifest says `edits: 'score'` for an Element that edits through `.editor`
and `editable`. Every view cabled to one source shows the same document;
only those with `editable` on borrow it. Turning the setting off returns the
editor and the view follows the source as before; the source keeps playing
what was edited. The document belongs to the host's `ComponentSurfaces` and
lasts as long as its box is in the graph: a rebuilt graph plays it at once.
The view's own history undoes its edits, and the edited score is
[saved with its box](#saving-an-edited-score).

| ID | Scenario |
|---|---|
| EDIT-G1 | The first editing view makes one document for its source, and later views and rebuilds get the same one |
| EDIT-G2 | A `score` object plays the document its roll edits; a second roll without `editable` borrows none and follows the same source |
| EDIT-G3 | A `player` component is given the document in place of its score |
| EDIT-G4 | Turning `editable` on and off lends and returns the document without a new binding |
| EDIT-G5 | An edit while the graph plays pauses it at its position, and the next play is the edited music |

Bridge tests cover EDIT-G1–G4, a Score test the Session side of G5, and the
private runner's check O3 hearing it.

### Saving an edited score

Status: implemented in Bridge `/component` under DEC-087.

A component is one project document, so an edited score is saved inside it:
in the config of the box that plays it, under `document`.

```json
{"format": "webmusic.score+json", "encoding": "gzip+base64", "data": ["H4sIAAAA…", "…"]}
```

| Step | Who | What happens |
|---|---|---|
| An edit is committed | `ComponentSurfaces`, listening to the document | The Score's JSON is gzipped and written as base64 text, off the call, one edit at a time |
| The project is exported | The box's `exportConfig` | `withDocument` adds `document` to the config; a document that is still its asset adds nothing |
| The host saves | The host, told by `subscribe` | It exports the project as it does for any change; `settled()` or `ComponentHandle.save()` waits for the newest edit |
| The project is loaded | The box's plugin, before it makes the box | `revive` decodes `document` and starts the box with that document |
| The box plays | As under DEC-086 | The saved score, with or without a view that edits |

The asset is never written: it stays the original, and `revert(id)` gives it
back by replacing the document with a new one made from it. A document goes
when its box does. Each module of a box calls `enter(id)` and the function it
returns, so a rebuild keeps the document and a deleted box takes it along; a
host that shows another project in the same surfaces disposes the boxes it
shows first, or calls `forget()`.

A project file may come from anyone. The text may hold 1 000 000 characters
and inflate to 24 MB, both checked before the work is done, and the Score is
validated as it is read. A box whose saved score cannot be read stays
unresolved and keeps its config.

`documentState(id)` is `original`, `edited`, or `unsaved` for an edited score
that cannot be saved: one too large for a project, or a platform without
compression streams.

| ID | Scenario |
|---|---|
| SAVE-S1 | A score encodes to text the project schema accepts and decodes to the same notes and IDs |
| SAVE-S2 | An edit puts `document` in the box's config; undoing it in the view takes it out |
| SAVE-S3 | A project mounted again plays the saved score in a `score` object and in a `player`, with no view editing |
| SAVE-S4 | A saved score or arrangement that cannot be read leaves its box unresolved with its config |
| SAVE-S5 | `revert` gives the asset back in place; a deleted box takes its document with it |
| SAVE-S6 | A document never edited gives way to a saved score; an edited one stays |
| SAVE-S7 | An edited score is heard after the component is closed and opened again |

Bridge tests cover SAVE-S1–S6; SAVE-S7 is the private runner's check O4 and
Studio's own reload.

**Buffers.** `buffer` is an object with no interface (DEC-081 rule 7). Its
waveform is `clip name`, bound to the buffer by name; with `editableBuffers`
in `mountComponent`, and always in Studio, an edit is rendered and written
back to the store. `readComponentProject` gives a buffer that an older project
placed in its presentation a `clip` beside it on the canvas and in its place
in the presentation; `mountComponent` and Studio's file reader read with it,
and a second run changes nothing. A buffer that was not presented gets no clip.

**Apps.** An app is a project whose boxes are all components, mounted and
exported through `mountComponent`. A companion is cabled from its player's
`module` to its own `inputModule` instead of being nested in the player's
markup. The players, desks and companions the Library offers now have
manifests, and a placed player joins the graph's Session (DEC-084). Under
DEC-091 an app is assembled in the same editor a component is: the App page
places nothing but components, takes them from the Library — whose page for
a component adds it with the settings it was shown with — cables a
companion to the app's one player and a listener to its one sound source,
and runs the result as the exported element. Under DEC-092 the app is
designed as a web page instead of a graph: boxes lay out text, images and
components, the tree is the project's `layout.page`, and a component's
connections are chosen in its inspector. `mountComponent` takes `place` for
such a host: it then draws no frame or stage, puts each shown
box's Element in the element `place(record)` returns, shows nothing for a
box given none, and writes the theme on the host; the exported app is its
page as HTML and one call with `place`. The Library's own pages still
demonstrate one element at a time as nested markup.

| ID | Scenario |
|---|---|
| LAYER-A1 | A manifest derived from edge objects matches the `component` object's ports |
| LAYER-A2 | The five view objects are placed, bound and fitted through their manifests, with no branch on their kind |
| LAYER-A3 | An official Component outside the five is placed in a graph by adding only its manifest |
| LAYER-A4 | A project saved with `webmusic.surface.*` records loads and runs, each box as it was set |
| LAYER-A5 | A project whose boxes are all components runs through `mountComponent` on one Session |
| LAYER-A6 | A `buffer` box shows nothing; a clip view bound to its name shows and edits it; a project with a presented `buffer` migrates to that pair |
| LAYER-A7 | A Library app of a player and its companions, cabled through `module` and `inputModule`, behaves as their nested markup did and exports as one component |
| LAYER-A8 | Every layout of the note input is a box that plays into the graph: `keys`, `pads` and `chordpad` |
| LAYER-A9 | Notes cabled to a `pitch` box are shown and a `chords` box names the chord held, with no player between; with a source cabled as well the box follows the source |
| LAYER-A10 | A `mic` box is heard by what it is cabled to and by nothing else; a `metronome` box clicks on the graph's beats and a tempo tapped into it is saved with the project; and an `audio-panel` box shows the inserts of the track cabled to it |

Bridge tests cover LAYER-A1–A6 and A8–A10, and hand a player's `module` to the
companion cabled to it; the private runner's check O1 covers A3 and A6 in the
browser. A7 is not shown yet: it needs the Library's project-based apps
([STATUS](../STATUS.md) LAYER-01).

### Component theme

Status: implemented in Kernel, Bridge `/component`, Studio and the Library
under DEC-088.

A component is styled at three depths, the nearest winning as CSS has it:

| Where | Kept in | Written on |
|---|---|---|
| One box: an official component | Its config's `style` (DEC-085) | The Element |
| One box: an interface object | Its config's `style` | The box that holds its control |
| The whole component | The project's `layout.style` | The root `mountComponent` makes, or `:host` of a defined element |
| The whole app | The page that holds the components | The app's root, as one `:root` rule in the Library's code |

Each is a record of custom properties. Only names under `--wm-` with values
that load nothing are written (`isStyleSetting`), whoever wrote the project.
`THEME_TOKENS` lists the shared roles of the
[visual design](VISUAL-DESIGN.md#palette), the ones every display part falls
back to: the UI Kit's own list, which the Bridge passes on (DEC-094); a theme may also hold a part's own token, which then applies to
every such part in the component.

Beside its tokens each depth keeps **style rules** (DEC-101), which set
declared properties of one named part in one state: a box in its config's
`rules`, a component in the project's `layout.rules`. `mountComponent`
compiles them to `:where([part~="…"])` selectors and adopts them after every
stylesheet of what it holds — scoped to the component and to each box in the
root the component is in, and unscoped inside the shadow root of an Element
that has one. The theme's come first and each box's own after them, so a
box's rule wins over the theme's and a page's selector over both. The frame
is itself a contract: `component-root`, `component-stage`, `component-box`
and `component-nested`. [Styling](STYLING.md) owns what a rule may name and
set; `ComponentHandle.restyle(project)` shows a changed style in place.

A control may also be drawn with a **skin** (DEC-101): a box keeps one in its
config's `skin`, a component one for a kind of control in the project's
`layout.skins`, and a box's own wins. A skin's pictures, a rule's
`asset(<id>)` and the faces of the theme's `layout.fonts` are project assets
named by ID: `mountComponent` resolves only declared images and fonts,
through the host's `resolveAsset`, the bytes an exported file carries in
`embedded`, or the asset's address, and releases what it made when the
component is destroyed. A font goes by a name of the component's own on the
page, so no text of the page that holds the component is drawn with it. A
component that inherits its style is drawn with no skin and loads no font.

A theme at `:host` is the lowest declaration: a rule the page writes for the
element wins over it, and a value set only on an ancestor does not. A page or
an app that restyles a themed component sets its tokens on the component's
element.

**Whose style is shown** is chosen, not fixed (DEC-090). Each part shows its
`own` style or `inherit`s:

| Part | The choice | While it inherits |
|---|---|---|
| A box | `styling: 'inherit'` in its config | Its own `style` and `rules` are not written, nor a colour an attribute gives (`color`, `…-color`; DEC-094); it takes the component's theme. Its other attributes stay |
| A component | `styling="inherit"` on its element, `styling` in `mountComponent`'s options, or `ComponentHandle.setStyling` | Neither its theme, its rules nor any box's own style or rules is written; it takes what the page or app sets |

`own` is the absence of the key. The style set aside stays in the project,
so choosing `own` again brings it back, and a component that inherits saves
its own theme and styles as they were. The change is made in place.

| ID | Scenario |
|---|---|
| THEME-A1 | Every listed role takes its fallback as a setting |
| THEME-A2 | A theme is read from `layout.style`, written one token at a time and removed when empty |
| THEME-A3 | A mounted component carries its theme on its root; a defined element at `:host` |
| THEME-A4 | An interface object carries its own style on its box, over the theme |
| THEME-A5 | A value that loads something is in neither a theme nor a style as applied |
| THEME-A6 | One theme restyles every component and control of a component, and of an app |
| THEME-A7 | A box that inherits shows the theme and keeps its own style in its record |
| THEME-A8 | A component that inherits shows neither its theme nor its boxes' styles, takes them back in place, and saves them either way |

Kernel and Bridge tests cover THEME-A1–A5, A7 and A8; A6 is the private
runner's check O5.

## Studio

Studio builds on these:

- **Probes and watchpoints:** a probe on a selected cord shows its last value or level at the cord.
- **Illustration mode:** replays deliveries on the cords of the open view, one every 320 ms, with their nesting depth.
- **Console and REPL:** the Output panel's console takes REPL input with `patch.add`, `connect`, `retype`, `remove`, `send`, `objects`, `cords`, `move`, `select`, `undo`, `redo`, `tempo`, `play`, `stop` and `print`. Every call is an ordinary, undoable command.
- **Editing js objects:** a js object's code is edited in the inspector.
- **WAM objects:** `wam url` objects need the SDK installed.
- **Export card:** writes the module and the page.
- **Library:** holds several component files in the browser, templates that use Arabesque No. 1, user templates and snippets of objects.

## Ownership

| Resource | Created by | Released by |
|---|---|---|
| Observation taps | The runtime, per cord | The cord's lease |
| Signal probe analyser | `probeSignal` | The probe's `release` or the runtime's disposal |
| Clock hold | `MessageDebugger` on a break | `continue`, or the debugger's `dispose` |
| Script Worker and Blob URL | `ScriptSandbox` | `terminate` (the `js` object's disposal) |
| WAM instance and node | `wamPlugin` | The module's disposal (`destroy`) |
| Component runtime, elements, bindings | `mountComponent` | `destroy`, or the element's disconnection |

## Acceptance

| ID | Scenario |
|---|---|
| DEVX-A1 | Observers see each delivery before the receiver, in order and depth, and delivery is unchanged |
| DEVX-A2 | A signal probe follows its endpoint across rebuilds and disconnects when it goes |
| DEVX-A3 | A break holds timed objects at the hit; step delivers one event; continue resumes without a burst |
| DEVX-A4 | A js object answers by selector, sends from its outlets, and a stuck script leaves the page responsive |
| DEVX-A5 | REPL input keeps its declarations and returns values; host calls are undoable commands |
| DEVX-A6 | A WAM exposes ports, parameters, notes and state; a failed load leaves it unresolved |
| DEVX-A7 | An exported component runs as its element with the packages alone, shows its presentation and rebuilds when re-added |
| DEVX-A8 | A standalone page loads the published packages once and runs the component |

Automated tests cover DEVX-A1–A7 against fakes and jsdom; the private
runner's M1–M3 and the owner's checks cover the browser. DEVX-A8 waits for a
published release; a WAM is unverified until a host installs the SDK.
