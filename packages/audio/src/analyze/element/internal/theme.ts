/** The live Analyze surfaces' host layout. */

/** Keep the light-DOM host fluid without overriding caller CSS or native hidden. */
function applyAnalysisHostLayout(host: HTMLElement, root: HTMLElement): void {
  const selector = host.localName.replace(/[^a-z0-9-]/gi, (char) => `\\${char.codePointAt(0)!.toString(16)} `);
  const style = host.ownerDocument.createElement('style');
  // The stylesheet travels with this rendered root, so replacing a card or
  // disconnecting its host cannot leave document-level styles behind.
  style.textContent = `:where(${selector}) { box-sizing: border-box; inline-size: 100%; min-inline-size: 0; max-inline-size: 100%; }
:where(${selector}:not([hidden])) { display: block; }`;
  root.prepend(style);
}

/**
 * Keep the light-DOM host fluid around a freshly rendered panel. The panel's
 * surface is its own stylesheet's (DEC-116), not inline style on its root.
 */
export function applyAnalysisTheme(host: HTMLElement, root: HTMLElement): void {
  applyAnalysisHostLayout(host, root);
}
