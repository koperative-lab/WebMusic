# Audio Analyze live tools

> **2026-12-06, [DEC-168](../DECISIONS.md#dec-168--scores-and-audios-analyze-components-draw-in-one-display-frame):** the meter and the four tools draw in the UI Kit's display frame, as Score's Analyze tools do: the frame's tokens and eight colour roles under each tag, one box rule, and the meter's `frozen` and `resetHold()`. The presentation section below says so.

> **2026-12-06, [DEC-167](../DECISIONS.md#dec-167--the-meter-is-analyzes-reads-only-standard-meters-and-draws-in-the-tools-frame):** the meter keeps eight types, each a meter read by a standard — its scrolling waveform and spectrogram are `audio-live`'s; `audio-level`'s chart is `timeline` and its role the level a page's code reads; the oscilloscope's frequency is a period count, the tuner reads the note; the meter's Element, Headless classes and painters are Analyze's, draw in the tools' frame and keep their View names as reviewed aliases. The tables and sections below say so.

> **2026-12-05, [DEC-166](../DECISIONS.md#dec-166--the-four-analyze-tools-are-frames-of-a-chart-or-a-readout-with-no-control-in-them):** the level, spectrum, oscilloscope and transient tools are each one frame of a chart or a readout, chosen by `type`, with the meter's theme, size and box and no control or probe in it; a page binds its own controls to their properties. The tables and the presentation section below say so.

> **2026-11-06, [DEC-068](../DECISIONS.md#dec-068--modular-composition-is-the-only-composition-model):** live analysers keep their `input`/`port` taps, find their input by containment in every page and read the `transport` port to reset history on seek, pause and end; `player=` is retired. Published in `0.4.0`. The [modular composition contract](MODULAR-COMPOSITION.md#single-composition-model) owns it.

Status: accepted dev contract under DEC-037 and DEC-051; implementation and
browser/audio acceptance belong to [STATUS](../STATUS.md). DEC-037 supersedes
DEC-036's Audio Element inventory without changing its static API/Headless
ownership rule; DEC-051 replaces the meter's two-mode presenter with
type-selected displays, eight since DEC-167, and two themes.
Source and public entries: [Audio Analyze](../../packages/audio/src/analyze/),
[Element inventory](../../doc/src/content/docs/audio/element/index.mdx#analyze),
[API](../../doc/src/content/docs/audio/api/analyze.mdx) and
[Headless](../../doc/src/content/docs/audio/headless/index.mdx#analyze).

## Task and boundary

An Audio Analyze Element is a live listening or monitoring tool. It exposes
actionable evidence from the *current* signal. The compact meter is an
always-visible operational readout; the other tools add an inspection gesture.
The application chooses the tool and places it beside Play and View; Analyze
does not create a transport, load a duplicate clip or hide a report runner.
One fixed tag names one musical task.

| Element | One surface | User operation |
|---|---|---|
| `audio-meter` | Compact type-selected monitor, each type a meter read by a standard: VU or PPM dial, peak or loudness bars, loudness history, band levels, stereometer or tuner (DEC-164, DEC-165, DEC-167) | Choose the display type, a mono or colour theme and per-display tuning from the host; monitor current activity at a glance |
| `audio-level` | `timeline` of RMS and sample peaks against a threshold, or a `readout` of RMS, held peak and crest | Read the level from a page's code: the page sets the threshold, freezes and resets the hold, and hears `webaudio:levelchange` (DEC-167) |
| `audio-spectrum` | `curve` of the log-spaced FFT with held peaks, or a `readout` of the strongest frequency, its level and the centroid | Inspect frequency evidence; the page freezes it and holds or resets peaks |
| `audio-oscilloscope` | `trace` of the trigger-aligned window, or a `readout` of its period frequency, peak to peak and RMS | Inspect the waveform; the page sets trigger and timebase and freezes a frame; the meter's tuner reads the note |
| `audio-transient` | `timeline` of attack strength with hits marked, or a `readout` of strength, hits and interval | Inspect onset cues; the page sets sensitivity and refractory interval, freezes and clears |

The View family's `audio-live` remains the live signal projection along time
(waveform, spectrogram or pitch); `audio-view` has no meter type (DEC-169), so a
live reading is always Analyze's. The independent `audio-meter` tag is an Analyze monitor; it
does not replace the more detailed inspection tools. Its displays are
at-a-glance readings without gestures, and since DEC-166 so are the tools'
(none has a control or a probe in its frame): the level analyzer reports
sampled dBFS dynamics, history and a threshold; the spectrum analyzer draws
or reads frequencies and holds peaks; the oscilloscope aligns a window to a
trigger and reads its period and amplitude. `audio-view type="spectrogram"` projects a time-frequency data
set; `audio-live` scrolls the live signal as a waveform or a spectrogram,
which the meter no longer does (DEC-167), and the spectrum analyzer inspects
*now* across frequency. The transient tool
provides live onset cues rather than an offline beat grid.

The former offline `audio-analysis`, result card, clip summary, histogram and
generic timeline tags were retired by DEC-035. DEC-036 additionally retired the
onset/beat navigation lanes and current-pitch nameplate as Audio Analyze
Elements. DEC-037 removes the interim tuner without removing pitch analysis.
Their nonvisual algorithms, Worker client, sessions and realtime analyzer
remain available. Whole-clip key, tempo, loudness, summaries, chroma, pitch
tracks and event distributions belong in the
[Analyze API](../../doc/src/content/docs/audio/api/analyze.mdx),
the [Headless classes](../../doc/src/content/docs/audio/headless/index.mdx#analyze)
and application-owned UI. So do the estimates that read a mix (DEC-140):
drum hits, downbeats, the notes of a register, chords, the stereo field and
sections are functions and session tasks, and no Element draws them.

## Composition and evidence

A tool inside a player, or with `input="#deck"`, follows one playback owner
within the current Document or ShadowRoot. It taps that player's output and
observes play, pause, seek, source and owner changes. An explicit caller-owned
`.analyser` may support a live source outside a player. The meter additionally
supports a caller-supplied `.context` for an owned transparent tap, with stable
input/output ports. No tool starts playback, requests microphone permission,
creates its own player or clock, or closes or disconnects a borrowed graph.
Missing graph, denied/unavailable input and silence must remain distinguishable
from a valid measured zero.

The meter retains its existing controller and adds a DOM-free display
reduction (`AudioMeterDisplay`) and canvas painters, all Analyze's since
DEC-167 (`@webmusic/audio/analyze/headless` and `/analyze/render`): `type` selects a VU dial with 300 ms ballistics and PK/CL lamps, a
quasi-peak PPM dial, sample-peak bars, windowed loudness bars, a loudness
history, band levels, a goniometer with the stereo field or a tuner — no
display an Analyze tool owns (DEC-165) and no scrolling history of the signal
(DEC-167); `theme` selects the page greys or colour encoding; `size` presets cap an
adaptive, aspect-kept height at the kit's surface tiers, and `width`/`height`
fix a custom box. Holds decay per frame, not by elapsed time. Readings are meter-grade: windows are polled on animation
frames, loudness is a windowed K-weighted estimate rather than gated EBU R128
programme loudness, peaks are sample peaks, and the trigger is not
sample-accurate. It is not a substitute for the level, spectrum or
oscilloscope inspection tools. `audio-meter` is registered and exported by
Analyze alone: View's names for it are gone (DEC-172), and neither capability
imports the other.

The level tool reports **sampled** RMS and sample peak, in dBFS where
applicable, plus a crest difference. Its rolling history and held peak are
inspection state, not integrated loudness (LUFS), true peak, or a certified
limiter. The threshold compares the measured sample peak with a caller-set
dBFS value; it does not control gain.

The spectrum tool reads bounded FFT evidence from the borrowed analyser and
offers frequency inspection on a logarithmic axis. Its amplitudes are
analyser-derived relative levels, **not calibrated SPL**. Freeze and peak hold
retain a visible comparison; they do not alter the underlying signal.

The oscilloscope reads a recent time-domain frame from the borrowed analyser.
Its trigger aligns a visible crossing within available samples; timebase and
probe inspect only that captured window. It must not retune a borrowed
analyser's FFT size or imply an unbounded history, sample-accurate trigger, or
transport synchronization. Freeze holds a copied display frame, not the graph.

The transient analyzer compares successive signal windows for spectral-flux
and energy changes, then applies sensitivity and a refractory interval to
surface onset cues. Its short event history is an observation of sampling
cadence, not a stable clip-time onset map. Seek, pause, source changes and graph
loss clear or invalidate that history so old cues do not masquerade as live
events. It does not estimate BPM, infer a beat grid or claim sample-accurate
onset timing; those remain API/Headless tasks over decoded audio.

Every tool owns its sampler or analyzer, short-lived UI state, subscriptions
and presenter. It releases those on rebind/disconnect and invalidates callbacks
from older sources. The meter alone may own its documented transparent tap and,
for the display selected, one branch behind the analyser it reads: the two
channels for the PPM, peak, loudness, history and stereometer displays, or a
window of at least 80 ms for the tuner, whose lowest notes the analyser's own
window cannot hold. A branch is one added output edge, removed selectively,
never a change to the owner's connections or tuning. All other borrowed graph resources
remain caller-owned. A frozen display never
becomes a second signal authority; the current player retains data, sound and
transport ownership. Each visible Element owns one neutral outer component
surface and public tokens/parts; applications configure attributes outside the
component. Inspection gestures remain inside the applicable tool.

## Presentation and controls

The meter and the four tools share one presentation (DEC-163, DEC-166), and
since DEC-168 the UI Kit's display frame, which Score's Analyze tools draw in
too — the frame's CSS and contract for each tag, the box, the palette — with
Audio's drawing helpers (DEC-167): an
open shadow root holding one frame round the UI Kit's canvas stage and a
hidden probe the painters read their colours from; `type` chooses the
display, `theme` the neutral roles or `color`'s zones and hues, `size` the
surface tier that caps an aspect-kept height, and `width`/`height` a fixed
box. Each tool has a chart and a readout. A chart labels only its scale,
inside the frame, dropping labels that would touch; a readout draws names,
numbers and units, side by side in a wide frame and stacked in a tall one.
The meters and the readouts write every word through `frameText` in
[`render/draw.ts`](../../packages/audio/src/analyze/render/draw.ts), the most
important first: a word is drawn where it is whole inside the frame and clear
of those before it, and left out where it is not. So a small frame loses words
from the end of that order — the figures of a scale, then names, then units —
and never cuts one or prints one over another, whatever its size and the
length of a value. Bars that a frame makes too short to read beside their
reading stand under it.
Nothing in a frame is a control: no toggle, button, slider, tab or pointer
probe, and no explanatory text. Freeze, holds, thresholds, triggers and
sensitivity are attributes, properties and methods a page binds to its own
UI Kit controls; each reference page shows one such binding. The stage
shows waiting and loading with the shared signal and a failure in words;
routine Live, Paused and Frozen states, silence and an unmatched trigger
draw nothing over the display. The current reading follows the stage's
accessible name. No presentation change alters measurement algorithms or
borrowed graph ownership.

## Offline timing and View composition

Onset times and beat grids are useful code-only results, not separate
performance Element tags. Compute them through `detectOnsets`, `detectTempo`
or an Audio analysis session. When an application wants visible beat markers,
convert the resulting `BeatGrid.beats` seconds to point `Region` values and
assign them to a sibling `audio-view.regions`. That View can already borrow the
player's clip position and perform its documented region interactions. This
does not make the Analyze API own a player or a UI. A tempo with a confidence
below 0.3, which includes the synthetic fallback at zero, must not be presented
as detected beats. The package
holds itself to that: an analysis cuts chords and sections at a grid only when
the tempo has confidence, gives the bars of a fallback grid none, and a job
sends no beat, bar line or key without it.

Key and chords are read from the peaks of the spectrum, and noise has peaks
too. `holdsNotes` in
[`chroma.ts`](../../packages/audio/src/analyze/core/chroma.ts) tells them
apart: the share of the peaks' magnitude that stands at three times the level
around it. It stays near 1% in white, pink and dark noise at every window and
sample rate, and music keeps several percent even under louder noise. A gap
between the two best keys does not tell: noise reaches 0.2.

## What an analysis makes of its input

One rule says what a sample is, in Kernel's
[`processor/samples.ts`](../../packages/kernel/src/processor/samples.ts): a
number that is NaN, infinite or past every PCM format counts as silence. A
function that takes channels applies it on entry (`readable` in
[`core/dsp/analysis-input.ts`](../../packages/audio/src/core/dsp/analysis-input.ts),
which copies a channel only when it holds such a sample), and a reader that
owns its window applies it there (`silenceBroken`), so no filter, running sum
or smoothed reading ever holds a value it cannot leave. A new estimator takes
its channels through `channelsOf`, `monoMix` or `spectrumReader`, which hold
the rule. `verifyPitchCurve` is the documented exception: it judges a
rendering.

Whatever reads a live analyser reads it through Kernel's
[`AnalyserMeter`](../../packages/kernel/src/meter.ts): the meter, the realtime
analyzer, the live view and the microphone's level. The meter takes only the
window's samples from the node and computes the spectrum from them, as the Web
Audio specification defines it. The node's own frequency data cannot be used:
its smoothing adds each spectrum to the one before, so one NaN empties it for
good in Safari and Firefox and one huge number fills it for seconds in every
browser, and only a change of `fftSize`, which a borrowed node may not suffer,
clears it.

A session runs its tasks side by side, so none may fail another. What a sample
rate cannot hold is left out by the estimator that would need it, and a level
that could not be measured is NaN. Errors are for wrong options, and name them:
a function checks its settings on entry (`positiveOption`, `windowOption` and
their neighbours) instead of raising them to the nearest value it can use,
which hid an empty field behind an empty list or an endless search.

## Acceptance

Assert exactly the five Analyze tool registrations and the absence of tuner and
other retired Audio Analyze tags in canonical exports, policy, catalogs and
navigation, and that no entry of View registers or names the meter. Cover
one-player binding, explicit-analyser precedence, meter tap and branch
ownership, the tuner's range from A0 at every sample rate, the eight
display types in both themes and the legacy mode alias, late/replaced sources,
pause/seek/end, graph loss, frozen/held-state reset, threshold, each tool's
chart and readout, spectrum peak hold, oscilloscope trigger/timebase,
transient sensitivity/refractory interval,
silence, callback cancellation and repeated cleanup. Each tag demo pairs one
real player with that tool in its default configuration (DEC-071).
Browser checks inspect normal/narrow widths, keyboard/focus, live data and
device behavior. Static tests alone do not establish acoustic accuracy,
calibrated sound pressure, true-peak capture or sample-accurate onset timing.
