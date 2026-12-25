// @webmusic/kernel/module
//
// What a module is and where it lives: its context and registry, the base
// class, modules inside modules, voices, channels, racks, sinks, musical time
// and offline render. Four subjects have an address of their own, and this
// entry exports them too, so that either address gives the same classes.
export * from './port';
export * from './parameter';
export * from './modulation';
export * from './project';

export * from './module/capability';
export * from './module/registry';
export * from './module/context';
export * from './module/provider-scope';
export * from './module/graph-module';
export * from './module/module-control';
export * from './module/conformance';
export * from './module/nested';
export * from './module/multichannel';
export * from './module/voices';
export * from './module/note-maker';
export * from './module/musical-time';
export {
  GridReader, nextPlace, nextTempoPlace, passTimeAt, transportPasses,
  type GridLine, type GridReaderOptions, type GridTime, type NextPlaceOptions, type PlaceAhead, type TransportTime,
} from './module/transport-reader';
export * from './module/rack';
export * from './module/sinks';
export * from './module/offline-render';
export * from './module/osc';
export * from './module/wam';
