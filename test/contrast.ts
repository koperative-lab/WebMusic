/** Whether a colour can be read on another: the contrast WCAG defines, from 1 (the same) to 21, of two `#rgb` or `light-dark(#rgb, #rgb)` colours in one scheme. */
export function contrastIn(scheme: 'light' | 'dark', one: string, other: string): number {
  const luminance = (color: string): number => {
    const pair = /^light-dark\(([^,]+),([^)]+)\)$/.exec(color);
    const hex = (pair ? pair[scheme === 'light' ? 1 : 2]! : color).trim().slice(1).replace(/^(.)(.)(.)$/, '$1$1$2$2$3$3');
    const [r, g, b] = (hex.match(/../g) ?? []).map((channel) => parseInt(channel, 16) / 255)
      .map((value) => value <= .03928 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4);
    return .2126 * r! + .7152 * g! + .0722 * b!;
  };
  const [low, high] = [luminance(one), luminance(other)].sort((a, b) => a - b);
  return (high! + .05) / (low! + .05);
}
