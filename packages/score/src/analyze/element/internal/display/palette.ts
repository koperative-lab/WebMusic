// The colours a Score Analyze display paints with (DEC-113, DEC-160). The
// frame and its probe are the UI Kit's display frame, which reads the tag's
// role tokens into a `DisplayPalette`; this module adds what only Score's
// displays need: the hue of a pitch class in the `color` theme.

import type {DisplayPalette, DisplayRGB, DisplayTheme} from '@webmusic/ui/stage';

export {defaultDisplayPalette as defaultPalette} from '@webmusic/ui/stage';

export type RGB = DisplayRGB;

/** `mono` draws in the page's neutral roles only; `color` adds a hue per pitch class and key. */
export type AnalysisTheme = DisplayTheme;

/** The palette a Score display paints with: the UI Kit's display palette. */
export type AnalysisPalette = DisplayPalette;

/** `rgb()` text for a canvas, optionally faded toward transparency. */
export function rgba(rgb: RGB, alpha = 1): string {
  return alpha >= 1 ? `rgb(${rgb[0]}, ${rgb[1]}, ${rgb[2]})` : `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${Math.max(0, alpha).toFixed(3)})`;
}

/** A colour `t` of the way from `a` to `b`. */
export function mix(a: RGB, b: RGB, t: number): RGB {
  const k = Math.max(0, Math.min(1, t));
  return [Math.round(a[0] + (b[0] - a[0]) * k), Math.round(a[1] + (b[1] - a[1]) * k), Math.round(a[2] + (b[2] - a[2]) * k)];
}

/**
 * The hue of a pitch class in the `color` theme: neighbours on the circle of
 * fifths sit next to each other on the colour wheel, so a key's notes share a
 * family of hues and a distant note stands apart.
 */
export function pitchClassColor(pc: number, palette: AnalysisPalette, strength = 1): RGB {
  const fifths = (((pc % 12) + 12) % 12 * 7) % 12;
  const dark = (0.2126 * palette.background[0] + 0.7152 * palette.background[1] + 0.0722 * palette.background[2]) / 255 < 0.5;
  const rgb = hsl(fifths * 30, 0.62, dark ? 0.62 : 0.46);
  return mix(palette.background, rgb, strength);
}

/** A mark's colour: the role in `mono`, or the pitch class's hue in `color`. */
export function toneColor(pc: number | undefined, palette: AnalysisPalette, role: RGB, strength = 1): RGB {
  if (palette.theme === 'color' && pc !== undefined) return pitchClassColor(pc, palette, strength);
  return mix(palette.background, role, strength);
}

function hsl(hue: number, saturation: number, lightness: number): RGB {
  const c = (1 - Math.abs(2 * lightness - 1)) * saturation;
  const x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
  const m = lightness - c / 2;
  const [r, g, b] = hue < 60 ? [c, x, 0] : hue < 120 ? [x, c, 0] : hue < 180 ? [0, c, x]
    : hue < 240 ? [0, x, c] : hue < 300 ? [x, 0, c] : [c, 0, x];
  return [Math.round((r + m) * 255), Math.round((g + m) * 255), Math.round((b + m) * 255)];
}
