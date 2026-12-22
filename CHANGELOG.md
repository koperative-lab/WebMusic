# Changelog

User-facing changes are recorded here. An Unreleased entry describes repository
work and does not establish npm publication, a release tag or a deployment.

## Unreleased

Repository work towards `0.5.0`; the [0.5.0 preparation notes](.agents/release/0.5.0.md)
say what a host upgrading from `0.4.0` has to know.

- Audio now includes offline time stretching, pitch shifting, formant control
  and a live `stretch` engine for decoded clips. A mounted player respects
  engine changes when its source is assigned through `.clip`.
- Native pitch, tempo and frame analysis use Kernel FFTs. Beat positions
  stay on the input sample clock and overlapping Hann windows preserve gain.
  Read `samplePeakDb` for dBFS and `truePeakDb` for the estimated dBTP value.
  React's `AudioAnalysisSummary` accepts `keyOptions` for key detection.
- Audio drops four direct DSP dependencies and five unused optional peers.
  The MusicXML parser and documentation build tools have updated versions.
- Score supports ratio tuning and per-voice pitch changes. Audio adds
  additive and modal voices and pitch checks. Drawings can share numerical
  geometry with code and respond to presses on component faces.
- A running graph can be edited, read and rendered without a page to watch it
  (DEC-186). **Added:** `ModuleProjectRuntime.update(project)` makes again only
  the modules an edit changed and keeps every other module's state, its voices
  and the Session; `onStep` of `createOfflineModuleEnvironment` and
  `renderModuleGraph` is called while the render stands still, and timed
  messages are delivered in rendered time; a `webmusic.canvas` drawing's
  surface has `read()`, which says what is written on it and whether its
  picture changed, also on a hidden page. `TextField` (`webmusic.text-field`)
  and the UI Kit's `mountDocumentField` take a text a person types, pastes or
  opens from a file, and offer a file to save. Each box `mountComponent` draws
  names its object in `data-wmc-module`.
- A message an input has no use for is told of (DEC-190). **Added:**
  `onIgnored` in a graph module's options and in `ModuleEnvironment`, with the
  input, the message and what that input takes; a script or a drawing says it
  for a message its code has no function for. Such a message still does nothing.
- A metronome sends each tick once (DEC-191). **Fixed:** a `webmusic.metro`
  saved while it ran, in a graph that also starts it with a load bang, sent its
  first tick twice, and what counted the ticks played one step early from then on.
- A scheduled note names its clock and its epoch (DEC-192). **Fixed:** the notes
  of a score player's `scored` output and of `KeySource` are on the
  `audio-context-seconds` axis, where they said `context`, and carry the
  Session's scheduling epoch, where they said 0. Connected to a sound module
  they are now heard, and a script can tell the notes after a seek from those
  before it. Notes a host sends to a component loaded as a Web Audio Module are
  no longer dropped once its inner Session has played or moved.
- Drawings, pads and scripts take a person's hand and notes (DEC-188).
  **Added:** a `webmusic.canvas` drawing's `pointer(event)` is called for a
  mouse, a finger or a pen on it; `ParameterPad` has a `press` output, 1 while
  it is held by a pointer or by Space; a `webmusic.script` takes a note cord at
  `notes` and hears it in `noteEvent(event)`.
- A window is as long late as it is early, and long work keeps its pace in a
  hidden page (DEC-189). **Added:** `nextTask` in `@webmusic/kernel/tick`;
  a drawing's `read({image: true})` hands over its picture, also on a hidden page.
  **Fixed:** `TimingJudge` called a miss some 50 ms before its widest window
  ended, and earlier still for a listener whose output is late, so a late note
  inside the window was an `extra`; a recording's timeline, notes and pitch,
  a processed range and a rendered sequence took many times as long while the
  page was hidden.
- Drawings share a recording's analysis and take notes (DEC-183 to DEC-185).
  **Added:** `acquireAudioTimeline`, `acquireAudioAnalysis` and
  `createAudioFrameReader` in `@webmusic/audio/analyze/headless`; a drawing's
  `frame.timeline`, resources, layers and `noteEvent(event)`; an event source
  of an App page may select one argument by `index`.
- Message clocks keep time in a hidden page (DEC-187). **Fixed:** a metro, a
  sequence, a note maker and a timed message to a parameter stopped while a
  browser held back a hidden page's timers; a worker wakes their clock now,
  where the page may make one. Opening or editing a project whose
  `webmusic.session-control` was saved at another tempo than the project's
  failed; the project's tempo stands and the dial shows it.
- All five packages live in `packages/`. **Changed:** Kernel's source moved
  from `platform/kernel` to `packages/kernel` and Bridge's from
  `bridges/score-audio` to `packages/bridge`; package names, entries and
  contents are unchanged, and each manifest's `repository.directory` names
  the new folder. The agent context's source snapshot names the same
  folders, so a copy of the `webmusic` skill from before the move does not
  read a context built after it: update the skill with the context.
- Built packages name no directory of the machine that built them.
  **Fixed:** the CommonJS source maps of `@webmusic/kernel`, `@webmusic/ui`,
  `@webmusic/score` and `@webmusic/audio` named each code-split chunk by the
  build machine's absolute path. A build now names every source relative to
  its map, and packing refuses output that names the builder's directories.
- The Agent Toolkit targets the published `0.4.0` of all five packages.
  **Changed:** the agent context's release baseline is `0.4.0` (Score,
  Audio, Bridge, UI Kit and Kernel); a documentation build's manifest is a
  source snapshot (`adapter: 'source'`) that records which packages changed
  since that release; the `webmusic` skill reads it by default and says so,
  and catalogues Kernel's Headless classes. The skill's examples compose the
  UI Kit's objects. The documentation's introduction describes the three
  layers, the Session and the packages as they now are.
- The UI Kit is its objects (DEC-176). **Removed:** the eighteen
  component-level entries of `@webmusic/ui` that DEC-110 deprecated —
  `/analysis`, `/level-analyzer`, `/lfo`, `/macro`, `/meter`, `/minimap`,
  `/mixer`, `/note`, `/oscilloscope`, `/panel`, `/parameter`, `/playlist`,
  `/recorder`, `/spectrum-analyzer`, `/track-list`, `/transient-analyzer`,
  `/transport` and `/workbench` — with their style contracts; the 0.5.0 notes
  say which objects replace each. **Added:** every value and type the kit
  exports has JSDoc and a row in the API Reference of its family page or of
  the `@webmusic/ui` page, and the documentation check requires it.
- The UI Kit's drawn controls share one way of drawing (DEC-177).
  **Changed:** the curve, pad, nodes, wavetable, modulation matrix, envelope
  and EQ draw a dotted grid, one ink line over a faint shade and square
  handles that fill when taken; the handle that is taken shows its value in a
  tag beside it, marked `data-value-tag` so `mountTooltips` leaves it; the
  wavetable stands its table in a stack and nodes are round rings.
  **Added:** `EqOptions.fill`, which fills the host as the envelope's does;
  `EnvelopeState.curve` (`EnvelopeCurve`), which bends the attack, decay and
  release by a diamond in the middle of each (DEC-178); and
  `EqBinding.addBand` and `removeBand`, which add a band by a double-click on
  the plot or Enter and take one out by a double-click on its point or
  Delete. The plots' grids are sparser and fainter.
  **Removed:** the envelope's and the EQ's readouts — the parts
  `envelope-readout` and `eq-readout`, their `readout` class and part keys
  and `--wm-envelope-text` — and `EqOptions.formatFrequency`; the envelope,
  the EQ and the modulation matrix show no figures, which a page that wants
  them draws from the binding.
- The UI Kit's value objects draw as the drawn controls do (DEC-179).
  **Changed:** a slider and a range are a slim groove with the value as an
  ink line and a filled square handle, and a slider on its side is as long as
  its object, so it is centred in it; a dial is a slim ring with a short bar
  across it at the value; a multislider draws each value as a shade with an
  ink line, a matrix cell that is on holds an ink square, a stored preset
  slot has a short line under its number, a number box a triangle at its
  start and a menu a muted chevron. The fader's and the knob's defaults
  change with them: `--wm-fader-fill` and `--wm-knob-arc` fall back to ink,
  `--wm-fader-track` and `--wm-knob-track` to the line colour,
  `--wm-fader-handle` is 12px, `--wm-knob-thickness` 3 and
  `--wm-knob-pointer-width` 6. **Added:** `--wm-fader-track-thickness` and
  `--wm-fader-thumb-thickness`, which a strip sets to `100%` for a filled
  track, as the players, the playlist, the mixer and the rack desks do.
- The UI Kit's read-outs share one way of drawing (DEC-180). **Fixed:** a
  timeline's grid stands at its ruler's ticks; a chip strip's chips are of one
  size whatever they say; a raised key that fades no longer shows the keys
  under it. **Changed:** a region, a step and a chip are a faint block with a
  line over it, filled with ink when it is now; a nameplate stands its name in
  the middle, and with `stableLayout` keeps it there at one height; a wheel is
  a slimmer ring with a square needle joined to its trail; white keys share
  one hairline and frets recede. **Added:** the parts `timeline-grid` and
  `timeline-line`, and `--wm-harmony-chip-width`. **Removed:**
  `WheelState.centre` with its parts — the wheel draws no words, and
  `needle.label` is announced instead — and `--wm-timeline-grid-size`.
- The UI Kit's signal objects draw as the drawn controls do (DEC-181).
  **Fixed:** a spectroscope keeps the height of a peak narrower than a pixel,
  and draws a smooth curve where its bins are far apart. **Changed:** a level
  is a ladder of rungs; a trace shades the wave to its centre over a
  graticule; a history's columns are a shade with a line, fainter with age,
  muted under the threshold and filled when marked; a cursor has a square
  where it meets the drawing; each has one hairline frame. **Added:**
  `SignalOptions.surface`, and the tokens `--wm-level-rung`,
  `--wm-level-rung-gap`, `--wm-trace-fill` and `--wm-history-fill`.
- Score's and Audio's Analyze displays, their views and every transport and
  desk draw as the UI Kit's objects do (DEC-182). **Fixed:** the two chords
  before the current one in `<score-chord type="name">` were drawn on each
  other; the playhead of `<score-scale type="keyscape">` crossed the key's
  name; the interval names of `<score-interval type="contour">` stood on its
  lines; the glyph of `<audio-microphone>`'s and `<score-metronome>`'s toggle
  was drawn in the colour of its face while it was on. **Changed:** grids are
  dots; every playhead is a hairline with a
  square at its top; the peak and loudness meters are ladders of rungs; notes
  in `<score-grid>` are square; a seek bar, a volume, a mixer's and a rack's
  faders and the parameter dials are the kit's slim slider and dial, with
  `--wm-transport-track`, `--wm-mixer-track` and `--wm-playlist-track` falling
  back to the line colour, their fill and handle to ink, the handle 12px and
  `--wm-mixer-track-border` to none. **Added:** the plot marks of
  `@webmusic/ui/stage` — `drawPlotGrid`, `drawPlotColumn`, `drawPlotRungs`,
  `drawPlotHead`, `drawPlayhead`, `stylePlayhead`, `monotoneBetween` — and
  `--wm-transport-seek-padding` and `--wm-playlist-seek-padding`.

- A piano roll turns its page with its player. **Fixed:** `<score-grid>`
  following a player (and `mountScoreGrid` given `updatePlayback`) kept the
  bars it opened on while the playing position ran out of sight. It now puts
  the position back in view, a little in from the left, when it leaves what is
  seen or jumps with a seek; a reader who scrolled elsewhere is left there
  until the next seek, and nothing moves under a drag.
- The Session says what to send when a script sends a command as one text.
  `outlet(0, 'seek 0')` reached a `SessionControl` as a symbol and was refused
  with "The Session does not take symbol"; the refusal now names the text and
  how it is sent apart, as `outlet(0, 'seek', 0)`.
- One word a script sends alone is the message of that name. **Fixed:**
  `outlet(0, 'play')` from a `ScriptModule` sent `symbol play`, which a
  `SessionControl` and other modules that take words refused; `scriptMessage`
  now makes it the message `play`, as a message box does. A text with a space
  in it is still a symbol.
- A text sent alone reaches a script or a drawing as itself. **Fixed:** a
  `ScriptModule` or `DrawingCanvas` given one text that is no single word —
  `outlet(0, 'G major')` from another script — was handed it as
  `anything('symbol', 'G major')`; it now calls the function of that name, or
  `anything('G major')`, as it does for a word typed in a message box. A
  script that defines `symbol` still receives it there.

- Bars, loops and chords an app reads agree with the music (DEC-141, DEC-143,
  DEC-144). **Fixed:** a Session that loops goes on from where it is heard
  when the loop is cleared or moved, not ahead by the time it played in the
  loop; `SessionControl`'s `seek` and `loop` count a `bar.beat.tick` through
  the Session's tempo map, as its bar events do (`sessionPosition(atoms,
  tempo?, map?)`); a page's bar, beat, phases, tempo and `position` format
  read the tempo map too (`formatAppValue` takes a `TempoMap`).
  **Added:** `<score-chord>` following a score sends `webscore:chordchange`
  as the chord under the playhead changes, so its `chord` outlet speaks in
  an app as it does in live mode. `AppHandle.read(source)` gives what a
  source reads now, as the page reads it, so an editor or a test can check
  a running page.
  The UI Kit timeline adds a region where none is by a double click on its
  lane (`addRegion`), snapped as its other edits are.
  **Changed:** a `PublishedParameter` reads its first target back when that
  target changes by itself (`publishedValueOf`), so a component publishes a
  value one of its objects computes — a judge's accuracy and combo — and an
  app reads it as it changes (DEC-100).
  **Added:** a `BoundaryChannel`'s `order` lists and draws a component's
  channel where it is moved, its port keeping its number (`channelOrder`);
  `componentPorts` and `projectManifest` list ports in that order (DEC-147).
- An app's page is laid out and styled as a web page (DEC-155). **Added:**
  a node's `class`; a page's own style sheet, `css`, kept inside the app and
  loading nothing (`pageStyleSheet`, `pageCssProblem`, `PAGE_CSS_LIMIT`); a
  component node's `fit: 'fill'`, whose face covers the node; the properties
  of `PLACE_PROPERTIES` (`position`, `inset`, the sides, `z-index`, transforms)
  and, in the other lists, `display`, grid templates and placement, `order`,
  `filter`, `backdrop-filter`, `mix-blend-mode`, `transition`, `animation`,
  `pointer-events`, `cursor`, `text-shadow`, `text-decoration` and
  `white-space`. An analysis job finds notes a slice at a time, so the page
  keeps drawing (`noteOnsetSteps`). **Changed:** a component the page does not
  place is mounted unseen and runs on the app's Session.
- An analysis job sends what it found, and finds notes (DEC-144). **Added:**
  the `webmusic.analyze` job's outlet `found`, which sends each beat
  (`beat <seconds>`), onset (`onset <seconds> <strength>`) or note
  (`note <seconds> <midi> <strength>`) before the result, and
  `analysisItems`; its kind `notes`; Analyze `detectNoteOnsets` (`NoteOnset`,
  `NoteOnsetOptions`), the onsets of a pitched recording's notes with the
  note most likely beginning at each; an onsets result keeps each onset's
  `strengths`. **Changed:** a drawing's frame gives the Session as heard while
  it plays (DEC-146); a `spectrum` sends a pitch only within the piano's
  range.
- **Fixed:** a mounted component, and an app or page exported from one,
  decodes a compressed recording such as an MP3 with the browser's own
  decoder in the context it plays in, as the Bridge API page says; before,
  only the optional decoders were tried. `resolveComponentAsset` takes that
  context as a fifth argument.
- A picture drawn by code, phase 9 of the App layer (DEC-146). **Added:**
  Kernel `Drawing` (`webmusic.canvas`), whose code draws in a Worker on an
  `OffscreenCanvas` once a frame with the Session's time (`DrawingFrame`,
  `DEFAULT_DRAWING`, `DRAWING_PRELUDE`) and is shown through a control's
  `surface` (`DrawingSurface`); UI Kit `mountCanvas` (`CanvasSurface`,
  `CanvasState`, the `canvas` style contract); the Bridge control kind
  `canvas`. **Changed:** `ScriptWorkerLike.postMessage` takes a transfer
  list. **Fixed:** a `plot` box placed in a component's interface is shown
  by its control.
- Documents and export, phase 8 of the App layer (DEC-146). **Added:** an
  app's document in Bridge `/app` (`AppDocument`, `parseAppDocument`,
  `APP_DOCUMENT_SCHEMA`), the stores `browserDocumentStore` and
  `fileDocumentStore`, `downloadFile` and base64 helpers; `AppHandle`
  gains `document()`, `load()` and `exportAudio()`, which plays the app in
  real time and gives its whole output as WAV bytes; `mountApp` takes
  `store` and `name` and does the page's `save`, `open`, `new` and
  `export-audio` itself; Audio `SharedBuffers.edited`. **Changed:** a page
  `appPageSource` writes keeps its document as a file; `mountApp` passes
  its output through a node of its own and keeps one audio environment for
  every document it mounts.
- The arrangement, phase 7 of the App layer (DEC-145). **Added:** Kernel clip
  tracks in `/sequence` (`CLIP_TRACK`, `clipRegion`, `clipRegionValue`,
  `regionsBetween`, `moveRegion`, `trimRegion`, `splitRegion`,
  `removeRegion`); `ModuleProjectRuntime.updateAutomation` and the
  `PROJECT_AUTOMATION` capability (`ProjectAutomationAccess`,
  `AutomatableParameter`); `MusicalTempoEdit`, so a module's `setTempo` may
  set the tempo map's changes; Audio `playBufferRegion`; Score
  `playScoreRegion`; UI Kit timeline edits (`moveRegion`, `trimRegion`,
  `splitRegion` on the binding, `snap` in the state); Bridge `Arrangement`
  (regions of named buffers, clips and scores scheduled over the Session's
  passes, a loop without a gap, one mix or an output per track) and
  `<arrangement-view>` with a tempo lane and the project's automation lanes;
  the `arrange` component, which saves its sequence with its box
  (`keeps: 'sequence'`) and holds recordings and scores as `media`
  (`SurfaceMedia`, `ComponentAssetSources.media`). **Changed:** a project's
  automation record that cannot follow its parameter is reported and no
  longer stops the others.
- Measurements and computation, phase 6 of the App layer (DEC-144). **Added:**
  message outlets on the analysis components — `level` (meter, level),
  `pitch` and `bands` (spectrum), `onset` (transients) and `chord` (chords) —
  timed and at most twenty a second; Audio `AnalysisJob`, `analysisMessage`,
  `createAnalysisPlugins` and `ANALYSIS_KINDS` (`webmusic.analyze`, restored by
  the Bridge's standard plugins); Bridge `tempoFromBeats` and `onsetsSequence`;
  Kernel `ScriptBuffers`, `SCRIPT_BUFFER_LIMIT`, `ModuleEnvironment.scriptBuffers`
  and `ScriptModule`'s `buffers`; Kernel `Plot`, `PLOT_MOST` and `PlotOptions`
  (`webmusic.plot`) and UI Kit `mountPlot`, `PlotState` and `PlotBinding`.
- A tempo with a downbeat and changes, phase 5 of the App layer (DEC-143).
  **Added:** Kernel `TempoMap`, `TempoChange` and `TempoMapInit`;
  `session.tempo`'s `anchor`, `changes` and `follows`; `MusicalTimeSource.map()`
  and `createMusicalTimeSource`'s fourth argument; Bridge `scoreTempoMap`.
  **Changed:** the musical time source's `tempo()` and `barsBeatsTicks()` are
  the ones in force where the Session is; `SessionControl`'s beats and bars, a
  `metro` on a note value, a `seq` in ticks, `Quantizer`, a page action's `at`
  and Score's metronome follow the map; with no changes nothing differs.
- Time for interaction, phase 4 of the App layer (DEC-143). **Added:** Kernel
  `InputClock`, `inputClockFor`, `readInputOffset`, `writeInputOffset` and
  `INPUT_OFFSET_KEY` (transport); `Quantizer`, `TimingJudge`, `KeySource`,
  `LatencyCheck`, `judgeTiming`, `timingGrade`, `gridSeconds`,
  `nextGridLine` and `DEFAULT_TIMING_WINDOWS` (message), registered as
  `webmusic.quantize`, `webmusic.judge`, `webmusic.key` and
  `webmusic.latency`; `ModuleControl.interact(message, gesture?)`. UI Kit
  `ControlGesture`: a button's and a message box's `press` is given the
  click's time. Score: the player module's `scored` note output and
  `ScorePlayer.onScheduledNote`; `<score-view type="waterfall">`'s `lanes`
  attribute and `markPlayed`. Bridge: a page action's `at` (`AppGrid`) and
  gesture times on what a page sends; the player component's `scored`
  outlet and a `lanes` component.
- Scenes, layout and motion, phase 3 of the App layer (DEC-142). **Added:** an
  `ImageNode` may name one of the project's image assets by `asset` in place
  of a `src`; `mountApp` resolves it as a style's pictures are resolved and
  revokes what it made when the app is destroyed, and `appPageMarkup` writes
  it with a `data-asset` and no address.
- What an app's page does, phase 2 of the App and Component layers
  (DEC-142, DEC-147). **Added:** `@webmusic/bridge/app`, a new entry (also
  in the browser runtime): `parseAppPage` reads a page of schema version 2
  from untrusted data — text fields that show a value, an event, a Session
  reading or the scene in a format; a condition a node is shown while;
  motion; a box's layout (row, grid, stack), pin and stage; a style for a
  narrow page; scenes; and interactions that start on a press, a release, a
  key or an event, are filtered by its word or number and do their actions
  in order — and a version-1 page reads unchanged. `mountApp` runs a page
  over a mounted project (`AppHandle`: `ready`, `scene`, `setScene`,
  `press`, `release`, `act`, `save`, `destroy`), adopting the markup
  `appPageMarkup` and `appPageSource` write, with `APP_PAGE_CSS`,
  `formatAppValue` and `passesFilter`. `@webmusic/bridge/component` adds
  `createComponentBench` and `projectChannelKinds`: a `ComponentBoundary` a
  host lends to try a component — feeding its own inlets and reading its
  own outlets — with nothing added to it.
- What an app chooses from, phase 1 of the App and Component layers
  (DEC-141, DEC-147). **Added:** a
  nested component's channels may be named, described and, for messages,
  given the words they take or send — `BoundaryChannel`,
  `BoundaryChannelSpec`, `boundaryChannel`, `boundaryChannelJson`,
  `edgeChannelOf`, `NestedComponent.inletChannels` / `outletChannels`, and
  `name`, `description` and `words` on `InletModule` and `OutletModule` and
  their `channel` — with port IDs unchanged and a named port labelled by its
  name; `componentPorts` and `projectManifest` return them; and
  `SessionControl` (`webmusic.session-control`), the Session as a module:
  commands by message, its bars, beats, start, stop, end and loop as timed
  messages, each sent once for its time, and `tempo`, `playing` and `rate` as
  parameters, with `sessionPosition`, `SESSION_CONTROL_TEMPO` and
  `SESSION_CONTROL_RATE`. `rate` (also `rate <times>` by message and
  `setRate`) is how fast the Session plays, 0.25 to 4 times as written, where
  `tempo` is the grid its content is counted on. **Fixed:** a Session keeps a
  rate that waits behind a start or a seek when a seek, a loop, a play or a
  pause follows it; it was dropped, and the music played on at the old rate.
- Audio Analyze reads which parts of a mix are sounding (DEC-154).
  **Added:** `trackParts` and `PART_NAMES` (kick, snare, hat, bass, sustained
  and melodic, each from 0 to 1 per frame over a whole recording), and the
  session and Worker task `parts`.
- Audio Analyze reads each frequency band's level over time (DEC-151).
  **Added:** `computeBandEnvelopes` and `BAND_FLOOR_DECIBELS` (a level in
  decibels per band and frame over a whole recording, for log-spaced bands or
  bands of your own), and the session and Worker task `bands`.
- Audio Analyze reads a mix (DEC-140). **Added:** `detectDrumHits` (kick,
  snare and hat hits with time and strength); `detectOnsetEvents` and the
  `minFreq` / `maxFreq` options of `detectOnsets` (onsets with a strength, of
  one band); `detectDownbeats` and `BeatGrid.positionAt` (which beat starts
  the bar; bar, beat and phase at a time); the `minFreq` / `maxFreq` register
  of `trackPitch` and `segmentPitchNotes` (a bass line as notes);
  `computeChromaFrames`, `chromaFromSpectrum`, `chordFromChroma` and
  `detectAudioChords`; `measureStereo`, `trackStereo` and
  `measureStereoBands`; `detectSections`; `LoudnessResult.shortTerm`;
  `designBiquad` in the package root; a band for `createTransientDetector`;
  the `fromSilence` option of `detectOnsets`, `detectOnsetEvents` and
  `detectDrumHits` and the `minStrength` option of the first two; and the
  session and Worker tasks `drums`, `downbeats`, `notes`, `chords`,
  `sections` and `stereo`. **Changed:** `computeChromagram` and
  `detectAudioKey` count spectral peaks instead of folding every FFT bin, so
  their results change where low partials were smeared across pitch classes;
  `detectOnsets` reads a channel as preceded by silence, so sound on
  its first sample is an onset at `0` where it was never reported
  (`fromSilence: false` reads an excerpt as before); a session's `update`
  passes `tempo` options on. **Fixed:** `detectTempo`
  reported 120 BPM for every signal with the default engine (the beats were
  right); `extractFeatures` threw on `spectralFlux` and returned zeros for
  `amplitudeSpectrum` and `powerSpectrum`; `tempo.grid` came back from an
  analysis Worker without the methods of a `BeatGrid`.
- Every Kernel and Bridge type is documented with a row of its own, a
  component's layout is data, and tap tempo is Kernel's (DEC-175). **Added:**
  `appendTap`, `TAP_RESET_GAP` and `TAP_WINDOW` in
  `@webmusic/kernel/transport` (Score's `/play` re-exports them with
  `tapTempo`); a `step` argument to `formatTime`, which writes Audio's clip
  readouts to the millisecond. **Changed:** `tapTempo`'s second parameter is
  `resetGap`; Score's metronome and `TempoController` read the median of their
  taps; `@webmusic/bridge/component` holds a component's layout and the rules
  its project keeps, so `controlKindOf`, `controlSize`, `controlCaption`,
  `CONTROL_KINDS`, `componentContents`, `COMPONENT_FRAME`, `componentFrame`,
  `componentStage`, `withComponentStage`, `keepComponentSessionPreloaded`,
  `componentRules`, `withComponentRules`, `ownRules`, `withOwnRules` and
  `withStyleRule` stay there. **Removed:** Score's `tapBpm` (round `tapTempo`
  instead).
- Kernel and Bridge organize their entries by concern, each with its own
  reference (DEC-174). **Added:** `@webmusic/bridge/component/element`, with
  `defineManifestElement`, `OFFICIAL_ELEMENT_TAGS` and everything that puts a
  component on a page; `formatTime` in `@webmusic/kernel/transport` (Score's
  and Audio's `/play` re-export it); stable `code`s on Kernel's
  `MessageStackOverflowError`, `ProjectModuleUnavailableError` and
  `ProcessorUnavailableError`; a reference page per Kernel and Bridge entry,
  Kernel Headless pages and a Bridge Components guide. **Moved:**
  `mountComponent`, `defineComponentElement`, `createComponentWam`,
  `componentSettings`, `settableAttributes`, `applyComponentStyle`,
  `loadStyleFonts`, `THEME_TOKENS`, `themeToken`, the component views,
  `mountModuleControl`, the rule checks and stylesheet, and the skins from
  `@webmusic/bridge/component` to `/component/element`;
  `@webmusic/bridge/component` now needs no DOM or UI Kit. **Renamed:**
  Kernel's `*_MOST_*` limits to `MAX_*`. **Removed:** `define` from
  `ComponentManifest` and its `container` (use
  `defineManifestElement(manifest)`).
- Score and Audio offer the same entries (DEC-173). **Added:**
  `@webmusic/score/view/auto`, `/view/global`, `/analyze/auto`,
  `/analyze/global` and `/analyze/render` (the four Analyze tools' displays
  and their `create*Source`); `@webmusic/audio/io/load`, `/io/formats`,
  `clipFromAudioBuffer` and the `AudioInputLimitError`,
  `AudioDecodeLimitError`, `AudioLoadTimeoutError` and `AudioLoadAbortError`
  failures; `@webmusic/audio/play/drivers`; `@webmusic/kernel/drivers` and
  `@webmusic/kernel/react` (React an optional peer of Kernel);
  `ScorePlayer.playing`; Audio React's `AudioProvider`, `useAudioClip`,
  `useOptionalAudioClip`, `useAudioPlayer`, `useAudioCursor`,
  `SpectrogramView`, `PitchView`, `AudioPlayerControls`,
  `AudioAnalysisSummary`, `useClipFromUrl` and the `Simple*` presets; Score
  React's `useScoreFromUrl` and `useScoreRecorder`. **Moved:** Score's tap
  tempo, LFO, EQ-scale, MIDI-byte, zone, recording, `formatTime` and
  `pianoKeys` helpers to `@webmusic/score/play`; `createScoreReport` and
  `rateFromDurations` to `/analyze`; both document-playback predicates to
  `/view`; the drivers to Kernel (both `/play/drivers` carry them);
  `useSessionSnapshot` and `useModulePorts` to Kernel (both `/react` carry
  them). **Renamed:** the register-all functions to
  `defineAll<Score|Audio><Play|View|Analyze>Elements`; Score React's
  `usePlayer`, `useCursor`, `PlayerControls` and `AnalysisSummary` (with its
  props type) to `useScorePlayer`, `useScoreCursor`, `ScorePlayerControls`
  and `ScoreAnalysisSummary`; Audio React's `useAudioClip(src)` to
  `useClipFromUrl(src)`, `useAudioAnalysis`'s `analyzing` to `pending`.
  **Removed:** `@webmusic/score/play/demos`; Audio's `clipOfBuffer`,
  `useAudioClipPlayer` and the React entry's re-exported model types; the API
  functions the Element entries repeated.
- Audio's API and Headless follow Score's (DEC-172). **Added:**
  `@webmusic/audio/io` with `/io/worker-client`, `/io/worker-protocol` and
  `/io/worker`; `createAudioView` and its `AudioView*` types;
  `createAudioPlayerFromUrl` and `AudioPlayerFromUrlOptions`;
  `renderAudioDocument` and `AudioDocumentHolder` in `/play`.
  **Moved:** loading, decoding, WAV and `clipToWav`/`clipToBlob` from
  `/play` to `/io`, and the decode worker from `/play/worker-*` to
  `/io/worker-*`; `computeClipPeaks`, `peaksDuration`, `fitWaveformColumns`,
  `computePitchContour`, `fitPitchRange` and the live column builders from
  `/view/headless` to `/view`; the meter's arithmetic from
  `/analyze/headless` to `/analyze`; the analysis worker client from
  `/analyze` to `/analyze/headless`; Score's analysis projections from
  `/analyze/headless` to `/analyze`. **Renamed:** `LiveViewController` →
  `LiveAudioView` (`createLiveAudioView`, `LiveAudioViewOptions`);
  `renderAudioClipEditor` → `renderAudioDocument`; the element's
  `AudioViewOptions` → `AudioViewRenderOptions`; Score's
  `createAnalysisSession` → `createScoreAnalysisSession`,
  `AnalysisSession(Options)` → `ScoreAnalysisSession(Options)`,
  `AnalysisResult` → `ScoreAnalysisResult`, `detectKey` → `detectScoreKey`,
  `KeyResult` → `ScoreKeyResult`. **Removed:** `<audio-meter>`'s names from
  every View entry, and `renderScoreToBuffer`, `renderScoreToWav` and
  `bufferToWav` from `@webmusic/score/play/headless` (they remain in
  `/play`).
- A player's source port publishes its own load, and `controls="hide"` hides
  all of a player's chrome (DEC-171). **Added:** `AudioPlayer.setPreparation`
  and the `AudioPlayerPreparation` type in `@webmusic/audio/play/headless`.
  **Changed:** `<audio-player>`'s `source` port says `loading`, then any
  failure, while the element loads its `src` or a `load()` input or a caller
  sets `loading`; `<audio-view port>` and `<audio-clip port>` read that state
  from the port alone; a source-free `<score-player controls="hide">` hides
  the waiting transport it shows in place of one.
- Score View draws live notes as they are played (DEC-170). **Added:**
  `<score-live>` (`ScoreLiveElement`, `defineScoreLiveElement`,
  `ScoreLiveType`), a `piano-roll` or `waterfall` of the notes heard in the
  last `window-seconds` that scrolls in real time, following what
  `<score-pitch>` follows, with `port`, `width`, `height`, `min-pitch`,
  `max-pitch`, `note-color`, `active-note-color` and `--wm-score-live-guide`;
  `defineAllViewElements()` registers it; `createLiveNoteView` and its
  `LiveNote`, `LiveNoteSnapshot`, `LiveNoteView` and `LiveNoteViewOptions`
  types in `/view/headless`; `paintLiveNotes`, `liveNotesRange` and their
  types in `/view/render`; the Bridge component `played`. **Changed:** the
  Bridge components `live` and `wave` offer the `pitch` type DEC-169 gave
  their Elements.
- Audio View draws recordings and live signals along time, under Audio names
  (DEC-169). **Added:** the `pitch` type on `<audio-view>` — a contour on a
  note axis from `.pitch` or tracked from the clip drawn, with `min-pitch`,
  `max-pitch`, `pitch-color` and `--wm-audio-view-pitch` / `-guide` — and on
  `<audio-live>`, with the same attributes and `--wm-audio-live-pitch` /
  `-guide`; `port` on `<audio-view>`, `<audio-clip>` (a source port whose clip
  is drawn) and `<audio-live>` (an audio output tapped); `width` on
  `<audio-live>`; `renderPitchVisualizer`, `computePitchContour`,
  `fitPitchRange`, `pitchColumn` and the `PitchContourData`,
  `PitchRenderOptions`, `PitchContourOptions` and `PitchRange` types.
  **Renamed:** `<audio-live-view>` → `<audio-live>` (`AudioLiveElement`,
  `defineAudioLiveElement`, `AudioLiveType`, `--wm-audio-live-surface-*`) and
  `<audio-clip-view>` → `<audio-clip>` (`AudioClipElement`,
  `defineAudioClipElement`, `AUDIO_CLIP_FEATURES`, parts `audio-clip-*`, root
  part `root audio-clip-root`). **Removed:** `<audio-view type="meter">` with
  `mode`, `bars`, `color` and `peak-color` (use `<audio-meter>`),
  `renderLoudnessMeter`, `MeterRenderOptions` and `AnalyserSource`.
  **Changed:** Analyze's `trackPitch` runs the package core's frame loop,
  which View shares; its results are unchanged.
- Score's and Audio's Analyze components draw in one display frame, the UI
  Kit's (DEC-168). **Added:** `mountDisplayFrame`, `displayFrameStyle`,
  `displayFrameStyleContract`, `defaultDisplayPalette`, `parseDisplayColor`,
  `DISPLAY_ROLES`, `DISPLAY_SIZES`, `DISPLAY_FRAME_LEAST` and the `Display*`
  types on `@webmusic/ui/stage`; `size` and `width` on `<score-chord>`,
  `<score-interval>`, `<score-scale>` and `<score-rhythm>`, and
  `webscore:error` with `AnalysisErrorDetail` and the `AnalysisSize` type;
  `frozen` and `resetHold()` on `<audio-meter>` and
  `AudioMeterDisplay.resetHolds()`. **Changed:** every Audio Analyze token is
  `--wm-<tag>-*` — the frame's `-height`, `-min-height`, `-background`,
  `-border`, `-padding` and `-radius`, and eight colour roles
  (`-foreground`, `-muted`, `-line`, `-active`, `-raised`, `-playhead`,
  `-warning`, `-danger`) — in place of `--wm-<tag>-surface-*`,
  `--wm-level-analyzer-*`, `--wm-transient-analyzer-*`,
  `--wm-oscilloscope-*`, `--wm-spectrum-*`, `--wm-meter-*` and `--wameter-*`;
  `AudioMeterPalette` is the UI Kit's `DisplayPalette` (`ink` → `foreground`,
  `grid` → `line`, `fontFamily` → `mono`); the meter's stage part is
  `audio-meter-stage`; Score's tags default to the 144px `md` cap and a least
  height of 32px.
- `<audio-meter>` is Analyze's, reads only standard meters and draws in the
  four tools' frame; `<audio-level>`'s chart is `timeline` (DEC-167).
  **Added:** `@webmusic/audio/analyze/render` (the meter's painters and
  palette helpers, with the `AudioMeterFrame` type);
  `AudioMeterController`, `AudioMeterDisplay` and their helpers on
  `@webmusic/audio/analyze/headless`. **Removed:** `<audio-meter>`'s
  `waveform` and `spectrogram` types (they read as `vu`; use
  `<audio-live>`) with the `scale` attribute,
  `AudioMeterWaveformSnapshot`, `AudioMeterSpectrogramSnapshot`, the `scale`
  and `spectrogramRows` options, `paintWaveformHistory`,
  `paintSpectrogramHistory` and `meterRampColor`. **Changed:** `<audio-level
  type="history">` is `type="timeline"`; a fixed meter `height` under 3rem is
  honoured; the meter probe reads `--wm-meter-warning` through
  `border-bottom-color`; the `color` theme's green zone is one colour on the
  meter and the tools. View's meter imports keep working: four reviewed alias
  files re-export them.
- `<audio-level>`, `<audio-spectrum>`, `<audio-oscilloscope>` and
  `<audio-transient>` are each one frame of a chart or a readout, with no
  control in it (DEC-166). **Added:** `type` (`timeline|readout`,
  `curve|readout`, `trace|readout`, `timeline|readout`), `theme`, `size`,
  `width` and `height` as on `<audio-meter>`; a reflected `frozen` attribute
  on `<audio-level>` and `<audio-transient>`; `<audio-level>.resetHold()`;
  `--wm-audio-<tool>-height` and `-min-height`. **Removed:** the panels'
  toggles, buttons, sliders, tabs and readout rows and their parts, the
  frequency and time probes (`selectedFrequency`, `selectedTimeMs`,
  `webaudio:spectrumprobe`, `webaudio:oscilloscopeprobe` and their detail
  types) and the tokens only the panels read. **Changed:** the tools render
  in a shadow root and fit a box by their `height` attribute.
- `<audio-meter>` keeps no display of an Analyze tool's, and reads PPM and
  band levels (DEC-165). **Added:** `type="ppm"` (a quasi-peak programme
  meter, marks 1 to 7), `type="rta"` with `bands="third|octave"` (band levels
  with holds); `paintPpmMeter`, `paintRtaBands`, `bandLevels`,
  `ppmDeflection`, `ppmMarkDeflection`, `PPM_MARKS` and the snapshot types.
  **Removed:** `type="spectrum"` and `type="oscilloscope"` — use
  `<audio-spectrum>` and `<audio-oscilloscope>`, or `rta` and `waveform` to
  glance at — with `bars`, `timebase-ms`, `trigger`, their snapshot types and
  painters; `mode="spectrum"` now draws `rta`.
- `<audio-meter>` gains three types and a wider stereometer (DEC-164).
  **Added:** `type="peak"` (per-channel sample peaks with hold, clip lamps
  and the held value), `type="history"` (momentary and short-term loudness
  over time with gated integrated loudness and loudness range) and
  `type="tuner"` (one voice's note and cents); in
  `@webmusic/audio/view/headless` `LoudnessHistogram`, `stereoField` and the
  snapshot types `AudioMeterPeakSnapshot`, `AudioMeterPeakChannel`,
  `AudioMeterHistorySnapshot` and `AudioMeterTunerSnapshot`; the
  stereometer snapshot's optional `balance`, `width` and `history`.
  **Changed:** a wide stereometer draws correlation, balance and width bars
  and the correlation's history beside the diamond, its adaptive aspect is
  2.6:1, and `AUDIO_METER_DISPLAY_TYPES` lists ten types in a new order.
- **Fixed:** each `<audio-meter>` display lays itself out in its frame
  (DEC-163): the VU dial is as large as the frame allows and centred in it;
  the loudness display reads its value at the left of a wide frame with the
  bars across the rest, or stands them upright under it in a tall one; the
  spectrum's frequency labels have a strip under the plot; the stereometer's
  diamond and correlation bar are centred together.
- Audio's Analyze tags take Score's pattern, the domain and the subject
  (DEC-162). **Changed:** `<audio-level-analyzer>`,
  `<audio-spectrum-analyzer>` and `<audio-transient-analyzer>` are
  `<audio-level>`, `<audio-spectrum>` and `<audio-transient>`; their parts
  and tokens named after the tag follow (`audio-level-root`,
  `--wm-audio-level-surface-*`), their pages move and the former routes
  redirect. Classes, `define…Element` functions, events, attributes and the
  graph boxes' plugin identifiers are unchanged.
- The recorders and the mixing desks take the same words (DEC-161).
  **Added:** `<score-recorder>`'s `toggle()`, `.recording`, `.playing`,
  `playTake()`, `stopPlayback()`, `togglePlayback()`, `downloadTake()` and
  `webscore:recordingstart`; `<audio-recorder>`'s `record()`;
  `<score-rack-control>`'s `master-volume` and `.masterVolume`;
  `<audio-mixer>`'s `master` and `mute`; `mixerSoloAttr` in
  `@webmusic/kernel/element`. **Changed:** `<score-rack-control solo="piano">`
  solos the part `piano`; `<audio-mixer solo="false">` removes its solo
  toggles, and `solo="true"` solos nothing.
- Both panels read a module's parameters through Kernel (DEC-160).
  **Added:** in `@webmusic/kernel/module` `parameterGroupsOf`,
  `watchParameterGroups` and `ParameterGroup` (Audio's Headless entry
  re-exports them), `panelParameterOf` with `PanelParameter`, and
  `formatPanelValue`. **Changed:** `<audio-panel>`'s dials draw a modulation
  range, sweep a range widened to hold the value and print no `native` unit;
  the Synth Panel's effects section captions an unlabelled insert `Insert 1`,
  … and leaves trigger parameters out.
- Score's and Audio's players take the same words (DEC-159). **Added:**
  `<audio-player>`'s `time-control` and `volume-control`, its `.volume`,
  `.rate`, `.pan` and `.loop` properties, the `webaudio:stop` event,
  `playing` in `webaudio:timeupdate`, the `audio-player-volume` part; in
  `@webmusic/kernel/element` `playerControlsAttr`, `timeControlAttr`,
  `volumeControlAttr` and their types. **Changed:** `<score-player>` shows
  its whole clock unless `time-control` says otherwise, and reads an unknown
  `time-control` word as `full`; both players read `false`, `0`, `no` and
  `off` in `controls` as `hide`, and a standalone `<audio-player
  controls="hide">` hides its transport. **Fixed:** a `<score-player>`'s
  volume control now moves when `.volume` is set from code.
- The effects both families insert are Kernel's, so `<audio-effect>` offers
  all eleven of `<score-effect>`'s types (DEC-158). **Added:** in
  `@webmusic/kernel/effect` the eleven recipes (`gainEffect` …
  `bitcrusherEffect`), their option types, `EFFECT_TYPES`,
  `EFFECT_ATTRIBUTES`, `EFFECT_FILTER_TYPES`, `effectFromAttributes` and the
  curves; Audio's `panner`, `reverb`, `limiter`, `tremolo`, `chorus`,
  `distortion` and `bitcrusher`; the `audio-effect` types `panner`, `reverb`,
  `limiter`, `tremolo`, `chorus`, `distortion` and `bitcrusher`, and the same
  six in Bridge's `webmusic.effect`. **Changed:** Score's filter, delay and
  compressor expose a filter's `gain`, a delay's `dry` and a compressor's
  `knee`, `attack` and `release`; a gain stage sweeps 0–2 on both sides;
  Score's factories carry labels; an `<audio-effect>` is titled by its type;
  multi-node effects take down their own edges on disposal. The
  `<audio-effect>` demo edits its insert with `<audio-panel>`.
- **Fixed:** a seek to the start of a `createScoreMap` cell of a score
  without measures read back in the cell before it: the even cells' edges
  fell between the 1/480-quarter grid positions are read on, and now sit on
  it (`createScoreMapView`, the map demo).
- The UI Kit's staff is engraved by VexFlow with the Bravura font, as a
  score is, so the Readouts canvas, `<score-pitch type="staff">` and a staff
  in a page are one engraving (DEC-157). **Added:** `@webmusic/ui` depends on
  `vexflow` 4.2.5, which `/pitch` and the root entry load; the staff parts
  `staff-lines`, `staff-barline`, `staff-chords` and `staff-chord`, and
  `data-flags` on a stem; `writtenStaffMarks`, `writtenStaffValue` and their
  types exported from `@webmusic/score/view`. **Changed:** clefs, heads,
  accidentals, flags, dots, ledgers, the brace and the key signature are
  Bravura's outlines; each staff shows its own clef unless `clefs` is
  `false` or names other slots, and clef strings are no longer drawn; a head
  without a role is ink rather than the grey of `other`; a flag is one glyph;
  a column dims as one, its stems and ledgers with its heads. **Fixed:** the
  metronome's dividers before the tempo and the tap, which a transparent
  control border had hidden, and a sheet that stopped letting go of its
  objects when one of them threw.
- Score draws only its domain views, and the grid's keys and ruler and the
  pitch view's staff are the UI Kit's (DEC-137–139, DEC-156). **Added:**
  `KeyboardOptions.layout: 'rows'`, `TimelineOptions.lane` and `surface`,
  `StaffMark.value`, `dots`, `voice` and `staff`, `StaffOptions.fit`, the
  staff parts `staff-stem`, `staff-stem-line`, `staff-flag` and `staff-dot`,
  and Score's `writtenStaffMarks`. **Changed:** `<score-grid>`'s key column
  is a rows keyboard and its ruler a lane-less timeline (new part
  `score-grid-ruler-track`); `<score-pitch type="staff">` is the kit staff,
  its parts `score-pitch-staff`, `-staff-svg` and tokens
  `--wm-score-pitch-staff-*` gone. `check:architecture` lists what Score
  draws.
- No package Component builds a control of its own (DEC-136). **Changed:**
  Score's React `PlayerControls` is the UI Kit's play toggle and seek slider;
  its arrow keys step the position by a twentieth. **Added:**
  `check:architecture` rejects a native form control, widget role, 24-unit
  icon or text-editable node in Score, Audio or Bridge source.
- The notation sheet's controls are the UI Kit's objects, and a menu can
  show glyphs (DEC-135). **Added:** `MenuOptions.glyphs` and the part
  `menu-glyph` in `@webmusic/ui/controls`; the glyphs `dot`, `rest`, `flat`,
  `natural`, `sharp`, `tie`, `page`, `flow`, `larger`, `smaller` and
  `note-whole` to `note-64th`. **Changed:** `<score-sheet>`'s tools are
  toggles and buttons and its note value a menu of glyphs; its card parts
  (`score-sheet-overlay`, `-card`, `-card-header`, `-card-title`,
  `-card-close`, `-duration-options`, `-duration-option`) and
  `--wm-score-sheet-scrim` are gone.
- The note grid's controls are the UI Kit's objects (DEC-134). **Added:**
  the glyphs `draw`, `velocity`, `rows-shorter` and `rows-taller`.
  **Changed:** `<score-grid>`'s tools are toggles and buttons, the snap a
  menu, and the values form menus, text fields, numbers and buttons; the
  parts `score-grid-snap-value`, `-snap-options`, `-snap-option`,
  `-snap-blank` and `-select` are gone; Score's `/view/render` and `/react`
  need the optional peer `@webmusic/ui`.
- The UI Kit gains a field of text (DEC-133). **Added:** `mountText` in
  `@webmusic/ui/controls`, a line of text sent on Enter or blur, with its
  card on the Values page.
- The audio clip editor's controls are the UI Kit's objects (DEC-132).
  **Added:** thirty-one editor glyphs in `ControlGlyph`. **Changed:**
  `<audio-clip-view>`'s (now `<audio-clip>`, DEC-169) tools are buttons and
  toggles, the fade curve and beats per bar menus, the tempo and card fields
  numbers and the gain HUD a dial; `audio-clip-view-tool-button` is now
  `audio-clip-tool` and `audio-clip-view-tool-readout` is gone.
- The metronome and the microphone are strips of the UI Kit's objects
  (DEC-131). **Added:** `mountSteps` in `@webmusic/ui/signal`, the steps of
  a cycle with the current one inverted, and the glyphs `microphone` and
  `tap`. **Changed:** `<score-metronome>` composes a toggle, the steps, a
  number and a tap button, and `<audio-microphone>` a toggle and the level
  object; the parts `score-metronome-beat` and `audio-microphone-track` are
  retired, and their toggles set no `aria-pressed`.
- The read-outs look like the other objects. **Changed:** in UI Kit
  `/harmony`, the flow lane, nameplate, chip strip and wheel draw the shared
  hairline frame and a `.6rem` inset by default (`surface: 'none'` still
  leaves the frame to a host); in `/timeline`, a region is unfilled until it
  is selected, when it is inverted, with the new tokens
  `--wm-timeline-region-selected` and
  `--wm-timeline-region-selected-foreground`. The Readouts canvas shows the
  excerpt's bars, whole octaves on the keyboard, the sounding chord on the
  staff and the guitarist's hand on the fretboard.
- A note carries how a guitarist plays it, and the tab writes it (DEC-130).
  **Added:** `Note.guitar` (`GuitarTechnique`): string, fret, hammer-on,
  pull-off or slide from the note before, bend with pre-bend and release,
  vibrato, natural or artificial harmonic, P.M. and let ring, kept by JSON
  and editing. MusicXML reads and writes them (`<technical>`, `<slide>`,
  `<glissando>`, `<wavy-line>`, P.M. and let ring words with their dashed
  lines). `arrangeForGuitar` plays a note where the score places it, keeps a
  hammered note on the string of the note before, reads a slur on one string
  as a hammer-on or pull-off, and gives each position its `technique` and
  `from`. The tab draws arcs with H and P, slides, bends, vibrato, harmonics,
  P.M. and let ring.
- `<score-view type="tab">` draws a score as guitar tablature (DEC-129).
  **Added:** the `tab` type, its `tuning` and `frets` attributes and
  `scroll-type`; `renderTabVisualizer` and `TabRenderOptions`; the parts
  `score-tab-viewport`, `score-tab-header` and `score-tab-playhead`. Each
  note's fret stands on the string `arrangeForGuitar` chooses, the rhythm of
  the attacks below the strings, and the tablature scrolls with the playhead;
  a sounding fret is inverted. The graph's `view` box offers `tab`.
  **Changed:** `arrangeForGuitar` weighs a hand shift above the height on
  the neck, so a passage holds a position and crosses strings; the
  fretboard of `<score-pitch>` follows, and arranges for 19 frets as the tab
  does.
- `<score-pitch>`'s staff and fretboard read as a musician reads them
  (DEC-129). **Changed:** the staff engraves the sounding notes with VexFlow,
  as `<score-view>` engraves a score — each as the score writes it, value,
  dots, staff and voice — on a staff of one width whose chord never moves; the UI Kit staff and its `--wm-pitch-staff-line`
  no longer draw it, and the part `score-pitch-staff` with its
  `--wm-score-pitch-staff-*` tokens takes their place. The fretboard shows
  the hand: the arranged shape at the playhead, held notes faint and
  sounding ones full, no marks on unused strings, open strings ringed.
  **Added:** `arrangeForGuitar` and `currentFretFingering` in
  `@webmusic/score/view`. The UI Kit fretboard draws its muted-string cross
  as a stroke the size of the open-string ring.
- Score's View tags take Play's pattern too (DEC-128). **Changed:**
  `<score-grid-view>`, `<score-pitch-view>` and `<score-sheet-view>` are
  `<score-grid>`, `<score-pitch>` and `<score-sheet>`, their parts named
  after the new tags (`score-grid-toolbar`), and their pages move to new
  routes that the old ones redirect to; `<score-view>` keeps its name. The
  classes, their `define…Element` functions and the graph boxes' plugin
  identifiers keep theirs. **Fixed:** the documentation site pre-bundles
  VexFlow, so a notation page no longer meets an outdated optimised
  dependency and leaves the View Components undefined.
- The stage stays (DEC-127). **Changed:** `@webmusic/ui/stage` is no longer
  deprecated: it is the API a drawing is hosted in, documented among the
  shared exports of the `@webmusic/ui` reference.
- The status part stays (DEC-126). **Changed:** `@webmusic/ui/status` is no
  longer deprecated: it is the kit's shared status part, documented among
  the shared exports of the `@webmusic/ui` reference.
- The kit's glyphs stand alone (DEC-125). **Added:** in UI Kit
  `/controls`, `createControlGlyph(document, glyph)`, the glyph a button or a
  toggle draws as an SVG of its own. **Changed:** Score's deprecated
  `createPlayerIcon` draws the players' stroked play and pause glyphs through
  it, in place of the filled ones of `@webmusic/ui/transport`.
- Audio's panel is dials (DEC-124). **Changed:** `<audio-panel>`, new in
  this release (DEC-108), draws a dial for each parameter, in a captioned
  group for its target and one for each insert, with the parts
  `audio-panel-*`, in place of `@webmusic/ui/parameter`; the
  `--wm-parameter-*` tokens keep their meaning.
- The note input is a keyboard and held buttons (DEC-122). **Added:** in UI
  Kit `/pitch`, a keyboard state's `held` and `keyLabels` and its handle's
  `release()`; in `/controls`, a held button — one whose binding has
  `release()` — a button with text and no glyph, and the glyph `keyboard`.
  **Changed:** `<score-note-input>` draws its piano as the played keyboard of
  `/pitch` and its pads and chords as held buttons, under a toolbar with a
  toggle for musical typing, in place of `@webmusic/ui/note`. Its events,
  typing and attributes are unchanged and its documented tokens and the
  `--note-input-*` aliases stay; its parts are now `score-note-input-*` beside
  the objects' own, and a rule on a `note-surface-*` part or a `.wui-note*`
  class no longer applies. A held key shows a bar along its front edge; pads
  are not played by sliding across them; `--wm-note-key-min-width`,
  `--wm-note-key-alt-border`, `--wm-note-label-alt`, `--wm-note-focus` and
  `::part(viewport)` are no longer read.
- The synth panel is a panel of objects (DEC-121). **Added:** in UI Kit
  `/controls`, a dial's `valueText` and `keyStep`. **Changed:**
  `<score-synth-panel>` lays out its own sections and draws a dial for each
  parameter and macro and an LFO of a run toggle, shape tabs, rate and depth
  dials and a trace of one cycle, in place of `@webmusic/ui/panel`,
  `/parameter`, `/macro` and `/lfo`. Its documented tokens and the `--synth-*`
  aliases stay; its parts are now `score-synth-panel-*` beside the objects'
  own, and a rule on a retired part or class (`section-panel-*`,
  `parameter-rack-*`, `macro-*`, `lfo-*`, `.lfo-row`, `.shape`, `.rate`…) no
  longer applies. The LFO's box, chip, track, thumb and button tokens are no
  longer read.
- The meter is a level object (DEC-120). **Changed:** `renderLoudnessMeter`
  and `<audio-view type="meter">` draw with the level of `@webmusic/ui/signal`
  in place of `@webmusic/ui/meter`: one channel across with its held peak, or
  a channel for each band. `mode`, `bars`, `height`, `color`, `peakColor`,
  `backgroundColor` and the `--wm-meter-*` and `--wameter-*` tokens keep their
  meaning; the parts are the level's (`level-root`, `level-channel`,
  `level-fill`, `level-peak`), and a style rule on a `meter-*` part or a
  `.wui-meter*` class no longer applies.
- The live analysers are panels of objects (DEC-119). **Added:** in UI Kit
  `/signal`, a cursor on a trace and a spectroscope — a frame's `cursor` and
  `cursorText`, and the binding's `setCursor`, which makes the object a
  slider over its drawing — a trace's `level` and `divisions`, a
  spectroscope's `held` magnitudes, a history's `peaks` and `marks`, and
  their tokens `--wm-trace-level`, `--wm-trace-cursor`,
  `--wm-spectroscope-held`, `--wm-spectroscope-cursor`, `--wm-history-peak`
  and `--wm-history-mark`; in `/controls`, a slider's `keyStep`.
  **Changed:** `<audio-level-analyzer>`, `<audio-transient-analyzer>`,
  `<audio-oscilloscope>` and `<audio-spectrum-analyzer>` draw panels of
  readouts, a history, a trace or a spectroscope, toggles, buttons, sliders
  and tabs in place of the four presenters. Their documented tokens stay; their
  parts are now `audio-level-analyzer-*`, `audio-transient-analyzer-*`,
  `audio-oscilloscope-*` and `audio-spectrum-analyzer-*` beside the objects'
  own, and a style rule on a retired part, or on the bare `root`, `surface`,
  `plot` and the like, no longer applies. The surface is a stylesheet, no
  longer inline style. A probe moves while pressed, not on hover; the trigger
  edge is a radio group; the scope and the spectrum draw no axis numbers.
- The playlist is a queue of objects (DEC-118). **Added:** in UI Kit
  `/controls`, a list row as a `ListItem` `{label, detail?, mark?}` (the
  parts `list-label`, `list-detail`, `list-mark` and `list-mark-square`, the
  states `loading` and `failed`, and the token `--wm-list-error`), and the
  list options `numbered` (the part `list-number`), `followFocus` and
  `markLabels`. **Changed:** `<audio-playlist>` draws buttons for the previous
  and the next entry, a play toggle, a seek slider that commits on release,
  a numbered list of its entries and the status, in place of
  `@webmusic/ui/playlist`. Its tokens and the `--wapl-*` aliases stay; its
  parts are now `audio-playlist-*` beside the objects' own, and a style rule
  on a retired `playlist-*` part no longer applies. The current row has
  `aria-selected` in place of `aria-current` and a marked one `data-mark` in
  place of `data-status`; the arrow keys move between rows without choosing.
  The never-read `--wm-playlist-button*` and `--wm-playlist-primary-*`
  tokens are no longer declared. **Fixed:** a streamed entry shows its length
  once its player knows it, not `0:00`; the mixing desks mount their objects
  where they stay, so a desk's shadow root holds one copy of the controls
  stylesheet.
- The mixing desks are strips of objects (DEC-117). **Added:** in UI Kit
  `/controls`, a toggle's `text` (the part `toggle-text`). **Changed:** an
  upright slider is as wide as its fader. `<score-rack-control>` and
  `<audio-mixer>` draw an upright slider, the name and mute and solo toggles
  for each strip, and buttons for the transport, in place of
  `@webmusic/ui/mixer`. Their tokens and the `--rc-*` and `--wam-*` aliases
  stay; their parts are now `score-rack-control-*` and `audio-mixer-*`
  beside the objects' own, and a style rule on a retired `mixer-*` part or on
  `rack-control-root`, `-fader`, `-input` or `-label` no longer applies. The
  channels row is no longer a tab stop.
- The recorders are strips of objects (DEC-116). **Added:** in UI Kit
  `/controls`, the type `ControlGlyph`, a toggle's `glyph` as a pair
  `{off, on}` of glyph names, and a button's `glyph` and `text` (the part
  `button-text`). **Changed:** `<score-recorder>` and `<audio-recorder>` draw
  toggles to record and to play the take, the time recorded, the input level
  of `/signal`, buttons to export and the status line in place of
  `@webmusic/ui/recorder`. Their tokens and the `--rec-*` and `--war-*`
  aliases stay; their parts are now `score-recorder-*` and `audio-recorder-*`
  beside the objects' own, and a style rule on a retired `recorder-*` part,
  or on `::part(root)`, `record`, `play`, `meter`, `level`, `exports`,
  `export` or `status`, no longer applies. `--war-muted` and
  `--war-button-border` colour the idle icons and the lines between groups
  again.
- The players' transports are strips of objects (DEC-115). **Added:** in UI
  Kit `/controls`, the toggle's `glyph` (`'play'` draws play and pause) and
  `labels` (its name in each state), the slider's `commit: 'release'` (one
  `setValue` when a drag is let go) and `valueText`, the fader's `commitOn`,
  and the dial's `readout: false`. **Changed:** `<score-player>`, the
  transports of `mountPresetPlayer`, `mountRackPlayer` and
  `mountControllerPlayer`, and `<audio-player>` draw a toggle, a seek slider
  and the clock (and Score's volume slider or dial) in place of
  `@webmusic/ui/transport`. A drag on the seek bar seeks once, on release;
  the play glyph is the kit's. Their documented tokens stay, falling back
  through the `--wm-transport-*` tokens as before; their parts are now
  `score-player-*` and `audio-player-*` beside the objects' own, and a style
  rule on a retired `transport-*` part, or on `<audio-player>`'s `wrap`,
  `play`, `bar`, `fill` or `time`, no longer applies. **Deprecated:**
  `createPlayerIcon` in `@webmusic/score/play/element`; a custom control
  uses a toggle with `glyph: 'play'`.
- The objects the kit lacked (DEC-114). **Added:** in UI Kit `/controls`,
  `mountList`, a choice as a column of rows with the style contract `list`;
  in `/pitch`, `setNote` on a keyboard's binding, which makes it played by
  pointer and keyboard, with the `keyName` option, the states `held` and
  `focus` and the token `--wm-pitch-key-held`; and the entry `/signal`, with
  `mountLevel`, `mountTrace`, `mountSpectroscope` and `mountHistory`, read-outs
  of an audio signal that pull `read()` once a frame. In Kernel,
  `control: 'list'` on `Choice` and `ParameterControl`; in Bridge
  `/component`, the control kind `list`. The documentation gains the Signals
  family. A project that uses `control: 'list'` is not read by `0.4.0`.
- Score's Analyze tools draw on a canvas, each in several types (DEC-113).
  **Added:** `type` chooses the drawing — `<score-chord>` `name` (a tuner-like
  readout), `track` (chord blocks on a scrolling timeline that seeks, with
  a line for each root's place on the circle of fifths), `wheel` (the circle
  of fifths with the key's region and the way the chords came) and `tonnetz`
  (the triad as a triangle on a lattice of fifths and thirds, a two-note move
  named P, R or L), `<score-interval>`
  `clock`, `ladder` (how often each size of interval occurs, down and up) and
  `contour` (each voice's line with its moves labelled, which seeks),
  `<score-scale>` `chroma` (a twelve-band pitch-class meter),
  `necklace` (the scale as a shape of beads) and `keyscape` (the key
  estimated for every window of the piece, after Craig Sapp) and
  `<score-rhythm>` `necklace`, `grid` (a step sequencer's view of the bar,
  which seeks) and `radar` (each attack by its place in the beat and the time
  to the next) — with a `mono` or `color` `theme` and a
  `height`; `.chord` also names the chord under the playhead in score mode.
  **Removed:** the lane interface and its API: `.selection`, `.analysis`,
  `selectRegion()`, `clearSelection()`, `selectNotes()`,
  `webscore:analysisselect`, and the `density`, `scheme`, `motion`, `window`
  and `alternates` attributes. The Elements render in a shadow root with the
  parts `frame`, `score-…-frame`, `score-…-palette` and `score-…-stage`.
- Score's Analyze tags take Play's pattern (DEC-112). **Changed:**
  `<score-chord-analysis>`, `<score-interval-analysis>`,
  `<score-scale-analysis>` and `<score-rhythm-analysis>` are `<score-chord>`,
  `<score-interval>`, `<score-scale>` and `<score-rhythm>`, and the reference pages
  move to the new routes, which the old ones redirect to. The classes, their
  `define…Element` functions and the graph boxes' plugin identifiers keep
  their names, so saved projects load unchanged.
- **Fixed:** `renderScoreToBuffer` schedules a long score a window ahead of
  the frame it has rendered instead of all at once, so voices not yet due are
  not processed from the first frame: Arabesque No. 1 renders in about a
  second instead of nearly a minute. The audio is the same.
- The UI Kit holds objects (DEC-110). **Deprecated:** eighteen
  `@webmusic/ui` entries that draw a component's interface rather than one
  object — `/analysis`, `/level-analyzer`, `/lfo`, `/macro`, `/meter`,
  `/minimap`, `/mixer`, `/note`, `/oscilloscope`, `/panel`, `/parameter`,
  `/playlist`, `/recorder`, `/spectrum-analyzer`,
  `/track-list`, `/transient-analyzer`, `/transport` and `/workbench`;
  `/status` and `/stage` stay, as what every object and component builds on
  (DEC-126, DEC-127). They
  stay exported and unchanged while the official Components compose them;
  the `@webmusic/ui` reference lists what replaces each. **Changed:** the
  documentation shows the objects of `/controls`, `/envelope`, `/eq`,
  `/timeline`, `/pitch` and `/harmony` in three families — Values, Drawn
  controls and Readouts — each in one canvas with its defaults and no State
  or Options strip, with Theming and Styling as guides of their own; the
  per-presenter pages and the Catalog are withdrawn, and their addresses
  lead to the new pages.
- Three more official components (DEC-108; DEC-111 keeps rendering a score
  as API, `renderScoreToBuffer`, rather than a component). **Added:** in Audio Play,
  `<audio-microphone>`, the microphone as a source a tool taps through its
  module's `output` port, which plays through no speaker by itself, and
  `<audio-panel>`, dials for the parameters of a player and of each insert on
  its chain; in Score Play, `<score-metronome>`, clicks on every beat with a
  typed or tapped tempo, which follows the Session where one lends its musical
  time. In
  Kernel, an optional `setTempo` on `MusicalTimeSource`, which a project
  runtime lends as its `updateTempo`, and a third argument to
  `createMusicalTimeSource`. In Bridge `/component`, the boxes `mic`,
  `metronome` and `audio-panel`, and the port binding `source`. A project that uses any of these is not read by
  `0.4.0`.
- Every layout of the note input is a box, and two followers take notes
  (DEC-107). **Added:** in Bridge `/component`, the official components
  `pads` and `chordpad` — `<score-note-input>` held to its grid and to its
  chord buttons, as `keys` is to its piano — each with a `notes` output and
  a published `velocity`; `pads` starts with all thirty cells mapped, a
  semitone apart from C2. A `notes` input on `pitch` and on `chords`, so
  what a `keys`, `pads` or `chordpad` box plays is shown, and the chord held
  is named, with no player between them. **Changed:** the module a note
  input hands to an Element's `inputModule` also has a `source` port, which
  publishes the notes held as a Score playback source; `pitch` and `chords`
  have one more inlet, follow their source while one is cabled and the notes
  cabled to them otherwise, and a `chords` box that follows notes is in
  `mode="live"` whatever its setting says. `ComponentPortBinding`'s note input may name
  `attributes`. A project that uses any of these is not read by `0.4.0`.
- A processor takes and sends messages of a graph, and two more sliders
  (DEC-109). **Added:** in Kernel, `messageInput` and `messageOutput` on a
  `ProcessorDefinition` — a message input `messages`, whose messages reach
  the implementation's `message` callback as `{selector, values}`, and a
  message output `reports` for what the processor hands to `setup.report`
  in that shape — with the curve functions exported from
  `/processor-worklet`; `ParameterWavetable.setTable` and its message
  `frames`, so a processor that makes a table shows the control what it
  plays; `SpanValue` (`webmusic.span`), two ends of a part of a range; and
  `origin` on `NumberValue`, where a slider's fill starts. In UI Kit
  `/controls`, `mountRangeSlider` with the style contract `range`, and
  `RangeState.origin`, which makes `mountSlider` fill from there to either
  side; `createFader`'s `paint` takes that origin. In Bridge `/component`,
  the control kind `range`. **Changed:** a `ModulationDepth`'s state has
  `origin` 0, so a depth shown as a slider fills from its middle. A project
  that uses any of these is not read by `0.4.0`.
- A matrix of modulation depths, and a module that asks its project for one
  more modulation (DEC-106). **Added:** in Kernel, `ModulationMatrix`
  (`webmusic.modulation-matrix`), a control of how far each of several
  control sources carries each of several parameters — a row for each
  source, a column for each parameter, a depth in each cell that is its
  modulation's own — and `MODULATION_ROUTES`, a capability with one command,
  `connect`, which `ModuleProjectRuntime` lends the modules of its project:
  what a module asks for is a modulation record of the project, connected
  with nothing rebuilt and saved like one that was cabled. A depth other
  than zero in an empty cell of a matrix asks for one. In UI Kit `/controls`,
  `mountModulationMatrix` with the style contract `modmatrix`: a bar from
  the middle of each cell, set by a drag sideways. In Bridge `/component`,
  the control kind `modmatrix`. A project that uses the module is not read
  by `0.4.0`.
- What a player draws is a control (DEC-105). **Added:** in Kernel, a curve
  as data — `CurvePoint`, `normalizeCurve`, `curveValueAt`, `sampleCurve`,
  `curveToList` and `curveFromList` — and `Curve` (`webmusic.curve`), the
  module that holds one and sends it on as a list; `ParameterPad`
  (`webmusic.parameter-pad`), a control of two parameters of a module beside
  it as one point, which may say they are a filter's cutoff and resonance;
  `ParameterWavetable` (`webmusic.parameter-wavetable`), a control of a table
  position shown as the wave there, over tables that are its own options; and
  a fifth `SessionLFO` waveform, `custom`, which plays a drawn `shape` and
  keeps a free oscillator's phase while it is redrawn. In UI Kit `/controls`,
  `mountCurve`, `mountPad` and `mountWavetable`, each with a style contract,
  drawing the reach of a modulation and the value now where their bindings
  give them. In Bridge `/component`, the control kinds `curve`, `pad` and
  `wavetable`, `padResponseTrace` for the filter response a pad draws, and a
  `shape` input on `webmusic.lfo` that takes a curve as the oscillator's
  cycle. **Changed:** `webmusic.lfo` has one more inlet, and its `waveform`
  parameter counts five choices. A project that uses any of these is not
  read by `0.4.0`.
- One parameter surface for every module (DEC-100). **Added:** an input for
  every parameter in Kernel's editor state, set by a message cord;
  `ParameterControl`, a dial, slider, number, toggle, menu, tabs or button
  that is a view of one parameter of a module beside it, with that
  parameter's range, unit and scale; `PublishedParameter` and `parameters` on
  `NestedComponent` and `PolyComponent`, so a component made of modules
  publishes parameters of its own; `ComponentManifest.params`, through which
  `scope`, `level`, `keys`, `player`, `track`, `mixer` and `rack` publish
  theirs; `ComponentHandle.params` and `projectManifest().parameters`, so a
  page turns a mounted component; parameter types — `integer`, `enum` with
  `choices`, `boolean` and `trigger`; a project's `bindings`, which drive a
  parameter from a control device, another parameter, a message output or an
  expression, applied by `ModuleProjectRuntime` with `updateBindings`,
  `bindingStates` and `control`; `ScriptModule` `parameters`, `messagetime`
  and `outletAt`, so a script has parameters and sends on the clock;
  `projectProcessorPlugin` and `processorSourceVersion`, so a project carries
  its own DSP as a definition and a worklet asset; and `createComponentWam`
  and `componentWamSource`, which make a component a Web Audio Module.
  **Changed:** `velocity` on `keys`, `volume` and `pan` on `player` and
  `track`, `trigger-level` on `scope` and `master-volume` on `mixer` are
  parameters, no longer settings — `settableAttributes` does not list them,
  and a value saved as a setting is where the parameter starts; a mounted
  component hands a plain key pressed inside it to its project's mappings
  and bindings. **Fixed:** `wamPlugin` read a WAM parameter's `exponent` of 1
  as logarithmic and refused a plugin whose parameter range starts at 0; a
  `ParameterControl` stayed disabled over a module that
  `ModuleProjectRuntime.addModule` added and that lists its parameters only
  once prepared; a `ScriptModule` disposed while its script was still loading
  reported that the script was stopped. **Added** beside them:
  `ModuleRegistry.refresh()`; `ExprValue.invalid`, set on an expression
  result that was not a number, which a binding does not write; and `onError`
  on `processorPlugin` and `projectProcessorPlugin`, told once when a
  processor stops on the audio thread, which a mounted component reports
  through its own `onError`. Also **fixed:** `projectManifest`,
  `ComponentHandle.params` and `createComponentWam` read only a project's
  top-level contexts, so a project whose modules sit in the context of its
  output bus — as an editor keeps them — had no ports and published no
  parameters; they read the project's own level, which reaches into every
  context no nested component owns. **Added** for devices: a mounted
  component hears the MIDI inputs itself when its project's bindings or
  mappings follow a MIDI device, through the access its MIDI modules share,
  so a controller bound in an editor drives the exported component in a page
  (`midiControls: false` leaves the events to the host;
  `projectFollowsMidi`, `listenToMidiControls` and `midiControlEvent` are the
  parts); a component as a Web Audio Module takes the controllers, bends,
  program changes and pressures its host sends as `wam-midi` into its
  bindings and mappings, and with `context` has the parameters published in
  that context; and a mapping may target the value a control module holds
  itself — `CONTROL_VALUE`, with `controlValueParameter` — so a device
  mapped onto a plain dial, slider, number box, toggle, menu or tabs moves it
  wherever the project runs, and so does one mapped onto a `ModulationDepth`
  (DEC-104), whose depth is no parameter either; `ModuleControl.ofParameter`
  marks the control that holds no value, a `ParameterControl`. **Fixed:** two copies of the processor kit in
  one AudioContext — a page and a plugin it hosts — each registered the
  processors they share, and the second registration threw on the audio
  thread; `defineProcessor` registers a name once and refuses only a
  different definition under it. A project that carries `bindings`, or saved
  parameters of an official component, is not read by `0.4.0`.
- A style contract for every display part, with rules and skins over it
  (DEC-101). **Added:** `STYLE_CONTRACTS` in the UI Kit's root entry and a
  static `styleContract` on each Score and Audio Element: the parts each
  renders, named `<presenter>-<role>`, the states each can be styled in, its
  own tokens with the chain each falls back through, and the properties a
  rule may set on each kind of part (`STYLE_PROPERTIES`). Seventeen more
  shared roles in `THEME_TOKENS`, for line width, radii, depth, fills, type,
  spacing and motion, each ending in the value drawn before. Style rules in
  a project — `layout.rules` for a theme, a box's `rules` in its config —
  which Bridge `/component` checks against the contracts, compiles to one
  zero-specificity selector each and adopts after every stylesheet of what a
  component holds, inside an Element's shadow root as well; a box's rule
  wins over the theme's and a page's selector over both, and
  `ComponentHandle.restyle` shows a changed style in place. A `skin` option
  on the knob, the fader and the slider, dial, toggle, button and message of
  `/controls`, with `createLayeredSkin` for a skin made of data: pictures, a
  film strip, a pointer that turns, a thumb that slides, a bar that fills,
  shapes and the value as text, scaled whole to the control's box; in a
  project, `layout.skins` by control kind and a box's `skin`. Pictures and
  fonts as project assets, named by ID in a layer, in a rule's
  `asset(<id>)` and in `layout.fonts`: only declared images and fonts are
  resolved, an SVG is only ever shown as an image, and a complete export
  carries their bytes. The packages ship no pictures, fonts or skins.
  **Changed:** every stylesheet of the packages has zero specificity, each
  selector inside `:where()`, so a page's rule that used to lose on
  specificity now applies and a presenter that holds another installs its
  stylesheet after it; a knob or a fader mounted with `stylesheet: false`
  needs `knobStyle` or `faderStyle` installed by its host; a `part`
  attribute carries the unique name beside the short token, so a selector
  for the whole attribute no longer matches; `ThemeTokenKind` has six more
  members; a setting's value that holds a backslash is not written; every
  border of the three packages reads `--wm-line-width`; and a waveform's
  default region takes a token and follows the colour scheme.
- Text and media in a component's presentation (DEC-102). **Added:**
  `layout.decorations` in a project: a text, a picture — still or animated —
  or a video placed beside the boxes of the modules, at a place and a size
  its author gives it. A decoration plays nothing and is no control; a
  picture or a video is a declared project asset; a video is muted, loops
  and has no controls. Bridge `/component` reads the list as untrusted input
  (`styleDecorations`), draws it in `mountComponent` and in an exported
  component, and gives each a part a rule may style — `component-text`,
  `component-picture`, `component-video` — with a decoration's own `rules`
  over the theme's. `withComponentDecoration` writes one, and
  `ComponentHandle.restyle` shows a changed list in place. `StyleAssetKind`
  gains `'video'`.
- A component fitted to the design it is placed in (DEC-103). **Added:** a
  rule's `display: none`, which takes any part of a presenter or an Element
  out, and `StyleProperty.values`; paint tokens for the oscilloscope's plot
  (`--wm-oscilloscope-trace`, `-trace-width`, `-grid`, `-axis`, `-cursor`),
  read where the canvas has them in effect and repainted when one changes;
  `layout.stage`, a stage its author sized, with `componentStage`,
  `withComponentStage` and a second argument to `componentFrame`; the `arc`
  layer of a layered skin; a `caption` option on `mountDial` and
  `mountModuleControl`, the part `dial-caption` and `controlCaption`; and
  `ModuleProjectRuntime.updateModuleLook`, which changes a box's rules, skin
  and style without rebuilding the graph. **Changed:**
  `withComponentDecoration` throws for a decoration that would not be shown,
  where it used to keep it undrawn; applying a style again writes only what
  changed. Also **added:** the same paint tokens for the spectrum
  analyzer's plot, with `--wm-spectrum-peak`; a height fit and a height
  token for the level and transient analyzers; and the contract of the
  Element that draws it for a component such as `part`. **Fixed:**
  `fitElementHeight` follows a row that goes or comes back inside what it
  measures, no longer takes an Element's own inline height off when it
  measures, and scales an Element larger than its box only when it still is
  a quarter of a second later — a sheet of music in a sized box could be
  scaled to a sliver; a live waveform is painted in its canvas's colour
  where a browser paints black for `currentColor`.
- What moves a parameter is shown, and an envelope is one curve (DEC-104).
  **Added:** `ParamHandle.meter()` and `ParamMeter`, a sample of a
  parameter's base and modulation for display; `ModuleControl.live()`; a
  `ParameterControl`'s `modulation` in its snapshot and its `live()`;
  `RangeState.modulation` and `RangeBinding.live()`, which a dial and a
  slider draw as the parts `knob-modulation`, `knob-modulated`,
  `fader-modulation` and `fader-modulated`, with their tokens, and
  `modulate()` on a knob's and a fader's handle; `follows` on a skin layer
  and `modulation` and `modulated` on a `SkinFrame`; `ParameterEnvelope`
  (`webmusic.parameter-envelope`) and the control kind `envelope` that
  draws it; `place`, `valueAt` and `format` on the envelope presenter's
  binding and its `fill` and `stylesheet: 'shared'` options;
  `run: 'free'` on `SessionLFO` and the `webmusic.lfo` module;
  `ParamMappingOptions.id`, `ParamMapping.id` and `ParamHandle.modulations`;
  `ModulationDepth` (`webmusic.modulation-depth`), a control of one
  modulation's depth, and `ModuleProjectRuntime.updateModulationDepth`; and
  `SessionLFO.shapeParam` with `SESSION_LFO_WAVEFORMS`, the LFO's waveform as
  an `enum` parameter named `waveform`. **Changed:** an LFO's `frequency`
  is declared logarithmic and shown from 0.01, so a control of it turns by
  ratio; an envelope's handles are ten pixels across on screen at any plot
  height, where they were a share of that height, a press within fourteen
  pixels of a handle takes it, and a press on the held level drags that
  level alone; and the envelope has a fourth handle, for the held level,
  at the end of the held line. Also **added:** `run: 'note'` and `gate()`
  on `SessionLFO`, and a `notes` input on a `webmusic.lfo` made with it;
  `ParamMappingOptions.source` and `ParamMapping.source`;
  `modulationEditOf`, `ModulationEditState` and `ModulationEdit`
  (`webmusic.modulation-edit`), a switch that chooses a modulation source;
  `ParameterControl.editedModulation` and `setDepth`, its `depth` message,
  and `depth` and `editing` in its snapshot's `modulation`; and
  `RangeState.modulation.depth` and `.editing` with `RangeBinding.setDepth`,
  by which a drag on a dial or a slider sets a modulation's depth.

## 0.4.0 (2026-12-01)

Published to npm for all five packages from `fc5b139`, tagged `v0.4.0`. It is
the first release after `0.2.0`: `0.3.0` was prepared and never published. The
[0.4.0 notes](.agents/release/0.4.0.md) summarize the upgrade and keep the
delivery record.

- A component shows all of itself in its box, and a seek handle is muted
  (DEC-099). **Changed:** the keyboard presenter and `<score-note-input>`
  show their whole range in the width they are given, with narrower keys and
  pads on a narrow host, instead of holding each to a least width and
  scrolling: `--wm-note-key-min-width` and `--wm-note-cell-min-width` default
  to `0px`, and setting one brings the scrolling viewport back. Rows of
  controls that scrolled sideways without a scrollbar now wrap onto another
  row — the signal inspectors' control rows, the recorder, the playlist bar,
  the desk's transport, the keyboard bar and the chord row — and a desk's
  strips narrow, with mute and solo stacking, before any is cut off; a narrow
  inspector is therefore taller, and the oscilloscope shows two rows of
  controls at its natural width. The transport's seek handle and volume
  handle fall back to `--wm-foreground-muted` instead of ink, so the handle
  reads apart from the play button it now sits against;
  `--wm-transport-thumb` still sets it. **Added:** `contain` in Kernel's
  `fitElementHeight` options, which shows all of an Element in a box too
  small for it by laying it out as large as it needs and scaling it down;
  Bridge's `fitComponentElement` applies it, to components with no declared
  fit as well, so a resized box no longer cuts a component off. A fit that
  names no `content` accounts for the frame an Element draws round the
  height it is given. `ComponentManifest.scrolls` marks the components that
  scroll their music inside their own frame: `roll`, `sheet`, `view`, `clip`
  and the four analysis lanes.
- A component draws no transport of its own, and strips run edge to edge
  (DEC-098). **Breaking:** `mountComponent` shows a project's presentation
  and nothing else — no transport bar, no 8-pixel gutter and no 320-pixel
  least width; `COMPONENT_FRAME` is `{rule, maxStageHeight, controlSize}` and
  `componentFrame` returns no `bar`. A mounted component sets
  `--wm-control-size` to 32 pixels under its theme, so its strips keep their
  height on a page with another root font size. The stage is the bounds of the placed
  boxes, so boxes placed edge to edge stay edge to edge and a box at the edge
  meets the frame. **Added:** the official component `playbar`, the graph's
  Session transport alone, for a component that is played by hand and holds
  no `player` or `track`; and `session="conduct"` on `<score-player>`, which
  makes a player with no score the transport of its Session at once.
  **Changed:** the UI Kit transport, `<score-player>`, `<audio-player>` and
  React `PlayerControls` have no inset round their controls and no gap
  between them by default: the play button meets the frame and the seek
  track. `--wm-transport-surface-padding`, `--wm-component-padding`,
  `--wm-transport-gap`, `--wm-control-gap`, the legacy aliases and the new
  `--wm-transport-time-padding` set them. `<audio-player>` is one control
  high unless `--wap-height` asks for more; React controls take
  `--wm-control-size`. A seek on a Session transport with no length does
  nothing instead of reporting an error.
- Fix the frame `mountComponent` draws. **Fixed:** the transport fills the
  32-pixel bar instead of sitting in it as a card of its own, whose controls
  hung over the first row of the stage; a control placed in a component —
  button, toggle, number box, matrix, multislider — lays out its own cells
  again instead of shrinking to nothing, as it had since Elements in a
  component were made blocks. Each cell of a mounted component now carries
  `data-kind` (`control`, `component` or `nested`).

- Keep objects out of the packages (DEC-097): what a graph places is a
  Headless class or an API function, saved as a module type and options by
  name. None of the earlier form was published. **Added:** Kernel `/message`
  — the functions `scale`, `select`, `route`, `trigger`, `pack`, `unpack`,
  `expr`, `random` and `print` with `functionModule`, the adapter that gives
  a function ports, and the classes `LoadBang`, `Metro`, `Delay`, `Pipe`,
  `Line`, `Counter`, `Gate`, `Switch`, `Button`, `Toggle`, `NumberValue`,
  `Choice`, `MessageBox`, `ValueList`, `Matrix`, `ControlSource`,
  `ControlRamp`, `TransportReadout`, `GamepadSource`, `HidSource`,
  `OscSource`, `OscSink` and `ScriptModule`, with `createMessagePlugins`;
  Kernel `/module` `GraphModule`, `modulePlugin`, `ModuleControl` with
  `moduleControlOf`, `NoteMaker`, `NestedComponent`, `PolyComponent`,
  `InletModule`, `OutletModule`, `VoiceNotes`, `PresetModule`, `NodesModule`,
  `ChannelPack`, `ChannelUnpack` and `createStructurePlugins`; Kernel
  `/sequence` `Sequencer` and `sequencerPlugin`; Score `SoundModule` — any
  `Sound` with a note input and an audio output — with `soundModulePlugin`,
  and `MIDI_MODULE_TYPES`; Audio `BufferModule`, `BufferPlayer`,
  `BufferRecorder`, `MicrophoneInput` and `createBufferPlugins`; Bridge
  `controlKindOf` and `WebMusicProjectPluginOptions`. **Changed:**
  `createWebMusicProjectPlugins(options?)` returns the whole standard set,
  the Bridge's own factories with the module types Kernel, Score and Audio
  register; `createMidiPlugins` registers `webmusic.midi-*` module types that
  read `channel`, `mpe` and `device` by name; Bridge `controlSize(kind,
  config)` takes a control kind and a module's options. **Renamed** (none of
  these was published): Bridge `mountObjectControl`, `ObjectControl` and
  `CONTROL_OBJECTS` are `mountModuleControl`, `ModuleControlView` and
  `CONTROL_KINDS`; `createComponentPlugins`' and `mountComponent`'s `objects`
  option is `modules`; Audio `createSamplerPlugins` is `createBufferPlugins`.
  **Removed** (never published): `@webmusic/kernel/objects` with
  `createObjectPlugins`, `objectPlugin`, `parseArgs`, `OBJECT_NAMES`,
  `OBJECT_INTERFACE`, `objectInterfaceOf` and every `webmusic.object.*`
  plugin ID, and argument text in `config.args`, which a restore registration
  now refuses with the reason.

- Let a note connection withdraw what its producer scheduled. **Added:**
  Kernel `NoteOutputPort.subscribe(listener, onDispose?)`, whose terminal
  callback runs after held notes are cancelled, so disposing an output
  releases its input connections; `NoteInputHandler.accept(event, producer?)`
  and the optional `disconnect(producer)`, called once when a connection is
  released; `createNoteSink`'s `epoch()` option, which stamps each attack with
  the Session's scheduling generation. **Changed:** `Sound.wavetable`'s
  `cancelScheduledNote` stops the exact voice without a release phase,
  including a voice whose note-off was already scheduled.

- Give every Score and Audio event its domain prefix and settle editing's
  open names before publication (DEC-096). **Renamed** (none of these was
  published): the Score editing views' `editpreview`, `editcommit` and
  `editerror` are `webscore:editpreview`, `webscore:editcommit` and
  `webscore:editerror`; `gridsettingschange` and `sheetsettingschange` are
  `webscore:gridsettingschange` and `webscore:sheetsettingschange`;
  `clipsettingschange` is `webaudio:clipsettingschange`. **Removed:** the
  `document-disposed` code of `ScoreDocumentApplicationError` and
  `AudioDocumentApplicationError`, which nothing raised. An exported
  component page now loads the `@webmusic/bridge` version that wrote it,
  where it named a fixed one.

- Keep editors out of the packages, add sequences, and let a component leave
  complete in one file (DEC-095). **Removed:** `@webmusic/ui/patch-editor`
  and `mountPatchEditor`; Kernel `createProjectEditorBinding` stays as plain
  state with `connect`, `disconnect` and `moveModule` commands. **Added:**
  Kernel `/sequence` — `Sequence` data with pure edits (`createSequence`,
  `parseSequence`, `insertEvents`, `removeEvents`, `updateEvents`,
  `shiftEvents`, `quantizeEvents`, `sliceSequence` and track functions),
  `SequenceDocument` with bounded history, and `SequencePlayer` with
  `createNoteSink` and `createMessageSink` over a borrowed transport and
  clock; the `seq` object (`webmusic.object.seq`), which plays a sequence
  saved in a project on its Session and lends its document through
  `sequenceDocumentOf`. Bridge `/component/global` is the `/component` API as
  the `WebMusicComponent` browser bundle with the five packages inside;
  `componentStandalonePageSource` and `componentStandaloneModuleSource` write
  one page or one module that carries it, the project, assets embedded with
  `componentAssetDataUri` and processors embedded through
  `embeddedProcessorPlugin`; `mountComponent` and `defineComponentElement`
  take `embedded`, asset URIs mapped to `data:` URIs read in their place, and
  `resolveComponentAsset` reads such an asset by its media type. The Bridge now builds from its own
  `tsup.config.mjs` and ships third-party notices for the bundle.

- Give an Element a host places one contract, and build and test the
  packages as one (DEC-094). Every Element that exposes `module` announces it
  with `webmusic:modulechange`, which Kernel `observeElementModule` follows,
  and Kernel `moduleOwner` finds the Element that owns a module;
  `<score-synth-panel>` announces its insert chain with
  `webscore:chainchange`; `<audio-view>.resolvedClip` is the clip it draws.
  `<audio-view>`, `<audio-clip-view>` and `<audio-live-view>` take
  `.inputModule`, as the other companions do, and the Bridge's `owner` port
  binding is removed. Score exports `SCORE_EFFECT_TYPES` and
  `RACK_PART_SOUNDS`, Audio `AUDIO_EFFECT_TYPES`. `ModuleProjectRuntime`
  takes `preload`, with Kernel `keepProjectSessionPreloaded` for a runtime
  without it. UI Kit `mountStatusOver` puts a status over a surface, and an
  empty `<score-player>` shows its transport, disabled, under it. Kernel
  `adoptHostRule` gives a tag a default style; the player and the Audio
  views use it in place of inline styles, so `<audio-view width>` is a
  default a page's rule overrides. `computeSpectrogram` takes `maxFrames`.
  The `rack` and `mixer` components take `inputs` (1–16), through the
  Bridge's `manifestFor` and a manifest's `portsFor`. `npm run
  build:packages` and `npm run check` share one lock for the checkout, and
  tests share one stand-in Web Audio graph in `test-support/`.

- Fix what building on the packages met in them (DEC-094 rules 22–27).
  `@webmusic/audio` imports each optional engine by its literal name, the
  four WASM decoders included, so a bundler includes an installed decoder
  and Vite leaves out a missing one without configuration; the realtime
  analyzer imports `pitchy` statically and measures pitch from its first
  frame. Every neutral fallback of a `--wm-` token is a `light-dark()` pair,
  so a surface follows a dark `color-scheme` with the text on it; a page
  that sets no `color-scheme` is unchanged. `<audio-clip-view>` paints its
  waveform in its token's colour, where its canvas kept black, and a
  playlist's current entry shows its number and duration in its ink.
  `@webmusic/ui` exports `THEME_TOKENS` and `themeToken`, which the Bridge
  passes on. Bridge `/component` adds `componentAssetRoles` and
  `isColorAttribute`; a box that inherits its style no longer shows a colour
  an attribute gives it.

- Relicense the source tree and its five packages from MIT to the Apache
  License 2.0, with the copyright notice in `NOTICE`. Versions already
  published under MIT keep that license. Contributions now require a
  `Signed-off-by` trailer under the Developer Certificate of Origin 1.1 (`DCO`).

- Place the packages' Components in a graph by their manifests (DEC-081).
  Bridge `/component` adds `ComponentManifest`, `OFFICIAL_COMPONENTS`,
  `projectManifest`, `migrateBufferViews` and manifest-based
  `createComponentElement`, `bindComponentElement` and `fitComponentElement`,
  which replace `createViewElement`, `configureViewElement`,
  `bindViewElement`, `fitViewElement`, `viewWidth`, `SurfaceKind`,
  `SURFACE_PLUGINS` and `surfaceKindOf`. Two components join the five view
  objects: `level` (`<audio-level-analyzer>`) and `clip`
  (`<audio-clip-view>` bound to a named buffer). A `buffer` no longer shows
  its samples; `mountComponent` moves a presented buffer into a `clip`.

- A component without its data still shows itself (DEC-082). Until data
  arrives, `<score-grid-view>`, `<score-sheet-view>` and `<score-view>` draw a
  blank score, `<audio-clip-view>` an empty clip, `<score-pitch-view>` its
  instrument with nothing sounding, the Score analyses an empty lane, and
  `<audio-meter>` and `<audio-live-view>` their display at rest, with the
  waiting indicator over them (a `waiting` part, the stage status, or UI Kit
  Workbench's feedback over its stage) instead of in their place. `.score`,
  `.clip` and `.snapshot` stay `undefined` meanwhile. A Score analysis bound
  through `.inputModule` now analyses that module's score.
- Nine more official components are placed in a graph by manifest: `sheet`,
  `view`, `pitch`, `chords`, `intervals`, `rhythm`, `degrees`, `transients`
  and `live`. `ComponentParameter` gains `choices` for word arguments.
- Players and desks are components in a graph (DEC-084): `player`
  (`<score-player>`), `track` (`<audio-player>`), `rack`
  (`<score-rack-control>`) and `mixer` (`<audio-mixer>`). A placed player
  borrows the graph's Session through the module context its box lends, so its
  transport and the graph's are one; a desk admits each of its four inputs as a
  numbered channel; a player's `source` cord carries its own module to a
  companion. Manifests gain `asset` and the `context` and `admit` port
  bindings; `<audio-mixer>`'s `module` gains `admit(module, port)`.
  `mountComponent` shows each Element as a block and binds it before showing it.
- A component in a graph takes its own settings (DEC-085): `attributes` and
  `style` in its module's config are written to its Element, in Studio and in
  an exported component. An attribute is written only when the Element
  observes it and neither the graph, a box argument nor the manifest's new
  `locked` list owns it; a custom property only under `--wm-` with a value
  that loads nothing. `@webmusic/bridge/component` gains `componentSettings`,
  `settableAttributes`, `withComponentSetting`, `isStyleSetting` and
  `GRAPH_ATTRIBUTES`.
- A `roll` or `sheet` in a graph edits the score its source plays (DEC-086):
  with its `editable` setting on, its box is lent one document made from the
  score of the box its `source` cord comes from, which that box then plays.
  A `ScorePlayer` that follows a Session now applies a document revision
  instead of throwing: its member pauses the Session, which keeps its
  position and schedules the edited timeline from there. `ScorePlayer` gains
  `setSessionRequests`; `ComponentManifest` gains `edits`; `ComponentSurfaces`
  gains `document`. `<score-grid-view>` and `<score-sheet-view>` with a
  `height` attribute keep their toolbar in place and scroll in their viewport.
- A score edited in a graph is saved with the box that plays it (DEC-087):
  the box's exported config holds the Score's JSON, gzipped as base64 text,
  under `document`, and a `score` object or `player` made from such a config
  plays it. The asset is never written. A document now lasts as long as its
  box, not as long as the surfaces. `@webmusic/bridge/component` gains
  `encodeScore`, `decodeScore`, `canSaveScores`, `SAVED_SCORE_FORMAT` and
  `SAVED_SCORE_ENCODING`; `ComponentSurfaces` gains `withDocument`, `revive`,
  `revert`, `forget`, `enter`, `documentState`, `subscribe` and `settled`;
  `ComponentHandle` gains `save()`. Loading a project with a saved score
  needs `DecompressionStream`.
- Every display part answers to shared roles, and a component has a theme
  (DEC-088). A project's `layout.style` holds custom properties for the whole
  presentation; `mountComponent` writes those under `--wm-` whose values load
  nothing on its root, or at `:host` of a defined element, and an interface
  object's `style` on its box. `@webmusic/bridge/component` gains
  `THEME_TOKENS`, `componentTheme`, `withComponentTheme`, `styleSettings`,
  `styleDeclarations` and `applyComponentStyle`. Tokens that ended in a
  literal now pass a shared role first: errors `--wm-danger`, scrims the new
  `--wm-scrim`, a clip's playhead `--wm-playhead`, sounding notes in the grid
  and the sheet `--wm-accent`, range thumbs `--wm-foreground`, tracks and
  subtle surfaces `--wm-surface-muted`, grid lines `--wm-border`, secondary
  marks `--wm-foreground-muted`. Defaults are unchanged; a page that sets
  those roles now restyles these parts too.
- Whose style is shown is chosen (DEC-090): a box with `styling: 'inherit'`
  in its config sets its own style aside for its component's theme, and a
  component mounted with `styling: 'inherit'`, or defined and given
  `styling="inherit"`, sets its theme and its boxes' styles aside for those
  of what holds it. `@webmusic/bridge/component` gains `styleSource`,
  `withStyleSource`, `ownStyle` and `StyleSource`; `ComponentHandle` gains
  `setStyling`. The default, `own`, is unchanged.
- `keepComponentSessionPreloaded` asks again while a member's document is
  still being applied, instead of reporting it: a player whose score a view
  edits no longer logs a failed preload when the graph is built (DEC-091).
- An app is designed as a web page (DEC-092). A project's `layout.page`
  holds a host's own tree of where its modules sit, kept by Kernel as plain
  data. `mountComponent` gains `place`: given, it draws no frame, transport
  or stage, puts each shown box's Element in the element the host returns
  for its record, and writes the theme on the host.
- Two more: `recorder` (`<score-recorder>`, recording the notes cabled to it)
  and `panel` (`<score-synth-panel>`, editing the player its cord comes from).
  `mountComponent` now preloads the Session it owns as members join (DEC-069),
  so a placed player's parameters exist before the first play;
  `keepComponentSessionPreloaded` does the same for a host with its own runtime.
- The last three: `wave` (`<audio-view>`, a named buffer's waveform), `take`
  (`<audio-recorder>`, each take written to a named buffer) and `playlist`
  (`<audio-playlist>`, its asset entries queued through the `track` cabled to
  it). `track` gains a `source` output. Manifests gain the `player` binding,
  `scope`, the `entries` asset kind and buffer uses `'clip'` and `'take'`.
  `<audio-playlist>` in a lent scope that is not a player's plays into that
  scope's destination on its AudioContext. `<audio-view>` draws an empty
  waveform under the waiting indicator until its audio arrives (DEC-082).
  `mountComponent` gives a component's natural width to its box, which the
  Element fills.
- An app holds the user's own components as it holds official ones (DEC-093).
  Bridge `/component` adds `componentPorts`, which reads the ports of an
  official component and of one made of objects alike.
- A component made of objects meets the same contract as an official one
  (DEC-089). Kernel adds the edge objects `inlet.note`, `outlet.note`,
  `inlet.source` and `outlet.source`, `SourceRelay` and `sourceOrigin`, and the
  project instance members `sourceOutput` and `connectSource`; the runtime
  carries a source cord through them. Bridge adds `componentContents`, and
  `mountComponent` shows a nested component set to show its contents as a
  framed cell, its official components included. The declarations are placed:
  `effect`, `audio-effect` and `part` (in a desk of its own, through a
  manifest's `container`). `eq` takes an `effects` list and plays it before
  its EQ; manifests gain list parameters and `configure`.
- `wave` follows the `track` cabled to it (its playhead, and its audio when it
  names no buffer) and draws a spectrogram the host computes. `eq` places
  `<score-synth-panel>` in insert mode with its EQ section. Manifests gain the
  `owner` and `insert` port bindings and `spectrogram`.

- A box sizes what it holds (DEC-080). UI Kit controls accept `fill` and take
  their host's whole size; `mountSlider` accepts `orientation: 'auto'`;
  `createKnob` accepts `gesture: 'drag'` and `dragDistance`, and `mountDial`
  now turns by dragging up or down instead of by the pointer's angle. The
  Bridge adds `controlSize`, `viewWidth` and `fitViewElement`;
  `mountObjectControl` fills its host, and `mountComponent` gives an unsized
  control its natural size (it was a 160 × 60 cell) and makes a view in a
  resized box as tall as the box.

- Watch, script, extend and export components (DEC-078). `ModuleProjectRuntime`
  adds `observe` (each message and note before it crosses a cord) and
  `probeSignal`; message clocks can `hold`, `resume` and `step`, and
  `MessageDebugger` sets trace and break watchpoints. Editor cords carry
  `recordId`. Kernel `/objects` adds `ScriptSandbox` and the `js` object, and
  `/module` adds `wamPlugin` for Web Audio Modules 2.0. The Bridge gains
  `@webmusic/bridge/component` (optional peer `@webmusic/ui`):
  `createComponentPlugins`, the view objects `webmusic.surface.*`,
  `mountObjectControl`, `resolveComponentAsset`, `mountComponent`,
  `defineComponentElement` and the export generators `componentModuleSource`,
  `componentPageSource` and `componentResources`.

- Add musical time, devices, voices, buffers and channels to components
  (DEC-077). Projects may carry a Session `tempo`; objects read bars, beats and
  ticks through `MUSICAL_TIME`, and `metro` and `makenote` accept note values
  such as `4n` and `8nt`; a note-value `metro` locks to the beat. Kernel adds `VoiceAllocator`,
  `poly` and `voice`, `multichannelPlugin` with `mc.pack` and `mc.unpack`, an
  OSC codec with `oscin` and `oscout`, `transport`, `makenote`, `gamepad`, `hid`
  and, in `/processor-worklet`, `createSpectralFrame`, `createFFT` and
  `hannWindow`. Score adds MPE pitch, pressure and sysex input, `MidiClockSource`,
  `MidiClockSink`, `MidiMessageSink` and MIDI device objects (`createMidiPlugins`,
  `MidiAccessSource`). Audio adds `SharedBuffers` with the `buffer`, `groove`,
  `record` and `adc` objects (`createSamplerPlugins`) and
  `renderAudioClipEditor`. Message text made of one unquoted word is now that
  selector (`stop`), not `symbol stop`.

- Nest components and organize them (DEC-076): a `component` object owns a
  child context reached through `inlet`, `outlet`, `inlet~` and `outlet~`;
  project layouts gain presentation positions, comments and groups, and
  projects control mappings. Kernel adds `PresetBank`, `ControlMappings` and
  the `preset` and `nodes` objects, Score `MidiControlSource`, and UI Kit
  `mountPresetGrid`, `mountNodes` and `mountMappingOverlay`.
- Add messages, objects and controls (DEC-075). Kernel gains a sixth port
  family, `message`: typed atoms with an optional logical time, delivered
  synchronously and depth first, with message clocks for timed events and
  message cords to parameters. The new `/objects` entry ships Max-style objects
  as project plugins — `metro`, `delay`, `pipe`, `line`, `loadbang`, `counter`,
  `select`, `route`, `gate`, `switch`, `trigger`, `pack`, `unpack`, `expr`,
  `scale`, `random`, `print`, `sig`, `ramp` and ten interface objects — and
  project module instances may now implement `activate()`, called once their
  graph commits. UI Kit gains `/controls`: `mountButton`, `mountToggle`,
  `mountNumber`, `mountSlider`, `mountDial`, `mountMessage`, `mountMenu`,
  `mountTabs`, `mountMultislider` and `mountMatrix`. The kit's fader and knob
  take an optional `formatValue`.
- Add the Kernel `/processor` and `/processor-worklet` entries for authored
  DSP: shared processor definitions, per-context `AudioWorklet` preparation and
  an audio-thread authoring kit. `createProcessorModule` exposes a prepared
  processor as typed audio ports and a parameter surface, and
  `processorEffect` uses it as an insert in any effect chain, live or offline.
  Processors with note input play notes on their exact sample, follow their
  Session through seek, pause and loop, and can read its position.
  `createProcessorInstrument` plays one directly on the audio clock, and
  Score's `Sound.processor` makes it an instrument for any player or Rack
  channel. A reference polyphonic processor in the documentation source shows
  how to write one. `processorPlugin` saves and restores processors in module
  projects; a processor that cannot be loaded stays an unresolved record
  instead of failing the restore, and a plugin factory can now report any
  module unavailable with `ProjectModuleUnavailableError`. A new "Write a
  processor" guide walks through authoring one, and Score's `Effect.from`
  lets a Kernel effect recipe such as `processorEffect` go wherever Score takes
  an `Effect`. Processors can run WebAssembly compiled during preparation and,
  on cross-origin isolated pages, stream to the main thread through a shared
  ring; `processorCapabilities()` reports what the page allows.
- Prepare the shared `0.3.0` modular release for Kernel, UI Kit, Score, Audio
  and Bridge. Internal package ranges now require `^0.3.0`; published `0.2.0`
  foundations do not contain the new module, Session and patch-editor entries.
- Add opt-in nested player/Rack composition, stable effect chains, shared
  parameter surfaces, occurrence-owned note input, full amplitude envelopes,
  native modulation and Session-relative automation.
- Add versioned project save/restore, missing-plugin recovery and an accessible
  audio/CV patch editor, while applications retain storage and undo ownership.
- Repair advancing-clock automation, borrowed-group mixer gain, pending LFO
  target replacement, post-edit parameter notifications, project serialization
  limits, meter selector lifetimes and editor/demo recovery. See the
  [0.3.0 migration guide](.agents/release/0.3.0.md) for adoption and release gates.
- Preserve manual automation takeover in saved project notifications, bound
  completed envelope history, and handle clock advancement and reentrant
  player/Rack/mixer preparation. Explicit attached LFO starts prepare lazy
  instruments. CommonJS entries share Audio model and UI presenter identity;
  older editor completions preserve newer command selections.

- Guard initial automation attachment against reentrant pause/stop/seek and
  mixer preparation against a nested owner replacing its channel.
- Replace unresolved public resources with original MIT-licensed study media,
  with reproducibility and license checks in source and site builds.
- Render the documentation site in its own page shell instead of Starlight:
  section tabs, a section navigation, a contents column, a search dialog and
  monochrome code frames, light only (DEC-070). Content and URLs are unchanged;
  Starlight, Expressive Code and their PostCSS override leave the tree.
- Give `Effect.distortion` live `drive`, `wet` and `dry` parameters and
  `Effect.bitcrusher` live `wet` and `dry` (`<score-effect drive>` included);
  defaults keep the previous sound. A single `<score-effect>` or `<audio-effect>`
  titles its panel by its type. `SectionPanelHandle.describe()` gives a section
  a description for assistive technology only, which `<score-synth-panel>` now
  uses instead of visible notes. The transport's surface seek draws the square
  thumb, and `<score-player>`'s time readout uses the mono face of
  `<audio-player>`.
- Keep inherited Audio module leaves from rewriting their provider's Session
  rate and loop. A provider's new destination re-routes Audio leaves and desk
  masters in place, preserving engines, Session membership and channel mixes.
  `<audio-player>.effect` no longer throws while its owned player drives a
  borrowed mix. Module-mode command failures and every failed preparation or
  activation attempt reach `webaudio:error`.
- Expose recovered Session participant readiness after a failed preparation is
  retried, recreate a disposed shared parameter macro on demand, and share one
  module-discovery observer per document or shadow root. Kernel adds
  `moduleScopeChange()`, `sameModuleScope()` and `routeModuleOutput()` for
  domain adapters.
- Demo asset checks pin the WAV the reviewed MP3 was encoded from. `--write`
  refreshes inventories without re-encoding while that WAV is unchanged and
  never installs unreviewed encoder output.

### Earlier source preparation

The following entries retain earlier source-integration work. They are not a
registry inventory or a claim that those changes remain unpublished.

- Bring every Web Component in line with the visual design (DEC-059). Recorder,
  playlist, mixer and analyzer controls are one row of SVG icon buttons (names
  in `aria-label`/`title`, pressed inverts ink) instead of glyph or text
  buttons; the oscilloscope trigger edge is a segmented group instead of a
  native select; scrolling regions hide their scrollbars; hint, empty and
  progress prose is visually hidden (errors stay visible); envelope, EQ and LFO
  plots draw on the component surface instead of an inverse box; colour
  fallbacks have dark-scheme pairs. New tokens `--wm-recording` and
  `--wm-playlist-active-foreground`; the note surface's start overlay is
  replaced by a keyboard icon button. Interaction: envelope/EQ drags and
  analyzer probes apply once per frame, `<audio-view>` scrub paints in the same
  frame, zoom keeps its anchor and seek drags seek once per frame, and the
  Score analysis lanes zoom proportionally with Safari pinch support.
- Add `<audio-clip-view>`, a waveform clip editor modeled on audio editors
  such as Adobe Audition: an icon toolbar, a time ruler with markers, channel
  lanes with segment boundaries, draggable fade handles and gain lines, gain
  envelopes, a gain HUD, zero-crossing and time-grid snap, zoom and keyboard
  editing over a borrowed `.editor`. Range amplify, fades (linear, logarithmic,
  cosine) and silence are non-destructive; normalize, reverse, invert and DC
  removal are range processors (`createAudioRangeProcessor` now accepts
  `invert` and `remove-dc`, listed by `AUDIO_RANGE_PROCESSOR_KINDS`). Adds the
  `set-annotations` operation, stateless edit builders in `/view` and
  `AudioClipEditor.processorDescriptors`. **Breaking:** `<audio-view>` is
  read-only — `editable` and its `webaudio:edit*` events are removed, and
  `mountWaveformEditor` is replaced by `mountAudioClip` in `/view/render`.
- Add a document beat grid and a Kernel tempo clock. `@webmusic/kernel/transport`
  gains `TempoGrid` (`createTempoGrid`, `tempoGridPosition`, `snapToTempoGrid`,
  `tempoGridJump`, `tempoGridLines`, `tempoGridMapping`, `tapTempo`) and the
  read-only `TempoClock` (`beatAt`, `nextGridTime`, `timeAtBeat`). Audio
  sequences may carry `beatGrid`, changed by the new `set-beat-grid` operation;
  `AudioPlayer` exposes `tempoGrid` and `tempoClock`, and applies grid- or
  marker-only revisions without pausing. `<audio-clip-view>` adds the `grid`
  feature, the `grid`, `quantize` and `grid-edit` attributes, `beat`/`bar` snap,
  a Grid Edit toolbar (downbeat, BPM, tap, nudge, stretch, ×2/×½, meter, drag),
  quantized ruler seeks and PageUp/PageDown beat jump. The grid subdivides beats
  down to 1/32 as you zoom in; the snap button toggles `snap="grid"` (the finest
  drawn line); the view opens at eight bars or ten seconds instead of the whole
  clip; and zooming repaints once per frame from cached peak bins, with a
  trackpad pinch following the fingers one to one (Safari gestures included).
- Smooth zoom in `<score-grid-view>` and `<score-sheet-view>`. The grid zooms
  in proportion to wheel and pinch deltas, once per frame at the anchored
  scroll position, and reports the zoom when the gesture settles (it used to
  multiply by 1.25 per event). The sheet gains Ctrl/Cmd+wheel and pinch zoom;
  page layout no longer re-engraves to zoom (CSS `zoom` over the engraved
  pages, previewed as a transform while pinching), and flow layout re-breaks
  once a zoom settles.
- Rebuild `<score-sheet-view>` on WebMusic's own engraver: justified systems
  on A4 pages (`layout="page"`) or in a column (`layout="flow"`), `zoom`, and
  player following like the other Views. With a borrowed `.editor` and
  `editable` it edits like a notation program — select notes and rests, move
  pitches (semitone, octave, diatonic, drag), note input mode, durations, dots,
  ties, accidentals and delete-to-rest — through the new `set-pitches`,
  `notes-to-rests`, `tie-notes` and `write-notation` operations. Its renderer
  is `mountScoreSheet` in `/view/render`. **Breaking:** OpenSheetMusicDisplay
  is removed — `renderOSMDStaffVisualizer`, `OSMDStaffOptions`, the React
  `StaffView` `osmd` prop, the element's `OpenSheetMusicDisplay`/`osmd`
  properties and the optional peer.
- Add document-owned editing for Score and Audio as part of View: operations
  and contracts in `/view`, `ScoreEditor`/`AudioClipEditor` in
  `/view/headless` with `loadScoreEditor`/`loadAudioClipEditor`, editors lent
  to players and views through `.editor`, and Audio sequence rendering/WAV
  export in `/play`; revisioned editors with atomic
  commands and bounded undo/redo; playback that pauses and reports the applied document revision;
  note editing on the new `<score-grid-view>` piano-roll grid and waveform
  editing on `<audio-clip-view>`; local Audio processing and WAV export. The
  [editing migration guide](.agents/release/EDITING-MIGRATION.md) covers upgrades
  from 0.2.0; no editing release is published.
- Write Score JSON schema v0.2 with `NoteData.velocityOverride`; v0.1 and
  unmarked input remain readable. Audio source-change details are now a
  `kind`-discriminated union that can describe an edited sequence.
- Add browser-only Kernel `observeElementSource`, which resolves a borrowed
  source from an explicit object or a selected element's public property with a
  consumer-supplied type guard; `<score-player>`, `<score-view>`,
  `<score-grid-view>`, `<audio-player>` and `<audio-view>` use it to find their editor.
- Add `<score-grid-view>`, a DAW-style piano-roll grid with piano keys, a bar
  ruler, snap lines and an optional velocity lane. With a borrowed `.editor`
  and `editable`, a toolbar offers select/draw tools, snap, the velocity lane,
  zoom, delete and undo/redo; `tools` chooses which features exist. Its
  renderer is `mountScoreGrid` in `/view/render`. `<score-view>` is read-only:
  it draws a borrowed editor's content but has no `editable`. Score staff
  editing (`createStaffViewEditing`, `mountStaffEditor`) is removed.
- Limit `<score-view>` to `piano-roll`, `staff` and `waterfall`, removing the
  `map` and `thumbnail` types with `for-part`, `cells`, `webscore:seek` and
  `ScoreViewSeekDetail`; draw score annotations only on the staff, so
  `showAnnotations` is now a staff-only option. Headless `createScoreMapView`,
  the UI timeline and the thumbnail renderer remain available.
- Reject non-finite `ScorePlayer` and `AudioPlayer` seeks with `RangeError`;
  resolve `<audio-view player>` to exactly one observed target like the other
  player companions; pad odd-sized WAV `data` chunks; share one Core per format
  across Audio CommonJS entries.
- Integrate Audio and the Score–Audio Bridge into the main source tree, with
  documentation and package checks for all five library packages. This source
  merge does not publish the two additional npm packages.
- Add Audio and Bridge documentation demos. Their initially imported Arabesque
  and SoundFont resources were later replaced or removed; the current public
  asset inventory records the original study and its license.
- Preserve untimed Element note activity and post-render OSMD cancellation;
  avoid replaying the engraving cursor for every forward playback frame.
- Coalesce reentrant Timeline, Status and Minimap text refreshes, and release
  subscriptions returned after a presenter is replaced.

- Add typed text and formatting hooks for application-owned presentation tools,
  with explicit refresh methods and stable controls. Translation, language state
  and change subscriptions remain outside WebMusic.
- Keep borrowed React views responsive to active-note updates when an external
  playback source has no nominal time, including renderers with time support.
- Allow a minimal play/pause Transport binding and mode-specific Meter readers
  without placeholder progress, seek, subscription or spectrum methods.
- Allow React StaffView, PianoRollView and WaterfallView to render an explicit
  Score or borrow a playback source without creating a Player. ScoreViewElement
  accepts a direct playback property alongside its existing selector binding.
- Expose generation-aware presentation readiness and failures through React
  onStateChange and ScoreViewElement renderState / webscore:renderstatechange.
- Complete Mixer, Macro, MacroRack and Recorder cleanup when a subscription,
  child disposer or error callback fails, including reentrant replacement.
- Mark local documentation context as an unreleased development snapshot while
  retaining verified-release checks for publication and release Skill lookups.
- Prepare the first public source and npm release for `@webmusic/kernel`,
  `@webmusic/ui` and `@webmusic/score`.
- Include contributor, security, development and release guidance in the public
  source tree without requiring ignored local agent settings.
- Harden package-consumer, dependency, asset-license and documentation checks
  used during release preparation.
- Preserve Score model identity across CommonJS subpaths and repair strict
  TypeScript consumption of the Element and browser-global entries.
- Include complete bundled dependency notices and font licensing. The original
  Study music and oscillator synthesis remain available for verified demos.
- Upgrade the documentation and test toolchain, add Node 22.22.3/24 CI and
  reject missing or stale package output before packing.
- Adopt Astro's ESLint 3 plugin with ESLint 10 and its supported development
  Node versions, retaining project diagnostics through `astro check`.
- Adopt ESLint 10's JavaScript rules with scoped compatibility exceptions for
  retained release sources; preserve original errors in Agent Toolkit helpers.
- Keep Agent Toolkit release verification stable across development dependency
  updates while retaining runtime source and package contract checks.
- Resolve optional SoundFont and OSMD dependencies in browser production
  builds; require the supported Spessa 4.x API and remove obsolete SoundFont
  inspection documentation.
- Export playback tempos as valid MusicXML sound elements, preserving measure
  timing and preventing OSMD sheet engraving from failing on spanning slurs.
- Track ancestor and alternate tsup configurations when checking package
  freshness before packing.
- Generate production-site notices from bundled modules, styles and embedded
  dependencies, with per-file notice references and integrity checks.
- Retain local documentation search with a built article index and keyboard
  navigation, replacing the Pagefind browser runtime.
- Remove the unused local font and static license copies; keep asset provenance
  in source configuration and embed original-resource licenses in downloads.
- Run quality checks and a documentation build on every branch push and pull
  request; deploy GitHub Pages only from a successful explicit manual dispatch
  on official `main` with `deploy_pages` selected. Deployment permissions remain
  limited to the deploy job.

A versioned heading records a release whose registry publication was
verified. Follow the [publishing procedure](CONTRIBUTING.md#releasing) to verify
release identity before adding one.
