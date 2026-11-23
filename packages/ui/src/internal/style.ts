/**
 * One way to create a presenter's stylesheet node.
 *
 * Nineteen mounts built this node by hand and only eleven of them tagged it
 * `data-webmusic-ui`, so the marker that identifies kit-owned style — the one a
 * host page or a test uses to tell the kit's CSS from its own — was a coin
 * flip. This does exactly what those nineteen did, in one place, and always
 * stamps the marker.
 *
 * Deliberately unopinionated about placement: the node is returned, and the
 * caller appends it to its own host exactly as before. Moving light-DOM sheets
 * to `document.head` or de-duplicating them per document would change cascade
 * order and break mounts into a detached host, so it stays the default. A
 * host that mounts many of one presenter asks for {@link shareStyle} instead.
 */

/**
 * Build the stylesheet node for a presenter, or nothing when the caller opted
 * out with `stylesheet: false`.
 *
 * ```ts
 * const style = installStyle(document, 'stage', stageStyle, options.stylesheet);
 * if (style) host.append(style, root);
 * else host.append(root);
 * ```
 */
export function installStyle(document: Document, id: string, css: string): HTMLStyleElement;
export function installStyle(
  document: Document,
  id: string,
  css: string,
  enabled: boolean | undefined,
): HTMLStyleElement | undefined;
export function installStyle(
  document: Document,
  id: string,
  css: string,
  enabled?: boolean,
): HTMLStyleElement | undefined {
  if (enabled === false) return undefined;
  const style = document.createElement('style');
  style.dataset.webmusicUi = id;
  style.textContent = css;
  return style;
}

const shared = new WeakMap<Node, Map<string, HTMLStyleElement>>();

/**
 * Serve a presenter's stylesheet to `host` from the root it is in (DEC-094):
 * one node per stylesheet in the document's head or the shadow root, however
 * many mounts ask, in place of a copy beside each of them. The node carries
 * `data-webmusic-ui` and `data-webmusic-shared`, is appended once and left
 * there, as a page's own stylesheet is; a node a page removed is added again
 * by the next mount.
 *
 * Returns false, adding nothing, when `host` is in neither a document nor a
 * shadow root: the caller then installs its own node, as without sharing. A
 * host moved to another root afterwards must be mounted again there.
 */
export function shareStyle(host: Node, id: string, css: string): boolean {
  const root = host.getRootNode?.();
  const document = host.ownerDocument;
  if (!root || !document) return false;
  const into = root === document ? document.head : typeof (root as ShadowRoot).host === 'object' && (root as ShadowRoot).host ? root as ShadowRoot : undefined;
  if (!into) return false;
  const styles = shared.get(root) ?? new Map<string, HTMLStyleElement>();
  shared.set(root, styles);
  const existing = styles.get(id);
  if (existing?.isConnected && existing.getRootNode() === root && existing.textContent === css) return true;
  existing?.remove();
  const style = installStyle(document, id, css);
  style.dataset.webmusicShared = '';
  styles.set(id, style);
  into.append(style);
  return true;
}

/**
 * Write a rule's declarations straight onto a node.
 *
 * The other half of {@link installStyle}: a host that opts out of the
 * stylesheet still needs the box, and this paints it from the very same
 * records the sheet is generated from, so the two cannot drift. Custom
 * properties go through the same call — `setProperty` takes both.
 */
export function paint(
  node: {style: CSSStyleDeclaration},
  ...groups: ReadonlyArray<Readonly<Record<string, string>>>
): void {
  for (const group of groups) {
    for (const [property, value] of Object.entries(group)) {
      node.style.setProperty(property, value);
    }
  }
}
