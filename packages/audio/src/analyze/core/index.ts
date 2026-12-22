// Internal reusable analysis algorithms. This directory is deliberately not a
// public package subpath yet; `../api` selects the stable public surface.
export {computePeaks, type ComputePeaksOptions} from './peaks';
export {measureLoudness, type LoudnessOptions} from './loudness';
export {
  computeSpectrogram,
  createFftJsBackend,
  type FFTBackend,
  type SpectrogramOptions,
} from './spectrogram';
export {
  detectOnsets,
  detectOnsetEvents,
  histogramOnsetIntervals,
  type OnsetEvent,
  type OnsetOptions,
  type OnsetIntervalBin,
  type OnsetIntervalHistogramOptions,
} from './onsets';
export {NOTE_ONSET_FRAMES_PER_STEP, detectNoteOnsets, noteOnsetSteps, type NoteOnset, type NoteOnsetOptions} from './note-onsets';
export {detectDrumHits, type DrumHit, type DrumHitOptions, type DrumKind} from './drums';
export {detectDownbeats, type DownbeatOptions, type DownbeatResult} from './downbeats';
export {detectAudioKey, computeChromagram, keyFromChroma, type KeyOptions} from './key';
export {detectTempo, type TempoEngine, type TempoOptions} from './tempo';
export {detectPitch, type PitchDetection, type PitchDetectionOptions} from '../../core/dsp/fundamental';
export {trackPitch, segmentPitchNotes, type PitchEngine, type PitchNoteOptions, type PitchOptions} from './pitch';
export {verifyPitchCurve, type PitchTarget, type PitchVerificationOptions, type PitchCheck, type PitchVerification} from './verify-pitch';
export {
  computeChromaFrames,
  chromaFromSpectrum,
  type ChromaFrames,
  type ChromaOptions,
  type ChromaSpectrumOptions,
} from './chroma';
export {
  chordFromChroma,
  detectAudioChords,
  type AudioChordCandidate,
  type AudioChordOptions,
  type AudioChordResult,
  type AudioChordSegment,
  type ChordOptions,
  type ChordQuality,
} from './chords';
export {
  measureStereo,
  trackStereo,
  measureStereoBands,
  type StereoBand,
  type StereoBandOptions,
  type StereoField,
  type StereoTrack,
  type StereoTrackOptions,
} from './stereo';
export {
  detectSections,
  type AudioSection,
  type SectionAnalysis,
  type SectionOptions,
  type SectionRole,
} from './sections';
export {
  computeBandEnvelopes,
  BAND_FLOOR_DECIBELS,
  type BandEnvelopeOptions,
  type BandEnvelopes,
} from './bands';
export {
  trackParts,
  PART_NAMES,
  type PartActivity,
  type PartName,
  type PartOptions,
} from './parts';
export type {AnalysisInput} from './signal';
export {extractFeatures, DEFAULT_FEATURES, AUDIO_FEATURE_NAMES, type AudioFeatureName, type ExtractFeaturesOptions} from './features';
export {summarizeClip, type ClipSummary} from './summary';
export type {
  AudioAnalysisResult,
  AudioAnalysisTask,
  AudioFeatureFrames,
  AudioKeyResult,
  LoudnessResult,
  PitchNote,
  PitchTrackResult,
  SpectrogramData,
  TempoResult,
} from './types';
export {ANALYSIS_KINDS, analysisItems, analysisMessage, type AnalysisKind, type AnalysisResult} from './analysis-messages';
