// The colours a Score Analyze display paints with (DEC-113). A canvas takes a
// resolved colour, not a token's text, so the Element gives a hidden probe the
// tokens as standard properties and reads the computed values back.

export type RGB = readonly [number, number, number];

/** `mono` draws in the page's neutral roles only; `color` adds a hue per pitch class and key. */
export type AnalysisTheme = 'mono' | 'color';

export interface AnalysisPalette {
  theme: AnalysisTheme;
  /** The frame's surface; quiet cells fade into it. */
  background: RGB;
  /** Labels, marks and the current reading. */
  ink: RGB;
  /** What sounds now: the current chord, the notes held, the onset just struck. */
  active: RGB;
  /** Secondary labels and what has passed. */
  muted: RGB;
  /** Rings, grid lines and empty cells. */
  line: RGB;
  /** A raised fill: the key's region, the bar in view. */
  raised: RGB;
  /** The playhead on a display with a time axis. */
  playhead: RGB;
  /** Values and short labels. */
  mono: string;
  /** The reading itself, such as a chord name. */
  font: string;
}

/** Light neutral defaults matching the UI Kit's surface and ink. */
export function defaultPalette(theme: AnalysisTheme = 'mono'): AnalysisPalette {
  return {
    theme,
    background: [255, 255, 255],
    ink: [17, 17, 17],
    active: [17, 17, 17],
    muted: [119, 119, 119],
    line: [216, 216, 216],
    raised: [243, 243, 243],
    playhead: [192, 57, 43],
    mono: 'ui-monospace, monospace',
    font: 'system-ui, sans-serif',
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
  const clamp = (value: number) => Math.max(0, Math.min(255, Math.round(value)));
  return {rgb: [clamp(numbers[0]!), clamp(numbers[1]!), clamp(numbers[2]!)], alpha: Number.isFinite(alpha) ? Math.max(0, Math.min(1, alpha)) : 1};
}

/** Read the probe's resolved tokens over the defaults; the frame gives the surface. */
export function readPalette(theme: AnalysisTheme, probe: Element | undefined, frame: Element | undefined): AnalysisPalette {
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
  const take = (value: string, set: (rgb: RGB) => void) => {
    const parsed = parseCssColor(value);
    if (parsed && parsed.alpha > 0) set(parsed.rgb);
  };
  take(style.color, (rgb) => { palette.ink = rgb; });
  take(style.columnRuleColor, (rgb) => { palette.active = rgb; });
  take(style.caretColor, (rgb) => { palette.muted = rgb; });
  take(style.borderTopColor || style.borderColor, (rgb) => { palette.line = rgb; });
  take(style.textDecorationColor, (rgb) => { palette.raised = rgb; });
  take(style.outlineColor, (rgb) => { palette.playhead = rgb; });
  if (style.fontFamily && !style.fontFamily.includes('var(')) palette.mono = style.fontFamily;
  if (surface.fontFamily && !surface.fontFamily.includes('var(')) palette.font = surface.fontFamily;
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
