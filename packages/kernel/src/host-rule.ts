const adopted = new WeakMap<Node, Map<string, HTMLStyleElement>>();

/**
 * Give an Element's tag a default style the page can override (DEC-094): one
 * rule per `key` in the root the Element is in — prepended to the document's
 * head, or to the shadow root — written with the tag as a `:where()`
 * selector so it has no specificity. This is what an inline style cannot
 * be: a page's rule, the `hidden` attribute and a host's own inline style
 * all still win. `rule` receives the escaped tag name and returns the CSS.
 * A rule a page removed is added again. Returns whether this call added it.
 */
export function adoptHostRule(element: Element, key: string, rule: (selector: string) => string): boolean {
  const root = element.getRootNode?.();
  const document = element.ownerDocument;
  if (!root || !document) return false;
  const into = root === document ? document.head : typeof (root as ShadowRoot).host === 'object' ? root as ShadowRoot : undefined;
  if (!into) return false;
  const name = `${element.localName}:${key}`;
  const styles = adopted.get(root) ?? new Map<string, HTMLStyleElement>();
  if (styles.get(name)?.isConnected) return false;
  const style = document.createElement('style');
  styles.set(name, style);
  adopted.set(root, styles);
  style.textContent = rule(element.localName.replace(/[^a-z0-9-]/gi, (char) => `\\${char.codePointAt(0)!.toString(16)} `));
  style.dataset.webmusicHost = name;
  into.prepend(style);
  return true;
}
