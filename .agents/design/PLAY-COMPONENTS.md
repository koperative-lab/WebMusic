# Score Play component responsibilities

> **2026-11-06, [DEC-068](../DECISIONS.md#dec-068--modular-composition-is-the-only-composition-model):** modular composition is the only model, and the Score roles map to module roles. `LoopPlayer`, `AbPlayer` and `TonePlayer` are retired; `.rack`, `.controller`, `Rack` and `PlayerController` stay, on the module path. Published in `0.4.0`. The [modular composition contract](MODULAR-COMPOSITION.md#single-composition-model) owns it.

Status: existing Play surfaces implemented, including responsive presenter changes; browser and real-device acceptance pending. Document-bound playback below is implemented under DEC-053; STATUS EDIT-01 tracks its remaining verification.
Layer and public entry: Score Play Headless, Elements and UI bindings.
Related decisions: DEC-016, DEC-045 and DEC-053.
Source and public types: [Play source](../../packages/score/src/play/).
Owning reference and demos: [Play Elements](../../doc/src/content/docs/score/element/index.mdx#play).

DEC-063 introduced [modular composition](MODULAR-COMPOSITION.md): nested
players, shared effect instances and Session membership. DEC-068 makes it the
only model; the behavior below, including Rack seek axes and standalone Synth
Panel sections, now runs on the module path. Current public signatures belong to
the owning references; STATUS records verification.

## User task and boundary

Play provides transport, mixing, performance input, capture and sound editing.
A mode belongs inside a component when its input and user task remain the same.
The roles below have different state and resource owners; combining them into
one player would duplicate those owners or make unrelated controls mandatory.

| Element | User task | Composition and configuration |
|---|---|---|
| `score-player` | Start, pause and navigate existing music | One transport over a native Score, Rack or borrowed PlayerController |
| `score-rack-control` | Mix voices already owned by one Rack | Master/member levels, mute and solo; no second transport |
| `score-note-input` | Produce live pitch on/off gestures | `layout` selects `piano`, `grid` or `chords`; `keyboard` separately enables QWERTY input |
| `score-recorder` | Capture matched note gestures into a Score | Borrow an event source or accept imperative capture; built-in live monitoring and take audition |
| `score-synth-panel` | Edit caller-supplied sound and DSP parameters | `sections` chooses the applicable editor sections |
| `score-rack-part` | Declare a desk's score and sound in markup | Nonvisual data declaration; no player, input or presenter |
| `score-effect` | Declare one insert in markup, on the player or part around it | Nonvisual; `type` chooses the effect |
| `score-metronome` | Keep time: click on each beat, type or tap a tempo (DEC-108) | Its own tempo alone; inside a scope that lends `MUSICAL_TIME`, the Session's beats, and a tempo set on it is the Session's |

No alias tags or a generic `type` spanning unrelated roles are introduced.
DEC-045 retires the former `simple-score-player` compatibility tag and keeps
`score-player` as the canonical transport component.

## Composition

Score I/O and models feed Headless ScorePlayer/Rack. The Element adapts them to
UIKit transport/mixer bindings. Input gestures feed the recording session, and
sound descriptors feed the Synth Panel model and audio graph. Musical algorithms
remain outside presenter DOM. A component can be replaced by custom UI over the
same Headless behavior.

A player can wrap one mixing desk with `score-rack-part` declarations, or a sibling
mixer can receive the same Rack by property. The player's precedence is borrowed
controller, explicit Rack, composed Rack, explicit Score, then `src`. All built-in
transport modes mount into an owned child host, preserving authored children.
Only the selected first desk supplies the composed Rack; removal and replacement
release that connection. A nested desk change does not interrupt an explicitly
assigned Rack or controller.

Analyze/View borrow the native player's resolved Score and state through the
[existing binding contract](PLAYER-BINDING.md). A Rack or arbitrary controller
has no complete single-score snapshot in this checkout. Transport support is
not a claim of uniform companion data support.

## Document-bound playback

[Editing contracts](EDIT-COMPONENTS.md) and
[DEC-053](../DECISIONS.md#dec-053--document-owned-editing-and-borrowed-playback)
define the editing integration. It is implemented; [STATUS](../STATUS.md),
EDIT-01, tracks remaining verification. The owning public references list the
shipped members.

`ScoreEditor` owns committed document content. The native single-Score
`ScorePlayer` borrows its Core read-only source and reports the document revision
actually applied to playback, separately from the existing playback `revision`
and `sourceRevision`. Play does not import the concrete editor, which lives in View.
The `.editor` property binding rejects controller or Rack
configuration before changing a working owner; those modes and other Headless
engines are outside this first integration.

Content updates retain the existing player, scheduler, clock reader and audio
graph. They pause playback, prepare a candidate timeline, apply the revision and
mapped transport state coherently, then remain paused. Preparation must not
resume an AudioContext merely because content changed. Position maps compose
from the last applied revision, including skipped revisions and undo/redo.
Newer stop, seek, rate or loop commands supersede captured transport intent;
completion cannot restore an old position or restart playback.

A start can also wait for its context or for the samples of its instrument. A
seek, rate or loop that comes meanwhile belongs to that start and never drops it,
nor does a second seek drop the restart of the first; a pause, a stop or a new
revision calls it off.

Revision application reports applied, superseded or failed for the requested revision.
Failure preserves edited content and the last applied revision for diagnosis,
but gates playback until retry or explicit detachment resolves the mismatch.
For repeat-expanded playback without an authored-to-occurrence mapping, revision
application resets to origin and clears loops. Document-coordinate seeking and
occurrence overlays remain unavailable without that mapping; passive
followers can still use the actual playback projection.

Acceptance must prove stable owner/clock identity, failed and superseded
preparation, stop-to-origin during preparation, non-unit rate and variable tempo,
and cleanup that releases only owned resources. Existing source replacement
behavior does not establish these guarantees.

## Inputs, outputs and units

| Input or command | Units and default | Contract |
|---|---|---|
| Native `seek` / currentTime / duration | Rate-scaled transport seconds | Clamped to the mounted score duration |
| Rack `seek` / currentTime / duration | Member transport seconds | Readback follows the longest built timeline member; seek clamps shorter members to their ends |
| `seekFraction` | Fraction in 0–1 | Uses the same mounted transport path as navigation controls |
| `seekNominal` | Unscaled score seconds | Native engine or controller rate conversion; rejects for Rack because it has no single nominal score axis |
| Native rate, pan, volume and loop | Existing owning reference defaults | Apply to the native score engine; controller supports explicit rate writes; Rack mix belongs to the Rack/mixer |
| Recorded gestures | MIDI pitch and monotonic timestamps | FIFO pairs repeated equal pitches; only completed pairs enter the take |
| DSP ports | Borrowed AudioContext and caller routing | Stable node identities during same-context audio-section edits |

Rack duration is zero until timeline players have been built by preload/play.
Its group seek retains the existing fire-and-report API, not an atomic outcome
transaction. No group rate/loop or sample-accurate common-start contract is added.
Public leaf pages own exhaustive members, defaults, formats and ranges.

## State and commands

The native engine owns playback intent and cursor. Commands invoked from note
or cursor listeners supersede the interrupted operation; an outer pause, stop,
seek, loop or rate edit must not overwrite a newer command or lose its handles.
Stale paired time updates must not follow a listener-triggered seek.

The recording session owns completed notes and unmatched presses. Stopping
keeps completed notes and drops unmatched presses. `discardPending()` drops only
unmatched presses, preserving the take and recording start. Source replacement
uses it so a new source cannot release an old source's note. Disconnection
cancels the active capture session and disposes owned monitoring/playback;
already finished take data remains available. The recorder retains the borrowed
`.source` property and rebinds once on reconnect; bubbling does not duplicate a
captured event.

Sound parameter rollback belongs to the current request and descriptor lifetime.
An old rejected request cannot undo a newer value, replacement sound or remount.
Rack part id/sound edits reuse the resolved Score without refetching, but a changed
declaration can replace a member's engine; it is not an in-place revoicing promise.

## Session time

Score timing uses the existing tempo map, performed timing, tie handling and
indexed timeline. AudioContext time gates both onset and release. A frozen audio
clock cannot cause early noteOn merely because wall-clock timers continue.
Backends with timestamp and cancellation support can schedule ahead; JIT
backends remain subject to thread wakeup latency.

A player's strip commands the Session and asks it whether it plays, because
other members can play on when the player's own piece has ended. A start still
being prepared counts as playing, whoever asked for it: a second press gives it
up. The position and the length on the strip are the piece's own, which stands
at its end while the others play on.

A start asked for by the strip or the Element while the Session runs does nothing:
the Session would begin again where it is, with a gap for everybody, and the piece
would tell its end once more. A piece tells its member that it has ended before it
tells its listeners, so the Session is over by then when nothing else goes on, the
strip offers Play, and a host can repeat the piece from its end event. Where
another member ends a moment later, a start asked for meanwhile waits for the end
of the Session and begins anew then; a pause or a move of the Session gives it up.

A start at the end of the piece begins again at 0, on the player's own transport
and in a Session with nothing left to play. A seek there while it plays only goes
on, so it finishes the piece. A Rack is one timeline: a member whose part is over
where the others are is neither started again with them nor counted as failed, all
begin anew once all are over, and a seek back while they play takes such a member
along again. The Rack decides that, because a player that has ended stands at 0 and
would start there.

The Rack transport observes its members; it does not create another music clock.
Sharing an AudioContext alone does not establish a common transport epoch; the
Session's [scheduling anchor](SHARED-CLOCK-INJECTION.md) does. Exact audible
synchronization requires device evidence, beyond mocked clock and DOM contract
tests.

## Interaction and visuals

Transport actions, mixer actions, live note gestures and recorder actions are
each the primary interaction of their own component. Layout/section/display
configuration belongs in application code. There is no
new all-in-one control panel or duplicate settings toolbar in this pass.
UIKit owns presenter layout, focus and disabled feedback. Note keys and grid
cells retain a minimum operating size inside a local scroll viewport; chord
buttons wrap. Mixer banks scroll internally while member names wrap. Recorder
actions and export groups wrap, and parameter groups and macro targets shrink
inside narrow flex/grid containers. Envelope and EQ readouts occupy a separate
row below the plot, so text does not share the gesture surface. EQ keyboard
inputs remain focusable and identify the selected band and axis.

Elements preserve native `hidden` behavior and inherited public styling tokens.
The player's strip is made of the kit's toggle, slider and dial, which bring
their own focus and disabled feedback. Synth Panel composes its sections of the
kit's objects as well. No new tag is needed for these shared presentation
improvements.

The docs use a neutral composition wrapper for separately reusable elements and
show each in its default composition (DEC-071). The Synth Panel demo nests the
panel and a note input in a player, so its sound and envelope sections edit the
player's instrument.

The [frontend source audit](../audits/2026-09-09/SCORE-PLAY-FRONTEND.md) distinguishes
DOM and source checks from rendered evidence. Browser screenshots, touch hit
testing and final visual acceptance remain pending.

## Resources and failure

| Resource | Owner and release |
|---|---|
| Native score engine and default audio resources | Player facade; destroy on owner replacement/disconnect, close only owned resources |
| Rack | Borrowed by transport; facade destruction stops its transport but does not dispose the Rack; desk disposes only a Rack it created |
| PlayerController | Borrowed; unmount subscriptions/UI without stopping or disposing it |
| Recorder source / MIDI port | Borrowed; remove only the current binding's listeners/handler; restore its predecessor when still owned |
| Part URL request | Declaration-owned AbortController; abort on replacement or disconnect, ignore stale completion |
| DSP graph and route ports | Panel-owned within a borrowed context; candidate failure keeps the active graph and cleans partial nodes |

Same-context DSP edits keep input/output ports stable. With a context and no
applicable DSP, the ports remain available as a dry bypass, preserving main
callers' existing routing. This integration retains main's published contract;
the earlier feature audit recorded a different dormant-port behavior.
Context replacement and disconnect release ports, so the caller must reconnect.
No non-audio section toggle recreates DSP.

Playback failures reach the existing facade callback and Element error event;
void compatibility commands must not leak unhandled rejections. Promise-based
native nominal seeking preserves its engine error semantics. Invalid part data
reports an error while an existing resolved declaration can remain usable.

## Acceptance and documentation delivery

Automated coverage exercises suspended audio time, reentrant commands, live Rack
seeks/readback, mode changes with authored children, failed seek restarts, source
replacement, overlapping unisons, MIDI handler ownership, stable DSP ports and
partial graph failure. The [dated audit](../audits/2026-09-09/SCORE-PLAY.md) records
actual command results. The frontend source audit records presenter and demo
verification. STATUS owns remaining browser/device work.

Element and Headless leaf pages document actual mode support and lifecycle.
Each Play tag has a page; `score-rack-part` shares its desk's.
Generated inventories are refreshed through `docs:sync`.
