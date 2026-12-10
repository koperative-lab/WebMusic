// ============================================================================
// @webmusic/audio/analyze/render — the painters of <audio-meter> (DEC-167).
//
// Each draws one snapshot of the Headless `AudioMeterDisplay` into a canvas
// the caller owns, with a palette of resolved colours. `<audio-meter>`
// composes them with `AudioMeterController` and the UI Kit's canvas stage; a
// page can compose them itself. `@webmusic/audio/view/render` re-exports these
// names from here, where they were until the meter moved into Analyze.
// ============================================================================

export {
  createAudioMeterPainter,
  paintAudioMeterDisplay,
  paintVuMeter,
  paintLoudnessMeter,
  paintPpmMeter,
  paintPeakMeter,
  paintLoudnessHistory,
  paintRtaBands,
  paintStereometer,
  paintTuner,
  vuDialLayout,
  defaultAudioMeterPalette,
  meterHueColor,
  parseCssColor,
  VU_SCALE_MARKS,
  type AudioMeterFrame,
  type AudioMeterPainter,
  type AudioMeterPalette,
  type AudioMeterTheme,
} from './meter-display';
