/** A drag under way, by a finger, a pen or the mouse. */
export interface Drag {
  move(event: PointerEvent): void;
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
  let held: {press: PointerEvent; drag: Drag} | undefined;
  // Only the first finger on a screen is primary. If a primary one presses while another is held, that one has left
  // and this control was not told, as when it was moved in the page under the finger.
  const byAnother = (event: PointerEvent): boolean => held !== undefined && held.press.pointerId !== event.pointerId &&
    !(event.isPrimary && event.pointerType === held.press.pointerType);
  const down = (press: PointerEvent): void => {
    if (press.button > 0 || byAnother(press)) return;
    const drag = start(press);
    if (!drag) return;
    held = {press, drag};
    try { node.setPointerCapture?.(press.pointerId); } catch { /* A synthetic press has nothing to capture. */ }
  };
  const move = (event: PointerEvent): void => { if (held && held.press.pointerId === event.pointerId) held.drag.move(event); };
  const leave = (event: PointerEvent): void => {
    if (!held || held.press.pointerId !== event.pointerId) return;
    // A part of the control that loses the pointer to the whole is no end of the drag.
    if (event.type === 'lostpointercapture' && event.target !== node) return;
    const {drag} = held;
    held = undefined;
    drag.end?.(event);
  };
  const listeners = [['pointerdown', down], ['pointermove', move], ['pointerup', leave], ['pointercancel', leave], ['lostpointercapture', leave]] as const;
  for (const [type, listener] of listeners) node.addEventListener(type, listener);
  return () => {
    for (const [type, listener] of listeners) node.removeEventListener(type, listener);
    if (held) try { node.releasePointerCapture?.(held.press.pointerId); } catch { /* It may be gone already. */ }
    held = undefined;
  };
}
