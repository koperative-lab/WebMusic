# Audio Play component responsibilities

> **2026-11-06, [DEC-068](../DECISIONS.md#dec-068--modular-composition-is-the-only-composition-model):** modular composition is the only model. The playlist is a queue source, the recorder a microphone source plus capture sink in the scope's audio environment, and an outermost mixer owns a Session; `player=` is retired for `input=`. Published in `0.4.0`. The [modular composition contract](MODULAR-COMPOSITION.md#single-composition-model) owns it.

Status: accepted for the dev implementation; verification and remaining device
acceptance belong to [STATUS](../STATUS.md).
Layer and public entries: Audio Play Headless, Elements and neutral UI bindings.
Related decisions: DEC-004, DEC-007, DEC-009, DEC-011, DEC-025, DEC-029, DEC-030 and DEC-031.
Source: [Audio Play](../../packages/audio/src/play/).
Public owners: [Play Elements](../../doc/src/content/docs/audio/element/index.mdx#play)
and [Headless inventory](../../doc/src/content/docs/audio/headless/index.mdx).

DEC-063 introduced [modular composition](MODULAR-COMPOSITION.md) and DEC-068
makes it the only model. The source-free aggregate role uses Headless
SessionTransport; the mixer has real channel/master buses and independent
inserts; a standalone player is a Session of one. The single-backend facade,
borrowed queue/mix and no-additional-clock contracts below hold inside that
model. STATUS records verification.

## User tasks and composition

| Component | Task and owner | Composition boundary |
|---|---|---|
| AudioPlayer / `audio-player` | Select and control one active clip, queue, mix or editing document | Stable Headless command facade; one strip of playback controls; borrows group backends and owns its document sequence engine |
| AudioPlaylist / `audio-playlist` | Select entries and sequence them | Supplies its queue backend to the linked player; linked UI shows selection without another strip |
| AudioMixer / `audio-mixer` | Control simultaneous sources and gains | Supplies its mix backend to the linked player; Headless owns member/master gain, mute and solo |
| AudioRecorder / `audio-recorder` | Acquire microphone input and retain a take | Owns capture resources; linked take audition uses the central player |
| MicrophoneInput / `audio-microphone` | Offer the microphone as a live source (DEC-108) | Its module's `output` port carries the microphone while it is open and follows no default route; tools tap it through `input` or `.inputModule` |
| — / `audio-panel` | Edit the parameters of a player and its inserts (DEC-108) | Borrows the target's `ParamSurface` and each `InsertChain` instance's; owns only its subscriptions and its dials |

`audio-meter` belongs to [Audio Analyze](AUDIO-ANALYZE-COMPONENTS.md).
Monitoring borrows a signal and owns no transport, and Play imports neither
Analyze nor View.

## Composition and public surface

The canonical composition is one `audio-player` plus companions inside it or
with `input="#session"`, or an explicit `.player` reference. The player selects one
active backend at a time: an owned clip engine or a borrowed queue/mixer.
This follows Score's transport-over-Rack composition without copying Score time
units. Queue and mixer remain distinct nonvisual backends; neither introduces a
second strip of playback controls when attached. AudioClipPlayer remains the immutable
low-level clip engine, including its scratch implementation.

The central AudioPlayer owns no additional clock. It delegates time and commands
to its current backend. A clip uses content seconds, a queue exposes seconds
within its current entry, and a mix exposes its group axis. A mix has no single
resolved clip or analyser; clip-only views must display that missing capability.
Selecting a new nonempty source pauses the previous backend, preserving its
position and preventing hidden overlap. Clearing a borrowed connection merely
detaches it. Replacing a source cancels stale owned work. Borrowing a backend never transfers
disposal ownership. A companion detaches only the backend it attached, and must
not clear a newer selection belonging to another companion.

The Session an `audio-player` owns counts the seconds of one source at a time.
Another source starts it over at zero: it plays on if the last one sounded and
waits at its start if that was paused, stopped or over. The same source keeps its
place in another engine, after a move in the page, with another context and in
another Session scope. A source joins once the last Session lease of its player
has settled; until then the Session holds a pending source, so commands given after
it in the same turn act on it.

A source that loads leaves the Session to the last one while that sounds. Then a
start is no command to the Session, which would silence it to wait: the last source
sounds on, and the next one plays on in its place. Nor is it one while a clip sounds
and nothing loads, because the next `src` may come a moment later: a framework
carries out what a handler has set once that is over. Only what a Session does not
schedule itself, a stream, a queue, a mix or a document, may have stopped beside the
clip, so with one of those in it a start is given.

A seek is meant for the next source in the turn that set it and once the last one is
over; in between it may come from the slider of the song that is heard. The Element
keeps the place until the source comes, for the Session runs on at the time of the
last one. While nothing sounds, the Session is the next source's at the first command,
and the Element remembers where the last one stood. A source given up before it came,
or that failed, takes its commands along: the last one gets its Session back there,
with no start it was not given itself, and no failed load holds up its end or a desk's
Play. The newest start decides when the Session begins, and a source that takes the
place of another one before then is started for the same time.

A failure is told by the Element whose source it is. The others in its Session meet
it too, because each preload prepares every member and each start waits for all of
them, and say nothing: the Elements of a Session share what they have told. The
audio context belongs to none of them. That it closes, does not start or cannot be
made is one failure too, although each finds it out for itself. A new start tries
again and tells again what fails.

An end is told before the Session notices it. Until then it would take a start for
one that plays already, and a seek for a move of what sounds, so the Element puts it
back to its start first.

A borrowed Session keeps its timeline, and the source joins that where it stands.
A queue plays at the rate of its Session and keeps its own loop: a region on the
Session would keep that running after the queue's end, so the Element takes its own
`loop` away while a queue plays. It is one member
whose entries change below it, so it says what the Session cannot know: that another
entry is current, that it is asked to play and still silent, that it has no entry, and
that it stopped by itself, for its entry was taken away, could not be played or was
stopped directly. The Session then goes on with its other members, and one that the
queue has alone rests with it, and starts with it when the queue is told to play
directly. Preparing a queue ends with the entry that is selected
last, not with a slower one that was selected before. A Session
that an `audio-player` or `audio-mixer` owns does not run without a source: it would
count on where no command of the Element reaches it, and the next source would sound
by itself, in the middle. It stops at zero unless another one joins in the same turn.

A clip given to a player takes the place of the queue or mix that is linked to it.
The link remembers that, because the companion hears of the player's next facade
like of a new player: over an engine change or a move the clip stays, until the
companion is commanded or gets other members.

Another `engine` for the clip that sounds must not be heard as a break. The next
facade is prepared beside the last one and plays into the same output chain
through a closed gate, a second member of the Session at the same place. Once its
engine gives a sound the gates cross over, the Element adopts the next facade
with its membership, and the last one goes. The chain, its port and its route do
not change, so taps, inserts and a desk's channel stay. A stream tries out alone
first, because a member that fails as it joins stops its Session. It is heard some
time after it was put somewhere, which each browser takes its own time for; that is
learnt by trying (`UnheardStream`), and until the stream has kept the Session's place
for a second the last engine sounds. A next engine that fails, stays silent or cannot
be put there leaves the last one in place. While its host has stopped the context the
change stands still, because a player that starts, joins or takes over would resume it.
Another source, scope or engine ends a change under way; while the Session rests there
is nothing to bridge and the facades are exchanged at once.

A scratch (DEC-027, DEC-028) needs an owner of the transport who holds it, moves it
along and lets it go. A clip player is that itself while it stands alone. When it is
the only member of the Session an `audio-player` owns, the Element is: its Session
pauses, follows every place the scratch comes to and plays on after it, so nothing
that reads the Session sees another position than the one that is heard. A Session
starts its members later than a gesture ends, so the Element starts it as the coast
begins, muted and ahead by as much as the coast lasts, and the engine fades in where
the scratch goes out. Commands the Session gets from elsewhere end the gesture first.
By then it stands where the coast will end, so after a play or a pause the Element
puts it where the scratch was heard.
Other members would have to be scratched too, so with them there is none. An engine
change waits until the clip has been let go.

`audio-player` is the only player Element registration. Retired player/recorder
Element aliases and old player/meter page redirects are removed (DEC-030).
Element `.player` injection uses AudioPlayer. AudioClipPlayer remains a supported
low-level engine, not an Element alias. Independent queue/mixer and recorder
audition remain supported uses; session examples connect them to `audio-player`.
A recorder
keeps microphone permission/capture separate from playback. Audition selects its
finished take in the linked player; recording does not silently create a second
playback session.

Selectors resolve a unique target in the same Document or ShadowRoot, handle
late insertion/upgrade and replacement, and release observers on disconnect.
An explicit object reference takes precedence. Missing/ambiguous targets do not
fall back to a different player. Headless composition uses objects without DOM
selectors. Both forms preserve source subscriptions and borrowed ownership.

## Data and state authority

AudioClipPlayer exposes its immutable constructor-bound `clip` as public readonly
data. The canonical AudioPlayer can replace its selected clip while preserving its
identity. An Element's `.clip` reads the active owned or borrowed player's data.
Explicit `.clip`, `.player` or successful URL/input loading selects the source;
explicit assignment cancels pending loads. Clearing `.player` clears its resolved
clip. Reassigning the same player does not transfer or destroy its ownership.

The Element emits `webaudio:sourcechange` with the discriminated `.source` snapshot
(`empty`, `clip` or `sequence`), including `clip` and publication `revision`, after
resolved content, applied sequence revision or player identity changes. Revision is local and monotonically increasing.
Source state is committed before callbacks; listeners reread current state under
reentrancy. Initial attachment reads `.source`; `.clip` remains available for clip-only followers. Graph readiness remains
`webaudio:loaded`; source discovery does not allocate an audio graph. This bounded
Audio contract follows [Player binding](PLAYER-BINDING.md) without copying Score
models or claiming a complete shared nonvisual playback protocol.

AudioView follows source replacement and clearing, updates derived peaks and
command bindings, and releases previous subscriptions. Explicit View data keeps
its documented precedence. Followers neither reload the player's URL nor dispose
its player. Arbitrary legacy event sources retain their narrower capabilities.

AudioPlayer Element readiness includes its own source requests, the selected
backend's input readiness and an explicit caller-owned `loading` flag. The flag
marks external preparation, starts no work and preserves the current transport.
Clearing it cannot cancel or mask other pending work. The `loading` getter and
`webaudio:loadstatechange` expose the aggregate to companions. Headless backends
may supply `loading` / `loadError` and notify through their existing subscription;
the facade forwards these with `loadstatechange`. A playlist reports only its
selected entry, so speculative prefetch does not turn a ready session into loading.
Applications own cancellation, late results and errors for external preparation,
and clear their flags when the current operation settles or is released.

Loading a source and waiting for sound are two states. `waiting` and
`webaudio:waitingchange` say that playback was asked for and is not heard: something
is still prepared, the browser has not granted sound, or a stream has run out of
data. `playing` says that the position moves. The transport of `<audio-player>` and
`<audio-playlist>` offers Pause from the press on, as `<score-player>`'s does, so a
second press gives the start up. A wait of more than 0.25 s shows the shared
loading animation and `aria-busy`; an ordinary start must not flicker. A start that
the browser refuses offers Play again after 2 s, because only a press can grant it.

A stream is not a slower clip. Its length may be unknown (`null`, never 0) or live,
only a known length bounds its position, and it ends when it says so. The player of
a Session [follows it](SHARED-CLOCK-INJECTION.md#waiting-streams-and-ends) and never
moves it for drift. It waits while its context is stopped, where a media element by
itself plays on unheard. Each start that reaches its end reports `end` once, whichever
engine plays it, and whether the browser or the Session finds the end first. A mix
without a Session does the same for its members: all stand while a stream has no data,
and a stream that is heard apart from the others is moved once after a start, when
0.6 s of its positions have told by how much. The members that keep to the clock are
scheduled before the stream is started, because a browser can hold the page up there.

AudioMixer owns mix state. `snapshot()` returns immutable master/member values,
solo identity and effective gains; `change` invalidates that readback. Elements
retain presentation subscriptions, not duplicate volume/mute/solo maps. Multiple
presenters and custom UI observe the same Headless instance. A source's direct
out-of-band gain changes are not a second mixer-state authority.

An `audio-mixer` attaches once per mount, whatever was assigned before it, and its
declared members are one participant for as long as mixer and Session stay the
same; the Session refuses a second lease of a mixer it still settles. The Element
remembers how a strip was set only while that strip is off the desk: over a move,
another context, destination or effect, and while a nested player has no output. `autoplay`
starts the Session, never the mix alone, and waits until there is something to
play. The commands of a linked playlist or mixer go to the player's adapter for
the same reason: sent to the Headless owner they would bypass its Session.

## Document playback (DEC-053)

[Editing capabilities](EDIT-COMPONENTS.md) and
[DEC-053](../DECISIONS.md#dec-053--document-owned-editing-and-borrowed-playback)
define the document-owned audio sequence and borrowed playback implemented in P3.
Current verification belongs to [STATUS EDIT-01](../STATUS.md). Public members and
limits are owned by [AudioPlayer](../../doc/src/content/docs/audio/headless/play/audio-player.mdx)
and [its Element](../../doc/src/content/docs/audio/element/play/audio-player.mdx);
clip/queue/mix use remains supported.

`AudioClipEditor` owns immutable asset/segment content, transactions and optional
local history. Applications create it with `loadAudioClipEditor` or
`createAudioClipEditor` and own it (DEC-057). Play borrows its Core
read-only source contract, never the concrete editor implementation or editing
commands. Play retains sound, graph and transport authority. Detaching a borrower
releases its subscriptions and snapshot/asset leases without disposing the editor.

On a content commit, the Play binding pauses, prepares the requested revision,
applies its scheduling snapshot and mapped position/loop state atomically, then
remains paused. It exposes requested and applied document revisions separately
from the existing source-publication revision. Ordinary playback is gated while
content and playback revisions differ or preparation has failed; edits remain
available and retry is explicit. Superseded work cannot publish an applied
revision or resume playback. Position maps compose from the last applied revision,
including skipped commits and undo; later transport commands retain authority.

Under a Session a document is a member like a clip: its engine lays the frames
out on the Session's anchor, at its rate and in every pass of its loop, instead
of being played, paused and sought by it. A transport of its own beside the
Session's came late into each pass and never heard of a loop shorter than the
document. The position and the loop are then the Session's, so neither is mapped
through an edit, and the pause for a revision is a command to the Session
([Editing](EDIT-COMPONENTS.md)).

Audio source observation distinguishes an empty source, an AudioClip and a
document sequence. Applying a new document revision notifies observers even when
the transport object is unchanged. A sequence exposes no fabricated single clip:
the first asset must not stand in for the whole document, and clip-only consumers
report unavailable data until the caller explicitly renders a compatible clip.
The sequence engine schedules bounded asset ranges without rendering the whole
document on commit, seek or undo. Playback caches and initial decode have separate
budgets; asset leases keep data alive while playback still uses it. The default
chunk size is 16,384 frames, with a 64 MiB combined active/inactive cache budget,
200 ms lookahead and a 512-voice scheduling cap. A chunk goes on for 64 frames
into what follows it, over a loop's return as well, and fades out there while the
next one fades in on the same frames, so the two add up to the document. A
browser that resamples does it for each source alone and treats its edges in its
own way: a chunk that was stopped at its last frame clicked in Firefox, one that
ended by itself doubled a sample in Chromium and WebKit, and one that begins and
ends at nothing has no edge. By itself a document begins
30 ms after `play()`, because its pieces are laid out from one moment: browsers
start a source that is given for this very moment up to some 16 ms late, and the
second piece would then cut the first one off. A named time is kept, and a
Session has its own lead-in. While a document plays, another place, rate or loop
is laid out as far ahead. All pieces of what sounds share one level: they go on up
to that moment and fade out over the 64 frames on which the new ones fade in. The
change comes sooner where the document ends within the 30 ms, or a loop returns
that is set or taken away, so that nothing is left out there and nothing is heard
that was not to come. A start that still waits keeps its moment, and a render,
which waits for what it is given, needs no time ahead. What comes into a playing
Session has nothing to go over from: it begins at once, and goes over to itself
30 ms later, where it is in time. A pause, a stop and an edit are silent at once.
Very short loops reject
explicitly. So does tuning that only a clip's engine gives: a player that was
asked to keep the pitch, transpose or control formants refuses the document
instead of playing it without, and its getters tell the tuning of what plays.
Graph readiness occurs only after explicit
play/preload and notifies meter followers through the existing load event. The
engine owns its scheduler and nodes; the facade closes only a context it created.
Editor replacement/detach releases the owned sequence engine despite its use of
the facade's borrowed transport interface.

## Commands and time

- Clip positions, durations, loop boundaries and seeks use content seconds;
  `when` uses absolute AudioContext seconds. Rate does not rename the position
  axis. Buffer clock readback is unwrapped; public clip position folds into the
  active loop, and the sound with it: a decoded clip behind a loop that is set while
  it plays begins anew at the folded place, because browsers take a running source
  to the start of the loop. Region events use the accepted, normalized position.
- Commands from synchronous callbacks supersede stale observation work. Region
  sets are committed before notifications, preventing same-region recursive entry.
- A start can wait: for the context, for a stream, for a revision. A place, rate
  or loop that is given meanwhile belongs to that start and never drops it; a
  pause, a stop, another source or an edit does.
  Graph-ready callbacks can cancel playback before a source starts. Invalid media
  loop configuration is rejected before replacing valid configuration.
- Seeking while a Buffer start is still scheduled preserves its future origin;
  changing position does not implicitly begin sound early. Disposal is terminal.
- A start without a place goes on from the current position, and from 0 when that
  is the end: on every engine, for a document and for a playlist's last entry,
  whatever loop is set since. A position within the last frame of a decoded clip,
  or the last millisecond of a media element, reads as the end, so every caller
  can compare `seconds` with `duration`. Resuming after a command inside a running
  transport is not a start and never goes back to 0. Another entry of a playlist that
  stands at its end gives way to the one after it instead.
- A Session makes that choice for its members, so what it does to a follower (pause,
  seek, start, again at every seek, rate or drift correction) never begins one anew
  beside others. Kernel does not start a member behind its own end, moves one that
  plays there without pausing it, so that it ends by itself and tells so, and begins
  the whole Session at 0 where nothing is left in it. A queue tells its end itself: its
  last entry, taken there while it plays, is let run out from the last moment before
  it, so the end is told as ever.
- Mixer starts prepare participants before assigning a future context anchor.
  A member at its own end stays silent while others go on, and a group that has
  ended as a whole starts over at 0.
  A backward group seek can rejoin members that naturally ended; independently
  paused members remain paused. Group intent and natural completion are distinct.
  Engines still own separate clocks; this is not shared-instance injection.
- Playlist list looping remains outside its member player. `select()` rejects
  unknown IDs and invalid numeric indices before changing selection or playback.
  Previous/next keep their own boundary behavior. `setLoop`, `setPrefetch` and
  `setSkipFailed` update policy without replacing the current player, position or
  retained clips. Disabling prefetch prevents new speculative loads; current
  transport remains usable. Element autoplay changes use the existing queue.
- One entry of a playlist can fail in three ways: it does not load, the browser
  cannot play what was loaded, or its sound breaks off. All three mark it, are told
  once, and follow `skipFailed`: go on, or stop there. The queue therefore builds and
  warms an entry's player before it announces the entry or lets a Session count on
  it, and a preparation skips as a start does. A pass tries each entry once. A refusal
  that meets every entry (no press yet, a closed context) marks none. A Session that
  runs for a queue alone rests with it.

Media scheduling/range looping remain best-effort. Buffer rate changes transpose
pitch. Queue prefetch does not promise gapless playback or crossfade.
[STATUS](../STATUS.md) VERIFY-01 and STRETCH-01 own what a device must still
show of timing and sound.

## Recording and measurement

Capture becomes recording only after microphone acquisition and context readiness.
Resume is asynchronous and cancellable; late acquisition/resume results cannot
restore canceled intent. Failed startup releases resources before observers may
retry, and the old operation cannot dispose a replacement created by a callback.

The current backend uses ScriptProcessor with 4096-frame callbacks and fixed
stereo input. Native mono is upmixed by Web Audio; varying-channel fixture support
does not establish native channel preservation. The clip uses the actual context
sample rate. Input level is RMS over retained channels and frames, summing squared
samples before averaging so opposite-phase channels do not cancel.

Retained-frame/byte limits are failure ceilings, not timed successful stops.
Exceeding them discards the unfinished take and reports failure. Stop assembles
completed blocks; no final partial-block flush or sample-accurate endpoint is
promised. A future Worklet capture design must specify its flush and cancellation
protocol before changing that contract.

The meter's tuning uses `configure()` and keeps the same-context public input/output
ports stable. Validate a configuration before mutation; setter failures restore
prior settings. Borrowed analysers are not configured or disconnected. Display
scale and decay are controller-owned. The shared live meter's `peakHold` remains
a hold of scaled RMS with per-read decay; the pure PCM helper holds sample peak.
These existing conventions are explicit compatibility contracts, not LUFS,
true-peak, dBFS or elapsed-time-calibrated measurement claims.

## Ownership and failure

| Resource | Rule |
|---|---|
| Clip/player data | Borrow immutable source data; source replacement invalidates derived caches |
| Created player/context/stream | Creator releases it; disposal cancels pending work |
| Borrowed player/context/analyser | Detach subscriptions/routes owned by this component; do not destroy the borrowed resource |
| Mixer members | Remove membership before teardown callbacks; one cleanup error does not prevent other cleanup |
| Meter tap ports | Stable through same-context tuning; context/source replacement is a distinct lifetime transition |
| UI subscriptions and DOM | Presenter/Element releases its own handles without becoming another music-state owner |

Audio Play hosts are full-width blocks with border-box sizing, zero intrinsic
minimum width, a maximum of the parent width, and an effective `hidden` state.
AudioPlayer uses the same 0.75rem default control gap as Score, while its
composition demos use Score's 0.5rem gap between complete components. A linked
playlist has no reserved margin for an omitted transport bar. Demo wrappers
provide layout only; copied markup includes the player and its companions.

Preserve shared neutral styling and existing semantic colors. Changes to musical
state or tuning must not reconstruct unrelated presentation or reset selection.

## Consistency with Score's Play

Where Audio's and Score's Play components do the same thing they take the same
words, and where the words are read by shared code it lives in Kernel, so the
two cannot drift (DEC-158–DEC-161):

| Pair | What is shared | Owner |
|---|---|---|
| `audio-effect` · `score-effect` | The eleven effect types, their parameters, units, ranges and attributes | Kernel `/effect` recipes and `effectFromAttributes` (DEC-158) |
| `audio-player` · `score-player` | `controls`, `time-control` (default `full`), `volume-control`; `volume`/`rate`/`pan`/`loop` as properties; `stop` and `playing` in `timeupdate` | Kernel `/element` readers (DEC-159) |
| `audio-panel` · `score-synth-panel` effects | Groups, the dial each parameter gets and the value it speaks | Kernel `/module` `parameterGroupsOf`, `panelParameterOf`, `formatPanelValue` (DEC-160) |
| `audio-recorder` · `score-recorder` | `record`/`stop`/`toggle`, take playback, `downloadTake`, `recording`/`playing`, a start event | Each Element (DEC-161) |
| `audio-mixer` · `score-rack-control` | `master`, `mute`, `solo` (a false word hides, a value names a channel), `master-volume` | Kernel `/element` `mixerSoloAttr` (DEC-161) |

Each package still draws its own interface from UI Kit objects (DEC-110,
DEC-115), and each keeps what belongs to its domain: a clip's seconds and
regions or a score's nominal time, an `engine` or a `sound-font`. The
metronome stays Score's and the playlist Audio's (DEC-161).

## Acceptance

Regress central source replacement; clip/queue/mix command delegation; linked
companions without duplicate transport controls; late/replaced targets; recorder
audition through the shared player; Analyze-only meter exports; callback cancellation/reentrancy; accepted loop positions and future
origins; disposed engines; borrowed source replacement and empty state; multiple
mixer observers; solo deletion; exceptional cleanup; invalid selection; queue
policy changes; short-member rejoin; suspended recording/resume cancellation;
stereo/phase-sensitive level fixtures; error-handler retry; and meter port identity
plus graph edges during valid and failed tuning.

Source tests, built-entry checks, rendered interaction and actual device/audio
measurements remain separate evidence. Public leaf pages own exhaustive members,
defaults and errors; dated audits own the observed commands and results.
