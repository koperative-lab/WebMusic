# Package forms: what a graph places, as Headless classes and API

Status: accepted contract
([DEC-097](../DECISIONS.md#dec-097--the-packages-hold-modules-as-headless-classes-and-api-an-object-is-studios-name-for-a-module-in-a-graph)),
not yet delivered. The tree still holds the earlier form — Kernel `/objects`,
argument text in `config.args`, behaviors inside plugin factories.
[STATUS](../STATUS.md) FORM-01 owns delivery, and the
[dated plan](../plans/2026-11-23-modules-in-package-forms.md) owns the
sequence. Member names in this document are targets until their step lands;
verify implemented members in source before using one in a demo or reference.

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

Target shape, for a timer, a computation and an instrument:

```ts
// Headless class: a developer constructs it and reads its ticks.
const metro = new Metro({interval: '4n', context});
metro.start();
metro.ticks.subscribe((message) => { /* a bang with its exact time */ });

// API function: called on values.
const cutoff = scale(0.5, {inLow: 0, inHigh: 1, outLow: 200, outHigh: 4000});

// The same function as a module with ports.
const module = functionModule(scale, {options: {inLow: 0, inHigh: 1, outLow: 200, outHigh: 4000}, context});

// An instrument: any Score Sound with a note input and an audio output.
const voice = new SoundModule(Sound.wavetable({real: [0, 1, 0.5]}), {context});
voice.getPort('notes'); voice.getPort('output');
```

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
  registration rejects a record that carries one.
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
`/objects` entry is retired. The homes below are the plan's starting point; its
first step fixes each member's name and options against source.

| Today | Target form | Home |
| --- | --- | --- |
| `select`, `route`, `gate`, `switch`, `trigger`, `pack`, `unpack`, `scale`, `random`, `expr`, `print` | API functions, with the one function adapter | Kernel `/message` (new) |
| `metro`, `delay`, `pipe`, `line`, `counter`, `loadbang` | Headless classes | Kernel `/message` |
| `sig`, `ramp` | Headless control sources | Kernel `/message` |
| `button`, `toggle`, `message`, `multislider`, `matrix`, and the Bridge's slider and dial | Headless values; presenters stay in UI Kit `/controls` | Kernel `/message` |
| `js` | Headless script module over `ScriptSandbox` | Kernel `/message` |
| `gamepad`, `hid`, `oscin`, `oscout`, `transport` | Headless sources, sinks and a Session readout | Kernel `/message` |
| `makenote`, `poly`, `voice`, `mc.pack`, `mc.unpack`, `preset`, `nodes` | Headless classes over `VoiceAllocator`, `PresetBank` and the note and audio ports | Kernel `/module` |
| `component`, `inlet`, `outlet` and their signal, note and source forms | Project structure: nested contexts and their boundary ports | Kernel `/module` |
| `seq` | Headless sequence module over `SequenceDocument` and `SequencePlayer` | Kernel `/sequence` |
| MIDI device objects | Restore registrations for the existing `MidiNoteSource`, `MidiNoteSink`, `MidiControlSource`, `MidiClockSource` and `MidiMessageSink` | Score `/play/headless` |
| `buffer`, `groove`, `record`, `adc` | Headless classes beside `SharedBuffers` | Audio `/play/headless` |
| The unfinished `webmusic.wavetable` plugin | `SoundModule`: any `Sound` with `notes` in and `output` out | Score `/play/headless` |
| The Bridge's standard plugin set | The packages' registrations, assembled | Bridge root |
| Bridge `/component` | Unchanged in role: a saved project as an element, manifests and export | Bridge `/component` |

## Ownership and lifetime

Unchanged from the modules these replace. A module borrows its context's
audio, clock and Session and never closes them. It owns its ports, timers,
subscriptions and device leases, and releases them in `dispose()`, which is
repeatable. A restore registration owns nothing the module does not: it
constructs the class from options and returns it.

## Open choices

These need the owner's answer before the step that depends on them.

1. **The entry for message modules.** A new Kernel `/message` entry
   (recommended: a capability name, like `/sequence`), or more members in
   `/module`.
2. **Port names.** Role names where a module's ports are fixed (`interval`,
   `ticks`) and positional names only where their number varies with options
   (`pack`, `route`) — recommended, since a developer reads them — or the
   positional `in0`/`out0` kept everywhere.
3. **Component manifest names.** `keys`, `roll` and the rest stay as each
   official component's type in a graph (recommended: they name a Component,
   not an object), or become Studio's.
4. **Where the work happens.** Separate worktrees and one branch in each
   repository (recommended while other agents edit the shared checkouts), or
   the shared checkouts.

## Acceptance

| ID | Scenario |
| --- | --- |
| FORM-A1 | No package has an `objects` entry; the architecture check fails on an object-prefixed module type, an exported list of object names and argument-text parsing in package source |
| FORM-A2 | Every Headless class is constructed in a unit test with typed options and no project runtime, and passes `checkModuleConformance` |
| FORM-A3 | Every API function is called on plain values in a unit test, and through the function adapter in a second |
| FORM-A4 | A project with structured options is restored through public entries alone, and a component exported complete in one file plays in a browser with nothing installed |
| FORM-A5 | A record that carries argument text is refused with a readable error, and no saved project contains one |
| FORM-A6 | In Studio, typed object text makes a module with the matching options and reads back as the same text after a reopen; files saved in the earlier form open after a migration that keeps a copy |
| FORM-A7 | Each Headless class has a reference page in the Headless template and each function is in its API reference; no public page presents a package member as an object |
| FORM-A8 | The release gates pass on the resulting commit, and the owner accepts the runner's checks on it |
