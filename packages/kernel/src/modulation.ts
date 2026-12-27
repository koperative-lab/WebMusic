// @webmusic/kernel/modulation
//
// What moves a parameter over time: LFO, envelope and follower, an envelope on a level, the bus that
// adds them to an AudioParam, macros, and a modulation's depth, routes and
// matrix. An LFO in time with a Session is `SessionLFO`, `/session`'s.
// `/module` exports the same names.

export * from './module/control';
export * from './module/param-audio';
export * from './module/param-macro';
export * from './module/modulation-depth';
export * from './module/modulation-edit';
export * from './module/modulation-routes';
export * from './module/modulation-matrix';
export {AmplitudeEnvelope, type EnvelopeBlock} from './block/envelope';
