# Elementary Score analysis and view composition

> **2026-12-06, [DEC-168](../DECISIONS.md#dec-168--scores-and-audios-analyze-components-draw-in-one-display-frame):** the four tools draw in the UI Kit's display frame with Audio's Analyze components: `size`, `width` and `height`, the frame's six tokens and eight colour roles under each tag, a least height of 32px, and `webscore:error` for a failure.

> **2026-11-06, [DEC-068](../DECISIONS.md#dec-068--modular-composition-is-the-only-composition-model):** Score analysis Elements become analyser modules reading `source` (or live `note`) and `transport` ports by containment or `input`; `player=` is retired. Roadmap round 7 implements the binding. The [modular composition contract](MODULAR-COMPOSITION.md#single-composition-model) owns the target.

Status: DEC-047 accepts four elementary tools; DEC-048 defines metrical chord
grouping and the readable lane presentation. [STATUS](../STATUS.md) owns
current delivery, verification and remaining acceptance work. DEC-038 through
DEC-043 retain the earlier design history.
Layer and public entry: Score Elements, `@webmusic/score/analyze/element`.
Related decisions: DEC-002, DEC-004, DEC-007, DEC-009, DEC-011 through DEC-015,
DEC-017, DEC-034, DEC-038 through DEC-043, DEC-045, DEC-047 and DEC-048.
Source and types: [Analyze barrel](../../packages/score/src/analyze/element/index.ts),
[shared composition](../../packages/score/src/analyze/element/internal/display/display-element.ts),
[projection](../../packages/score/src/analyze/api/basic-inspection.ts) (Analyze API since DEC-172).
Owning references and demos: [Analyze inventory](../../doc/src/content/docs/score/element/index.mdx#analyze).

## User task and boundary

Four components answer four elementary musical questions. Each owns one useful
surface, with display configuration outside it. A component must not create a
keyboard, staff, fretboard, second player, or settings workbench. Supporting
views are ordinary siblings selected by the application.

| Component | Musical task | Meaningful result |
|---|---|---|
| `score-chord` | What chord structure is present? | Score/live modes; complete spelled triad/seventh, bass, inversion and optional explicit-key degree |
| `score-interval` | What is the relationship between notes? | Written/sounding interval number, quality, direction, semitones and note provenance |
| `score-scale` | How do notes relate to a chosen scale? | Spelled degree and alteration against an explicit tonic and scale form |
| `score-rhythm` | Where does a written attack fall in meter? | Duration, measure, grouped beat and fractional subbeat |

The chord `mode` switches the data presentation of one musical task. Default
`score` mode collects source notes by metrical pulse (`grouping="beat"`);
`grouping="simultaneous"` reads exact note-boundary spans. `live` uses held MIDI
activity and is unaffected by score grouping. This replaces the former separate
live-chord tag. Metrical grouping follows the authored meter rather than
DEC-042's retired fixed half-bar projection. No other generic type-switching
Analyze component is introduced.

None of these tools guesses a key, harmonic function, cadence, voice-leading
intent or performance quality. Missing context is visible. Scale alterations
are descriptions, not musical errors. MIDI pitch spelling is inferred; a
written MusicXML note can preserve an enharmonic distinction that MIDI cannot.
Evidence `spellingInferred` identifies inference needed by analysis-time
transposition only; it does not identify an earlier importer's spelling choices.

Recurrence research remains parked under DEC-043. Motif and rhythmic-occurrence
algorithms, key estimation, whole-score reports, specialist Roman analysis and
voice-leading remain API/Headless capabilities. Historical research source and
dated evidence are not restored by this decision.

## Composition

A player produces Score data, note activity, state and authoritative time.
API/Headless performs inspection and produces plain evidence and lane models.
The Element maps attributes, observation and gestures to those operations and
to existing neutral Harmony/Workbench presenters. Custom UI uses the same
`projectBasicInspection` data rather than requiring a custom element.

Score input precedence is explicit `.score`, then `src`, then the selected
player's shared `ScorePlaybackSource` snapshot. Native observation owns readiness,
source identity and occurrence-aware activity. Targets without a source, or
reporting `unavailable`, retain the legacy resolved-data/event path. The live
chord mode borrows held notes without loading a Score. A local Score different
from the native player's Score suppresses incompatible activity and cannot seek
that owner. See [Player binding](PLAYER-BINDING.md) for discovery and commands.

## Inputs, outputs, and units

| Item | Type/unit | Default/empty | Owner |
|---|---|---|---|
| Score | Immutable `Score` or URL/format | Borrow player data or await input | Caller/player; Element owns explicit request |
| Player | Unique selector in current Document or ShadowRoot | Unbound for missing/invalid/ambiguous matches | Application selects; Element subscribes |
| Position | Quarter notes and nominal seconds | Initial snapshot or local initial position | Player is authoritative when bound |
| Pitch basis | `written` / `sounding` | Written; live MIDI is already sounding | Explicit analysis choice |
| Selection | Quarter-note region; exact note IDs for interval/scale | First available band; no invented evidence | Local Element/application state |
| Chord key | Explicit tonic plus major/minor | No degree without context | Application |
| Chord grouping | `beat` / `simultaneous` | Element: beat; API/Headless: simultaneous | Explicit inspection choice |
| Scale | Explicit tonic and major/minor form | Missing tonic asks for input | Application |
| Meter grouping | Positive denominator-unit groups | Conventional simple/compound; irregular requires input | Authored meter plus explicit choice |
| Result | Plain evidence, interpretation and source identities | Empty/uncertain/invalid stay distinct | Analyze API/Headless |

Scale forms are major, natural minor, harmonic minor, ascending melodic minor
and descending melodic minor. The two melodic directions are explicit reference
choices. Interval inspection respects diatonic spelling and part transposition;
ambiguous polyphonic attacks interrupt a melodic line until exact note selection
resolves it. Tied continuations are not new melodic or rhythmic attacks.

Chord score inspection matches complete spelled triads and seventh chords;
doublings are allowed, omitted/rootless tones and respellings are not inferred.
Beat grouping includes every selected source note overlapping each half-open
metrical pulse, including notes sustained from a prior pulse. It retains passing
tones and other pitches even when they prevent a chord match. The lowest
collected source pitch determines the displayed bass/inversion; it does not
establish the passage's structural harmonic bass. Simultaneous grouping instead
uses only pitches overlapping each exact note-boundary span. An explicit key
provides a relative degree and figure, not a harmonic-function verdict. Live
MIDI uses chosen/inferred spelling and exposes that limitation.

`inspectScoreChords()` keeps `grouping: 'simultaneous'` as its default;
`projectBasicInspection()` likewise requires `chordGrouping: 'beat'` to opt in.
The Element passes its beat default explicitly. Result and span metadata name
the grouping, and source evidence preserves original note onsets and offsets.
Grouping is independent of the visible `window` in seconds.

Rhythm uses one denominator unit for simple 2/3/4 meters and groups of three
for 6/9/12 compound meters. Beat-grouped chords use the same pulse definition.
Other numerators require explicit grouping such as
`2+3` in 5/8. One grouping must be valid for every inspected meter. Pickups begin
at the authored boundary without inventing missing leading beats. Subdivision
is relative to the grouped pulse; durations remain quarter-note units.

The method is deliberately bounded: arpeggios can express chords, but harmonic
rhythm need not change once per pulse, and non-chord-tone classification requires
melodic context. The pulse union is therefore an inspectable collection, not an
automatic harmonic reduction. See *Music Theory for the 21st-Century Classroom*:
[Arpeggiated Accompaniments §14.3.1](https://musictheory.pugetsound.edu/mt21c/ArpeggiatedAccompaniments.html),
[Harmonic Rhythm §9.2](https://musictheory.pugetsound.edu/mt21c/HarmonicRhythm.html)
and [Introduction to Non-Chord Tones §10.1](https://musictheory.pugetsound.edu/mt21c/NonChordTonesIntroduction.html).

## State and commands

Each tag is one musical question and `type` chooses its drawing (DEC-113), as
`audio-meter` chooses among its meters (DEC-051). A type changes only the
picture: the score, the followed player, the position and the memoised
analysis stay. The four tags share one shell that owns the source (`src`,
`.score`, the followed player's), the playhead predicted between the player's
cursors, the notes it holds, the frame and palette, the canvas stage and the
frame loop; a display paints one frame from one state and keeps nothing of the
Element. The analysis is memoised per score and musical attribute and queried
per frame by binary search over plain, DOM-free timelines.

| Tag | Types (first is the default) |
|---|---|
| `score-chord` | `name`, `track`, `wheel`, `tonnetz` |
| `score-interval` | `clock`, `ladder`, `contour` |
| `score-scale` | `chroma`, `necklace`, `keyscape` |
| `score-rhythm` | `necklace`, `grid`, `radar` |

The selection, inspection and region API of the retired lanes
(`.selection`, `.analysis`, `selectRegion()`, `clearSelection()`,
`selectNotes()`, `webscore:analysisselect`) and their presentation attributes
(`density`, `scheme`, `motion`, `window`, `alternates`) are withdrawn; detailed
evidence remains in the API and Headless projections.

Changing chord mode rebinds and reloads without changing playback state. Live
mode names the held notes at once and emits a named chord only after the
configured stability delay; reset, changed notes, mode or source change and
disconnect cancel a pending notification. Unclassified notes remain literal
pitches rather than a fabricated chord.

Initial native snapshots hydrate data, position and held notes. Late and
replaced targets, source replacement, pause/seek/stop/end and reconnect follow
the binding contract. Failed explicit loading does not fall back to borrowed
data. Superseded work cannot restore old input.

## Session time and ownership

Displays with a time axis convert quarters through the Score's time map and
emit nominal-seconds seek requests. Commands use `seekNominal` when available
or divide nominal time by the current rate for transport `seek`. Failed
commands restore the local position unless newer state has arrived. Live chord
mode has no seek. None creates an audio clock.

| Resource | Ownership | Release |
|---|---|---|
| Player, synth and AudioContext | Borrowed; never allocated by Analyze | Player owner decides |
| Explicit URL request | Element-owned | Abort/invalidate on replacement or disconnect |
| Memoised timelines | Element-owned plain data | Replace with input/configuration |
| Target discovery/subscriptions | Element-owned | Rebind/disconnect |
| Canvas stage, surface slider and frame loop | Element-owned | Type change/disconnect |

## Interaction and visuals

Every display is a square-cornered canvas inside one neutral frame, drawn with
the palette roles of [Visual design](VISUAL-DESIGN.md) read from public tokens
through a hidden probe. `theme="color"` adds a hue per pitch class, neighbours
on the circle of fifths sharing a family of hues; `mono` (default) encodes the
same facts as grey level, position and shape. The frame follows the width at
the type's proportions up to the 216px surface tier and keeps a least height
each type reads at, or takes `height` exactly. Nothing scrolls: a timeline type
moves its window with the playhead and shows about one quarter per 44px, a
reading stands beside its figure while there is room and in a strip along the
top when there is not, and text that would need less than 8px is left out
rather than squeezed. Accidentals are set as ♯ and ♭ and chord symbols as a
lead sheet sets them.

The canvas stage is an image named by the type and its current reading. A
display with a time axis (`track`, `keyscape`, `contour`, `grid`) is the UI Kit's surface slider: focus,
arrow keys by one beat, Home/End and a click that seeks, with nominal seconds
as its value and the reading as its value text. Displays carry no explanatory
prose; captions are values such as bar numbers, degrees and meters. Loading,
waiting and errors use the shared stage status.

The displays borrow from established tools: the `name` readout from a tuner,
`track` from lead-sheet chord blocks with a fifths line for harmonic motion,
`wheel` from the circle of fifths of Scaler, Cubase's Chord Assistant and the
Camelot wheel (majors outside, relative minors inside, the key's six triads
raised), `tonnetz` from TonnetzViz and Neo-Riemannian theory (triads as
triangles, a two-note move named P, R or L),
`chroma` from a spectrum meter folded to pitch classes, the scale `necklace`
from pitch-class clock diagrams of sets, `keyscape` from Craig Sapp's
keyscapes (key estimates per window, shown as the reading, never as the
tonic), the interval `ladder` from a spectrum turned on its side (sizes from
unison to octave, down to the left and up to the right), the `contour` from a
melody line with each move labelled, `clock` from
pitch-class clock diagrams, `necklace` from rhythm necklaces such as the Groove Pizza, `grid` from a
step sequencer and `radar` from Benadon's plot of beat position against the
time to the next attack. Later types
planned in STATUS ANALYZE-03 follow the same shell.

## Compatibility and documentation

Register exactly the four tags above. Migrate old live callers to
`score-chord mode="live"`; its old reference URL redirects to the
merged page without registering an alias. Interval and rhythm bookmarks route
to their new domain-prefixed pages. Retired recurrence and specialist bookmarks
continue to their API owners. API/Headless key and report algorithms remain
available, but their estimates do not silently fill these components' context.

Each tag has one [template-complete page](../docs/COMPONENT-PAGE-TEMPLATE.md),
parameter catalog and real one-player demo. All four load the existing
`public/mxl/Arabesque No.1.mxl` asset and inspect its actual written notes and
meter; no substitute teaching score or generated notes are used in the demos.
Scale starts with an explicit E-major reference, not a key estimate. Exact
synthetic theory cases remain test fixtures rather than replacements for the
demo piece. All four demos start with a one-second viewport to leave room for
written notes and full chord labels. These viewport choices
do not change analysis grouping. Copy includes the actual source and Reset restores initial
attributes. Optional supporting views belong to the family composition example.

## Acceptance

Verify exact tags/exports/catalog attributes; complete/ambiguous chord sets,
strict API defaults, metrical arpeggio collection, sustained overlaps, passing
tones, irregular meter validation and grouped bass provenance;
inversions with explicit major/minor key; interval spelling/transposition;
explicit scale degrees and all minor forms; ties, simple/compound/additive meter,
invalid/missing context, exact note selection and standalone region inspection.
Then exercise source precedence, initial/replaced bindings, cancellation,
overlapping equal pitches, rate-correct seek, mode changes and repeated cleanup.

Browser acceptance covers all four controls, copied markup, Reset, normal/narrow
layout, keyboard/pointer navigation and multiple followers of one player.
For interval/scale/rhythm, compare field positions and readout height across
short/long values, rests, ties and gaps; geometry changes may recompute the
reserved space, ordinary playback must not. Record
actual evidence in dated audits, and leave audible timing, real MIDI devices and
screen-reader acceptance open until measured. Historical passing checks do not
establish this tree's behavior.
