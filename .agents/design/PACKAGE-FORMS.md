# Package forms: what a graph places, as Headless classes and API

Status: accepted contract
([DEC-097](../DECISIONS.md#dec-097--the-packages-hold-modules-as-headless-classes-and-api-an-object-is-studios-name-for-a-module-in-a-graph)),
delivered in the five packages on 2026-11-24. [STATUS](../STATUS.md) FORM-01
records what remains, and the
[dated plan](../plans/2026-11-23-modules-in-package-forms.md) the sequence
that was followed. The [Kernel reference](../../doc/src/content/docs/kernel/api/index.mdx)
and the Headless inventories of
[Score](../../doc/src/content/docs/score/headless/index.mdx) and
[Audio](../../doc/src/content/docs/audio/headless/index.mdx) lead to the exact
members of the classes; the API pages of the families own the functions.

## User task and boundary

Two people use the same behavior. A developer writes code against the packages
and never opens a graph editor. A Studio user places boxes and cables them.
Both must get the same thing from the same public code, and a component the
Studio user builds must run in a web project that installs only the packages
([Product](../PRODUCT.md#objects-components-and-apps)).

This contract covers everything a graph places that is not a Component:
message operators, timers, values with a control, device and network input,
voices, nesting, sequences, MIDI devices, buffers and instruments. It does not
change Components, their manifests, the message port family, the project
schema's routes and contexts, or DSP processors, which already have a
definition, a Headless module and a restore registration (DEC-073).

## Three forms and one test

A package exports Components, Headless classes and API (functions, data and
types), with UI Kit presenters beside them. There is no fourth form.

A member belongs in a package only if a developer writing code, with no graph
editor, has a use for it. A member that exists only so that a graph has a box
for it does not pass; either it is given a form that does, or the box is
expressed with members that already pass.

## What a graph places

A box in a graph is a module: a Headless instance with typed ports
([Modular composition](MODULAR-COMPOSITION.md)). It takes one of three shapes.

| Shape | Use it for | In code | In a graph |
| --- | --- | --- | --- |
| Headless class | Behavior with time, state, resources or a lifetime | Constructed with typed options; used through its members and its ports | One module |
| API function | A pure computation on values | Called with values | The function behind the one Headless adapter that gives a function ports |
| Headless value with a presenter | A box that shows a control | A value a program reads, writes and observes | One module, with a UI Kit `/controls` presenter bound to it |

For a timer, a computation and an instrument:

```ts
// Headless class: a developer constructs it and reads its ticks.
const metro = new Metro({interval: '4n', context});
metro.outputs.ticks.subscribe((message) => { /* a bang with its exact time */ });
metro.start();

// API function: called on values.
const cutoff = scale(0.5, {inLow: 0, inHigh: 1, outLow: 200, outHigh: 4000});

// The same function as a module with ports.
const module = functionModule(scale, {options: {inLow: 0, inHigh: 1, outLow: 200, outHigh: 4000}, context});

// An instrument: any Score Sound with a note input and an audio output.
const voice = new SoundModule(Sound.wavetable({real: [0, 1, 0.5]}), {context});
voice.notes; voice.getPort('output');
```

Kernel's classes share one base, `GraphModule`: an ID, a module type, ports,
`activate()`, `exportOptions()` and a repeatable `dispose()`. A module's
message ports are on `inputs` and `outputs` by ID; ports of other families are
members or, for audio outputs, `getPort`.

Every Headless class here follows the existing module rules: it declares who
creates, borrows and releases its context, clock, Session and ports; it joins a
Session only through the context it is given; and it passes Kernel's
`checkModuleConformance`.

## Saving and restoring

A project stores a module as a module type and structured options.

```json
{"id": "tick", "contextId": "root", "plugin": {"id": "webmusic.metro", "version": "1.0.0"},
 "config": {"interval": "4n", "running": true}}
```

- `config` holds the options the class or function takes, by name and type,
  and the state the module exports. It holds no argument text: a restore
  registration leaves a record that carries one unresolved, with a reason
  that says so (`assertStructuredOptions`).
- What is saved is what was authored and what the module keeps: a metronome's
  interval and whether it runs, a counter's next value, a toggle's value. An
  operand an input merely stored for the next output — a delay's time set
  through its `time` input, a `scale` bound — is not saved, so a host that
  shows a module's options as text shows what its author typed.
- A host may keep keys of its own beside a module's options, such as a
  control's style; an export keeps them.
- Each package registers how its own modules are restored, as project plugin
  factories it exports as API. Bridge assembles the standard set from those
  registrations and adds what needs both domains.
- A module type identifier names the module: `webmusic.metro`. It carries no
  layer word.
- Restoring a project reaches only public entries, so `mountComponent`,
  `defineComponentElement` and the exported forms of a component keep the
  contract of DEC-074, DEC-078 and DEC-095.

## What is Studio's

The object language belongs to Studio: an object's name, its typed argument
text (`metro 4n`, `scale 0. 1. 200. 4000.`), its inlet and outlet help, its
palette family and order, and its tutorial. Studio translates the text to a
module type and options when a box is made or edited, and writes the same text
back from the options when it shows the box. The packages export no list of
object names and parse no object arguments.

Messages are not part of this. They are a Kernel port family (DEC-075), and
`parseMessage` and `formatMessage` remain the API codec for a message's text,
which a program uses for a console or a message box as Studio does.

## Where modules live

A module sits in the package and capability that owns its behavior. Kernel's
`/objects` entry is retired. The first column is the word Studio's object
language uses; the packages do not know it.

| Studio's word | In the packages | Module type | Home |
| --- | --- | --- | --- |
| `select`, `route`, `trigger`, `pack`, `unpack`, `expr`, `scale`, `random`, `print` | Functions of the same names, placed through `functionModule` | `webmusic.select` … `webmusic.print` | Kernel `/message` |
| `loadbang`, `metro`, `delay`, `pipe`, `line`, `counter`, `gate`, `switch` | `LoadBang`, `Metro`, `Delay`, `Pipe`, `Line`, `Counter`, `Gate`, `Switch` | `webmusic.load-bang`, `webmusic.metro`, `webmusic.delay`, `webmusic.pipe`, `webmusic.line`, `webmusic.counter`, `webmusic.gate`, `webmusic.switch` | Kernel `/message` |
| `sig`, `ramp` | `ControlSource`, `ControlRamp` | `webmusic.control-source`, `webmusic.control-ramp` | Kernel `/message` |
| `button`, `toggle`, `message`, `multislider`, `matrix` | `Button`, `Toggle`, `MessageBox`, `ValueList`, `Matrix` | `webmusic.button`, `webmusic.toggle`, `webmusic.message-box`, `webmusic.value-list`, `webmusic.matrix` | Kernel `/message` |
| `number`, `slider`, `dial` | `NumberValue`, whose `control` option names the presenter | `webmusic.number` | Kernel `/message` |
| `menu`, `tab`, `list` | `Choice`, whose `control` option names the presenter: a menu, tabs or a list of rows (DEC-114) | `webmusic.choice` | Kernel `/message` |
| `js` | `ScriptModule` over `ScriptSandbox` | `webmusic.script` | Kernel `/message` |
| `transport`, `gamepad`, `hid`, `oscin`, `oscout` | `TransportReadout`, `GamepadSource`, `HidSource`, `OscSource`, `OscSink` | `webmusic.transport-readout`, `webmusic.gamepad`, `webmusic.hid`, `webmusic.osc-in`, `webmusic.osc-out` | Kernel `/message` |
| `makenote` | `NoteMaker` | `webmusic.note-maker` | Kernel `/module` |
| `component`, `poly`, `voice` | `NestedComponent`, `PolyComponent`, `VoiceNotes` | `webmusic.nested`, `webmusic.poly`, `webmusic.voice` | Kernel `/module` |
| `inlet`, `inlet~`, `inlet.note`, `inlet.source` and the four `outlet` forms | `InletModule` and `OutletModule`, whose `kind` option is `message`, `audio`, `note` or `source` | `webmusic.inlet`, `webmusic.outlet` | Kernel `/module` |
| `preset`, `nodes` | `PresetModule`, `NodesModule` | `webmusic.preset`, `webmusic.nodes` | Kernel `/module` |
| A word Studio chooses for a control of a parameter | `ParameterControl`, whose `control` option names the presenter ([Parameters](PARAMETERS.md#parameter-controls), DEC-100) | `webmusic.parameter-control` | Kernel `/module` |
| A word Studio chooses for an envelope of four parameters | `ParameterEnvelope`, a control of the attack, decay, sustain and release parameters of a module beside it ([Parameters](PARAMETERS.md#an-envelope-of-four-parameters), DEC-104) | `webmusic.parameter-envelope` | Kernel `/module` |
| A word Studio chooses for a modulation's depth, and one for the switch that sets it by dragging | `ModulationDepth`, a control of how far one control signal carries a parameter, and `ModulationEdit`, which chooses a source so that a drag on a control it modulates sets that depth ([Parameters](PARAMETERS.md#modulation-shown), DEC-104) | `webmusic.modulation-depth`, `webmusic.modulation-edit` | Kernel `/module` |
| A word Studio chooses for a parameter a component publishes | `PublishedParameter`, the inside end of a parameter its `NestedComponent` or `PolyComponent` declares ([Parameters](PARAMETERS.md#published-parameters), DEC-100) | `webmusic.parameter` | Kernel `/module` |
| `mc.pack`, `mc.unpack` | `ChannelPack`, `ChannelUnpack` | `webmusic.mc.pack`, `webmusic.mc.unpack` | Kernel `/module` |
| `seq` | `Sequencer` over `SequenceDocument` and `SequencePlayer` | `webmusic.sequencer` | Kernel `/sequence` |
| `notein`, `ctlin`, `midiclock`, `noteout`, `midiout`, `midiclockout` | Restore registrations of `MidiNoteSource`, `MidiControlSource`, `MidiClockSource`, `MidiNoteSink`, `MidiMessageSink`, `MidiClockSink` | `webmusic.midi-note-source` … `webmusic.midi-clock-sink` | Score `/play/headless` |
| `wavetable`, and any other instrument | `SoundModule`: any `Sound` with `notes` in and `output` out | `webmusic.sound` | Score `/play/headless` |
| `buffer`, `groove`, `record`, `adc` | `BufferModule`, `BufferPlayer`, `BufferRecorder`, `MicrophoneInput` | `webmusic.buffer`, `webmusic.buffer-player`, `webmusic.buffer-recorder`, `webmusic.microphone` | Audio `/play/headless` |
| — | The standard set: the Bridge's players, rack, bus, effect and LFO with every registration above | — | Bridge root, `createWebMusicProjectPlugins` |
| — | A saved project as an element, manifests, controls by kind (`controlKindOf`) and export | — | Bridge `/component` |

`gate` and `switch` were first planned as functions. They keep which path is
open as saved state, so they are classes.

## Ownership and lifetime

Unchanged from the modules these replace. A module borrows its context's
audio, clock and Session and never closes them. It owns its ports, timers,
subscriptions and device leases, and releases them in `dispose()`, which is
repeatable. A restore registration owns nothing the module does not: it
constructs the class from options and returns it.

## Settled choices

The owner settled these on 2026-11-24, before the first step that depended on
them.

1. **The entry for message modules** is a new Kernel `/message`, a capability
   name like `/sequence`. Modules that shape a graph or carry notes and audio
   are in `/module`, and the sequencer is in `/sequence`.
2. **Port names** are role names where a module's ports are fixed
   (`interval`, `ticks`, `value`), which a developer reads. A side whose count
   follows the options is numbered whole: `in0`, `in1`… or `out0`, `out1`….
3. **Component manifest names** — `keys`, `roll` and the rest — stay in the
   Bridge as each official component's type in a graph. They name a Component,
   not an object.
4. **The work was done** on one branch in each repository, in worktrees apart
   from the checkouts other agents share.

## Acceptance

| ID | Scenario |
| --- | --- |
| FORM-A1 | No package has an `objects` entry; the architecture check fails on an object-prefixed module type, an exported list of object names and argument-text parsing in package source |
| FORM-A2 | Every Headless class is constructed in a unit test with typed options and no project runtime, and passes `checkModuleConformance` |
| FORM-A3 | Every API function is called on plain values in a unit test, and through the function adapter in a second |
| FORM-A4 | A project with structured options is restored through public entries alone, and a component exported complete in one file plays in a browser with nothing installed |
| FORM-A5 | A record that carries argument text is refused with a readable error, and no saved project contains one |
| FORM-A6 | In Studio, typed object text makes a module with the matching options and reads back as the same text after a reopen; files saved in the earlier form open after a migration that keeps a copy |
| FORM-A7 | Each class and function is in the reference of its entry — Kernel's in the Kernel API page, Score's and Audio's in their Play API pages and Headless inventories; no public page presents a package member as an object |
| FORM-A8 | The release gates pass on the resulting commit, and the owner accepts the runner's checks on it |
