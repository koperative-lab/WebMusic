// @webmusic/kernel/port
//
// What crosses a connection between two modules, and the ports it crosses:
// audio, notes, messages, control, transport and source, with the lease that
// takes a connection away. `/module` exports the same names.

export * from './module/lease';
export * from './module/port';
export * from './module/audio-port';
export * from './module/note-port';
export * from './module/message';
export * from './module/source-port';
export * from './module/source-relay';
export * from './module/control-port';
export * from './module/transport-port';
