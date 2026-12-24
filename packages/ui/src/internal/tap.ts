/** How long such a press is held, in milliseconds: as long as a bang flashes. */
const MOMENT = 120;

/**
 * Follow the presses on `node` that no pointer and no key makes: a screen
 * reader presses what it has found with a click alone, as `click()` does, so a
 * control that listens to pointers and keys, to know how long it is held,
 * would not hear it. `press` begins one, and what it returns ends it a moment
 * later. Returns what stops listening and ends a press under way.
 */
export function followTaps(node: HTMLElement, press: (click: MouseEvent) => (() => void) | undefined): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined, end: (() => void) | undefined;
  const lift = (): void => {
    clearTimeout(timer);
    const lifted = end;
    end = undefined;
    lifted?.();
  };
  const tap = (click: MouseEvent): void => {
    // The click a pointer's press ends with counts that press, and names the pointer. A key whose press was taken makes none.
    if (click.detail > 0 && (click as PointerEvent).pointerType !== '') return;
    lift();
    end = press(click);
    if (end) timer = setTimeout(lift, MOMENT);
  };
  node.addEventListener('click', tap);
  return () => { node.removeEventListener('click', tap); lift(); };
}
