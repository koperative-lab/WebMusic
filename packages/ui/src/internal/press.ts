import {hearPage, type Following} from './drag';

/** What a hand did on a control: when, on the page's clock, and whether Shift was down. */
export interface Gesture { readonly timeStamp: number; readonly shiftKey?: boolean }
/** Ends a press: with the gesture that let it go, or with none where something took it away. */
export type Lift = (gesture?: Gesture) => void;

/** How long a screen reader's press is held, in milliseconds: as long as a bang flashes. */
const MOMENT = 120;

/**
 * Hear once how a key that went down on `node` leaves it: it comes up, or the
 * focus goes elsewhere. It is the page that tells: Safari and Firefox take the
 * focus from a node that is moved in it, and tell the node nothing.
 */
function followKey(node: HTMLElement, down: KeyboardEvent, left: Lift): () => void {
  const up = (event: KeyboardEvent): void => {
    // Option gives a key another character, and macOS tells nothing of one that comes up while Command is down.
    if (event.key === down.key || (event.code && event.code === down.code) || event.key === 'Meta') left(event);
  };
  const lost = (): void => left();
  const stops = [hearPage(node, ['keyup'], up), hearPage(node, ['blur'], lost)];
  // Where the focus goes to another part of the same component, its page is not told.
  node.addEventListener('blur', lost);
  return () => { for (const stop of stops) stop(); node.removeEventListener('blur', lost); };
}

/**
 * Follow the presses on `node` that no pointer makes. Space and Enter each
 * hold it while they are down. A screen reader presses what it has found with
 * a click alone, as `click()` does, and that holds it for a moment. `press`
 * begins one and returns what ends it, or nothing where the control takes none.
 */
export function followPresses(node: HTMLElement, press: (event: KeyboardEvent | MouseEvent) => Lift | undefined): Following {
  /** What holds it, a key by its name or a `tap`, and what ends that. */
  const held = new Map<string, Lift>();
  let given = 0;
  const begin = (by: string, event: KeyboardEvent | MouseEvent, wait: (left: Lift) => () => void): boolean => {
    const before = given, lift = press(event);
    if (!lift) return false;
    // What the press did let go of it already, as by disabling the control.
    if (given !== before) { lift(); return true; }
    const left: Lift = gesture => { stopWaiting(); held.delete(by); lift(gesture); };
    const stopWaiting = wait(left);
    held.set(by, left);
    return true;
  };
  const down = (event: KeyboardEvent): void => {
    // With Command, Control or Alt a key is the browser's or the system's.
    if ((event.key !== ' ' && event.key !== 'Enter') || event.altKey || event.ctrlKey || event.metaKey) return;
    // What it takes the page does not: Space would scroll it, and the browser would click a button for each repeat.
    if (event.repeat || held.has(event.key) || begin(event.key, event, left => followKey(node, event, left))) event.preventDefault();
  };
  const tap = (click: MouseEvent): void => {
    // A click that names a pointer ends the press of that pointer, which was heard. Chromium counts none in `detail`
    // where the press was taken from the page; where a browser names no pointer, a count still tells one.
    const {pointerType} = click as Partial<PointerEvent>;
    if (pointerType || (pointerType === undefined && click.detail > 0)) return;
    const now = (): Gesture => ({timeStamp: node.ownerDocument.defaultView?.performance?.now?.() ?? 0});
    held.get('tap')?.(now());
    begin('tap', click, left => {
      const timer = setTimeout(() => left(now()), MOMENT);
      return () => clearTimeout(timer);
    });
  };
  node.addEventListener('keydown', down);
  node.addEventListener('click', tap);
  const letGo = (): void => { given++; for (const left of [...held.values()]) left(); };
  return {
    letGo,
    stop: () => { node.removeEventListener('keydown', down); node.removeEventListener('click', tap); letGo(); },
  };
}

/**
 * Make one press of all that holds a control at a time, fingers, keys and a
 * screen reader: `press` is told of the first, and `lift` of the end of the
 * last. Each call is one more of them, and returns what ends it. A screen
 * reader presses nothing that is held already.
 */
export function holdTogether(press: (gesture: Gesture) => void, lift: Lift): (gesture: Event & Gesture) => Lift | undefined {
  let holding = 0;
  return gesture => {
    if (holding > 0 && gesture.type === 'click') return undefined;
    if (++holding === 1) press(gesture);
    return ended => { if (--holding === 0) lift(ended); };
  };
}
