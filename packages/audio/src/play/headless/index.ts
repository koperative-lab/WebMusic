// ============================================================================
// @webmusic/audio/play/headless: the Headless classes that play, mix and record
// sound. No DOM and no Custom Elements: they work in any framework, or none.
//
// Play does several jobs, so each has an address of its own under this one:
//   /player      play recordings
//   /instrument  voices that compute their samples
//   /effect      what changes the sound of a player
//   /mixer       several clips or players together
//   /recorder    take live sound in
//   /buffer      named sample memory, and what plays and records it
// This entry exports them all, and either address gives the same classes. A
// new name goes into one group, never here.
//
// Offline rendering and every other stateless function are the API's,
// `@webmusic/audio/play`; decoding and WAV are `@webmusic/audio/io`'s.
// ============================================================================

export * from './groups/player';
export * from './groups/instrument';
export * from './groups/effect';
export * from './groups/mixer';
export * from './groups/recorder';
export * from './groups/buffer';

// Kernel's, kept here for code written against this entry (DEC-160). Their
// address is `@webmusic/kernel/parameter`.
export {parameterGroupsOf, watchParameterGroups, type ParameterGroup} from './parameter-groups';

import type {PlayerLikeKernelContract} from './playerlike-contract';

// Keep the compile-time kernel contract reachable without emitting a bare
// runtime import into otherwise side-effect-free bundles.
type _PlayerLikeKernelContractAnchor = PlayerLikeKernelContract;
