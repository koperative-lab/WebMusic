/**
 * What has the focus where `node` is: the page, or the shadow tree it stands
 * in. A page names only the host of a tree whose element has the focus.
 */
export function focusedIn(node: Node): Element | null {
  return (node.getRootNode() as Document | ShadowRoot).activeElement ?? null;
}

/** What a focus that leaves and comes back tells. */
const FOCUS_EVENTS = ['blur', 'focusout', 'focus', 'focusin'] as const;

/** The Tabs that were let leave: a control in another hears the same one. */
const left = new WeakSet<Event>();

/**
 * Let Tab leave `root`, and each control in it, after a press on that control.
 * Safari looks for the next stop from what was pressed last, a word too, and in
 * a shadow tree it finds none from what is inside the control that has the
 * focus: Tab stays there for good, with Shift too. It looks from the control
 * once that has taken the focus anew, so the control takes it again as Tab goes
 * down, and nobody is told, since nothing has moved. What was pressed may be gone
 * by then, as a key of a keyboard that shows another range since. A field is left
 * alone: it has nothing inside, and would lose its place; so is an element with
 * the focus in its own shadow tree. With `alone` so is whatever `root` holds, as
 * where that is the page's. Returns what stops listening.
 */
export function letTabLeave(root: HTMLElement | SVGElement, alone = false): () => void {
  const element = root as HTMLElement;
  let pressed: Node | undefined;
  const press = (event: Event): void => { pressed = event.target as Node; };
  const tab = (event: KeyboardEvent): void => {
    if (event.key !== 'Tab' || !pressed) return;
    const control = event.target as HTMLElement, inside = !pressed.isConnected || control.contains(pressed);
    pressed = undefined;
    if (!inside || left.has(event) || (alone && control !== element) || control.matches('input, select, textarea') || control.shadowRoot?.activeElement) return;
    left.add(event);
    const view = element.ownerDocument.defaultView;
    const hush = (told: Event): void => told.stopImmediatePropagation();
    for (const type of FOCUS_EVENTS) view?.addEventListener(type, hush, true);
    try {
      control.blur();
      control.focus({preventScroll: true});
    } finally {
      for (const type of FOCUS_EVENTS) view?.removeEventListener(type, hush, true);
    }
  };
  element.addEventListener('pointerdown', press, true);
  element.addEventListener('keydown', tab, true);
  return () => { element.removeEventListener('pointerdown', press, true); element.removeEventListener('keydown', tab, true); };
}
