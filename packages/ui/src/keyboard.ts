import {
  harmonyDensity,
  harmonyMotion,
  harmonyScheme,
  harmonyTokens,
  toneFill,
  toneInk,
  toneMark,
  type HarmonyDensity,
  type HarmonyScheme,
  type ToneRole,
} from './harmony-style';
import {addClassNames, clamp, setParts, partTokens} from './internal/dom';
import {resolveMotion, type MotionMode} from './internal/frame';
import {claimHost, createErrorSink} from './internal/lifecycle';
import {MAX_KEYBOARD_SPAN, MIDI_CEILING, MIDI_FLOOR, pianoKeyLayout, rowKeyLayout} from './internal/pitch-geometry';
import {
  AGE_FADE,
  ageOf,
  coordinate,
  createBeat,
  DEFAULT_AGE_SPAN,
  DEFAULT_RELEASE_MS,
  describe,
  dressing,
  HELD_SHADOW,
  KEY_BLACK_HEIGHT,
  KEY_MIN_WIDTH,
  KEYBOARD_HEIGHT,
  markWeight,
  PITCH_MOTION,
  pitchDensity,
  pitchParts,
  pitchScroll,
  pitchStyle,
  positivePixels,
  setAttr,
  setData,
  setHidden,
  setLabel,
  setStyleValue,
  setText,
  type PitchHost,
  type PitchMark,
} from './internal/pitch-surface';
import {PointerSurface} from './internal/pointer-surface';
import {followTaps} from './internal/tap';
import {installStyle, paint} from './internal/style';
import {embeddedSurfaceDeclarations} from './internal/surface';

const keyboardPart = partTokens('keyboard');

/**
 * The keyboard: a read-out that presses and releases with the pitches it is
 * given, played as well when its binding has `setNote` (DEC-114).
 *
 * `./pitch` gives it again beside the staff, which reads the same marks. It has
 * an entry of its own so that a page or a component that only plays keys does
 * not load the library the staff is engraved with.
 */
export {pitchStyle, type PitchMark} from './internal/pitch-surface';
export type {FrameClock, FrameTick, MotionMode} from './internal/frame';

/**
 * What a `KeyboardBinding`'s `snapshot()` gives to draw: `low`, `high`,
 * `marks`, `ghostPitchClasses`, `labels`, `octaveLabels`, `now`, `keyLabels`
 * and `held`.
 */
export interface KeyboardState {
  /** Lowest MIDI pitch drawn. Defaults to 48. */
  low?: number;
  /** Highest MIDI pitch drawn. Defaults to 84. */
  high?: number;
  marks: readonly PitchMark[];
  /**
   * Pitch classes that belong to the key but are not sounding, drawn as a wash.
   * A different channel from the marks and readable as one: a ghost key carries
   * `data-ghost="true"` and `data-active="false"`, so nothing about it depends
   * on being able to see the colour.
   */
  ghostPitchClasses?: readonly number[];
  /** Which keys may print a name. Defaults to `'marked'`. */
  labels?: 'none' | 'marked' | 'white' | 'all';
  /** The octave ruler's text — whether C4 or C3 is a convention, not a fact. */
  octaveLabels?: ReadonlyMap<number, string>;
  /** The caller's current position, on the same ruler as `PitchMark.since`. */
  now?: number;
  /**
   * A name printed on each listed key whatever `labels` says (DEC-122), such
   * as the letter of a computer keyboard that plays it. A sounding mark's own
   * label comes first.
   */
  keyLabels?: ReadonlyMap<number, string>;
  /**
   * Keys held elsewhere (DEC-122) — by typing, or by a chord — drawn as a key
   * held under the pointer is: `data-held="true"`, and `aria-pressed` on a
   * played keyboard.
   */
  held?: readonly number[];
}

/** The binding `mountKeyboard` takes: `snapshot()`, `subscribe()` and `setNote()`. */
export interface KeyboardBinding {
  snapshot(): KeyboardState;
  subscribe?(notify: () => void): () => void;
  /**
   * Play a key (DEC-114). With it the keyboard is played as well as read: a
   * press on a key sounds it, a drag slides from key to key, and focus with
   * the arrow keys, then Space or Enter held, plays one without a pointer.
   * `on` is true once when a key is first held and false once when the last
   * hold on it ends; every held key is released when the keyboard is
   * destroyed. What sounds, and whether it is drawn as a mark, is the caller's.
   */
  setNote?(midi: number, on: boolean): unknown;
}

/** Class names of your own for each node a keyboard draws, by part, added beside its own. */
export interface KeyboardClassNames {
  root?: string;
  board?: string;
}

/** Part names of your own for each node a keyboard draws, by part, added to its `part` attribute beside the names its style contract declares. */
export interface KeyboardParts {
  root?: string;
  board?: string;
}

/** The direction of the key fronts; labels remain upright in every direction. */
export type KeyboardDirection = 'up' | 'down' | 'left' | 'right';

/**
 * Options of `mountKeyboard`: `direction`, `layout`, `fitToWidth`,
 * `whiteKeyWidth`, `blackKeyWidth`, `whiteKeyHeight`, `blackKeyHeight`,
 * `surface`, `label`, `follow`, `motion`, `release`, `trail`, `ageSpan`,
 * `classNames`, `parts`, `onError()`, `density`, `scheme`, `stylesheet` and
 * `keyName()`.
 */
export interface KeyboardOptions {
  /** Key-front direction, default down. Pitch increases rightward for up/down and upward for left/right. */
  direction?: KeyboardDirection;
  /**
   * How keys share the pitch axis (DEC-137). `'piano'` (the default) draws a
   * piano: white keys of one breadth, raised keys narrower between them.
   * `'rows'` gives every key one equal row, white or raised, as a piano
   * roll's key column does, so key `n` lines up with the roll's row `n`; a
   * raised key keeps its shorter depth. The key breadth options then set a
   * row's breadth, from `whiteKeyWidth`.
   */
  layout?: 'piano' | 'rows';
  /** Fit the complete normalized range to the available pitch axis, ignoring key widths and their CSS minimum. Defaults to false. */
  fitToWidth?: boolean;
  /** Exact white-key pitch-axis breadth in CSS px; absent/invalid retains responsive minimum sizing. Ignored by fitToWidth. */
  whiteKeyWidth?: number;
  /** Exact black-key pitch-axis breadth in CSS px, capped at white breadth. Alone derives white breadth at the default .62 ratio. Ignored by fitToWidth. */
  blackKeyWidth?: number;
  /** White-key depth in CSS px, perpendicular to pitch; absent/invalid retains the public CSS token. */
  whiteKeyHeight?: number;
  /** Black-key depth in CSS px, capped at the white-key depth. */
  blackKeyHeight?: number;
  /** Outer surface, or no frame/background when a containing presenter owns it. Defaults to 'default'. */
  surface?: 'default' | 'none';
  label?: string;
  /** Reveal newly active marks on the keyboard's pitch axis. Defaults to 'none'. */
  follow?: 'active' | 'none';
  motion?: MotionMode;
  /** Release tail in ms. Defaults to 140, and to 0 in a reduced motion mode. */
  release?: number;
  /** Leave a fading trace of the role colour on a released key. */
  trail?: boolean;
  /** How many of the caller's own units `--wui-harmony-age` spans. Defaults to 4. */
  ageSpan?: number;
  classNames?: KeyboardClassNames;
  parts?: KeyboardParts;
  onError?: (error: unknown) => void;
  /**
   * The compact tier: same information, less room. A workbench packing six
   * surfaces into one column asks for it; a single surface on a page does not.
   */
  density?: HarmonyDensity;
  /** Pin the colour scheme instead of following the page. Defaults to inheriting it. */
  scheme?: HarmonyScheme;
  /** Install the exported stylesheet into the host. Defaults to true. */
  stylesheet?: boolean;
  /**
   * The accessible name of a key a played keyboard gives assistive technology.
   * The kit spells no pitch, so without it a key is named `MIDI 60`.
   */
  keyName?: (midi: number) => string;
}

/** What `mountKeyboard` returns: `element`, `board`, `key()`, `release()`, `update()` and `destroy()`. */
export interface KeyboardHandle {
  element: HTMLElement;
  board: HTMLElement;
  /** The key node for one pitch, or nothing when it is outside the range. */
  key(midi: number): HTMLElement | undefined;
  /**
   * Let go every key a played keyboard holds (DEC-122), under a pointer or
   * on Space or Enter: each sends `setNote(midi, false)` once. A read-out
   * holds nothing.
   */
  release(): void;
  update(): void;
  destroy(): void;
}

interface KeyNode {
  root: HTMLElement;
  mark: HTMLSpanElement;
  label: HTMLSpanElement;
}

interface Sounding {
  role?: ToneRole;
  mark?: string;
  label?: string;
  since?: number;
  weight?: number;
}

const mountedKeyboards = new WeakMap<PitchHost, KeyboardHandle>();

let keyboardCount = 0;

/** Draw a key held, or not: under the pointer, or elsewhere (DEC-122). */
function paintHeld(node: HTMLElement, on: boolean, inline: boolean, playable: boolean): void {
  if ((node.dataset.held === 'true') === on) return;
  setData(node, 'held', on ? 'true' : undefined);
  if (playable) node.setAttribute('aria-pressed', String(on));
  // A host that installed no stylesheet still sees what is held.
  if (inline) node.style.boxShadow = on ? HELD_SHADOW : '';
}

/**
 * The play layer of a keyboard whose binding has `setNote` (DEC-114). Pointer
 * presses, drags and every outstanding release go through the kit's
 * `PointerSurface`; the keyboard path moves a focused key with the arrow keys,
 * Home and End, and holds it with Space or Enter. A screen reader's press
 * holds a key for a moment. A held key says `data-held="true"` and
 * `aria-pressed="true"`. `reveal` scrolls to a key the keyboard has moved to,
 * where the board is wider than its place.
 */
function keyboardPlay(
  root: HTMLElement,
  board: HTMLElement,
  keys: ReadonlyMap<number, KeyNode>,
  binding: KeyboardBinding,
  report: (error: unknown) => void,
  inline: boolean,
  heldElsewhere: () => ReadonlySet<number>,
  reveal: (midi: number) => void,
): {rebuilt(): void; destroy(): void; holds(midi: number): boolean; release(): void} {
  const pointerHeld = new Set<number>();
  const held = (midi: number, on: boolean): void => {
    if (on) pointerHeld.add(midi); else pointerHeld.delete(midi);
    const node = keys.get(midi)?.root;
    if (node) paintHeld(node, on || heldElsewhere().has(midi), inline, true);
    try {
      const result = binding.setNote?.(midi, on);
      if (result && typeof (result as PromiseLike<unknown>).then === 'function') void Promise.resolve(result).catch(report);
    } catch (error) {
      report(error);
    }
  };
  const pointer = new PointerSurface({
    root: () => root.getRootNode() as Document | ShadowRoot,
    keySelector: '.wui-pitch-keyboard__key',
    fire: held,
  });
  pointer.attach(board);
  let focused: number | undefined;
  /** What is held without a pointer: the key, and what holds it, Space, Enter or a screen reader's tap. */
  let typed: {readonly midi: number; readonly by: string} | undefined;
  const ordered = (): number[] => [...keys.keys()].sort((a, b) => a - b);
  const focus = (midi: number | undefined): void => {
    if (focused !== undefined) {
      const previous = keys.get(focused)?.root;
      if (previous) setData(previous, 'focus', undefined);
    }
    focused = midi;
    const node = midi === undefined ? undefined : keys.get(midi)?.root;
    if (node) setData(node, 'focus', 'true');
    setAttr(root, 'aria-activedescendant', node?.id);
  };
  const hold = (midi: number, by: string): void => {
    typed = {midi, by};
    pointer.press(midi, keys.get(midi)?.root);
  };
  const lift = (): void => {
    if (!typed) return;
    const {midi} = typed;
    typed = undefined;
    pointer.release(midi, keys.get(midi)?.root);
  };
  const onKeyDown = (event: KeyboardEvent): void => {
    const all = ordered();
    if (all.length === 0) return;
    const at = focused === undefined ? -1 : all.indexOf(focused);
    const step = ({ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1} as Record<string, number>)[event.key];
    if (step !== undefined || event.key === 'Home' || event.key === 'End') {
      event.preventDefault();
      const index = event.key === 'Home' ? 0 : event.key === 'End' ? all.length - 1
        : Math.max(0, Math.min(all.length - 1, at < 0 ? Math.floor(all.length / 2) : at + step!));
      if (all[index] !== focused) lift();
      focus(all[index]);
      reveal(all[index]!);
      return;
    }
    if (event.key !== ' ' && event.key !== 'Enter') return;
    event.preventDefault();
    if (event.repeat || typed) return;
    if (focused === undefined || !keys.has(focused)) focus(all[Math.floor(all.length / 2)]);
    reveal(focused!);
    hold(focused!, event.key);
  };
  const onKeyUp = (event: KeyboardEvent): void => {
    if (event.key === typed?.by) lift();
  };
  const onFocus = (): void => {
    // Start in the middle of the range, where a hand would.
    if (focused === undefined || !keys.has(focused)) {
      const all = ordered();
      focus(all[Math.floor(all.length / 2)]);
    }
    // A press of the pointer brings the focus too, and must find the keys where they are.
    if (focused !== undefined && root.matches(':focus-visible')) reveal(focused);
  };
  root.addEventListener('keydown', onKeyDown);
  root.addEventListener('keyup', onKeyUp);
  root.addEventListener('focus', onFocus);
  root.addEventListener('blur', lift);
  const stopTaps = followTaps(board, click => {
    const midi = Number((click.target as Element).closest<HTMLElement>('.wui-pitch-keyboard__key')?.dataset.midi);
    if (typed || !keys.has(midi)) return undefined;
    hold(midi, 'tap');
    return () => { if (typed?.by === 'tap') lift(); };
  });
  return {
    holds: (midi) => pointerHeld.has(midi),
    release(): void {
      lift();
      pointer.releaseAll();
    },
    rebuilt(): void {
      focus(focused !== undefined && keys.has(focused) ? focused : undefined);
    },
    destroy(): void {
      stopTaps();
      lift();
      pointer.releaseAll();
      pointer.detach();
      root.removeEventListener('keydown', onKeyDown);
      root.removeEventListener('keyup', onKeyUp);
      root.removeEventListener('focus', onFocus);
      root.removeEventListener('blur', lift);
    },
  };
}

/**
 * Mount a keyboard read-out that presses and releases with its input, and is
 * played as well when its binding has `setNote` (DEC-114).
 */
export function mountKeyboard(
  host: PitchHost,
  binding: KeyboardBinding,
  options: KeyboardOptions = {},
): KeyboardHandle {
  const document = host.ownerDocument;
  const view = document.defaultView;
  const style = installStyle(document, 'pitch', pitchStyle, options.stylesheet);
  const dress = dressing(options.stylesheet);
  const inline = options.stylesheet === false;
  const motion = resolveMotion(host, options.motion, view);
  const stepped = motion !== 'continuous';
  const releaseMs = stepped ? 0 : Math.max(0, options.release ?? DEFAULT_RELEASE_MS);
  const ageSpan = options.ageSpan ?? DEFAULT_AGE_SPAN;
  const fitToWidth = options.fitToWidth === true;
  const rows = options.layout === 'rows';
  const keyLayout = rows ? rowKeyLayout : pianoKeyLayout;
  const direction = options.direction === 'up' || options.direction === 'left' || options.direction === 'right' ? options.direction : 'down';
  const vertical = direction === 'left' || direction === 'right';
  const requestedBlackWidth = positivePixels(options.blackKeyWidth);
  const whiteKeyWidth = fitToWidth ? undefined : positivePixels(options.whiteKeyWidth) ?? (requestedBlackWidth === undefined ? undefined : requestedBlackWidth / .62);
  const blackKeyWidth = whiteKeyWidth === undefined ? undefined : Math.min(whiteKeyWidth, requestedBlackWidth ?? whiteKeyWidth * .62);
  const whiteKeyHeight = positivePixels(options.whiteKeyHeight);
  const blackKeyHeight = positivePixels(options.blackKeyHeight);
  const keyDepth = whiteKeyHeight === undefined ? KEYBOARD_HEIGHT : `${whiteKeyHeight}px`;

  const playable = typeof binding.setNote === 'function';
  /** Keys the binding says are held elsewhere (DEC-122). */
  let heldElsewhere: ReadonlySet<number> = new Set<number>();
  const root = document.createElement('div');
  root.className = 'wui-pitch-keyboard';
  // A played keyboard is a group of keys that holds focus; a read-out is one image.
  root.setAttribute('role', playable ? 'group' : 'img');
  // Named HERE and not only in `update()`. `update()` runs the caller's
  // `snapshot()`, and a snapshot that throws on its first call leaves a
  // `role="img"` with no accessible name at all — an unnamed image, which is
  // the one thing a screen reader cannot skip and cannot read. The derived
  // sentence below replaces this the moment there is something to say.
  setLabel(root, options.label ?? (playable ? 'Keyboard' : 'Sounding pitches'));
  if (playable) {
    root.setAttribute('aria-roledescription', 'keyboard');
    root.tabIndex = 0;
    root.dataset.playable = 'true';
  }
  root.dataset.motion = motion;
  root.dataset.direction = direction;
  if (rows) root.dataset.layout = 'rows';
  addClassNames(root, options.classNames?.root);
  setParts(root, keyboardPart('root'), options.parts?.root);
  // The two the caller can move, stamped so the sheet's own rules can see them
  // and repeated inline for a host that installed no sheet.
  if (options.density) root.dataset.density = options.density;
  if (options.scheme) root.dataset.scheme = options.scheme;
  dress(
    root,
    harmonyScheme[options.scheme ?? 'inherit'],
    harmonyTokens,
    harmonyDensity[options.density ?? 'comfortable'],
    pitchDensity[options.density ?? 'comfortable'],
    pitchParts.keyboardRoot,
  );
  if (options.surface === 'none') paint(root, embeddedSurfaceDeclarations);
  else if (!vertical && direction === 'down') root.dataset.framed = 'true';
  if (vertical) root.dataset.upright = 'true';
  if (vertical) paint(root, {
    display: 'flex', 'flex-direction': 'column', height: '100%', 'min-height': '0',
    width: keyDepth,
    'overflow-x': 'hidden', 'overflow-y': fitToWidth ? 'hidden' : 'auto', 'overscroll-behavior-y': 'contain',
  });
  else if (fitToWidth) root.style.overflowX = 'hidden';
  if (stepped) paint(root, harmonyMotion.reduced, PITCH_MOTION.reduced);

  const board = document.createElement('div');
  board.className = 'wui-pitch-keyboard__board';
  addClassNames(board, options.classNames?.board);
  setParts(board, keyboardPart('board'), options.parts?.board);
  dress(board, pitchParts.keyboardBoard);
  if (vertical) paint(board, {width: keyDepth, 'min-width': '0', height: 'auto', 'min-height': '0'});
  else if (whiteKeyHeight !== undefined) board.style.height = `${whiteKeyHeight}px`;
  root.append(board);

  const ruler = document.createElement('div');
  ruler.className = 'wui-pitch-keyboard__ruler'; ruler.setAttribute('part', 'keyboard-ruler');
  ruler.setAttribute('aria-hidden', 'true');
  dress(ruler, pitchParts.keyboardRuler);
  if (vertical) paint(ruler, {
    position: 'absolute', top: '0', left: keyDepth, width: '3em', 'min-width': '0', height: '100%', 'margin-top': '0',
    'pointer-events': 'none',
  });
  root.append(ruler);
  const scroll = fitToWidth ? undefined : pitchScroll(root, board, () => reveal(), vertical);

  const keys = new Map<number, KeyNode>();
  const keyIds = `wui-keyboard-${++keyboardCount}`;
  let sounding = new Map<number, Sounding>();
  const releasing = new Map<number, number>();
  let boardSignature = '';
  let rulerSignature = '';
  let pendingReveal: readonly number[] = [];
  let destroyed = false;
  let unsubscribe: (() => void) | undefined;

  const report = createErrorSink(options.onError);
  const beat = createBeat(view);

  const now = (): number => view?.performance?.now?.() ?? Date.now();

  const buildKey = (key: {midi: number; black?: boolean}): KeyNode => {
    const node = document.createElement('div');
    node.className = `wui-pitch-keyboard__key wui-pitch-keyboard__key--${key.black ? 'black' : 'white'}`; node.setAttribute('part', 'keyboard-key');
    node.dataset.midi = String(key.midi);
    if (playable) {
      node.id = `${keyIds}-${key.midi}`;
      node.setAttribute('role', 'button');
      node.setAttribute('aria-label', options.keyName?.(key.midi) ?? `MIDI ${key.midi}`);
      node.setAttribute('aria-pressed', 'false');
    }
    dress(node, pitchParts.keyboardKey, key.black ? pitchParts.keyboardBlack : pitchParts.keyboardWhite);
    const blackDepth = blackKeyHeight === undefined ? KEY_BLACK_HEIGHT : whiteKeyHeight === undefined
      ? `min(${blackKeyHeight}px, 100%)` : `${Math.min(blackKeyHeight, whiteKeyHeight)}px`;
    if (vertical) paint(node, {
      left: direction === 'right' ? '0' : 'auto', right: direction === 'left' ? '0' : 'auto',
      width: key.black ? blackDepth : '100%', height: 'auto',
      transform: key.black ? 'translateY(-50%)' : 'none',
      'justify-content': 'center', 'align-items': direction === 'right' ? 'flex-end' : 'flex-start',
      'padding-bottom': '0', padding: '0 .2rem',
    });
    else {
      if (key.black && blackKeyHeight !== undefined) node.style.height = blackDepth;
      if (direction === 'up') paint(node, {top: 'auto', bottom: '0', 'justify-content': 'flex-start', 'padding-top': '.2rem', 'padding-bottom': '0'});
    }
    const mark = document.createElement('span');
    mark.className = 'wui-pitch-keyboard__mark'; mark.setAttribute('part', 'keyboard-mark');
    mark.hidden = true;
    dress(mark, pitchParts.keyboardMark);
    const label = document.createElement('span');
    label.className = 'wui-pitch-keyboard__label'; label.setAttribute('part', 'keyboard-label');
    label.hidden = true;
    dress(label, pitchParts.keyboardLabel);
    node.append(mark, label);
    return {root: node, mark, label};
  };

  // A range that begins or ends on a black key used to be handled here, by
  // insetting the ROOT with padding. `pianoKeyLayout` now reserves the half
  // white key itself, which is the one place the fix reaches all three callers
  // of the helper — this surface, `<score-pitch type="keyboard">` and
  // `<score-note-input>`. The two
  // compensations are alternatives, never both: padding on top of the reserve
  // insets a black-ended board twice.
  const rebuild = (lo: number, hi: number): void => {
    const layout = keyLayout(lo, hi);
    const white = layout.find((key) => !key.black);
    const units = white ? 100 / white.width : 1;
    const boardWidth = whiteKeyWidth === undefined ? undefined : whiteKeyWidth * units;
    setStyleValue(root, '--wui-pitch-keyboard-width', fitToWidth ? '0px' : boardWidth === undefined
      ? `calc(${KEY_MIN_WIDTH} * ${coordinate(units)})` : `${coordinate(boardWidth)}px`);
    if (vertical) {
      const extent = boardWidth === undefined ? `calc(${KEY_MIN_WIDTH} * ${coordinate(units)})` : `${coordinate(boardWidth)}px`;
      // An indefinite host height uses the natural keyboard length. A sized
      // host gives the flex item a definite pitch axis, which fitting fills.
      board.style.flexGrow = board.style.flexShrink = fitToWidth ? '1' : '0';
      board.style.flexBasis = extent;
      board.style.minHeight = fitToWidth ? '0' : extent;
      if (!fitToWidth) board.style.height = extent;
      ruler.style.height = fitToWidth ? '100%' : extent;
    } else if (fitToWidth) {
      board.style.width = ruler.style.width = '100%';
      board.style.minWidth = ruler.style.minWidth = '0';
    } else if (boardWidth !== undefined) {
      board.style.width = `${coordinate(boardWidth)}px`;
      board.style.minWidth = `${coordinate(boardWidth)}px`;
      ruler.style.width = `${coordinate(boardWidth)}px`;
      ruler.style.minWidth = `${coordinate(boardWidth)}px`;
    }
    const ordered: HTMLElement[] = [];
    const next = new Map<number, KeyNode>();
    for (const key of layout) {
      const existing = keys.get(key.midi);
      const node = existing ?? buildKey(key);
      const breadth = !rows && key.black && whiteKeyWidth !== undefined && blackKeyWidth !== undefined
        ? key.width / .62 * blackKeyWidth / whiteKeyWidth : key.width;
      if (vertical) {
        node.root.style.top = `${key.black ? 100 - key.left : 100 - key.left - breadth}%`;
        node.root.style.height = `${breadth}%`;
      } else {
        node.root.style.left = `${key.left}%`;
        node.root.style.width = `${breadth}%`;
      }
      next.set(key.midi, node);
      ordered.push(node.root);
    }
    for (const [midi, node] of keys) if (!next.has(midi)) node.root.remove();
    keys.clear();
    for (const [midi, node] of next) keys.set(midi, node);
    // The only structural write in this mount, and it happens when the RANGE
    // changes — never on a repaint, because moving a node restarts its
    // transitions just as surely as recreating it.
    board.replaceChildren(...ordered);
    play?.rebuilt();
  };

  const rebuildRuler = (lo: number, hi: number, labels: ReadonlyMap<number, string>): void => {
    const layout = keyLayout(lo, hi);
    const marks: HTMLElement[] = [];
    for (const key of layout) {
      const text = labels.get(key.midi);
      if (text === undefined) continue;
      const node = document.createElement('span');
      node.className = 'wui-pitch-keyboard__octave'; node.setAttribute('part', 'keyboard-octave');
      node.dataset.midi = String(key.midi);
      // A white key's `left` is its edge and a black key's is its own centre,
      // so only one of the two takes half a width. Centring both put every
      // black-key ruler mark a third of a key to the right of its key.
      const position = key.black ? key.left : key.left + key.width / 2;
      node.textContent = text;
      dress(node, pitchParts.keyboardOctave);
      if (vertical) paint(node, {left: '0', transform: 'translateY(-50%)', 'max-width': '100%', overflow: 'hidden', 'white-space': 'nowrap', 'text-overflow': 'ellipsis'});
      else if (fitToWidth) paint(node, {'max-width': `${key.width}%`, overflow: 'hidden', 'white-space': 'nowrap', 'text-overflow': 'ellipsis'});
      node.style[vertical ? 'top' : 'left'] = `${vertical ? 100 - position : position}%`;
      marks.push(node);
    }
    ruler.replaceChildren(...marks);
    setHidden(ruler, marks.length === 0);
    if (vertical) {
      root.style.paddingRight = marks.length ? '3em' : '0';
      root.style.width = marks.length ? `calc(${keyDepth} + 3em)` : keyDepth;
    }
    if (inline) setStyleValue(ruler, 'display', marks.length === 0 ? 'none' : undefined);
  };

  const reveal = (): void => {
    const viewport = vertical ? root.clientHeight : root.clientWidth;
    if (fitToWidth || destroyed || pendingReveal.length === 0 || viewport <= 0) return;
    const heldKeys = pendingReveal.map((midi) => keys.get(midi)?.root).filter((key): key is HTMLElement => Boolean(key));
    pendingReveal = [];
    if (heldKeys.length === 0) return;
    const position = (key: HTMLElement) => vertical ? key.offsetTop : key.offsetLeft;
    const size = (key: HTMLElement) => vertical ? key.offsetHeight : key.offsetWidth;
    const start = Math.min(...heldKeys.map((key) => position(key) - (key.classList.contains('wui-pitch-keyboard__key--black') ? size(key) / 2 : 0)));
    const end = Math.max(...heldKeys.map((key) => position(key) + size(key) * (key.classList.contains('wui-pitch-keyboard__key--black') ? 0.5 : 1)));
    const offset = vertical ? root.scrollTop : root.scrollLeft;
    if (start < offset || end > offset + viewport) {
      const extent = vertical ? root.scrollHeight : root.scrollWidth;
      root[vertical ? 'scrollTop' : 'scrollLeft'] = Math.max(0, Math.min(extent - viewport, (start + end - viewport) / 2));
    }
  };

  const promote = (): void => {
    if (destroyed) return;
    for (const [midi, node] of keys) {
      if (node.root.dataset.phase === 'attack' && sounding.has(midi)) {
        setData(node.root, 'phase', 'sustain');
      }
    }
  };

  /**
   * Arm the sweep for the EARLIEST outstanding release, not for a fresh full
   * tail. Two keys lifted 100 ms apart owe two different deadlines, and one
   * timer serves both only if it is set by the nearer of them.
   */
  const armSweep = (): void => {
    if (releaseMs <= 0 || releasing.size === 0) return;
    let earliest = Number.POSITIVE_INFINITY;
    for (const at of releasing.values()) earliest = Math.min(earliest, at);
    beat.sweep(sweep, earliest + releaseMs - now());
  };

  const sweep = (): void => {
    if (destroyed) return;
    const cutoff = now() - releaseMs;
    for (const [midi, at] of [...releasing]) {
      if (at > cutoff) continue;
      releasing.delete(midi);
      const node = keys.get(midi);
      if (node) clearKey(node);
    }
    armSweep();
  };

  const clearKey = (node: KeyNode): void => {
    setData(node.root, 'phase', undefined);
    setData(node.root, 'role', undefined);
    setStyleValue(node.root, '--wui-pitch-key-face', undefined);
    setStyleValue(node.root, '--wui-pitch-key-ink', undefined);
    setStyleValue(node.root, '--wui-harmony-age', undefined);
    setStyleValue(node.root, '--wui-pitch-weight', undefined);
    setText(node.mark, '');
    setHidden(node.mark, true);
  };

  const update = (): void => {
    if (destroyed) return;
    try {
      const state = binding.snapshot();
      const low = clamp(state.low, MIDI_FLOOR, MIDI_CEILING, 48);
      const high = clamp(state.high, MIDI_FLOOR, MIDI_CEILING, 84);
      const lo = Math.round(Math.min(low, high));
      const hi = Math.min(Math.round(Math.max(low, high)), lo + MAX_KEYBOARD_SPAN);
      const labelMode = state.labels ?? 'marked';
      const signature = `${lo}:${hi}`;
      if (signature !== boardSignature) {
        boardSignature = signature;
        rebuild(lo, hi);
        rulerSignature = '';
      }

      const octaves = state.octaveLabels ?? new Map<number, string>();
      const nextRuler = `${signature}|${[...octaves].map(([midi, text]) => `${midi}=${text}`).join(',')}`;
      if (nextRuler !== rulerSignature) {
        rulerSignature = nextRuler;
        rebuildRuler(lo, hi, octaves);
      }

      const next = new Map<number, Sounding>();
      const names: string[] = [];
      for (const mark of state.marks ?? []) {
        if (mark.active === false) continue;
        const midi = Math.round(mark.midi);
        if (!Number.isFinite(midi) || midi < lo || midi > hi) continue;
        next.set(midi, {
          role: mark.role,
          mark: mark.mark ?? (mark.role ? toneMark(mark.role) : undefined),
          label: mark.label,
          since: mark.since,
          weight: mark.weight,
        });
        if (mark.label) names.push(mark.label);
      }

      const at = now();
      for (const midi of sounding.keys()) {
        if (!next.has(midi)) releasing.set(midi, at);
      }
      let attacked = false;
      for (const midi of next.keys()) {
        if (sounding.has(midi)) continue;
        attacked = true;
        releasing.delete(midi);
      }

      heldElsewhere = new Set((state.held ?? []).filter((value) => Number.isFinite(value)).map((value) => Math.round(value)));
      const keyLabels = state.keyLabels;

      const ghosts = new Set(
        (state.ghostPitchClasses ?? [])
          .filter((value) => Number.isFinite(value))
          .map((value) => ((Math.round(value) % 12) + 12) % 12),
      );

      for (const [midi, node] of keys) {
        const held = next.get(midi);
        if (held) {
          const wasHeld = sounding.has(midi);
          setData(node.root, 'active', 'true');
          setData(node.root, 'ghost', undefined);
          setData(node.root, 'role', held.role ?? 'other');
          if (!wasHeld) setData(node.root, 'phase', 'attack');
          else if (node.root.dataset.phase !== 'attack') setData(node.root, 'phase', 'sustain');
          setStyleValue(node.root, '--wui-pitch-key-face', toneFill(held.role));
          setStyleValue(node.root, '--wui-pitch-key-ink', toneInk(held.role));
          // `weight` is the caller's emphasis — a velocity, a confidence — and
          // it is SPENT, not merely accepted. A declared field nobody reads is a
          // promise the surface does not keep, which is the same objection the
          // module header raises about `since`. Full weight writes nothing, so
          // the sheet's own `data-active` opacity keeps the key it had.
          setStyleValue(node.root, '--wui-pitch-weight', markWeight(held.weight));
          setStyleValue(node.root, '--wui-pitch-key-wash', undefined);
          setStyleValue(node.root, '--wui-harmony-age', ageOf(state.now, held.since, ageSpan));
          // Both state channels the sheet owns through an attribute selector,
          // written onto the node for a host that has no sheet: how long the
          // pitch has been held, and the dip on release below.
          if (inline) setStyleValue(node.root, 'opacity', AGE_FADE);
          setText(node.mark, held.mark ?? '');
          setHidden(node.mark, !held.mark);
          paintLabel(node, labelMode, held.label, octaves.get(midi), keyLabels?.get(midi));
          paintHeld(node.root, heldElsewhere.has(midi) || play?.holds(midi) === true, inline, playable);
          continue;
        }

        setData(node.root, 'active', 'false');
        const fading = releasing.has(midi) && releaseMs > 0;
        if (fading) {
          setData(node.root, 'phase', 'release');
          if (!options.trail) {
            setData(node.root, 'role', undefined);
            setStyleValue(node.root, '--wui-pitch-key-face', undefined);
            setStyleValue(node.root, '--wui-pitch-key-ink', undefined);
          }
        } else {
          releasing.delete(midi);
          clearKey(node);
        }
        if (inline) setStyleValue(node.root, 'opacity', fading ? '.72' : undefined);
        const ghost = !fading && ghosts.has(((midi % 12) + 12) % 12);
        setData(node.root, 'ghost', ghost ? 'true' : undefined);
        setStyleValue(
          node.root,
          '--wui-pitch-key-wash',
          ghost ? `linear-gradient(${toneFill('ghost')}, ${toneFill('ghost')})` : undefined,
        );
        // The dashed edge is the ghost's channel for a reader who cannot see
        // the wash, so it follows the node when the sheet does not.
        if (inline) node.root.style.borderStyle = ghost ? 'dashed' : 'solid';
        if (!fading) paintLabel(node, labelMode, undefined, octaves.get(midi), keyLabels?.get(midi));
        paintHeld(node.root, heldElsewhere.has(midi) || play?.holds(midi) === true, inline, playable);
      }

      // Read layout only on an arrival. Repeated snapshots and releases leave
      // a manually scrolled viewport alone, including in follow mode.
      if (attacked && options.follow === 'active') pendingReveal = [...next.keys()];
      else pendingReveal = pendingReveal.filter((midi) => next.has(midi));
      // Geometry is read at the next frame, after this update's style writes.
      scroll?.schedule();
      sounding = next;
      if (attacked) beat.settle(promote);
      armSweep();
      // A played keyboard keeps its name and says what sounds as its description.
      if (playable) setAttr(root, 'aria-description', describe('Sounding', names));
      else setLabel(root, options.label ?? describe('Sounding', names));
    } catch (error) {
      report(error);
    }
  };

  const paintLabel = (
    node: KeyNode,
    mode: 'none' | 'marked' | 'white' | 'all',
    marked: string | undefined,
    fallback: string | undefined,
    keyLabel?: string,
  ): void => {
    // The kit never invents a name: a key prints one only where the caller
    // supplied it, either on the mark or through the octave ruler's map.
    let text = '';
    if (mode === 'marked') text = marked ?? '';
    else if (mode === 'white') {
      const white = node.root.classList.contains('wui-pitch-keyboard__key--white');
      text = marked ?? (white ? (fallback ?? '') : '');
    } else if (mode === 'all') text = marked ?? fallback ?? '';
    // A key's own name (DEC-122) prints whatever the mode, after a sounding mark's.
    if (keyLabel && !marked) text = keyLabel;
    setText(node.label, text);
    setAttr(node.label, 'title', text || undefined);
    setHidden(node.label, text === '');
  };

  const handle: KeyboardHandle = {
    element: root,
    board,
    key(midi: number): HTMLElement | undefined {
      return keys.get(Math.round(midi))?.root;
    },
    release(): void {
      if (!destroyed) play?.release();
    },
    update,
    destroy(): void {
      if (destroyed) return;
      destroyed = true;
      beat.cancel();
      scroll?.destroy();
      try {
        unsubscribe?.();
      } catch (error) {
        report(error);
      }
      play?.destroy();
      claim.release();
      root.remove();
      style?.remove();
    },
  };
  const play = playable
    ? keyboardPlay(root, board, keys, binding, report, inline, () => heldElsewhere, (midi) => { pendingReveal = [midi]; reveal(); })
    : undefined;

  // Claim the host before destroying the previous surface: its cleanup may
  // mount a replacement, and that replacement must win.
  const claim = claimHost(mountedKeyboards, host, handle);
  claim.destroyPrevious();
  if (!claim.isCurrent()) return handle;

  host.append(...(style ? [style] : []), root);
  if (!claim.isCurrent()) {
    // A re-entrant mount took the host while this one was appending; leave it
    // exactly as that mount left it.
    root.remove();
    style?.remove();
    return handle;
  }

  update();
  // `update()` runs the caller's `snapshot()`, and that may mount a replacement
  // into this very host — which destroys THIS handle before it owns anything to
  // unsubscribe. Subscribing afterwards would hand a teardown to a handle whose
  // `destroy()` has already run and now short-circuits, and nothing could ever
  // release it again.
  if (destroyed || !claim.isCurrent()) return handle;
  scroll?.start();
  if (binding.subscribe) {
    try {
      const stop = binding.subscribe(update);
      if (destroyed) stop();
      else unsubscribe = stop;
    } catch (error) {
      report(error);
    }
  }
  return handle;
}
