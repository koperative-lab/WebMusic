import React from 'react';
import type {CSSProperties, KeyboardEvent, ReactElement} from 'react';
import {mountSlider, mountToggle, type ControlHandle} from '@webmusic/ui/controls';
import type {AudioClip} from '../core';
import {computePeaks, computeSpectrogram, type SpectrogramOptions} from '../analyze/api';
import type {PitchRenderOptions, RenderedAudioVisualizer, SpectrogramData, SpectrogramRenderOptions, ViewPlayerBinding, WaveformRenderOptions} from '../view/api';
import {computePitchContour} from '../view/api';
import {bindPlayerToWaveform, renderPitchVisualizer, renderSpectrogramVisualizer, renderWaveformVisualizer} from '../view/render';
import {useAudioCursor, useAudioPlayer, useOptionalAudioClip, useOptionalAudioPlayer} from './context';
import {componentSurfaceStyle} from './surface';

const viewSurfaceStyle = componentSurfaceStyle('audio-view');
// A strip: the button and the track run edge to edge inside the frame, as the UI Kit transport does.
const transportSurfaceStyle = componentSurfaceStyle('transport', '0');

/** What every Audio view shares. Inside an AudioProvider each defaults to the provided clip and player. */
export interface AudioViewProps {
  /** The clip to draw; defaults to the AudioProvider's. */
  clip?: AudioClip;
  /** The player it follows and seeks; defaults to the AudioProvider's. `null` follows none. */
  player?: ViewPlayerBinding | null;
  /** Keep the playhead in view as it moves. Default true. */
  followPlayhead?: boolean;
  /** A click or the arrow keys move the player. Default true. */
  seekOnClick?: boolean;
  className?: string;
  style?: CSSProperties;
  /** Accessible name of the drawing. */
  ariaLabel?: string;
}

export interface WaveformViewProps extends AudioViewProps {
  options?: WaveformRenderOptions;
}

/** The props of `SpectrogramView`. */
export interface SpectrogramViewProps extends AudioViewProps {
  options?: SpectrogramRenderOptions;
  /** A spectrogram already computed; otherwise the clip's first channel is analysed with `analysis`. */
  spectrogram?: SpectrogramData;
  /** How the clip is analysed when no `spectrogram` is given. Default at most 2048 frames. */
  analysis?: SpectrogramOptions;
}

/** The props of `PitchView`. */
export interface PitchViewProps extends AudioViewProps {
  options?: PitchRenderOptions;
}

/** The clip a view draws: its own, or the provider's. */
function useViewClip(clip: AudioClip | undefined, view: string): AudioClip {
  const provided = useOptionalAudioClip();
  const resolved = clip ?? provided;
  if (!resolved) throw new Error(`${view} needs a clip: pass one or render it inside AudioProvider`);
  return resolved;
}

/** The player a view follows: its own, none (`null`), or the provider's. */
function useViewPlayer(player: ViewPlayerBinding | null | undefined): ViewPlayerBinding | null {
  const provided = useOptionalAudioPlayer();
  return player === undefined ? provided : player;
}

/**
 * The frame every view draws in: a surface that a renderer fills, the player
 * bound to what it drew, and arrow-key seeking when it seeks.
 */
function ViewSurface({
  draw,
  deps,
  player,
  followPlayhead,
  seekOnClick,
  className,
  style,
  ariaLabel,
}: {
  draw: (container: HTMLDivElement, signal: AbortSignal) => RenderedAudioVisualizer | undefined | Promise<RenderedAudioVisualizer | undefined>;
  deps: readonly unknown[];
  player: ViewPlayerBinding | null;
  followPlayhead: boolean;
  seekOnClick: boolean;
  className?: string;
  style?: CSSProperties;
  ariaLabel: string;
}): ReactElement {
  const renderRef = React.useRef<HTMLDivElement | null>(null);
  const surfaceRef = React.useRef<HTMLDivElement | null>(null);
  const drawRef = React.useRef(draw);
  drawRef.current = draw;

  React.useEffect(() => {
    const container = renderRef.current;
    if (!container) return;
    const controller = new AbortController();
    let visualizer: RenderedAudioVisualizer | undefined;
    let unbind: (() => void) | undefined;
    const attach = (drawn: RenderedAudioVisualizer | undefined): void => {
      if (controller.signal.aborted) {
        drawn?.dispose?.();
        return;
      }
      visualizer = drawn;
      if (drawn && player) {
        unbind = bindPlayerToWaveform(player, drawn, {followPlayhead, seekOnClick, surface: container}).unsubscribe;
      }
    };
    const drawn = drawRef.current(container, controller.signal);
    if (drawn instanceof Promise) drawn.then(attach, (error: unknown) => {
      if (!controller.signal.aborted) console.error('[WebMusic] audio view failed', error);
    });
    else attach(drawn);
    return () => {
      controller.abort();
      unbind?.();
      visualizer?.dispose?.();
    };
    // `draw` is read through its ref; `deps` names what it draws from.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, player, followPlayhead, seekOnClick]);

  const seeks = Boolean(player && seekOnClick);
  // A view that seeks is a slider, and a slider says where it is now. The view is not rendered again as the
  // player moves, so its position is written on the element at each of the player's time updates.
  const tellPosition = React.useCallback((): void => {
    const surface = surfaceRef.current;
    if (!surface || !player || !seekOnClick) return;
    const position = positionOf(player);
    surface.setAttribute('aria-valuemax', String(position.duration));
    surface.setAttribute('aria-valuenow', String(position.seconds));
    surface.setAttribute('aria-valuetext', position.text);
  }, [player, seekOnClick]);
  React.useEffect(() => {
    if (!player || !seekOnClick) return;
    tellPosition();
    return player.on('timeupdate', tellPosition);
  }, [player, seekOnClick, tellPosition]);
  const onKeyDown = React.useCallback((event: KeyboardEvent<HTMLDivElement>) => {
    if (!player || !seekOnClick) return;
    const step = Math.max(1, player.duration / 100);
    let seconds: number | undefined;
    if (event.key === 'ArrowLeft') seconds = player.seconds - step;
    else if (event.key === 'ArrowRight') seconds = player.seconds + step;
    else if (event.key === 'Home') seconds = 0;
    else if (event.key === 'End') seconds = player.duration;
    if (seconds === undefined) return;
    event.preventDefault();
    player.seek(Math.max(0, Math.min(player.duration, seconds)));
    tellPosition();
  }, [player, seekOnClick, tellPosition]);
  const position = seeks ? positionOf(player!) : undefined;

  return (
    <div
      ref={surfaceRef}
      className={className}
      style={{...viewSurfaceStyle, ...style}}
      role={seeks ? 'slider' : 'img'}
      tabIndex={seeks ? 0 : undefined}
      aria-label={ariaLabel}
      aria-valuemin={seeks ? 0 : undefined}
      aria-valuemax={position?.duration}
      aria-valuenow={position?.seconds}
      aria-valuetext={position?.text}
      onKeyDown={onKeyDown}
    >
      <div ref={renderRef} style={{width: '100%', minWidth: 0}} />
    </div>
  );
}

/** Where a player is, as a slider says it: seconds within its duration, and the two as clock times. */
function positionOf(player: ViewPlayerBinding): {seconds: number; duration: number; text: string} {
  const duration = Number.isFinite(player.duration) ? Math.max(0, player.duration) : 0;
  const seconds = Number.isFinite(player.seconds) ? Math.max(0, Math.min(duration, player.seconds)) : 0;
  return {seconds, duration, text: `${formatClock(seconds)} of ${formatClock(duration)}`};
}

/** A clip's waveform, following and seeking a player. */
export function WaveformView({clip, player, options, followPlayhead = true, seekOnClick = true, className, style, ariaLabel = 'Audio waveform'}: WaveformViewProps): ReactElement {
  const drawn = useViewClip(clip, 'WaveformView');
  const follows = useViewPlayer(player);
  const optionsRef = React.useRef(options);
  optionsRef.current = options;
  return (
    <ViewSurface
      draw={(container) => {
        const channels = drawn.channels();
        if (!channels) return undefined;
        return renderWaveformVisualizer(container, computePeaks(channels, drawn.sampleRate), optionsRef.current);
      }}
      deps={[drawn, options]}
      player={follows}
      followPlayhead={followPlayhead}
      seekOnClick={seekOnClick}
      className={className}
      style={style}
      ariaLabel={ariaLabel}
    />
  );
}

/** A clip's spectrogram, following and seeking a player. */
export function SpectrogramView({clip, player, options, spectrogram, analysis, followPlayhead = true, seekOnClick = true, className, style, ariaLabel = 'Audio spectrogram'}: SpectrogramViewProps): ReactElement {
  const drawn = useViewClip(clip, 'SpectrogramView');
  const follows = useViewPlayer(player);
  const latest = React.useRef({options, analysis});
  latest.current = {options, analysis};
  return (
    <ViewSurface
      draw={(container) => {
        const data = spectrogram ?? (() => {
          const channel = drawn.channelData(0);
          return channel ? computeSpectrogram(channel, drawn.sampleRate, {maxFrames: 2048, ...latest.current.analysis}) : undefined;
        })();
        return data ? renderSpectrogramVisualizer(container, data, latest.current.options) : undefined;
      }}
      deps={[drawn, spectrogram, options, analysis]}
      player={follows}
      followPlayhead={followPlayhead}
      seekOnClick={seekOnClick}
      className={className}
      style={style}
      ariaLabel={ariaLabel}
    />
  );
}

/** A clip's pitch contour, tracked once per clip, following and seeking a player. */
export function PitchView({clip, player, options, followPlayhead = true, seekOnClick = true, className, style, ariaLabel = 'Audio pitch'}: PitchViewProps): ReactElement {
  const drawn = useViewClip(clip, 'PitchView');
  const follows = useViewPlayer(player);
  const optionsRef = React.useRef(options);
  optionsRef.current = options;
  return (
    <ViewSurface
      draw={async (container, signal) => {
        const contour = await computePitchContour(drawn, {signal});
        return signal.aborted ? undefined : renderPitchVisualizer(container, contour, optionsRef.current);
      }}
      deps={[drawn, options]}
      player={follows}
      followPlayhead={followPlayhead}
      seekOnClick={seekOnClick}
      className={className}
      style={style}
      ariaLabel={ariaLabel}
    />
  );
}

/**
 * A play toggle and a seek slider, both objects of the UI Kit (DEC-110), as
 * `<audio-player>`'s strip composes them and as `ScorePlayerControls` does for
 * a score. The provided player stays the one owner of the playing state and
 * the position; the objects read it and send commands.
 */
export function AudioPlayerControls({className}: {className?: string}): ReactElement {
  const player = useAudioPlayer();
  const cursor = useAudioCursor();
  const [playbackState, setPlaybackState] = React.useState(() => ({player, playing: player.playing}));
  const playerOwnership = React.useMemo(() => ({active: true, player}), [player]);
  const playRequestGeneration = React.useRef(0);
  // During a replacement, old state can survive until the ownership effect
  // runs: render from the replacement, and tag each asynchronous update.
  const playing = playbackState.player === player ? playbackState.playing : player.playing;
  // 0 while it is unknown, and for a live stream: there is no part of it to show or to seek to.
  const transportDuration = cursor.duration || player.duration;
  const progress = transportDuration > 0 ? Math.max(0, Math.min(1, cursor.seconds / transportDuration)) : 0;

  React.useEffect(() => {
    playerOwnership.active = true;
    setPlaybackState({player, playing: player.playing});
    const offState = player.on('statechange', ({playing: now}) => {
      setPlaybackState((current) => current.player === player ? {...current, playing: now} : current);
    });
    const offEnd = player.on('end', () => {
      setPlaybackState((current) => current.player === player ? {...current, playing: false} : current);
    });
    return () => {
      playerOwnership.active = false;
      playRequestGeneration.current += 1;
      offState();
      offEnd();
    };
  }, [player, playerOwnership]);

  const setPlaying = (on: boolean): void => {
    if (!on) {
      playRequestGeneration.current += 1;
      player.pause();
      setPlaybackState({player, playing: false});
      return;
    }
    setPlaybackState({player, playing: true});
    const requestPlayer = player;
    const requestOwnership = playerOwnership;
    const requestGeneration = ++playRequestGeneration.current;
    player.play().catch((error) => {
      if (!requestOwnership.active || playRequestGeneration.current !== requestGeneration) return;
      // Autoplay policy or audio init failure: drop back to "paused".
      console.error('[WebMusic] play failed', error);
      setPlaybackState((current) => current.player === requestPlayer ? {...current, playing: false} : current);
    });
  };

  // The objects mount once and read this render's values through the ref;
  // each render then tells them to repaint.
  const latest = React.useRef({playing, progress, transportDuration, setPlaying, seekFraction: (value: number) => player.seekFraction(value)});
  latest.current = {playing, progress, transportDuration, setPlaying, seekFraction: (value: number) => player.seekFraction(value)};
  const listeners = React.useRef(new Set<() => void>());
  const playHost = React.useRef<HTMLSpanElement | null>(null);
  const seekHost = React.useRef<HTMLSpanElement | null>(null);
  React.useEffect(() => {
    const subscribe = (listener: () => void): (() => void) => {
      listeners.current.add(listener);
      return () => { listeners.current.delete(listener); };
    };
    const common = {stylesheet: 'shared' as const, fill: true};
    const handles: ControlHandle[] = [];
    try {
      handles.push(mountToggle(playHost.current!, {
        snapshot: () => ({on: latest.current.playing}),
        setOn: (on) => latest.current.setPlaying(on),
        subscribe,
      }, {...common, glyph: 'play', labels: {off: 'Play', on: 'Pause'}}));
      handles.push(mountSlider(seekHost.current!, {
        snapshot: () => ({value: latest.current.progress, min: 0, max: 1, float: true, disabled: !(latest.current.transportDuration > 0)}),
        setValue: (value) => latest.current.seekFraction(Math.max(0, Math.min(1, value))),
        subscribe,
      }, {
        ...common, label: 'Playback position', orientation: 'horizontal', commit: 'release',
        valueText: (value) => `${formatClock(value * latest.current.transportDuration)} of ${formatClock(latest.current.transportDuration)}`,
      }));
    } catch (error) {
      for (const handle of handles) handle.destroy();
      throw error;
    }
    return () => { for (const handle of handles) handle.destroy(); };
  }, []);
  React.useEffect(() => { for (const listener of [...listeners.current]) listener(); });

  return (
    <div className={['webaudio-react-controls', className].filter(Boolean).join(' ')} style={controlStyles.root}>
      <span ref={playHost} className="webaudio-react-controls__play" style={controlStyles.play} />
      <span ref={seekHost} className="webaudio-react-controls__seek" style={controlStyles.seek} />
    </div>
  );
}

/** Seconds as `m:ss`, as the player's strip reads them. */
function formatClock(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

/** One control height (Visual design), shared by the button and the track. */
const CONTROL_SIZE = 'var(--wm-control-size, 2rem)';

const controlStyles = {
  root: {
    ...transportSurfaceStyle,
    display: 'flex',
    alignItems: 'center',
    gap: 'var(--webaudio-react-control-gap, 0)',
    width: '100%',
  } satisfies React.CSSProperties,
  /** The place of the play toggle: one control square, filled with ink as the player's strip draws it. */
  play: {
    flex: '0 0 auto',
    display: 'flex',
    width: `var(--webaudio-react-button-width, ${CONTROL_SIZE})`,
    height: `var(--webaudio-react-control-height, ${CONTROL_SIZE})`,
    '--wm-control-background': 'var(--webaudio-react-button-bg, light-dark(#111, #eee))',
    '--wm-surface-muted': 'var(--webaudio-react-button-bg, light-dark(#111, #eee))',
    '--wm-foreground': 'var(--webaudio-react-button-color, light-dark(#fff, #111))',
    '--wm-control-border': 'var(--webaudio-react-button-border, light-dark(#111, #eee))',
  } as React.CSSProperties,
  /** The place of the seek slider: the rest of the row, one control high. */
  seek: {
    flex: '1 1 auto',
    display: 'flex',
    minWidth: 0,
    height: `var(--webaudio-react-progress-height, ${CONTROL_SIZE})`,
    padding: 'var(--webaudio-react-progress-padding, 0 .75rem)',
    '--wm-fader-track': 'var(--webaudio-react-progress-bg, var(--wm-control-border, var(--wm-border, light-dark(#d8d8d8, #333))))',
    '--wm-fader-fill': 'var(--webaudio-react-progress-fill, light-dark(#111, #eee))',
    '--wm-fader-track-border': 'var(--webaudio-react-progress-border, transparent)',
  } as React.CSSProperties,
};
