# Implementation status and open work

> The five packages in this source are the `0.5.0` candidate. It is not
> published. Its gates and every open manual check are under
> [RELEASE-02](#release-02-manual-checks-open-for-050); the
> [preparation notes](release/0.5.0.md) own what it changes and how to
> upgrade.
>
> The published release is `0.4.0` of all five packages: from `fc5b139` on
> 2026-12-01, tag `v0.4.0`, merged into `main` by pull request #53
> (`7f3567e`). Its [delivery record](release/0.4.0.md#delivery-record) keeps
> the registry metadata. `0.3.0` was prepared and never published; what it
> held shipped in `0.4.0`.
>
> The Agent Toolkit's baseline is the published `0.4.0`. Its context is a
> snapshot of the source that says, package by package, whether it equals
> that release. It moves to `0.5.0`
> [after the tag](release/PUBLISHING.md#move-the-agent-toolkit-to-the-release).
>
> [PRODUCT](PRODUCT.md) and [DECISIONS](DECISIONS.md) own the direction and
> the accepted choices. Plans, audits and records keep their own dates.

## Checkout profile

The candidate joins these lines of work, each accepted in its decisions:

| Work | Decisions | Contract |
|---|---|---|
| Parameters on controls, published, bound, driven by authored code and by plugins; what a player draws as a control | DEC-100, DEC-104 to DEC-106, DEC-109 | [Parameters](design/PARAMETERS.md) |
| Every part styled by contract: tokens, rules, skins, text and media, a stage of a given size, and fonts of a project's own | DEC-101 to DEC-103, DEC-219 | [Styling](design/STYLING.md) |
| A UI Kit of objects, from which the packages' Components are built, in one way of drawing | DEC-110, DEC-114 to DEC-127, DEC-131 to DEC-139, DEC-156, DEC-157, DEC-176 to DEC-182, DEC-222 to DEC-224 | [Visual design](design/VISUAL-DESIGN.md), [UI Kit README](../packages/ui/README.md) |
| More official components, among them the microphone, the metronome and Audio's panel; one reader for what `0.4.0` saved | DEC-107, DEC-108, DEC-111, DEC-217, DEC-218 | [Component manifest](design/DEVELOPER-TOOLS.md#component-manifest) |
| Score Analyze as displays; guitar, tablature and live notes in Score View | DEC-112, DEC-113, DEC-128 to DEC-130, DEC-170 | [Analyze](design/ANALYZE-COMPONENTS.md), [View](design/VIEW-COMPONENTS.md) |
| Audio Analyze reads a mix; Audio View draws along time | DEC-140, DEC-151, DEC-154, DEC-162 to DEC-169, DEC-225 to DEC-227 | [Audio Analyze](design/AUDIO-ANALYZE-COMPONENTS.md), [Audio View](design/AUDIO-VIEW-COMPONENTS.md) |
| The App and Component layers: an app's page, its Session, judging, measurements, an arrangement, documents and drawings | DEC-141 to DEC-148, DEC-155, DEC-183 to DEC-192, DEC-208 to DEC-210, DEC-220 | [App layer](design/APP-LAYER.md), [Component layer](design/COMPONENT-LAYER.md) |
| Score and Audio under the same entries, words and frames; Kernel and Bridge entries by concern; an Element under any tag a page gives it | DEC-158 to DEC-161, DEC-171 to DEC-175, DEC-221 | [Architecture](ARCHITECTURE.md) |
| One Session for scores, recordings, streams and edited documents; an offline render that is whole or refused | DEC-195 to DEC-205, DEC-207 | [Shared clock](design/SHARED-CLOCK-INJECTION.md), [Audio Play](design/AUDIO-PLAY-COMPONENTS.md) |
| What a message and the code in a project may ask of the page, and how a project is opened and saved | DEC-211 to DEC-216 | [Messages](design/MESSAGE-OBJECTS.md), [Modular composition](design/MODULAR-COMPOSITION.md) |
| Time stretching, pitch shifting, tempo without a preset range and from a microphone, and expressive playback | DEC-193, DEC-194, DEC-206, DEC-228 to DEC-231 | [Audio Play](../doc/src/content/docs/audio/api/play.mdx), [Audio Analyze](../doc/src/content/docs/audio/api/analyze.mdx) |

What STATUS said of earlier deliveries, with test totals and browser
observations, is preserved in two dated records, until
[2026-11-12](log/2026-11-12-status-history.md) and until
[2026-12-23](log/2026-12-23-status-history.md). They describe their dates, not
this checkout.

## How to read status

“Implemented” means a source path exists and its stated behavior was
inspected. “Verified” names the checks or the environment used. “Accepted
target” is intended behavior that still needs design or code. An automated
check is no proof of real audio, a device, a browser, a publication or
complete API documentation.

[COMPONENTS](COMPONENTS.md) is the generated list of the public surface and
[DOCUMENTATION-MAP](DOCUMENTATION-MAP.md) that of the documents. Versions and
dependency ranges belong to the manifests.

## Capability readiness

| Area | In the source | Boundary |
|---|---|---|
| Models, API, Headless classes, Components and UI presenters | Five package workspaces with explicit exports and generated catalogs | Each entry has its own environment and optional peers. Source is not a registry release |
| Session time | One Session anchor for Score notes, decoded clips and edited documents, with native loops, rate and a tempo map. A stream is followed | Nothing schedules a stream: beside others it is heard within about 0.05 s of them (TIME-01). An edited document changes its pitch with its speed (STRETCH-01). Sound is scheduled a fraction of a second ahead, so a page that stands still for longer can leave a gap. Device and plugin latency are not compensated |
| Components, graphs and apps | Kernel `/module`, `/message`, `/sequence` and `/processor` hold a project, its messages, its timed events and authored DSP. Bridge `/component`, `/component/element` and `/app` mount a project, export it as an Element or a page, and run an app's page | APPS-01 lists what its design accepts and nothing builds. The scripts, drawings and processors of a project run with the rights of the site that mounts it. Web Audio Modules are the one plugin format |
| Conversion between Score and Audio | Timeline mapping, score rendering and transcription results in Bridge | A score made from audio is an estimate; the round trip loses |
| Interaction and styling | Presenters own their resources; tokens, parts, rules, skins and named handles are public | Unit tests do not show a device, a browser or accessibility |
| Analyze and View beside Play | Companions borrow data, state and time from a `source` or `transport` port, by containment, `input` or `port` | A Rack or a controller lends no single score; a part or a player does (BIND-01, BIND-02) |
| Documentation | One owner for each subject, generated indexes, page templates, and checks of structure, links, members, tables and snippets | The checks read no meaning. DOC-04 and DOC-07 keep the rest |

## Current work queue

A row is open work, or work that is built and waits for a named acceptance.
A letter and a number such as `K5` name a check of the private acceptance
runner.

### Release and verification

| ID | State | Open | Owning reference |
|---|---|---|---|
| RELEASE-02 | The five manifests, the ranges between them and the lockfile name `0.5.0` | CI and the local gate green on one commit, then the owner's acceptance of the [checks below](#release-02-manual-checks-open-for-050). Publication, the tag and the deployment each wait for the owner's word. TypeScript hotspots and any Rust or C++ alternative are for `0.6.0` | [0.5.0 preparation](release/0.5.0.md), [Publishing](release/PUBLISHING.md) |
| VERIFY-01 | Automated checks run in Node, with a simulated document where one is needed. None drives a browser or a device | Chrome, Firefox and Safari side by side; MIDI devices and microphones; the delay of the output in Safari itself and through wireless headphones; timing in a page behind another tab; suspend and resume, also by a call; touch on a tablet and a phone: a number box, a held button, a notehead, a region, and Safari's pinch; an input method in the text fields; a screen reader in each family, also on a held button, a drawing, a pad and a piano key. The owner judges them with the runner and says so in the conversation | [Runner workflow](DEVELOPMENT.md#private-manual-acceptance-runner), [Release gates](release/PUBLISHING.md#release-gates) |
| DEP-02 | Overrides hold three dependencies of the builds at versions their parents do not ask for: `esbuild` under tsup, `css-what`, and `css-select` under `svgo` | Both audits, the site builds and the external consumer check belong to every release review. An override goes when its parent takes the version itself | [October dependency review](log/2026-10-27-dependabot-integration.md), [Development](DEVELOPMENT.md) |
| DEV-05 | The documentation ships one work in four formats and four SoundFonts; the inventory says what is known of each | The owner reviews their rights and notices before a release or a deployment ships them. Nobody else changes the folder | [Asset inventory](../doc/ASSETS.md), DEC-066 |

### Score and Audio together

| ID | State | Open | Owning reference |
|---|---|---|---|
| TIME-01 | Everything in a Session reads one timeline and every pass of its loop: scores, recordings, edited documents, sequences, timers in note values, beats, the metronome and the MIDI clock. A Session waits until it is heard, tells the end of each start once, and goes on without a member that fails | C1, C4, C12 and C23. To decide: whether a Session keeps its place in the music when its tempo changes. It keeps its place in seconds, so a slower tempo takes the music back: a minute into a piece, one step from 120 to 119 BPM takes it back by half a second. The delay of a device and of a plugin is not compensated. A stream, a queue and a desk with `members` are not scheduled but follow: see below the table and AUDIOPLAY-02 | [Shared clock](design/SHARED-CLOCK-INJECTION.md), [Session](../doc/src/content/docs/kernel/api/session.mdx), DEC-018, DEC-064, DEC-195 to DEC-199 |
| SYNC-01 | A decoded clip keeps to its Session's anchor. Play, pause and seek are exact, and a clip sounds on through a new speed or loop | A clip that has to begin while the Session already plays starts its source at `currentTime`, which is past when the browser handles it. In Firefox it is then 5 to 16 ms behind the Session until the next play or seek, in WebKit up to 2.7 ms, in Chromium not at all. It happens when an edit makes the player again, when a loop puts the playhead elsewhere or is wider than the clip, and when the clip turns by its loop within 50 ms of the command. The source has to start a little ahead, at the position of then. In Firefox a clip that sounds on is also behind after a new speed, by up to 16 ms times the difference of the two speeds, and the browser rounds: a speed such as 1.07 drifts by about 0.02 ms a second, and the bounds of a loop are whole frames | [buffer-engine.ts](../packages/audio/src/play/headless/engines/buffer-engine.ts), [Session scheduling](../doc/src/content/docs/audio/headless/play/audio-clip-player.mdx#shared-session-scheduling) |
| EDIT-01 | An editor owns the document. `<score-grid>`, `<score-sheet>` and `<audio-clip>` change it, the read-only Views draw it, and players follow its revisions | By hand: select popups from the keyboard, touch, a screen reader, a downloaded MusicXML file, and an edited document heard through a Rack. To decide: how one finger scrolls an editor. `<score-grid>` keeps every finger, and along the wave of `<audio-clip>` the browser takes it to scroll. In code: the edit commands and the staff renderer each pair slurs by a rule of their own; an asset ID that is no longer free is refused only after its audio is processed | [Editing contracts](design/EDIT-COMPONENTS.md), DEC-053, DEC-055, DEC-057 |
| BIND-01 | A Component follows a player, a Rack part or a source port | A Rack and a controller lend no single score, and a source of several must not be given one. The legacy event targets offer a part of what a player does | [Player binding](design/PLAYER-BINDING.md), DEC-011, DEC-017 |
| BIND-02 | `<score-pitch>` follows a player or a source of held notes | Targets of the design with no code: a readout tag, a log tag, and the preview of a chord written in a score | [Player binding](design/PLAYER-BINDING.md) |
| ALIGN-01 | Score and Audio offer the same entries | Group S. To decide: one form for effects (Score's `Effect.gain()`, Audio's `gain()`); whether Score's player mounters and `createPlayerIcon` stay in its Play element entry; whether Audio's View and Analyze stop depending on Play, as Score's do not. In Score, three comments and the console prefix `[WebScore]` still use an old name | DEC-173, [Architecture](ARCHITECTURE.md) |

**Streams in a Session (TIME-01).** A media element cannot be scheduled, so a
Session follows it. Alone, the stream leads the Session. Beside others it is
moved once after a start, a seek or a new rate, when it is 0.05 s away or more. A
seek and each pass of a loop are silent for 0.1 to 0.3 s: only what is scheduled
loops without a gap. While a stream has no data the whole Session waits, also
when a connection has broken and the browser has not told it yet. Safari plays a
stream unevenly at any rate but 1. To hear and to try: a press in Safari and on an
iPhone, live radio, a call that interrupts, the keys of a headset, and a screen
reader on a start that waits.

### Score

| ID | State | Open | Owning reference |
|---|---|---|---|
| SHEET-01 | `<score-sheet>` engraves justified systems and edits written notation | Ties and slurs across a system break; the rhythm of tuplets and grace notes; entry of chords, voices and tuplets; writing across a barline; new line breaks after an edit. By hand: pointer, touch, a screen reader, a narrow page, and following playback | [Editing contracts](design/EDIT-COMPONENTS.md#score-sheet-editing), DEC-060, [`<score-sheet>`](../doc/src/content/docs/score/element/view/score-sheet.mdx) |
| VIEW-01 | VexFlow engraves written time on a scrolling staff | Beams across staves or bars, nested tuplets, all grace notes and expression marks, the place of each articulation, credits and page layout. The solver of curve collisions is bounded. By hand: other browsers and the keyboard. Parity with MuseScore is not claimed | [Staff notation](design/STAFF-NOTATION.md#acceptance), DEC-024 |
| VIEW-02 | A score is arranged for guitar once; the tab and the fretboard read that arrangement | Group G. Not written: dead notes, tapping, a slide into or out of nothing, tremolo picking. The tab writes one rhythm for all voices | [View families](design/VIEW-COMPONENTS.md), DEC-129, DEC-130 |
| VIEW-03 | `<score-live>` draws the notes of the last seconds as they arrive | Group L. A note scheduled ahead is drawn when it arrives, not when it sounds: decide whether the view reads an event's own time axis | [View families](design/VIEW-COMPONENTS.md), DEC-170, [`<score-live>`](../doc/src/content/docs/score/element/view/score-live.mdx) |
| PLAY-01 | A score plays from `<score-player>`, a Rack or a graph, and its transport shows the Session it plays in | With `loop` on, `seek(seconds)` to a place behind the end goes into the loop, where the page says that it is held at the end. C24, with a MIDI device too. Group N: hearing Tone.js through `Sound.tone` and its effects, also in Safari itself; the signal of its instruments was measured with 15.1 and 14.9 in Chromium, Firefox and Playwright's WebKit. `MidiNoteSink` with a `context`, as in a project, sends a note when the audio clock comes to it, on a timer of the page's thread; it does not know the delay of the page's own output. The `notes` input of `ScorePlayerModule` and `recordNoteOutput` act on a gate when it arrives and read no time | [Score Play](design/PLAY-COMPONENTS.md), [`<score-player>`](../doc/src/content/docs/score/element/play/score-player.mdx), [note sinks](../doc/src/content/docs/score/headless/play/score-player.mdx#note-sources-and-sinks) |
| BLOCKS-01 | Kernel's building blocks and `Sound.blocks()` are made by the browser or by Tone.js, and `Sound.tone()` plays its instruments (DEC-233, DEC-234) | Group N by hand, in Safari and on a phone too: what was measured is level, pitch and timing. Rarely, a note of a `MonoSynth` or a `MetalSynth` in `Sound.tone()` is lost in Firefox and reported. Not offered: a comb filter, and blocks as modules of a saved project | [Build a sound](../doc/src/content/docs/kernel/blocks.mdx), [Optional libraries](../doc/src/content/docs/optional-libraries.mdx) |
| ANALYZE-01 | Tests cover key profiles, triads and the limits of inference, and the keys of 37 pieces in `test/music`. Two pieces of the set are misread and stand in no table: a blues in E as E minor, and one overture. Arabesque No. 1, in E major with its middle part in A major, reads as A major, in a score and in the recording: the older profiles read it right and five pieces of the table wrong, so the profiles stay | Accuracy of chords and numerals on annotated music in the suite, with declared genres and an ambiguity policy, before any calibrated confidence is claimed. `segmentChords` names every set of notes that sounds together, so a passing note makes a segment of its own; a reading at the pace of the harmony is not offered | [Analyze algorithm record](audits/2026-09-10/SCORE-HEADLESS-ANALYZE.md) |
| ANALYZE-02 | Every analysis reads concert pitch, without percussion and cue notes. Chord, interval and scale inspection and the displays take a written or a sounding pitch basis | The displays start with written pitch, so over an ensemble with transposing parts they need `pitch-mode="sounding"`. Drums that a file puts on another channel than 10 are read as pitches | [Pitch basis](../doc/src/content/docs/score/api/analyze.mdx#pitch-basis-and-transposing-instruments) |
| ANALYZE-03 | Four Components draw chord, scale, intervals and rhythm in several types each | Group A; touch and a screen reader on the displays that seek (`track`, `keyscape`, `contour`, `grid`); live mode with a MIDI device; seeking while the player runs at another rate. In code: `<score-interval>` and `<score-scale>` do not tell of a `part` or a `voice` that the score does not have; over a metre such as 5/8 without `beat-groups`, `<score-chord>` and `<score-rhythm>` stay empty, and only the console names the metre | [Analyze components](design/ANALYZE-COMPONENTS.md), DEC-113 |
| SCOREIO-01 | MIDI, MusicXML, MXL and ABC are read and written within documented subsets | MIDI timed in SMPTE frames, which is refused; control changes and pitch bends of a MIDI file; chord symbols, further verses, jumps and a changing transposition in MusicXML; more than one verse, free metres and D.C. or D.S. of an ABC tune; choosing a tune of an ABC file after the first; notes split across a barline; nested repeats | [Score I/O](../doc/src/content/docs/score/api/io.mdx), [review](audits/2026-09-10/SCORE-API-IO.md) |

### Audio

| ID | State | Open | Owning reference |
|---|---|---|---|
| AUDIOPLAY-02 | Players, desks and queues follow their Session. The next recording starts at its beginning, another engine takes over from the one that sounds, a scrub holds the Session of a player that is alone in it, and a queue goes on past an entry it cannot play | Group B, C2 to C4, C18 to C20 and C22, and a second take of the recorder, also in Safari and on a phone. In Safari and on an iPhone, a stream at rate 1.5 is silent at once on Pause and Stop, sounds again on Play without a scrap of what came before, and is heard to its last sound (C4). In code: a desk with `members` takes no speed, so a Session with one in it that is set to a rate other than 1 reports an error, stops with everything in it, and does not play again until the rate is 1; a queue and a desk with `members` follow a loop of the Session late, and play up to 0.3 s past its end before they are put back; what `desk.mixer` is told directly does not reach the desk's Session, so `pause()` there stops the mix alone, and `play()` on a desk that has not played says that it plays and is silent; a direct `seek()` of a linked queue is taken back by the Session after 0.2 s; `AudioMixer.add()` while a mix plays is heard from the next start; `play()` given again while a queue, a desk or an edited document plays starts its sound anew, up to 0.1 s away; when no member of a desk tells its length, the desk's Session runs on after the last has ended; a slice at the end of a FLAC stream can stop up to 0.1 s early in WebKit. Edited documents follow below the table | [Audio Play](design/AUDIO-PLAY-COMPONENTS.md), DEC-027, DEC-198 to DEC-205 |
| STRETCH-01 | Tempo and pitch change apart from each other, offline and live, with formants kept; a decoded clip and a stretched one share a Session's anchor and loops. Live, an attack is played from the recording, and a new speed, loop or pitch does not start the sound anew | Group B. By ear, on devices: Arabesque No. 1 slow, fast, transposed and looped; attacks over audible noise; soft strokes over a held bass in a loud master; short loops; dense mixes; vowels and consonants; formants at high sample rates; multichannel sound across a centred pan; sample-rate conversion; a change of output; CPU. In code: buffer and sequence playback change the pitch with the speed, and a sequence has no stretch engine; a loop of about 14 ms or less can click; eight tracks at 96 kHz with formants kept need 1.4 to 1.5 ms for a block of 1.33 ms on an Apple M2 Max with nothing else running (check D5, 2026-12-27), where four stay below it at the 95th percentile; in Firefox at 192 kHz with moved formants, the slowest blocks take as long to compute as they last; a long clip is scanned for its attacks before it plays, in a Worker, or on the page's thread where Blob workers are blocked | [Time stretching](../doc/src/content/docs/audio/api/play.mdx#offline-time-stretching), [Live](../doc/src/content/docs/audio/headless/play/audio-clip-player.mdx#live-time-stretching), [Session scheduling](../doc/src/content/docs/audio/headless/play/audio-clip-player.mdx#shared-session-scheduling), DEC-193, DEC-206 |
| DSP-NATIVE-01 | Kernel's FFT and the package's TypeScript read tempo, beats, bars, pitch, spectra and loudness. Offline, tempos from 18 to 420 BPM are searched and followed as they change; live, a tracker follows a microphone or a player | D1, D2 and C21. Offline, an ambiguous metre can be read at another pulse, such as half or double the written one. A lone line of even notes keeps its pulse up to about 160 BPM, mostly up to 250, and can be counted in groups above that. A fast waltz without drums can be read at one count to a bar from about 160 BPM. Short excerpts, music without drums, three notes to a slow beat, a sudden change of tempo and ringing cymbals are misread more often, and the beats of an instrument alone can lie half a beat late ([what to expect](../doc/src/content/docs/audio/api/analyze.mdx#what-to-expect)). Bars are a guess: a recording gets one bar length, and of short loops about one in three has its bars where they are written. Also bar lines across a free pause; a tempo change behind a silence; low strings, slides and vibrato; peak and surround readings against reference material. No metering standard is certified. Live tempo and microphones follow below the table | [Audio Analyze](../doc/src/content/docs/audio/api/analyze.mdx), DEC-194, DEC-228 to DEC-230, [DSP review](audits/2026-12-18-local-audio-dsp.md) |
| AUDIO-ANALYZE-02 | Hits, bars, notes, chords, the stereo field, parts and sections of a mix are read. A broken sample counts as silence, and in silence and steady noise no chord is reported and a key has no confidence | Group M. Accuracy on annotated real music: recorded and programmed drums, bars outside 4/4, chords beyond triads, sections that swell without new parts, and the keys and chords of recordings with more than one annotator: on passages rendered from MIDI with three sets of instruments the key that a source states is right in 55 to 59% of 85 (minor keys in 44 to 52%), and the root of the chord on 75 to 79% of the beats of 91, while recordings that are not at concert pitch are not tuned first. `detectDrumHits` reads about five kicks a second in steady noise. In a track of kicks alone it also reads snares, and misses a kick that follows another within about 0.13 s. Rules against that have to be tuned on annotated recordings. The tuner on a real bass, guitar and voice, and the narrow displays in Safari. The offline tempo selector `'realtime'` runs the built-in analysis | [Audio Analyze](../doc/src/content/docs/audio/api/analyze.mdx), DEC-140, DEC-151, DEC-154, DEC-225 to DEC-227 |
| AUDIOEDIT-01 | `<audio-clip>` edits a clip: ranges, fades, envelopes, markers and a beat grid | By hand: dragging handles, markers and the grid with a real pointer; hearing the grid, a tapped tempo and a quantized seek; touch and a screen reader. Not offered: a grid whose tempo varies, group commands on the grid, crossfades, spectral editing | [Audio clip editing](design/EDIT-COMPONENTS.md#audio-clip-editing), DEC-061, DEC-062 |
| AUDIO-VIEW-02 | `<audio-live>` paints the readings of its last seconds | It spaces them evenly, although each has its time, so an uneven capture rate shifts them. Decide between spacing by time and a fixed cadence, and check a page behind another tab and a fast display | [Audio View](design/AUDIO-VIEW-COMPONENTS.md) |
| AUDIO-VIEW-03 | `<audio-view>` draws a recording's waveform, spectrogram or pitch, `<audio-live>` a signal's | Group R; and a window with an idle `<audio-view>` dragged between two screens of another density, in Safari and Firefox. The pitch line follows the clearest voice of several. A long clip's pitch is tracked on the page's thread. A source port whose module no Element owns lends a clip without its time | [Audio View](design/AUDIO-VIEW-COMPONENTS.md), DEC-169 |
| AUDIO-API-01 | Audio's API and Headless classes follow Score's | `<audio-view>` keeps a timeline and a binding of its own beside `createAudioView`: decide whether they move into it. Before `0.5.0` is published, decide on the names of two new options of `trackPitch`: `minFreq` and `maxFreq` name the register it follows, and stand beside `minFrequency` and `maxFrequency`, which only limit what it reports | DEC-172, [Architecture](ARCHITECTURE.md) |
| AUDIO-LIB-01 | [Optional libraries](../doc/src/content/docs/optional-libraries.mdx) says of each library what works | Read in the published source and not run: `transcribe()` passes `@spotify/basic-pitch` 1.0.1 no model, so its default engine rejects, and it reads `endTimeSeconds` where that version gives `durationSeconds`. `aubiojs` 0.2.1 has no `getLastMs`, so the `'aubio'` tempo engine always falls back. Essentia's beat tracker expects 44,100 Hz and gets the clip's rate. To decide: repair or remove these engines, another default for `transcribe()`, and whether the peer `@tensorflow/tfjs`, which is only looked for, goes. Tests run the four published decoders, and no detector or transcription engine | DEC-233 |

**Edited documents in a Session (AUDIOPLAY-02).** An edited clip document plays on
its Session's schedule like a clip, 0.2 s ahead, and its pieces fade into each
other over 64 frames. Its pitch follows its speed, so a request to keep the pitch,
to transpose or to move formants is refused until a sequence has a stretch engine
(STRETCH-01). At a rate below 1, Chromium leaves a hole at each joint where the
document's sample rate is above that of the context. To hear: edits, seeks and new
speeds while it plays, alone and in a loop. EDIT-01 has the Rack.

**Live tempo (DSP-NATIVE-01).** What the tracker does is on its
[page](../doc/src/content/docs/audio/headless/analyze/realtime-analyzer.mdx#how-the-beat-is-chosen),
and how a clip follows it on
[the player's](../doc/src/content/docs/audio/headless/play/audio-clip-player.mdx#live-time-stretching).
Open: unaccompanied melodies and music in three are often read at another level;
below about 50 and above about 210 BPM, broken chords and crossing voices can go
without a reading or have a wrong one for some seconds;
after a sudden jump to a much faster tempo the reading can take longer than eight
seconds, or stay at another level; speech, voices far away and sounds that pulse
by themselves can show a tempo; nothing is measured with real microphones and
rooms; `MicrophoneTempoTracker` has no `reset()`. By ear: how a clip glides to a
new tempo, and what it does in the seconds between two songs.

**Microphones (DSP-NATIVE-01).** A round trip is measured only on request, and can
be kept for its route. It cannot tell the delay of the input from that of the
output, so the one-way delays are estimates. After a suspension the input is connected
anew on the same clock, its calibration is measured again or marked approximate,
and the next beat is withheld until an attack confirms it. The bars of a borrowed
stream can be wrong after a pause of whole beats, or one longer than the three
beats that are forecast, until new accents show them. On devices: permission; the
browser's own capture processing; a changed input; drift; a calibration kept for a
Bluetooth output, and one made in the room with a microphone chosen by its device;
a change of the default output after a manual calibration; pauses and calls in
Safari; a digital loop in released Firefox and Safari; in Firefox a microphone that
another program holds; in Chrome an accompaniment on the same context.

### Graphs, components and apps

| ID | State | Open | Owning reference |
|---|---|---|---|
| APPS-01 | The App and Component layers are built. An app's page stays inside its root, and a document replaces the open app whole or not at all | Group P, with the export recorded in real time, C5 and C6. [What was accepted and is not built](#apps-01-accepted-and-not-built) has a list of its own. To decide: whether a project's own key bindings answer in an app when nothing in it has the focus, as the page's keys do; they are heard only for keys pressed inside the component. Limits: an event shown as a word is its whole message unless an `index` picks one part; a choice's names and a unit are plain words; an action that sets, steps or toggles a value or shows a scene on an event runs as the event is delivered, up to 50 ms before its time; what is wider than the app is cut, and an app gives no baseline to the line it stands in; the keyframes and font faces of its style sheet are named for the whole document; a drawing needs `OffscreenCanvas` and says so where there is none; the live `onset` output misses soft attacks; an analysis job runs in slices on the page's thread; the pitch of every note needs the optional transcription models; a document larger than the browser's storage is kept as a file; an export takes as long as the music. On a device: a steady tap stays inside the tightest window after calibration, also with a MIDI keyboard and through wireless headphones; a file is chosen, and the choice cancelled, with a finger; an app fills the page of a phone; an app stands beside a site's own controls; an exported app that records on a key is asked for the microphone by that key without a click before it; a picture held with the mouse and with a finger while moving is released once; a screen reader says a pressed text with its value and presses it | [App layer](design/APP-LAYER.md), [Component layer](design/COMPONENT-LAYER.md), DEC-141 to DEC-148, DEC-208 to DEC-210, DEC-220 |
| LAYER-01 | A component made of objects runs in a page through `mountComponent`, as an Element, or as one exported file; the official components have manifests; one reader opens what `0.4.0` saved | Group O, C7 and C8. A component copied into a new project that installs only the published packages; an exported page against a published release; a whole app as one component; a place for the community's components; a recorder's take as a source; the Session's position through an edit that moves time; settings for interface objects; a component's natural height as data; a catalog of each Element's attributes in the packages; an edited score saved as edits; the editor's canvas as a UI Kit presenter. Limits: a saved score needs a browser with compression streams; a file from a build between the two releases is taken for one of `0.4.0` when it holds nothing that `0.4.0` refuses and its boxes have no parameters; a parameter saved far out of its range, such as a gain of `1e9`, keeps the whole project from opening, where an automation with such a value is reported and left out; a project that follows a MIDI device asks for it when it is mounted, and not with a press; the contents of a nested component end a pixel over the line round it, at the right and the bottom; a mounted component whose host is moved to another root loses rules and sizes of its strips and desks; undo and redo of an arrangement do not cover changes of its tempo; in Firefox `ready` waits while the browser's question about Web MIDI is unanswered. By hand: both demos of the [Modular composition](../doc/src/content/docs/bridge/modular-composition.mdx) page, a tempo change taken out of an arrangement, and leaving a playing component in Safari | [Product](PRODUCT.md#objects-components-and-apps), [component manifest](design/DEVELOPER-TOOLS.md#component-manifest), DEC-074, DEC-081, DEC-084 to DEC-087, DEC-217, DEC-218 |
| MOD-12 | An edit of a running project is one transaction: what is new is made beside the graph and takes its place in one step, whole or not at all | C13 and C14. An edit of a context, a macro or the Session's rate, loop or tempo needs a new graph. An edit of an arrangement box's `sequence` does not reach its running Element. Another recording or score of a component's box is loaded into its one Element at the step, with a short pause. Where a host admits modules in a way of its own, the former module leaves before the next one comes, and a very short gap is possible | [Modular composition](design/MODULAR-COMPOSITION.md), [Edit a running project](../doc/src/content/docs/kernel/headless/module-project-runtime.mdx#edit-a-running-project), DEC-186, DEC-216 |
| MOD-15 | A module graph renders offline whole, or is refused. The render waits for the stretch engine, SoundFonts, authored processors and the next entry of a queue | A stream cannot be rendered. Firefox cannot stop a render on its way, so a graph that still has something to schedule after the start is refused there: a score player, an automation, an LFO of the Session, a sequencer, a queue with more entries. In WebKit a step costs more the longer the render is, so a render of many minutes needs a larger `tickSeconds`. A worklet file that was bundled with the kit of `0.4.0` delays a render once, by up to 2 s | [Modular composition](design/MODULAR-COMPOSITION.md), [offline renders](../doc/src/content/docs/kernel/api/module.mdx#racks-provider-scopes-and-sinks), DEC-207 |
| FORM-01 | The packages hold Components, Headless classes and API, and no objects | The bodies of [Messages](design/MESSAGE-OBJECTS.md), [Organization](design/ORGANIZATION.md), [Music and audio](design/MUSIC-AUDIO-OBJECTS.md), [Developer tools](design/DEVELOPER-TOOLS.md) and [Sequences](design/SEQUENCES.md) still speak of objects, under a note that says how to read them | [Package forms](design/PACKAGE-FORMS.md), DEC-097 |
| PARAM-01 | Every module has one parameter surface; controls, bindings, code and plugins reach it | Groups T, V, Y and Z, and C9. For the owner to confirm: a component asks for MIDI only when its project follows a device; a mapping names a control's own value `#value`; and in Studio a long `dsp` source is kept in parts inside its box, and a `param` box in mapping mode stands for its parameter. Limits: a plugin applies a scheduled controller when it arrives; a plugin's own interface does not tell its host of a change; a long name under a dial is cut; modulation inside an authored processor is not shown; a depth in hertz is lopsided on a logarithmic parameter; a matrix says how far and not where; the person playing cannot remove a modulation, and no list shows them all; the range slider lies flat only. No DAW is promised | [Parameters](design/PARAMETERS.md), DEC-100, DEC-104 to DEC-106, DEC-109 |
| SEQ-01 | Kernel `/sequence` holds timed events on tracks, their edits and their player, which gives each event once in every pass of a Session's loop | Ramps and audio-rate automation from a track; a tempo or a metre of a sequence's own, since its ticks follow the Session's tempo map; one delay compensation for a whole graph; an exported file heard on a device and opened from `file://`; the size of the one-file bundle, about 3.6 MB and 1.1 MB compressed, and its work on the page's thread | [Sequences](design/SEQUENCES.md), DEC-095, DEC-195 |
| DSP-01 | All steps of the authored-DSP plan are built | A reading of the guide by someone who did not write it; browsers and devices (VERIFY-01) | [Processor modules](design/PROCESSOR-MODULES.md), DEC-073 |
| DEVX-01 | A running component can be observed, scripted, hosted as a plugin and exported | An exported page against a published release | [Developer tools](design/DEVELOPER-TOOLS.md), DEC-078 |
| MUS-01 | Musical time, voices, several channels, spectra, MIDI, OSC and game controllers are modules | A real MIDI device, an MPE controller and a plain keyboard on channel 1 through `MpeZone`, a game controller, an HID device, a microphone and an OSC sender. A recording into a named buffer (`record`) begins and ends with the block of 4096 frames at hand, up to a tenth of a second beside the time of its message, so a loop taken with it has to be trimmed. An AudioWorklet with a marked start and end would be exact. Later: processors over several channels, and an OSC bridge that comes with the packages | [Music and audio](design/MUSIC-AUDIO-OBJECTS.md), DEC-077 |
| ORG-01 | Components nest; presets, groups and control mappings are project data | Mappings with a real MIDI controller, and every object in a resized box | [Organization](design/ORGANIZATION.md), DEC-076, DEC-079, DEC-080 |
| MSG-01 | Messages are a port family with logical time | The sample a timed value or a ramp lands on is tested against a simulated context, not in a real offline render (MSG-A4) | [Messages](design/MESSAGE-OBJECTS.md), DEC-075 |
| MSG-02 | One message has a budget for all that it sets off. What waits between the page and a script, a drawing or a processor is counted at both ends. A drawing that does not return is stopped, and a length that takes memory has a maximum | C10 and C15, also on a phone; the tail of a reverb by ear. In code: an app's export plays to the end of its longest arrangement, however long that is; where a page's policy forbids Blob Workers, WebKit refuses a whole component that holds a drawing, while Chromium and Firefox mount it and report the drawing; components nested in `poly` boxes multiply their voices without a common maximum. To decide: whether a script gets a time limit, as a drawing has one | [Limits on what one message sets off](design/MESSAGE-OBJECTS.md#limits-on-what-one-message-sets-off), [Mount only projects you trust](../doc/src/content/docs/bridge/components.mdx#mount-only-projects-you-trust), DEC-211 to DEC-215 |

### UI Kit and style

| ID | State | Open | Owning reference |
|---|---|---|---|
| UIKIT-01 | The kit is objects, and the packages' Components are built from them. A control belongs to the hand on it, and one outline shows the focus | Group K, C11, C16, C17 and C25. `<arrangement-view>` draws its own controls: its toolbar, icons and track list, which the policy lists as a debt. Audio's and Bridge's own drawings are not listed as Score's are. Knobs, faders, sliders and dials answer the first finger on a screen alone, so two of them cannot be moved at once. Forced colours were checked in emulation only: by hand, C25 in Firefox, and Windows with a light and a dark contrast theme. There the played part of a waveform is not told apart, and a presenter mounted with `stylesheet: false` carries no such rules. The piano roll's drawing has no name for a screen reader. A style rule or a colour that a build between the two releases saved for a part or a token that is gone is not translated; no published release saved a rule | DEC-110, DEC-136, DEC-156, DEC-176, DEC-222 to DEC-224, [`@webmusic/ui`](../doc/src/content/docs/uikit/api.mdx) |
| STYLE-01 | Every part has a contract; rules, skins, media and a sized stage apply over it, and a project's fonts have names of their own on a page | Groups U, W and X. Rules do not reach a shadow root inside another Element's, nor the frame's own layout, nor the boxes the note grid and the staff write inline. The roles for a control's fill and gap, the three depths, type size and weight, captions and motion are read by the controls alone. The line of a spectrogram's region, and a renderer mounted without an Element, fall back to literal colours. Tokens that do not begin with `--wm-` are in no contract. When a colour is changed in place, the spectrogram and the pitch line of `<audio-view>` keep the old one until their next drawing, and so does its waveform when a style sheet alone changes it. Text and media lie on the top level alone and may cover a box, and a video has no poster and no pause. Skins fit the knob, the fader, the slider, the dial, the button, the toggle and the message, and the other controls take none; a control answers over its whole box; a box cannot refuse its theme's skin; `asset()` is read in rules and not in settings. Hover was never compared with `0.4.0`'s. [Later](design/STYLING.md#later) holds what is put off | [Styling](design/STYLING.md), DEC-101 to DEC-103, DEC-219 |
| VISUAL-01 | Visual design is the default theme, and the check for hand-made controls holds the Components to the kit | The adjustment card — scrim, dialog, close — is built four times: in the kit's menu, `<audio-clip>`, `<score-grid>` and `<arrangement-view>`. One presenter should take its place. By hand: touch, a screen reader and Safari's pinch | [Visual design](design/VISUAL-DESIGN.md), DEC-059 |

### Documentation

| ID | State | Open | Owning reference |
|---|---|---|---|
| DOC-04 | The checks compare with their exports Kernel's, Bridge's and the UI Kit's pages and the Play, Analyze and View API pages of Score and Audio, look up the names that the prose of a page gives, and read the links, demos, tables and snippets of every page | The roots, I/O, React and Element entries of Score and Audio are not compared with their exports, nor are the types of their Headless entries: 67 exported names, most of them the types of tags and the props of React components, are on no page of their package. The titles of the four Component and Headless inventories, and whether a subject is under the fitting function, are read by a person. So is meaning | [Conventions](docs/DOCS-CONVENTIONS.md), DEC-174, DEC-236 |
| DOC-07 | The site has its own shell, live demos on its Component and Headless pages, and one type switch for a Component with several displays | The owner's look at the site in a browser: the keyboard through tabs, navigation and search; a screen reader's landmarks; touch in the narrow navigation; every demo, among them the React showcases; recording with a microphone. Each of the four UI Kit pages loads the demos of all four, and with them the engraving | [Site plan](docs/DOCS-SITE-PLAN.md), DEC-070, DEC-071 |

Rows closed with `0.5.0`'s preparation are RELEASE-01, MOD-RC-01, MOD-11,
MOD-13, MOD-14, TIME-02, AUDIOPLAY-01, CHORDIO-01, AUDIO-ANALYZE-01, ALIGN-02,
DOC-02, DOC-05, DOC-06, DOC-08, DOC-09, LIB-01 and APP-01. The
[record of 2026-12-23](log/2026-12-23-status-history.md#rows-closed-with-this-record)
says why, and keeps the text of every row. It also closes MOD-12, MOD-15, TIME-01
and PLAY-01 as they were then; what is open under these names now stands above.

## RELEASE-02: manual checks open for 0.5.0

The runner is the private repository's `apps/test`
([how to run it](DEVELOPMENT.md#private-manual-acceptance-runner)). The owner
runs these on the release commit and says what fails in the conversation.
Nothing here is accepted for the build that joins it all.

| Group | Checks | What is judged |
|---|---|---|
| A | A1–A7 | Score's Analyze displays, one type after another, and one frame for Score's and Audio's Analyze Components |
| B | B1–B18 | Audio Play beside Score Play: effects, transports, desk, recorders and meters (B1–B6). Time stretching, pitch and formants, beats and pitch heard live, one Session clock, eight stretched tracks, peaks and low notes (B7–B18) |
| C | C1–C25 | What the last review before the release corrected: a passage that repeats, the next recording, streaming, judging, an app in a page, earlier files, the microphone, lists and desks, a score on other instruments, and dark, right-to-left and high-contrast pages |
| D | D1–D6 | Measured probes while music plays: beats, changes of tempo, spectra, analysis jobs, render deadlines, a player's start and exports |
| E | E1–E4 | Kernel's and Bridge's entries at work together |
| F | F1–F8 | The corrections made in preparing `0.5.0` |
| G | G1–G5 | Guitar: written values, the hand on the fretboard, the tab and its signs |
| H | H1–H3 | Music other than the demo piece, from `test/music`: scores and recordings of every format heard, read and analysed |
| J | J1–J13 | What a page builds with code: React, files, Workers, every kind of instrument, players it drives and views it draws itself |
| K | K1–K16, K18–K30 | The UI Kit's objects, the transports, recorders, desks, playlist, note input and panels built from them, and the shared way of drawing; the outline of the focus on every object and on the views of Score and Audio, in both schemes, in Safari and Firefox too; and in Safari a piano roll and a tab lower than their drawing moved sideways by trackpad, alone and in a mounted component |
| L | L1–L2 | Notes drawn as they are played |
| M | M1–M3 | Audio Analyze of a recording and of a mix of the owner's |
| N | N1–N11 | Tone.js beside the packages, versions 15 and 14: an instrument on a score and on live keys, an effect in a Score and an Audio player, a rendered score, and the building blocks with a switch between the native ones and those of Tone.js |
| O | O6–O10 | Official components: the layouts of the note input, notes on a staff, the microphone, the metronome and Audio's panel |
| P | P1–P17 | An app and its components: choices, the page, keys, the bench, judging, measurements, the arrangement, documents, drawings and expressive playback |
| Q | Q1–Q15 | The modules of a graph one by one, from messages and timers to MIDI, a gamepad, USB and OSC, voices and a recording |
| R | R1–R3 | Audio View: a recording, a live signal, and a player's clip through its source port |
| S | S1–S5 | The entries Score and Audio share: the three bundles of each on one page, displays and meters with no Element, shared drivers |
| T, V | T1–T7, V1–V8 | Parameters, and parameters past ordinary use |
| U, W, X | U1–U4, W1–W5, X1–X4 | Rules and skins, a design with media of one's own, and a component fitted to a design |
| Y | Y1–Y6 | Modulation shown on a control, the envelope, drawn shapes, the matrix, and sliders of a range and of two sides |
| Z | Z1–Z5 | Parameters in Studio: faults, named controls, devices, authored DSP and the plugin export |

Run D1, D2, B7–B13, B16, B17, P8 and P9 again, also where an earlier build passed
them: tempo analysis, live tempo and the stretch engine have changed. For what
groups C, H, J, N, Q and S list nobody has listened to the sound yet, or used
Safari itself, a phone, a real microphone, a MIDI device or a screen reader.

The runner's `src/features.ts` names the checks of every documentation page,
package entry and module type, or why only automated tests cover it. Those are
the transcription engines, the parts of `/io` and `/play/headless` that share
their code with the whole entry, the `/auto` entries and the Worker's side of an
entry.

Three acceptances were given to earlier builds: T1–T7 and V1–V8 on
2026-12-02, today's U and W on 2026-12-03 and K1–K4 on the same day. They tell
where a fault would be new.

Outside the runner are the documentation site (DOC-07) and what only a device
or a published release can show: VERIFY-01, TIME-01, AUDIOPLAY-02, STRETCH-01,
DSP-NATIVE-01, AUDIO-ANALYZE-02, MUS-01, ORG-01, LAYER-01 and DEVX-01.

## APPS-01: accepted and not built

Each line is part of a decision and has no code, or has it in another form
than the design says. The design documents mark the same places as targets.
Building one, or giving it up, is the owner's choice.

[App layer](design/APP-LAYER.md):

- An arrangement tells its Session no length, so a transport over it shows
  `/ —` and cannot seek. As a participant it would also decide when the Session
  ends, a take recorded past the last region included.
- P2: of the official components' own events only the measurements of
  Analyze are messages. A player's `ended`, a recorder's `take` and the
  notes a note input holds have no message port; its `notes` port sends each
  note.
- P2: the Library's reference of a component does not list its streams,
  values and events in three groups.
- P3: a command message takes no `at <time value>`. A `Quantizer` before the
  message, or a page's action, waits for the grid.
- P3: position, beat phase and bar phase are readings of `SessionControl`
  and of the page, not parameters, so no binding follows them.
- P5: of a page's actions only a sent message and a Session command wait for
  the next beat or bar. Setting, stepping and toggling a value, a scene and
  the document's actions happen at once.
- P7.1: a press on the page, a button and a message box of the kit, and a
  pointer on a drawing carry the time of the gesture. The kit's other
  controls send without it.
- P7.1: the latency check is Kernel's Headless `LatencyCheck`, on the audio
  clock. There is no Component to place.
- P7.2: `setLoop` and `setRate` take no `when`. `play` takes one at any time
  ahead, `pause` one that has passed or comes within a tenth of a second, and
  `seek` one that comes within a tenth of a second.
- P7.3: an LFO on the Session has a rate in hertz and does not follow a
  tempo that changes.
- P7.4: a judge's windows and its match by pitch or lane are options; its
  three grades are fixed.
- P7.5: a score's notes leave the player that plays it, all parts together.
  There is no source of its own and no choice of one part.
- P7: the lane view marks what was played when code tells it to. It has no
  note input, and a hit or a miss is not drawn on its note.
- P8: Score has no `key` and no `degree` output, and `<score-interval>`,
  `<score-scale>`, `<score-rhythm>`, `<audio-oscilloscope>` and
  `<audio-live>` send nothing.
- P8: a tempo is set once from a recording's beats, not followed, and an
  editor makes no chart from its onsets. Bridge `/app` has the functions.
- P9: a finished take is placed where the Session stands, not where the
  recording began.
- P9: a region's gain and fades, and a change of meter, are set in code and
  not on the arrangement.
- P9: the kit's timeline has no toolbar and no adjustment card; the
  arrangement draws its own (UIKIT-01).
- P10: a score recorder's take is not part of an app's document.

[Component layer](design/COMPONENT-LAYER.md):

- K2: a published value has a name, a label, a unit, a range and choices,
  and no description.
- K2: the message of an app's action is typed. The words an inlet declares
  are shown where the inlet is picked, and not offered for the message.
- K2: `componentPorts` leaves out the description and the words of an
  official component's ports, which its manifest has.
- K2: a component's one-line summary stays with Studio's file and is not
  written into what it exports.
- K3: the bench has one field for a message and no button for each word its
  inlet declares.
- K3: the bench offers Arabesque's notes and one key at a time. It takes no
  MIDI device, no computer keyboard and no microphone.
- K3: the bench feeds a source inlet nothing: neither Arabesque's score nor
  its recording.
- K3: the bench has no control for a published value. Its operation sets one.
- K3: the bench lists what leaves an outlet with its position, and shows no
  time, no count and not which notes are held.
- K3: the bench measures the sound of an audio outlet and does not play it.
- K3: a word sent on the bench carries no time, and a note the time the
  editor handled it, not the time of the gesture.
- K3: the App editor lists what a component publishes with its values, and
  not the bench's panel.
- K5: the clipboard, a MIDI device, a learned controller, a font file and
  taking back a score's edits have no operation. The test that holds the
  commands and the operations together names each with its reason.
- What each editor owns: the two editors share no control of their Session
  bars.
- Operations: one that gives several commands leaves several undo steps.
- Operations: the Console's `patch.*` names, `patch.op` apart, reach the
  editor's commands and not the operations.
- Operations: a call from the Console or from the page goes past the
  gateway, so the record does not have it.
- Operations: the brief handed to the Component editor becomes the new
  file's summary, and not the first message of a conversation.

## Change discipline

Keep a row until its acceptance has evidence. Then take it out, name it in
the closed rows and leave its story to a dated record. A change of scope
updates the decision or the contract that owns it as well as this queue; it
does not turn a goal into a delivery.
