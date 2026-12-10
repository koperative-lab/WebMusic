// Public entry for the analysis-worker protocol: the message shapes exchanged
// between `@webmusic/audio/analyze/worker-client` and the worker runtime at
// `@webmusic/audio/analyze/worker`, mirroring the score family's worker trio.
// The implementation lives in the headless layer (DEC-172).
export * from './headless/worker-protocol';
