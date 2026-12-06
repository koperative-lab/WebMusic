// The colours an Audio Analyze tool paints with (DEC-158). A canvas takes a
// resolved colour, not a token's text, so each tool gives a hidden probe its
// tokens as standard properties and reads the computed values back, as
// <audio-meter> and Score's Analyze tools do.

export type RGB = readonly [number, number, number];

/** `mono` draws in the page's neutral roles; `color` adds level zones and hues. */
export type AnalyzeTheme = 'mono' | 'color';

export interface AnalyzePalette {
  theme: AnalyzeTheme;
  /** The frame's surface; a quiet column fades into it. */
  background: RGB;
  /** The reading: a trace, a peak, a hit, a value. */
  ink: RGB;
  /** Scale labels, terms and units. */
  muted: RGB;
  /** Scale lines and the separators between readouts. */
  grid: RGB;
  /** The body of a history: RMS columns, attack strength. */
  series: RGB;
  /** A threshold, a trigger level, held peaks. */
  marker: RGB;
  /** Over the threshold, and the top zone in `color`. */
  danger: RGB;
  /** The middle zone in `color`. */
  warning: RGB;
  fontFamily: string;
}

/** Light neutral defaults matching the UI Kit's surface and ink. */
export function defaultPalette(theme: AnalyzeTheme = 'mono'): AnalyzePalette {
  return {
    theme: theme === 'color' ? 'color' : 'mono',
    background: [255, 255, 255],
    ink: [17, 17, 17],
    muted: [119, 119, 119],
    grid: [216, 216, 216],
    series: [153, 153, 153],
    marker: [119, 119, 119],
    danger: [224, 68, 91],
    warning: [222, 160, 40],
    fontFamily: 'ui-monospace, monospace',
  };
}

/**
 * Parse a computed CSS colour (`rgb()`, `rgba()`, the space-separated syntax
 * or a hex literal). Anything else, an unresolved `var()` included, is
 * `undefined`, so the caller keeps its default.
 */
export function parseCssColor(value: string | null | undefined): {rgb: RGB; alpha: number} | undefined {
  if (!value) return undefined;
  const text = value.trim();
  const hex = /^#([0-9a-f]{3,8})$/i.exec(text);
  if (hex) {
    const digits = hex[1]!;
    const short = digits.length <= 4;
    const channel = (index: number) => Number.parseInt(short ? digits[index]! + digits[index]! : digits.slice(index * 2, index * 2 + 2), 16);
    const alpha = digits.length === 4 || digits.length === 8 ? channel(3) / 255 : 1;
    return {rgb: [channel(0), channel(1), channel(2)], alpha};
  }
  const functional = /^rgba?\(\s*([^)]+)\)$/i.exec(text);
  if (!functional) return undefined;
  const parts = functional[1]!.split(/[\s,/]+/).filter(Boolean);
  if (parts.length < 3) return undefined;
  const numbers = parts.slice(0, 3).map((part) => (part.endsWith('%') ? Number.parseFloat(part) * 2.55 : Number.parseFloat(part)));
  if (numbers.some((number) => !Number.isFinite(number))) return undefined;
  const alphaText = parts[3];
  const alpha = alphaText === undefined ? 1 : alphaText.endsWith('%') ? Number.parseFloat(alphaText) / 100 : Number.parseFloat(alphaText);
  const clamp = (number: number) => Math.max(0, Math.min(255, Math.round(number)));
  return {rgb: [clamp(numbers[0]!), clamp(numbers[1]!), clamp(numbers[2]!)], alpha: Number.isFinite(alpha) ? Math.max(0, Math.min(1, alpha)) : 1};
}

/** Read the probe's resolved tokens over the defaults; the frame gives the surface. */
export function readPalette(theme: AnalyzeTheme, probe: Element | undefined, frame: Element | undefined): AnalyzePalette {
  const palette = defaultPalette(theme);
  const view = probe?.ownerDocument?.defaultView;
  if (!probe || !frame || !view?.getComputedStyle) return palette;
  let style: CSSStyleDeclaration;
  let surface: CSSStyleDeclaration;
  try {
    style = view.getComputedStyle(probe);
    surface = view.getComputedStyle(frame);
  } catch {
    return palette;
  }
  const take = (value: string | undefined, set: (rgb: RGB) => void) => {
    const parsed = parseCssColor(value);
    if (parsed && parsed.alpha > 0) set(parsed.rgb);
  };
  take(style.color, (rgb) => { palette.ink = rgb; });
  take(style.caretColor, (rgb) => { palette.muted = rgb; });
  take(style.borderTopColor, (rgb) => { palette.grid = rgb; });
  take(style.columnRuleColor, (rgb) => { palette.series = rgb; });
  take(style.textDecorationColor, (rgb) => { palette.marker = rgb; });
  take(style.outlineColor, (rgb) => { palette.danger = rgb; });
  take(style.borderBottomColor, (rgb) => { palette.warning = rgb; });
  if (style.fontFamily && !style.fontFamily.includes('var(')) palette.fontFamily = style.fontFamily;
  const background = parseCssColor(surface.backgroundColor);
  if (background && background.alpha > 0) palette.background = background.rgb;
  else {
    // A transparent surface shows the page: take the end of the ramp that
    // stands against the ink, so quiet marks still fade into it.
    const luminance = (0.2126 * palette.ink[0] + 0.7152 * palette.ink[1] + 0.0722 * palette.ink[2]) / 255;
    palette.background = luminance > 0.5 ? [17, 17, 17] : [255, 255, 255];
  }
  return palette;
}

/** `rgb()` text for a canvas, optionally faded toward transparency. */
export function css(rgb: RGB, alpha = 1): string {
  return alpha >= 1 ? `rgb(${rgb[0]},${rgb[1]},${rgb[2]})` : `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${Math.max(0, alpha).toFixed(3)})`;
}

/** A colour `t` of the way from `a` to `b`. */
export function mix(a: RGB, b: RGB, t: number): RGB {
  const k = Number.isFinite(t) ? Math.max(0, Math.min(1, t)) : 0;
  return [Math.round(a[0] + (b[0] - a[0]) * k), Math.round(a[1] + (b[1] - a[1]) * k), Math.round(a[2] + (b[2] - a[2]) * k)];
}

/** The green of the quiet zone in `color`, as `<audio-meter>` draws it. */
const SAFE: RGB = [51, 163, 92];

/**
 * A level in the colour of its zone in `color`: green, amber from -18 dBFS,
 * red from -6, as the meter's peak bars. In `mono` it is `role`.
 */
export function zoneColor(palette: AnalyzePalette, decibels: number, role: RGB = palette.ink): RGB {
  if (palette.theme !== 'color') return role;
  if (decibels >= -6) return palette.danger;
  if (decibels >= -18) return palette.warning;
  return SAFE;
}

/** A position from low to high (0..1) as a hue in `color`; `role` in `mono`. */
export function hueColor(palette: AnalyzePalette, position: number, role: RGB = palette.ink): string {
  if (palette.theme !== 'color') return css(role);
  const t = Number.isFinite(position) ? Math.max(0, Math.min(1, position)) : 0;
  return `hsl(${Math.round(t * 270)} 80% 52%)`;
}
