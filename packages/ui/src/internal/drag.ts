/** What a pointer presses, of HTML or of SVG. */
type Pressed = Element & GlobalEventHandlers;

/**
 * Hear the events of `types` before anything else on the page of `node` does:
 * at the window, which each passes first, or at the node where it stands in no
 * page. One that is under way when this begins is not heard, so the end of a
 * press never ends the next one, which a program may begin as it is told of
 * it. Returns what stops listening.
 */
export function hearPage<T extends Event>(node: Element, types: readonly string[], hear: (event: T) => void): () => void {
  const page: EventTarget = (node.isConnected && node.ownerDocument.defaultView) || node;
  for (const type of types) page.addEventListener(type, hear as EventListener, true);
  return () => { for (const type of types) page.removeEventListener(type, hear as EventListener, true); };
}

/**
 * Hear once how a pointer that pressed on `node` leaves it: it lifts
 * (`pointerup`), or the browser or something else on the page takes it. It is
 * the page that tells, for a node that is taken out of it under a finger and
 * put back hears no more of that finger. Returns what stops listening.
 */
export function followLift(node: Pressed, pointerId: number, left: (event: PointerEvent) => void): () => void {
  const hear = (event: PointerEvent): void => {
    if (event.pointerId !== pointerId) return;
    stop();
    left(event);
  };
  // A part of the control that loses the pointer to the whole is no end of its press.
  const lost = (event: PointerEvent): void => { if (event.target === node) hear(event); };
  const unhear = hearPage(node, ['pointerup', 'pointercancel'], hear);
  const stop = (): void => { unhear(); node.removeEventListener('lostpointercapture', lost); };
  node.addEventListener('lostpointercapture', lost);
  return stop;
}

/**
 * While a pointer holds `node`, its mouse selects no text of the page, and
 * what is selected there is not dragged in its place, which would take the
 * pointer away. Returns what stops that.
 */
export function selectNothing(node: Pressed, held: () => boolean): () => void {
  const starts = ['selectstart', 'dragstart'] as const;
  const hear = (event: Event): void => { if (held()) event.preventDefault(); };
  for (const type of starts) node.addEventListener(type, hear);
  return () => { for (const type of starts) node.removeEventListener(type, hear); };
}

/** What follows the hands on a control. */
export interface Following {
  /** Give up what is under way, as if something else had taken it: a control that is disabled is held by nothing. */
  letGo(): void;
  /** Give it up, and listen no more. */
  stop(): void;
}

/** A drag under way, by a finger, a pen or the mouse. */
export interface Drag {
  move?(event: PointerEvent): void;
  /** It is over, which is told once: its pointer lifted (`pointerup`) or was taken away, or without an event the control let go of it. */
  end?(event?: PointerEvent): void;
}

/**
 * Follow one pointer from its press on `node` until it leaves, wherever it is
 * meanwhile: `start` gives the drag a press begins, or nothing where the
 * control takes none. The first to press is the one. What another finger does
 * on the same control changes nothing until then.
 */
export function followDrag(node: Pressed, start: (press: PointerEvent) => Drag | undefined): Following {
  let held: {readonly press: PointerEvent; readonly drag: Drag; readonly unhear: () => void} | undefined;
  let given = 0;
  // Only the first finger on a screen is primary. If a primary one presses while another is held, that one has left
  // and nobody was told, as when a dialog of the browser opened under it.
  const byAnother = (event: PointerEvent): boolean => held !== undefined && held.press.pointerId !== event.pointerId &&
    !(event.isPrimary && event.pointerType === held.press.pointerType);
  const end = (event?: PointerEvent): void => {
    if (!held) return;
    const {press, drag, unhear} = held;
    held = undefined;
    unhear();
    // The browser lets go of a pointer that lifts.
    if (event?.type !== 'pointerup') try { node.releasePointerCapture?.(press.pointerId); } catch { /* It may be gone already. */ }
    drag.end?.(event);
  };
  const letGo = (): void => { given++; end(); };
  const down = (press: PointerEvent): void => {
    if (press.button > 0 || byAnother(press)) return;
    end();
    const before = given, drag = start(press);
    if (!drag) return;
    // What the press did let go of it already, as by disabling the control.
    if (given !== before) { drag.end?.(); return; }
    held = {press, drag, unhear: followLift(node, press.pointerId, end)};
    try { node.setPointerCapture?.(press.pointerId); } catch { /* A synthetic press has nothing to capture. */ }
  };
  const move = (event: PointerEvent): void => { if (held?.press.pointerId === event.pointerId) held.drag.move?.(event); };
  node.addEventListener('pointerdown', down);
  node.addEventListener('pointermove', move);
  const select = selectNothing(node, () => held !== undefined);
  return {
    letGo,
    stop: () => { node.removeEventListener('pointerdown', down); node.removeEventListener('pointermove', move); select(); letGo(); },
  };
}
