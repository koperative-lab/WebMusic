# The Component layer: a component's face, its trial and its operations

Status: implemented; the owner's acceptance is open
([DEC-147](../DECISIONS.md) and DEC-148, 2026-12-05). What stands after the
word **Target**, to the end of its sentence, is accepted and not built;
[STATUS](../STATUS.md#apps-01-accepted-and-not-built) APPS-01 lists it and
what is still to accept. The
[dated plan](../plans/2026-12-05-component-layer-music-software.md) holds the
order of work, the Component editor's interface and the findings of the
review it was written from. It is the companion of the
[App layer](APP-LAYER.md), which owns the layer contract and what the
packages add. The editors are applications of the private repository
(DEC-072); this document owns the product contract, and
[`@webmusic/bridge/component`](../../doc/src/content/docs/bridge/api/component.mdx)
the reference of the members.

## User task and boundary

**An app chooses; a component computes.** Every count, comparison, sequence,
sound and picture of a piece of music software that the packages do not ship
is a component someone builds. So the Component editor has two jobs: to build
a component from objects, and to prove it through the face an app will see,
before any app holds it.

What the three reference apps of the [App layer](APP-LAYER.md#user-task-and-boundary)
ask a person to build here, beside the official components they place:

| Reference app | Built in the Component editor | Its face |
|---|---|---|
| Tap along | A judging component: a score's notes and the played notes in, graded results out | Streams `expected`, `played`; events `result`, `finished`; values `score`, `combo`, `accuracy`; an inlet that takes `reset` |
| Listening tool | A measuring component: a sound in, what was measured out; an authored effect | Stream `input`; events `onset`, `pitch`; values `threshold`, `amount` |
| Small workstation | An instrument and a channel strip of the author's own | Streams `notes`, `output`; values for every control it shows |

## The contract

### K1. A component has four parts, each with one home

| Part | Is | Project data | Home in the editor | What an app gets |
|---|---|---|---|---|
| Logic | Objects and cords, nested components, scripts and DSP | Modules, connections, modulations, bindings | Logic | It runs; an app never opens it |
| Interface | What it shows: a stage, controls, official components, text and media | `layout.presentation`, `stage`, `decorations`, style | Interface | It is drawn in the place the page gives it |
| Face | What it publishes: streams, values and events, by name, and the assets it declares | Edge modules and published parameters at its own level | Published | The list an app picks from |
| Trial | How it is tried: a Session, and what feeds and reads its face | The file's, not the component's | Debug and the run | Nothing: an app brings its own Session and its own choices |

### K2. The face is declared, named and stable

[App layer](APP-LAYER.md#p2-a-component-publishes-by-name) P2 says an app
picks from what a component publishes by name. This is what that needs here.

| What is published | Declared by | Carries | Rule |
|---|---|---|---|
| A stream or an event in | An `inlet`, `inlet~`, `inlet.note` or `inlet.source` module at the component's own level | A name, a one-line description and, for messages, the words it takes | A port keeps its ID (`in<n>`) when it is renamed or moved in the list: a choice made in an app names the ID, and reads the name |
| A stream or an event out | An `outlet`, `outlet~`, `outlet.note` or `outlet.source` module | A name, a description and, for messages, what it sends | The same |
| A value | A `PublishedParameter` (DEC-100) | Its name, label, unit, range, type and choices. **Target:** and a description | Unchanged |
| An asset | The project's assets | Its role | Unchanged |

- **Names are unique on each side** and are words a sentence can use:
  `expected`, `result`, `score`. A port with no name keeps its number.
- **A message port may say its words.** An inlet lists the messages it takes
  (`reset`, `start`, `seek <position>`); an outlet lists what it sends
  (`hit <lane> <ms> <grade>`, `miss <lane>`), as Kernel's own modules describe
  each message input in a sentence. With the words declared, an app's action
  is a pick from a list, not text typed from memory, and an assistant reads
  the same list.
- **One reading.** Bridge `projectManifest(project)` returns a graph-authored
  component's ports with their names, descriptions and words, its published
  parameters and its assets, and `componentPorts` the same ports for a placed
  component. Official manifests carry the same fields.
- **A component has a one-line summary**, as an official one has, kept with
  its file. The Library's listing, the App editor's picker and both assistants
  show it. **Target:** it is written into what the component exports.

In the packages this is a wider shape for a boundary channel: a kind, or an
object with the kind, a name, a description and its words. A project that
gives only kinds reads as it did.

### K3. A component is proven through its face

A person must be able to feed every inlet, turn every value and read every
outlet without adding anything to the component. The packages have the way in:
a project runtime is lent a `boundary`, which the inlets and outlets of the
project's own level reach (Kernel `ComponentBoundary`, the `boundary` option
of `mountComponent`), and the component's Web Audio Module is built on it. The
editor lends one, made with Bridge's `createComponentBench`, and calls it the
bench.

| On the bench | For | Offers |
|---|---|---|
| A message inlet | Events in | A field for message text, and a button for each word the inlet declares |
| A note inlet | Notes in | One key at a time, or the notes of Arabesque No. 1 on the trial Session. **Target:** the computer keyboard and a MIDI device as a keyboard |
| An audio inlet | Sound in | Arabesque No. 1's recording on the trial Session. **Target:** or the microphone |
| A source inlet | A score or a recording to follow | Arabesque No. 1's score, or its recording |
| A published value | A value | Its own control, with its unit and range |
| A message outlet | Events out | The last message, its time and its position in bars, beats and ticks; a count |
| A note outlet | Notes out | The notes held, and the last one with its time |
| An audio outlet | Sound out | A level, and the speakers while it is being tried |

The bench is the trial's, so what it feeds is kept with the file as the
editor's own data and is no part of the component an app receives. The App
editor's Data tab lists what a placed component publishes, with its values.
**Target:** it shows the bench's panel, read-only where the app's choices
already feed an inlet.

### K4. The Session a component is tried on is not the component's

A component placed in an app follows the app's Session; placing it carries no
tempo. In the editor, tempo, meter, loop and position are the trial's. They
are named so, and a component that needs a tempo of its own says so through
what it publishes or through the Session's control (App layer P3), which an
app may or may not connect.

### K5. One set of commands

Whatever builds a component is a command of the one controller, and every
such command is an operation: a person's tool, the assistant's tool, a line in
the Console and a step of an automated test are the same call. A command with
no operation is a defect, and a test holds the two lists together.

## What each editor owns

| Concern | Component editor | App editor | Shared piece |
|---|---|---|---|
| Objects, cords, scripts, DSP | Yes | Never: no object, cord or script | — |
| A component's interface | Lays it out | Shows it as it is, in a place it sizes | The run and Preview both mount through the packages |
| What a component publishes | Declares it | Picks from it | The face panel: Published here, Data and the bench's read-only form there |
| The Session | Tries a component on one | Owns the app's | The Session bar's controls |
| Connections | Cords inside a component | Follows, When … do …, Shown while | The endpoint picker, which the binding card here may use too |
| Page, scenes, gestures | Never | Yes | — |
| Style | A component's own theme, rules and skins | The app's theme; each component follows it or keeps its own (DEC-090) | The Theme panel |
| A selected component's settings | Arguments, attributes, appearance, and its place in a graph | Attributes, appearance, and its place on the page | The Inspector's Options and Appearance sections; the graph's Layout and its ports and cords are this editor's alone |
| Files | Components | Apps | One File sheet lists both; each opens in its editor |
| Library | Places a component in a graph | Adds one to a page | One catalogue |

Two rules follow. The App editor shows no graph field — no ports and cords
list, no X, Y, W, H — and the Component editor carries no profile for apps.

## Operations

An operation has a name, a sentence, a JSON Schema for its arguments and an
effect (`read`, `layout`, `structure`, `runtime`, `file`, `export`). A gateway
checks the arguments, asks the user before a file is opened or anything is
downloaded, runs the operation as one undo step and records who asked, what
for and what changed. Each editor has its own set, apart as the editors are.

| Rule | Means |
|---|---|
| Parity (K5) | Every command that builds a component has an operation. Watches and breaks stay a person's |
| It can check what it cannot perceive | An operation returns what a person would hear or see as numbers: the level of an outlet, what an outlet last sent, where boxes overlap |
| It reads the face as an app does | The same reading as the Published section and the picker |
| One vocabulary | The Console's script line calls the operations; `patch.*` stays as names for them |
| A way in for tools | With a development setting on, a page lists and calls the operations through the same gateway and record, for an external agent and for automated tests |
| The two assistants hand work over | The App editor's assistant asks for a component with a brief; the Component editor opens a new file with that brief as the conversation's first message; the finished file returns as a pending choice to add |

## Compatibility

A boundary channel given as a kind reads as today, so every saved component
opens unchanged and a project that names a channel is refused only by a
Kernel older than the one that adds names. Port IDs do not change, so every
cord and every app's choice holds. What the bench feeds and the component's
summary are kept with Studio's file, beside the project, and the packages
read neither.

## Acceptance scenarios

| ID | Scenario | Phase |
|---|---|---|
| COMP-A1 | A channel with a name, a description and words round-trips; one given as a kind reads as before; a duplicate name on one side is refused | 1 |
| COMP-A2 | `projectManifest` and `componentPorts` return the same names for a component's file and for the same component placed | 1 |
| COMP-A3 | Renaming or reordering a published stream changes no ID and breaks no cord, here or in an app that holds the component | 1 |
| COMP-A4 | Every command of the controller that edits a component has an operation; the test names any that has none | 1 |
| COMP-A5 | `debug.signal` reports silence for a component that makes no sound and a level for one that does | 1 |
| COMP-A6 | A host's boundary feeds a message, a note, a sound and a source into a project's own level and reads each kind out | 2 |
| COMP-A7 | A file tried on the bench exports the same project as one never tried | 2 |
| COMP-A8 | A gesture fed on the bench reaches the component with its time; a judge's result is read with its position | 4 |

Heard sound, a real MIDI device, touch and a screen reader on the bench are
the runner's manual checks.

## Outside this contract

The graph editor's canvas as a UI Kit presenter (STATUS LAYER-01); a
component's own undo across files; community components, which still have no
place that holds them; and everything the App layer leaves out.
