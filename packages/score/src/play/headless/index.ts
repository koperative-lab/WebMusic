// ============================================================================
// @webmusic/score/play/headless: the Headless classes that play a score, with
// what they make sound and what drives them. No DOM, no Custom Elements and no
// styles; browser input is bound in `@webmusic/score/play/drivers`.
//
// Play does several jobs, so each has an address of its own under this one:
//   /player      play a score, and what paces a player
//   /instrument  what sounds a note
//   /effect      what changes the sound after the instrument
//   /mixer       several parts together
//   /modulation  what moves a parameter over time
//   /midi        MIDI devices, in and out
//   /recorder    record what is played
// This entry exports them all, and either address gives the same classes. A
// new name goes into one group, never here.
//
// Offline rendering, WAV and every other stateless function are the API's,
// `@webmusic/score/play` (DEC-172, DEC-173).
// ============================================================================

export * from './groups/player';
export * from './groups/instrument';
export * from './groups/effect';
export * from './groups/mixer';
export * from './groups/modulation';
export * from './groups/midi';
export * from './groups/recorder';

import type {PlayerLikeKernelContract} from './playerlike-contract';

// Keep the compile-time kernel contract reachable without emitting a bare
// runtime import into otherwise side-effect-free bundles.
type _PlayerLikeKernelContractAnchor = PlayerLikeKernelContract;
