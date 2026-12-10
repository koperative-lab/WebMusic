/**
 * How an Element is made as tall as the box a host gives it (DEC-094). An
 * Element that draws on a surface whose height it chooses declares one as
 * the static `hostFit` of its class; a host applies it with
 * {@link fitElementHeight} and needs to know nothing else about the Element.
 */
export type ElementHeightFit =
  /** A height token on the Element sizes `surface`, measured inside `content`: both are selectors in its shadow root, or in the Element. */
  | {readonly kind: 'token'; readonly property: string; readonly content: string; readonly surface: string; readonly least: number}
  /** The Element's `height` attribute, in CSS pixels; `content`, when given, is measured to find what its tools take. */
  | {readonly kind: 'attribute'; readonly least: number; readonly content?: string};

/**
 * Options of `fitElementHeight`: the fit to apply in place of the one the
 * Element's class declares, and the height it returns to when the fit is released.
 */
export interface ElementFitOptions {
  /** The fit to apply instead of the one the Element's class declares. */
  readonly fit?: ElementHeightFit;
  /**
   * What the Element's height goes back to when the fit is released: the
   * `height` attribute's value, or the token's, and `null` to remove it.
   * `initial` is what it was when fitting began, which is the default.
   */
  readonly restore?: (initial: string | null) => string | null;
  /**
   * Show all of the Element in a box too small for it (DEC-099). When the
   * Element cannot be laid out as small as its box — its drawing is at its
   * least height, it declares no fit and is taller than the box, or what it
   * holds is wider than the box — it is laid out as large as it needs, in the
   * box's proportions, and scaled down to the box, so nothing is cut off and
   * nothing has to be scrolled into view. The fit then owns the Element's
   * inline `width`, `height`, `transform` and `transform-origin` as well, and
   * gives them back when released. One found larger than its box is scaled a
   * quarter of a second later, if it still needs as much: what an Element
   * holds may be larger than its box only until it has laid it out. With it, an Element that declares no fit
   * is fitted too. Default false: the Element is left to its box's overflow.
   */
  readonly contain?: boolean;
}

/** How long an Element found larger than its box is left to lay itself out before it is scaled down, in milliseconds. */
const SETTLE_MS = 250;

const text = (value: unknown): value is string => typeof value === 'string' && value.length > 0;

/** The fit an Element's class declares as its static `hostFit`, if it is a well-formed one. */
export function elementFitOf(element: Element): ElementHeightFit | undefined {
  const fit = (element.constructor as {hostFit?: unknown} | undefined)?.hostFit as Partial<Record<string, unknown>> | undefined;
  if (!fit || typeof fit !== 'object' || typeof fit.least !== 'number' || !(fit.least >= 0)) return undefined;
  if (fit.kind === 'token') return text(fit.property) && text(fit.content) && text(fit.surface) ? fit as unknown as ElementHeightFit : undefined;
  if (fit.kind === 'attribute') return fit.content === undefined || text(fit.content) ? fit as unknown as ElementHeightFit : undefined;
  return undefined;
}

/** How a fit is applied: which part is measured and what is written. */
interface Fitting {
  parts?(root: ParentNode): {content: HTMLElement | null; surface: HTMLElement | null};
  read(element: HTMLElement): string | null;
  write(element: HTMLElement, pixels: number): void;
  clear(element: HTMLElement, own: string | null): void;
  readonly least: number;
}

function fittingOf(fit: ElementHeightFit): Fitting {
  if (fit.kind === 'token') return {
    parts: root => ({content: root.querySelector<HTMLElement>(fit.content), surface: root.querySelector<HTMLElement>(fit.surface)}),
    read: element => element.style.getPropertyValue(fit.property) || null,
    write: (element, pixels) => element.style.setProperty(fit.property, `${pixels}px`),
    clear: (element, own) => { if (own === null) element.style.removeProperty(fit.property); else element.style.setProperty(fit.property, own); },
    least: fit.least,
  };
  const content = fit.content;
  return {
    ...(content ? {parts: (root: ParentNode) => ({content: root.querySelector<HTMLElement>(content), surface: null})} : {}),
    read: element => element.getAttribute('height'),
    write: (element, pixels) => { if (element.getAttribute('height') !== String(pixels)) element.setAttribute('height', String(pixels)); },
    clear: (element, own) => { if (own === null) element.removeAttribute('height'); else element.setAttribute('height', own); },
    least: fit.least,
  };
}

/**
 * Make an Element as tall as its box (DEC-094): the part that draws takes
 * the height its tools and readouts leave, and follows the box when it is
 * resized. The Element must already be inside `box`, by default its parent,
 * which sets its width and has a height of its own. An Element that declares
 * no fit, and is given none, keeps its own height. With `contain`, an
 * Element that cannot be as small as its box is scaled down to it (DEC-099).
 * Returns the release function, which gives the Element its own height back.
 *
 * The caller owns the release; the fit owns the Element's `height` attribute
 * or height token until then, so nothing else should write it meanwhile.
 */
export function fitElementHeight(element: HTMLElement, box: HTMLElement | null = element.parentElement, options: ElementFitOptions = {}): () => void {
  const fit = options.fit ?? elementFitOf(element);
  const view = element.ownerDocument?.defaultView;
  const contain = options.contain === true;
  if ((!fit && !contain) || !box || !view || typeof view.ResizeObserver !== 'function') return () => {};
  const fitting = fit ? fittingOf(fit) : undefined;
  const initial = fitting ? fitting.read(element) : null;
  // What the Element's inline style had before a scale was written over it: read when one is, and put back when
  // it goes. Until then the style is the Element's own — one that writes its `height` attribute as an inline height
  // must not lose it each time it is measured, or it is as high as everything it holds.
  const SCALED = ['width', 'height', 'transform', 'transform-origin'] as const;
  let own: string[] | undefined;
  let mirrored = false;
  let written: number | undefined;
  let watched: HTMLElement | undefined;
  /** What the watched content holds, each observed for coming, going and changing size. */
  const rows = new Set<Element>();
  let frame = 0;
  let tries = 0;
  let scale = 1;
  let released = false;
  /** What it needed when it was first found larger than its box, and when: see `settledLarge`. */
  let large: {seen: string; since: number} | undefined;
  let settling = 0;
  /**
   * Lay the Element out for a box `1 / next` times as wide and draw it `next` times as large: the box itself at 1.
   * Its height stays its own meanwhile, so that what it needs can be measured; {@link fill} sets it afterwards.
   */
  const setScale = (next: number, width: number) => {
    scale = next;
    if (own) {
      const kept = own;
      // An inline height that was the Element's own writing of its `height` attribute follows the attribute, which
      // the fit changed while the scale was on: the height it had before would be one it was never given.
      if (mirrored) { const given = element.getAttribute('height'); kept[1] = given === null ? '' : `${given}px`; }
      SCALED.forEach((property, index) => { if (kept[index]) element.style.setProperty(property, kept[index]!); else element.style.removeProperty(property); });
      own = undefined;
    }
    if (next >= 1) return;
    own = SCALED.map(property => element.style.getPropertyValue(property));
    const given = element.getAttribute('height');
    mirrored = fit?.kind === 'attribute' && given !== null && own[1] === `${given}px`;
    element.style.setProperty('width', `${width / next}px`);
    element.style.setProperty('transform-origin', '0 0');
    element.style.setProperty('transform', `scale(${next})`);
  };
  /** A scaled Element is as tall as the box it is drawn into, whatever height its own style gave it. */
  const fill = (height: number) => { if (scale < 1) element.style.setProperty('height', `${height / scale}px`); };
  /** What surrounds the drawing, and the least height the Element can be laid out at; `undefined` until it has drawn itself. */
  const measure = (): {content: HTMLElement | null; chrome: number; least: number} | undefined => {
    if (!fitting) return {content: null, chrome: 0, least: Math.max(element.offsetHeight, element.scrollHeight)};
    if (!fitting.parts) {
      // The Element's own height is the height it is given and whatever it draws round that: a frame, a row of tools.
      const chrome = written === undefined ? 0 : Math.max(0, Math.max(element.offsetHeight, element.scrollHeight) - written);
      return {content: null, chrome, least: chrome + fitting.least};
    }
    const {content, surface} = fitting.parts(element.shadowRoot ?? element);
    if (!content || (!surface && written === undefined)) return undefined;
    const chrome = content.offsetHeight - (surface ? surface.offsetHeight : written!);
    return {content, chrome, least: chrome + fitting.least};
  };
  /**
   * Whether an Element that does not show at its own size is to be scaled now. What it holds may be larger than
   * its box only for a moment: a score engraved before its lines are broken and its pages are windowed is as wide
   * and as high as the whole piece until its Element lays it out, and scaled then, it would be laid out for that
   * size and stay a sliver. So an Element that was not scaled already waits: it is scaled when what it needs is
   * still the same after {@link SETTLE_MS}. One that is scaled already is judged at once, so that it follows its box.
   */
  const settledLarge = (wasScaled: boolean): boolean => {
    if (wasScaled) return true;
    const needs = measure();
    const seen = `${element.scrollWidth}:${needs ? Math.round(needs.least) : 0}`, now = Date.now();
    if (large && large.seen === seen) return now - large.since >= SETTLE_MS;
    large = {seen, since: now};
    return false;
  };
  const apply = () => {
    frame = 0;
    if (released) return;
    const boxWidth = box.clientWidth, boxHeight = box.clientHeight;
    if (boxHeight <= 0) return;
    if (contain && boxWidth > 0) {
      // Read in one turn, so nothing is painted in between. All of it shows at `at` when it is no wider than
      // the layout that scale gives it and no taller, at its least, than the box is in that layout.
      const shows = (at: number): boolean => {
        setScale(at, boxWidth);
        const needs = measure();
        return element.scrollWidth <= element.clientWidth + 1 && !(needs && needs.least > boxHeight / at + 0.5);
      };
      const wasScaled = scale < 1;
      if (shows(1)) large = undefined;
      else if (!settledLarge(wasScaled)) {
        // Left as it is meanwhile, at its own size and with the height it was last given, and measured again once it
        // has had time to lay itself out: a height written for what it needs at this moment would be its least one,
        // and an Element may take so small a height for none at all and stay as large as everything it holds.
        if (!settling) settling = view.setTimeout(() => { settling = 0; tries = 0; schedule(); }, SETTLE_MS + 1);
        fill(boxHeight);
        return;
      } else {
        large = undefined;
        // Down to a scale that shows all of it: a wider layout needs less height, never more, so a few rounds reach one.
        let high = 1;
        for (let round = 0; round < 4; round++) {
          const needs = measure();
          let next = scale;
          if (needs && needs.least > boxHeight / scale + 0.5) next = Math.min(next, boxHeight / needs.least);
          if (element.scrollWidth > element.clientWidth + 1) next = Math.min(next, boxWidth / element.scrollWidth);
          if (!(next > 0) || next >= scale) break;
          high = scale;
          setScale(next, boxWidth);
        }
        // Then back up towards the largest that still does: rows that unwrapped in the wider layout left room.
        let low = scale;
        for (let round = 0; round < 4 && high - low > 0.01; round++) {
          const middle = (low + high) / 2;
          if (shows(middle)) low = middle; else high = middle;
        }
        if (scale !== low) setScale(low, boxWidth);
      }
    }
    if (!fitting) { fill(boxHeight); return; }
    const available = boxHeight / scale;
    let next: number;
    if (!fitting.parts) next = available - (measure()?.chrome ?? 0);
    else {
      const needs = measure();
      // The Element draws itself after it is connected, some only once they have data.
      if (!needs) {
        if (written === undefined) { written = Math.max(fitting.least, Math.round(available)); fitting.write(element, written); }
        if (tries++ < 120) schedule();
        fill(boxHeight);
        return;
      }
      // A readout that wraps or a tool row that appears changes what is left for the drawing.
      if (needs.content && needs.content !== watched) {
        if (watched) observer.unobserve(watched);
        observer.observe(needs.content);
        watched = needs.content;
      }
      // So does a row that goes or comes back while the content stays as high as its box: one a rule takes out
      // (DEC-103) leaves the content's own size as it was, so each thing the content holds is watched as well.
      if (needs.content) {
        const held = new Set<Element>([...needs.content.children].filter(child => child.localName !== 'style'));
        for (const child of rows) if (!held.has(child)) { observer.unobserve(child); rows.delete(child); }
        for (const child of held) if (!rows.has(child)) { observer.observe(child); rows.add(child); }
      }
      next = available - needs.chrome;
    }
    next = Math.max(fitting.least, Math.round(next));
    fill(boxHeight);
    if (next === written) return;
    written = next;
    fitting.write(element, next);
    // What surrounds the drawing can change with its size, and an Element may draw a new height a moment later: measure once more.
    if (tries++ < 120) schedule();
  };
  const schedule = () => { if (!frame && !released) frame = view.requestAnimationFrame(apply); };
  const observer = new view.ResizeObserver(() => { tries = 0; schedule(); });
  observer.observe(box);
  // An Element with no fit is measured itself: what it holds may arrive after it is connected.
  if (!fitting) observer.observe(element);
  schedule();
  return () => {
    if (released) return;
    released = true;
    observer.disconnect();
    if (frame) view.cancelAnimationFrame(frame);
    if (settling) view.clearTimeout(settling);
    if (scale < 1) setScale(1, 0);
    if (!fitting || !fit) return;
    const restored = options.restore ? options.restore(initial) : initial;
    if (written !== undefined || fit.kind === 'token' || restored !== fitting.read(element)) fitting.clear(element, restored);
  };
}
