# Sequences: timed events on tracks

> **2026-11-24, DEC-097.** The packages hold no objects. What this document
> calls an object is, in the packages, a Headless class or an API function
> with options by name; Kernel `/objects` and argument text in `config.args`
> are gone, and object names and their typed text are Studio's.
> [Package forms](PACKAGE-FORMS.md) owns that contract and lists each module's
> name and home. The text below keeps the design reasoning and the object
> vocabulary it was written in; read an object's name there as Studio's word
> for the module, and the Kernel, Score and Audio references for members.

Status: accepted under
[DEC-095](../DECISIONS.md#dec-095--the-packages-are-what-a-component-runs-on-editors-are-tools-built-on-them);
implemented in Kernel `/sequence`, whose `Sequencer` is Studio's `seq`.
[STATUS](../STATUS.md), SEQ-01, owns delivery and what remains. The
[Kernel API](../../doc/src/content/docs/kernel/api/index.mdx) owns exact members.

## User task and boundary

Say when things happen, and have them happen on the Session's time: a clip of
notes, a lane of messages, a list of marks. A developer builds and edits the
data in code; an editor application draws and edits the same data with its
own interface. A component saved with a sequence plays it wherever the
component runs.

The packages hold the data, its edits and its playback. They hold no
timeline editor: that is an authoring tool, built on these contracts (DEC-095).
A sequence does not replace a Score or an AudioClip. A Score keeps authored
spelling, voices and notation; a sequence is neutral and knows no pitch
spelling, measure or sample.

## Three forms

| Form | Entry | What it is |
|---|---|---|
| API | `@webmusic/kernel/sequence` | `Sequence` as immutable JSON and pure functions that return a new one |
| Headless | `@webmusic/kernel/sequence` | `SequenceDocument`, the owner of committed content, and `SequencePlayer`, which follows a borrowed transport |
| Object | `@webmusic/kernel/objects` | `seq`, the plugin `webmusic.object.seq`: a document and a player in a graph, saved in the project |

There is no Element. A sequence shows nothing by itself; a component that
needs one places the `seq` object beside the Components it drives.

## Data

A `Sequence` has a `unit` — `ticks` (480 per quarter note, following the
Session's tempo) or `seconds` — an optional `length`, and ordered tracks. A
track has an ID, a `kind` and events. An event has an ID unique in its track,
a `time`, an optional `duration` and a JSON `value`.

`kind` says how a value is read. The Kernel's sinks understand two:

| Kind | Value | Played as |
|---|---|---|
| `note` | `{pitch, velocity?}` with a MIDI pitch and a velocity from 0 to 1, or a bare pitch | A note on a note port, released after the duration |
| `message` | Message text, or a number | A timed message |

Any other kind is the application's own: the player hands its events to the
sink the application registers for it, or to none.

`parseSequence` reads untrusted JSON, orders events and freezes the result;
it throws a readable error and never returns a partly valid sequence. Every
edit — `insertEvents`, `removeEvents`, `updateEvents`, `shiftEvents`,
`quantizeEvents`, `addTrack`, `removeTrack`, `updateTrack`,
`setSequenceLength`, `sliceSequence` — validates the same way and leaves its
input untouched. An event without an ID is given the next free `e<n>`.

## Document

`SequenceDocument` is the only owner that commits a sequence and its
revision. `commit(next)` takes a sequence or a function of the current one,
validates the result before anything changes, and notifies subscribers after
the new snapshot is readable. History is bounded (100 by default, 0 for none)
and belongs to this one document; project-wide undo stays with the
application. A document owns no clock, player or view.

## Player

`SequencePlayer` reads the sequence through `read()`, time from a
`SequenceTimeSource` and wakeups from a `SequenceClock`; a Kernel
`MusicalTimeSource` and `MessageClock` satisfy them. It makes no sound.

- **Position.** The sequence begins at `offset` seconds of the transport. A
  tick is `60 / bpm / 480` seconds at the transport's tempo; on a tempo map
  with changes (DEC-143) ticks are placed through its quarters.
- **Scheduling.** The player asks the clock for one callback, for the next
  group of events that start together, then for the next. Each event is
  handed out with the clock time it starts at and its duration in clock
  seconds, so a sink schedules sound on the exact sample.
- **Loop.** With `loop`, the sequence repeats at its end (its `length`, or the
  end of its last event). `pass` counts repetitions. An event at or past a
  set length belongs to no pass. Without one, the last event may lie at the very
  end, and plays with the first of the next repetition. Switched off while a
  repetition plays, `loop` lets that one be the last: it plays to its end, also
  after a pause or a change of tempo, and `onEnd` comes there. From the next
  start, seek or jump of the transport on, the sequence is there once, at
  `offset`.
- **The transport's loop.** The time source lends the passes of the Session's
  loop, `passes(from)`, as the domain schedulers get them, and the player reads
  one after another. An event belongs to the pass that reaches it: one at the
  loop's end or after it is not reached, one at its start plays in every pass
  exactly at the jump. The sequence's own loop goes on inside it, and its `pass`
  is the one at that position. The clock time of a position comes from the pass
  that reaches it, never from the clock that counts on through the loop: from
  the second pass on that time lies in the past.
- **Breaks.** Pause, stop, start, seek and a loop jump break the timeline:
  sinks are told through `invalidate(time)` and release what they hold — a note that sounds ends (`off`), one handed out that has not begun
  is taken back (`cancel`) — and the
  player continues from the transport's
  position. A jump is told a moment ahead
  with its exact time, so that a held
  note ends on it. Another tempo, rate or
  loop stops nothing that sounds while playback goes on from the same place: a
  sink with `retime(time, until)` asks `until` of everything it holds, and lets
  go of what has no end to go on to, for playback comes to it again or has left
  it. A sink declares by that method that it can; one that has `invalidate` alone
  is told to let go of everything, and each is handed what it lacks then.
  Resuming where it paused repeats nothing. Where a start, a seek or a loop puts
  playback, an event that began up to `catchUp` seconds earlier (0.02 by
  default) still plays, unless it has played; a start asked for at a clock time
  plays nothing from before that time. A loop that puts playback somewhere else
  begins right there, with whatever lies at that place.
- **Who is in charge of a note.** An instrument on a Session withdraws at a
  command everything it has scheduled, for its source gives again what is to
  sound. That was the rule for every source, and a hosted plug-in or a MIDI
  output, which know nothing of the Session, then got a note twice: once before
  the command and once after it. Where playback goes on, at a rate and a loop,
  the player is therefore in charge of its own notes. It marks them `follows`,
  instruments keep them (`staysScheduled` in Kernel), and it ends, moves or takes
  back what the command changes. So nothing need be given again, whoever plays
  it. At a pause, a stop, a seek and a start instruments still let go of
  everything, as they must for a source that schedules once; a note that does not
  say `follows` is withdrawn at a rate and a loop too.
- **What a break takes back.** An event handed out ahead of a change of tempo,
  rate or loop, whose place lies more than 0.02 s from its time then, is handed
  out again at its new time to a sink that took it back, and not to one without
  `invalidate`, whose messages are gone. That holds for the first events of a
  loop's next pass as well, where a change comes between the call for them and
  the jump. What began right where a pause was is handed out again too, so that a
  command on a beat leaves no hole. A pause for a time of its own is told a
  moment before that time. What was to begin in between, as a chord does that
  was played around the bar line, is taken back before it sounds, and is handed
  out when playback goes on, as far before that place as it lies.
- **A message just before a pause.** It was sent up to 0.05 s ahead of its time
  and is not sent again when playback comes to it, or what counts messages would
  stay a step ahead. So it is with the lines of a grid and the end of a sequence.
  `NoteMaker` keeps the note that such a message asked for, and plays it then.
  Both begin anew after a seek or a stop, at another tempo set in the pause, and
  where a loop set in it leads past a jump another way: there the message is sent
  again and the kept note let go of.
- **The time of a change.** The time source says what changed and when,
  `(change, at)`. A message brings a command a moment ahead of its time, and a
  clock may call late, so `at` can lie on either side of now. Up to it the
  sequence plays as it did, also what a clock that was held has not called for
  yet; from there on it plays the new way. What was still owed like that when a
  pause for an earlier time comes was not handed out, and plays when playback
  goes on from there.
- **Another tempo.** The Session keeps its position in seconds, so the events
  move past it. One that a faster tempo passes over by up to 0.1 s plays late;
  further on, playback is somewhere else and goes on from there. One that a
  slower tempo puts ahead once more has played if it is still the same beat to
  the ear: less than half the way to the next one, and never more than 0.1 s nor
  less than 0.05 s. Events closer together than that, the notes of a strum, come
  again together or not at all. What lies behind playback still has played,
  however near it is, and sounds on. So each event plays once while a tempo is
  dragged, and a tempo that takes the music back by a beat plays that beat again.
  This holds through a pause: else a bar whose message pauses the Session would
  pause it again as soon as someone slows the tempo a little and plays on.
- **On its way.** Browsers go on sounding what is taken back less than about
  20 ms before it begins, so a note taken back there and handed out again sounds
  twice. What is to begin within 0.02 s of a change of tempo, rate or loop begins
  as it was to, where it is the same beat still, and only its end moves. So does
  what that change moves by no more than 0.02 s, for a MIDI device or a hosted
  plug-in cannot take back what it was sent, however far ahead. A pause that a
  message brings is told 40 ms ahead for the same reason.
- **End.** `onEnd` is called in each pass that reaches the end of a sequence
  that does not loop, at its exact time, and once when playback is put beyond
  it, by a seek or by a tempo that passes over it, at the time that is for. A
  pause and resume there, or a change of tempo a moment before or after it, does
  not call it again.
- **Lateness.** When the clock falls more than 0.1 s behind — a throttled
  page — the player does not play the backlog at once; it rejoins the
  transport. Each step of the player goes on from a later place, and one that is
  to start far ahead finds its pass by the length of the loop and not by going
  through those before it, so the work of one wake-up is bounded; a loop shorter
  than a millisecond is not followed. An
  event that comes late ends when it was to, but a short one lasts at least half
  as long as it is, up to 0.025 s, so that it is heard.
- **Edits.** `refresh()` schedules again from what `read()` returns now.
  Sounding events finish, and an event put where playback has been does not play.

The arithmetic of the next place in this pass or the next one is in one file,
Kernel's `module/transport-reader.ts`, shared by the sequence player, a timer on
a note value, `SessionControl`, a `Quantizer`, an app's actions, Score's
metronome and the Bridge's arrangement. No reader keeps loop arithmetic of its
own.

`createNoteSink` plays `note` tracks on a borrowed `NoteOutputPort` and
releases only the notes it started. It names each note by its track, its event
and the pass (`noteId`), so that a judge knows one that is handed out again
after a break. `createMessageSink` turns `message`
tracks into timed messages. A message cord to a parameter applies each value
when it falls due, so a `message` track steps a parameter; ramps between
points are not part of this delivery.

## The `seq` object

`seq [loop]` holds its sequence in `config.sequence` and its running and loop
state in `config.state`, so a saved component reopens and plays as it was. It
follows the graph's Session while it is on: `start`/1, `stop`/0 and `loop 0/1`
in its left inlet. They act at the time their message is for, not when it is
delivered, a moment ahead: a note that lasts to the bar that stops the sequence
ends on it, and a loop switched off by a bar plays once more from that bar on
when the sequence begins again there. `note track time duration pitch
[velocity]`, `event track time message…`, `length n` and `clear` edit it by
message. `note` tracks leave through `notes`; each `message` track's events
leave the left outlet as `<track> message…`, so `route` separates tracks; the
right outlet bangs when a sequence that does not loop ends.

The object lends its `SequenceDocument` under the `SEQUENCE_DOCUMENT`
capability (`sequenceDocumentOf(module)`). An editor reads, edits and
subscribes to that document; the object plays each commit and saves it with
the project. A saved sequence that does not read leaves the object unresolved
with the reason and keeps its record.

## Ownership

| Resource | Owner | Release |
|---|---|---|
| Sequence data | Whoever holds the reference; it is immutable | — |
| Committed content, revision, history | `SequenceDocument` | `dispose()` |
| Transport subscription, pending clock event | `SequencePlayer` | `stop()`, `dispose()` |
| Held notes, pending note-offs | The note sink | `invalidate()`, `dispose()` |
| Time source, clock, note port | The caller, or the graph for `seq` | Their own owners |
| `seq`'s document, player, sink and ports | The `seq` instance | Its `dispose()` |

## Acceptance scenarios

| ID | Scenario | Evidence |
|---|---|---|
| SEQ-A1 | Edits return a new frozen sequence, order events and reject malformed input without changing anything | `packages/kernel/test/sequence.test.ts` |
| SEQ-A2 | A document commits validated content, counts revisions, undoes within its limit and survives a failing listener | Same |
| SEQ-A3 | Events are handed out at their exact clock time, with durations in clock seconds, once | Same |
| SEQ-A4 | Pause and resume repeat nothing; a seek restarts and plays an event that began a moment before it; sinks are invalidated at each break | Same |
| SEQ-A5 | A loop repeats by its length and counts passes; a clock that fell behind rejoins instead of bursting | Same |
| SEQ-A6 | `seq` plays note and message tracks on a project's Session, bangs at the end, loops, stops by message and releases a held note on pause | `packages/kernel/test/sequencer.test.ts` |
| SEQ-A7 | `seq` is built by messages, lends its document, saves both in the project and stays unresolved with a reason when its saved sequence does not read | Same |
| SEQ-A8 | A component with a `seq` and an embedded processor, exported complete in one page and in one module, plays its notes on the grid in a browser with nothing installed | Dated browser check in [STATUS](../STATUS.md), SEQ-01 |
| SEQ-A9 | In a Session that loops, each event inside the loop plays once in every pass at its exact time, from a loop set before or during playback, through a change of tempo, rate or loop, a seek, a pause and a late clock in a later pass; a held note ends at the jump and the work of a wake-up is bounded | `packages/kernel/test/session-loop.test.ts`, on a real Session, and `packages/kernel/test/offline-module-graph.test.ts` for a render |

SEQ-A1 to SEQ-A7 use a stand-in clock and transport; SEQ-A9 uses a real Session
on a clock moved by hand. Audible timing on a device and background throttling
in real browsers are not covered by them.
