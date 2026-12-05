/**
 * Reviewed Headless + UI Kit contract for the public Score and Audio
 * Components. Keep this list explicit: adding an element is an
 * architecture decision, not something a directory glob should approve.
 *
 * `ui` names the published presenter subpaths the element is expected to
 * reach through static runtime imports. The union of the reviewed
 * closures is checked against the public `@webmusic/ui` subpaths in
 * package-policy.mjs. Behavior-only elements deliberately have no visible
 * presenter.
 */
export const elementCompositionPolicy = Object.freeze([
  entry('Score', 'Play', 'score-player', 'packages/score/src/play/element/score-player.ts', ['controls', 'status']),
  entry('Score', 'Play', 'score-rack-control', 'packages/score/src/play/element/score-rack-control.ts', ['controls', 'status']),
  // Declaration only: it renders nothing, so it has no presenter to reach.
  entry('Score', 'Play', 'score-rack-part', 'packages/score/src/play/element/score-rack-part.ts', [], true),
  entry('Score', 'Play', 'score-effect', 'packages/score/src/play/element/score-effect.ts', [], true),
  entry('Score', 'Play', 'score-recorder', 'packages/score/src/play/element/score-recorder.ts', ['controls', 'signal', 'status']),
  entry('Score', 'Play', 'score-note-input', 'packages/score/src/play/element/score-note-input.ts', ['controls', 'pitch']),
  entry('Score', 'Play', 'score-synth-panel', 'packages/score/src/play/element/score-synth-panel.ts', ['controls', 'signal', 'envelope', 'eq', 'status']),
  // DEC-108: a metronome over the Session's musical time, and a score rendered offline to audio.
  entry('Score', 'Play', 'score-metronome', 'packages/score/src/play/element/score-metronome.ts', ['controls', 'signal']),

  entry('Score', 'Analyze', 'score-chord', 'packages/score/src/analyze/element/score-chord.ts', ['stage']),
  entry('Score', 'Analyze', 'score-interval', 'packages/score/src/analyze/element/score-interval.ts', ['stage']),
  entry('Score', 'Analyze', 'score-scale', 'packages/score/src/analyze/element/score-scale.ts', ['stage']),
  entry('Score', 'Analyze', 'score-rhythm', 'packages/score/src/analyze/element/score-rhythm.ts', ['stage']),

  entry('Score', 'View', 'score-view', 'packages/score/src/view/element/score-view.ts', ['stage', 'status']),
  entry('Score', 'View', 'score-grid', 'packages/score/src/view/element/score-grid.ts', ['controls', 'pitch', 'status', 'timeline']),
  entry('Score', 'View', 'score-sheet', 'packages/score/src/view/element/score-sheet.ts', ['controls', 'status']),
  entry('Score', 'View', 'score-pitch', 'packages/score/src/view/element/score-pitch.ts', ['pitch', 'status']),

  entry('Audio', 'Play', 'audio-player', 'packages/audio/src/play/element/audio-player.ts', ['controls', 'status']),
  entry('Audio', 'Play', 'audio-playlist', 'packages/audio/src/play/element/audio-playlist.ts', ['controls', 'status']),
  entry('Audio', 'Play', 'audio-mixer', 'packages/audio/src/play/element/audio-mixer.ts', ['controls', 'status']),
  entry('Audio', 'Play', 'audio-effect', 'packages/audio/src/play/element/audio-effect.ts', [], true),
  entry('Audio', 'Play', 'audio-recorder', 'packages/audio/src/play/element/audio-recorder.ts', ['controls', 'signal', 'status']),
  // DEC-108: the microphone as a source a tool taps, and the parameters of a player and its inserts.
  entry('Audio', 'Play', 'audio-microphone', 'packages/audio/src/play/element/audio-microphone.ts', ['controls', 'signal', 'status']),
  entry('Audio', 'Play', 'audio-panel', 'packages/audio/src/play/element/audio-panel.ts', ['controls']),
  entry('Audio', 'Analyze', 'audio-level-analyzer', 'packages/audio/src/analyze/element/audio-level-analyzer.ts', ['controls', 'signal', 'status']),
  entry('Audio', 'Analyze', 'audio-meter', 'packages/audio/src/analyze/element/audio-meter.ts', ['stage']),
  entry('Audio', 'Analyze', 'audio-oscilloscope', 'packages/audio/src/analyze/element/audio-oscilloscope.ts', ['controls', 'signal', 'status']),
  entry('Audio', 'Analyze', 'audio-spectrum-analyzer', 'packages/audio/src/analyze/element/audio-spectrum-analyzer.ts', ['controls', 'signal', 'status']),
  entry('Audio', 'Analyze', 'audio-transient-analyzer', 'packages/audio/src/analyze/element/audio-transient-analyzer.ts', ['controls', 'signal', 'status']),

  entry('Audio', 'View', 'audio-view', 'packages/audio/src/view/element/audio-view.ts', ['stage', 'status', 'signal']),
  entry('Audio', 'View', 'audio-clip-view', 'packages/audio/src/view/element/audio-clip-view.ts', ['controls', 'status']),
  entry('Audio', 'View', 'audio-live-view', 'packages/audio/src/view/element/audio-live-view.ts', ['stage']),
]);

/** Main presenters available without a domain Element consumer. */
export const standaloneUiPresenters = Object.freeze(['minimap', 'playlist', 'track-list', 'timeline', 'controls', 'signal', 'transport', 'recorder', 'mixer', 'level-analyzer', 'oscilloscope', 'spectrum-analyzer', 'transient-analyzer', 'meter', 'panel', 'parameter', 'macro', 'lfo', 'note', 'analysis', 'harmony', 'workbench']);

/**
 * Musical editing surfaces own their focus entry and keyboard interpretation.
 * Piano-roll grid editing, sheet notation editing and waveform ranges are not
 * stage sliders. Exempt
 * only this literal write at this reviewed owner; slider/value ARIA and any
 * other tabindex owner are still checked across the complete closure.
 */
export function sourceWithoutOwnedFocusWrite(tag, source, text) {
  // Editing surfaces leave the tab order while read-only; each removal is the
  // same owner withdrawing its own focus entry, never a second ARIA owner.
  if (tag === 'audio-view' && source === 'packages/audio/src/view/render/waveform-editor.ts') {
    return text.replace("surface.setAttribute('tabindex', '0');", '').replace("surface.removeAttribute('tabindex');", '');
  }
  if (tag === 'audio-clip-view' && source === 'packages/audio/src/view/render/audio-clip.ts') {
    return text.replace("viewport.setAttribute('tabindex', '0');", '').replace("viewport.removeAttribute('tabindex');", '');
  }
  if (tag === 'score-sheet' && source === 'packages/score/src/view/render/score-sheet.ts') {
    return text.replace("viewport.setAttribute('tabindex', '0');", '').replace("viewport.removeAttribute('tabindex');", '');
  }
  if (tag !== 'score-grid' || source !== 'packages/score/src/view/render/score-grid.ts') return text;
  return text.replace("svg.setAttribute('tabindex', '0');", '').replace("svg.removeAttribute('tabindex');", '');
}

function entry(family, capability, tag, source, ui, behaviorOnly = false) {
  return Object.freeze({family, capability, tag, source, ui: Object.freeze(ui), behaviorOnly});
}
