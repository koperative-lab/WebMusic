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
> that release.
>
> [PRODUCT](PRODUCT.md) and [DECISIONS](DECISIONS.md) own the direction and
> the accepted choices. Plans, audits and records keep their own dates.

## Checkout profile

The candidate joins these lines of work, each accepted in its decisions:

| Work | Decisions | Contract |
|---|---|---|
| Parameters on controls, published, bound, driven by authored code and by plugins; what a player draws as a control | DEC-100, DEC-104 to DEC-106, DEC-109 | [Parameters](design/PARAMETERS.md) |
| Every part styled by contract: tokens, rules, skins, text and media, a stage of a given size | DEC-101 to DEC-103 | [Styling](design/STYLING.md) |
| A UI Kit of objects, from which the packages' Components are built, in one way of drawing | DEC-110, DEC-114 to DEC-127, DEC-131 to DEC-139, DEC-156, DEC-157, DEC-176 to DEC-182 | [Visual design](design/VISUAL-DESIGN.md), [UI Kit README](../packages/ui/README.md) |
| More official components, among them the microphone, the metronome and Audio's panel | DEC-107, DEC-108, DEC-111 | [Component manifest](design/DEVELOPER-TOOLS.md#component-manifest) |
| Score Analyze as displays; guitar, tablature and live notes in Score View | DEC-112, DEC-113, DEC-128 to DEC-130, DEC-170 | [Analyze](design/ANALYZE-COMPONENTS.md), [View](design/VIEW-COMPONENTS.md) |
| Audio Analyze reads a mix; Audio View draws along time | DEC-140, DEC-151, DEC-154, DEC-162 to DEC-169 | [Audio Analyze](design/AUDIO-ANALYZE-COMPONENTS.md), [Audio View](design/AUDIO-VIEW-COMPONENTS.md) |
| The App and Component layers: an app's page, its Session, judging, measurements, an arrangement, documents and drawings | DEC-141 to DEC-148, DEC-155, DEC-183 to DEC-192 | [App layer](design/APP-LAYER.md), [Component layer](design/COMPONENT-LAYER.md) |
| Score and Audio under the same entries, words and frames; Kernel and Bridge entries by concern | DEC-158 to DEC-161, DEC-171 to DEC-175 | [Architecture](ARCHITECTURE.md) |
| Time stretching, pitch shifting, tempo without a preset range, and expressive playback | DEC-193, DEC-194 | [Audio Play](../doc/src/content/docs/audio/api/play.mdx), [Audio Analyze](../doc/src/content/docs/audio/api/analyze.mdx) |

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
| Session time | One Session anchor for Score notes and decoded clips, with native loops, rate and a tempo map | Media elements and external participants follow approximately. A clip document's sequence has no native scheduling (STRETCH-01). Device and plugin latency are not compensated |
| Components, graphs and apps | Kernel `/module`, `/message`, `/sequence` and `/processor` hold a project, its messages, its timed events and authored DSP. Bridge `/component`, `/component/element` and `/app` mount a project, export it as an Element or a page, and run an app's page | APPS-01 lists what its design accepts and nothing builds. Web Audio Modules are the one plugin format |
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
| VERIFY-01 | Automated checks run in Node, with a simulated document where one is needed. None drives a browser or a device | Chrome, Firefox and Safari side by side; MIDI devices and microphones; timing in a page behind another tab; suspend and resume; touch, and Safari's pinch; a screen reader in each family. The owner judges them with the runner and says so in the conversation | [Runner workflow](DEVELOPMENT.md#private-manual-acceptance-runner), [Release gates](release/PUBLISHING.md#release-gates) |
| DEP-02 | Overrides hold three dependencies of the builds at versions their parents do not ask for: `esbuild` under tsup, `css-what`, and `css-select` under `svgo` | Both audits, the site builds and the external consumer check belong to every release review. An override goes when its parent takes the version itself | [October dependency review](log/2026-10-27-dependabot-integration.md), [Development](DEVELOPMENT.md) |
| DEV-05 | The documentation ships one work in four formats and four SoundFonts; the inventory says what is known of each | The owner reviews their rights and notices before a release or a deployment ships them. Nobody else changes the folder | [Asset inventory](../doc/ASSETS.md), DEC-066 |

### Score and Audio together

| ID | State | Open | Owning reference |
|---|---|---|---|
| EDIT-01 | An editor owns the document. `<score-grid>`, `<score-sheet>` and `<audio-clip>` change it, the read-only Views draw it, and players follow its revisions | By hand: select popups from the keyboard, touch, a screen reader, a downloaded MusicXML file, and an edited document heard through a Rack. In code: the edit commands and the staff renderer each pair slurs by a rule of their own; an asset ID that is no longer free is refused only after its audio is processed | [Editing contracts](design/EDIT-COMPONENTS.md), DEC-053, DEC-055, DEC-057 |
| BIND-01 | A Component follows a player, a Rack part or a source port | A Rack and a controller lend no single score, and a source of several must not be given one. The legacy event targets offer a part of what a player does | [Player binding](design/PLAYER-BINDING.md), DEC-011, DEC-017 |
| BIND-02 | `<score-pitch>` follows a player or a source of held notes | Targets of the design with no code: a readout tag, a log tag, and the preview of a chord written in a score | [Player binding](design/PLAYER-BINDING.md) |
| ALIGN-01 | Score and Audio offer the same entries | Group S. To decide: one form for effects (Score's `Effect.gain()`, Audio's `gain()`); whether Score's player mounters and `createPlayerIcon` stay in its Play element entry; whether Audio's View and Analyze stop depending on Play, as Score's do not | DEC-173, [Architecture](ARCHITECTURE.md) |

### Score

| ID | State | Open | Owning reference |
|---|---|---|---|
| SHEET-01 | `<score-sheet>` engraves justified systems and edits written notation | Ties and slurs across a system break; the rhythm of tuplets and grace notes; entry of chords, voices and tuplets; writing across a barline; new line breaks after an edit. By hand: pointer, touch, a screen reader, a narrow page, and following playback | [Editing contracts](design/EDIT-COMPONENTS.md#score-sheet-editing), DEC-060, [`<score-sheet>`](../doc/src/content/docs/score/element/view/score-sheet.mdx) |
| VIEW-01 | VexFlow engraves written time on a scrolling staff | Beams across staves or bars, nested tuplets, all grace notes and expression marks, the place of each articulation, credits and page layout. The solver of curve collisions is bounded. By hand: other browsers and the keyboard. Parity with MuseScore is not claimed | [Staff notation](design/STAFF-NOTATION.md#acceptance), DEC-024 |
| VIEW-02 | A score is arranged for guitar once; the tab and the fretboard read that arrangement | Group G. Not written: dead notes, tapping, a slide into or out of nothing, tremolo picking. The tab writes one rhythm for all voices | [View families](design/VIEW-COMPONENTS.md), DEC-129, DEC-130 |
| VIEW-03 | `<score-live>` draws the notes of the last seconds as they arrive | Group L. A note scheduled ahead is drawn when it arrives, not when it sounds: decide whether the view reads an event's own time axis | [View families](design/VIEW-COMPONENTS.md), DEC-170, [`<score-live>`](../doc/src/content/docs/score/element/view/score-live.mdx) |
| ANALYZE-01 | Tests cover key profiles, triads and the limits of inference | A corpus of real, annotated music with declared genres, ground truth and an ambiguity policy, before any accuracy or calibrated confidence is claimed | [Analyze algorithm record](audits/2026-09-10/SCORE-HEADLESS-ANALYZE.md) |
| ANALYZE-02 | Chord, interval and scale inspection and the displays take a written or a sounding pitch basis | Key and chord segmentation, distributions, voice leading, the sessions and their workers still read written pitches, so a transposing part is misread in them | [Pitch basis](../doc/src/content/docs/score/api/analyze.mdx#pitch-basis-and-transposing-instruments) |
| ANALYZE-03 | Four Components draw chord, scale, intervals and rhythm in several types each | Group A; touch and a screen reader on the displays that seek (`track`, `keyscape`, `contour`, `grid`); live mode with a MIDI device; seeking while the player runs at another rate | [Analyze components](design/ANALYZE-COMPONENTS.md), DEC-113 |
| SCOREIO-01 | MIDI, MusicXML, MXL and ABC are read and written within documented subsets | MIDI timed in SMPTE frames, which is refused; richer ABC; notes split across a barline; nested and alternative repeats | [Score I/O](../doc/src/content/docs/score/api/io.mdx), [review](audits/2026-09-10/SCORE-API-IO.md) |

### Audio

| ID | State | Open | Owning reference |
|---|---|---|---|
| STRETCH-01 | Tempo and pitch change apart from each other, offline and live, with formants kept; a decoded clip and a stretched one share a Session's anchor and loops | By ear, on devices: attacks, short loops, dense mixes, attacks over noise, vowels and consonants, formants at high sample rates, multichannel sound across a centred pan, sample-rate conversion, a change of output, CPU. In code: a sequence has no native Session scheduling and its rate transposes; copying and separating attacks cost time on a long clip, on the page's thread where Blob workers are blocked | [Time stretching](../doc/src/content/docs/audio/api/play.mdx#offline-time-stretching), [Live](../doc/src/content/docs/audio/headless/play/audio-clip-player.mdx#live-time-stretching), [Session scheduling](../doc/src/content/docs/audio/headless/play/audio-clip-player.mdx#shared-session-scheduling) |
| DSP-NATIVE-01 | Kernel's FFT and the package's TypeScript read tempo, beats, bars, pitch, spectra and loudness; a tracker follows a microphone or a player | Ambiguous metres, bar lines across a free pause, a tempo change behind a silence, and the first beats of an expressive performance at any rate; low strings, slides and vibrato; peak and surround readings against reference material. On devices: permission, the browser's own capture processing, a changed input, acoustic calibration and drift. One round trip cannot tell input delay from output delay. No metering standard is certified | [Audio Analyze](../doc/src/content/docs/audio/api/analyze.mdx), DEC-194, [DSP review](audits/2026-12-18-local-audio-dsp.md) |
| AUDIO-ANALYZE-02 | Hits, bars, notes, chords, the stereo field, parts and sections of a mix are read | Group M. Accuracy on annotated real music: recorded and programmed drums, bars outside 4/4, chords beyond triads, sections that swell without new parts. The offline tempo selector `'realtime'` runs the built-in analysis | [Audio Analyze](../doc/src/content/docs/audio/api/analyze.mdx), DEC-140, DEC-151, DEC-154 |
| AUDIOEDIT-01 | `<audio-clip>` edits a clip: ranges, fades, envelopes, markers and a beat grid | By hand: dragging handles, markers and the grid with a real pointer; hearing the grid, a tapped tempo and a quantized seek; touch and a screen reader. Not offered: a grid whose tempo varies, group commands on the grid, crossfades, spectral editing | [Audio clip editing](design/EDIT-COMPONENTS.md#audio-clip-editing), DEC-061, DEC-062 |
| AUDIO-VIEW-02 | `<audio-live>` paints the readings of its last seconds | It spaces them evenly, although each has its time, so an uneven capture rate shifts them. Decide between spacing by time and a fixed cadence, and check a page behind another tab and a fast display | [Audio View](design/AUDIO-VIEW-COMPONENTS.md) |
| AUDIO-VIEW-03 | `<audio-view>` draws a recording's waveform, spectrogram or pitch, `<audio-live>` a signal's | Group R. The pitch line follows the clearest voice of several. A long clip's pitch is tracked on the page's thread. A source port whose module no Element owns lends a clip without its time | [Audio View](design/AUDIO-VIEW-COMPONENTS.md), DEC-169 |
| AUDIO-API-01 | Audio's API and Headless classes follow Score's | `<audio-view>` keeps a timeline and a binding of its own beside `createAudioView`: decide whether they move into it | DEC-172, [Architecture](ARCHITECTURE.md) |

### Graphs, components and apps

| ID | State | Open | Owning reference |
|---|---|---|---|
| APPS-01 | The App and Component layers are built | Group P, with the export recorded in real time. [What was accepted and is not built](#apps-01-accepted-and-not-built) has a list of its own. Limits: an event shown as a word is its whole message unless an `index` picks one part; a choice's names and a unit are plain words; a drawing needs `OffscreenCanvas` and says so where there is none; the live `onset` output misses soft attacks; an analysis job runs in slices on the page's thread; the pitch of every note needs the optional transcription models; a document larger than the browser's storage is kept as a file; an export takes as long as the music. On a device: a steady tap stays inside the tightest window after calibration | [App layer](design/APP-LAYER.md), [Component layer](design/COMPONENT-LAYER.md), DEC-141 to DEC-148 |
| LAYER-01 | A component made of objects runs in a page through `mountComponent`, as an Element, or as one exported file; the official components have manifests | Group O. A component copied into a new project that installs only the published packages; an exported page against a published release; a whole app as one component; a place for the community's components; a recorder's take as a source; the Session's position through an edit that moves time; settings for interface objects; a component's natural height as data; a catalog of each Element's attributes in the packages; an edited score saved as edits; the editor's canvas as a UI Kit presenter. A saved score needs a browser with compression streams | [Product](PRODUCT.md#objects-components-and-apps), [component manifest](design/DEVELOPER-TOOLS.md#component-manifest), DEC-074, DEC-081, DEC-084 to DEC-087 |
| FORM-01 | The packages hold Components, Headless classes and API, and no objects | The bodies of [Messages](design/MESSAGE-OBJECTS.md), [Organization](design/ORGANIZATION.md), [Music and audio](design/MUSIC-AUDIO-OBJECTS.md), [Developer tools](design/DEVELOPER-TOOLS.md) and [Sequences](design/SEQUENCES.md) still speak of objects, under a note that says how to read them | [Package forms](design/PACKAGE-FORMS.md), DEC-097 |
| PARAM-01 | Every module has one parameter surface; controls, bindings, code and plugins reach it | Groups T, V, Y and Z. For the owner to confirm: a component asks for MIDI only when its project follows a device; a mapping names a control's own value `#value`; and in Studio a long `dsp` source is kept in parts inside its box, and a `param` box in mapping mode stands for its parameter. Limits: a plugin applies a scheduled controller when it arrives; a plugin's own interface does not tell its host of a change; a long name under a dial is cut; modulation inside an authored processor is not shown; a depth in hertz is lopsided on a logarithmic parameter; a matrix says how far and not where; the person playing cannot remove a modulation, and no list shows them all; the range slider lies flat only. No DAW is promised | [Parameters](design/PARAMETERS.md), DEC-100, DEC-104 to DEC-106, DEC-109 |
| SEQ-01 | Kernel `/sequence` holds timed events on tracks, their edits and their player | Ramps and audio-rate automation from a track; one delay compensation for a whole graph; an exported file heard on a device and opened from `file://`; the size of the one-file bundle, about 3.4 MB and 1 MB compressed, and its work on the page's thread | [Sequences](design/SEQUENCES.md), DEC-095 |
| DSP-01 | All steps of the authored-DSP plan are built | A reading of the guide by someone who did not write it; browsers and devices (VERIFY-01) | [Processor modules](design/PROCESSOR-MODULES.md), DEC-073 |
| DEVX-01 | A running component can be observed, scripted, hosted as a plugin and exported | An exported page against a published release; how a page answers while a script hangs | [Developer tools](design/DEVELOPER-TOOLS.md), DEC-078 |
| MUS-01 | Musical time, voices, several channels, spectra, MIDI, OSC and game controllers are modules | A real MIDI device, game controller, HID device, microphone and OSC sender. Later: processors over several channels, and an OSC bridge that comes with the packages | [Music and audio](design/MUSIC-AUDIO-OBJECTS.md), DEC-077 |
| ORG-01 | Components nest; presets, groups and control mappings are project data | Mappings with a real MIDI controller, and every object in a resized box | [Organization](design/ORGANIZATION.md), DEC-076, DEC-079, DEC-080 |
| MSG-01 | Messages are a port family with logical time | The sample a timed value or a ramp lands on is tested against a simulated context, not in a real offline render (MSG-A4) | [Messages](design/MESSAGE-OBJECTS.md), DEC-075 |

### UI Kit and style

| ID | State | Open | Owning reference |
|---|---|---|---|
| UIKIT-01 | The kit is objects, and the packages' Components are built from them | Group K. `<arrangement-view>` still draws its toolbar, icons and track list itself, which the policy lists as a debt. Audio's and Bridge's own drawings are not listed as Score's are | DEC-110, DEC-136, DEC-156, DEC-176, [`@webmusic/ui`](../doc/src/content/docs/uikit/api.mdx) |
| STYLE-01 | Every part has a contract; rules, skins, media and a sized stage apply over it | Groups U, W and X. Rules do not reach a shadow root inside another Element's, nor the frame's own layout, nor the boxes the note grid and the staff write inline. The line of a spectrogram's region, and a renderer mounted without an Element, fall back to literal colours. Tokens that do not begin with `--wm-` are in no contract. `<audio-clip>` repaints only on its next change when the colour scheme turns. Text and media lie on the top level alone and may cover a box, and a video has no poster and no pause. Skins fit the knob, the fader, the slider, the dial, the button, the toggle and the message, and the other controls take none; a control answers over its whole box; a box cannot refuse its theme's skin; `asset()` is read in rules and not in settings; a font joins the whole document. Hover and focus were never compared with `0.4.0`'s. [Later](design/STYLING.md#later) holds what is put off | [Styling](design/STYLING.md), DEC-101 to DEC-103 |
| VISUAL-01 | Visual design is the default theme, and the check for hand-made controls holds the Components to the kit | The adjustment card — scrim, dialog, close — is built four times: in the kit's menu, `<audio-clip>`, `<score-grid>` and `<arrangement-view>`. One presenter should take its place. By hand: touch, a screen reader and Safari's pinch | [Visual design](design/VISUAL-DESIGN.md), DEC-059 |

### Documentation

| ID | State | Open | Owning reference |
|---|---|---|---|
| DOC-04 | The checks compare Kernel's, Bridge's and the UI Kit's pages with their exports, and read the links, demos, tables and snippets of every page | Score's and Audio's API pages are not compared with their exports. The order of an API page's sections, and the titles and order of the four Component and Headless inventories, are read by a person. So is meaning | [Conventions](docs/DOCS-CONVENTIONS.md), DEC-174 |
| DOC-07 | The site has its own shell, live demos on its Component and Headless pages, and one type switch for a Component with several displays | The owner's look at the site in a browser: the keyboard through tabs, navigation and search; a screen reader's landmarks; touch in the narrow navigation; every demo, among them the React showcases; recording with a microphone | [Site plan](docs/DOCS-SITE-PLAN.md), DEC-070, DEC-071 |

Rows closed with `0.5.0`'s preparation are RELEASE-01, MOD-RC-01, MOD-11 to
MOD-15, TIME-01, TIME-02, PLAY-01, AUDIOPLAY-01, CHORDIO-01, AUDIO-ANALYZE-01,
ALIGN-02, DOC-02, DOC-05, DOC-06, DOC-08, DOC-09, LIB-01 and APP-01. The
[record of 2026-12-23](log/2026-12-23-status-history.md#rows-closed-with-this-record)
says why, and keeps the text of every row.

## RELEASE-02: manual checks open for 0.5.0

The runner is the private repository's `apps/test`
([how to run it](DEVELOPMENT.md#private-manual-acceptance-runner)). The owner
runs these on the release commit and says what fails in the conversation.
Nothing here is accepted for the build that joins it all.

| Group | Checks | What is judged |
|---|---|---|
| A | A1–A7 | Score's Analyze displays, one type after another, and one frame for Score's and Audio's Analyze Components |
| B | B1–B18 | Audio Play beside Score Play: effects, transports, desk, recorders and meters (B1–B6). Time stretching, pitch and formants, beats and pitch heard live, one Session clock, eight stretched tracks, peaks and low notes (B7–B18) |
| D | D1–D6 | Measured probes while music plays: beats, changes of tempo, spectra, analysis jobs, render deadlines, a player's start and exports |
| E | E1–E4 | Kernel's and Bridge's entries at work together |
| F | F1–F8 | The corrections made in preparing `0.5.0` |
| G | G1–G5 | Guitar: written values, the hand on the fretboard, the tab and its signs |
| K | K1–K16, K18–K30 | The UI Kit's objects, the transports, recorders, desks, playlist, note input and panels built from them, and the shared way of drawing |
| L | L1–L2 | Notes drawn as they are played |
| M | M1–M3 | Audio Analyze of a recording and of a mix of the owner's |
| O | O6–O10 | Official components: the layouts of the note input, notes on a staff, the microphone, the metronome and Audio's panel |
| P | P1–P17 | An app and its components: choices, the page, keys, the bench, judging, measurements, the arrangement, documents, drawings and expressive playback |
| R | R1–R3 | Audio View: a recording, a live signal, and a player's clip through its source port |
| S | S1–S3 | The entries Score and Audio share: three bundles on one page, displays with no Element, shared drivers |
| T, V | T1–T7, V1–V8 | Parameters, and parameters past ordinary use |
| U, W, X | U1–U4, W1–W5, X1–X4 | Rules and skins, a design with media of one's own, and a component fitted to a design |
| Y | Y1–Y6 | Modulation shown on a control, the envelope, drawn shapes, the matrix, and sliders of a range and of two sides |
| Z | Z1–Z5 | Parameters in Studio: faults, named controls, devices, authored DSP and the plugin export |

Three acceptances were given to earlier builds: T1–T7 and V1–V8 on
2026-12-02, today's U and W on 2026-12-03 and K1–K4 on the same day. They tell
where a fault would be new.

Outside the runner are the documentation site (DOC-07) and what only a device
or a published release can show: VERIFY-01, STRETCH-01, DSP-NATIVE-01, MUS-01,
ORG-01, LAYER-01 and DEVX-01.

## APPS-01: accepted and not built

Each line is part of a decision and has no code, or has it in another form
than the design says. The design documents mark the same places as targets.
Building one, or giving it up, is the owner's choice.

[App layer](design/APP-LAYER.md):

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
- P7.2: `setLoop` and `setRate` take no `when`; `play` does, `pause` takes one a moment ahead or ago, and `seek` one a moment ahead.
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
