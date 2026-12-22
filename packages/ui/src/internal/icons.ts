/**
 * The kit's icon and icon-button vocabulary, from Visual design
 * (.agents/design/VISUAL-DESIGN.md#icons and #controls).
 *
 * Icons are inline SVG on a 24-unit grid drawn at 16px with a 1.5
 * `currentColor` stroke, square caps and mitred joins, and are hidden from
 * assistive technology: the button carries the name in `aria-label` and
 * `title`. Unicode glyphs (▶ ⏸ ⏹ ⏮ ⏭ ●) are not icons — several render as
 * colour emoji on Apple platforms and none follow the stroke weight.
 *
 * String builders and one DOM factory; nothing here reads a browser global.
 */

/** Path data for the icons more than one presenter draws. A presenter keeps its own private shapes. */
export const ICON_PATHS = Object.freeze({
  play: '<path d="M7 5v14l11-7z"/>',
  pause: '<path d="M8 5v14M16 5v14"/>',
  stop: '<path d="M6 6h12v12H6z"/>',
  record: '<path d="M12 6a6 6 0 1 0 0 12a6 6 0 1 0 0-12z"/>',
  previous: '<path d="M6 5v14"/><path d="M18 5L9 12l9 7z"/>',
  next: '<path d="M18 5v14"/><path d="M6 5l9 7-9 7z"/>',
  download: '<path d="M12 4v11M7 10l5 5 5-5"/><path d="M5 19h14"/>',
  freeze: '<path d="M12 3v18M4.2 7.5l15.6 9M4.2 16.5l15.6-9"/>',
  reset: '<path d="M5 12a7 7 0 1 0 2-5"/><path d="M5 4v4h4"/>',
  clear: '<path d="M6 6l12 12M18 6L6 18"/>',
  hold: '<path d="M4 20V9M10 20V5M16 20v-7M22 20V9"/><path d="M8 3h4M14 11h4"/>',
  keyboard: '<path d="M3 6h18v12H3z"/><path d="M7 10h0M11 10h0M15 10h0M8 14h8"/>',
  microphone: '<path d="M9 3h6v11H9z"/><path d="M6 10v3a6 6 0 0 0 12 0v-3M12 19v3M8 22h8"/>',
  tap: '<path d="M9 11V5a2 2 0 0 1 4 0v6"/><path d="M13 9a2 2 0 0 1 4 0v3a7 7 0 0 1-7 7h-1a5 5 0 0 1-4-2l-2-3a2 2 0 0 1 3-2l2 2"/>',
  // The editors' tools (DEC-132): editing, range, marker, view and beat-grid glyphs.
  select: '<path d="M6 4v15l4-4 3 6 2-1-3-6h6z"/>',
  razor: '<path d="M12 3v18"/><path d="M5 8l4 4-4 4M19 8l-4 4 4 4"/>',
  points: '<path d="M3 17l5-9 5 6 4-8 4 5"/><path d="M7 7h2v2H7zM12 13h2v2h-2zM16 5h2v2h-2z"/>',
  cut: '<path d="M6 6l12 12M18 6L6 18"/><path d="M4 4h4v4H4zM16 16h4v4h-4z"/>',
  copy: '<path d="M8 8h12v12H8z"/><path d="M4 16V4h12"/>',
  paste: '<path d="M6 5h12v16H6z"/><path d="M9 3h6v4H9z"/>',
  delete: '<path d="M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13"/>',
  trim: '<path d="M4 6v12M20 6v12"/><path d="M8 12h8"/><path d="M8 9v6M16 9v6"/>',
  silence: '<path d="M3 12h18"/><path d="M7 9v6M17 9v6"/>',
  'fade-in': '<path d="M3 19L21 5v14z"/>',
  'fade-out': '<path d="M3 5l18 14H3z"/>',
  marker: '<path d="M6 3v18"/><path d="M6 4h11l-3 4 3 4H6"/>',
  process: '<path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0"/><path d="M14 4h4v4h-4zM8 10h4v4H8zM16 16h4v4h-4z"/>',
  snap: '<path d="M6 5h4v7a2 2 0 0 0 4 0V5h4v7a6 6 0 0 1-12 0z"/><path d="M6 9h4M14 9h4"/>',
  lines: '<path d="M3 18l6-10 5 7 7-11"/>',
  undo: '<path d="M9 14l-5-5 5-5"/><path d="M4 9h11a5 5 0 0 1 0 10h-4"/>',
  redo: '<path d="M15 14l5-5-5-5"/><path d="M20 9H9a5 5 0 0 0 0 10h4"/>',
  'zoom-out': '<path d="M12 5v14"/><path d="M3 12h6M6.5 9.5L9 12l-2.5 2.5M21 12h-6M17.5 9.5L15 12l2.5 2.5"/>',
  'zoom-in': '<path d="M12 5v14"/><path d="M4 12h5M6.5 9.5L4 12l2.5 2.5M20 12h-5M17.5 9.5L20 12l-2.5 2.5"/>',
  fit: '<path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5"/>',
  values: '<path d="M4 7h10M18 7h2M4 17h4M12 17h8"/><path d="M14 5h4v4h-4zM8 15h4v4H8z"/>',
  grid: '<path d="M4 4v16M9.5 4v16M15 4v16M20 4v16"/><path d="M4 4h3"/>',
  'grid-edit': '<path d="M4 4v16M9 4v16"/><path d="M13 20l1-4 5-5 3 3-5 5z"/>',
  downbeat: '<path d="M12 4v16"/><path d="M7 4h10l-5 5z"/>',
  earlier: '<path d="M3 12l4-3v6z"/><path d="M11 6v12M15 6v12M19 6v12"/>',
  later: '<path d="M5 6v12M9 6v12M13 6v12"/><path d="M21 12l-4-3v6z"/>',
  widen: '<path d="M2 12l3-3v6z"/><path d="M8 6v12M12 6v12M16 6v12"/><path d="M22 12l-3-3v6z"/>',
  narrow: '<path d="M6 12L3 9v6z"/><path d="M10 6v12M12 6v12M14 6v12"/><path d="M18 12l3-3v6z"/>',
  double: '<path d="M5 6v12M8 6v12M11 6v12M14 6v12"/>',
  half: '<path d="M5 6v12M12 6v12"/>',
  'grid-clear': '<path d="M4 4v16M9 4v16M14 4v6"/><path d="M14 14l6 6M20 14l-6 6"/>',
  draw: '<path d="M5 19l1-4L16 5l3 3L9 18z"/><path d="M14 7l3 3"/>',
  velocity: '<path d="M5 20v-6M10 20V6M15 20v-9M20 20v-4"/><path d="M4 13h2v2H4zM9 5h2v2H9zM14 10h2v2h-2zM19 15h2v2h-2z"/>',
  'rows-shorter': '<path d="M5 12h14"/><path d="M12 3v6M9.5 6.5L12 9l2.5-2.5M12 21v-6M9.5 17.5L12 15l2.5 2.5"/>',
  'rows-taller': '<path d="M5 12h14"/><path d="M12 4v5M9.5 6.5L12 4l2.5 2.5M12 20v-5M9.5 17.5L12 20l2.5-2.5"/>',
  // Notation editing (DEC-135): input marks, accidentals, layout, scale and the note values.
  dot: '<path d="M10 10h4v4h-4z"/>',
  rest: '<path d="M10 4l4 5-3 4 3 4c-2-1-4 0-3 3-3-2-2-6 1-5l-3-4 2-3z"/>',
  flat: '<path d="M8 3v17c4-1 8-3 8-7 0-3-4-3-8 0"/>',
  natural: '<path d="M8 3v13l8-3M16 21V8L8 11"/>',
  sharp: '<path d="M10 3v18M15 3v18M6 10l12-3M6 17l12-3"/>',
  tie: '<path d="M4 14c4 5 12 5 16 0"/><path d="M5 14c4 3.5 10 3.5 14 0"/>',
  page: '<path d="M6 3h12v18H6z"/><path d="M9 8h6M9 12h6M9 16h4"/>',
  flow: '<path d="M4 6h16M4 10h16M4 14h16M4 18h10"/>',
  larger: '<path d="M5 12h14M12 5v14"/>',
  smaller: '<path d="M5 12h14"/>',
  'note-whole': '<path d="M7 12a5 3.2 0 1 0 10 0a5 3.2 0 1 0-10 0z"/>',
  'note-half': '<path d="M6 16a4 2.6 0 1 0 8 0a4 2.6 0 1 0-8 0z"/><path d="M14 16V3"/>',
  'note-quarter': '<path d="M6 16a4 2.6 0 1 0 8 0a4 2.6 0 1 0-8 0z" fill="currentColor"/><path d="M14 16V3"/>',
  'note-eighth': '<path d="M6 16a4 2.6 0 1 0 8 0a4 2.6 0 1 0-8 0z" fill="currentColor"/><path d="M14 16V3c0 3 5 4 5 8"/>',
  'note-16th': '<path d="M6 17a4 2.6 0 1 0 8 0a4 2.6 0 1 0-8 0z" fill="currentColor"/><path d="M14 17V3c0 3 5 3 5 6M14 7c0 3 5 3 5 6"/>',
  'note-32nd': '<path d="M6 18a4 2.6 0 1 0 8 0a4 2.6 0 1 0-8 0z" fill="currentColor"/><path d="M14 18V2c0 2 5 2 5 5M14 6c0 2 5 2 5 5M14 10c0 2 5 2 5 5"/>',
  'note-64th': '<path d="M6 19a4 2.6 0 1 0 8 0a4 2.6 0 1 0-8 0z" fill="currentColor"/><path d="M14 19V2c0 2 4 2 4 4M14 5c0 2 4 2 4 4M14 8c0 2 4 2 4 4M14 11c0 2 4 2 4 4"/>',
  rising: '<path d="M3 17h6l6-10h6"/>',
  falling: '<path d="M3 7h6l6 10h6"/>',
  both: '<path d="M3 12h4l5-7 5 14 4-7h0"/>',
});

/** Inline-SVG markup for an icon (for builders that set innerHTML). */
export function iconMarkup(paths: string): string {
  return `<svg data-icon viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="square" stroke-linejoin="miter">${paths}</svg>`;
}

/** A stroke icon element ready to append to a button. */
export function strokeIcon(document: Document, paths: string): SVGSVGElement {
  const holder = document.createElement('span');
  holder.innerHTML = iconMarkup(paths);
  return holder.firstElementChild as SVGSVGElement;
}

/**
 * Give a button an icon and its name. The name goes to `aria-label` and
 * `title`; any previous content is replaced. An optional short mono readout
 * (`×2`, `MID`) may sit beside the icon.
 */
export function setIconButton(button: HTMLButtonElement, paths: string, label: string, readout?: string, readoutPart?: string): void {
  const document = button.ownerDocument;
  button.replaceChildren(strokeIcon(document, paths));
  if (readout) {
    const value = document.createElement('span');
    value.dataset.readout = '';
    if (readoutPart) value.setAttribute('part', readoutPart);
    value.textContent = readout;
    button.append(value);
  }
  button.setAttribute('aria-label', label);
  button.title = label;
}

/**
 * Declarations for an icon button: muted idle icon without fill or border,
 * ink with a raised fill on hover, inverted when pressed or expanded, 30% when
 * disabled, and a 2px ink focus outline drawn inside. `selector` is the
 * button's class selector; rules use `:where()` so application CSS wins.
 */
export function iconButtonCss(selector: string, component: string): string {
  return `
:where(${selector}) {
  display: inline-flex; align-items: center; justify-content: center; gap: .25rem; flex: none; box-sizing: border-box;
  min-width: var(--wm-${component}-height, var(--wm-control-size, 2rem)); height: var(--wm-${component}-height, var(--wm-control-size, 2rem));
  margin: 0; padding: 0 .375rem; border: 0; border-radius: var(--wm-control-radius, 0); background: transparent;
  color: var(--wm-foreground-muted, light-dark(#777, #aaa)); font: 500 .6875rem/1 var(--wm-font-mono, ui-monospace, SFMono-Regular, Menlo, monospace);
  cursor: pointer;
}
:where(${selector}:hover:not(:disabled)) { color: var(--wm-foreground, light-dark(#111, #eee)); background: var(--wm-surface-muted, light-dark(#f3f3f3, #1c1c1c)); }
:where(${selector}[aria-pressed="true"], ${selector}[aria-expanded="true"]) {
  color: var(--wm-accent-foreground, light-dark(#fff, #111)); background: var(--wm-foreground, light-dark(#111, #eee));
}
:where(${selector}:disabled) { opacity: .3; cursor: default; background: transparent; }
:where(${selector}:focus-visible) { outline: var(--wm-focus-ring, 2px solid var(--wm-foreground, light-dark(#111, #eee))); outline-offset: -2px; }
:where(${selector} svg[data-icon]) { width: 16px; height: 16px; flex: none; }
`;
}

/** Declarations that hide a scrolling region's scrollbar while keeping it scrollable. */
export function hiddenScrollbarCss(selector: string): string {
  return `:where(${selector}) { scrollbar-width: none; }\n:where(${selector})::-webkit-scrollbar { display: none; }\n`;
}

/** Visually hidden but announced: for instructions and live status (Visual design → Type). */
export const visuallyHiddenDeclarations: Readonly<Record<string, string>> = Object.freeze({
  position: 'absolute',
  width: '1px',
  height: '1px',
  margin: '-1px',
  padding: '0',
  border: '0',
  overflow: 'hidden',
  clip: 'rect(0 0 0 0)',
  'clip-path': 'inset(50%)',
  'white-space': 'nowrap',
});

/** {@link visuallyHiddenDeclarations} as a CSS rule body. */
export const visuallyHiddenCss = Object.entries(visuallyHiddenDeclarations).map(([property, value]) => `${property}: ${value};`).join(' ');
