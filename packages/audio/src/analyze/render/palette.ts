// The colours every live Audio Analyze display paints with: <audio-meter>'s
// and the four tools' (DEC-158–160). The frame and its probe are the UI Kit's
// display frame, which reads the tag's role tokens into a `DisplayPalette`;
// this module adds what only Audio's displays draw: the level zones and the
// hues of the `color` theme.

import type {DisplayPalette, DisplayRGB, DisplayTheme} from '@webmusic/ui/stage';

export {defaultDisplayPalette as defaultAudioMeterPalette, parseDisplayColor as parseCssColor} from '@webmusic/ui/stage';

/** One colour as integer channels in 0..255. */
export type RGB = DisplayRGB;

/** `mono` draws in the page's neutral roles; `color` adds level zones and hues. */
export type AudioMeterTheme = DisplayTheme;
export type AnalyzeTheme = DisplayTheme;

/**
 * The resolved colours a painter draws with: the UI Kit's display palette.
 * Audio's displays paint with `foreground` (needles, bars, traces, values),
 * `muted` (labels, a history's body, thresholds and held peaks), `line`
 * (scales and off indicators), and `warning` and `danger` (the level zones,
 * the lamps and anti-phase in `color`).
 */
export type AudioMeterPalette = DisplayPalette;
export type AnalyzePalette = DisplayPalette;

/** `rgb()` text for a canvas, optionally faded toward transparency. */
export function css(rgb: RGB, alpha = 1): string {
  return alpha >= 1 ? `rgb(${rgb[0]},${rgb[1]},${rgb[2]})` : `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${Math.max(0, alpha).toFixed(3)})`;
}

/** A colour `t` of the way from `a` to `b`. */
export function mix(a: RGB, b: RGB, t: number): RGB {
  const k = Number.isFinite(t) ? Math.max(0, Math.min(1, t)) : 0;
  return [Math.round(a[0] + (b[0] - a[0]) * k), Math.round(a[1] + (b[1] - a[1]) * k), Math.round(a[2] + (b[2] - a[2]) * k)];
}

/** The green of the quiet zone in `color`: hsl(140 60% 40%), as the meter's bars and its R needle. */
export const SAFE_ZONE: RGB = [41, 163, 82];

/**
 * A level in the colour of its zone in `color`: green, amber from -18 dBFS,
 * red from -6, as the meter's peak bars. In `mono` it is `role`.
 */
export function zoneColor(palette: AudioMeterPalette, decibels: number, role: RGB = palette.foreground): RGB {
  if (palette.theme !== 'color') return role;
  if (decibels >= -6) return palette.danger;
  if (decibels >= -18) return palette.warning;
  return SAFE_ZONE;
}

/** A position from low to high (0..1) as a hue in `color`; `role` in `mono`. */
export function hueColor(palette: AudioMeterPalette, position: number, role: RGB = palette.foreground): string {
  if (palette.theme !== 'color') return css(role);
  const t = Number.isFinite(position) ? Math.max(0, Math.min(1, position)) : 0;
  return `hsl(${Math.round(t * 270)} 80% 52%)`;
}

/** Frequency position 0..1 (low to high) to a hue in `color`; the foreground in `mono`. */
export function meterHueColor(palette: AudioMeterPalette, position: number): string {
  return hueColor(palette, position);
}
