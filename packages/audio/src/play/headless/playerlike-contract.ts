// ============================================================================
// Compile-time assertion that the audio-family player structurally satisfies
// the kernel PlayerLike playback control contract (@webmusic/kernel/player),
// mirroring packages/score/src/play/headless/playerlike-contract.ts.
//
// Pure type-level module: it emits no runtime code and is imported from the
// headless entry solely so the architecture checker's reachability gate sees
// it. If AudioClipPlayer drifts from the contract or from a capability tier
// it advertises, the `Satisfies` constraints below fail typecheck.
// ============================================================================

import type {PlaybackTransport} from '@webmusic/kernel/drivers';
import type {
  DisposablePlayerLike,
  PlayerLike,
  RateControlledPlayerLike,
  StatefulPlayerLike,
  TimedPlayerLike,
  VolumeControlledPlayerLike,
} from '@webmusic/kernel/player';
import type {AudioPlayer} from './audio-player';
import type {AudioClipPlayer} from './player';

type Satisfies<T extends U, U> = T;

export type PlayerLikeKernelContract = [
  Satisfies<AudioClipPlayer, PlayerLike>,
  // Capability tiers the player advertises (non-optional members). A guard
  // like isTimedPlayer() must keep returning true for this player.
  Satisfies<AudioClipPlayer, TimedPlayerLike>,
  Satisfies<AudioClipPlayer, StatefulPlayerLike>,
  Satisfies<AudioClipPlayer, RateControlledPlayerLike>,
  Satisfies<AudioClipPlayer, VolumeControlledPlayerLike>,
  Satisfies<AudioClipPlayer, DisposablePlayerLike>,
  // The unified player is Audio's counterpart of ScorePlayer (DEC-153): it
  // meets the same tiers and is the transport the browser drivers move
  // (DEC-165).
  Satisfies<AudioPlayer, PlayerLike>,
  Satisfies<AudioPlayer, TimedPlayerLike>,
  Satisfies<AudioPlayer, StatefulPlayerLike>,
  Satisfies<AudioPlayer, RateControlledPlayerLike>,
  Satisfies<AudioPlayer, DisposablePlayerLike>,
  Satisfies<AudioPlayer, PlaybackTransport>,
];
