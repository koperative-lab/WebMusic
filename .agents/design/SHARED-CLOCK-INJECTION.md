# Shared Session clock and scheduling boundaries

> **2026-11-06, [DEC-068](../DECISIONS.md#dec-068--modular-composition-is-the-only-composition-model):** a standalone player is a Session of one, an outermost Rack or Mixer owns a Session, and each participant reports its real timing mode (`shared-anchor`, `callback`, `media-follower`, `external`). Bridge's master/follower sync is replaced by Session composition. Published in `0.4.0`. The [modular composition contract](MODULAR-COMPOSITION.md#single-composition-model) owns it.

**One music Session has one authoritative timeline.** Score and Audio schedulers
borrow its reference-time anchor; independent Sessions may share an audio context
without sharing transport authority. [DEC-064](../DECISIONS.md#dec-064--session-scheduling-is-a-borrowed-anchor-projects-store-declarative-identity)
records the accepted protocol. [STATUS](../STATUS.md) owns current verification;
the [Kernel API](../../doc/src/content/docs/kernel/api/index.mdx) owns exact
public members.

## Layers and ownership

| Layer | Responsibility | Boundary |
|---|---|---|
| `TransportClock` | Pure affine reference-time/position math, pause and future origin. | It has no listeners and cannot retract submitted sound. |
| `TransportClockReader` | Read-only clock view. | A reader alone carries no invalidation protocol. |
| `TransportGroup` | Command sequencing, approximate reconciliation of participants without a shared anchor, and following or waiting for a stream. | A Session's internal; it has no public entry. |
| `SessionTransport` | Source-free Session-seconds writer, preparation and participant lifetime. | A Session owns no source or borrowed player/context. |
| `SessionSchedulingBinding` | Authority identity, epoch, mapped anchor, invalidation and loop segments. | Borrowed schedulers cannot mutate its origin or dispose the authority. |
| Domain scheduler | Schedule and cancel its own notes/sources against an anchor. | Capabilities remain backend-specific. |
| `TempoClock` | Kernel `TempoGrid` and read-only `TempoClock` (DEC-062): beats, bars and the next grid line's reference time from any `TransportClockReader`; an Audio player exposes one for its document grid. | Group commands quantized to beats, a shared tempo map across Score and Audio, or variable-tempo grids. |

Source entry points are [session.ts](../../packages/kernel/src/session.ts),
[session-scheduling.ts](../../packages/kernel/src/session-scheduling.ts),
[Score scheduler](../../packages/score/src/play/headless/score-player-scheduler.ts)
and Audio's [buffer](../../packages/audio/src/play/headless/engines/buffer-engine.ts)
and [stretch](../../packages/audio/src/play/headless/engines/stretch-engine.ts) engines.
Bridge owns domain-aware assembly; neutral shared time stays in Kernel.

## Reference time and position axes

`AudioContext.currentTime` is reference time; Session position locates the work.
Pause, seek and rate change their relationship. Context suspension freezes audio
time, so wall-clock timers and UI animation cannot establish that sound played.
Participants must use the same reference-time source as their authority.

Session positions use **Session seconds**. Score positions use **nominal Score
seconds** at the default tempo scale; Audio positions use **clip seconds**.
Registration names the local axis and maps it explicitly:

```text
localSeconds = offsetSeconds + sessionSeconds × positionScale
localRate = sessionRate × positionScale
```

Scale must be finite and positive. Shared scheduling permits a finite negative
offset, allowing an intro before a local source begins. Legacy followers retain
their nonnegative-offset restriction. Domain scheduling clips silent/out-of-range
local positions according to its own source contract.

Score quarters require `TimeMap`; Audio beats require `BeatGrid`; sample indices
require a sample rate. An affine mapping does not infer beat alignment between
performances or implement nonlinear rubato warping.

## One writer, explicit invalidation

Callers send play, pause, stop, seek, rate and loop commands to the Session. Three
of them take a time of their own, `when`, on the reference clock: a play any time
ahead, a pause a time that has passed or comes within a tenth of a second, and a
seek one that comes within a tenth of a second. None acts for an earlier time than
the command before it. A stop, a rate and a loop act at once.
`dispatch()` retains committed/superseded outcomes and failures. Participant
commands must not compete with the authority while attached. A scheduling
attachment lends a mapped read-only binding after preparation and returns a lease
that releases only that participant's scheduling relationship.

The binding's authority identity is stable. Its epoch changes when old work
becomes invalid, independently of UI/registry revisions. Notifications are
synchronous and ordered:

1. **Invalidate:** retract future voices, sources and automation derived from the
   previous anchor. Scope cancellation to owned occurrences and scheduled work.
2. **Anchor:** publish the new origin time/position, rate, paused/holding state and
   loop. The scheduler reads that coherent snapshot and arms replacement work.
3. **Dispose:** cancel owned work and detach observers. Borrowed engines and audio
   environments retain their original resource owners.

An event names its `cause`: the command, `end`, or `waiting`, and an anchor the time
`at` which that acted, as a pause may be for a time that has passed or is a moment
ahead. An engine that takes its sources back also takes back the browser's word that they ended, so it reads
the position instead. When it had played to its own end before the invalidation, or
the new anchor puts it behind that end while the Session plays, it reports the end
itself, behind that anchor and once for each start. `end` says that the Session
has come to its own end, where the last notes may ring out.

Scheduling callbacks must complete synchronously. Async preparation finishes
before attachment/start; late work checks its generation before publishing.
Removing a member unregisters it before cancellation, and pending work retains
its engine identity until its lease settles. No older cleanup may pause a newer
owner of the same engine.

A `TransportClock` object shared without this protocol would allow one engine's
seek to invalidate another engine's already submitted `source.start()` or note
onsets silently. The binding supplies one scheduling authority without handing
every engine the writable clock.

## Continuous time and loops

The binding's `clock` remains unwrapped. `positionAt(referenceTime)` folds into
the current loop; `segments(from, to)` divides a future reference-time interval
into local content intervals with explicit epoch and loop iteration. A future
start holds position until its origin time, and segments omit that pre-roll.
Native consumers can prepare the next pass before the current pass ends.

Score lookahead uses those intervals to identify each note occurrence/pass and
submit absolute audio times. Audio buffers can use native source looping where
the mapped loop fits the clip, and segmented scheduling for other supported
windows. Invalidating an anchor stops obsolete scheduled sources/voices before
re-entry. An edited document lets what it has laid out go on up to the anchor that
follows, and fades from the one into the other there. Backend release behavior and
retained effects remain separate from this time mapping.

The decoded stretch player finishes asynchronous preparation before attachment.
Its AudioWorklet reads the mapped Session anchor at absolute audio frames and
folds the mapped loop in software, including silence outside the clip. Through a
rate or loop change it keeps playing until the new anchor arrives, for 0.1 s at
most, so that the sound has no gap. It keeps pitch and formant controls local.
An independent player can retime individual BeatGrid intervals. Under Session
scheduling the affine clip axis determines playback, and the beat clock reads a
constant grid on that axis. See
[stretch timing and limits](../../doc/src/content/docs/audio/headless/play/audio-clip-player.mdx#shared-session-scheduling).

A loop of the Session is continuous: its clock counts on through the passes, and
native participants place each pass ahead. The wrap of a participant that only
follows commands is approximate: a stream is moved at the boundary, as early as it
takes to be heard, and any other plays on past the end and is put back by the drift
check. Native timing is not inferred from matching display positions.
The default watcher cadence and lead-in are configuration values, not a bound on
browser stalls or preparation time. A lookahead scheduler can still underrun if
its execution is suspended beyond the prepared horizon.

## Waiting, streams and ends

A Session that was asked to play may be **waiting**: `snapshot.waiting` is true and
the position stands still. This is a state of its own beside `paused`, so that a
control can show a start at once, offer to give it up, and mark it as busy when it
lasts. There are two reasons for it.

- **A start waits** for preparation, pending sources and the context. A browser
  grants sound only inside a press or a few seconds after it, so the Session asks
  for it before it waits for anything: `unlock` is called inside the play call,
  `activate` again after preparation. What a start waits for may never come, so no
  command queues behind it: a pause, a stop and a newer play end the wait, and a
  seek, a rate or a loop goes first and the start begins anew with it. A
  play while the Session plays has silenced its members by then, so the timeline
  stands with them when that start has to wait; when it has not, the timeline goes
  on for a stream, which would lose sound by a move.
- **A stream has run out of data.** The whole Session stands where the stream
  stands. The stream goes on by itself, and to stop it once more would cost a second
  gap, so the others join it a tick and a lead-in later, where it is by then. Where a
  seek has put them all meanwhile nobody has been heard yet: there they begin from
  one origin, as a start does. A list whose next entry still loads is such a stream
  too: everybody stands where that entry begins, and begins with it.

A media element has no start time and no readable clock. Its reported position is a
constant away from what is heard, it jumps after a start and stands for a moment in
some browsers, and every seek costs sound. So a stream is **followed, not
corrected**. When it is the only member that sounds, the Session's clock is set to
its position; nothing else keeps to that clock, so no sound is lost. The time that an
ordinary move takes is no wait: the clock runs on for so long and is then set back, so
that no control blinks at a seek or in every pass of a loop. Beside others
the shared clock stays the authority, the start is put off by the time a stream
needs until it is heard, and the stream is moved once when it still came in
elsewhere. If that did not help, it needs longer than it says, and its later moves,
as into the next pass of a loop, begin earlier by as much. Its position is read as
the furthest one within 0.6 s, because a media clock moves in steps and therefore
reads late, never early. A stream that stumbles for less time than a wait is told
for would stay apart until the next command, so it is moved once more when two such
readings agree that it fell behind; a clock that drifts steadily never looks like
that, and is left alone. All this is measured in seconds that pass, not in seconds of
the music. A new rate leaves the timeline where it is, so it moves no stream; it only
reads it anew. A follower without a clock that does not tell when it waits is only
sampled, with a wider tolerance. A drift of up to a second that comes back after a
correction is taken for its lateness; a larger one is a follower that does not follow,
and is reported.

A member's end is what the member says, not the length it told: the length of a
stream is an estimate, and may be unknown (`null`) or live (`Infinity`). A member
is not started behind its end, and therefore tells no second one: behind its word
that it has ended, asked again where a move has put it, and behind the length it
told unless its end is its own. A list is such a member: its length is that of one
entry, and once it has played out it stays silent at its end until it is played or
put before it. The end is looked for on every tick. A member that is heard later than
the timeline and goes by its length is left the last quarter of a second of it: it
ends by itself, and tells so. A command that leaves nothing to play ends the Session
itself, and does not leave the end for the next tick to find, so that no control shows
a Session that plays in silence. A member whose engine leaves
the schedule by itself has failed; it is silent and in nobody's way, and the next play
prepares it again.

The numbers are constants beside the group in
[sync.ts](../../packages/kernel/src/sync.ts). They come from recordings of
Chromium, Firefox and WebKit: a media element is heard 0.03 to 0.4 s after a start
and 0.1 to 0.3 s after a move, and its clock is up to 0.1 s away from its sound.
The browser adapter of the audio Elements knows these distances and tells the place
that is heard. WebKit's clock can also stand for a second and more after a move to a
place that has not loaded, while the stream is heard there; nothing tells of that
until the clock goes on with a jump, which the adapter takes for the true place.

## Automation, modulation, latency and tails

Session-bound parameter automation uses Session seconds and an explicit repeat
or once loop policy. A seek rebuilds the trajectory at its new position; pause
holds its modeled base. Absolute audio-clock automation remains available for
work that intentionally continues independently of transport. Neither form
measures effective audio-rate values from `AudioParam.value`.

Session-bound cyclic modulation derives phase from the same anchor. Free-running
native modulation retains its independent audio-clock lifetime. The selected
policy must be part of a saved module's configuration, rather than inferred
from whether a panel happens to be visible.

Shared reference time aligns submitted work; it does not compensate arbitrary
plugin delay, external MIDI hardware or output-device latency. Media elements do
not gain future-start or cancellable sample-accurate scheduling through an
adapter. Consumers inspect declared timing capabilities and scheduling mode.

Pause/seek cancels source work, while retained delay/reverb graphs can continue
their tails. Disposal or project replacement may cut those tails. Graph edits
commit and retire at the logical level; Web Audio connection changes are not a
hardware transaction, automatic crossfade or guaranteed click-free switch.
Applications requiring tail drain or latency compensation need explicit backend
support rather than a scheduling claim.

## Acceptance and evidence

Verify real ScorePlayer and AudioClipPlayer integration in addition to pure time
math: non-unit rate and positive/negative offset, suspension/resume, preparation
crossing a proposed origin, repeated commands and observer re-entry, disposal
during async work, independent Sessions and commitments on both sides of loops.
Check epoch-specific cancellation before scheduling a replacement.

Automation and phase tests must distinguish pause/seek/loop behavior from their
free-running alternatives. Rendered sample positions or submitted absolute audio
times establish different evidence from UI notifications. Device/audible
measurement remains necessary for acoustic latency and hardware claims.

Project restore builds a fresh owned Session and graph from serializable state;
it does not restore active voices or transfer a live writable clock. Default
restore remains paused. See [the modular contract](MODULAR-COMPOSITION.md)
for graph ownership and [the runnable guide](../../doc/src/content/docs/bridge/modular-composition.mdx)
for application-owned storage and editing.
