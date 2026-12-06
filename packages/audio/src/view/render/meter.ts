// ============================================================================
// renderLoudnessMeter — a live meter drawn with the UI Kit's level object
// (DEC-110, DEC-120).
//
// The public signature and RenderedAudioVisualizer contract remain stable.
// Kernel's AnalyserMeter borrows the analyser (View reads no Analyze code,
// DEC-159); the level object owns its DOM and its animation frames. Level mode is one channel filled to the level
// with its held peak; spectrum mode is a channel for each band, side by side.
// ============================================================================

import {mountLevel, type SignalHandle} from '@webmusic/ui/signal';
import type {Region} from '../../core';
import {AnalyserMeter} from '@webmusic/kernel/meter';
import type {AnalyserSource, MeterRenderOptions, RenderedAudioVisualizer} from '../core/types';

const DEFAULTS = {
  mode: 'level' as const,
  bars: 28,
  height: 54,
  backgroundColor: 'transparent',
};

/** Narrow an `AnalyserNode | {analyser}` source to its AnalyserNode. */
function resolveAnalyser(source: AnalyserNode | AnalyserSource): AnalyserNode {
  return 'analyser' in source ? source.analyser : source;
}

/**
 * The meter's paints, each the option given or the `--wm-meter-*` token it
 * read before it was drawn with the level object, then the legacy
 * `--wameter-*` alias before it, then the shared role.
 */
const PAINTS = {
  fill: 'var(--wameter-fill, var(--wm-meter-fill, var(--wm-accent, light-dark(#999, #777))))',
  peak: 'var(--wameter-peak, var(--wm-meter-peak, var(--wm-danger, light-dark(#444, #ccc))))',
  track: 'var(--wameter-track, var(--wm-meter-track, var(--wm-surface-muted, light-dark(#f3f3f3, #1c1c1c))))',
  gap: 'var(--wm-meter-gap, 2px)',
};

const countBars = (value: unknown): number => {
  const number = Number(value);
  return Math.max(4, Math.floor(Number.isFinite(number) ? number : DEFAULTS.bars));
};

/**
 * Render a live loudness/spectrum meter into `container`, driven by an
 * `AnalyserNode` (or any `{analyser}` source).
 */
export function renderLoudnessMeter(
  container: HTMLElement,
  source: AnalyserNode | AnalyserSource,
  options: MeterRenderOptions = {},
): RenderedAudioVisualizer {
  const controller = new AnalyserMeter({analyser: resolveAnalyser(source)});
  const height = options.height ?? DEFAULTS.height;
  const backgroundColor = options.backgroundColor ?? DEFAULTS.backgroundColor;
  const spectrum = (options.mode ?? DEFAULTS.mode) === 'spectrum';
  const bars = countBars(options.bars);
  // Each renderer gets a private host, so several meters can share one container.
  const host = container.ownerDocument.createElement('div');
  host.style.position = 'relative';
  host.style.width = '100%';
  host.style.height = `${height}px`;
  host.style.overflow = 'hidden';
  host.style.background = backgroundColor;
  host.style.setProperty('--wm-level-fill', options.color ?? PAINTS.fill);
  host.style.setProperty('--wm-level-peak', options.peakColor ?? PAINTS.peak);
  host.style.setProperty('--wm-level-track', options.backgroundColor ?? PAINTS.track);
  host.style.setProperty('--wm-level-gap', PAINTS.gap);
  container.append(host);

  let presenter: SignalHandle;
  try {
    presenter = spectrum
      ? mountLevel(host, {read: () => ({channels: Array.from(controller.readSpectrum(bars), (level) => ({level}))})},
        {orientation: 'vertical', fill: true, label: 'Spectrum'})
      : mountLevel(host, {
        read: () => {
          const state = controller.readLevel();
          return {channels: [{level: state.level, peak: state.peakHold ?? state.peak ?? state.level}]};
        },
      }, {orientation: 'horizontal', fill: true, label: 'Audio level'});
  } catch (error) {
    host.remove();
    controller.dispose();
    throw error;
  }

  let disposed = false;
  return {
    redraw(): void {
      presenter.redraw();
    },
    setZoom(): void {
      /* no time axis on a meter */
    },
    setRegions(): void {
      /* meters carry no regions */
    },
    hitTest(): {seconds: number; region?: Region} {
      return {seconds: 0};
    },
    dispose(): void {
      if (disposed) return;
      disposed = true;
      let firstError: unknown;
      try {
        presenter.destroy();
      } catch (error) {
        firstError ??= error;
      }
      try {
        controller.dispose();
      } catch (error) {
        firstError ??= error;
      }
      try {
        host.remove();
      } catch (error) {
        firstError ??= error;
      }
      if (firstError !== undefined) throw firstError;
    },
  };
}
