# Music software in the App layer — 2026-12-05

The order of work for the [App layer](../design/APP-LAYER.md), with a
companion for the
[Component layer](2026-12-05-component-layer-music-software.md). It was
written as a proposal and **accepted by the repository owner on 2026-12-05**,
who took its recommendation on every open choice. The contract moved to the
design document, the choices to DEC-141, DEC-142, DEC-143, DEC-144, DEC-145
and DEC-146 in [Decisions](../DECISIONS.md), and delivery to
[STATUS](../STATUS.md) APPS-01. This file keeps what is dated: the baseline
the contract was written against, the App editor's interface as planned, the
phases and the choices as they were decided. P numbers are the rules of the
App layer, K numbers those of the Component layer.

## Baseline

Public `dev` at `4975de79`; private `WebMusic-studio` `dev` at `1c5e214`.
Read from source and exercised in a browser on 2026-12-05 (Design, the
Inspector and Preview of the App editor; nothing was played or changed).

| Layer | What is there | What stops application-grade software |
|---|---|---|
| App editor (private `apps/studio/src/app/`) | A page of `box`, `text`, `image` and `component` nodes laid out as flex rows and columns in `layout.page`; components from the Library; `follows`, `hears` and `notes from` chosen in the Inspector; a component's published parameters shown there; a theme; Preview; an export as `index.html`, `runtime.js` and assets; assistant operations | It binds only the `source`, `audio` and `note` families and refuses `message`; text is static; a node cannot be pressed; one page, no scenes, no condition; flex only, no layers, grid or breakpoints; nodes move by toolbar buttons |
| Components and objects | Thirty-five official component manifests in Bridge `/component`; Studio's objects over the packages' modules, among them `metro` on the beat grid, `seq`, `transport`, `js` in a Worker with timed output, `dsp` on the audio thread, `poly`, buffers, MIDI, `gamepad`, `hid`, OSC and `wam`; project `bindings`, `mappings`, `automation` and published parameters | A nested component's ports are `in0`, `out1`: an app cannot name what it chooses. No analyzer has an output. No module compares a gesture with an expected time. No module commands the Session by message |
| Session ([shared clock](../../platform/shared-clock-injection.md)) | One Session for a project; one writer; borrowed scheduling with invalidation; `MUSICAL_TIME` with one tempo and meter; message clocks with a 50 ms lookahead and logical times; `play(when)`; `TempoClock.nextGridTime` | Pointer and key gestures carry no time, and a MIDI note carries `performance-seconds` that nothing maps to the audio clock; no latency is read or calibrated; `seek` and `setLoop` take no time; one tempo, no anchor, no changes |
| Workstation parts | Players, `rack` and `mixer` with 1 to 16 inputs, inserts, `recorder`, `take`, an editable `roll` and `clip`, Kernel `Sequence` with note and message tracks, `renderModuleGraph` | No clips on tracks, no arrangement surface, no lane for the project's `automation`, no delay compensation ([STATUS](../STATUS.md) SEQ-01, AUDIOEDIT-01) |
| Audio computation | `dsp` with spectral frames and WebAssembly; Audio Analyze API for pitch, onsets, tempo, key, loudness and transcription in a worker; live analyzers | Results are drawn and go nowhere; `js` reaches no buffer; nothing plots computed data |

The Session, the module project and `mountComponent`'s `place` already carry
an app. The gaps are in what an app may choose, in the time of a gesture, and
in three missing surfaces.

## The App editor's interface

One window, by [Visual design](../design/VISUAL-DESIGN.md): monochrome,
square, icon toolbars, adjustments in cards over a scrim, no prose in the
workspace. The look of the app being designed is its author's (DEC-101).

```text
App  Design | Preview        [ play stop loop | 1.1.000 | 120 4/4 | click | latency ]   Inspector Console Theme Agent File ?
---------------------------------------------------------------------------------------------------------------------------
Layers | Data  |  Title · Play · Result  +                         wide | narrow |  Inspector
               |                                                                 |   Content
 Play          |   +---------------------------------------------------------+  |   Connections
   box         |   |                     the page                            |  |     Streams · Values · Events
   lane view   |   |                                                         |  |   When … do …
   text        |   +---------------------------------------------------------+  |   Shown while
               |                                                                 |   Layout · Size · Face
               |  Connections | Events | Output                                  |
```

| Part | What it does | New or changed |
|---|---|---|
| Session bar | Plays the app's Session while designing; shows position, tempo and meter; an editor's click; opens the latency check. It is the editor's, not part of the app | New (phases 1, 4) |
| Scenes strip | A tab for each scene; add, name, order; the page shows the chosen one. A switch for the wide and the narrow page | New (phase 3) |
| Layers | The page tree, by scene; drag to move and nest; a mark on a node that acts or is conditional | Changed (phases 2, 3) |
| Data | The app's values with type, range and first value; the Session's values and events; each component's published face. Each row shows its live value in Design | New (phases 1, 2) |
| The page | Select, drag to move, edit text in place, drop a component from the Library where it goes; a value field is a chip in the text | Changed (phases 2, 3) |
| Inspector | One order for every node: Content, Connections (Streams, Values, Events), When … do …, Shown while, Layout, Size, Face. A row reads as a sentence | Changed (phases 1 to 3) |
| Endpoint picker | The one card that answers "from what?" and "to what?": grouped by component, the Session and the app; a search field; a mark for stream, value or event; the unit and range of a value; the live value | New (phase 1) |
| Connections | A table of every choice in the app: from, to, kind, when, state. A row selects its owner; unresolved rows come first. It replaces what cords show in a graph | New (phase 1) |
| Events | Messages as they cross, with their bar, beat and tick and their lateness against the clock, from `runtime.observe` | New (phase 4) |
| Preview | The app through `mountApp`, at phone, tablet and desktop sizes | Changed (phase 2) |
| Templates and tutorials | Tap along, Small workstation, Listening tool, each with a tutorial that builds it | New (phases 4, 6, 8) |
| Assistant | An operation for every new command, so the agent builds what a person can | Each phase |

## The Component editor's interface

The companion plan,
[Music software in the Component layer](2026-12-05-component-layer-music-software.md),
owns it: a component's four parts, its published face (P2 in full), the bench
it is tried on, what each editor owns, the assistant's operations, and the
findings of a review of the editor on 2026-12-05. The phase tables below name
those findings by number: C1 to C12 for the editor, G1 to G6 for its
assistant.

## Development sequence

Ten phases. Each ends with unit tests that fail without it, the reference
pages of every new public member, `npm run check` in the public tree and the
private suites, a group of manual checks in the private runner with their
Chinese readings, mounted in a browser before hand-off, and the owner's
acceptance in conversation
([Development](../DEVELOPMENT.md#version-workflow)). Function and interface
are delivered together in every phase.

| Phase | Delivers | Size | Needs |
|---|---|---|---|
| 0 | The contract. Done on 2026-12-05: the owner's answers, DEC-141 to DEC-148, the two design contracts and STATUS APPS-01 | Small | — |
| 1 | Everything published can be chosen | Medium | 0 |
| 2 | The page shows and acts; `mountApp` | Large | 1 |
| 3 | Scenes, layout and direct editing | Medium | 2 |
| 4 | Time for interaction; **Tap along** | Large | 2 |
| 5 | A tempo with a downbeat and changes | Large | 4 |
| 6 | Measurements and computation; **Listening tool** | Medium | 2 |
| 7 | The arrangement | Large | 5 |
| 8 | Documents and bounce; **Small workstation** | Medium | 7 |
| 9 | A picture drawn by code; release gates | Medium | 2 |

Phases 3, 4 and 6 depend only on phase 2 and may run in separate worktrees.

### Phase 1. Everything published can be chosen

| Work | Tasks |
|---|---|
| Packages | Boundary channel names and descriptions; `componentPorts` returns them; `SessionControl` with its restore registration; reference pages |
| App editor, function | Bind `message` ports; follow a value by a binding with ranges and a curve; hold one `SessionControl`; choose among several candidates instead of leaving a new component unconnected |
| App editor, interface | The endpoint picker; an Inspector profile of its own, with Connections in three groups and no graph fields (C2); the Connections table; the Data tab's read-only lists; the Session bar's transport and position |
| Component editor | The App profile removed (C1); the Published section, where a stream, a value or an event is named, described and ordered (C3); tempo and meter named as the Session it is tried on (C5); one count of cords (C11); cards in place of native dialogs (C12) |
| Assistant | App: `app.bind` for events, `app.follow` for values, `app.connections`. Component: naming a port and reading what is published, `debug.signal` (G2), and the operations a person has and it lacks (G1) |
| Done when | A component of objects sends `result` from a named outlet; in an app that outlet drives another component's inlet and a parameter, with no cord, and the exported page does the same |

### Phase 2. The page shows and acts; `mountApp`

| Work | Tasks |
|---|---|
| Packages | Bridge `/app`: the page schema with a version, `mountApp`, value fields, gestures, actions, `when` filters, Shown while, the app's values; the page sources |
| App editor, function | Preview and export through `mountApp`; add, type and remove the app's values; fields in text; interactions on a node |
| App editor, interface | A value chip in text and its format card; the When … do … list with an action card; the Shown while row; the Data tab's value editor with live values; Preview sizes |
| Component editor | The bench on Debug and Run, shared with the App editor's Data tab (C4); text, pictures and the stage on the Interface page (C6); a template and a tutorial for a component made for an app (C10) |
| Assistant | `page.field`, `page.when`, `page.shown`, `app.value`; the bench's operations; the Console on the operations (G3); the page interface (G4); the hand-over between the two assistants (G5) |
| Done when | A box pressed starts the Session, a text shows a component's value as it changes, a box is shown only while a value is on, and the exported page behaves as Preview did |

### Phase 3. Scenes, layout and direct editing

| Work | Tasks |
|---|---|
| Packages | Scenes and the address fragment; grid, stack, pin and stage; the narrow style set; motion from a value, read each frame |
| App editor, function | Scenes as first-level boxes; drag on the page and in Layers; text edited in place; images kept as project assets; a component's arguments carried from the Library |
| App editor, interface | The Scenes strip; the wide and narrow switch; layout controls for the four layouts; drop marks; the motion row of Face |
| Done when | An app of three scenes changes scene without a gap in what sounds, lays out on a phone, and a picture pulses on the Session's beat with no code |

### Phase 4. Time for interaction

| Work | Tasks |
|---|---|
| Packages | The input clock; gesture times from UI Kit controls and page gestures; `when` on Session commands and `Quantizer`; `judgeTiming` and `TimingJudge`; the key source; Score's note stream; `lanes` and played notes on the waterfall; the latency check component |
| App editor, function | Actions on the next beat or bar; keys as page events; the device's offset kept by the editor and by an exported app |
| App editor, interface | The Session bar's click and latency check; the timing choice in the action card; the Events view with positions and lateness |
| Component editor | `judge`, `quantize`, `notes`, `key`, `latency` in a Time family with the timers and the sequence (C7); a judge's windows as an adjustment card; position, lateness and scheduled notes on the Debug page (C8) |
| Template | **Tap along**, with its tutorial |
| Done when | Tap along is built by choices alone; unit tests place a gesture within one render quantum of its time under a stand-in clock; on the owner's device the judged error of a steady tap stays inside the tightest window after calibration |

### Phase 5. A tempo with a downbeat and changes

| Work | Tasks |
|---|---|
| Packages | Session tempo anchor and changes in the project schema; `MusicalTimeSource`, `Metro`, `SequencePlayer`, the Session LFO and the metronome over them; tempo from a score in Bridge |
| App editor | The Session bar's "tempo follows" choice; the Data tab shows the tempo's source |
| Done when | With the tempo following Arabesque No. 1's score, `beat` and a `4n` timer stay on its beats through every tempo change, across a seek and a loop |

### Phase 6. Measurements and computation

| Work | Tasks |
|---|---|
| Packages | Analyzer outputs and their manifest ports; the offline analysis job; tempo from a beat analysis and onsets to a note track; buffer functions for a script; `plot` |
| App editor | Analyzer outputs in the picker with live values; an Analyze action on a recording in the Data tab that fills the tempo or a chart |
| Component editor | `analyze`, `plot`; a script's buffer functions in its editor's completion |
| Template | **Listening tool**, with its tutorial |
| Done when | A microphone's pitch and level drive a text, a picture and a parameter; an analysis of Arabesque No. 1's recording sets the Session's tempo and makes a chart the judge accepts |

### Phase 7. The arrangement

| Work | Tasks |
|---|---|
| Packages | Clip tracks in Kernel; Audio and Score clip sinks; the UI Kit timeline presenter; the Bridge component with automation and tempo lanes; a take or a recording placed as a region |
| App editor | The arrangement in the Library with its settings; its track outputs in the picker as a desk's inputs |
| Component editor | A `seq`'s lane editor in a card on its box, on the timeline presenter (C9) |
| Done when | Regions of Arabesque No. 1's MIDI and recording play in time on one Session, are moved, trimmed and split with undo, loop without a gap, and an automated value follows its lane |

### Phase 8. Documents and bounce

| Work | Tasks |
|---|---|
| Packages | `AppHandle.save()` over edited scores, sequences, takes and values; the document stores; `export audio` through `renderModuleGraph` |
| App editor | `save`, `open`, `new` and `export audio` as actions; a notice for what an offline render cannot include |
| Template | **Small workstation**, with its tutorial |
| Done when | A user of the exported workstation records, edits, closes the page, reopens the document and exports a WAV that matches what played |

### Phase 9. A picture drawn by code; release gates

The drawing module and its `canvas` word; then the gates of
[Publishing](../release/PUBLISHING.md#release-gates) for whatever version
the owner assigns.

## Choices decided on 2026-12-05

The owner took the recommendation on each.

| # | Choice | Decided | Not taken |
|---|---|---|---|
| 1 | Where an app's own values live (P4) | Parameters the project publishes at its own level, with the speakers and the Session's control as the only non-components | Values kept in the page, which bindings cannot target |
| 2 | Whether a page node may be pressed (P5) | Any node | Only components take gestures; a button is always a component |
| 3 | How much a `when` may decide (P5) | A filter on the event's word and one comparison of its first number | An expression through `compileExpr`; or none, with every condition in a component |
| 4 | The page's schema and runtime in the packages (P6) | A new Bridge entry `/app` | Inside `/component`; or kept private, with exported apps carrying a copy |
| 5 | A chart is a score, and the lane view is the waterfall (P7) | Yes | A neutral lane view over a Kernel sequence |
| 6 | The arrangement as a component of the packages (P9), refining DEC-095 | Yes, composed in Bridge over a neutral UI Kit timeline | Audio-only first; or Studio-only, which leaves workstations out of apps |
| 7 | The order of the three kinds of software | Interaction on the beat, then computation, then the workstation | The workstation first: phases 5, 7 and 8 before 4 and 6 |
| 8 | The drawing module (P11) | Last phase | Dropped; or earlier, before the tempo work |
| 9 | Names: `SessionControl`, `TimingJudge`, `Quantizer`, the `/app` entry, the latency component and the arrangement's tag | As written in the contract | — |
| 10 | Whether an editor's operations may be called from outside the page (G4) | Yes, behind a development setting and through the gateway, for external agents and automated tests | Only the built-in assistant |

