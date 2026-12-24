// Reading what the stylesheets of a page say of one element. jsdom computes no
// shorthand that holds a `var()`, and lays nothing out.

/**
 * What the stylesheets of the page, or of the shadow root `element` is in,
 * declare for `property` on it or on its pseudo-element such as `::after`, or
 * nothing. The rules of the packages all have zero specificity (DEC-101), so
 * the last one that matches is the one that holds.
 */
export function declaredStyle(element: Element, property: string, pseudo = ''): string | undefined {
  // jsdom lists the stylesheets of every shadow root with the page's.
  return [...element.ownerDocument.styleSheets].filter((sheet) => sheet.ownerNode?.getRootNode() === element.getRootNode())
    .flatMap((sheet) => [...sheet.cssRules] as CSSStyleRule[])
    .filter((rule) => rule.selectorText?.endsWith(pseudo) && element.matches(rule.selectorText.slice(0, rule.selectorText.length - pseudo.length)))
    .map((rule) => rule.style.getPropertyValue(property))
    .filter(Boolean)
    .at(-1);
}
