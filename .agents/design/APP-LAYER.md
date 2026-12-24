# The App layer: choices, the page, time and documents

Status: accepted direction, nothing implemented
([DEC-141](../DECISIONS.md), DEC-142, DEC-143, DEC-144, DEC-145 and DEC-146,
2026-12-05). [STATUS](../STATUS.md) APPS-01 owns delivery, and the
[dated plan](../plans/2026-12-05-app-layer-music-software.md) the order of
work, the App editor's interface and the baseline it was written against.
The [Component layer](COMPONENT-LAYER.md) is its companion: what a component
publishes and how it is proven. The editors are applications of the private
repository (DEC-072); this document owns the product contract and what the
packages add for it. Members named here are targets, not current API: read
the owning references and STATUS before using one.

## User task and boundary

A person with no code editor builds music software of application grade in
Studio, by clear choices in its interface, and exports it as a web page that
runs on the published packages alone. A developer mounts the same app in a
page of their own. Three kinds of software set the bar:

| Kind | What makes it hard | Reference app (phase that completes it) |
|---|---|---|
| Interaction on the beat | A gesture is compared with the music's exact time; things happen on the next beat or bar; the picture moves with the clock | **Tap along** (phase 4): Arabesque No. 1 plays, a lane view shows one part's notes arriving at a line, each key, touch or MIDI note is graded against its note, and the page moves from a title to the game to a result |
| Workstation | Many clips on one timeline, recorded and edited, mixed, automated, saved and bounced | **Small workstation** (phase 8): tracks of note and audio clips, a take recorded into a track, a desk with inserts, one automated parameter, tempo and loop, a document kept and a WAV exported |
| Audio computation | What is measured or computed must reach the page and the graph | **Listening tool** (phase 6): a microphone or a recording is measured live, the measurements drive text, pictures and parameters, an offline analysis fills a tempo and a chart, and authored DSP processes the signal |

Every reference app and template uses Arabesque No. 1 from the owner's
folder, in the format its workflow needs; a chart is one part of its MIDI,
not invented notes.

## The layer contract

The three layers and their vocabulary stay as the owner fixed them (DEC-074,
DEC-081, DEC-092, DEC-097). This contract adds one sentence to each:

| Layer | Stays | Added |
|---|---|---|
| Object | One module of the packages, in a graph | — |
| Component | Portable code with its own interface, made of objects or written in code | **Its face is what it publishes, by name**: streams, values and events |
| App | A page of boxes, text, images and components on one Session, connected by choice | **An app chooses; a component computes.** The page shows values, takes gestures and changes scene; the Session and the app's own values are things to choose from |

An app still holds no object, no cord and no script. A count, a comparison of
many things, a loop or code is a component, built in the Component editor.
That keeps one place for logic and makes the App editor a place where every
decision is a pick from a list.

### P1. Three kinds of endpoint, three kinds of choice

Everything an app wires is one of three kinds of endpoint, picked from one
list:

| Endpoint | What it is in the project | Examples |
|---|---|---|
| Stream | A `source`, `audio` or `note` port | A player's score, a track's sound, a keyboard's notes |
| Value | A parameter: a component's published parameter, the app's own value, a Session value | `volume`, the app's `score`, the Session's tempo |
| Event | A `message` port, a gesture on a page node, a Session event | A judge's `result`, a press on a box, the Session's `bar` |

and every connection is one of three kinds of choice:

| Choice | Reads as | Project data |
|---|---|---|
| **Follows** | "roll follows player", "cutoff follows level" | A `connections` record for a stream; a `bindings` record for a value, with its ranges and curve (DEC-100) |
| **When … do …** | "when judge sends `miss`, flash the box", "when Start is pressed, play on the next bar" | A `message` connection between two components; an interaction in the page for anything a page node or the scene takes part in |
| **Shown while** | "the result box is shown while scene is `result`" | A condition in the page |

A choice between two components is project data the Kernel runtime applies,
so it holds when the project is mounted without its page. A choice that
involves the page is page data, run by the page's runtime (P6).

### P2. A component publishes by name

An app picks from what a component publishes, so what it publishes must read
as words.

- A nested component's `inlet` and `outlet` modules take a name and a one-line
  description; the shell lists them with its channel kinds, and Bridge
  `componentPorts` returns them. A port without a name keeps `in<n>` and
  `out<n>`.
- An official component's manifest gains `message` ports where its Element
  already raises an event: a player's `ended`, a recorder's `take`, a note
  input's held notes, and every analyzer's measurements (P8).
- A component's reference in the Library lists its streams, values and events
  in those three groups.

The [Component layer](COMPONENT-LAYER.md#k2-the-face-is-declared-named-and-stable)
owns how a face is declared: where a name is kept, that a port's ID is stable
when it is renamed, and the words a message port may say.

### P3. The Session is an endpoint of every app

A new Kernel Headless class, `SessionControl`, gives the Session a face a
graph and an app can choose from. A developer uses it in code for the same
reason: beat events with their exact time and commands by message.

| Side | Members |
|---|---|
| Commands (message input) | `play`, `pause`, `stop`, `toggle`, `seek <position>`, `loop <start> <end>` or `loop 0`, `tempo <bpm>`, `rate <times>`, each optionally `at <time value>` (P7.2) |
| Events (message outputs, timed) | `beat`, `bar`, `start`, `stop`, `end`, `loop` |
| Values | `tempo`, `playing`, `rate` (how fast the Session plays, 1 as written), `position`, and `beat phase` and `bar phase` as ramps from 0 to 1 for a picture to follow |

An app's project holds one, as it holds the speakers; the page does not place
it. Position is written as bars, beats and ticks, as seconds, or as a note
value, in the forms message objects already read.

### P4. An app has values of its own

A score, a difficulty or the current scene belongs to the app, not to one of
its components. An app's own values are the parameters its project publishes
at its own level — Kernel's `PublishedParameter`, which
`ComponentHandle.params` already returns and `save()` already writes
([Parameters](../design/PARAMETERS.md#published-parameters)). They take the
types DEC-100 defines: number, integer, enum, boolean and trigger. The page
shows them, choices set them, and a host page reads and writes them. There is
no text value in this contract.

This refines "nothing but components is placed" (DEC-091 rule 2, kept by
DEC-092): an app's project holds its components, the speakers, the Session's
control and the app's values. None of the last three is on the page.

### P5. The page shows, acts and changes scene

`layout.page` gains what a page needs to be the surface of software. Nothing
is positioned by coordinates and nothing loads or runs markup (DEC-092 rules
1 and 5 hold).

| Addition | Contract |
|---|---|
| Value fields in text | A field shows a value or a reading of the last event. Fields, conditions and motion may select a zero-based event argument by `index` (DEC-183). A field has a format: decimals, a unit, an enum's choice, or a position as `bar.beat` or `m:ss`. Text stays text; a field writes no markup, and a line break in a text is one on the page, before its script runs and after. The page follows its outlets before anything in the project acts, so what is sent as it loads is shown and answered |
| Gestures | Any node may be pressed. `press` and `release` are events with the gesture's time on the audio clock (P7.1). The page may also name keys of the computer keyboard as events. A pressable node is a button to assistive technology, takes focus and answers Enter and Space. Every press has its release, wherever the pointer is let go and when the browser takes the pointer or the focus; a key held with Command, Control or Alt stays the browser's shortcut |
| Actions | What a `when` does, in order: send a message to a component's inlet; set, step or toggle a value; command the Session; go to a scene; ask for a document (P10). An action may wait for the next beat or bar (P7.2). A `when` may filter by the event's word or compare its first number; it holds no other logic |
| Shown while | A node is shown while a value is in a state. A hidden node's components keep running: nothing is rebuilt and nothing that sounds stops |
| Scenes | The page's first-level boxes may be scenes. One is shown at a time, by the app's `scene` value; the address fragment follows it. A scene change keeps the Session where it is |
| Motion from a value | Opacity, scale, rotation, translation, text and background hue, width, height, blur, stroke width, inset clipping and numeric `--wm-` tokens may follow a reading through a range and curve. Event readings can select fields or array items, map values, apply a threshold, invert or smooth the transition (DEC-184). `prefers-reduced-motion` turns motion off |
| Layout | A box lays out as a row, a column, a grid of columns, or a stack whose children are layers. A box may pin to an edge of what scrolls, or be a stage of a fixed proportion scaled to fit. A node's style may have a second set for a narrow page |
| A style sheet of its own (DEC-155) | Rules over the page's nodes, nested in the app's root so they reach nothing outside it, with its keyframes and font faces before them, each in the conditions it stands in; the names of both are the document's, and the names of anchors the app's. One reader, which ends strings, comments and blocks where a browser does, serves the check and what is written, so the two cannot differ; a sheet it cannot place with certainty is refused and its author told, one with a declaration outside every rule included, or with what no root holds back: the name of a view transition, a timeline or a printed page, a scroll marker, the place the page round the app first scrolls to, or where its window is dragged by. Before a sheet is used, the rules the browser itself reads in it are looked at as well: if any would leave the app, the sheet is left out and reported |
| Containment (DEC-155) | The app's root contains its layout and its paint: a node placed `fixed` or `absolute` is placed in the app and drawn inside it, so a page anyone made covers nothing of the site that shows it. The root carries this itself, written by script, so it holds whatever that site's policy takes and wherever the root is moved; where the policy takes no style element, the page's rules go in from the script. What is wider than the app is cut at its edge, so a box that holds more scrolls, and an app has no baseline. A pinned box still follows the window. A page that is nothing but the app, as an exported one is, lifts the containment with one `!important` rule of its own |
| Its text and its ground | The app's own text and ground follow the theme its components do, by the tokens for foreground, surface and font, and without them are those of what holds the app. The rule has no weight: a node's style and a rule of the site win. An exported page has the theme before its script runs, and its ground fills the window |

### P6. The page is a public contract: `mountApp`

Showing values, taking gestures and changing scene need code in the exported
page, and an exported app runs on the published packages alone. So the page's
schema and its runtime move from the private editor into Bridge, as a new
entry `@webmusic/bridge/app`.

| Member | Role |
|---|---|
| `parseAppPage(value)` | Reads untrusted page data: the node kinds, the style list and the limits the private editor enforces today, with a `version` |
| `mountApp(container, project, options?)` | Draws the page, mounts the project through `mountComponent`'s `place`, and runs fields, gestures, interactions, conditions, scenes and motion. Returns an `AppHandle`: the component handle, the page and its `scene`; `press`, `release`, `act` and `setScene`, which do what a person or the page does; `read`, which gives what a source of the page reads; `save`, `document`, `load` and `exportAudio` for what is made in it (P10); and `destroy`. What is wrong with a page is told once it stands, so a host may end or replace the app as it hears of it. The container is given back as it was found, by `destroy()` and by a project that does not read. Markup an export wrote is adopted for the page it was written for, and by its first mount alone: any other page is drawn anew |
| `appPageSource(project, options)` | The exported page: its markup and the script that mounts it from the published packages or, with `standalone`, from the runtime and resources it carries, as `componentStandalonePageSource` writes a component |

The App editor's Preview and its export use `mountApp`, so what is previewed
is what is exported. This closes STATUS LAYER-01's open "public schema for an
app's `layout.page`".

### P7. Time for interaction

Five additions to the bus. Each is a Headless class or API a developer uses in
code (DEC-097).

1. **A gesture has a time.** Kernel adds an input clock: it maps
   `performance.now()` and an event's `timeStamp` to the audio clock through
   `AudioContext.getOutputTimestamp()`, so a gesture is placed where it was
   heard, and holds one calibration offset for the device. The browsers do
   not mean the same by that timestamp — Firefox moves both of its times back
   by the output latency and WebKit leaves the latency out — so Kernel reads
   it in one place (`outputStampOf`), for this clock and for the position
   Audio's player is heard at. Messages from UI
   Kit controls and page gestures carry that time. A live note — a key of a
   MIDI keyboard, of the computer's keyboard or on the screen — is on
   `performance-seconds`, with the time of its gesture, and whoever compares
   it with the music places it through this clock (DEC-192). The offset is
   device data a host keeps; it is not project data. An official component
   measures it: clicks on the Session, taps from the user, the offset as a
   result.
2. **Commands on the grid.** `pause`, `setRate` and `setLoop` take `when`, a
   moment ahead or ago, and act for the place playback has then; `play` arms a
   start for any time ahead. `seek` with a `when`, and a command armed further
   ahead, are still to come. A `Quantizer` module passes a message on at the
   next grid line, with its time. What waits for a line — a message there, an
   action with `at` — waits for the line and not for a clock time reckoned at
   the press: a seek, another tempo, rate or loop puts it on the next line
   from the new place, a pause holds it, and a stop or the Session's end drops
   it. It reads the lines with the reader a metronome uses, so it comes with
   the click also where a dragged tempo passes over the line. In a loop the
   line at the loop's end is the one the next pass begins on; a loop without
   such a line, like a Session that does not play, has nothing to wait for,
   and the action runs at once. A command with a time — one on a line, or one
   a timed message asks for — acts for that time and not when the message is
   delivered: after "when bar 3 begins, pause" the Session stands on bar 3,
   and playing on goes past it without beginning bar 3 again. Such a command
   is told to the Session a hair before its time, at most 40 ms, so that what
   begins on the bar is taken back before it sounds: told once the bar has
   come, the bar's first notes would sound for a moment and be cut. A `play`
   for a time by which the Session plays already changes nothing. The tempo
   map's next line, found through the loop's passes by Kernel's
   `module/transport-reader.ts`, is the one source of "the next beat".
3. **A tempo with a downbeat and changes.** The Session's tempo gains an
   anchor (where bar 1 begins) and optional changes along the Session.
   `MusicalTimeSource` answers through them, and timers, sequences, the
   Session's LFO and the metronome follow. An app chooses what the tempo
   follows: a number, a player's score, or the beat analysis of a recording.
   This is the largest change to existing schedulers and has a phase to itself.
4. **Judging.** Kernel adds `judgeTiming` (API: expected times, a played time,
   windows; returns the match, the error and a grade) and `TimingJudge`
   (Headless): a note input `expected`, scheduled ahead with exact times; a
   note input `played`; a timed `result` output (`hit`, `miss` or `extra`, the
   lane, the error in milliseconds, the grade); and `score`, `combo` and
   `accuracy` as values. Windows, grades and the match by pitch or by lane are
   options. A press is graded at once against the nearest note announced by
   then. The early half of the widest window is longer than any source
   announces ahead, so a press that finds no note waits until none can be
   announced for it, and only then is an extra. The clock of the messages
   itself says how early it calls and which audio it keeps time for
   (`MessageClock.lookahead`, `context`), so a judge a project makes on a
   wrapped clock closes a window when one made in code does. What was
   announced and has not begun is withdrawn when the Session's schedule is
   remade or its tempo changes, and expected where it comes then. A note is
   judged once each time the music plays it: one played before it was withdrawn
   keeps its result, however much later it comes, and one that had begun is
   expected again when the music goes back to it, as a slower tempo does, since
   the Session keeps its place in seconds. Where it comes back within the widest
   window, one press is for both. While the Session is paused the music stands
   still, and the window of a note that has begun with it. The judge knows a note
   by the name its source gives it (`noteId`), as a score and a sequence do.
5. **A score's notes as a stream.** Score adds a Headless source that emits
   the notes of a score, or of one of its parts, on the Session ahead of their
   time. It feeds a judge's `expected`, a MIDI device and any instrument.

The lane view of the reference app is `<score-view type="waterfall">` with
two additions: a `lanes` attribute that maps chosen pitches to equal lanes,
and a note input for what was played, so a hit or a miss is drawn on its note.
A chart is therefore a score: it is edited in `roll`, played by `player` and
saved with the project (DEC-086, DEC-087).

### P8. Measurements leave their analyzers

Every analyzer module gains timed `message` outputs for what it measures, at
a bounded rate: `level` (RMS and peak), `pitch` (pitch, cents, clarity),
`onset` (strength), `bands` (a few spectrum bands), and Score's `chord`,
`key` and `degree`. A binding or a `when` reads them like any event.

DEC-140 adds drum hits, bars, notes, chords, stereo and sections to Audio's
Analyze API. This contract gives such results outputs and converters; it
adds no analysis of its own.

Offline, Audio adds a Headless job over its Analyze API: given a named buffer
and a kind — `tempo`, `onsets`, `key`, `loudness`, `pitch` — it reports the
result as a message of numbers or a list. Two converters in Bridge turn a beat
analysis into the Session's tempo (P7.3) and onsets into a note track. A `js`
script may read and write a named buffer through functions its host offers,
as copies under a size limit. A read-only `plot` control draws a list of
numbers as a line, bars or a map.

### P9. An arrangement is a component

A workstation needs clips on tracks along the Session, and an app holds only
components, so the arrangement surface must be one. This refines DEC-095,
which leaves the timeline editor to Studio: the graph editor stays a tool; an
arrangement with editing is a View, as the piano roll and the clip editor are
(DEC-055).

| Part | Home | Role |
|---|---|---|
| Clip tracks | Kernel `/sequence` | A track kind whose events are regions of something else: an asset or a named buffer with its offset, gain and fades, or a score with its range. Edits stay pure functions |
| Clip sinks | Audio, Score | Each schedules its own regions on the Session's borrowed anchor, with the invalidation the players already use |
| Timeline presenter | UI Kit | Domain-neutral: a ruler on the tempo, lanes, regions, a playhead, and move, trim, split and snap gestures, with a toolbar and adjustment cards by [Visual design](../design/VISUAL-DESIGN.md) |
| The component | Bridge | Composes the three; each track has an audio output for a desk. Lanes below a track edit the project's `automation` for a chosen value; a lane at the top edits the tempo |

Recording into it reuses `take` and `recorder`: a finished take becomes a
region at the Session position where it began.

### P10. An app keeps a document

What the user of an exported app makes — edited scores and sequences, takes,
values — is the app's document. `AppHandle.document()` returns it; `mountApp`
takes a store (the browser's storage for small documents, files for any), and
the page's actions gain `save`, `open`, `new` and `export audio`, which
plays the app from its start in real time and records its whole output to a
WAV file (refined in phase 8: an offline render cannot drive the players
the components' Elements own; see DEC-146). Undo stays
with each editor (DEC-001, DEC-053): one history for a whole app is not
part of this contract. A take no module declares belongs to the document it
was written under: `new` and `open` let go of what was written since the
document before was mounted, so no take is heard in, or saved with, another
document. A buffer that was in the context before the app is the host's: no
document takes it along, and it has its own samples again when a document
that wrote over it, or whose project declares its name, goes, and when the
app does. An app whose page does not read, or that has none, is saved with
the column it shows. Whether the music played, a judge's count and a measured latency are
running state, not the document's: a document opens paused, also one saved
while it played.

Opening a document is a transaction. Its project, its page and every take are
read before anything is let go, so one that does not read leaves the app
playing, with what was made in it. One that reads and does not become ready
gives way to the app that stood before, as it stood, paused. The newer of two
loads stands, with its own takes alone; the older one reports that it was
superseded, and so does a load whose app is destroyed meanwhile. What a person
asked of a document and did not get — a file that is no document, a full
storage — is an `AppDocumentError`, whose message is written for them: a host
shows it, and an exported page does so itself. A choice of a file that is
cancelled changes nothing.

What is asked of an app is answered by that app: a load waits until a save
asked for before it has been read. In a page's list, what stands after a
document action is done once that has come about, after `open` and `new` to
the document they mounted, and not at all when it fails or is cancelled, so
`save` and then `new` starts anew only once the work is kept. What a project
sends as it starts opens, saves or exports no document: the project it opened
would ask for the next one, without end. The host is told, and a press, a key
or a later event is answered.

### P11. A picture drawn by code

A drawing module runs an author's `draw` function in a Worker on an
`OffscreenCanvas`, with messages, declared parameters and the Session's time
for each frame, as `ScriptModule` runs message code. It covers pictures no
component draws. It comes last because phases 1 to 4 already move the page on
the beat without code.

Under DEC-184, `assets.timeline` names the recording a drawing reads.
The saved options are in `config.timeline`. An App editor associates the
drawing with a track through `config.timeline.track` and updates both asset
references on replacement. Each frame reads the shared analysis at the
Session position. A Worker can query earlier rows directly, including after
a seek or a loop jump. A held reference frame belongs to the authoring
surface and leaves the Session untouched. A component can declare
`config.layers` in drawing coordinates and decide how each layer is painted.

Media capture is an editor operation. A standalone App page carries its
runtime and declared resources and rebuilds the analysis when opened.

## Additions by package

Every member passes DEC-097's test: a developer writing code has a use for it.
Names are those decided on 2026-12-05; object words are Studio's. The Phase
column is the dated plan's.

| Package | Member | Form | Studio word | Phase |
|---|---|---|---|---|
| Kernel `/module` | Names and descriptions on boundary channels | Options of `NestedComponent` | `inlet name`, `outlet name` | 1 |
| Kernel `/module` | `SessionControl` | Headless class | `session` | 1 |
| Kernel | Input clock and gesture times on messages | Headless class, capability | — | 4 |
| Kernel | `when` on `pause`, `setRate` and `setLoop`, a moment ahead or ago, and on `seek`; `Quantizer`; `GridWait` and `TimedCommands`, which the app's actions use | Session API; Headless classes | `quantize` | 4 |
| Kernel | `judgeTiming`, `TimingJudge` | API; Headless class | `judge` | 4 |
| Kernel | A key of the computer keyboard as timed messages, from the control events a host hands over | Headless class | `key` | 4 |
| Kernel | Tempo anchor and changes; `MusicalTimeSource` over them | Session state, API | `transport`, `metro`, `seq` follow | 5 |
| Kernel `/sequence` | Clip tracks and their edits | API | — | 7 |
| Kernel `/message` | Buffer functions offered to a script; the drawing protocol | `ScriptSandbox` host functions | `js`, `canvas` | 6, 9 |
| Score | The notes of a score as a stream | Headless class | `notes` | 4 |
| Score | `lanes` and a played-note input on `<score-view type="waterfall">` | Component | `view` | 4 |
| Score | `chord`, `key`, `degree` outputs; a score clip sink | Manifest ports; Headless | — | 6, 7 |
| Audio | A latency check: clicks, taps, an offset | Component | `latency` | 4 |
| Audio | Analyzer outputs; the offline analysis job; an audio clip sink | Manifest ports; Headless classes | `analyze` | 6, 7 |
| UI Kit | Timeline presenter; `plot` control | Presenters | `plot` | 6, 7 |
| Bridge `/component` | Port names in `componentPorts`; `message` ports in manifests | API | — | 1, 6 |
| Bridge `/app` | `parseAppPage`, `mountApp`, the page sources, the document store | API | — | 2, 3, 8 |
| Bridge | Tempo from a score or a beat analysis; onsets to a note track; the arrangement component | API; Component | `arrange` | 5, 6, 7 |

## Compatibility

Every change is additive. A `message` connection between two components is
valid in a `0.4.0` project today. A project that names a boundary channel,
holds a tempo anchor or changes, or a clip track, is refused by a Kernel
older than the one that adds it, as `bindings` are. The page gains a
`version`: 1 is DEC-092's page as the private editor wrote it, which
`mountApp` reads unchanged; 2 adds P5. An app's existing choices keep their
data: `follows`, `hears` and `notes from` are the same `connections`.

## Limits and risks

| Risk | Answer |
|---|---|
| Message clocks run on the main thread with a 50 ms lookahead | Judging uses the times events carry, not when they are handled; what must sound on a gesture is scheduled by its time |
| Browsers report output latency unevenly | One reading of each browser's report in Kernel; the calibration offset, for what no browser reports, is measured by the user and kept for the device; the phase's acceptance is on a device |
| A tempo with changes touches every scheduler | Its own phase, behind tests of every consumer, with one tempo as the unchanged default |
| An app-level logic system grows beside the graph | A `when` has a filter and actions, nothing else; the test for a new feature is whether it is a pick from a list |
| An export takes as long as the music, since it records the app playing in real time (phase 8) | It plays from the start to the end of the longest arrangement by default, reports its progress, and stops early on request with what was played |
| A throttled page falls behind | Existing rejoin rules of `SequencePlayer` apply; the Events view shows lateness |

## Acceptance scenarios

| ID | Scenario | Phase |
|---|---|---|
| APPS-A1 | An event of one component drives an inlet and a value of another in an app, by project data alone, and survives save, reopen and export | 1 |
| APPS-A2 | A named outlet is listed by its name and description; an unnamed one by its number | 1 |
| APPS-A3 | `SessionControl` commands the Session by message and sends `beat` and `bar` with the times they sound, once each, across pause, seek and every pass of a loop; a command that comes with a time acts at it | 1 |
| APPS-A4 | `mountApp` shows a field's value as it changes, takes a press and a key, applies actions in order and hides a node without stopping its component | 2 |
| APPS-A5 | A page with a value that loads, a style outside the list or an unknown node kind is refused or cleaned as today | 2 |
| APPS-A6 | A scene change keeps the Session's position and every sounding note; the address follows the scene | 3 |
| APPS-A7 | A gesture's time on the audio clock is within one render quantum of a stand-in truth, with and without an offset | 4 |
| APPS-A8 | `judgeTiming` grades early, late, doubled and missing gestures; `TimingJudge` matches by pitch and by lane, resets on a seek, and gives the same presses the same grades from the earliest to the latest of the window, made in code, by a project or in a mounted component, with a MIDI key, a computer key or a key on the screen; a pause or a change of rate or tempo before a note, or a moment after it began, judges it once, wherever in the music it is made | 4 |
| APPS-A9 | A command sent `at 1n` takes effect on the next bar line of the Session, not when it was handled, and a seek, another tempo or a pause before the line moves it with the line; nothing that begins on a line which pauses the Session sounds before it plays on | 4 |
| APPS-A10 | Timers, sequences and the metronome stay on the beats of a tempo with changes, across a seek and in every pass of a loop | 5 |
| APPS-A11 | An analyzer's output is timed and bounded in rate; an offline analysis reports once and is cancelled with its module | 6 |
| APPS-A12 | Clip regions start on their sample, are invalidated by a seek and edited without changing their input | 7 |
| APPS-A13 | A saved document reopens to the same sound and values; a render matches a recording of the same pass within the declared limits | 8 |
| APPS-A14 | Its own height, the stops it adds to a page that snaps and the names of its keyframes and font faces apart, nothing in a page's style sheet or node styles changes a computed style outside its app, covers, moves or scrolls what stands round it, draws among it, breaks its printed pages, stops the transitions of its site or styles the app's root, in Chromium, Firefox and WebKit, whatever the site's policy takes and wherever the app is mounted or moved | 2 |
| APPS-A15 | A document that does not read, or does not become ready, leaves the app, its values and its takes as they were; of two loads at once the newer stands with its own takes; what is asked for before a load is of the app that stood; a host's own buffers are as they were after every document and after the app; a host may end or replace the app from its `onError` | 8 |

Unit tests use stand-in clocks. Heard timing, a real device's latency, touch,
a screen reader and a throttled page are the runner's manual checks.

## Outside this contract

Collaboration and accounts in exported apps; several users on one Session
over a network; text values and forms; one undo history for a whole app;
arbitrary HTML or script in an app, and styles beyond a page's own (DEC-155);
native plugin formats; video; staff notation editing; graph-wide delay
compensation, which stays open in STATUS SEQ-01 and is named here only as what
a later workstation phase needs.
