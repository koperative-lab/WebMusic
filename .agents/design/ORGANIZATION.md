# Organization: nesting, presentation, presets and mappings

> **2026-11-24, DEC-097.** The packages hold no objects. What this document
> calls an object is, in the packages, a Headless class or an API function
> with options by name; Kernel `/objects` and argument text in `config.args`
> are gone, and object names and their typed text are Studio's.
> [Package forms](PACKAGE-FORMS.md) owns that contract and lists each module's
> name and home. The text below keeps the design reasoning and the object
> vocabulary it was written in; read an object's name there as Studio's word
> for the module, and the Kernel, Score and Audio references for members.

Status: implemented, published in `0.4.0`
([DEC-076](../DECISIONS.md#dec-076--components-nest-layout-presets-and-mappings-are-project-data)).
Layers and public entries: Kernel `/module` (project schema, `PresetBank`,
`ControlMappings`, and `NestedComponent`, `InletModule`, `OutletModule`,
`PresetModule` and `NodesModule`, which Studio calls `component`, the inlets
and outlets, `preset` and `nodes`), Score `/play/headless`
(`MidiControlSource`) and UI Kit `/controls` (`mountPresetGrid`, `mountNodes`, `mountMappingOverlay`).
Source: [packages/kernel/src/module/nested.ts](../../packages/kernel/src/module/nested.ts),
[preset.ts](../../packages/kernel/src/module/preset.ts),
[mapping.ts](../../packages/kernel/src/module/mapping.ts) and
[control-source.ts](../../packages/score/src/play/headless/control-source.ts).
Owning references: [Kernel API](../../doc/src/content/docs/kernel/api/index.mdx) and
[UI Kit controls](../../doc/src/content/docs/uikit/values.mdx).
Delivery owner: [STATUS](../STATUS.md), ORG-01.

This builds the second group of Max features on the message family of
[DEC-075](MESSAGE-OBJECTS.md) and the layers of DEC-074 and DEC-081: a component made of
components, a presentation of its controls, stored and blended values, and
controllers mapped straight to parameters.

## Nested components

A project already nests contexts. A nested component is a `component` object
(`webmusic.object.component`) that owns a child context; the modules of that
context are its contents. Its `childContext` lends a `ComponentBoundary` under
the `COMPONENT_BOUNDARY` capability, with one channel per inlet and outlet:

```text
outer cord → component in0 ──▶ boundary inlet 0 ──▶ inlet 0 → contents → outlet 0 ──▶ boundary outlet 0 ──▶ component out0 → outer cord
```

| Object | Inside the component | Port |
|---|---|---|
| `inlet n` | Messages arriving at inlet n | message `out0` |
| `outlet n` | Messages to send out of outlet n | message `in0` |
| `inlet~ n` | Audio arriving at inlet n | audio `out0` |
| `outlet~ n` | Audio to send out of outlet n | audio `in0` |
| `inlet.note n` | Notes arriving at inlet n (DEC-089) | note `out0` |
| `outlet.note n` | Notes to play out of outlet n | note `in0` |
| `inlet.source n` | The module cabled into inlet n, as a `SourceRelay` | source `out0` |
| `outlet.source n` | Hands whatever is cabled into it out of outlet n | source `in0` |

The shell's `config.inlets` and `config.outlets` list each channel's kind in
order — `message`, `audio`, `note` or `source` — and its ports follow them. A
source channel is a relay: what reaches the component's inlet, or what is
cabled to `outlet.source` inside, is what a cord from the other side carries,
so a companion inside follows a player outside, and the reverse. The runtime
carries a source cord through a module instance's `sourceOutput` and
`connectSource` before the host's connector. An editor keeps the config, the edge objects'
indexes and the outer cords in step. Contents keep the parent's destination
and admission, so an audio object not wired to an `outlet~` sounds through the
parent's default route, as every Studio object does. An edge object with no
enclosing component does nothing. A component shown inside its box (Max's
bpatcher) is an editor choice stored as `config.embed`; what it shows —
interface objects, official components and nested components set to show
theirs — is Bridge `componentContents`, the same in Studio and an exported
page. A nested component placed from a file follows the file in Studio
(`config.link`, DEC-089).

A component also publishes parameters
([DEC-100](../DECISIONS.md#dec-100--a-parameter-is-a-first-class-endpoint-every-module-publishes-one-surface-and-controls-bindings-and-code-reach-it-the-same-way)):
its shell's `parameters` option declares them, the shell owns their handles
and lists them as its `params`, and a `PublishedParameter` inside borrows one
by name. [Parameters](PARAMETERS.md#published-parameters) owns that contract.

## Layout

`layout.presentation` lists the modules the presentation view shows and where;
`layout.comments` holds text notes per context; `layout.groups` lists modules
selected and moved together (a module belongs to at most one group).
A position in `layout.modules` or `layout.presentation` may carry `width` and
`height` in canvas pixels: the size a user gave the box, which its element
fills; without them the box takes its natural size
([DEC-079](../DECISIONS.md#dec-079--a-layout-records-a-resized-boxs-size)).
Grid snapping, keeping boxes apart and arranging them by their cords are
editor behavior, not project data.

A box sizes what it holds
([DEC-080](../DECISIONS.md#dec-080--a-box-sizes-what-it-holds)). A control
fills its box: the whole box is the button, the track or the dial. A view is
as wide as its box and, in a box with a recorded size, draws as tall as the
box, with its readouts and tools kept. The Bridge's `controlSize` and each
component manifest's `width` give the natural sizes an editor and `mountComponent` both use,
so an interface looks the same where it is designed and where it runs. A dial
turns by dragging: up or right raises the value.
`ModuleProjectRuntime.updateLayout` changes any of them without rebuilding.

## Presets and interpolation

`PresetBank` stores values by key in numbered slots and recalls one, blends
two (`between`) or blends any by weight (`interpolate`): numbers and equal-
length arrays blend linearly, anything else takes the heaviest slot's value.
`captureParameters` and `applyParameters` read and write every parameter of a
set of modules as `moduleId.parameterId`.

The `preset` object captures, from the other modules of its context's
registry, every parameter and the value of each control that holds one: a
toggle, a number, slider or dial, a range slider, a menu, tabs or list, a row
of sliders, a drawn curve and a matrix. Recalling a control makes it output, as
in Max, a matrix every cell. What a plot draws, a text field or a message box
says, a buffer holds and where an interpolation pad stands is data or a source
of blends, not a setting, and is left alone. A timed recall or blend sets the
parameters at its time; the controls send at once, with that time. It takes a slot number to recall, `store n`, `clear n`, `interp a b f`
and `weights …`, and saves its slots in its state. `nodes` places nodes on a
unit square; moving its cursor outputs one weight per node, which `weights`
turns into a blend.

## Mappings

`project.mappings` maps a source — a MIDI controller (`cc`, with an optional
channel), `pitchbend`, `program`, channel `pressure` or a computer `key` — to a parameter endpoint,
with an optional range. `ControlMappings` applies `ControlEvent`s: a controller
or bend sets the parameter across the range, a key flips it between the ends.
`learn(target)` maps the next event to a target, replacing its previous
mapping. `ModuleProjectRuntime.updateMappings` stores the list without a
rebuild, and `control(event)` applies it, with the project's `bindings`, to
the events a host hands it ([Parameters](PARAMETERS.md#bindings)), so a
mapping works in an exported component. Score's `MidiControlSource` turns a Web MIDI input into control events
and into `cc`, `bend` and `program` messages on its `controls` port.

## Acceptance scenarios

| ID | Scenario |
|---|---|
| ORG-A1 | A number into a component's inlet, doubled inside and sent out of its outlet, arrives doubled |
| ORG-A2 | Audio passes through `inlet~` and `outlet~`; an unwired object inside still sounds |
| ORG-A3 | Encapsulating three objects keeps every message, audio, note and source path working |
| ORG-A8 | Notes and a source cross a component's edge both ways; a view inside follows a player outside (DEC-089) |
| ORG-A9 | A nested component set to show its contents shows its official components in Studio and an exported page |
| ORG-A4 | Presentation shows only the placed controls, operable, without ports or cords |
| ORG-A5 | Two stored presets recall their values and output; `interp` and `nodes` blend them |
| ORG-A6 | Learning a controller or key and moving it drives the parameter across its range |
| ORG-A7 | Copy, paste, align, group and comments keep their results through save and reopen |
