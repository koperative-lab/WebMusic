import React, {createContext, useContext, useEffect, useLayoutEffect, useRef, useState} from 'react';
import type {AudioClip} from '../core';
import {createAudioPlayer, type AudioPlayer, type AudioPlayerOptions, type PlayerTimeUpdate} from '../play/headless';

/** The props of `AudioProvider`: the clip its children play and view. */
export interface AudioProviderProps {
  clip: AudioClip;
  playerOptions?: AudioPlayerOptions;
  children: React.ReactNode;
}

const ClipContext = createContext<AudioClip | null>(null);
const PlayerContext = createContext<AudioPlayer | null>(null);
const CursorContext = createContext<PlayerTimeUpdate | null>(null);

// As in Score's ScoreProvider: the player is made in a commit-phase effect,
// never during render, so StrictMode's mount → cleanup → remount ends with a
// live player and a discarded render leaks none. useLayoutEffect keeps the
// pre-player commit from painting; during SSR fall back to useEffect — the
// provider renders nothing on the server either way.
const useIsomorphicLayoutEffect = typeof document !== 'undefined' ? useLayoutEffect : useEffect;

/** The clip and the player always come from the same effect commit. */
interface ProvidedPlayback {
  clip: AudioClip;
  player: AudioPlayer;
}

/**
 * Own one `AudioPlayer` for one clip and provide both, with the player's
 * position, to the components inside (DEC-173), as `ScoreProvider` does for a
 * score. `playerOptions` are read once; remount (with a React `key`) to apply
 * new ones. A new clip replaces the player.
 */
export function AudioProvider({clip, playerOptions, children}: AudioProviderProps) {
  const playerOptionsRef = useRef(playerOptions);
  const [provided, setProvided] = useState<ProvidedPlayback | null>(null);
  const [cursorState, setCursorState] = useState<{player: AudioPlayer; cursor: PlayerTimeUpdate} | null>(null);

  // Construct, subscribe and dispose as one ownership unit. The active flag
  // keeps a callback already queued by the outgoing player from publishing
  // after a clip replacement; unsubscribe before stop/dispose because teardown
  // may emit a final time update synchronously.
  useIsomorphicLayoutEffect(() => {
    const player = createAudioPlayer(clip, playerOptionsRef.current);
    let active = true;
    const offTime = player.on('timeupdate', (cursor) => {
      if (active) setCursorState({player, cursor});
    });
    setProvided({clip, player});
    return () => {
      active = false;
      offTime();
      try {
        player.stop();
      } finally {
        player.dispose();
      }
    };
  }, [clip]);

  if (!provided) return null;

  const cursor = cursorState && cursorState.player === provided.player
    ? cursorState.cursor
    : positionOf(provided.player);

  return (
    <ClipContext.Provider value={provided.clip}>
      <PlayerContext.Provider value={provided.player}>
        <CursorContext.Provider value={cursor}>{children}</CursorContext.Provider>
      </PlayerContext.Provider>
    </ClipContext.Provider>
  );
}

function positionOf(player: AudioPlayer): PlayerTimeUpdate {
  const duration = player.duration;
  return {seconds: player.seconds, duration, progress: duration > 0 ? Math.min(1, player.seconds / duration) : 0};
}

/** Like {@link useAudioClip} but returns null outside an AudioProvider instead of throwing. */
export function useOptionalAudioClip(): AudioClip | null {
  return useContext(ClipContext);
}

/** Like {@link useAudioPlayer} but returns null outside an AudioProvider instead of throwing. */
export function useOptionalAudioPlayer(): AudioPlayer | null {
  return useContext(PlayerContext);
}

/** The clip an AudioProvider plays. */
export function useAudioClip(): AudioClip {
  const clip = useContext(ClipContext);
  if (!clip) throw new Error('useAudioClip must be used inside AudioProvider');
  return clip;
}

/** The player an AudioProvider owns; the components inside borrow it. */
export function useAudioPlayer(): AudioPlayer {
  const player = useContext(PlayerContext);
  if (!player) throw new Error('useAudioPlayer must be used inside AudioProvider');
  return player;
}

/** The provided player's position, refreshed on its time updates. */
export function useAudioCursor(): PlayerTimeUpdate {
  const cursor = useContext(CursorContext);
  if (!cursor) throw new Error('useAudioCursor must be used inside AudioProvider');
  return cursor;
}
