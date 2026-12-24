/**
 * Hear once how a pointer that pressed on `node` leaves it: it lifts
 * (`pointerup`), or the browser or something else on the page takes it. The
 * page listens as well, for a node that is moved in it under a finger hears
 * no more of that finger. Returns what stops listening.
 */
export function followLift(node: HTMLElement, pointerId: number, left: (event: PointerEvent) => void): () => void {
  const ends = ['pointerup', 'pointercancel', 'lostpointercapture'] as const;
  const hear = (event: PointerEvent): void => {
    // A part of the control that loses the pointer to the whole is no end of its press.
    if (event.pointerId !== pointerId || (event.type === 'lostpointercapture' && event.target !== node)) return;
    stop();
    left(event);
  };
  const stop = (): void => {
    for (const type of ends) { node.removeEventListener(type, hear); node.ownerDocument.removeEventListener(type, hear, true); }
  };
  for (const type of ends) { node.addEventListener(type, hear); node.ownerDocument.addEventListener(type, hear, true); }
  return stop;
}

/** A drag under way, by a finger, a pen or the mouse. */
export interface Drag {
  move?(event: PointerEvent): void;
  /** Its pointer left: it lifted (`pointerup`), or the browser or something else on the page took it away. */
  end?(event: PointerEvent): void;
}

/**
 * Follow one pointer from its press on `node` until it leaves, wherever it is
 * meanwhile: `start` gives the drag a press begins, or nothing where the
 * control takes none. The first to press is the one. What another finger does
 * on the same control changes nothing until then. Returns what stops
 * listening and gives up a pointer that is still held.
 */
export function followDrag(node: HTMLElement, start: (press: PointerEvent) => Drag | undefined): () => void {
  let held: {press: PointerEvent; drag: Drag; stop: () => void} | undefined;
  // Only the first finger on a screen is primary. If a primary one presses while another is held, that one has left
  // and nobody was told, as when a dialog of the browser opened under it.
  const byAnother = (event: PointerEvent): boolean => held !== undefined && held.press.pointerId !== event.pointerId &&
    !(event.isPrimary && event.pointerType === held.press.pointerType);
  const down = (press: PointerEvent): void => {
    if (press.button > 0 || byAnother(press)) return;
    const drag = start(press);
    if (!drag) return;
    held?.stop();
    held = {press, drag, stop: followLift(node, press.pointerId, event => { held = undefined; drag.end?.(event); })};
    try { node.setPointerCapture?.(press.pointerId); } catch { /* A synthetic press has nothing to capture. */ }
  };
  const move = (event: PointerEvent): void => { if (held?.press.pointerId === event.pointerId) held.drag.move?.(event); };
  node.addEventListener('pointerdown', down);
  node.addEventListener('pointermove', move);
  return () => {
    node.removeEventListener('pointerdown', down);
    node.removeEventListener('pointermove', move);
    if (!held) return;
    held.stop();
    try { node.releasePointerCapture?.(held.press.pointerId); } catch { /* It may be gone already. */ }
    held = undefined;
  };
}
