/** Canvas does not resolve CSS variables; read the DOM's resolved text ink. */
export function canvasInk(element: Element, fallback: string): string {
  const color = element.ownerDocument.defaultView?.getComputedStyle(element).color;
  // Non-browser DOMs can return unresolved custom-property expressions.
  return color && !/\b(?:var|light-dark)\(/.test(color) ? color : fallback;
}

/**
 * A colour a canvas paints with, read from a real CSS property of `element`
 * that its stylesheet sets from a token: canvas resolves no variable, and a
 * custom property's own text is unresolved. `fallback` stands in where the
 * DOM returns the expression instead of a colour.
 */
export function canvasPaint(element: Element, property: string, fallback: string): string {
  const value = element.ownerDocument.defaultView?.getComputedStyle(element).getPropertyValue(property).trim();
  return value && !/\b(?:var|light-dark|color-mix)\(/.test(value) ? value : fallback;
}

/** True for a resolved colour that paints nothing: `transparent`, or any colour whose alpha is zero. */
export function isClearPaint(color: string): boolean {
  const text = color.trim().toLowerCase();
  return text === 'transparent' || /^rgba\([^)]*,\s*0(?:\.0+)?\s*\)$/.test(text) || /\/\s*0(?:\.0+)?%?\s*\)$/.test(text);
}
