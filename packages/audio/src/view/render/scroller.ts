// The native scroller of a renderer: it owns wheel, trackpad and keyboard
// panning, and lies under the drawing it pans.

/** Marks a renderer's native scroller; its scrollbar is hidden by {@link hiddenScrollbarStyle}. */
const HIDDEN_SCROLLBAR_ATTRIBUTE = 'data-wm-hidden-scrollbar';
/** Marks the box that holds a scroller and the drawing over it. */
const SCROLL_BOX_ATTRIBUTE = 'data-wm-scroll-box';

/**
 * Hide the scrollbar of the scrolling layer of `box` while keeping wheel,
 * trackpad and keyboard scrolling (Visual design: scrolling surfaces). The
 * standard property is inline; the WebKit pseudo-element needs the scoped rule
 * below.
 */
export function hideScrollbar(box: HTMLElement, scroller: HTMLElement): void {
  box.setAttribute(SCROLL_BOX_ATTRIBUTE, '');
  scroller.setAttribute(HIDDEN_SCROLLBAR_ATTRIBUTE, '');
  scroller.style.setProperty('scrollbar-width', 'none');
}

/**
 * The scoped stylesheet behind {@link hideScrollbar}, mounted inside the
 * renderer's own box. Some browsers let the keyboard reach whatever scrolls;
 * the drawing lies over the scroller, so the box that holds both is outlined.
 * The box is marked, because a browser asks every element of the page a
 * `:has()` that names none.
 */
export function hiddenScrollbarStyle(document: Document): HTMLStyleElement {
  const style = document.createElement('style');
  style.textContent =
    `:where([${HIDDEN_SCROLLBAR_ATTRIBUTE}]) { scrollbar-width: none; }\n` +
    `:where([${HIDDEN_SCROLLBAR_ATTRIBUTE}])::-webkit-scrollbar { display: none; }\n` +
    `:where([${HIDDEN_SCROLLBAR_ATTRIBUTE}]:focus-visible) { outline: none; }\n` +
    `:where([${SCROLL_BOX_ATTRIBUTE}]:has(> [${HIDDEN_SCROLLBAR_ATTRIBUTE}]:focus-visible))::after { content: ''; position: absolute; inset: 0; pointer-events: none; ` +
    `outline: var(--wm-focus-ring, 2px solid var(--wm-focus, var(--wm-foreground, light-dark(#111, #eee)))); outline-offset: -2px; }`;
  return style;
}
