/**
 * Parse a colour attribute into the `"r, g, b"` form the renderers expect
 * (they compose `rgba(<noteRGB>, <opacity>)`). Accepts `#rgb` / `#rrggbb`
 * hex, `rgb(r, g, b)`, or a raw `r, g, b` triple. Anything else →
 * `undefined` (the element's built-in skin remains in effect).
 */
export function parseColorAttr(raw: string | null): string | undefined {
  if (!raw) return undefined;
  const value = raw.trim();

  const hex = value.match(/^#?([0-9a-f]{3}|[0-9a-f]{6})$/i)?.[1];
  if (hex) {
    const full = hex.length === 3 ? [...hex].map((c) => c + c).join('') : hex;
    const channels = [0, 2, 4].map((i) => Number.parseInt(full.slice(i, i + 2), 16));
    return channels.join(', ');
  }

  const triple = value.match(/^(?:rgb\(\s*)?(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*\)?$/i);
  if (triple) {
    const channels = triple.slice(1, 4).map((c) => Math.min(255, Number(c)));
    return channels.join(', ');
  }

  return undefined;
}
