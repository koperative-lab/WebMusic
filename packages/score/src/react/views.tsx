import React from 'react';
import {mountSlider, mountToggle, type ControlHandle} from '@webmusic/ui/controls';
import {noteMidi, noteOnsetSeconds, type Score} from '../core';
import type {ScorePlayer} from '../play/headless';
import {
  bindPlayerToVisualizer,
  renderPianoRollVisualizer,
  renderStaffVisualizer,
  renderWaterfallVisualizer,
} from '../view/render';
import type {RenderedScoreVisualizer, ViewLayoutOptions} from '../view/api';
import {useScoreCursor, useScorePlayer, useScore} from './context';
import {componentSurfaceStyle} from './surface';

const stageSurfaceStyle = componentSurfaceStyle('stage');
// A strip: the button and the track run edge to edge inside the frame, as the UI Kit transport does.
const transportSurfaceStyle = componentSurfaceStyle('transport', '0');

/**
 * Wire a `@webmusic/score/play` Player's noteOn/end events to a rendered visualizer
 * via the shared `bindPlayerToVisualizer` helper. Returns an unbind function
 * that also clears any remaining highlight.
 */
function bindPlayer(rendered: RenderedScoreVisualizer, player: ScorePlayer, score: Score): () => void {
  return bindPlayerToVisualizer(rendered, ({noteOn, end}) => {
    const offNoteOn = player.on('noteOn', (note) =>
      noteOn(noteMidi(note), noteOnsetSeconds(note, score)),
    );
    const offEnd = player.on('end', end);
    return () => {
      offNoteOn();
      offEnd();
    };
  });
}

export interface ViewProps extends ViewLayoutOptions {
  /** CSS width or numeric pixel width. Defaults to the containing block. */
  width?: number | string;
  /** CSS height or numeric pixel height. */
  height?: number | string;
  className?: string;
  style?: React.CSSProperties;
  /** Accessible name for the rendered score graphic. */
  ariaLabel?: string;
}

export interface StaffViewProps extends ViewProps {
  /** Show score expression directions on the scrolling staff; default true. Only the staff draws annotations. */
  showAnnotations?: boolean;
}

export function PianoRollView({
  width = '100%',
  height = 240,
  className,
  style,
  ariaLabel = 'Piano roll',
  ...layoutOptions
}: ViewProps) {
  const score = useScore();
  const player = useScorePlayer();
  const svgRef = React.useRef<SVGSVGElement>(null);

  React.useEffect(() => {
    if (!svgRef.current) return;
    const rendered = renderPianoRollVisualizer(score, svgRef.current, {
      noteHeight: layoutOptions.laneHeight,
      pixelsPerSecond: layoutOptions.pixelsPerSecond,
    });
    const unbind = bindPlayer(rendered, player, score);
    return () => {
      unbind();
      // Undo the visualizer's DOM side effects: it reparents the svg into a
      // scroll-viewport wrapper; dispose restores the svg under our ref's
      // original parent and removes the wrapper + drawn notes.
      rendered.dispose?.();
    };
  }, [score, player, layoutOptions.laneHeight, layoutOptions.pixelsPerSecond]);

  // The renderer reparents the SVG into its horizontal scroll viewport. Keep
  // the public surface on this stable wrapper so the frame stays fixed around
  // the viewport instead of becoming part of the full-width scrolling score.
  // No viewBox on the SVG: the visualizer owns its explicit content size.
  return (
    <div
      className={className}
      style={{...stageSurfaceStyle, width, maxWidth: '100%', ...style}}
      role="img"
      aria-label={ariaLabel}
    >
      <svg
        ref={svgRef}
        width="100%"
        height={height}
        style={{display: 'block'}}
        aria-hidden="true"
        focusable="false"
      />
    </div>
  );
}

export function StaffView({
  width = '100%',
  height = 220,
  className,
  style,
  ariaLabel = 'Musical staff',
  ...layoutOptions
}: StaffViewProps) {
  const score = useScore();
  const player = useScorePlayer();
  const containerRef = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const staging = document.createElement('div');
    staging.style.width = '100%';
    staging.style.minHeight = '100%';
    container.replaceChildren(staging);
    const rendered = renderStaffVisualizer(score, staging, {
      noteHeight: layoutOptions.laneHeight,
      pixelsPerSecond: layoutOptions.pixelsPerSecond ?? 0,
      showAnnotations: layoutOptions.showAnnotations,
    });
    const unbind = bindPlayer(rendered, player, score);
    return () => {
      if (staging.parentNode === container) staging.remove();
      unbind();
      rendered.dispose?.();
      staging.replaceChildren();
    };
  }, [score, player, layoutOptions.laneHeight, layoutOptions.pixelsPerSecond, layoutOptions.showAnnotations]);

  return (
    <div
      ref={containerRef}
      className={className}
      style={{...stageSurfaceStyle, width, height, overflow: 'auto', ...style}}
      role="img"
      aria-label={ariaLabel}
    />
  );
}


export function WaterfallView({
  width = '100%',
  height = 320,
  className,
  style,
  ariaLabel = 'Waterfall score view',
  ...layoutOptions
}: ViewProps) {
  const score = useScore();
  const player = useScorePlayer();
  const containerRef = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const rendered = renderWaterfallVisualizer(score, container, {
      noteHeight: layoutOptions.laneHeight,
      pixelsPerSecond: layoutOptions.pixelsPerSecond,
    });
    const unbind = bindPlayer(rendered, player, score);
    return () => {
      unbind();
      rendered.dispose?.();
      container.replaceChildren();
    };
  }, [score, player, layoutOptions.laneHeight, layoutOptions.pixelsPerSecond]);

  return (
    <div
      ref={containerRef}
      className={className}
      style={{...stageSurfaceStyle, width, height, overflow: 'hidden', ...style}}
      role="img"
      aria-label={ariaLabel}
    />
  );
}

/**
 * A play toggle and a seek slider, both objects of the UI Kit (DEC-110), as
 * `<score-player>`'s strip composes them. The player stays the one owner of
 * the playing state and the position; the objects read it and send commands.
 */
export function ScorePlayerControls({className}: {className?: string}) {
  const player = useScorePlayer();
  // The cursor context causes this component to re-render on the player's
  // cadence, but its TimePosition is nominal score time. Read the transport
  // fields from the player itself so progress and seek use one time domain.
  useScoreCursor();
  const [playbackState, setPlaybackState] = React.useState(() => ({player, playing: false}));
  const playerOwnership = React.useMemo(() => ({active: true, player}), [player]);
  const playRequestGeneration = React.useRef(0);
  // During a ScorePlayer replacement, old state can survive until the ownership
  // effect runs. Render from the replacement immediately, and tag every
  // asynchronous update with the ScorePlayer that owns it.
  const playing =
    playbackState.player === player ? playbackState.playing : (player.isPlaying?.() ?? false);
  const transportDuration = Math.max(player.duration, 0.001);
  const transportSeconds = Math.max(0, Math.min(player.seconds, transportDuration));
  const progress = Math.max(0, Math.min(1, transportSeconds / transportDuration));

  // Keep `playing` in sync with the player's real state: 'end' fires when
  // playback runs out, and every 'cursor' tick re-reads isPlaying() so external
  // pause/stop calls (or play() failures elsewhere) cannot desync the toggle.
  React.useEffect(() => {
    playerOwnership.active = true;
    setPlaybackState({player, playing: player.isPlaying?.() ?? false});
    const offEnd = player.on('end', () => {
      setPlaybackState((current) =>
        current.player === player ? {...current, playing: false} : current,
      );
    });
    const offCursor = player.on('cursor', () => {
      setPlaybackState((current) =>
        current.player === player
          ? {...current, playing: player.isPlaying?.() ?? false}
          : current,
      );
    });
    return () => {
      playerOwnership.active = false;
      playRequestGeneration.current += 1;
      offEnd();
      offCursor();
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
      if (
        !requestOwnership.active ||
        playRequestGeneration.current !== requestGeneration
      ) return;
      // Autoplay policy or audio init failure: drop back to "paused".
      console.error('[WebScore] play failed', error);
      setPlaybackState((current) => {
        if (current.player !== requestPlayer) return current;
        return {...current, playing: false};
      });
    });
  };

  // The objects mount once and read this render's values through the ref;
  // each render then tells them to repaint.
  const latest = React.useRef({playing, progress, transportDuration, setPlaying, seekFraction: (value: number) => { void player.seekFraction(value); }});
  latest.current = {playing, progress, transportDuration, setPlaying, seekFraction: (value: number) => { void player.seekFraction(value); }};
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
        snapshot: () => ({value: latest.current.progress, min: 0, max: 1, float: true}),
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
    <div className={['webscore-react-controls', className].filter(Boolean).join(' ')} style={controlStyles.root}>
      <span ref={playHost} className="webscore-react-controls__play" style={controlStyles.play} />
      <span ref={seekHost} className="webscore-react-controls__seek" style={controlStyles.seek} />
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
    gap: 'var(--webscore-react-control-gap, 0)',
    width: '100%',
  } satisfies React.CSSProperties,
  /** The place of the play toggle: one control square, filled with ink as the player's strip draws it. */
  play: {
    flex: '0 0 auto',
    display: 'flex',
    width: `var(--webscore-react-button-width, ${CONTROL_SIZE})`,
    height: `var(--webscore-react-control-height, ${CONTROL_SIZE})`,
    '--wm-control-background': 'var(--webscore-react-button-bg, light-dark(#111, #eee))',
    '--wm-surface-muted': 'var(--webscore-react-button-bg, light-dark(#111, #eee))',
    '--wm-foreground': 'var(--webscore-react-button-color, light-dark(#fff, #111))',
    '--wm-control-border': 'var(--webscore-react-button-border, light-dark(#111, #eee))',
  } as React.CSSProperties,
  /** The place of the seek slider: the rest of the row, one control high. */
  seek: {
    flex: '1 1 auto',
    display: 'flex',
    minWidth: 0,
    height: `var(--webscore-react-progress-height, ${CONTROL_SIZE})`,
    '--wm-fader-track': 'var(--webscore-react-progress-bg, light-dark(#f3f3f3, #1c1c1c))',
    '--wm-fader-fill': 'var(--webscore-react-progress-fill, light-dark(#111, #eee))',
    '--wm-fader-track-border': 'var(--webscore-react-progress-border, var(--wm-control-border, var(--wm-border, light-dark(#d8d8d8, #333))))',
    // A seek bar is a filled track, not the slim groove a slider draws alone (DEC-179).
    '--wm-fader-track-thickness': '100%',
    '--wm-fader-thumb-thickness': '100%',
  } as React.CSSProperties,
};
