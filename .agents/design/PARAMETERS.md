# Parameters: one surface for every module, control, binding and plugin

Status: implemented; the owner's acceptance is open
([DEC-100](../DECISIONS.md#dec-100--a-parameter-is-a-first-class-endpoint-every-module-publishes-one-surface-and-controls-bindings-and-code-reach-it-the-same-way)).
The twelve rounds below are done and belong to
[`0.5.0`](../release/0.5.0.md).
[DEC-104](../DECISIONS.md#dec-104--a-control-shows-what-moves-its-parameter-an-envelope-is-one-curve-that-is-dragged-and-an-lfo-may-run-free-of-the-session)
adds what a control shows of a parameter's modulation, and the envelope.
Layers and public entries: Kernel `/module` (`ParamHandle`, `ParamSurface`,
`createProjectEditorBinding`, `ParameterControl`, `PublishedParameter`,
`ParameterBindings` and `ModuleProjectRuntime`), Kernel `/processor`, and
Bridge `/component`.
Source: [parameter.ts](../../packages/kernel/src/module/parameter.ts),
[project-editor.ts](../../packages/kernel/src/module/project-editor.ts),
[parameter-control.ts](../../packages/kernel/src/module/parameter-control.ts),
[parameter-envelope.ts](../../packages/kernel/src/module/parameter-envelope.ts),
[published-parameter.ts](../../packages/kernel/src/module/published-parameter.ts),
[binding.ts](../../packages/kernel/src/module/binding.ts),
[controls.ts](../../packages/bridge/src/component/controls.ts),
[manifest.ts](../../packages/bridge/src/component/manifest.ts) and
[mount.ts](../../packages/bridge/src/component/mount.ts).
Owning references: [Kernel API](../../doc/src/content/docs/kernel/api/index.mdx) and
[Bridge API](../../doc/src/content/docs/bridge/api/index.mdx).
Delivery owner: [STATUS](../STATUS.md), PARAM-01.

## User task and boundary

A person building a synthesizer, an effect or a plugin has many parameters and
wants each on a control of their choosing, driven by whatever data they have,
and wants to write the parts that do not exist yet. In `0.4.0` a parameter
could be turned in an inspector, and only a parameter that takes modulation
could be cabled; a control knew nothing of the parameter it drove; a component
made of modules published none of its parameters; and an author's own DSP
reached a graph only through a plugin a host supplied in code.

The packages define the contract and run it; an editor draws it
([DEC-095](../DECISIONS.md#dec-095--the-packages-are-what-a-component-runs-on-editors-are-tools-built-on-them)).
Everything here that a component needs while it runs is in the packages, in
one of their three forms ([Package forms](PACKAGE-FORMS.md)): a developer
writing code, with no graph editor, has a use for each member. Which box shows
a parameter's inlets, how a knob is made for twenty parameters at once, a
binding matrix and a code editor are an editor's.

This contract adds no second graph model, parameter model or clock. It
extends `ParamHandle`, the project schema and the modules that already exist.

## One contract

Every module — a processor, a message module, an official component, a
component made of modules — offers two things: ports by family, and one
`ParamSurface`. A host that shows parameters, binds them, stores presets,
schedules automation or exports a component reads only those, with no branch
on which kind of module it is.

| Rule | Reason |
|---|---|
| A parameter has one authoritative base value, however many controls show it | A second stored copy drifts; `ParamHandle` already notifies every observer |
| Every parameter can be set by a message; one that takes modulation can also be summed with a control signal | Setting a value needs no audio graph, so no parameter is out of reach of a cord |
| A control of a parameter is a view of it, not a value cabled to it | Its range, unit, scale and label come from the descriptor, and it follows a preset, an automation or another control with no cord back |
| What drives a parameter from outside a graph is project data the runtime applies | A mapped controller must work in an exported component, not only in an editor |
| A component's parameters are published explicitly, by its author | The parameters of its contents are its implementation; the published ones are its interface |
| Enumerations and switches are parameters with a numeric value | Presets, automation and bindings then need no second value type, as in plugin formats |
| Lists, text and files stay options or assets | They are data a module is made with, not values a control turns |

## Parameter inlets

`createProjectEditorBinding(runtime).snapshot()` lists one synthetic input per
parameter of each module, after the module's own ports:

| Field | A parameter that takes modulation | Any other parameter |
|---|---|---|
| `id` | `param:<id>`, or `param:<id>#n` beside a native port of that name | The same |
| `parameterId` | The parameter's ID | The same |
| `kind` | `control` | `message` |
| `accepts` | `['control', 'message']` | `['message']` |

`connect` takes a message output into any parameter input and records a
`message` connection to `param:<id>`; each message's first number becomes the
base value at the message's time, moved into the legal range
([Messages](MESSAGE-OBJECTS.md#ports-and-order)). A module between the message
and the parameter, which is a control of it, a published parameter, a preset or
a binding, sets the parameter when the message arrives, up to 50 ms ahead of the
time the message carries: a note of the same beat, which is handed over ahead as
well, is played with the new value. A control output into a
parameter that takes modulation records a modulation, as before. A control
output into a parameter that does not is refused. A module with many
parameters has many inputs; which of them a box draws is the editor's choice.

## Parameter controls

`ParameterControl` (module type `webmusic.parameter-control`, Kernel
`/module`) is a control of one parameter of a module beside it.

```ts
const cutoff = new ParameterControl({module: 'synth', parameter: 'cutoff', control: 'dial', context});
cutoff.value;                 // the parameter's base value
cutoff.set(1200);             // writes the parameter
cutoff.outputs.value.subscribe(message => { /* every change of the base value */ });
```

| Member | Meaning |
|---|---|
| `module`, `parameter` | The target: a module ID in the control's own context and a parameter ID |
| `control` | `dial` (default), `slider` or `number`: the presenter a host binds |
| `handle` | The borrowed `ParamHandle`, or undefined while the target is not there |
| `value`, `set(value)` | The base value; a write is moved into the legal range |
| `inputs.value` | A number sets the parameter; `set` sets it without output; a bang sends the value |
| `outputs.value` | A float for every committed change of the base value, whoever made it |

Its `MODULE_CONTROL` snapshot is the number control's — `value`, `min`, `max`,
`float` — taken from the descriptor's display range, with `label`, `unit`,
`scale`, `step` and `disabled` beside them. A presenter that draws a number,
a slider or a dial draws it unchanged; the Bridge turns a logarithmic
parameter evenly, by ratio.

The control holds no value. It finds its target in its context's registry and
follows it: a target that appears later, a module that publishes its
parameters after preparing, a module the runtime adds while the project runs
(`addModule` tells the registry to `refresh()` once the module is prepared),
a graph rebuilt under the same IDs. Without a
target it is disabled and ignores writes. A project saves only
`{module, parameter, control}`; the value is saved once, with the module that
owns the parameter.

Ownership: the control owns its ports and subscriptions and releases them in
`dispose()`. The handle and the module that owns it are borrowed.

## Modulation, shown

A control signal cabled to a parameter moves it and leaves its base value
where it was (DEC-100). A control of that parameter shows both (DEC-104).

```ts
const meter = handle.meter();   // undefined unless a control signal is connected
meter?.read();                  // base and every modulation, summed; undefined while the context is not running
meter?.release();
```

| Where | Member | Meaning |
|---|---|---|
| `ParamHandle` | `meter()` | A `ParamMeter` on the parameter's own bus: `read()` is its last sample, `release()` ends it. One analyser a meter, borrowed from the bus |
| `ModuleControl` | `live?()` | Where the control's value is now, as its module knows it; a control that shows no moving value has none |
| `ParameterControl` snapshot | `modulation: {min, max}` | The lowest and highest value the connected signals can carry the parameter to, inside the control's range; absent when nothing modulates it |
| `ParameterControl` | `live()` | `{value}`, inside the parameter's range, read from a meter made when first asked, released when the modulation ends, the target changes or the control is disposed |

A meter is a sample for display. Nothing schedules from it and
`effectiveReadback` is unchanged. What an authored processor does to a
value inside itself is not a control signal and is not shown.

In a component the dial and the slider draw the reach of a `modulation` and
a mark at `live()`; [Styling](STYLING.md#skins) names their parts and the
skin layers that follow them.

How far a signal carries a parameter is its mapping's `depth`. A mapping a
project connects has its modulation record's `id`, and
`ParamHandle.modulations` lists them. `ModulationDepth` (module type
`webmusic.modulation-depth`) is a control of one depth, beside the parameter
it belongs to:

```ts
const sweep = new ModulationDepth({module: 'synth', parameter: 'cutoff', modulation: 'm1', span: 6000, context});
sweep.set(1200);   // the mapping's depth; the parameter's modulationRange follows
```

| Member | Meaning |
|---|---|
| `module`, `parameter` | The modulated parameter: a module ID in the control's own context and a parameter ID |
| `modulation` | Which mapping, by its ID; without one, the first connected to the parameter |
| `span` | The most the depth can be set to, either way; by default the width of the range a control of the parameter shows |
| `control` | `dial` (default), `slider` or `number` |
| `value`, `set(value)` | The depth in the parameter's unit; below zero turns the signal over |

Its snapshot is the number control's, from `-span` to `span`, and
`disabled` while that mapping is not there. It saves only its target: the
depth is the modulation record's. An editor writes the same depth with
`ModuleProjectRuntime.updateModulationDepth(id, depth)`, which rebuilds
nothing.

A depth is also set on the control of the parameter itself. A mapping a
project connects says its `source`, the module that makes the signal.
`ModulationEdit` (module type `webmusic.modulation-edit`, a switch) chooses
one source for its context — `modulationEditOf(context)` is the choice,
one at a time — and while it is on:

- a `ParameterControl` of a parameter that source modulates has
  `editedModulation`, adds `depth` and `editing: true` to its snapshot's
  `modulation`, and takes the message `depth <number>` (`setDepth(depth)`),
  which writes the mapping and not the parameter;
- the dial or slider that shows it says `data-modulation-edit="true"`, and a
  drag on it moves the end of the reach: the binding's `setDepth` is given
  the new depth and the value stays. The keyboard still sets the value.

A parameter the chosen source does not modulate is a control of its value,
as before. The choice is not saved.

An LFO is on the Session axis and still while the Session is. For an
instrument that is played and is on no timeline, `SessionLFO` and the
`webmusic.lfo` module take `run: 'free'`: one looping source on the
context's clock from when it is made, which the Session's transport, rate,
seeks and loops do not move. Changing its `frequency` keeps its phase. Its
`waveform` is a parameter beside `frequency` and `phase`, an `enum` a menu
chooses, and `frequency` turns by ratio on a control. `run: 'note'` is a
free oscillator behind a gate: `gate(true)` starts it from its phase,
`gate(false)` stills it, each over a moment. The `webmusic.lfo` module then
has a note input, `notes`, and holds the gate open from the first note held
to the last one let go.

## An envelope of four parameters

`ParameterEnvelope` (module type `webmusic.parameter-envelope`, Kernel
`/module`) is a control of the attack, decay, sustain and release
parameters of a module beside it, as one curve.

```ts
const amp = new ParameterEnvelope({module: 'synth', context});
const mod = new ParameterEnvelope({module: 'synth', attack: 'mAttack', decay: 'mDecay', sustain: 'mSustain', release: 'mRelease', context});
amp.set({decay: 0.4, sustain: 0.6});   // one write, sent once
```

| Member | Meaning |
|---|---|
| `module` | The target module's ID in the control's own context |
| `attack`, `decay`, `sustain`, `release` (options), `parameters` | The parameter of each stage; by default the stage's own name |
| `handle(stage)`, `envelope` | A stage's borrowed `ParamHandle`; the four base values, or undefined while any is not there |
| `set(partial, {silent, time})` | Writes the stages named, each moved into its parameter's range, and sends the envelope once |
| `inputs.value` | Four numbers set the stages in order; a stage's name and a number set that one; `set` writes without output; a bang sends |
| `outputs.value` | The four values as a list, on every change, whoever made it |

Its `MODULE_CONTROL` snapshot has the four values and, under `stages`, each
stage's `value`, `min`, `max`, `unit`, `scale` and `label`; it is `disabled`
while any of the four parameters is not there. Like a parameter control it
holds no value and a project saves only its target.

The Bridge shows it as the control kind `envelope` (192 by 128 unless its
box is sized) with the UI Kit's envelope presenter. Each time is drawn where
its parameter's range and scale place it — a logarithmic time by its ratio,
as a dial of it turns — and said in its unit; sustain is drawn as a part of
its parameter's range, whatever unit that is in.

A curve of free points is a control of its own (DEC-105, below). One that
drives an authored processor is cabled to the processor's message input
(DEC-109, [Messages into a processor](#messages-into-a-processor)).

## What is drawn

Three controls draw what a row of dials cannot (DEC-105). Each is something
the person playing the instrument works, so each is the packages' (DEC-095):
a module with no DOM, a UI Kit `/controls` presenter, and a control kind the
Bridge mounts.

| Module (Kernel) | Type | Control kind | Shows and sets |
|---|---|---|---|
| `Curve` (`/message`) | `webmusic.curve` | `curve` | A curve of up to 64 points it holds itself, sent on as a list |
| `ParameterPad` (`/module`) | `webmusic.parameter-pad` | `pad` | Two parameters of a module beside it, as one point |
| `ParameterWavetable` (`/module`) | `webmusic.parameter-wavetable` | `wavetable` | A table position of a module beside it, as the wave there |

**A curve** is `CurvePoint[]`: each point a place on the unit square, with a
`bend` from −1 to 1 for the segment that leaves it — 0 a straight line,
above it a late turn, below it an early one. `normalizeCurve` keeps points
in order with the ends at 0 and 1, `curveValueAt` and `sampleCurve` read it,
and `curveToList` / `curveFromList` are the list of `x y bend` a message
carries. `Curve` takes that list at its `curve` input, stores it and sends
it on; `set` stores silently, a bang sends, and `point i x y`, `bend i
amount`, `add x y` and `remove i` change one point. Its options are its
`points`, as `[x, y]` or `[x, y, bend]`.

What takes the list says what the curve is of. `webmusic.lfo` has a `shape`
input: a curve that arrives is the cycle the oscillator plays from then on,
level 0 the bottom of its swing and 1 the top, as its fifth waveform,
`custom`. The oscillator keeps the shape in its own options, so a project
opens playing it with no curve sent, and a free oscillator keeps its phase
while the shape is redrawn.

```ts
const shape = new Curve({points: [[0, 0], [0.25, 1, 0.5], [1, 0]], context});
const lfo = new SessionLFO(audioContext, session.scheduling, {run: 'free', waveform: 'custom', shape: shape.points});
shape.outputs.curve.subscribe(message => lfo.setShape(curveFromList(message.atoms.map(atom => atom.value))!));
```

**A pad** follows `x` and `y`, two parameters of `module`. Its snapshot has
each direction's `value`, `min`, `max`, `unit`, `scale` and `label`, and
under `modulation` how far each can be carried; `live()` answers the two
values now. Two numbers at its input set both as one write and are sent
once; `x` or `y` with a number sets one. With `response` — `lowpass`,
`bandpass`, `highpass` or `notch` — or with `type`, a parameter whose whole
value counts `responses`, it says the first parameter is a filter's corner
and the second its resonance, and the Bridge draws that response under the
point: `padResponseTrace`, the gain of a second-order filter with a quality
of 0.5 at the bottom of the second parameter's range and 12.5 at the top,
from +24 dB at the top of the pad to −36 dB at the bottom. It is a picture
for the eye, not a measurement of the module behind the pad.

**A wavetable** follows `parameter`, the position, over `frames` — one
table, each frame one cycle as 2 to 512 samples from −1 to 1 — or `tables`,
several, of which `table` names the parameter that chooses one. The position
runs from the first frame at the parameter's lowest value to the last at its
highest; `wavetableAt(frames, position)` is the mix of the two frames beside
it. The tables are the control's own: an author who writes a synthesizer's
tables writes them here as well, and nothing checks that the two agree.

| Rule | Reason |
|---|---|
| A pad and a wavetable hold no value | The values are their parameters': a dial of the same parameter, a preset and a cord all show |
| A curve holds its value | It is no parameter of anything; what it is cabled to gives it a meaning |
| Drawing a shape into an LFO chooses it | A person who draws expects to hear what is drawn; the waveform menu goes back |
| The response a pad draws is computed, not measured | Kernel has no response for a filter it did not make; a measured one would be another model beside the audio |
| A presenter's grid and snap are not data | They help a hand, and another presenter may help otherwise |

## A matrix of modulation depths

A depth dial sets one modulation that is there. A matrix (DEC-106) shows the
depths of several sources on several parameters as one grid, and makes a
modulation where there was none.

`ModulationMatrix` (`webmusic.modulation-matrix`, Kernel `/module`, control
kind `modmatrix`) has `sources` — each a module that makes a control signal,
by its ID, optionally with the `port` it leaves by (`output`) and a `label`
— and `targets`, each a `module` and a `parameter`, optionally with a
`label` and a `span`. At most 8 sources and 16 targets. A cell is the depth
of the first modulation of that parameter the source makes, in the
parameter's unit; nothing connected reads zero. A column runs over its
`span` either way — by default the width of the range a control of the
parameter shows — and a depth set past it elsewhere widens what the column
shows.

```ts
const matrix = new ModulationMatrix({
  sources: [{module: 'lfo1', label: 'LFO 1'}, {module: 'lfo2', label: 'LFO 2'}],
  targets: [{module: 'synth', parameter: 'cutoff', span: 4000}, {module: 'synth', parameter: 'position'}],
  context,
});
matrix.set(0, 1, -1200); // LFO 2 on the cutoff, turned over
```

`column row depth` at its `cell` input sets one depth and is sent on from
its `cell` output; `set` before the three sets it silently, `clear` sets
every connected cell to zero, and a bang sends every connected cell. Its
snapshot has the `rows` and `columns` with their labels and whether each is
`disabled`, and `depths` by row and then column.

A write to a cell a modulation is in goes to the mapping, as a depth dial's
does. A write other than zero to an empty cell asks the context for one more
modulation: `MODULATION_ROUTES`, a capability with one command.

| Part | Role |
|---|---|
| `ModulationRoutes.connect(route)` | Connect `route.source` — a module's ID and its control outlet — to `route.target`, a module's ID and a parameter, at `route.depth`. Returns the mapping, borrowed; `undefined`, with nothing changed, when the source has no such signal or the parameter is not there. Throws when the lender cannot take an edit now |
| `ModuleProjectRuntime` | Lends it to every module of its project. What is connected is a modulation record of the project under an ID no connection or modulation has, connected with nothing rebuilt, in `exportProject()` from then on, and restored like one that was cabled |
| A context without it | An empty cell stays empty: `set` answers `false`. A cell a modulation is in is still set |

| Rule | Reason |
|---|---|
| A matrix holds no depth | A depth is its modulation's: a depth dial, an editor's field and the cell all show one number, saved once |
| A depth of zero keeps its modulation | A drag through zero would otherwise edit the graph twice, and a cord an author drew would be taken away by the person playing |
| A module asks; the project connects | What a person routes is then saved, exported and shown as a cord, and a host that lends no capability keeps its graph as it was built |
| Nothing is connected when an end is not there | A record that connects nothing is a fault in a document, made by a drag on what was in front of a person |
| A row is a module, not a signal's level | A source does not report itself to a control (STATUS PARAM-01): the grid shows how far, not where |

## Messages into a processor

A parameter is a number at every block. A table, a curve or a name is none,
and reaches an authored processor as a message (DEC-109).

| Part | Role |
|---|---|
| `ProcessorDefinition.messageInput` | The module has a message input, `messages`. Each message is posted to the audio thread as `{selector, values}` and given to the implementation's `message(state, data)` between blocks |
| `ProcessorDefinition.messageOutput` | The module has a message output, `reports`. A `{selector, values}` the processor hands to `setup.report` is sent from it |
| `@webmusic/kernel/processor-worklet` | Also exports `curveFromList`, `normalizeCurve`, `curveValueAt` and `sampleCurve`, for a processor that is sent a curve |
| `ParameterWavetable` message `frames table count samples…` | Another table in place of that one, or after the last; `setTable(index, frames)` in code. Saved with the control |

A drawn wavetable is then three cords: a `Curve` into the processor's
`messages`, the processor's `reports` into a wavetable control, and a
`LoadBang` into the curve, so the processor is sent the saved curve when the
graph loads.

```js
// In the worklet: a curve that arrives is one cycle of the table.
message(state, data) {
  const curve = data.selector === 'list' ? curveFromList(data.values) : undefined;
  if (!curve) return;
  state.cycle.set(sampleCurve(curve, state.cycle.length, true));
  state.report({selector: 'frames', values: [0, 1, ...picture(state.cycle)]});
}
```

| Rule | Reason |
|---|---|
| A message is configuration, not control | It is cloned between threads and lands between blocks; what must be exact to the frame is a parameter or a note |
| `message` does little | It runs on the audio thread: a table is analysed there and rebuilt a part a block in `process` |
| The processor does not save what it was sent | The module that holds the value does, and sends it again at load |
| The display shows what the processor reports | The picture and the sound then have one source; the tables in the control's options are what it opens with |

## A range and a slider from zero

`SpanValue` (`webmusic.span`, Kernel `/message`, control kind `range`) is
two ends of a part of a range (DEC-109): `min` and `max`, `low` and `high`,
`float`. Two numbers at its `span` input set both ends, `low` or `high` and
a number one; it sends `high`, `low` and then the pair from `span`. The ends
never cross. UI Kit `mountRangeSlider` shows it as a track with two handles.

A slider fills from its lowest value unless its state has an `origin`: then
the fill runs from there to the value, to either side. `NumberValue` takes
`origin` as an option, and a `ModulationDepth` says 0, since a depth below
zero turns its signal over.

## Published parameters

A component made of modules publishes parameters as it has inlets and
outlets: its shell declares them and owns them, and a module inside is the
inside end of each.

```json
{"id": "voice", "plugin": {"id": "webmusic.nested", "version": "1.0.0"},
 "config": {"parameters": [{"name": "cutoff", "label": "Cutoff", "unit": "Hz", "min": 40, "max": 18000, "value": 2400, "scale": "logarithmic"}]},
 "params": {"cutoff": 900}}
```

| Part | Role |
|---|---|
| `NestedComponent` and `PolyComponent` option `parameters` | A list of `PublishedParameterSpec`: `name`, and optionally `label`, `unit` (`value`), `min` (0), `max` (1), `value` (`min`), `scale` and `step`. The shell makes one `ParamHandle` for each and lists them as its `params`, so the component is turned, cabled, bound, stored and automated like any module, and its values are saved with its record |
| `PUBLISHED_PARAMETERS` | The capability the shell lends its child context: the handle of a name. Every voice of a poly is lent the same handles |
| `PublishedParameter` (`webmusic.parameter`, Kernel `/module`) | Inside the component, one published parameter by `name`: it borrows the shell's handle, sends the value on its `value` output at activation and on every change, takes a number at its `value` input, and sets the parameters named in `targets` |
| `targets` | Each a module and a parameter in the same context. With `min` or `max` the published parameter's position in its own range, by ratio when it is logarithmic, is mapped onto those ends in the target's unit, an end left out being the target's display range and `min` above `max` reversing; with neither the target takes the value itself, moved into its legal range |
| `publishedParametersOf(records)` | The specs a set of module records publishes, in order. A host uses it to keep a shell's `parameters` in step with the modules inside, as it does for inlets and outlets |

A target follows the published parameter, not the reverse: at activation and
on every change the target is set, so a target's own saved value gives way.
A target that appears later is set when it appears, and one that refuses a
write is reported while the others still follow. A value that comes back while
the targets are written is written to them once more and no further: a graph
that rounds what a target has settles, and two published parameters whose ranges
do not agree end instead of going round. A target that is running
state (`saved: false`) is not set at activation: the published parameter
reads it, so a component whose `play` was saved on opens paused and shows it
is off. In a poly, one published parameter sets the same parameter of every
voice; what differs by voice stays inside the voice.

A `PublishedParameter` with no shell that declares its name — in a
component's own root context, or beside a shell that is out of step — owns
its handle, with the descriptor of its own options, and offers it as its own
`params`; its value is then saved with its own record. That is how a
component file publishes parameters before anything encloses it. A published
parameter takes no modulation: it is set by messages, and a signal reaches a
target through a cord inside the component.

### Official components

An official component publishes through its `ComponentManifest`
([Developer tools](DEVELOPER-TOOLS.md#component-manifest)). Its `params` is a
list of `ComponentPublishedParameter`: a `PublishedParameterSpec`, an optional
`display` range for controls, and exactly one binding.

| Binding | The value goes to | Published now |
|---|---|---|
| `attribute` | An attribute of the Element the manifest marks as live. The host writes the value there, and a number the Element's own tools write there becomes the parameter's, moved into its range | `scope` `timebaseMs`, `triggerLevel`; `level` `thresholdDbfs`; `keys` `velocity`, `octaves`; `player` and `track` `volume`, `pan`; `mixer` `masterVolume` |
| `parameter` | A parameter of the `ParamSurface` the Element's `module` already holds, by its ID, for as long as it is there. It takes the box's value when it appears and on every change; a write the Element makes is taken back | `rack` `masterVolume`, the `master-volume` of the Element's Rack |

The manifest names every parameter, and the box's module — not the Element —
holds the handles. A box has its parameters before its Element exists: the
runtime restores a record's saved values and connects its cords when it makes
the module, and a component may run with no Element bound yet. So the
Element's own surface is not lent as it stands; what a sound or an insert
adds to it later stays the Element's, reached through a `panel`.

| Rule | Reason |
|---|---|
| Only what the manifest names is a parameter (owner's decision, DEC-100) | A component's other attributes are settings: text, switches and layout its author sets once ([DEC-085](../DECISIONS.md#dec-085--a-component-in-a-graph-is-set-by-its-elements-own-attributes-and-tokens)) |
| A marked attribute is not a setting | One value, the parameter's; `settableAttributes` leaves it out |
| It starts from the box argument that writes the same attribute, or from the setting a project saved for it before it was marked | `scope 20` still means 20 ms, and a `0.4.0` project that set a track's `volume` sounds the same |
| The piano's `octaves` starts at `(high - low + 1) / 12` when that is an integer from 1 to 7, otherwise 0 | `keys` spans MIDI 48–71 by default (two octaves). Zero uses the explicit endpoints, preserving ranges such as 48–72. Positive values count octaves from `low`, capped at MIDI 127 |
| A saved parameter value wins over that start | The value was turned after the box was written; an editor that retypes a box with other arguments drops the saved values, as for any module |
| None takes modulation | A message sets an attribute; a signal reaches an Element's sound through its own inserts |

`componentPublishedParameters(record)` lists what any placed component
publishes — an official one from its manifest, a nested or poly one from its
`parameters` — as `componentPorts(record)` lists its ports.

### On the page

`projectManifest(project)` lists the parameters the `PublishedParameter`
modules of a project's own level publish, beside its ports and assets. A
project's own level is its top-level contexts and every context beneath them
that no `NestedComponent` or `PolyComponent` owns: a bus that holds a context
is a place to route within the component, and only a nested component begins
another. An editor that keeps a component's modules in the context of its
output bus, as Studio does, therefore publishes and receives as one that
keeps them at the top.
`mountComponent` returns them live as `ComponentHandle.params`, a
`ParamSurface` of the handles those modules own, and an element made by
`defineComponentElement` offers the same as its `params` while it is
connected. The page that holds a component turns, follows and automates it
there, as a graph that holds it would; `save()` writes the values. The
surface is empty until `ready` settles, and is made again only when a handle
is another one.

## Types

`ParamDescriptor.type` says what a parameter's number means. Every type keeps
the one numeric base value.

| Type | Value | Range |
|---|---|---|
| `number` (default) | Any number in the range | As declared |
| `integer` | A whole number | Whole ends |
| `enum` | An index into `choices` | 0 to the count of choices less one |
| `boolean` | 0 or 1 | 0–1 |
| `trigger` | 0 at rest. A write above zero fires it: its backend and observers see 1, then it is 0 again, with a second notification | 0–1 |

| Rule | Reason |
|---|---|
| A write to any type but `number` is rounded to the nearest whole number | A dial, a message, a binding and a preset morph all write continuous values; none has to know the type |
| Those types take no modulation and no scheduled automation | A signal summed into an index or a ramp across a switch has no meaning |
| A project saves a trigger at rest and never fires a saved one | Opening a file must not play it |
| A parameter of any type may be running state (`saved: false`): a project neither saves it nor reads it, a preset leaves it, and a published parameter or a binding over it sets it on a change alone and not when it finds it | What a module does now — whether a Session plays, the score a judge counted, an offset measured on this device — is not what the author or the user set |
| A published parameter carries `type` and `choices` | A component offers a waveform switch as it offers a cutoff |

A `ParameterControl` shows any type. Its `control` may be `toggle`, `menu`,
`tab` or `button` beside the number controls, and its snapshot carries what
each draws: `on`, `items` and `index`, and `flashes`. A switch writes the
ends of the range, so it switches any parameter; a menu or tabs write an
index counted from the lowest value, and list an enum's choices or the whole
numbers of a small range; a bang fires a trigger. The Bridge draws each with
the UI Kit control of that name. Which control an editor makes for a
parameter of a type is the editor's.

## Bindings

A project's optional `bindings` say what drives a parameter from outside a
cord. They are project data, and `ModuleProjectRuntime` applies them, so a
component behaves in a page as it did in its editor.

```json
{"id": "wheel", "source": {"kind": "cc", "controller": 1},
 "target": {"moduleId": "filter", "param": "frequency"}, "min": 200, "max": 3200}
```

| Source | Reads | Applied |
|---|---|---|
| `cc`, `pitchbend`, `program`, `pressure`, `key` | A control device, the kinds a mapping has; a key flips its target between the ends on each press, from where the target stands, whoever moved it last | On each event handed to `runtime.control(event)` |
| `parameter` | Another parameter's base value | When the project opens and on every change: the target follows, and its own saved value gives way; a target that is running state is set on a change alone. After an edit, when the binding is new or says something else, or its source has another value than it last had |
| `message` | The first number of each message from a module's message output | On each message, when it arrives, with no cord |
| `expression` | Up to nine of those, as `$f1`…`$f9`, compiled by `compileExpr` with no `eval` | Whenever an input says something |

| Field | Meaning |
|---|---|
| `min`, `max` | The ends the source is mapped onto, in the target's unit; the target's display range by default; `min` above `max` reverses |
| `inMin`, `inMax` | The range a number from a parameter, a message or an expression is read in: a source parameter's display range by default, otherwise 0–1 |
| `curve` | A power above zero applied to the position before it is mapped; 1 is straight |
| `enabled` | False keeps the binding without applying it |

A device is a position. Any other source is a number: with none of the four
range fields the target takes the number itself, moved into its legal range,
which is what an expression that computes a frequency wants; with any of them
the number's position in its input range is mapped onto the target's. A
logarithmic source or target is mapped by ratio. A typed target rounds what
it is given.

| Rule | Reason |
|---|---|
| The runtime listens to no device; a host hands it `ControlEvent`s | Devices need permission and a gesture, and a page may already own them. `mountComponent` hands over a plain key pressed inside the component and, for a project that follows a MIDI device, what the MIDI inputs send, through the access its MIDI modules share: a project that follows none asks for none, a refusal fails nothing, and `midiControls: false` leaves it to the host. A plugin takes the controllers its host sends and listens to no input |
| `mappings` are applied by `control` too | A mapping learned in an editor works in the exported component; the two lists differ only in what they can name |
| A mapping may name the value a control module holds itself, as `#value` | A plain dial, slider, number box, toggle, menu or tabs holds a value that is no parameter, so no binding can target it; a device mapped onto it in an editor must still move it in the exported component. The depth a `ModulationDepth` sets (DEC-104) is a modulation's and no parameter either, and is named the same way. Only a control of a parameter is left out, by `ModuleControl.ofParameter`: a device on it is a binding of that parameter |
| A control signal into a parameter stays a `modulations` record | It is summed on the audio thread; a binding sets a base value at the time of its event |
| A binding that names what is not there is `unresolved`, and binds when it appears | A project opens with a missing plugin, and a module may publish a parameter late |
| An edit applies a binding again only where the edit says something new to it | A target somebody moved since goes on from there: an edit of something else does not set a dial back |
| A binding does not run inside its own write | Two parameters bound to each other settle instead of looping |
| Bindings in a ring make one lap: each applies once for a write, and the ring stops where it began | A ring that no value satisfies is not written without end; what it leaves is the last lap, not a solution |
| An expression whose result is not a number — a division by zero, a root of a negative — writes nothing (`ExprValue.invalid`) | The target stays where it is, not at the lowest value its range allows |
| A result past the target's range is held at the range's end | It is a number, and a parameter refuses a value outside its range |
| The schema requires every module a binding names, and `removeModule` drops its bindings | A binding is not left pointing at nothing |

`runtime.bindingStates()` says which bindings are bound and why one is not.
`ParameterBindings` is the registry itself, for a host that binds its own
parameters.

## Authored code

An author writes code at three levels. Each is project data, so it is saved,
shared and exported with the component.

| Level | Form | Runs | Accuracy |
|---|---|---|---|
| A parameter | An expression in a [binding](#bindings) | Main thread, no `eval` | A message |
| A module of messages | `ScriptModule` (`webmusic.script`) with declared parameters and timed output | A Worker (`ScriptSandbox`) | The clock's lookahead |
| A module of samples | `webmusic.processor`: a definition in the module's options and a worklet module in a project asset | The audio thread | A sample |

A script's `parameters` option lists what it declares, as a component's
published parameters are described. The module holds a handle for each, made
with the module and not by the script, because the runtime restores values
and connects cords before the Worker has loaded. The script reads
`params.<name>` and hears each change in `param(name, value)`. `messagetime`
is the time of what it handles, and `outletAt(time, index, …values)` sends on
the module's clock: the message leaves ahead of its time and carries it, so
what follows it is scheduled exactly although the script ran late. `params`
and `outletAt` are globals, not arguments of the script, so a script that
names a variable so is not broken.

`projectProcessorPlugin()` restores a `webmusic.processor` record: `config`
holds the `ProcessorDefinition` and the options its `create` receives, and
the `worklet` asset role the worklet module — one script that imports nothing
and registers `id@version` — with a `wasm` role beside it when the definition
declares one. The code is an asset, not an option: a project string holds
65,536 characters. `processorSourceVersion(text)` gives a version from a
source text, because a processor is registered once in an audio context and
cannot be replaced there. A record that cannot be made stays unresolved with
the reason and keeps what it holds. A processor whose `process` throws on the
audio thread is silent from then on and stays in the graph; the plugin's
`onError` is told once, with the module's ID, and `createComponentPlugins`
hands that to the host's `modules.onError`, so a mounted component and an
editor both say that authored DSP stopped. `createComponentPlugins` includes the
plugin and `resolveComponentAsset` reads a script as text, so a mounted and a
complete exported component restore it with nothing supplied in code.
Building the worklet module from an author's source — the kit and their
implementation in one script — is the editor's: Studio does it for its `dsp`
box, whose asset it answers itself. Processor code
is trusted ([Processor modules](PROCESSOR-MODULES.md#contract)); an editor
that opens other people's files opens only those their owner made public,
and asks nothing more (DEC-100).

## Plugins

A component with published parameters, audio ports and a note input has a
plugin's shape. `createComponentWam(project, options?)` in Bridge
`/component/element` is the component as a Web Audio Module, and
`componentWamSource` of `/component` writes a module that exports it.

| The plugin's | Is the project's |
|---|---|
| Audio input and output | The audio inlets and outlets of its own level, and its default route |
| MIDI notes the host schedules | The note inlets of its own level, at each event's time |
| MIDI controllers, bends, program changes and pressures the host sends | Its bindings and mappings, when the event arrives |
| Parameters, automation and state | The parameters it publishes, with their range, unit, type and choices |
| Interface | Its presentation |

| Rule | Reason |
|---|---|
| The plugin is the same project a page mounts | One thing to author, save and test; nothing is translated |
| The runtime is lent an outside — `ProjectRuntimeOptions.boundary` — which the inlets and outlets of the project's own level reach | A component's edge objects already say what crosses it; a plugin host is one more thing on the other side |
| It speaks WAM 2 structurally | The packages depend on no WAM library, as when they host one |
| Only a Web Audio Module is promised (owner's decision, DEC-100) | A Web Audio graph does not run on a native host's audio thread; VST3 and Audio Unit are later work outside the packages |

## What is an editor's

A box's choice of which parameter inlets to draw; making controls for a
selection of parameters and placing them in the interface; dragging a
parameter to a control or an outlet; a parameter's mode shown beside it; a
binding matrix; a switch that publishes a parameter; code editors and their
reload; and every object word for the modules above.

## Development sequence

Twelve rounds. Each ends with its tests, references and `npm run check`.

| Round | Where | Delivers |
|---|---|---|
| 1 | Documents | This contract, DEC-100 and STATUS PARAM-01 |
| 2 | Kernel `/module` | An inlet for every parameter; `accepts`; a message cord into any parameter |
| 3 | Kernel `/module`, Bridge `/component` | `ParameterControl`, its restore registration and its presenter |
| 4 | Studio | Parameter inlets a box folds away; controls made for a selection of parameters |
| 5 | Kernel `/module` | `PublishedParameter`; nested and poly components list published parameters |
| 6 | Bridge `/component` | Manifest `params` and marked live attributes; `projectManifest`; `params` on a mounted and a defined component |
| 7 | Studio | Publishing a parameter; a nested component's parameters on its box |
| 8 | Kernel `/module`, Bridge `/component` | Parameter types and the controls that show them; project `bindings` and `mappings` applied by the runtime |
| 9 | Studio | Parameter modes and the binding matrix |
| 10 | Kernel `/message`, `/processor` | Script parameters and timed output; a processor restored from options and an asset |
| 11 | Studio, Bridge `/component`, Kernel `/module` | Code editors and the `dsp` object; a component as a Web Audio Module, over a boundary lent to the project runtime |
| 12 | Both repositories | Runner checks, the release gates and the `0.5.0` notes |

## Compatibility

`0.4.0` is published, so every change here is additive. A project written by
`0.4.0` opens with the values it had. `ProjectEditorPort.accepts`, a
parameter input of kind `message`, `ParamDescriptor.type`, a manifest's
`params` and a component handle's `params` are optional additions.
`ProjectManifest` gains `parameters`. One thing changes for a host:
`velocity` on `keys`, `volume` and `pan` on `player` and `track`,
`trigger-level` on `scope` and `master-volume` on `mixer` were settings and
are parameters, so `settableAttributes` no longer lists them and
`componentSettings` no longer applies them; a value a project saved for one is
where its parameter starts. A project saved by `0.5.0` holds the value of each
parameter under the record's `params`, and `0.4.0` refuses a project with one
it does not know, such as a delay's `dry`. It has no plugin of the version the
official components are saved at now, so in a project it does open their
modules stay unresolved; the `0.5.0` notes say both. `ParamDescriptor.type`
and `choices`, `PublishedParameterSpec`'s `type` and `choices`, a
`ParameterControl`'s four more `control` kinds and the `on`, `items`, `index`
and `flashes` of its snapshot, and the runtime's `updateBindings`,
`bindingStates` and `control` are additions. A mounted
component now applies its project's key mappings to keys pressed inside it,
which `0.4.0` left to an editor. A project that carries `bindings`
is refused by `0.4.0`, whose schema names its fields; the `0.5.0` notes say
so.

## Acceptance

| ID | Scenario |
|---|---|
| PARAM-A1 | Every parameter of a module has an input in the editor state; one that takes no modulation is a `message` input that accepts only messages |
| PARAM-A2 | A message output cabled to any parameter input sets its base value, and the project saves and restores the cord |
| PARAM-A3 | A control output cabled to a parameter that takes no modulation is refused and the saved wiring is unchanged |
| PARAM-A4 | A parameter control shows its target's value, range, unit and scale, writes the parameter, and follows a write made elsewhere |
| PARAM-A5 | A parameter control made before its target, or over a module that publishes its parameters late, binds when the target appears, and is disabled until then |
| PARAM-A6 | A parameter control saves no value; a restored project shows the parameter's saved value on it |
| PARAM-A7 | A parameter control in a mounted or exported component is drawn by the control its options name, and a logarithmic parameter turns evenly by ratio |
| PARAM-A8 | A component made of modules lists its published parameters; turning one sets every inner parameter it names, in each voice of a poly; its value is saved once, with the shell, and restored to the parameters inside |
| PARAM-A9 | An official component lists the parameters its manifest names, and only marked attributes among them |
| PARAM-A10 | A binding from a device, a module output, a parameter and an expression each drive a parameter in a mounted component with no editor |
| PARAM-A11 | A script declares parameters and sends timed output; a processor restored from a project's options and asset plays in a complete export |
| PARAM-A12 | A component written as a Web Audio Module loads in a WAM host with its published parameters |
| PARAM-A13 | A control of a modulated parameter reports the reach of the modulation and, while audio runs, the value now; it reports neither when the modulation is removed, and releases its meter |
| PARAM-A14 | An envelope control shows four parameters of a module as one curve, writes each in its own range as one change, follows a write made elsewhere, and saves no value |
| PARAM-A15 | A free LFO runs from when it is made and is not moved by the Session's transport, rate or seeks |
| PARAM-A17 | While a source is chosen, a drag on a dial of a parameter it modulates writes that modulation's depth and not the parameter; a dial of a parameter it does not modulate writes its value; the choice is one at a time and is not saved |
| PARAM-A18 | An LFO that runs with a note is still until a note is held, starts from its phase, runs to the last note let go, and is not opened by the Session |
| PARAM-A16 | A depth control shows the depth of the modulation it names, writes it with nothing rebuilt, follows a write made elsewhere, and is disabled while that modulation is not there; the parameter's controls draw the new reach |
| PARAM-A19 | A curve keeps its points in order with its ends at the ends, is read anywhere along it, goes to a list and back, and is saved by the module that holds it |
| PARAM-A20 | An LFO plays a curve drawn into it as its cycle from then on, keeps its phase while one that runs free is redrawn, and opens again playing it |
| PARAM-A21 | A pad shows two parameters of a module as one point, writes both as one change, follows a write made elsewhere, saves no value and says which filter response it shows |
| PARAM-A22 | A wavetable control shows the wave at a position of the table it holds, the table a second parameter chooses, sets the position and saves no value |
| PARAM-A23 | A matrix shows the depth of each source on each parameter, writes one where it is, follows a write made elsewhere, saves no depth, and disables what is not there or takes no modulation |
| PARAM-A25 | A processor whose definition asks for it has a message input and output; a message crosses as its selector and values, and what the processor reports in that shape is sent on |
| PARAM-A26 | A wavetable control takes a table as a message in place of one or after the last, shows it and saves it; frames that are no table change nothing |
| PARAM-A27 | A span holds two ends that never cross, sends each and the pair, and a range slider moves the nearer handle, stops one at the other and moves both with Shift |
| PARAM-A28 | A slider whose state has an origin fills from there to its value on either side; a depth shown as a slider fills from zero |
| PARAM-A24 | A depth other than zero in an empty cell is one more modulation of the project, connected with nothing rebuilt, saved and restored; an end that is not there changes nothing |

Kernel tests cover PARAM-A1–A6, A8, A10 and A11, and Bridge tests A7, A9, A10
in a mounted component and the assets of A11. A11's processor is restored
over a stand-in for the audio thread in the tests; Studio's `dsp` box loaded
one in a browser's AudioWorklet on 2026-12-02. Bridge tests cover A12 with
Kernel's own `wamPlugin` as the host, and one rendered a host's signal
through its project in a browser's offline AudioContext on 2026-12-02; no
third-party WAM host has loaded one. Kernel tests cover A13–A18 over
stand-ins for the audio graph, and Bridge tests the dial, the slider and the
envelope that draw them; a meter read a real modulation in a browser on
2026-12-03, in Studio. Kernel tests cover A19–A22, UI Kit tests the three
presenters, and a Bridge test a mounted component in which a pad sets a
filter, a wavetable its position and a curve an oscillator's cycle; in
Studio's Run view on 2026-12-03 a drawn shape moved the three displays while
a key was held. Kernel tests cover A23 and A24, the second over a project
runtime; a UI Kit test covers the presenter and a Bridge test a mounted
component in which a drag in an empty cell is one more modulation of the
project. In Studio on 2026-12-03 such a drag drew the control cord, and a
drag in a connected cell turned the depth dial of the same modulation.
Kernel tests cover A25–A27 and the module side of A28, one of them a project
in which a curve is cabled into a processor and its report into a wavetable
control; UI Kit tests cover the two presenters and Bridge tests the two
control kinds. In Studio on 2026-12-03, on a copy of the instrument whose
`dsp` box was given a fifth, drawn table, a curve sent to the box came back
as that table's picture in the wave display, and the box kept running.
