/** What a pointer presses, of HTML or of SVG. */
type Pressed = Element & GlobalEventHandlers;

/** The event that is telling of the end of a press. */
let telling: Event | undefined;

/**
 * Hear the events of `types` on `node`, and before it does on its page, which
 * alone hears what follows once the node is taken out of it and put back. An
 * event that is telling of the end of one press is no end of the next, which a
 * program may begin as it is told. Returns what stops listening.
 */
export function hearPage<T extends Event>(node: Element, types: readonly string[], hear: (event: T) => void): () => void {
  const told = telling;
  const listen = (event: Event): void => {
    if (event === told) return;
    const before = telling;
    telling = event;
    try { hear(event as T); } finally { telling = before; }
  };
  const places = [node.ownerDocument.defaultView, node];
  for (const place of places) for (const type of types) place?.addEventListener(type, listen, true);
  return () => { for (const place of places) for (const type of types) place?.removeEventListener(type, listen, true); };
}

/**
 * Hear once how a pointer that pressed on `node` leaves it: it lifts
 * (`pointerup`), or the browser or something else on the page takes it.
 * `lifted` says that it lifted on the node, which then has a place to read
 * the pointer at: one taken out of its page meanwhile has none. Returns what
 * stops listening.
 */
export function followLift(node: Pressed, pointerId: number, left: (event: PointerEvent, lifted: boolean) => void): () => void {
  const onPage = node.isConnected;
  const stop = hearPage<PointerEvent>(node, ['pointerup', 'pointercancel', 'lostpointercapture'], event => {
    // A part of the control that loses the pointer to the whole is no end of its press.
    if (event.pointerId !== pointerId || (event.type === 'lostpointercapture' && event.target !== node)) return;
    stop();
    left(event, event.type === 'pointerup' && node.isConnected === onPage);
  });
  return stop;
}

/**
 * Whether a press says that an earlier one is over, though nobody heard it
 * lift, as when a dialog of the browser opened under it: the same pointer
 * presses again, or the first finger on a screen does.
 */
export const endsEarlier = (press: PointerEvent, earlier: {readonly pointerId?: number; readonly pointerType?: string}): boolean =>
  press.pointerId === earlier.pointerId || (press.isPrimary && press.pointerType === earlier.pointerType);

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
    if (press.button > 0 || (held && !endsEarlier(press, held.press))) return;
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
