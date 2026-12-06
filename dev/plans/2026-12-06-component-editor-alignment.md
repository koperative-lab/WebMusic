# The Component editor brought level with the App editor — 2026-12-06

Written as a proposal and **accepted by the repository owner on 2026-12-06**,
who said to start and to change to the best design without keeping earlier
ones, since nothing of it is published: where a design of the branch is worse
than another, it is replaced rather than kept beside it. It continues
[Music software in the Component layer](2026-12-05-component-layer-music-software.md)
(DEC-147, DEC-148), whose phases are built on the branch `app-layer`, and it
brings the Component editor and its assistant to where the App editor and its
assistant stood after the Practice Room (STATUS APPS-01). Contracts stay those
of the [Component layer](../design/COMPONENT-LAYER.md); delivery stays in
STATUS APPS-01. C and G numbers are the earlier plan's findings; A numbers are
this plan's.

## Baseline

Branch `app-layer`: public `b62fed5e`, private `db1455e`. Read from source and
walked in a browser on 2026-12-06 (Studio on its own origin): Logic,
Interface, Debug, the Inspector with nothing selected, the Console and its
Bench.

## What the earlier plan delivered

| Finding | State on the branch |
|---|---|
| C1 App profile, C2 App Inspector, C3 Published, C5 Tried at, C11 one count, C12 cards | Done (phase 1) |
| C4 the bench | Built, but as a section of the Console on every page, which DEC-147's choice K-5 did not take; it feeds messages and held notes, not a score or a sound, and its trial is not kept with the file (K-3) |
| C6 text, media and stage on the Interface page | Done (phase 2) |
| C7 Time family, C8 position and lateness in the Trace | Done (phase 4); notes scheduled ahead are not drawn on the Debug canvas |
| C9 a `seq` lane card | Done (phase 7); it moves, resizes, splits and removes notes, and adds none |
| C10 a component made for an app | Done: the Hit counter template and tutorial |
| G1 what a person can and the assistant cannot | Partly: grouping, comments, seek, loop and placing a file are operations; saving and placing a snippet, and a picture or a video in the interface, are not |
| G2 hearing, G3 the Console on the operations, G4 the page interface, G5 the hand-over, G6 the parity test | Done; a script's arguments are checked as the gateway checks the assistant's since 2026-12-06 |
| Planned and not built | The Inspector's Assets and Tried on rows with nothing selected; a judge's windows in an adjustment card; the App editor's endpoint picker in the binding card; the Library listing a component's summary; a script's buffer functions in the code editor's completion; reordering a published channel |

## What the App editor has that the Component editor lacks

| # | The App editor, 2026-12-06 | The Component editor | Change |
|---|---|---|---|
| A1 | `app.try`: steps in order — press, key, action, wait — and after each what the page shows | `bench.feed` and `bench.read` are two calls; nothing waits, holds, plays the trial Session and reads in one order | `bench.try`: feed, hold and release a note, set a value, play, seek, loop or stop the trial, wait; after each step what each outlet last sent with its time and position, each published value and the trial's position |
| A2 | Guides for the order of work, the Session and the page | Six guides; none on a component's face — publishing for an app by name, words and summary, and trying it on the bench | A `face` guide, and each guide's operation names checked as the App guides' are |
| A3 | Its prompt describes scenes, values, interactions and the style sheet, and asks to read the guide and try the app | The Component prompt asks neither | The same two sentences in the Component prompt, and its description of the editor (Published, the bench, the Time family) |
| A4 | A case built only by its operations, played headless, its defects fixed (the Practice Room) | No such case since the phases | A case: see below |

## The case

As the Practice Room tested the App editor: a component built only by the
assistant's operations through the page interface, tried on the bench, then
placed in the Practice Room through the hand-over — its defects fixed as they
are found.

**Passage check.** It takes the notes Arabesque No. 1's score plays (the
player's scored notes) and the notes a person plays (keys), judges each
played note against the nearest expected one with the Time family
(`session`, `quantize`, `judge`), and publishes `accuracy` (0–100 per pass),
`streak`, an event `graded` with its words, and an inlet `reset`. In the
Practice Room, "faster?" then shows when a pass is played accurately, not
after four passes. The bench feeds it Arabesque No. 1's MIDI as the expected
stream and keys as the played one; nothing else is added to the component to
try it.

## Development sequence

Each phase ends as the earlier plans' do: tests that fail without it,
references, `npm run check`, the private suites, runner checks with their
Chinese readings mounted in a browser, and the owner's acceptance in
conversation.

### Phase 1. The assistant

| Work | Tasks |
|---|---|
| Operations | `bench.try` (A1); `snippet.save`, `snippet.place`; `interface.media` (a picture or a video in the interface); the parity table names them (G1) |
| Guides | `face` (A2); the guide test covers every guide's operation names |
| Prompt | The service's Component prompt (A3), backed up first, the diff shown |
| Done when | A test builds a component made for an app through the gateway as the model calls it, and `bench.try` reads its `result` after a fed note with its position |

### Phase 2. The bench where K-5 put it

| Work | Tasks |
|---|---|
| Interface | The bench as a column of the Debug page and of the run (K-5), out of the Console; the Inspector with nothing selected gains Assets and Tried on |
| Function | A score as a feeder (Arabesque No. 1's MIDI, through the shared loader) and a sound (its WAV); the bench's feeders kept with Studio's file, outside the project (K-3) |
| Done when | The Hit counter is fed Arabesque No. 1's notes on the Debug page, reopened with its feeders, and the same on the run |

### Phase 3. The rest of time and editing

| Work | Tasks |
|---|---|
| Interface | A judge's windows in an adjustment card; notes scheduled ahead drawn on their cords on the Debug canvas (C8); a `seq` card that adds a note; the App editor's endpoint picker in the binding card; the Library's card shows a component's summary |
| Done when | Each is reached by a person and by an operation, and a runner check covers each visible one |

### Phase 4. The case

| Work | Tasks |
|---|---|
| Build | Passage check by operations only, through the page interface, in a headless browser; tried with `bench.try` |
| Use | Handed over from the Practice Room and placed there; its `accuracy` shown and "faster?" shown on it |
| Done when | Its grades on the bench match a stand-in clock's truth, the Practice Room shows them while Arabesque No. 1 plays, and every defect found is fixed or recorded in STATUS |

## Choices decided on 2026-12-06

The owner asked for the best design on each, earlier decisions included.

| # | Choice | Decided | Not taken |
|---|---|---|---|
| CE-1 | Where the bench is | A column of the Debug page and of the run, as K-5 decided | A section of the Console |
| CE-2 | The case | Passage check, placed in the Practice Room | A component tried on the bench only |
| CE-3 | Reordering a published channel | Offered: a channel keeps its port ID when its place changes, so an app's choices still name it | Not offered |
| CE-4 | Completion for a script's buffer functions | In this round, in the code editor | Later |
| CE-5 | Where the work is done | The branch `app-layer`, before it merges | A new branch |
| CE-6 | `bench.feed` beside `bench.try` | Replaced: one feed is a try of one step | Both kept |
