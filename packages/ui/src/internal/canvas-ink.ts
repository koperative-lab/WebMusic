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

/** The declaration that has {@link onColorChange} hear of these colours: a change starts a transition, which takes effect at once and says so. */
export const colorWatch = (...properties: readonly string[]): string => `transition:${properties.map(property => `${property} 1ms step-start`).join(',')};`;

/**
 * Run `changed` whenever a colour of `element` does that its rule names with
 * {@link colorWatch}, whatever changed it: a token, a style sheet, or the
 * system's light and dark. A canvas keeps the colours it was drawn with, so
 * one that reads them from an element is drawn again then. Returns the release.
 */
export function onColorChange(element: Element, changed: () => void): () => void {
  element.addEventListener('transitionrun', changed);
  // Firefox starts no transition where a script has asked for a style since the system changed.
  const scheme = element.ownerDocument.defaultView?.matchMedia?.('(prefers-color-scheme: dark)');
  scheme?.addEventListener?.('change', changed);
  return () => {
    element.removeEventListener('transitionrun', changed);
    scheme?.removeEventListener?.('change', changed);
  };
}
