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
 * system's light and dark or forced colours. A canvas keeps the colours it was drawn with, so
 * one that reads them from an element is drawn again then: once for all that
 * change together, in the frame that shows them. Returns the release. Call it
 * when the element leaves the page: the page tells of the system's scheme, and
 * keeps whatever listens to it, with all that hangs on it.
 */
export function onColorChange(element: Element, changed: () => void): () => void {
  const view = element.ownerDocument.defaultView;
  let asked = false, frame = 0;
  // Each colour starts a transition of its own. A browser says so before it runs the frame's callbacks, so this one is still in that frame.
  const heard = () => {
    if (asked) return;
    if (!view?.requestAnimationFrame) { changed(); return; }
    asked = true;
    frame = view.requestAnimationFrame(() => { asked = false; changed(); });
  };
  element.addEventListener('transitionrun', heard);
  // Firefox starts no transition where a script has asked for a style since the system changed.
  const system = ['(prefers-color-scheme: dark)', '(forced-colors: active)'].map((query) => view?.matchMedia?.(query));
  for (const query of system) query?.addEventListener?.('change', heard);
  return () => {
    element.removeEventListener('transitionrun', heard);
    for (const query of system) query?.removeEventListener?.('change', heard);
    if (asked) view?.cancelAnimationFrame?.(frame);
    asked = false;
  };
}

/**
 * Run `changed` whenever the pixel ratio of the window `element` is in does:
 * it is taken to a screen of another density, or its page is zoomed. A canvas
 * keeps the pixels it was drawn with, and its box, which a `ResizeObserver`
 * watches, keeps its size. Returns the release. Call it when the element
 * leaves the page, which keeps whatever listens to it.
 */
export function onPixelRatioChange(element: Element, changed: () => void): () => void {
  const view = element.ownerDocument.defaultView;
  let query: MediaQueryList | undefined;
  const release = () => { query?.removeEventListener?.('change', heard); query = undefined; };
  // A query is about one ratio, so each change asks about the next.
  const ask = () => {
    release();
    query = view?.matchMedia?.(`(resolution: ${view.devicePixelRatio || 1}dppx)`);
    query?.addEventListener?.('change', heard);
  };
  const heard = () => { ask(); changed(); };
  ask();
  return release;
}
