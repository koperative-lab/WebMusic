export type UiCompositionStatus = 'composed' | 'partial' | 'extract' | 'behavior';

export interface UiCompositionEntry {
  family: 'Score' | 'Audio';
  capability: 'Play' | 'Analyze' | 'View';
  tag: string;
  headless: string;
  ui: string;
  status: UiCompositionStatus;
  /** The visible presenter is imported from the published @webmusic/ui package. */
  publishedUi?: true;
  href: string;
}

/**
 * The complete visual/behavioral element inventory for the unified docs.
 * This is intentionally explicit: the UI Kit page uses it as a migration
 * ledger while production elements move toward Headless + UI Kit composition.
 */
export const UI_COMPOSITION_CATALOG: readonly UiCompositionEntry[] = [
  {family: 'Score', capability: 'Play', tag: 'score-player', headless: 'ScorePlayer / RackTransportController', ui: '@webmusic/ui controls · status; package-owned strip of a play toggle, a seek slider and the clock · preset/rack shell', status: 'composed', publishedUi: true, href: '/score/element/play/score-player/'},
  {family: 'Score', capability: 'Play', tag: 'score-rack-control', headless: 'Rack', ui: '@webmusic/ui controls · status; package-owned desk of upright sliders with mute and solo toggles', status: 'composed', publishedUi: true, href: '/score/element/play/score-rack-control/'},
  {family: 'Score', capability: 'Play', tag: 'score-rack-part', headless: 'Rack member (score + Sound)', ui: 'Declaration only; renders nothing — documented on the desk it belongs to', status: 'behavior', href: '/score/element/play/score-rack-control/'},
  {family: 'Score', capability: 'Play', tag: 'score-effect', headless: 'Effect recipe + InsertChain slot', ui: 'Nonvisual insert declaration; panels borrow its realized parameters', status: 'behavior', href: '/score/element/play/score-effect/'},
  {family: 'Score', capability: 'Play', tag: 'score-recorder', headless: 'ScoreRecorderSession + recordedNotesToScore (API)', ui: '@webmusic/ui controls · signal · status; package-owned strip to record, play and export with a live level', status: 'composed', publishedUi: true, href: '/score/element/play/score-recorder/'},
  {family: 'Score', capability: 'Play', tag: 'score-note-input', headless: 'NoteInputController · occurrence-safe module routing · note-input-model pitch mapping', ui: '@webmusic/ui controls · keyboard; package-owned surface of a played keyboard, held buttons for pads and chords, and a toggle for musical typing', status: 'composed', publishedUi: true, href: '/score/element/play/score-note-input/'},
  {family: 'Score', capability: 'Play', tag: 'score-synth-panel', headless: 'ParamLfoController + ParameterMacroController + shared ParamSurface · legacy LfoController + EqController + SynthPanelAudioGraph', ui: '@webmusic/ui controls · signal · envelope · EQ · status; package-owned sections, parameter and macro dials and an LFO of a toggle, tabs, dials and a trace', status: 'composed', publishedUi: true, href: '/score/element/play/score-synth-panel/'},
  {family: 'Score', capability: 'Play', tag: 'score-metronome', headless: 'Lookahead clicks on the Session\'s MusicalTimeSource or its own tempo + Kernel\'s appendTap/tapTempo', ui: '@webmusic/ui toggle, steps, number and button in the package\'s strip', status: 'composed', publishedUi: true, href: '/score/element/play/score-metronome/'},

  {family: 'Score', capability: 'View', tag: 'score-view', headless: 'createScoreView + read-only createScoreViewEditing + createPianoRollLayout + player binding', ui: '@webmusic/ui stage · status · three score surfaces', status: 'composed', publishedUi: true, href: '/score/element/view/score-view/'},
  {family: 'Score', capability: 'View', tag: 'score-grid', headless: 'createScoreViewEditing + mountScoreGrid + player binding', ui: '@webmusic/ui toggles, buttons, menus, text fields and numbers in the grid\'s toolbar and note-values card, and status; the package draws the piano-roll grid', status: 'composed', publishedUi: true, href: '/score/element/view/score-grid/'},
  {family: 'Score', capability: 'View', tag: 'score-pitch', headless: 'ActiveNoteTracker + pitch projections + player binding', ui: '@webmusic/ui pitch · status · keyboard/staff/fretboard', status: 'composed', publishedUi: true, href: '/score/element/view/score-pitch/'},
  {family: 'Score', capability: 'View', tag: 'score-sheet', headless: 'createScoreViewEditing + mountScoreSheet + sheet editing operations + player binding', ui: '@webmusic/ui status; package-owned engraved pages and notation toolbar', status: 'composed', publishedUi: true, href: '/score/element/view/score-sheet/'},
  {family: 'Score', capability: 'View', tag: 'score-live', headless: 'createLiveNoteView + paintLiveNotes + player binding', ui: '@webmusic/ui CanvasStage · RAF/DPR/status', status: 'composed', publishedUi: true, href: '/score/element/view/score-live/'},

  {family: 'Score', capability: 'Analyze', tag: 'score-chord', headless: 'inspectScoreChords or held-note inspection + explicit key context', ui: '@webmusic/ui stage · canvas displays: name, track, wheel, tonnetz', status: 'composed', publishedUi: true, href: '/score/element/analyze/score-chord/'},
  {family: 'Score', capability: 'Analyze', tag: 'score-interval', headless: 'analyzeIntervals + written/sounding pitch evidence', ui: '@webmusic/ui stage · canvas displays: clock, ladder, contour', status: 'composed', publishedUi: true, href: '/score/element/analyze/score-interval/'},
  {family: 'Score', capability: 'Analyze', tag: 'score-scale', headless: 'inspectScale + explicit tonic and scale form', ui: '@webmusic/ui stage · canvas displays: chroma, necklace, keyscape', status: 'composed', publishedUi: true, href: '/score/element/analyze/score-scale/'},
  {family: 'Score', capability: 'Analyze', tag: 'score-rhythm', headless: 'inspectScoreRhythm + explicit meter grouping', ui: '@webmusic/ui stage · canvas displays: necklace, grid, radar', status: 'composed', publishedUi: true, href: '/score/element/analyze/score-rhythm/'},

  {family: 'Audio', capability: 'Play', tag: 'audio-player', headless: 'AudioPlayer + selected clip/queue/mix backend', ui: '@webmusic/ui controls · status; package-owned strip of a play toggle, a seek slider and the clock', status: 'composed', publishedUi: true, href: '/audio/element/play/audio-player/'},
  {family: 'Audio', capability: 'Play', tag: 'audio-playlist', headless: 'AudioPlaylist', ui: '@webmusic/ui controls · status; package-owned queue of step buttons, a play toggle, a seek slider and a numbered list with per-entry state', status: 'composed', publishedUi: true, href: '/audio/element/play/audio-playlist/'},
  {family: 'Audio', capability: 'Play', tag: 'audio-mixer', headless: 'AudioMixer', ui: '@webmusic/ui controls · status; package-owned desk of upright sliders with mute and solo toggles and transport buttons', status: 'composed', publishedUi: true, href: '/audio/element/play/audio-mixer/'},
  {family: 'Audio', capability: 'Play', tag: 'audio-effect', headless: 'Effect recipe + InsertChain slot', ui: 'Nonvisual insert declaration; panels borrow its realized parameters', status: 'behavior', href: '/audio/element/play/audio-effect/'},
  {family: 'Audio', capability: 'Play', tag: 'audio-recorder', headless: 'AudioRecorder', ui: '@webmusic/ui controls · signal · status; package-owned strip to record, play and export with a live level', status: 'composed', publishedUi: true, href: '/audio/element/play/audio-recorder/'},
  {family: 'Audio', capability: 'Play', tag: 'audio-microphone', headless: 'MicrophoneInput, shared per AudioContext, at its audio port output', ui: '@webmusic/ui toggle, level and status in the package\'s strip', status: 'composed', publishedUi: true, href: '/audio/element/play/audio-microphone/'},
  {family: 'Audio', capability: 'Play', tag: 'audio-panel', headless: 'The borrowed ParamSurface of a target and of each InsertChain instance', ui: '@webmusic/ui controls; package-owned dials, one captioned group for the target and for each insert', status: 'composed', publishedUi: true, href: '/audio/element/play/audio-panel/'},
  {family: 'Audio', capability: 'View', tag: 'audio-view', headless: 'AudioTimeline + renderer binding', ui: '@webmusic/ui stage · SurfaceSlider · status · signal level; waveform/spectrogram surface and a level meter', status: 'composed', publishedUi: true, href: '/audio/element/view/audio-view/'},
  {family: 'Audio', capability: 'View', tag: 'audio-clip', headless: 'AudioViewEditing over a borrowed AudioClipEditor + clip edit builders', ui: '@webmusic/ui buttons, toggles, menus, numbers and a dial in the clip render adapter\'s toolbar, cards and gain HUD, and status; the adapter draws the waveform lanes and marks', status: 'composed', publishedUi: true, href: '/audio/element/view/audio-clip/'},
  {family: 'Audio', capability: 'View', tag: 'audio-live', headless: 'LiveViewController + LiveScrollBuffer over a borrowed analyser', ui: '@webmusic/ui CanvasStage · RAF/DPR/status; live render adapter', status: 'composed', publishedUi: true, href: '/audio/element/view/audio-live/'},
  {family: 'Audio', capability: 'Analyze', tag: 'audio-level', headless: 'createRealtimeAnalyzer + borrowed player analyser', ui: '@webmusic/ui stage · timeline and readout painters, with no control in the frame (DEC-166, DEC-167)', status: 'composed', publishedUi: true, href: '/audio/element/analyze/audio-level/'},
  {family: 'Audio', capability: 'Analyze', tag: 'audio-meter', headless: 'AudioMeterController + AudioMeterDisplay over an owned/borrowed analyser', ui: '@webmusic/ui stage · VU, PPM, peak, loudness, loudness history, band level, stereometer and tuner painters in the Analyze tools\' frame (DEC-167)', status: 'composed', publishedUi: true, href: '/audio/element/analyze/audio-meter/'},
  {family: 'Audio', capability: 'Analyze', tag: 'audio-oscilloscope', headless: 'createRealtimeAnalyzer + borrowed player analyser', ui: '@webmusic/ui stage · trace and readout painters, with no control in the frame (DEC-166)', status: 'composed', publishedUi: true, href: '/audio/element/analyze/audio-oscilloscope/'},
  {family: 'Audio', capability: 'Analyze', tag: 'audio-spectrum', headless: 'createRealtimeAnalyzer + borrowed player analyser', ui: '@webmusic/ui stage · curve and readout painters, with no control in the frame (DEC-166)', status: 'composed', publishedUi: true, href: '/audio/element/analyze/audio-spectrum/'},
  {family: 'Audio', capability: 'Analyze', tag: 'audio-transient', headless: 'createTransientDetector + borrowed player analyser', ui: '@webmusic/ui stage · timeline and readout painters, with no control in the frame (DEC-166)', status: 'composed', publishedUi: true, href: '/audio/element/analyze/audio-transient/'},
] as const;

export const UI_STATUS_LABELS: Readonly<Record<UiCompositionStatus, string>> = {
  composed: 'Composed',
  partial: 'Partial',
  extract: 'Needs headless extraction',
  behavior: 'Behavior only',
};

export const UI_STATUS_DESCRIPTIONS: Readonly<Record<UiCompositionStatus, string>> = {
  composed: 'The Element class routes reusable domain state or algorithms through public Core/Headless APIs, while retaining only instance-specific orchestration.',
  partial: 'A model, presenter or callback boundary exists, but the Element class still owns important state, resources or domain glue.',
  extract: 'The element still couples its domain state or resource lifecycle to the visible UI and needs a reusable Headless owner.',
  behavior: 'The element intentionally exposes behavior and lifecycle without a visible presenter.',
};
