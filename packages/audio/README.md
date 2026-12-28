# @webmusic/audio

**Digital audio for the web.** One package: an immutable `AudioClip` model,
WAV decoding in JavaScript and compressed-audio decoding through a supplied
context's native decoder with optional WASM fallbacks, playback and mixing,
reference-based document editing and local history, waveform / spectrogram views, MIR analysis and
transcription, Components, and React bindings.

```bash
npm install @webmusic/audio
```

That installation keeps the model, API and Headless paths UI-free. Install the
optional presenter peer for Components, the browser renderers and React:

```bash
npm install @webmusic/audio @webmusic/ui
```

Start playback:

```ts
import {loadClipFromUrl} from '@webmusic/audio/io';
import {AudioClipPlayer} from '@webmusic/audio/play/headless/player';

const clip = await loadClipFromUrl('/wav/Arabesque%20No.1.wav');
const player = new AudioClipPlayer(clip);
await player.play();
// Later, when this player is no longer needed: player.dispose();
```

For compressed audio, pass `{context}` to `loadClipFromUrl` or `loadClip` to
try that context's `decodeAudioData` first. If native decoding fails, or no
context is supplied, decoding falls back to an installed decoder for the
format. Browser format support varies; WAV uses the pure-JavaScript path.
Retain players for the interaction lifetime and dispose them during teardown.

…or draw a waveform with a Component:

```ts
import '@webmusic/audio/view/auto';        // registers <audio-view> et al.
```

```html
<audio-view src="/wav/Arabesque%20No.1.wav" type="waveform"></audio-view>
```

The decoded `AudioClip` is the shared currency: decode once, then play,
render, and analyze the same immutable object — or ship it to a Worker.

## Documentation and contribution

Current usage and reference pages are maintained in the documentation site:

- [Getting started](../../doc/src/content/docs/audio/index.mdx)
- [Components](../../doc/src/content/docs/audio/element/index.mdx)
- [Headless](../../doc/src/content/docs/audio/headless/index.mdx)
- [API entries](../../doc/src/content/docs/audio/api/index.mdx)

[Historical package notes](../../.agents/notes/audio/README.md) retain earlier technical material;
they are not the current runnable reference. For development, start at the
[contributor index](../../.agents/README.md):
[product direction](../../.agents/PRODUCT.md),
[design principles](../../.agents/DESIGN-PRINCIPLES.md),
[component design](../../.agents/design/COMPONENT-DESIGN.md) and the
[component index](../../.agents/COMPONENTS.md) own the shared guidance.
Current work is tracked in [STATUS.md](../../.agents/STATUS.md).

## Which entry do I import?

Most subpaths have two levels. The **first level is a capability** —
`io`, `play`, `view`, `analyze`, `react`; the package root is the core model. The
**second level is a form** of that capability: **`headless`** is stateful
code with no UI DOM (operations still have entry-specific environment and
resource requirements); **`element`** is
Components; **`render`** is imperative browser renderers; **`auto`**
registers all elements as an import side effect; **`global`** is the CDN
IIFE bundle; and **`worker`** / **`worker-client`** / **`worker-protocol`**
are the Worker trio — the self-registering Worker runtime, the main-thread
client, and the pure wire types. Play does several jobs, so its `headless`
takes a **third level, the job**: `player`, `instrument`, `effect`, `mixer`,
`recorder` or `buffer`. Each capability's *root*
(`@webmusic/audio/play`, `…/view`, `…/analyze`) is its supported API.
Data helpers and explicit controller factories remain free of UI DOM. Document
editing is part of View, and sequence rendering/WAV export part of Play.

| Entry | What it is |
|---|---|
| `@webmusic/audio` | The core model: immutable `AudioClip`, regions, edit sessions, `BeatGrid`, peaks, events, JSON. Zero DOM. |
| `@webmusic/audio/io` | Loading, format detection and decoding (WAV and AIFF pure-JS; compressed formats prefer a supplied context, then optional WASM fallback), the WAV codec and writing a clip as WAV (DEC-172), with typed failures (DEC-173). |
| `@webmusic/audio/io/load` | Just the loader: `loadClip`, `loadClipFromUrl`, `clipFromAudioBuffer`, limits and typed failures. |
| `@webmusic/audio/io/formats` | Decoding, the WAV codec and the AIFF reader only. |
| `@webmusic/audio/io/worker-client` | Main-thread client for worker-offloaded decoding (`createDecoderWorker`). |
| `@webmusic/audio/io/worker-protocol` | The decode-worker wire types, engine-free. |
| `@webmusic/audio/io/worker` | The self-registering decode Worker runtime. |
| `@webmusic/audio/play` | Offline render of clips, edited sequences and documents (`renderClipWithEffect`, `exportAudioSequenceWav`, `renderAudioDocument`) and transport helpers. |
| `@webmusic/audio/play/headless` | Every Headless class of Play: all that the six entries below export, and `parameterGroupsOf` with `watchParameterGroups`. |
| `@webmusic/audio/play/headless/player` | Play recordings: `AudioPlayer`, `AudioClipPlayer`, `AudioPlaylist`, the playback engines and `playBufferRegion`. |
| `@webmusic/audio/play/headless/instrument` | Compute sound one sample at a time with `AdditiveVoice` and `StringVoice`. |
| `@webmusic/audio/play/headless/effect` | Change the sound of a player: the effect builders, `customEffect`, `chainEffects` and `insertEffect`. |
| `@webmusic/audio/play/headless/mixer` | Play several clips or players together with `AudioMixer`. |
| `@webmusic/audio/play/headless/recorder` | Take live sound in with `AudioRecorder` and `MicrophoneInput`. |
| `@webmusic/audio/play/headless/buffer` | Share samples by name in one AudioContext: `SharedBuffers`, `BufferModule`, `BufferPlayer`, `BufferRecorder` and `createBufferPlugins`. |
| `@webmusic/audio/play/drivers` | Pointer / scroll / orientation / value transport adapters — Kernel's, shared with Score. |
| `@webmusic/audio/play/element` | `<audio-player>`, `<audio-playlist>`, `<audio-mixer>`, `<audio-recorder>`, `<audio-microphone>`, `<audio-effect>`, `<audio-panel>`. |
| `@webmusic/audio/play/auto` | Import for side effect: registers every play element. |
| `@webmusic/audio/play/global` | Browser IIFE bundle (`window.WebMusicAudioPlay`). |
| `@webmusic/audio/view` | Stateless view data: peaks, pitch contours, live columns, geometry and colormaps, plus sequence operations, document contracts and range-processor recipes for editing. |
| `@webmusic/audio/view/headless` | `createAudioView`, the view models, the timeline, `createLiveAudioView` and `AudioClipEditor` (one document, transactions/history and interaction sessions). |
| `@webmusic/audio/view/render` | Imperative browser visualizers. |
| `@webmusic/audio/view/element` | `<audio-view>`, `<audio-live>` and `<audio-clip>`. |
| `@webmusic/audio/view/auto` | Import for side effect: registers every view element. |
| `@webmusic/audio/view/global` | Browser IIFE bundle (`window.WebMusicAudioView`). |
| `@webmusic/audio/analyze` | One-shot MIR analysis of key, tempo, pitch, loudness, onsets, spectrogram, summaries, drum hits, downbeats, notes, chroma and chords, the stereo field and sections. Includes meter arithmetic and pitch, glide and harmonic checks with `verifyPitchCurve`. |
| `@webmusic/audio/analyze/headless` | Stateful analysis sessions, live trackers and the analysis worker client; `AudioMeterController` and the `AudioMeterDisplay` reductions behind the eight meter displays. |
| `@webmusic/audio/analyze/render` | The meter display painters and palette helpers. |
| `@webmusic/audio/analyze/element` | Canonical live `<audio-meter>`, `<audio-level>`, `<audio-spectrum>`, `<audio-oscilloscope>` and `<audio-transient>` tools; offline onset, beat and whole-clip reports use Analyze API/Headless entries. |
| `@webmusic/audio/analyze/transcribe` | Audio→note transcription emitting family-neutral note events (assemble a `Score` with `@webmusic/bridge`). |
| `@webmusic/audio/analyze/auto` | Import for side effect: registers every analyze element. |
| `@webmusic/audio/analyze/global` | Browser IIFE bundle (`window.WebMusicAudioAnalyze`). |
| `@webmusic/audio/analyze/worker-client` | Main-thread client for analysis in a Worker (`createAnalysisWorker`). |
| `@webmusic/audio/analyze/worker-protocol` | The analysis wire types and constants for a custom host. |
| `@webmusic/audio/analyze/worker` | The self-registering analysis Worker runtime. |
| `@webmusic/audio/react` | React provider, hooks, views, controls and presets in the shape of `@webmusic/score/react`. |

## Tempo and beat tracking

`detectTempo(channels, sampleRate)` from `@webmusic/audio/analyze` uses Kernel
FFTs to estimate BPM, variable beat times and optional bar starts. Apply
`clip.withBeatGrid(grid)` from a confidence of 0.3. Below that, treat the
recording as one without a beat. Most music can be counted at several levels,
and the result can be half or double the tempo of a score; `minBpm` and
`maxBpm` choose among them. The grid keeps counting through a rest, so the
music after it stays in place during tempo sync. The
[tempo reference](../../doc/src/content/docs/audio/api/analyze.mdx#tempo)
describes levels, limits, confidence and what is read less reliably.

For a continuous PCM stream, use `createTempoTracker({sampleRate})` from
`@webmusic/audio/analyze/headless`. Push consecutive blocks once each.
The [streaming tracker](../../doc/src/content/docs/audio/headless/analyze/realtime-analyzer.mdx#streaming-tempo)
reports local BPM, confidence, phase, the next predicted beat and a rolling
BeatGrid. Reset it after seeking or dropping samples.

Use
[`createMicrophoneTempoTracker`](../../doc/src/content/docs/audio/headless/analyze/realtime-analyzer.mdx#microphone-tempo)
from the same entry for live input. Start from a user gesture and call
`stop()` on teardown. The AudioWorklet measures attacks without monitoring
the microphone. An explicit
[`calibrate()`](../../doc/src/content/docs/audio/headless/analyze/realtime-analyzer.mdx#latency-calibration)
plays five short probes and applies the measured round trip. The one-way
delays are estimates. Use `switchInput()` to replace a live stream. Opt in
to `autoRecalibrate` for probes after device changes and suspensions, or to
`persistCalibration` to save and restore route-specific results. Automatic
sides track observable drift during playback. Both streaming paths leave out
room noise, weigh the levels that the last 24 seconds repeat, and start fresh
when another piece begins. The microphone snapshot's `timing` maps beats onto
the AudioContext clock, compensates for capture and output delay and skips
late deadlines. After a suspension an attack has to confirm the beat before it
is predicted again.

To follow the input with a playing stretch clip, share its context, supply
`playbackClock: () => player.clock`
and call [`player.syncToBeat(frame)`](../../doc/src/content/docs/audio/headless/play/audio-clip-player.mdx#following-live-beats)
from `onUpdate`. The clip keeps its speed when the input counts halves,
thirds or multiples of its beats.

## Decoded levels and multichannel analysis

[`measureLoudness`](../../doc/src/content/docs/audio/api/analyze.mdx#loudness)
reports sample peaks in `samplePeakDb` (dBFS) and a fourfold oversampled
estimate in `truePeakDb` (dBTP). For 5.1 and 7.1 it omits channel four
from LUFS. Pass `channelWeights` for other speaker orders. Key and onset
analysis combine power across channels by default so opposite polarities
remain audible to the detector. Set `channelMode: 'mix'` for mono summation.

## Native pitch detection

Use `detectPitch(frame, sampleRate)` from `@webmusic/audio/analyze` for a
synchronous frequency in Hz and a clarity score. For a monophonic channel,
`await trackPitch(channel, sampleRate)` follows the fundamental over time.
Both use Kernel FFT autocorrelation. For bass, set `minFrequency` in Hz
and omit `frameSize` to let native tracking size the window for the sample
rate and the longest requested period. Zero Hz means the estimate was rejected
or the frame was unvoiced. The legacy `'pitchy'` engine name selects native
tracking. The [pitch reference](../../doc/src/content/docs/audio/api/analyze.mdx#pitch)
covers window sizes, frequency bounds, clarity and optional engines.
For live input, pass `pitch: true` and optional `pitchOptions` to
`createRealtimeAnalyzer` from `@webmusic/audio/analyze/headless`.

## Native frame features

`extractFeatures(channel, sampleRate, names?, options?)` from
`@webmusic/audio/analyze` returns frame centres in seconds, scalar tracks
and per-frame vectors. The default selection measures RMS, spectral centroid,
rolloff, flatness, zero crossings and MFCCs. Use `AUDIO_FEATURE_NAMES` for
all 22 descriptors, including mel bands, chroma and the complex spectrum.
The native TypeScript implementation shares a Kernel FFT across the requested
spectral features and skips it for time-domain measurements alone.
See the [frame feature reference](../../doc/src/content/docs/audio/api/analyze.mdx#frame-features)
for windowing, units, vector layouts and migration details.

## Offline time stretching

`timeStretch(channels, sampleRate, {rate: 1.5})` from `@webmusic/audio/play`
renders a shorter copy at the original sample rate. The default WSOLA
matches overlapping waveforms across all channels to preserve pitch. Pass
`algorithm: 'ola'` for simple overlap-add or `algorithm: 'phase-vocoder'`
for sustained notes and chords. The phase vocoder uses Kernel's FFT,
inverse FFT and Hann window. For percussion mixed with sustained notes,
choose `algorithm: 'hybrid'`. It separates short attacks, stretches the
remaining audio with the phase vocoder and restores the attacks at native
speed on the new timeline. Both spectral modes lock nearby bins to the
same peak by default. Set `phaseLocking: false` to compare independent bins.
All four algorithms run synchronously in TypeScript and accept a rate
map in source frames. See the [rate map and limits](../../doc/src/content/docs/audio/api/play.mdx#offline-time-stretching).
For live pitch-preserving playback choose [the stretch engine](../../doc/src/content/docs/audio/headless/play/audio-clip-player.mdx#live-time-stretching).
It follows individual BeatGrid markers, accepts tempo changes during playback
and provides a device-latency estimate for the playback cursor. Buffer
playback still resamples when its rate changes.

## Independent pitch shifting

[`pitchShift(channels, sampleRate, {semitones: 7})`](../../doc/src/content/docs/audio/api/play.mdx#offline-pitch-shifting)
from `@webmusic/audio/play` returns new PCM channels a fifth higher with the
original frame count. For a decoded clip with `engine: 'stretch'`, pass
`pitchSemitones` or call `player.setPitchSemitones(7)` during playback.
The setting accepts fractional semitones from −24 to +24, defaults to zero
and leaves tempo and loop timing intact. Formants move with the pitch by default.

For an isolated voice, set `preservesFormants: true` on either path to
keep the vocal resonances near their original frequencies. Adjust
`formantSemitones` independently from −12 to +12. During playback use
`player.setPreservesFormants(true)` and `player.setFormantSemitones(-2)`
to lower the envelope by two semitones relative to the recording. See
[formant processing and limits](../../doc/src/content/docs/audio/api/play.mdx#formant-preservation-and-adjustment).

## Optional engines stay optional

Everything heavy is an optional peer, reached only when you use the feature.
Install none of them and WAV decoding, playback, view models and the pure-JS
analyzers still work.

| Peer | Needed by |
|---|---|
| `@webmusic/ui` | Everything drawn, each of which imports it: `/view/element`, `/play/element`, `/analyze/element`, `/view/auto`, `/play/auto`, `/analyze/auto`, `/view/render`, `/analyze/render` and `/react`. Package roots and `/headless` entries never reach it, and the `/global` bundles carry their own copy. |
| `react` | `/react` |
| `mpg123-decoder`, `ogg-opus-decoder`, `@wasm-audio-decoders/flac`, `@wasm-audio-decoders/ogg-vorbis` | MP3, Opus, FLAC and Ogg Vorbis files read where no AudioContext decodes them, as in a decode worker |
| `music-metadata` | Reading a file's tags, with the loader's `metadata` option |
| `essentia.js`, `aubiojs`, `pitchfinder` | The tempo and pitch engines of those names; the built-in ones need none. `aubiojs` 0.2.1 gives pitch only |
| `@spotify/basic-pitch`, `@magenta/music`, each with `@tensorflow/tfjs` | `/analyze/transcribe`, with `engine: 'magenta-oaf'` for `@magenta/music`; the default engine does not work with `@spotify/basic-pitch` 1.0.1 |

## Workers

`createDecoderWorker()` / `createAnalysisWorker()` spawn the bundled module
workers with a statically analyzable `new URL(...)`. Confirm that the consumer's
bundler emits the worker asset at the expected URL. Pass your own `Worker` or a
factory to control spawning. The `/global` bundles hold the Components, which
use neither worker.

For decoded [stretch playback](../../doc/src/content/docs/audio/headless/play/audio-clip-player.mdx#live-time-stretching),
`preload()` or the first `play()` loads the processor and analysis code in
split builds. At 96,000 samples across channels, attack analysis starts
using a private Blob Worker when available. Reusing one immutable `AudioClip`
shares the scan and its compact markers across players. Each processor owns
a separate PCM copy. Disposing the last waiter cancels unfinished analysis.

Formant processing shares read-only Kernel FFT plans and window tables across
tracks in one worklet module. Each track owns its filter state. Stereo pairs
use one complex analysis per window, and the worklet prepares the next
measurement between filter updates. Check the intended mix on the target
device, especially with high sample rates or many simultaneous pitch shifts.

## Architecture

The following notes explain Audio-specific contracts and implementation
tradeoffs. Current walkthroughs live in the site references above;
the [historical package notes](../../.agents/notes/audio/README.md) preserve earlier material. Repository-wide
rules and their enforcement are owned by
[ARCHITECTURE.md](../../.agents/ARCHITECTURE.md), with accepted design decisions
linked from the contributor index.

### The one idea: decode once, share the object

Static playback and analysis consume immutable `AudioClip` data; editable documents
retain those samples as assets behind an immutable `AudioSequence`.
Decoding is the expensive, format-specific step, so it happens once and its
result becomes plain data that playback, rendering, analysis and Workers all
read without re-deriving anything:

```
bytes ──decode──▶ AudioClip ──┬──▶ play     (engines, mixer, recorder)
                              ├──▶ view     (waveform, spectrogram, pitch)
                              ├──▶ analyze  (key, tempo, onsets, transcribe)
                              └──▶ postMessage to a Worker (structured clone)
```

`AudioClip` is immutable and its mutators return new instances (`slice`,
`withRegions`, `withBeatGrid`, `withMetadata`). Sample accessors
(`channelData`, `channels`) hand back **defensive copies**, so no consumer can
reach in and corrupt a clip another consumer is reading — the property that
makes it safe to share one clip across a renderer, an analysis session and a
Worker at the same time. `toAudioBuffer(context)` is memoized per clip and
context, because that conversion is the one place the model has to touch Web
Audio.

A clip may also carry **no samples at all**: a streaming clip holds a
`sourceUrl`, `length` and `numberOfChannels`, and `hasSamples` is false. That
single flag is what lets a 3-hour podcast and a 2-second drum hit travel
through the same API — the playback layer picks an engine from it rather than
the caller picking a code path.

### One editable document, borrowed playback and views

`AudioClipEditor` owns a contiguous sequence of immutable asset references and
silence segments, monotonic document revisions and optional bounded local
history. Structural commands, clipboard and undo retain references rather than
copying complete PCM. Gain/envelopes are segment parameters; explicit range
processing commits a new asset. Asset readers copy bounded ranges and expose
leases for retained roots, history, clipboard, checkpoints, views and playback.

Play borrows `AudioDocumentSource`; View borrows `AudioClipEditorPort`. They
import only Core contracts; the editor lives in View Headless. The native `AudioPlayer` prepares bounded
sequence playback, reports requested/applied revisions, maps surviving frame
positions and stays paused after application. A waveform hides incompatible
playback paint/seek while displaying the newer edit. Its extrema cache reads
visible ranges without rendering a complete sequence for every commit.

`loadAudioClipEditor(url)` loads a file into a new editor that the application
owns; assign it to `<audio-player>` and `<audio-clip editable>` (and any
read-only `<audio-view>`) through `.editor` and dispose it when done. See the
[View API](../../doc/src/content/docs/audio/api/view.mdx) and the
[clip editor](../../doc/src/content/docs/audio/element/view/audio-clip.mdx).

### Four layers, one direction

Each capability directory (`play`, `view`, `analyze`) repeats the same
internal structure, and imports only ever point one way:

```
core ──▶ headless ──▶ api ──▶ element
  ▲          │         │
  └──────────┴─────────┘   (higher layers may reach core directly)
```

| Layer | Holds | May it touch the DOM? |
|---|---|---|
| `core/` | Stateless algorithms, contracts, data transforms. Internal — never a published entry, so helpers do not become permanent semver surface. | No |
| `headless/` | Stateful, code-only classes: engines, sessions, controllers, view models. | No |
| `api/` | The supported code-facing facade the capability root re-exports. **The capability root is the API**; `api/` is its implementation. | No |
| `element/` | Styled Components. Each class composes a Headless instance with a `@webmusic/ui` presenter. | Yes — it is the only layer that may |

`core`, `headless` and `api` are **code-only**: they cannot reference DOM,
canvas or SVG types, cannot create or mutate nodes, and cannot carry markup or
packaged styles. This is not a convention — `scripts/check-architecture.mjs`
parses every module and fails the build on a violation, and the DOM-free entry
list in `scripts/package-policy.mjs` additionally forbids any runtime
`window` / `document` / `customElements` reference from the public roots,
`/headless`, and the Worker client and protocol entries.

The payoff is that `/headless` runs unchanged in Node, in a Worker and under
SSR. Imperative browser renderers are not smuggled into that layer; they are
an explicit `/render` adapter instead.

### Which capability may see which

```
core ◀── io ◀── play ◀──┬── view
                        └── analyze
react may use them all
```

`play` depends on `core` and `io`, the decoders, loaders and encoders; `view`
and `analyze` depend on those and on `play`, which never depends on either. The
editing API and `AudioClipEditor` depend only on Core and injected ports, and
`loadAudioClipEditor` loads a URL through I/O's loader. `<audio-meter>`, its
controller, display reduction and painters are Analyze's (DEC-167), and no View
entry exports them (DEC-172). View's pitch drawing tracks with the package
core's pitch frames, which Analyze's `trackPitch` also runs (DEC-169), so View
depends on no Analyze code. The checker enforces the table, so the DAG cannot
quietly acquire a cycle.

Across packages the rule is starker: **`@webmusic/audio` never imports
`@webmusic/score`, in either direction, no exceptions.** Anything needing both
families lives in `@webmusic/bridge`. That is why transcription
(`/analyze/transcribe`) emits a family-neutral `TranscribedNote`
(`{startSeconds, endSeconds, midi, velocity}`) instead of a `Score` — the
symbolic assembly step is the bridge's job, and this package stays unaware
that `Score` exists.

### What the kernel provides, and why

`@webmusic/kernel` is a **required** peer, not a dependency. Element identity
and transport contracts only work if every package in the graph shares exactly
one instance, so the build externalizes it and the consumer's copy wins. The
admission rule for putting anything in there is deliberately strict: two
drifting copies must already exist, or it must be a contract both families
implement. Key Audio integrations include the following entries.

| Kernel entry | Used by | For |
|---|---|---|
| `/transport` | `buffer-engine.ts`, `stretch-clock.ts`, `core/time/timeline-mapping.ts` | `TransportClock` affine anchor math, `TempoClock` and `TimelineMapping` |
| `/session` | clip players, buffer and stretch engines | Read-only mapped anchors, scheduling invalidation and attachment lifetime |
| `/tick` | `media-engine.ts` | Throttle-resistant loop watching |
| `/player` | `player.ts`, `playerlike-contract.ts` | The `PlayerLike` control contract and its capability tiers |
| `/effect` | `play/core/effect.ts` | `Effect` / `EffectNodes` over `BaseAudioContext` |
| `/audio-context` | player, mixer, recorder | One AudioContext construction path |
| `/meter` | `analyze/headless/meter.ts` | The shared analyser-meter core both families read frames through |
| `/events` | `core/events/EventEmitter.ts` | The hardened emitter (a one-line re-export shim) |
| `/element`, `/worker` | element bases, Worker runtimes and clients | Connected-lifetime cleanup; `WorkerLike` + `RequestTracker` + `dedicatedWorkerScope()` |

Two patterns keep those seams honest. **Re-export shims**: the public
`EventEmitter` is a header comment plus one `export … from` line, so the API
is unchanged while the implementation lives in the kernel. **Type-level
contract assertions**: `play/headless/playerlike-contract.ts` pins
`AudioClipPlayer` against `PlayerLike` and each capability tier it advertises
using a `Satisfies<T extends U, U>` alias. It emits no runtime code and is
imported from a public entry solely so the reachability gate sees it; if the
player ever drifts from the contract, `typecheck` fails instead of a consumer
discovering it at runtime.

### The transport clock

Position bookkeeping is the part of a playback engine that most often rots, so
it is not hand-rolled here. There is exactly one reference time domain —
`AudioContext.currentTime` — and one abstraction over it, the kernel's
`TransportClock`:

```
position(t) = paused ? originPosition
                     : originPosition + (t - originTime) * rate
```

Pure affine math over an injectable clock. Every mutator takes the reference
time explicitly, so nothing samples a clock behind the caller's back, and
every anchor mutator rejects non-finite input rather than silently poisoning
every later read.

Independent buffer and stretch players expose a `TransportClockReader`.
When attached to a Kernel `SessionTransport`, both use the Session's
read-only clock mapped into clip seconds. They report `shared-anchor`.
The buffer engine schedules sources with `source.start(when)`, and the
stretch worklet computes position from the same anchor at each audio frame.
The Session invalidates old work before a seek, rate change or new loop.
The stretch engine plays on through a new rate or loop until the new anchor
arrives, for 0.1 s at most.
The media engine follows commands and reports `media-follower`.
Shared scheduling does not compensate device or effect latency.

Two invariants are worth knowing because they are load-bearing:

- **The clock's position axis is UNWRAPPED under loop.** It advances
  monotonically past the loop end and `currentTime` applies the loop-window
  modulo at read. Every stop point (pause / stop / seek / natural end / live
  loop change) normalizes the paused position back into the window, because
  that value feeds the next `source.start(at, offset)` and a native offset
  past `loopEnd` would never re-enter the loop.
- **A scheduled start is modeled, not faked.** `startAt(t, position)` arms the
  clock at a future instant and holds the position through the pre-roll, which
  is what makes `play(when)` sample-accurate and makes a rate change during
  the pre-roll alter only the post-start slope.

### Playback engines

`PlaybackEngine` is the seam that lets one player serve both a 2-second sample
and a 3-hour stream. Automatic selection uses these two engines.

| | `BufferEngine` | `MediaEngine` |
|---|---|---|
| Source | `AudioBufferSourceNode` | Host-supplied streaming adapter |
| Needs decoded samples | Yes | No — streams from a URL |
| Sample-accurate `play(when)` | Yes | Accepts and ignores it |
| Native gapless loop | Yes (`loopStart`/`loopEnd`) | Range loops polled on a kernel tick |
| Exposes a `clock` | Yes | No — a buffered media clock cannot sync |

`AudioClipPlayer` picks between them (`engine: 'auto'` → decoded samples take
the buffer engine; a clip without samples is streamed from its URL, and so is
one over 10 min where the host gives a `mediaAdapterFactory`).
An explicit `engine: 'stretch'` adds a third option for decoded audio. Its
AudioWorklet accepts absolute future starts and handles loops in software.
Await `preload()` before attaching
[Session scheduling](../../doc/src/content/docs/audio/headless/play/audio-clip-player.mdx#shared-session-scheduling).
Under a Session the mapped rate must be 0.25–4. The player follows clip
seconds without retiming individual BeatGrid intervals. All three engines
share the same graph tail.

```
engine.output ─▶ gain ─▶ panner ─▶ [effect] ─▶ analyser ─▶ destination
```

`MediaEngine` deliberately owns **no browser surface**. A host adapter supplies
the streaming source and its graph connection, so the engine is testable in
Node and a non-browser runtime can inject its own implementation; the element
layer supplies the browser adapter. The `clock` being optional on the contract
is honest rather than convenient: consumers feature-test for it, and an engine
that lacks it joins a Session as a `media-follower`, which follows the commands
and is brought back when it drifts instead of claiming the shared clock.

### Rendering: view models and adapters are separate on purpose

The `view` capability splits in two, and the split is the point:

- **`/view/headless`** computes *what* to draw — window ranges, column
  geometry, playhead position — and returns values. No canvas, no DOM.
- **`/view/render`** is an explicit imperative adapter that paints onto a
  caller-owned surface. It is a `/render` entry precisely so it can never be
  mistaken for a Headless class.

Both time-axis renderers share the same two constraints. **The canvas is
viewport-sized and static**: scrolling redraws its contents at a new offset
rather than moving the layer, which keeps it off sub-pixel composite positions
(that shimmer) and safely under the ~16384px backing cap that would otherwise
upscale a long clip into blur. **The playhead is a separate overlay** moved by
`transform`, so a cursor tick never repaints the image beneath it.

Beyond that the two diverge by what they cost:

- The **waveform** paints only the visible columns, always. Playhead updates
  coalesce onto one animation frame, peaks are read straight from the level's
  `Int8Array`, and the fill colour is memoized across each run of columns that
  share it — a repaint at a 20 Hz cursor rate must not allocate per column.
- The **spectrogram** rasterizes a stripe: the colormap is packed once into a
  256-entry RGBA lookup table, the frequency→bin map is resolved once per
  paint, and the stripe leaves in a single `putImageData` through a
  `Uint32Array` view. Region outlines live on their own canvas, so editing a
  region never re-rasterizes the image. `virtualization` bounds the stripe to
  the visible area plus its buffer screens; set it `false` to force a
  full-clip paint.

`AudioPeaks` is a **pyramid**, not a flat array: the renderer picks the
coarsest level that still has at least one peak per pixel column, so zooming
changes which level is read rather than how much work a paint does.

### Workers: three entries, never two

Both offloadable capabilities ship the same trio, and the split exists so the
pure parts stay importable everywhere:

| Entry | Purity |
|---|---|
| `…/worker-protocol` | Wire types **and the pure handler**. No worker globals — unit-testable in plain Node. |
| `…/worker-client` | Main-thread client. Constructs a `Worker` only when asked. |
| `…/worker` | The runtime. A **declared side-effect entry**: evaluating it registers the message handler. |

Registration is guarded by the kernel's `dedicatedWorkerScope()`, which
requires a real `DedicatedWorkerGlobalScope` — Service and Shared worker scopes
inherit from `WorkerGlobalScope` but lack the dedicated worker's global
`postMessage` channel, so a looser check would register in the wrong realm.
Importing a worker runtime from Node, SSR or the main thread is therefore a
harmless no-op, which is what keeps the pure handler beside it testable.

Messages carry a protocol identity and version. A stray message from another
library, or a client left over from a different release, fails with a protocol
error instead of surfacing as a confusing decode or analysis failure. The
header is optional for legacy senders and validated when present.

Sample transfer is zero-copy in both directions: channel buffers are
transferred rather than cloned, and responses clone any array the incremental
session still caches *before* transferring it, so offloading analysis does not
detach the cache it depends on.

### Components: composition, not inheritance

A domain Component here is one equation:

```
Headless instance + @webmusic/ui presenter, composed by the Element class
```

The Element class is the browser composition root. It translates attributes,
properties and events, decides resource ownership, and supplies the small
structural binding the presenter needs — and that mapping stays *in the
class*, not in a separate adapter layer. `<audio-meter>` is the reference
shape: `createMeterController`, `createMeterDisplay`, `createMeterPainter`,
`mountMeterUI`, `paintMeterFrame` and `onMeterError` are `protected`, so an
application can subclass, override one hook and register its own tag.

This is why there are three independent consumer paths rather than one blessed
one: import `/auto` and get registered components; import `/headless` and
render a completely custom UI with no presenter package in the build; or
import the side-effect-free `/element` classes and register your own tags.

`@webmusic/ui` stays an **optional** peer because of that middle path — roots
and `/headless` never reach it. The two renderers do: `/view/render`, whose clip
editor draws with the kit's controls, and `/analyze/render`, whose painters take
its display palette, import it statically, so a consumer of either resolves the
presenter peer even when only a canvas waveform or a meter is wanted.

### Modules and ports

Every Element and Headless runtime is a module (DEC-068). `AudioPlayer.module`
exposes the player's `audio` output; the player Element provides the Session
`transport` and its clip to nested companions; `<audio-mixer>` is a Rack whose
master and channels are audio ports; analysers, the meter and views consume an
audio port, the transport and the clip. Containment connects a child to the nearest
provider; `input="#id"` and `port="name"` name an explicit input instead. The
outermost player or mixer owns the Session; a standalone player is a Session of
one.

```html
<audio-player id="deck" src="/mp3/Arabesque%20No.1.mp3" controls="show">
  <audio-effect type="filter" frequency="6000"></audio-effect>
  <audio-view type="waveform"></audio-view>
</audio-player>
<audio-spectrum input="#deck"></audio-spectrum>
```

### Optional engines stay out of the graph

Everything heavy — WASM decoders, ML transcription, analysis engines — is an
optional peer reached through a **guarded dynamic import** of its literal
name, written ``await import('pkg' as string)``. The `as string` only spares
TypeScript from resolving the optional peer's types. The built
files keep `import('pkg')`, so a consumer's bundler includes an engine that is
installed. One that is not installed is the bundler's to leave out: Vite does
so from this package's `peerDependenciesMeta` with no configuration, and the
import then rejects and the feature falls back; with another bundler, mark the
optional peers you have not installed as external. The architecture gate
forbids any entry from *statically* reaching an optional peer, and
`test/optional-peers.test.ts` holds every dynamic import to a literal name the
manifest declares optional.

The decoding ladder is explicit in `src/io/decode.ts`: WAV and AIFF use
pure-JavaScript parsers, including in Node and Workers. For compressed formats, and
for a codec those parsers do not read, a supplied context's `decodeAudioData` is tried first; failure or absence of a
context falls through to format-specific optional WASM decoders. Installing a
decoder is not required when the supplied native decoder succeeds. Analysis
also offers pure-JavaScript estimators alongside optional engines; consult the
analysis reference for the options each engine implements.

The licensing consequence is the real motive: copyleft and MPL engines can only
ever be optional peers, and `npm run check:licenses` fails the build if one
becomes a hard dependency.

### What the build guarantees

- **Public entries are reviewed explicitly.** Entry changes must reconcile the
  package manifest, build configuration and applicable policies described in
  [ARCHITECTURE.md](../../.agents/ARCHITECTURE.md).
- **`sideEffects` is an explicit list**, not `false` and not absent: exactly
  the two Worker runtimes and the three capability `/auto` entries with their
  `/global` bundles. Everything else must be pure, so a bundler can drop what an
  app does not import.
- **Every export maps to a build entry and back** — no orphan builds, no
  exported target that does not exist on disk or in the `npm pack` file list.
- **The built packages are checked, not just the sources**: every ESM target
  imports and every CJS target requires under Node, each browser IIFE
  evaluated in a VM sandbox exposes its global and registers its elements, and
  CommonJS worker clients fall back without constructing a `Worker`.

### Trade-offs and known edges

The design buys its properties with real costs. The honest list:

- **Defensive copies cost memory.** `channels()` copies every channel, so a
  caller that holds the result alongside the clip doubles resident PCM. The
  incremental analysis session used to retain exactly such a copy for the
  lifetime of the session and now diffs against the clip it already holds;
  callers doing the same should follow suit.
- **Explicit sample processing allocates.** `ClipEditSession` remains a
  materializing clip-transform API. `AudioClipEditor` uses reference sequences
  for structural edits/history and bounds explicit processing/export buffers.
  Its history-only asset budget does not cap current content or total browser memory.
- **`engine: 'auto'` guesses.** Decoded samples take the buffer engine,
  except over 10 minutes where there is a URL and a way to stream it. The
  threshold is a heuristic about memory, not a statement about your clip —
  pass `engine` explicitly when you know better. Choose `'stretch'`
  explicitly to preserve pitch while following Session rate changes.
- **The media engine has no clock.** Range loops are polled, and the wrap is
  bounded by the tick interval rather than being sample-accurate. That is a
  property of `HTMLMediaElement`'s buffered clock, not something the engine
  can paper over.
- **The spectrogram's `virtualization` is on by default** and repaints on
  scroll. Turning it off gives one full-clip paint and no scroll cost, which
  is the better trade only for short clips.
- **Type-level contract assertions are compile-time only.** They catch drift
  in this repository's `typecheck`; a JavaScript consumer implementing
  `PlayerLike` by hand gets no such guardrail, which is why the runtime
  `is*Player()` guards exist alongside them.

### Reading the source

| Question | Start at |
|---|---|
| What is a clip? | `src/core/model/AudioClip.ts` |
| How does playback stay in time? | `src/play/headless/engines/buffer-engine.ts` and `src/play/headless/engines/stretch-engine.ts` |
| Where is the engine contract? | the `PlaybackEngine` interface in `buffer-engine.ts` |
| How does the player wire its graph? | `src/play/headless/player.ts` |
| How is a component composed? | `src/analyze/element/audio-meter.ts` |
| How does a renderer stay cheap? | `src/view/render/waveform.ts` |
| How is analysis offloaded? | `src/analyze/headless/worker-protocol.ts` and `worker-client.ts` beside it |
| What is enforced, and where? | `scripts/package-policy.mjs` |

## The WebMusic ecosystem

| Package | What it is |
|---|---|
| [`@webmusic/kernel`](https://github.com/koperative-lab/WebMusic) | The zero-domain contracts every package shares. |
| `@webmusic/ui` | Optional domain-neutral presenters used by Audio Components and the browser renderers. |
| [`@webmusic/score`](https://github.com/koperative-lab/WebMusic) | Symbolic music: MIDI / MusicXML / MXL / ABC scores. |
| `@webmusic/audio` | This package. |
| [`@webmusic/bridge`](https://github.com/koperative-lab/WebMusic) | Score ↔ audio: synchronized playback, score→clip rendering, transcription assembly. |

Apache-2.0
