// ============================================================================
// @webmusic/audio/analyze/headless — stateful analysis engines without Custom
// Elements or a visual skin.
//
//   createRealtimeAnalyzer — a live main-thread AnalyserNode tap (owns a timer,
//                            ring buffers, and a pitch detector).
//   createAudioAnalysisSession — incremental analysis over an evolving clip;
//                            `update` recomputes only what a sample edit touched.
//   AudioMeterController, AudioMeterDisplay — <audio-meter>'s analyser tap and
//                            its per-type reductions (DEC-167); the painters
//                            are at `@webmusic/audio/analyze/render`.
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

export {
  createTransientDetector,
  type TransientDetector,
  type TransientDetectorOptions,
  type TransientInput,
  type TransientObservation,
} from './transient';
// The job that sends them; what it finds and the messages it writes are the API's (DEC-172).
export {AnalysisJob, createAnalysisPlugins, type AnalysisJobOptions} from './job';

// <audio-meter>'s Headless half (DEC-167). Its arithmetic is the API's (DEC-172).
export {
  AudioMeterController,
  createAudioMeterController,
  type AudioMeterControllerOptions,
  type AudioMeterConfiguration,
  type AudioMeterLevelFrame,
  type AudioMeterStereoFrame,
  type AudioMeterFrequencyInfo,
} from './meter';

export {
  AudioMeterDisplay,
  createAudioMeterDisplay,
  LoudnessEstimator,
  LoudnessHistogram,
  type AudioMeterDisplayOptions,
  type AudioMeterDisplaySource,
  type AudioMeterDisplaySnapshot,
  type AudioMeterDisplayType,
  type AudioMeterFrequencyScale,
  type AudioMeterLoudnessMode,
  type AudioMeterTrigger,
  type AudioMeterVuSnapshot,
  type AudioMeterLoudnessSnapshot,
  type AudioMeterPpmSnapshot,
  type AudioMeterPpmChannel,
  type AudioMeterRtaSnapshot,
  type AudioMeterBandResolution,
  type AudioMeterStereometerSnapshot,
  type AudioMeterPeakSnapshot,
  type AudioMeterPeakChannel,
  type AudioMeterHistorySnapshot,
  type AudioMeterTunerSnapshot,
} from './meter-display';

// ---- Analysis worker client (stateful; also `/analyze/worker-client`) ----
export {
  createAnalysisWorker,
  configureAnalysisWorkerScriptUrl,
  type AnalysisWorkerClient,
  type AnalysisWorkerFactory,
  type AnalysisWorkerLike,
  type AnalyzeCallOptions,
} from './worker-client';

export {acquireAudioAnalysis, type AudioAnalysisLease} from './shared';
export {acquireAudioTimeline, createAudioFrameReader, type AudioFrameReader} from './timeline';
export type {AudioFrameOptions, AudioTimeline, AudioTimelineData, AudioTimelineOptions} from '../core/timeline';
