// A strip of square icon controls (Visual design → Controls, DEC-098): the
// frame of an Element that is one row of controls, its icon buttons edge to
// edge and its readouts as cells with their own inline inset. It reads only
// the shared roles, so a theme that sets them restyles it with every other
// component; its nodes carry the parts the Element names.

/** Icons on a 24-unit grid, drawn at 16px with a 1.5 stroke. */
export const STRIP_ICONS = Object.freeze({
  microphone: '<path d="M9 3h6v11H9z"/><path d="M6 10v3a6 6 0 0 0 12 0v-3M12 19v3M8 22h8"/>',
  play: '<path d="M7 5v14l11-7z"/>',
  stop: '<path d="M6 6h12v12H6z"/>',
  download: '<path d="M12 4v11M7 10l5 5 5-5"/><path d="M5 19h14"/>',
});

export const STRIP_STYLE = `
:host{display:block;min-width:0;max-width:100%}
:host([hidden]){display:none}
:where(.wm-strip){display:flex;align-items:stretch;box-sizing:border-box;min-width:0;min-height:var(--wm-control-size,2rem);
  border:var(--wm-component-border,var(--wm-line-width,1px) solid var(--wm-border,light-dark(#d8d8d8,#333)));
  border-radius:var(--wm-component-radius,0);background:var(--wm-component-background,var(--wm-surface,light-dark(#fff,#111)));
  color:var(--wm-foreground,light-dark(#111,#eee));font-family:var(--wm-font-mono,ui-monospace,monospace);font-size:.75rem}
:where(.wm-strip__button){flex:none;display:inline-flex;align-items:center;justify-content:center;box-sizing:border-box;
  width:var(--wm-control-size,2rem);min-height:var(--wm-control-size,2rem);margin:0;padding:0;border:0;
  border-radius:var(--wm-control-radius,0);background:transparent;color:var(--wm-foreground-muted,light-dark(#777,#aaa));cursor:pointer}
:where(.wm-strip__button:hover){color:var(--wm-foreground,light-dark(#111,#eee));background:var(--wm-surface-muted,light-dark(#f3f3f3,#1c1c1c))}
:where(.wm-strip__button[aria-pressed="true"]){color:var(--wm-accent-foreground,light-dark(#fff,#111));background:var(--wm-foreground,light-dark(#111,#eee))}
:where(.wm-strip__button:disabled){opacity:.3;cursor:default}
:where(.wm-strip__button:focus-visible){outline:2px solid var(--wm-focus-ring,light-dark(#111,#eee));outline-offset:-2px}
:where(.wm-strip__button svg){width:16px;height:16px;fill:none;stroke:currentColor;stroke-width:1.5;stroke-linecap:square;stroke-linejoin:miter}
:where(.wm-strip__cell){flex:1 1 auto;display:flex;align-items:center;box-sizing:border-box;min-width:0;padding:0 .5rem;
  border-left:var(--wm-line-width,1px) solid var(--wm-control-border,var(--wm-border,light-dark(#d8d8d8,#333)))}
:where(.wm-strip__track){position:relative;flex:1 1 auto;height:.375rem;min-width:2rem;background:var(--wm-surface-muted,light-dark(#f3f3f3,#1c1c1c))}
:where(.wm-strip__fill){position:absolute;inset:0 auto 0 0;width:0;background:var(--wm-accent,light-dark(#111,#eee))}
:where(.wm-strip__offscreen){position:absolute;width:1px;height:1px;margin:-1px;padding:0;border:0;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
`;

/** The strip's root, with the Element's stylesheet in front of it. */
export function createStrip(root: ShadowRoot, part: string, label: string): HTMLElement {
  const document = root.ownerDocument;
  const style = document.createElement('style');
  style.textContent = STRIP_STYLE;
  const strip = document.createElement('div');
  strip.className = 'wm-strip';
  strip.setAttribute('part', part);
  strip.setAttribute('role', 'group');
  strip.setAttribute('aria-label', label);
  root.replaceChildren(style, strip);
  return strip;
}

/** A square icon button named by `label`, whose icon is hidden from assistive technology. */
export function stripButton(document: Document, part: string, label: string, icon: string): HTMLButtonElement {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'wm-strip__button';
  button.setAttribute('part', part);
  setStripButton(button, label, icon);
  return button;
}

/** Rename a strip button and draw another icon on it. */
export function setStripButton(button: HTMLButtonElement, label: string, icon: string): void {
  button.setAttribute('aria-label', label);
  button.title = label;
  button.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">${icon}</svg>`;
}
