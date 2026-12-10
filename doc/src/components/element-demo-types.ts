// The one type switch an Element demo may carry (DEC-071). It writes the
// catalog's `switch` attribute — `type`, or the element's equivalent such as
// `layout` — on every instance of the demo's tag, and mirrors the attribute
// back, so a change made by the element itself keeps the switch truthful.
import type {DemoScope} from './demo-lifecycle';

const LABELS: Readonly<Record<string, string>> = {vu: 'VU', ppm: 'PPM', rta: 'RTA'};

/** Button caption for one attribute value: `piano-roll` → `Piano roll`. */
export function typeLabel(value: string): string {
  const known = LABELS[value];
  if (known) return known;
  const words = value.replace(/-/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/**
 * The value an absent attribute resolves to, read from the catalog fallback,
 * whose first word names it (`vu — needle dial…`, `piano-roll`). Undefined when
 * the fallback names none of the options.
 */
export function defaultType(options: readonly string[], fallback: string | undefined): string | undefined {
  const first = fallback?.trim().split(/[\s—;,:(]/)[0];
  return options.find((option) => option === first);
}

/** Bind one `[data-pg-types]` group to the instances of its demo's tag. */
export function bindTypeSwitch(group: HTMLElement, scope: DemoScope): void {
  const panel = group.closest<HTMLElement>('[data-wm-pg]');
  const stage = panel?.querySelector<HTMLElement>('[data-pg-stage]');
  const attribute = group.dataset.pgTypes;
  const tag = panel?.dataset.pgTag;
  if (!panel || !stage || !attribute || !tag) return;
  const fallback = group.dataset.pgDefault;
  const buttons = [...group.querySelectorAll<HTMLButtonElement>('button[data-value]')];
  const targets = (): Element[] => [...stage.querySelectorAll(tag)];

  const row = buttons[0]?.parentElement;
  const slide = row ? slideSideways(row, scope) : undefined;

  const sync = (): void => {
    const current = targets()[0]?.getAttribute(attribute) ?? fallback;
    for (const button of buttons) {
      const pressed = button.dataset.value === current;
      button.setAttribute('aria-pressed', String(pressed));
      button.dataset.on = String(pressed);
      if (pressed) slide?.reveal(button);
    }
  };

  for (const button of buttons) {
    scope.listen(button, 'focus', () => slide?.reveal(button));
    scope.listen(button, 'click', (event) => {
      if (slide?.dragged()) { event.preventDefault(); return; }
      const value = button.dataset.value;
      if (value === undefined) return;
      for (const target of targets()) {
        if (target.getAttribute(attribute) !== value) target.setAttribute(attribute, value);
      }
      sync();
    });
  }

  const observer = new MutationObserver(sync);
  observer.observe(stage, {subtree: true, childList: true, attributes: true, attributeFilter: [attribute]});
  scope.add(() => observer.disconnect());
  sync();
}

/** Pixels a press must travel before it drags the row instead of choosing. */
const DRAG_SLOP = 4;

/**
 * Lets a row of toggles too long for its panel slide sideways without a
 * scrollbar: a vertical wheel scrolls it, a press drags it, and each end that
 * hides toggles is marked (`data-more="start end"`) for the stylesheet's fade.
 * `reveal` scrolls one toggle fully into view; `dragged` says whether the
 * press that ends in a click moved the row, so that click chooses nothing.
 */
export function slideSideways(row: HTMLElement, scope: DemoScope): {reveal(button: HTMLElement): void; dragged(): boolean} {
  const mark = (): void => {
    const more = [];
    if (row.scrollLeft > 1) more.push('start');
    if (row.scrollLeft + row.clientWidth < row.scrollWidth - 1) more.push('end');
    if (more.length) row.dataset.more = more.join(' ');
    else delete row.dataset.more;
  };

  scope.listen(row, 'wheel', (event) => {
    const wheel = event as WheelEvent;
    if (row.scrollWidth <= row.clientWidth) return;
    // A horizontal gesture scrolls natively; only a vertical wheel is turned sideways.
    if (Math.abs(wheel.deltaX) >= Math.abs(wheel.deltaY)) return;
    const before = row.scrollLeft;
    row.scrollLeft += wheel.deltaY;
    // At either end the page scrolls on, as it would past any other strip.
    if (row.scrollLeft !== before) wheel.preventDefault();
  });

  let press: {id: number; x: number; left: number} | undefined;
  let moved = false;
  scope.listen(row, 'pointerdown', (event) => {
    const pointer = event as PointerEvent;
    if (pointer.pointerType !== 'mouse' || pointer.button !== 0 || row.scrollWidth <= row.clientWidth) return;
    press = {id: pointer.pointerId, x: pointer.clientX, left: row.scrollLeft};
    moved = false;
  });
  scope.listen(row, 'pointermove', (event) => {
    const pointer = event as PointerEvent;
    if (!press || pointer.pointerId !== press.id) return;
    const distance = pointer.clientX - press.x;
    if (!moved && Math.abs(distance) < DRAG_SLOP) return;
    if (!moved) { moved = true; row.setPointerCapture?.(pointer.pointerId); row.dataset.dragging = ''; }
    row.scrollLeft = press.left - distance;
  });
  const end = (event: Event): void => {
    const pointer = event as PointerEvent;
    if (!press || pointer.pointerId !== press.id) return;
    press = undefined;
    delete row.dataset.dragging;
    // The click that follows this release still reads `moved`; the next press clears it.
  };
  scope.listen(row, 'pointerup', end);
  scope.listen(row, 'pointercancel', end);

  scope.listen(row, 'scroll', mark);
  const resize = typeof ResizeObserver === 'function' ? new ResizeObserver(mark) : undefined;
  resize?.observe(row);
  scope.add(() => resize?.disconnect());
  mark();

  return {
    reveal(button) {
      const box = row.getBoundingClientRect(), own = button.getBoundingClientRect();
      if (own.left < box.left) row.scrollLeft -= box.left - own.left;
      else if (own.right > box.right) row.scrollLeft += own.right - box.right;
      mark();
    },
    dragged: () => moved,
  };
}
