# Changelog

User-facing changes are recorded here. An Unreleased entry describes repository
work and does not establish npm publication, a release tag or a deployment.

## Unreleased

Repository work towards `0.5.0`; the [0.5.0 preparation notes](.agents/release/0.5.0.md)
say what a host upgrading from `0.4.0` has to know.

### All packages

**Added:**

- Three pages of the documentation: the architecture, a way from a task to a
  class and its import, and every optional library.
- A style contract for every part a package draws: its name, the states it can
  be styled in, its tokens and the properties a rule may set. Each Element has
  it as a static `styleContract`.
- The token `--wm-line-width`, the width of frames, dividers and fields.

**Changed:**

- The examples name the version in the address of a CDN bundle. A page with an
  address of its own that names none gets this release when it is published.
- A `part` attribute names `<presenter>-<role>` beside the short name.
- A page's rule wins over the stylesheet of any object or Element: their
  selectors are in `:where()`.
- Some components take another height where a page gives them none, some
  controls have another role or name, and some parts select another element; the
  [notes](.agents/release/0.5.0.md) list them.
- Kernel's source moved to `packages/kernel` and Bridge's to `packages/bridge`,
  beside the other three, and `repository.directory` of each manifest names the
  folder. Package names, entries and contents are the same.
- The reference has a page for each entry of Kernel and Bridge and for the main
  Headless classes of Kernel. The UI Kit is shown as objects in four families,
  with a row for every value and type it exports.
- A bundle that registers one Element carries only what that Element needs:
  minified, about 145 KB for `<score-note-input>`, which was 595, and 410 for
  `<score-grid>`, which was 1,020. Others are larger than they were, as that of
  `<audio-player>`, which was 325 KB and is about 470.
- With forced colours, controls, faders, plots, playheads, keys and displays take
  the system's colours, so what is chosen and how far a value runs can be seen.
- The outline of the focus is one line in every object and every view.
  `--wm-focus` is its colour, and `--wm-focus-ring` replaces it whole.
- The Agent Toolkit compares the source with the published `0.4.0`. A copy of
  the `webmusic` skill has to be updated together with its context.

**Fixed:**

- The script-tag bundles that hold the music font, Bridge's `component.global.js`
  and Score's `/view/auto`, carry its license, the SIL Open Font License.
- The CommonJS source maps of Kernel, UI Kit, Score and Audio no longer name
  directories of the machine that built them.
- What is chosen while a start still waits goes into that start: a seek, a rate or
  a loop given while the sound was prepared was late or lost.
- `play()` at the end of a piece starts it over in every player, desk and Session.
- One failure is one error event. A source that cannot be played was told two to
  five times.
- A drag belongs to the finger or the mouse button that began it, and is given up
  when its control is disabled or leaves the page.
- Elements of several script-tag bundles on one page work together: a view, an
  analysis or an effect of one finds the player of another.
- On a page written from right to left, scores, recordings, keyboards and plots
  still run from left to right, open at their start and are pressed where they are
  drawn. The toolbars and the text around them follow the page.

### Kernel

**Added:**

- Building blocks for a sound of your own, each with parameters that panels and
  modulation reach: `Oscillator`, `Noise` and `SampleSource` in `/source`; ten
  signal operations in `/signal`; `Filter` and `DelayLine` in `/filter`;
  `Compressor`, `Limiter` and `NoiseGate` in `/dynamics`; `Gain`, `Panner`,
  `CrossFade`, `Channel` and `Bus` in `/channel`; `AmplitudeEnvelope` in
  `/modulation`; and `connectAudio()` in `/block`.
- A choice of who makes them: `nativeBlocks` in `/block`, or `toneBlocks(Tone)`
  in `/tone`, which also turns any effect of Tone.js into a recipe with
  parameters. No package imports Tone.js.
- `ParamHandle.rampTo(value, seconds)`.
- The entries `/port`, `/parameter`, `/modulation` and `/project`, four parts of
  `/module`, which still exports them.
- The entries `/drivers` (`bindValue`, `bindPointer`, `bindScroll`,
  `bindOrientation`) and `/react` (`useSessionSnapshot`, `useModulePorts`, with
  React as an optional peer).
- An input for every parameter of a module, set by a message cord, and the
  parameter types `integer`, `enum` with `choices`, `boolean` and `trigger`.
- `ParameterControl`, a view of one parameter of a module beside it, as a dial,
  slider, number, toggle, menu, list, tabs or button. `ParameterPad` sets two
  parameters with one point and has an output `press`, `ParameterEnvelope` sets
  the stages of an envelope, and `ParameterWavetable` a place in a table, which
  `setTable` replaces.
- `PublishedParameter`, and `parameters` on `NestedComponent` and
  `PolyComponent`: a component made of modules publishes parameters of its own,
  and values its modules compute (`publishedValueOf`).
- A project's `bindings`: a control device, a parameter, a message or an
  expression drives a parameter. `ModuleProjectRuntime` runs them and has
  `updateBindings`, `bindingStates` and `control`.
- `CONTROL_VALUE` with `controlValueParameter`: a mapping may move the value a
  control module holds itself.
- `Matrix` takes `cells` with a value for each cell by row, and has
  `setCells(cells, {silent, time})`.
- `ModuleProjectRuntime.update(project, {from})`, which takes an edited project
  over while it plays, whole or not at all. Only what the edit changed is made
  again, and the rest keeps its state, its voices and the Session.
  `updateAutomation`, `updateModuleLook` and `updateModulationDepth` change one
  thing each.
- `PROJECT_AUTOMATION` and `MODULATION_ROUTES`, through which a module reads and
  edits its project's automation, and asks for a modulation.
- What moves a parameter: `ParamHandle.meter()`, `ParamHandle.modulations`,
  `ParamMapping.id`, `ParamMapping.source` and `ModuleControl.live()`; and the
  controls that set it, `ModulationDepth`, `ModulationEdit` and
  `ModulationMatrix`.
- `parameterGroupsOf`, `watchParameterGroups`, `panelParameterOf` and
  `formatPanelValue`, a module's parameters as a panel shows them.
- `SessionLFO` runs freely or from each note (`run`, `gate()`), plays a drawn
  shape (`custom`) and has its waveform as a parameter (`shapeParam`,
  `SESSION_LFO_WAVEFORMS`).
- `Curve` with `normalizeCurve`, `curveValueAt`, `sampleCurve`, `curveToList`
  and `curveFromList`; `SpanValue`, the two ends of a range; `origin` on
  `NumberValue`, where its slider fills from; `list` as a `control` of `Choice`.
- `ScriptModule` has `parameters` and `buffers`, takes notes in
  `noteEvent(event)`, reads `messagetime` and sends on the clock with
  `outletAt`.
- `projectProcessorPlugin` with `processorSourceVersion`: a project carries its
  own DSP as a definition and a worklet asset. A processor takes and sends
  messages (`messageInput`, `messageOutput`), and `onError` hears when one
  stops, as a mounted component does.
- `Drawing`: code that draws in a Worker with the Session's time, hears presses
  in `pointer(event)` and notes in `noteEvent(event)`, shares a recording's
  analysis in `frame.timeline`, and is read back with `read()`.
- `Plot`, a list of numbers drawn; `TextField`, a text a person types, pastes or
  opens from a file; and `createFigureGeometry`, shapes that code can compute
  with.
- `TempoMap`, and `anchor`, `changes` and `follows` in a project's
  `session.tempo`: a downbeat and tempo changes, which every beat, bar and note
  value follows. `MusicalTimeSource` has `map()` and `setTempo`, and `tempo()`
  and `barsBeatsTicks()` answer for the place where the Session is.
  `nextTempoPlace` says where playback next comes to another tempo or meter.
- `SessionControl`: the Session's commands, bars, beats and loops as messages,
  with `tempo`, `playing` and `rate` as parameters. `rate` is 0.25 to 4 times
  the written speed.
- `Quantizer`, `TimingJudge`, `KeySource` and `LatencyCheck`, with
  `judgeTiming`, `timingGrade`, `gridSeconds`, `GridWait` and
  `sessionPosition`; and `InputClock` with `inputClockFor`, `readInputOffset`
  and `writeInputOffset`, for the time of a press.
- `waiting` in the snapshots of a Session and of a transport port: `play()` was
  called, and nothing is heard yet. A participant may have `unlock`, `latency` and
  `waiting`; `resumeAudioContext` in `/audio-context` starts a context.
- What follows a loop: `MusicalTimeSource.passes(from)`, `GridReader`,
  `nextPlace`, `passTimeAt` and `transportPasses`; and commands for a time,
  `when` on `pause` and `seek` of a Session, `at` on `setTempo`, `start(time)` and
  `stop(time)` of a sequence, `TimedCommands` and `playsBy`.
- `SequenceSink.retime`, `NoteEvent.follows`, `staysScheduled` and
  `NoteOutputPort.holds`, by which a note sounds on through another tempo, rate or
  loop; and `NoteEvent.continued` and `NoteEvent.noteId`.
- `gestureTime`, `outputStampOf` and `reportedOutputDelay` in `/transport`, and
  `isTyping` in `/element`, for the time of a press and for whose key it is.
- `MAX_MESSAGE_DELIVERIES`, `MAX_WAITING_MESSAGES` and `MessageLimit`: what one
  message may set off, and which limit it met.
- `AnalyserMeter` has `readTimeDomain()`, `readFrequencyDecibels()` and
  `readFrequencyBytes()`; `isSample` and `silenceBroken` in `/processor-worklet`;
  `onWorkerFailure` and `postAnswer` in `/worker`; `reverbImpulse` in `/effect`.
- `holdOfflineRender`, which lets an offline render wait for a worklet of your
  own; `takeOver()` of a module, called once its graph is the one that plays; and
  `ParamDescriptor.saved`, `false` for what a project does not save.
- Clip tracks in `/sequence`: `CLIP_TRACK`, `clipRegion`, `moveRegion`,
  `trimRegion`, `splitRegion`, `removeRegion` and `regionsBetween`.
- `/effect` holds the recipes of the eleven effects Score and Audio insert, from
  `gainEffect` to `bitcrusherEffect`, with `EFFECT_TYPES` and
  `effectFromAttributes`.
- `/element` holds the words players and desks read: `playerControlsAttr`,
  `timeControlAttr`, `volumeControlAttr` and `mixerSoloAttr`.
- In `/transport`, `formatTime`, `appendTap`, `TAP_RESET_GAP` and `TAP_WINDOW`.
- The channels of a component may be named, described, ordered and given the
  words they take: `BoundaryChannel`, `boundaryChannel` and `channelOrder`.
- `createCapabilityKey(name, {shared: true})`, a key that is the same in every copy
  of a package on the page.
- `onIgnored`, told of a message an input has no use for; `onStep`, called
  between the steps of an offline render; `nextTask` in `/tick`, which keeps
  long work at its pace on a hidden page.
- `ModuleRegistry.refresh()`, `ExprValue.invalid`, `AudioMessageClock.tick()`,
  `ModuleControl.ofParameter`, and the time of a gesture as a second argument of
  `ModuleControl.interact`.
- Module types for a project: `webmusic.parameter-control`,
  `webmusic.parameter-pad`, `webmusic.parameter-envelope`,
  `webmusic.parameter-wavetable`, `webmusic.parameter`,
  `webmusic.modulation-depth`, `webmusic.modulation-edit`,
  `webmusic.modulation-matrix`, `webmusic.curve`, `webmusic.span`,
  `webmusic.text-field`, `webmusic.plot`, `webmusic.canvas`,
  `webmusic.session-control`, `webmusic.quantize`, `webmusic.judge`,
  `webmusic.key`, `webmusic.latency` and `webmusic.processor`; and
  `webmusic.analyze` of Audio.
- A stable `code` on `MessageStackOverflowError`,
  `ProjectModuleUnavailableError` and `ProcessorUnavailableError`.

**Changed:**

- `ControlEnvelope.trigger()` and `release()` take a time that has passed as now,
  as an `AudioParam` does. They threw, also for a time read from the clock a moment
  before, and a note that came late was lost.
- One word a script sends alone is the message of that name: `outlet(0, 'play')`
  sends `play`, not `symbol play`. A text with a space, a comma or a semicolon
  in it, or a digit at its start, stays a `symbol`.
- A text a script receives alone calls the function of that name, or
  `anything(text)`, unless the script has a function `symbol`.
- A control of the `frequency` of a `SessionLFO` turns by ratio, from 0.01 to 20
  Hz.
- `MusicalTimeSource.timeAt` answers for the pass of the loop that plays now, and
  its listeners are called once for each command. `onEnd` of a sequence comes in
  every pass that reaches the end.
- `createNoteSink`, `Sequencer` and `NoteMaker` take back a note that has not begun
  with `cancel`, where they sent `off`.
- A `Metro` and a line take steps of 1 ms or more. A reverb is at most 60 s long, a
  delay 179 s and a named buffer an hour.
- A message whose name a script has no function for goes to `anything`, also
  `close`, `eval`, `now`, `call` and `fetch`.
- `prepareProcessor()` rejects with `ProcessorUnavailableError`, and the browser's
  own error is its `cause`.
- Listeners of a `ModuleProjectRuntime` are told of an opened project before its
  modules act and again after.
- `PresetModule` stores and recalls a matrix as well, and the new ranges and curves.
- An option that a module leaves out of `exportOptions()` is gone from the saved
  project.
- The built files have ES2022 class syntax, so a bundler leaves out the classes a
  page does not use. The functions of JavaScript itself they call are those of
  ES2020.
- `readLevel()` of an `AnalyserMeter` reads float samples: a quiet signal has its
  own level, and `rms` may pass 1.
- `ScriptWorkerLike.postMessage` is given a transfer list.
- A saved value so large that the audio clock cannot resolve its range is
  refused when a project opens.
- A project that uses a module type or a field that is new here is refused, or
  read in part, by `0.4.0`.

**Fixed:**

- A Session whose loop is cleared or moved goes on from where it is heard, not
  ahead by the time it spent in the loop.
- A Session keeps a rate that waits behind a start or a seek when another
  command follows.
- A `Metro` that was saved while it ran sent its first tick twice when the graph
  also started it.
- `Metro`, `SequencePlayer`, `NoteMaker` and timed messages keep time on a
  hidden page.
- An offline render plays timed messages at their time; a `Metro` in
  `renderModuleGraph` ticked once.
- The default of an effect's parameter that its recipe does not state is the
  value the recipe made it with. It was that of the browser's node, such as 350
  for the frequency of a filter made at 800.
- `createSpectralFrame` with a `hop` of half its size gives the sound back at
  its level.
- A modulation and an automation of a multichannel module (`mc.*`) reach every
  channel. They moved the first alone.
- An audio context that a `ModuleAudioEnvironment` made is closed again when Safari
  starts it after it was closed.
- `wamPlugin` read an `exponent` of 1 as logarithmic and refused a plugin with a
  range that starts at 0.
- A project opens with an automation record that cannot follow its parameter,
  and reports the record.
- Two copies of the processor kit in one AudioContext, as in a page and a plugin
  it hosts, no longer stop each other's processors.
- `fitElementHeight` waits a quarter of a second before it scales an Element
  down: a sheet in a sized box was drawn at a third of its size. It keeps the
  inline height an Element writes itself, and gives a drawing the room of a row
  that goes also where what surrounds them stays as high as it was.
- A `ScriptModule` disposed while its script loaded reported an error.
- A sequence and a `Metro` on a note value play every pass of their Session's
  loop. They followed the first one only, and a start or another tempo in a later
  pass froze the page.
- A note of a sequence or of `NoteMaker` is heard once and whole when the tempo,
  the rate or the loop changes. It was cut or lost, and an event near the change
  could come twice.
- A pause just before a beat no longer sends the tick of a `Metro` on a note value,
  or a message of a sequence, twice, and a `NoteMaker` plays the note that was
  asked for just before it when playback goes on.
- `start`, `stop` and `loop` sent to a sequence act at their own time, not up to
  50 ms before it.
- A Session finds its end within 25 ms, where it took up to 250.
- A Session goes on when one of its members has reached its own end or fails. It
  stopped everybody with "Follower transport did not start."
- `play(when)` during another start waits for its time, and a `play()` after it
  starts at once.
- A graph that feeds back into itself, a script that sends or prints without end
  and a timer without length are ended and reported once. They held the page.
- Session automation, `SessionLFO`, looped clips and SoundFont notes go on through
  a whole offline render. Where a browser cannot do that, as Firefox, the render
  rejects.
- A modulation or an automation of an effect's parameter works in Firefox, where
  it kept the project from opening. One that a parameter refuses is listed as
  unresolved, and the rest of the project plays.
- A named buffer holds again what a host put there once the module that declared
  it has gone.
- Notes that two modules send to one processor are kept apart.
- A processor in Chromium keeps its time where the browser runs a block twice.
- `defineOnce` registers a class that already has a tag under a further one, so a
  page can keep a former tag beside `/auto` and `mountComponent`.
- A long message, list or text is read in a time that grows with its length. A
  message of 65,000 digits and a letter held the page for seconds.
- `createFFT` runs more than ten times faster in Safari, with the same results.
- `insertEvents` gives new events IDs of their own also where a sequence holds an
  ID with a number too high to count from. It never returned.

### UI Kit

**Added:**

- The entry `/signal`: `mountLevel`, `mountTrace`, `mountSpectroscope`,
  `mountHistory` and `mountSteps`, read-outs of a signal. A trace and a
  spectroscope with `setCursor` are sliders over their drawing.
- The entries `/keyboard` and `/fretboard`, which hold `mountKeyboard` and
  `mountFretboard` without the staff that `/pitch` engraves.
- `colorWatch` and `onColorChange` in `/stage`, which tell a drawing that its
  colours changed; and `stylesheet: false` for `mountScrollRegion`.
- In `/controls`: `mountList`, `mountRangeSlider`, `mountText`,
  `mountDocumentField`, `mountPlot`, `mountCanvas` and `createControlGlyph`; and
  controls that are drawn on, `mountCurve`, `mountPad`, `mountWavetable` and
  `mountModulationMatrix`.
- Options of the controls: `glyph`, `labels` and `text` of a toggle; `glyph` and
  `text` of a button, and `release()`, which makes it a held one; `commit`,
  `valueText`, `keyStep` and `origin` of a slider; `caption`, `readout`,
  `valueText` and `keyStep` of a dial; `glyphs` of a menu.
- A list row is a `ListItem` with a label, a detail and a mark. A list is
  numbered with `numbered`, chooses only by Enter, Space or a press with
  `followFocus: false`, and names its marks with `markLabels`.
- `ControlGlyph` names 68 glyphs, for playing, recording, editing and notation.
- A dial and a slider show what moves their value and set its depth:
  `RangeState.modulation`, `RangeBinding.live()` and `RangeBinding.setDepth`.
- `press` is given the time of the gesture (`ControlGesture`).
- Skins for the slider, the dial, the toggle, the button and the message:
  `createLayeredSkin` draws one from data, with pictures, a film strip, a
  pointer, a thumb, a bar, an arc, shapes and text.
- `STYLE_CONTRACTS`, `styleContract` and `STYLE_PROPERTIES`; and 17 more roles
  in `THEME_TOKENS`, for lines, radii, depth, fills, type, spacing and motion.
- The keyboard is played (`setNote`, `keyName`), shows `held` keys and
  `keyLabels`, and lies as rows (`layout: 'rows'`).
- The staff writes `value`, `dots`, `voice` and `staff` of each mark, fits its
  host (`fit`), and has parts for its lines, stems, flags, dots and chords.
- The timeline adds, moves, trims and splits regions (`addRegion`, `moveRegion`,
  `trimRegion`, `splitRegion`, `snap`), and has `lane` and `surface`.
- The envelope bends its stages (`curve`), has a handle for the held level, and
  takes `fill`, `place`, `valueAt` and `format`. The EQ adds and removes bands
  (`addBand`, `removeBand`) and takes `fill`.
- In `/stage`, the frame of Score's and Audio's Analyze displays
  (`mountDisplayFrame`, `displayFrameStyle`, `defaultDisplayPalette`,
  `parseDisplayColor`, `DISPLAY_ROLES`, `DISPLAY_SIZES`) and the marks they draw
  with (`drawPlotGrid`, `drawPlotColumn`, `drawPlotRungs`, `drawPlotHead`,
  `drawPlayhead`, `stylePlayhead`, `monotoneBetween`).
- The tokens `--wm-fader-track-thickness`, `--wm-fader-thumb-thickness`,
  `--wm-transport-seek-padding`, `--wm-playlist-seek-padding`,
  `--wm-harmony-chip-width`, `--wm-pitch-key-held`,
  `--wm-timeline-region-selected` and
  `--wm-timeline-region-selected-foreground`.
- New parts to style: `timeline-grid`, `timeline-line`, `staff-lines`,
  `staff-barline`, `staff-chord`, `staff-stem`, `staff-flag`, `staff-dot`,
  `menu-glyph`, `toggle-text`, `button-text` and `dial-caption`.

**Changed:**

- Every object is drawn in one way: dotted grids, an ink line over a faint
  shade, square handles that fill when taken, slim sliders and dials, and a tag
  with the value while a handle is dragged. Many tokens have other defaults.
- A slider or a dial mounted with `stylesheet: false` has no size of its own;
  add `controlsStyle`.
- A stage is a stacking context of its own.
- The flow lane, the nameplate, the chip strip and the wheel take a page's
  `--wm-harmony-size-*`, `--wm-harmony-space-*` and `--wm-harmony-motion-*`.
- The staff is engraved by VexFlow 4.2.5, a new dependency, with the Bravura
  font. Only a page that mounts a staff has them in its bundle. Each staff shows
  its clef unless `clefs` says otherwise, and heads without a `role` are ink.
- The flow lane, the nameplate, the chip strip and the wheel have a hairline
  frame, unless `surface: 'none'`. The wheel prints no words.
- The envelope and the EQ show no figures; `aria-valuetext` says them. A handle
  of the envelope is ten pixels at any height, and a press near it takes it.
- The regions of a timeline are filled when they are selected.

**Removed:**

- Eighteen entries that drew a whole component: `/analysis`, `/level-analyzer`,
  `/lfo`, `/macro`, `/meter`, `/minimap`, `/mixer`, `/note`, `/oscilloscope`,
  `/panel`, `/parameter`, `/playlist`, `/recorder`, `/spectrum-analyzer`,
  `/track-list`, `/transient-analyzer`, `/transport` and `/workbench`. The notes
  name the objects that replace each.
- `createKnob`, `createFader`, `knobStyle` and `faderStyle`; use `mountDial`,
  `mountSlider` and `controlsStyle`.
- `createTransportIcon`; use `createControlGlyph`.
- `EqOptions.formatFrequency`, `--wm-envelope-text`, and the `readout` of
  `EnvelopeParts` and `EqParts`.
- `WheelState.centre`; use `needle` with a `label`.
- `--wm-note-focus`; use `--wm-focus`.
- `--wm-timeline-grid-size`; use `ticks` or `majorStep`.

**Fixed:**

- The grid of a timeline stands at the ticks of its ruler.
- A canvas that stands still is drawn again when its window comes to a screen of
  another pixel density, in every view and display of the packages.
  `onPixelRatioChange` in `/stage` tells a canvas of your own.
- A region of a timeline has the focus after a click in Safari too, so the keys that
  act on it reach it.
- A point that a double-click added to a drawn curve, or to an automation lane, has
  the focus when it is pressed, so Delete takes it out.
- The chips of a chip strip are of one size.
- The tails of letters such as g are no longer cut off in a menu.
- A raised key that fades no longer shows the keys under it.
- A number box opened for typing and left as it was no longer rounds its value.
- A number box keeps what is pasted, erased or composed while its value changes. A
  finger drags it up and down, where the page scrolled.
- A second finger no longer takes over or ends the drag of a number box, a
  multislider, nodes or a flow lane.
- A number box, a multislider, nodes, an envelope, an EQ and a flow lane give their
  drag up when they are disabled.
- A control that leaves the page during a drag, or whose press ends under a dialog
  of the browser, no longer follows the mouse without a button.
- Only the first button of the mouse drags the handles of an envelope and an EQ.
- A region of a timeline keeps its button, and with it the focus, when it is
  selected or another one changes.
- In Safari a drag on a timeline, an envelope, an EQ, a keyboard, a grid or an audio
  clip marks none of its text.
- A drag on a multislider, nodes or an EQ selects no text of the page in Safari,
  and Firefox no longer ends it to drag selected text.
- An envelope, and whatever scrolls, shows the page's outline while it has the
  focus, and nothing in it covers the line.
- The target of a mapping overlay that is learning is inverted. The name of what
  moves a mapped control stands on an ink tag, the part `mapping-source`, and is
  readable over whatever it covers, in the contrast themes of Windows too.
- `mountTooltips` goes from control to control inside a component, with the
  pointer and with the keyboard. It names no field that shows its value, no dial
  with its name printed under it, and nothing for the focus that a press gives.
- In Safari, Tab and Shift+Tab leave a control in a component that was pressed
  with the pointer. The focus stayed there for good. `letTabLeave` in `/stage`
  gives this to a drawing of your own.
- A slider and a dial whose step does not divide their range stay within it and
  reach its end. A number box and a multislider of whole numbers stay within
  ends that are not whole.
- Inside a shadow root, Tab and the arrow keys go through the card of a menu, and
  a slider that turns by itself and a mapping overlay keep the focus.
- The keyboard moves the frequency of an EQ band from every place, also below
  60 Hz, and its gain leaves the frequency as it was.
- A multislider that was empty is reached with Tab once it has values.
- A press on the inner ring of a wheel gives the segment of that ring, also where
  the outer one has a segment of the same ID.

### Score

**Added:**

- An import address for each function of the Headless classes of Play:
  `/play/headless/player`, `/instrument`, `/effect`, `/mixer`, `/modulation`,
  `/midi` and `/recorder`. `/play/headless` still exports them all.
- `Sound.blocks(voice)` plays notes with Kernel's building blocks.
- `Sound.tone(instrument, {kind})` plays a Tone.js instrument, or one that a
  function makes in the player's `AudioContext`. `Sound.from` never fitted the
  monophonic instruments of Tone.js: their notes did not end.
- `<score-live>` draws the notes being played as a piano roll or a waterfall,
  over the last `window-seconds`; `createLiveNoteView`, `paintLiveNotes` and
  `liveNotesRange` do it without a tag.
- `<score-metronome>`, clicks on every beat with a typed or a tapped tempo,
  which follows its Session.
- `<score-view type="tab">` draws guitar tablature, with `tuning`, `frets` and
  `scroll-type`; `renderTabVisualizer` does it without a tag.
- `Note.guitar`: string, fret, hammer-on, pull-off, slide, bend, vibrato,
  harmonic, palm mute and let ring. MusicXML reads and writes them.
- `arrangeForGuitar` and `currentFretFingering`, a place on the neck for each
  note; `writtenStaffMarks` and `writtenStaffValue`, the sounding notes as a
  staff writes them.
- The four Analyze tools draw in several ways, chosen by `type`: `<score-chord>`
  as `name`, `track`, `wheel` or `tonnetz`, `<score-interval>` as `clock`,
  `ladder` or `contour`, `<score-rhythm>` as `necklace`, `grid` or `radar`,
  `<score-scale>` as `chroma`, `necklace` or `keyscape`. They take `theme`,
  `size`, `width` and `height`, and send `webscore:error`.
- The entry `/analyze/render`, those displays without a tag, and the entries
  `/view/auto`, `/view/global`, `/analyze/auto` and `/analyze/global`.
- `.chord` and `webscore:chordchange` also while `<score-chord>` follows a
  score.
- Ratio tuning: `createTuning`, `pitchRatio`, `compileRatioSequence`,
  `centsToHz` and `hzToCents`; and pitch for each voice, `PitchVoices` and
  `MpeZone`, which reads bend ranges and the manager's channel.
- Notes ahead of their sound: the player's `scored` output,
  `ScorePlayer.onScheduledNote` and `playScoreRegion`. A waterfall has `lanes`
  and `markPlayed()`.
- `MidiNoteSink` takes a `context`. With it, as in a project, a scheduled note is
  sent at its own time, not up to 50 ms before it, and what the Session takes back
  is not sent.
- `<score-recorder>` has `toggle()`, `playTake()`, `togglePlayback()`,
  `stopPlayback()`, `downloadTake()`, `.recording`, `.playing` and
  `webscore:recordingstart`.
- `<score-rack-control>` has `master-volume` and `.masterVolume`, and `solo` may
  name a part.
- `octaves` on `<score-note-input>`, a toggle for musical typing in it, and a
  `source` port with the notes held.
- `ScorePlayer.playing`; `useScoreFromUrl` and `useScoreRecorder` in `/react`.
- ABC is written with all parts and voices, bar lines, repeats, chords, ties,
  tuplets, grace notes, lyrics and chord symbols. `serializeABC` wrote the first
  part as one row of notes.

**Changed:**

- Seven tags have shorter names: `<score-chord>`, `<score-interval>`,
  `<score-rhythm>`, `<score-scale>`, `<score-grid>`, `<score-pitch>` and
  `<score-sheet>`. Their classes and `define…` functions keep theirs.
- The four Analyze tools draw on a canvas in a shadow root, 120 to 180 pixels
  high unless `size` or `height` says otherwise.
- Where an Analyze tool seeks, a click goes to the point under it and an arrow
  key to the next beat. A drag and the wheel do nothing there.
- With a wrong or missing attribute an Analyze tool draws its default or no
  notes, where it put a message. The console says what is wrong, except of `part`
  and `voice` in `<score-interval>` and `<score-scale>`.
- Transports, desks, recorders, toolbars, the synth panel and the note input are
  made of the UI Kit's objects. Their parts are named after the tag, and their
  documented tokens stay, except a few that the notes list. `/view/render` and
  `/react` need `@webmusic/ui`.
- `<score-grid>` draws dotted grid lines and square notes. Its playhead, and
  that of a staff, is a hairline with a square at its top.
- `<score-player>` shows its clock unless `time-control` says otherwise, also
  for a word it does not know, reads `false`, `0`, `no` and `off` in `controls`
  as `hide`, and hides its transport also when it has no score.
- A pad of `<score-note-input>` is not played by sliding across it.
- A note that `<score-note-input>` sends through its port carries the time of the
  gesture, not that of its handling.
- `<score-pitch type="staff">` engraves the notes as the score writes them, and
  `<score-pitch type="fretboard">` shows the hand, one place for each note.
- `<score-scale>` draws without a `tonic`.
- `ScorePlayer` gives the notes of one chord the same `time` also on a synth that
  cannot take back a scheduled note. For the later notes it is up to 50 ms ago.
- In an editable `<score-sheet>` a finger drags the notehead it lands on, and
  scrolls from anywhere else.
- An arrow key moves the seek bar of `<score-player>` by a twentieth, with Shift
  too, and Page Up and Page Down by a tenth.
- `Sound.soundfont2()` rejects with `ProcessorUnavailableError` when its worklet
  does not load.
- From `/view/render`, only what draws notation brings VexFlow:
  `renderPianoRollVisualizer` alone is 28 KB minified, where it was 589.
- An arrow key moves `ScorePlayerControls` by a twentieth of the piece.
- `Effect.tremolo({depth})` takes `depth` off the full level; it took off twice
  that. A gain sweeps 0 to 2, filter, delay and compressor have more parameters,
  and each effect with parameters has a label.
- `<score-synth-panel>` names an insert without a label `Insert 1`.
- `TempoController` reads the median of its taps.
- Helpers that need no player, sound or page moved to the API entries `/play`,
  `/view` and `/analyze`; the notes list them.
- `createPlayerIcon` draws its glyph with `stroke`, not with `fill`. It is
  deprecated; use a toggle with `glyph: 'play'`.
- `fast-xml-parser` is at 5.12.
- Every analysis but the four elementary ones reads a transposing instrument as it
  sounds, and no analysis of pitch reads a part on the drum channel. Chords, keys,
  histograms and voice leading of an orchestral score or a MIDI file with drums
  change with it.
- `detectScoreKey`, `projectKeyFlow`, the sessions and the live key tracker compare
  with the key profiles of Albrecht and Shanahan. They took those of Krumhansl and
  Kessler, which find fewer keys of real music.
- `chordTimeline` leaves out short passing notes where the pitches of a window form
  no chord, before it says `N.C.`.
- `romanNumerals` gives a single note its name, not the numeral of a major chord.

**Removed:**

- `/play/demos`.
- `.selection`, `.analysis`, `.selectRegion()`, `.clearSelection()`,
  `.selectNotes()` and `webscore:analysisselect`; the attributes `density`,
  `motion`, `scheme` and `window` of the four Analyze tools, and the attribute
  `alternates` of `<score-chord>`.
- `tapBpm`; use `tapTempo`.
- `defineAllElements`, `defineAllViewElements` and `defineAllAnalysisElements`;
  use `defineAllScorePlayElements`, `defineAllScoreViewElements` and
  `defineAllScoreAnalyzeElements`.
- `createAnalysisSession`, `detectKey`, `AnalysisResult` and `KeyResult`; use
  `createScoreAnalysisSession`, `detectScoreKey`, `ScoreAnalysisResult` and
  `ScoreKeyResult`.
- `usePlayer`, `useCursor`, `PlayerControls` and `AnalysisSummary`; use
  `useScorePlayer`, `useScoreCursor`, `ScorePlayerControls` and
  `ScoreAnalysisSummary`.
- `--wm-note-key-min-width`, `--wm-note-key-alt-border`, `--wm-note-overlay`,
  `--wm-note-accent` and `--wm-note-accent-foreground`, and the tokens of the box,
  the chips, the track, the thumb and the buttons of an LFO.

**Fixed:**

- `<score-grid>` turns its page with its player.
- `renderScoreToBuffer` renders a long score in a fraction of the time, with the
  same sound: 2,000 notes over 200 seconds took a minute and take two seconds.
- A seek to the start of a cell of `createScoreMap` reads back inside it.
- The volume control of `<score-player>` moves when `.volume` is set.
- `<score-player>` no longer logs two errors for the size of its icon.
- A delay, a reverb, a tremolo, a chorus, a distortion and a bit crusher
  disconnect all their nodes when they are disposed.
- A part of a `Rack` that has ended rests until the Rack goes back before its end.
  A resume started it again, and a seek back did not.
- `<score-player>` answers for the Session it conducts: once its own piece had
  ended while a longer member played on, its button offered Play and `pause()` did
  nothing.
- `<score-player>` drives the first desk below it also at a tag of the page's own,
  and when the desk is moved or removed.
- A loop set while notes of a score sound no longer cuts them.
- A loop or a seek at a bar line sounds no trace of the note that ends or begins
  there, at any rate. A sound that takes its notes ahead of time attacked it for
  less than a microsecond.
- A main note tied to its grace note sounds in full, where the pair was silent, and
  a tie that goes on in another voice is one note.
- `MidiClockSink` sends its first pulse with Start and follows a loop with Stop,
  Song Position and Continue.
- `recordNoteOutput` and `<score-recorder>` keep a held note when another one is
  taken back.
- `<score-recorder>` records every note, also the first one in Safari and Firefox
  and the first after a take was played. A note that it cannot sound is recorded
  and told as `webscore:error`; `.input()` no longer throws for it.
- The buttons of `<score-recorder>` and `<audio-recorder>` keep the focus of the
  keyboard while a take or the microphone is prepared.
- A `<score-player>` whose Session tells no length shows `/ —` and a seek slider
  that is disabled, not `/ 0:00`.
- The cursor of the LFO in `<score-synth-panel>` moves while the LFO runs on a
  parameter of a module.
- A drag in `<score-sheet>` that ends outside it is kept, where it stayed a draft.
  Escape, a change of the score and removing the sheet give it up.
- `<score-sheet>`, `<score-grid>` and `<score-view>` show the page's outline while
  the keyboard is in them.
- `bindPointer` follows the finger that pressed first.
- A pause, a seek and a disconnection silence a note whose end was given ahead, in
  the oscillator, FM, noise, sample and SoundFont sounds and in `Sound.midiOut`.
- A `SoundModule` lets go of the notes of a `Sound` that releases by pitch, such as
  `Sound.soundfont2`, a Tone.js instrument and a backend without `noteOffById`.
  They sounded on.
- `MidiClockSource` tells no tempo for the pause between two runs of pulses.
- `parseMIDI` and `loadScore` refuse what is no MIDI file, or a damaged one, with an
  `Error` that says so. They threw a string.
- Names in MIDI files are read and written as UTF-8.
- A MIDI input of the browser fits `MidiInputLike` in strict TypeScript, and an
  event without data is passed over.
- Score loads in Safari 15. One expression in the MusicXML writer was a syntax error
  before Safari 16.4.
- An SFZ file and an ABC score are read in a time that grows with their length.
- ABC tunes are read as they are written: key, tempo, every kind of metre, written
  bars, repeats and endings, voices as parts, chords, tuplets, broken rhythm, grace
  notes and lyrics. A tune came as one voice in C, with several tunes in one row,
  and a metre such as `C` threw.
- A repeat with three or more endings plays each of them after the repeated bars.
- Every short note is played and reported. One that began and ended between two
  looks ahead, or before a timer that came late, was left out.
- `ScorePlayerModule.notes` keeps the notes of two producers apart that give them
  the same labels, and tells `onError` of a live note that its sound refuses.
- `stopRecording()` of an `InteractivePlayer` gives each note the length it was
  played, in the order they began, and keeps the take when it cannot be written as
  a score. `notesToScore` keeps velocities between 1 and 127.
- A MIDI file keeps a note that ends on the tick it begins on, as drums often do: it
  lasts one tick.
- MusicXML with a staff number that is no whole number from 1 loads, and reports
  `musicxml-staff-ignored`.
- `expandRepeats` gives a tuplet an ID of its own each time it is played.
- Tab goes through the cards of `<score-grid>` inside a shadow root.

### Audio

**Added:**

- An import address for each function of the Headless classes of Play:
  `/play/headless/player`, `/instrument`, `/effect`, `/mixer`, `/recorder` and
  `/buffer`. `/play/headless` still exports them all.
- `parseAiff` reads AIFF and AIFF-C, and `loadClip` loads them, without a context.
- `parseWav` reads A-law, mu-law, IMA and Microsoft ADPCM, 20 bits and the RF64
  form, and names a codec it does not read.
- `timeStretch` and `pitchShift` for a clip; `engine="stretch"`, which plays one
  at another tempo or pitch. `AudioClipPlayer` and `AudioPlayer` have
  `pitchSemitones`, `preservesFormants`, `formantSemitones` and `setTempo`.
- Live tempo: `createTempoTracker` follows the beat of a stream and
  `createMicrophoneTempoTracker` that of a microphone, whose `calibrate()`
  measures the delay of the device with quiet sweeps. `persistCalibration` keeps
  the result in `localStorage`, for each route. A player follows a beat with
  `syncToBeat()`.
- The entry `/io` with `/io/load`, `/io/formats` and the decode worker, for code
  that loads or decodes without a player; `clipFromAudioBuffer`; and
  `AudioInputLimitError`, `AudioDecodeLimitError`, `AudioLoadTimeoutError` and
  `AudioLoadAbortError`, each with a `code`.
- Analysis of a mix: `detectDrumHits`, `detectOnsetEvents`, `detectNoteOnsets`,
  `detectDownbeats`, `segmentPitchNotes`, `detectAudioChords`, `detectSections`,
  `computeChromaFrames`, `chromaFromSpectrum`, `chordFromChroma`,
  `computeBandEnvelopes`, `trackParts`, `measureStereo`, `trackStereo` and
  `measureStereoBands`. A session and its Worker have the tasks `drums`,
  `downbeats`, `notes`, `chords`, `sections`, `stereo`, `bands` and `parts`.
- Options of the analysis: `minFreq` and `maxFreq`, also of
  `createTransientDetector`; `minStrength`, `fromSilence` and `channelMode`.
  `LoudnessResult` has `samplePeakDb` and `shortTerm`, and a `BeatGrid`
  `positionAt`.
- `detectPitch` for one frame, `verifyPitchCurve` to check a glide, and
  `designBiquad`.
- `AnalysisJob`, which analyzes a named buffer in a graph and sends what it
  finds, with `createAnalysisPlugins` for a runtime of your own;
  `acquireAudioTimeline`, `acquireAudioAnalysis` and `createAudioFrameReader`,
  which share the analysis of a clip.
- `StringVoice`, a plucked string, and `AdditiveVoice`, for additive and modal
  sounds.
- `<audio-microphone>`, a microphone other components listen to, and
  `<audio-panel>`, dials for the parameters of a player and its inserts.
- `<audio-meter>` has the types `ppm`, `peak`, `rta`, `history` and `tuner`,
  `bands`, `frozen` and `.resetHold()`, and a wide `stereometer` shows balance
  and width; the entry `/analyze/render` holds its painters and `/analyze` its
  arithmetic, such as `bandLevels` and `stereoField`.
- `<audio-level>`, `<audio-spectrum>`, `<audio-oscilloscope>` and
  `<audio-transient>` have `type`, `theme`, `size`, `width` and `height`; the
  first and the last also `frozen`.
- `<audio-view type="pitch">` and `<audio-live type="pitch">` draw a pitch
  contour, with `min-pitch`, `max-pitch` and `pitch-color`;
  `renderPitchVisualizer`, `computePitchContour` and `fitPitchRange` do it
  without a tag.
- `port` on `<audio-view>`, `<audio-clip>` and `<audio-live>`, and `width` on
  the last.
- `<audio-effect>` has the eleven types of `<score-effect>`: `panner`, `reverb`,
  `limiter`, `tremolo`, `chorus`, `distortion` and `bitcrusher` are new.
- `<audio-player>` has `time-control`, `volume-control`, `.volume`, `.rate`,
  `.pan`, `.loop`, `webaudio:stop`, and `playing` in `webaudio:timeupdate`;
  `<audio-mixer>` has `master` and `mute`; `<audio-recorder>` has `.record()`.
- `.waiting` on `<audio-player>` with `webaudio:waitingchange`, and on
  `<audio-playlist>`: playback was asked for and is not heard yet, or a stream has
  no data. The Headless players have `waiting`, `unlock()` and
  `startLatencySeconds`, and `AudioMixer.play` takes a time.
- `AudioPlaylist.ended` and `AudioPlaylist.empty`; and in a `MediaPlaybackAdapter`
  the optional `prepare`, `position`, `waiting`, `latency`, `onerror` and `unlock`.
- `createAudioView`, `createAudioPlayerFromUrl`, `AudioPlayer.setPreparation`,
  `playBufferRegion` and `SharedBuffers.edited`; the entry `/play/drivers`.
- In `/react`, `AudioProvider` with `useAudioPlayer`, `useAudioCursor` and
  `useOptionalAudioClip`, `useClipFromUrl`, `SpectrogramView`, `PitchView`,
  `AudioPlayerControls`, `AudioAnalysisSummary` with `keyOptions`, and the
  presets from `SimpleAudioPlayer` to `SimpleAudioWorkspace`.

**Changed:**

- The bytes of a file decide its decoder. An explicit `format`, a file name or an
  extension counts where they show no format.
- A mono MP3 has one channel through `mpg123-decoder`; it had two equal ones.
- When a context refuses a file, the error says so and has the browser's as its
  `cause`.
- Five tags have shorter names: `<audio-level>`, `<audio-spectrum>`,
  `<audio-transient>`, `<audio-clip>` and `<audio-live>`. The classes of the
  last two are `AudioClipElement` and `AudioLiveElement`, and their functions
  `defineAudioClipElement` and `defineAudioLiveElement`.
- Pitch, tempo, spectra and features are computed by the package itself.
  `fft.js`, `meyda`, `music-tempo` and `pitchy` are no longer dependencies, and
  five optional peers that nothing read are gone.
- `truePeakDb` estimates the peak between the samples; `samplePeakDb` is the
  highest sample.
- `spectralKurtosis`, `spectralSlope` and `perceptualSharpness` are in their
  defined units.
- The features of a silent frame are `0`, where the ratios of its spectrum were
  `NaN`.
- `measureLoudness` weighs four, six and eight channels as quad, 5.1 and 7.1, or
  by `channelWeights`.
- `detectAudioKey` and `computeChromagram` count spectral peaks from C1 up, where
  they counted every bin from A1, and add the energy of the channels;
  `channelMode: 'mix'` averages them. The onsets of a session are read the same
  way. Silence and noise have a key of confidence 0.
- `detectTempo` follows every tempo from 18 to 420 BPM and prefers the level
  nearest to about 115. `grid.downbeats` can be present. The
  [notes](.agents/release/0.5.0.md#tempo) say what it reads well and when to give
  limits.
- `detectOnsets` finds an onset on the first sample; `fromSilence: false` does
  not.
- `trackPitch` gives `0` for noise, finds a tone from 27.5 Hz up, and reads a
  longer window above 48 kHz. `RealtimeFrame.pitch` is `0` where the sound is
  unclear.
- A file over a limit fails with `AudioInputLimitError` or
  `AudioDecodeLimitError`, not with a `RangeError`.
- The analysis refuses sizes that are not whole and positive, plain arrays,
  channels of unequal length, a chroma that is not twelve numbers of 0 or more,
  and, for a loudness, a sample rate under 3,364 Hz.
- A sample that is not finite counts as silence in every analysis, where it spoiled
  the answer. Only `verifyPitchCurve` reports it as an error.
- `truePeakDb` of a session whose `tasks` leave out `loudness` is `NaN`.
- The four Analyze tools are a chart or a readout without controls, in a shadow
  root. Their tokens are named after the tag, such as
  `--wm-audio-level-foreground`.
- Transports, desks, recorders, the playlist and the clip editor are made of the
  UI Kit's objects. Their parts are named after the tag, and their documented
  tokens stay, except a few that the notes list.
- `<audio-clip>` draws dotted grid lines. Its playhead, and that of
  `<audio-view>`, is a hairline with a square at its top. A region of a waveform
  follows the colour scheme, or `--wm-audio-view-region`.
- A drag on a seek bar seeks once, when it is let go, and an arrow key moves it by
  a twentieth. In the rows of `<audio-playlist>` an arrow key moves without
  choosing.
- Another clip given to an `<audio-player>` starts at its beginning, where it went
  on at the second the last one had reached. The last one sounds until the next
  `src` has loaded.
- A streamed file keeps its pitch at another rate in `<audio-player>` and
  `AudioPlayer` too; `preserves-pitch="false"` or `preservesPitch: false` lets it
  follow.
- At the end of an `<audio-player>`, `webaudio:statechange` comes before
  `webaudio:end`.
- `trackchange` of an `AudioPlaylist` comes once for an entry that was selected at
  rest, and its `error` when the turn of the entry comes.
- An edited document follows the schedule of its Session and takes rate and loop
  from it. An edit pauses that Session, also one it shares, until the next
  `play()`. `setDocumentSource()` refuses options for pitch and formants with an
  `AudioDocumentApplicationError`, where it ignored most of them.
- `<audio-view>` is a stacking context of its own.
- `<audio-player>` reads `0`, `no` and `off` in `controls` as `hide`, and its
  `source` port says `loading` while a new `src` loads.
- `<audio-mixer solo="false">` removes the solo toggles.
- `useAudioClip` returns the clip of the provider, and `useAudioAnalysis` takes
  its options first and returns `pending`, which was `analyzing`.
- Loading and decoding moved from `/play` to `/io`, the meter from View to
  Analyze, and API functions out of the Headless and Element entries; the notes
  list them. `/view/auto` and `/view/global` do not register `<audio-meter>`.

**Removed:**

- `<audio-view type="meter">`, and the attributes `bars`, `color`, `mode` and
  `peak-color` of `<audio-view>`; use `<audio-meter type="peak">`.
- The types `waveform`, `spectrogram`, `spectrum` and `oscilloscope` of
  `<audio-meter>`, and the attributes `bars`, `scale`, `timebase-ms` and
  `trigger` of `<audio-meter>`; use `<audio-live>`, `<audio-spectrum>` and
  `<audio-oscilloscope>`.
- `webaudio:oscilloscopeprobe`, `webaudio:spectrumprobe`, `.selectedTimeMs` and
  `.selectedFrequency`.
- `renderLoudnessMeter`, `paintWaveformHistory`, `paintSpectrogramHistory`,
  `paintSpectrumFrame`, `paintOscilloscopeTrace` and `meterRampColor`; use
  `paintAudioMeterDisplay` and `paintLiveProjection`.
- `LiveViewController` and `createLiveViewController`; use `LiveAudioView` and
  `createLiveAudioView`.
- `renderAudioClipEditor` and `clipOfBuffer`; use `renderAudioDocument` and
  `clipFromAudioBuffer`.
- `useAudioClipPlayer`; use `AudioProvider` with `useAudioPlayer`.
- `--wm-level-analyzer-*`, `--wm-transient-analyzer-*`, `--wm-oscilloscope-*`,
  `--wm-spectrum-*`, `--wm-meter-*` and `--wameter-*`.

**Fixed:**

- A FLAC or AAC file behind an ID3 tag, and any other file taken for an MP3, was
  loud noise. The MP3 decoder now gets MPEG audio only, and Safari loads an MP3
  with a gap behind its tag.
- Without a context, many older Ogg Vorbis files had bursts of noise, Ogg and Opus
  files that were cut or damaged as well, and Vorbis and Opus files of three and
  more channels had them in another order than WAV.
- A FLAC file without a context has exactly its samples; they were a trace too
  loud. An Opus file shorter than a second ends where it should. FLAC in an Ogg
  file loads.
- `clipToWav` and `serializeWav` write the integer samples that were read. Those
  above half of full scale lost one step.
- An empty file and one without audio in it are refused with that reason.
- `detectTempo` answered 120 for every signal.
- `extractFeatures` threw for `spectralFlux` and gave zeros for the spectra.
- `mfcc`, `chroma` and `melBands` were read with the filters of the first sample
  rate and `bufferSize` a page analyzed; `loudness`, `perceptualSpread` and
  `perceptualSharpness` with those of the first sample rate.
- The `grid` of a tempo a Worker found has its methods.
- `AudioAnalysisSession.update()` answers as a new analysis would. It looked for
  onsets in the first channel only and lost the options for the tempo.
- An `AudioPlayer` in a Session sends `statechange` when the Session starts or
  stops it, and so does `<audio-player>`, which always has a Session.
- `<audio-player>` follows a change of `engine` also for a clip given by
  `.clip`.
- A click in `<audio-view>` or `<audio-clip>` moves the `<audio-player>` it
  follows, which refused it.
- Members declared in `<audio-mixer>` pass through its master.
- A clip of more than two channels keeps them while `pan` is 0.
- A player or an `AudioMixer` whose `AudioContext` was closed said that it
  played.
- The `beat` events of a loop come on each pass of a loop of one beat, and no
  longer for a beat before the loop.
- `tempoGrid` of a player takes the length of a bar from the downbeats of its
  clip.
- `<audio-playlist>` shows the length of a streamed entry once it is known, also
  after another entry became the current one, and none until then.
- A live waveform is drawn in its colour, where Chromium and WebKit drew it
  black.
- `<audio-meter>` lays out each display for the frame it has, where a small VU
  dial showed an error in its place, and a `height` under 3rem holds.
- Edits of a range and the rendering of a document keep their pace on a hidden
  page.
- In Safari a press on Play is used at once. Where the file or its samples took more
  than about five seconds, that press and every later one stayed silent.
- A streamed file plays in a Session as it plays alone. The Session moved it again
  and again, most of all in Firefox and Safari, and skipped what had not arrived.
- In Safari a streamed `<audio-player>` is silent as soon as it is paused or stopped.
  At a rate above 1 it repeated its last quarter of a second for one to two and a
  half seconds. Played again, it begins with the right place; it first let out up to
  a quarter of a second from before the pause.
- A stream of unknown length plays, and its length is shown as `—`.
- A clip that plays in a Session sounds on when the speed or the loop changes. It
  paused for up to 5 ms, and in Firefox it went on up to 16 ms late.
- `end` is told once for each start. It could be lost, or come again at every seek
  behind the end.
- An `<audio-player>` plays on through a change of `engine`. A failed change leaves
  the former engine in place.
- `<audio-view drag-mode="scrub">` sounds on an `<audio-player>` that is alone in
  its Session. It only moved the position.
- `<audio-mixer>` plays also when its members came before it was in the page, or
  after it was moved or given another context. `autoplay` starts members given with
  `.members`.
- An `<audio-playlist>` that plays through an `<audio-player>` commands that player,
  which said that it did not play.
- A playlist goes on past an entry it cannot play where `skipFailed` says so, also
  one that failed after it had loaded.
- `play()` in the turn that gives an `<audio-player>` another `.clip` starts its
  Session too. The clip sounded while `.playing` was `false`, and `pause()` did not
  stop it.
- `play()` on an `<audio-player>` that already plays leaves the sound alone. It
  started it again up to a tenth of a second earlier.
- An `<audio-player>` with a `.clip` and a `src` that failed tries the `src` again
  when it is moved in the page. It forgot the failure, and `play()` started the
  clip.
- An edited document in a loop has no holes, and no clicks between its parts at
  another sample rate or speed.
- A request to a Worker whose answer cannot be made, posted or read rejects with the
  reason, where it stayed pending. Without a Worker, `analyze(clip)` after
  `update()` reads the edited clip.
- A note on the limit of `minFreq` or `maxFreq` is counted whole in
  `computeChromagram` and `trackPitch`.
- `<audio-meter>` keeps its words whole in a small frame, and leaves out what has no
  place.
- `<audio-clip>` is hidden by `hidden`, and shows the page's outline while the
  keyboard is in it.
- An edit of a `ClipEditSession` outside the clip changes nothing there. A cut
  behind the end made the clip longer.
- `AudioClip.slice` and the edits keep the last frame of what they are given, which
  a rounding could take away.
- An `AudioRecorder` whose microphone is unplugged sends one `error` and ends the
  recording, and `stop()` returns what came before; `<audio-recorder>` gives it as
  `webaudio:recorded`. It recorded silence without end. A `MicrophoneInput` closes and
  tells `onError`, and `connect()` asks for a microphone anew.
- With `engine: 'auto'`, a decoded clip of more than ten minutes that has a
  `sourceUrl` plays from its samples where the host gave no
  `mediaAdapterFactory`. It did not play.
- `stop()` of a `BufferPlayer` also ends what a start at a later time had left
  sounding.
- An `AudioMixer` sends `end` when the last member that still played is removed.
- `decodeAudioChunked` refuses a `chunkFrames` that is no positive integer with a
  `RangeError`.
- `AudioClip.toAudioBuffer` says so when the clip is empty.
- Tab goes through the cards of `<audio-clip>` inside a shadow root.

### Bridge

**Added:**

- `ComponentHandle.stop()`, back to the beginning. Like `pause()` it gives up a
  start that still waits for the project, and an app's action `stop` does so too.
- The entry `/app`: `mountApp` runs a page of boxes, text, images and components
  over one project, with interactions, conditions, scenes, motion, a layout for
  narrow pages and a style sheet of its own. A key the page names is a press in the
  app wherever the focus is, and the app goes to the scene that its address names.
  `parseAppPage` reads one from
  untrusted data, `appPageMarkup` and `appPageSource` write one, and `AppHandle`
  acts, reads (`read`), saves, loads and exports (`exportAudio()`) it.
- Documents of an app: `AppDocument`, `parseAppDocument`,
  `browserDocumentStore`, `fileDocumentStore` and `downloadFile`.
- `Arrangement`, clip tracks along a Session, and `<arrangement-view>`, which
  edits it with a tempo lane and automation lanes.
- `scoreTempoMap`, `tempoFromBeats` and `onsetsSequence`: a tempo from a score
  or a recording, and a chart from its onsets.
- The components `pads`, `chordpad`, `lanes`, `played`, `mic`, `metronome`,
  `audio-panel` and `arrange`.
- The box `view` has the type `tab`, and `wave` and `live` have `pitch`.
- `ComponentHandle.params` and the `parameters` of `projectManifest`: a page
  turns a mounted component. `keys`, `player`, `track`, `mixer`, `rack`, `scope`
  and `level` publish parameters.
- Message outlets on the analysis components, `level`, `pitch`, `bands`, `onset`
  and `chord`, timed and at most twenty a second; and `notes` inputs on `pitch`
  and `chords`.
- Style rules, skins, fonts, a sized stage, and texts, pictures and videos
  beside the boxes, in a project's `layout`. `ComponentHandle.restyle` shows a
  change, and `resolveAsset` is asked for the pictures, the videos and the
  fonts. `styleDecorations`, `componentRules`, `componentStage` and their
  `with…` functions read and write them, and the parts `component-text`,
  `component-picture` and `component-video` are styled like any other.
- `createComponentWam` and `componentWamSource`: a component as a Web Audio
  Module.
- A component hears the MIDI devices its project follows, unless
  `midiControls: false`; `projectFollowsMidi`, `listenToMidiControls` and
  `midiControlEvent` do it for a host.
- `createComponentBench` and `projectChannelKinds`, to try a component by its
  inlets and outlets; `componentPorts` gives the names of its channels.
- The control kinds `list`, `range`, `curve`, `pad`, `wavetable`, `envelope`,
  `modmatrix`, `plot`, `canvas` and `document`.
- `data-wmc-module` on each box `mountComponent` draws, the ID of its module.
- `resolveComponentAsset` also reads a picture, a font, JSON or a binary file as
  a `Blob`, a script as its text and WebAssembly as its bytes.
- `readComponentProject(project)`, which reads a component's project whichever
  release saved it.
- `OFFICIAL_ELEMENT_TAGS`, the tags of the official components;
  `loadStyleFonts`, `controlCaption` and `padResponseTrace`, for a host that
  draws a component itself.

**Changed:**

- `/component` needs neither a DOM nor `@webmusic/ui`. `mountComponent`,
  `defineComponentElement` and what else puts a component on a page are in
  `/component/element`.
- `velocity` of `keys`, `volume` and `pan` of `player` and `track`,
  `trigger-level` of `scope` and `master-volume` of `mixer` are parameters, not
  settings.
- A key pressed in a component reaches the `mappings` and `bindings` of its
  project.
- A project's microphone opens with the first press in the component, and `ready`
  does not wait for it. The option `microphone` of `mountComponent` says otherwise.
- A project that `0.4.0` saved is read by `readComponentProject`, and
  `COMPONENT_PLUGIN_VERSION`, the version its boxes are saved in, is `2.0.0`.
- A box with a height is filled by its component; `roll`, `view`, `sheet`,
  `level`, `transients`, `chords`, `intervals`, `rhythm` and `degrees` kept
  their own height or were scaled down, and `scope` and `spectrum` were scaled
  down.
- The boxes `clip` and `live` have new identifiers,
  `webmusic.component.audio-clip` and `webmusic.component.audio-live`. A project
  with the former ones opens with them.
- `webmusic.effect` has six more types, `panner`, `limiter`, `tremolo`,
  `chorus`, `distortion` and `bitcrusher`. `webmusic.lfo` has an input `shape`,
  and with `run: 'note'` an input `notes`.
- A saved style value with a backslash in it, or one that leaves a string, a comment
  or a bracket open, is not written.

**Removed:**

- `ComponentManifest.define()`; use `defineManifestElement`.

**Fixed:**

- A mounted component decodes an MP3 with the browser's decoder;
  `resolveComponentAsset` takes the context for it.
- `projectManifest` finds the ports of a project whose modules are in the
  context of its output.
- A component mounted with `place` takes its pointer and key listeners off the
  page when it is destroyed.
- A hosted Web Audio Module plays a note on the Session's clock at its time, where
  it played it at once. One whose worklet does not load is listed as unresolved,
  and the rest of the project opens.
- `mountComponent` works in a page that registered an Element under a tag of its
  own.
- `mountComponent` leaves nothing in its host, and releases what it held, when a
  component cannot be placed.
- An address given to `componentPageSource` cannot end its script.
- `encodeScore` answers `undefined` for a score that is too large, as its reference
  says. It rejected.
- `componentAssetMediaType` and `componentAssetDataUri`, and the assets a component
  carries, no longer take a name such as `constructor` for one they know.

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
