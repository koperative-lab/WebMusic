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

export interface ElementFitOptions {
  /** The fit to apply instead of the one the Element's class declares. */
  readonly fit?: ElementHeightFit;
  /**
   * What the Element's height goes back to when the fit is released: the
   * `height` attribute's value, or the token's, and `null` to remove it.
   * `initial` is what it was when fitting began, which is the default.
   */
  readonly restore?: (initial: string | null) => string | null;
}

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
 * no fit, and is given none, keeps its own height. Returns the release
 * function, which gives the Element its own height back.
 *
 * The caller owns the release; the fit owns the Element's `height` attribute
 * or height token until then, so nothing else should write it meanwhile.
 */
export function fitElementHeight(element: HTMLElement, box: HTMLElement | null = element.parentElement, options: ElementFitOptions = {}): () => void {
  const fit = options.fit ?? elementFitOf(element);
  const view = element.ownerDocument?.defaultView;
  if (!fit || !box || !view || typeof view.ResizeObserver !== 'function') return () => {};
  const fitting = fittingOf(fit);
  const initial = fitting.read(element);
  let written: number | undefined;
  let watched: HTMLElement | undefined;
  let frame = 0;
  let tries = 0;
  let released = false;
  const apply = () => {
    frame = 0;
    if (released) return;
    const available = box.clientHeight;
    if (available <= 0) return;
    let next = available;
    if (fitting.parts) {
      const {content, surface} = fitting.parts(element.shadowRoot ?? element);
      // The Element draws itself after it is connected, some only once they have data.
      if (!content || (!surface && written === undefined)) {
        if (written === undefined) { written = Math.max(fitting.least, available); fitting.write(element, written); }
        if (tries++ < 120) schedule();
        return;
      }
      // A readout that wraps or a tool row that appears changes what is left for the drawing.
      if (content !== watched) {
        if (watched) observer.unobserve(watched);
        observer.observe(content);
        watched = content;
      }
      const drawn = surface ? surface.offsetHeight : written!;
      next = drawn + available - content.offsetHeight;
    }
    next = Math.max(fitting.least, Math.round(next));
    if (next === written) return;
    written = next;
    fitting.write(element, next);
    // What surrounds the drawing can change with its size: measure once more.
    if (fitting.parts && tries++ < 120) schedule();
  };
  const schedule = () => { if (!frame && !released) frame = view.requestAnimationFrame(apply); };
  const observer = new view.ResizeObserver(() => { tries = 0; schedule(); });
  observer.observe(box);
  schedule();
  return () => {
    if (released) return;
    released = true;
    observer.disconnect();
    if (frame) view.cancelAnimationFrame(frame);
    const own = options.restore ? options.restore(initial) : initial;
    if (written !== undefined || fit.kind === 'token' || own !== fitting.read(element)) fitting.clear(element, own);
  };
}
