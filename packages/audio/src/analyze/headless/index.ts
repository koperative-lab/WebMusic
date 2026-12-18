// ============================================================================
// @webmusic/audio/analyze/headless — stateful analysis engines without Custom
// Elements or a visual skin.
//
//   createRealtimeAnalyzer — a live main-thread AnalyserNode tap (owns a timer,
//                            ring buffers, and a pitch detector).
//   createAudioAnalysisSession — incremental analysis over an evolving clip;
//                            `update` recomputes only what a sample edit touched.
//   createTempoTracker — sample-clock tempo and beat tracking over consecutive PCM blocks.
//   createMicrophoneTempoTracker — explicit microphone or MediaStream input via AudioWorklet.
//
// No DOM — pair with your own UI, or the styled Components at
// `@webmusic/audio/analyze/element`. The one-shot analyzers live at the
// `@webmusic/audio/analyze` package root.
// ============================================================================

export {
  createRealtimeAnalyzer,
  type RealtimeAnalyzer,
  type RealtimeAnalyzerOptions,
  type RealtimeFrame,
  type RealtimeSource,
} from './realtime';

export {
  createAudioAnalysisSession,
  type AudioAnalysisSession,
  type AudioAnalysisSessionOptions,
} from './session';

export {
  createTempoTracker,
  type TempoTracker,
  type TempoTrackerOptions,
  type TempoTrackerSnapshot,
} from './tempo-tracker';

export {
  createMicrophoneTempoTracker,
  type CalibrationSource,
  type MicrophoneTempoTracker,
  type MicrophoneTempoTrackerOptions,
  type MicrophoneTempoTrackerSnapshot,
} from './microphone-tempo';
export type {TempoTiming, TempoTimingOptions} from './tempo-timing';
export type {MicrophoneLatencyCalibration} from './tempo-latency';
export type {CalibrationPersistenceOptions, CalibrationStorage} from './calibration-store';
export type {BeatConnectionTarget, BeatSocket} from './beat-connection';
export {createNetworkBeatRelay, type NetworkBeatRelay, type NetworkBeatRelayOptions} from './beat-protocol';
export type {BeatConsensusOptions} from './beat-quorum';
export {
  createNetworkBeatSync,
  type NetworkBeatSync,
  type NetworkBeatOptions,
  type NetworkBeatState,
  type NetworkBeatStats,
} from './network-beat-sync';
export {
  createDeviceClockSync,
  type DeviceClockSync,
  type DeviceClockOptions,
  type DeviceClockEstimate,
  type DeviceClockExchange,
} from './device-clock-sync';

export {
  createTransientDetector,
  type TransientDetector,
  type TransientInput,
  type TransientObservation,
} from './transient';
