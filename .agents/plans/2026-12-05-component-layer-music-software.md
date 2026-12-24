# Music software in the Component layer — 2026-12-05

The order of work for the [Component layer](../design/COMPONENT-LAYER.md),
the companion of
[Music software in the App layer](2026-12-05-app-layer-music-software.md).
It was written as a proposal and **accepted by the repository owner on
2026-12-05**, who took its recommendation on every open choice. The contract
moved to the design document, the choices to DEC-147 and DEC-148 in
[Decisions](../DECISIONS.md), and delivery to [STATUS](../STATUS.md)
APPS-01. This file keeps what is dated: the baseline, the Component editor's
interface as planned, the operations to add, the findings of the review, the
phases and the choices as they were decided. K numbers are the rules of the
Component layer, P numbers those of the App layer.

## Baseline

Private `WebMusic-studio` `dev` at `1c5e214`, public `dev` at `4975de79`.
Read from source and walked in a browser on 2026-12-05, on an origin of its
own with an empty library: Logic, Interface, Debug, the Inspector, both
libraries, Theme, File and the Agent panel.

| Part | What is there |
|---|---|
| Pages | Logic (the graph), Interface (the presentation, with a tray of what is not shown and three widths), Debug (live values, illustration, breaks), and the run of the exported element. Each shows only its own tools |
| Libraries | Objects by family with a filter and each one's usage; components, official and the user's own, placed as one box |
| Inspector | The selection: its ports and cords, its parameters with three actions (make controls, publish, bind), its arguments, its place, its appearance. With nothing selected: counts and a list of objects |
| Console | Output with a script line (`patch.*`, eighteen functions), watched cords, a trace of messages |
| Theme | Tokens, rules, skins, pictures and fonts, and also the stage's size and the text and media of the interface |
| File | Projects of both editors, source, six exports, publishing; six templates and five tutorials |
| Agent | Fifty operations through a gateway that checks, asks and records; guides; a batch suite |
| Bottom bar | Transport, position, tempo and meter |

It keeps a component's job apart from an app's, and these stay: pages named
for their jobs; a Debug canvas that edits nothing; one controller, so every
change by a person, a script or the assistant is one undo step; a parameter's
three actions in one row; objects by a library or by typing.

## The Component editor's interface

By [Visual design](../design/VISUAL-DESIGN.md), as now. What changes is where
things are found.

```text
Component  Logic | Interface | Debug                         Inspector Console Theme Agent File ?
--------------------------------------------------------------------------------------------------
Logic:      [ components | objects | delete | encapsulate | undo redo ]        Inspector, nothing selected
Interface:  [ delete | undo redo | text | picture | stage | widths | run ]       Component  ·  summary
Debug:      [ illustrate | continue | step ]                                      Published
                                                                                   Streams   expected  played
 Bench (Debug, run)   |            the canvas                                      Values    score  combo
  In   expected  [Arabesque]  played [keys]                                        Events    result  finished
  Val  score 1280   combo 12                                                      Assets
  Out  result  hit 3 -12 perfect   2.3.240                                        Tried on   120  4/4
--------------------------------------------------------------------------------------------------
 play stop  1.1.000   tried at 120  4/4                                    14 objects · 10 cords
 Output | Watches | Trace (time, position, late)
```

| Part | Today | Proposed |
|---|---|---|
| Logic | Builds the graph; `inlet` and `outlet` are numbered boxes | The same; an edge box shows its name (`inlet reset`); the Object Library gains a Time family |
| Interface | Places what the tray lists; widths; the run | Also adds text, a picture or a video and sets the stage, from its own toolbar |
| Debug | Live values, illustration, breaks | Also the bench at the canvas's left edge, and notes scheduled ahead of the playhead drawn on their cords |
| The run | The exported element, alone | With the bench, so it is tried as an app would use it |
| Inspector, nothing selected | Counts and a list of objects | The component: its summary, **Published** (streams, values and events, each named, described, ordered and removed there, with a message port's words), its assets, and what it is tried on. The object list stays below |
| Inspector, an edge object | Layout only | Its name, description and words |
| Theme | Tokens, rules, skins, assets, stage, text and media | Tokens, rules, skins and assets |
| Console | Output, Watches, Trace in seconds | The Trace also shows position and how late a message was handled; the script line calls the operations |
| Bottom bar | Tempo and meter, unlabelled | The same controls, captioned as the trial's |
| File | Six templates, five tutorials | Also a template and a tutorial for a component made for an app; a component's card offers "Use in an app", which opens the App editor with it as a pending choice |
| Object Library | Sources, Notes, Effects, Control, Messages, Interface, Organize | Also Time: the timers, `seq`, `transport` and the MIDI clock with `session`, `quantize`, `judge`, `key` and `notes` |
| A `seq` box | Edited by messages | A lane editor in a card on the box, on the UI Kit timeline presenter |

## Operations to add

By the rules of [Operations](../design/COMPONENT-LAYER.md#operations). The
Component editor has fifty operations today and the App editor twenty-four.

| Operation | Does | Phase |
|---|---|---|
| `published.read` | The component's face: every stream, value and event with its ID, name, description and words, and its assets | 1 |
| `published.set` | Name, describe, order or remove a published stream or event; set its words; set the component's summary | 1 |
| `debug.signal` | The peak, RMS and a few bands of an audio outlet over a moment, from the runtime's signal probe | 1 |
| `graph.place_component` | Place one of the user's own component files as a nested component that follows its file | 1 |
| `layout.group`, `layout.comment` with an ID, `transport.seek`, `transport.loop` | Group and ungroup; change or remove a comment; seek and loop the trial Session | 1 |
| `snippet.save`, `snippet.place` | Keep and place a snippet | 2 |
| `interface.media`, `style.skin`, `style.font` | A picture or a video in the interface; a control's skin; a font | 2 |
| `bench.feed`, `bench.read` | Feed an inlet or turn a value from the bench; read what each outlet last sent, with its time and position | 2 |
| `sequence.read`, `sequence.edit` | A `seq`'s tracks and events | 7 |
| One for each object word a phase adds | Reached through `graph.add` and the catalog; a guide for the tools of time | 4, 6 |

## Findings of the review

What the contract asks and the editor does not yet do. The phase tables of
both plans name these by number.

| # | Finding | Seen | Change | Phase |
|---|---|---|---|---|
| C1 | The App profile of DEC-091 is still inside the Component editor's window | `main.ts` branches forty times on a `data-profile` no page sets (STATUS LAYER-01 lists its removal) | Remove it | 1 |
| C2 | The App editor shows the Component editor's Inspector whole | A component selected in an app has two Connections sections — ports and cords, then `follows` and `hears` — and the graph's Layout (X, Y, W, H, Auto size) | An Inspector profile for an app, by [What each editor owns](../design/COMPONENT-LAYER.md#what-each-editor-owns) | 1 |
| C3 | A component's face has no place of its own | With nothing selected the Inspector shows counts and a list. Inlets and outlets are numbered (`message in 1`), an unnamed nested box reads `component`, and published parameters are found object by object | The Published section (K2) | 1 |
| C4 | A component cannot be tried through its face | Nothing feeds an inlet or reads an outlet from outside. The assistant can send a message to an inlet (`object.send`); a person cannot | The bench (K3) | 2 |
| C5 | Tempo and meter read as the component's | They are saved with the file; placing a component in an app carries no tempo | Captioned as the trial's (K4) | 1 |
| C6 | What the interface holds is filed under Theme | Stage size and Text and media are sections of the Theme panel, below forty tokens, the rules and the skins; the Interface page's toolbar adds neither. The assistant's operations call them `interface.text` and `interface.layout` | They move to the Interface page | 2 |
| C7 | The tools of time are spread over three families | `metro` and `transport` are Messages, `seq` is Notes, `lfo` and the MIDI clock are Control | A Time family | 4 |
| C8 | The trace has no musical time | A row's time is seconds; nothing shows position, lateness or what is scheduled ahead | Position and lateness columns; scheduled notes on the Debug canvas | 4 |
| C9 | A `seq` is edited by messages only | STATUS SEQ-01 leaves its editor to Studio | A lane editor in a card | 7 |
| C10 | No starting point for a component made for an app | Six templates and five tutorials, each on an instrument, an effect or the editor itself; the starter shows nothing in its interface (0 shown, 6 not shown) | A template and a tutorial with named ports, a published value and the bench; the starter shows its roll and keys | 2 |
| C11 | Two counts of one thing | The Inspector says 12 cords and the bar 10 for the starter, 11 and 9 after one encapsulation; the cause was not traced | One count | 1 |
| C12 | Native dialogs | `prompt` names a snippet; `confirm` deletes a project and reverts a score | Adjustment cards | 1 |
| G1 | A person can and the assistant cannot: place one of the user's own component files, save and place a snippet, edit a skin, add a font, a picture or a video, group, change or remove a comment, seek and loop | | The operations above | 1, 2 |
| G2 | It cannot hear | | `debug.signal` | 1 |
| G3 | Two vocabularies drive the editor: `patch.*` and the operations | | The Console calls the operations | 2 |
| G4 | Nothing outside the page can call an operation | | The page interface, behind a development setting | 2 |
| G5 | The App editor's assistant cannot make the component an app needs | | The hand-over | 2 |
| G6 | New commands need operations | | The parity test (K5) | Each phase |

## Development sequence

The phases are those of the
[App-layer plan](2026-12-05-app-layer-music-software.md#development-sequence);
this is the Component layer's share of each. Every phase ends as that
document says: tests that fail without it, references, `npm run check`, the
private suites, runner checks with their Chinese readings mounted in a
browser, and the owner's acceptance in conversation.

### Phase 1. The face

| Work | Tasks |
|---|---|
| Packages | A boundary channel as a kind or an object with name, description and words (Kernel `/module`); `projectManifest` and `componentPorts` return them (Bridge `/component`); reference pages |
| Function | Name, describe, order and remove what is published; an edge object takes its name as its argument; a component's summary kept with its file; the App profile removed (C1); one count of cords (C11) |
| Interface | The Published section; the edge object's rows in the Inspector; the trial's caption on tempo and meter (C5); cards for the three native dialogs (C12) |
| Assistant | `published.read`, `published.set`, `debug.signal`, `graph.place_component`, grouping, comments, seek and loop; the parity test |
| Done when | A component of objects publishes `reset`, `result` and `score` by name with their words; the App editor lists them so; renaming one keeps an app's choice; the assistant reads the same face and reports an outlet's level |

### Phase 2. The bench

| Work | Tasks |
|---|---|
| Packages | None new: the bench is built on the `boundary` a runtime is already lent. A Bridge test that a host's boundary feeds and reads every channel kind of a project's own level |
| Function | The bench's feeders and readouts (K3), kept with the file as the trial's; text, pictures and the stage on the Interface page (C6); "Use in an app" from a component's card |
| Interface | The bench on Debug and on the run; two tools and the stage on the Interface toolbar; Theme without them; a template and a tutorial for a component made for an app (C10) |
| Assistant | `bench.feed`, `bench.read`, snippets, media, skins and fonts; the Console on the operations (G3); the page interface (G4); the hand-over (G5) |
| Done when | The judging component of the reference app is fed Arabesque No. 1's notes and a person's keys on the bench, its `result` is read with its position, and nothing was added to the component to do it |

### Phase 4. The tools of time

| Work | Tasks |
|---|---|
| Packages | Those of the App-layer plan's phase 4 |
| Function | `session`, `quantize`, `judge`, `key`, `notes` and `latency` as object words; a gesture on the bench carries its time |
| Interface | The Time family (C7); a judge's windows in an adjustment card; position and lateness in the Trace, and scheduled notes on the Debug canvas (C8) |
| Assistant | A guide for the tools of time; tasks in the batch suite that build a component for an app |
| Done when | The judging component is built from the Time family alone and its grades on the bench match a stand-in clock's truth |

### Phases 6 and 7

Phase 6: `analyze` and `plot` as object words, a script's buffer functions in
its editor's completion, and analyzer outlets on the bench. Phase 7: a
`seq`'s lane editor (C9) with `sequence.read` and `sequence.edit`.

## Choices decided on 2026-12-05

The Component layer's own; the shared ones are in the
[App-layer plan](2026-12-05-app-layer-music-software.md#choices-decided-on-2026-12-05).
The owner took the recommendation on each.

| # | Choice | Decided | Not taken |
|---|---|---|---|
| K-1 | Whether a message port declares its words (K2) | Yes, optional | Names and descriptions only; an app's action is typed |
| K-2 | Where a published stream is named | On its edge module, listed by the shell, with a stable ID | A list on the shell alone, which a nested component's inside cannot read |
| K-3 | Where the bench's settings and the summary are kept (K3) | With Studio's file, outside the project | In the project's layout, which every host would then carry |
| K-4 | Where the stage, text and media are edited (C6) | The Interface page | Theme, as now |
| K-5 | The bench's place | A column of the Debug page and of the run | A part of the Console, on every page |
| K-6 | The names: Published, bench, Time | As written | — |

