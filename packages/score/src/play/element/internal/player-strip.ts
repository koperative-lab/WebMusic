// The Score player's transport strip, composed from UI Kit objects (DEC-110,
// DEC-115): a toggle that plays and pauses, a slider that seeks once a drag is
// let go, the clock as text, and a slider or a dial for the volume when asked.
// The strip is this package's own interface; the objects are the kit's.
import {mountDial, mountSlider, mountToggle, type ControlHandle} from '@webmusic/ui/controls';
import {formatTime} from '../../core/format';

/** What the strip shows: the binding's state, read again on each notification. */
export interface PlayerStripState {
  playing: boolean;
  /** Played part of the piece, `0…1`. */
  progress: number;
  seconds?: number;
  /** Seconds; left out while the length is unknown. */
  duration?: number;
  /** Whether there are places to choose from. Default true. */
  seekable?: boolean;
  disabled?: boolean;
  /** Linear volume for the volume control. */
  volume?: number;
}

/** The strip's port: what it reads and the commands it sends. */
export interface PlayerStripBinding {
  snapshot(): PlayerStripState;
  play(): unknown;
  pause(): unknown;
  seekFraction(value: number): unknown;
  /** Without it no volume control is drawn. */
  setVolume?(value: number): unknown;
  subscribe(notify: () => void): () => void;
}

/** Extra classes on the strip's nodes, for pages that style them by class. */
export interface PlayerStripClassNames {
  root?: string;
  play?: string;
  seek?: string;
  fill?: string;
  time?: string;
  volume?: string;
}

export interface PlayerStripOptions {
  /** The strip's accessible name; the seek slider is `<label> seek`. */
  label?: string;
  playLabel?: string;
  pauseLabel?: string;
  classNames?: PlayerStripClassNames;
  onError?: (error: unknown) => void;
}

/** How much of the clock to show: none, the elapsed time, or `elapsed / total`. */
export type StripTime = 'off' | 'simple' | 'full';
/** The volume control's shape, or none. */
export type StripVolume = 'off' | 'fader' | 'knob';

export interface PlayerStrip {
  element: HTMLDivElement;
  /** The play toggle's button. */
  button: HTMLButtonElement;
  /** The seek slider: the focusable, labelled track. */
  progress: HTMLDivElement;
  /** The played part of the seek track. */
  progressFill: HTMLSpanElement;
  /** The clock, and its two halves. */
  time: HTMLSpanElement;
  timeElapsed: HTMLSpanElement;
  timeTotal: HTMLSpanElement;
  /** The volume control's root, while one is shown. */
  readonly volume: HTMLElement | undefined;
  /** Show the clock and the volume control in place; only the volume control is ever remounted. */
  setChrome(chrome: {time?: StripTime; volume?: StripVolume}): void;
  update(): void;
  destroy(): void;
}

/**
 * The strip's look: the box of each of its own parts, and the tokens that
 * paint the objects in them. Each reads the player's documented
 * `--webscore-play-*` token, then the `--wm-transport-*` token it read before
 * the strip was built from objects (DEC-115), then the shared role. The
 * objects are recoloured only through their tokens, so their own rules stay
 * theirs. Every rule is inside `:where()`, so any rule a page writes wins.
 */
export const playerStripStyle = String.raw`
:where(.webscore-strip) {
  box-sizing: border-box; display: flex; flex-wrap: wrap; align-items: center; width: 100%; min-width: 0; max-width: 100%;
  padding: var(--wm-transport-surface-padding, var(--wm-component-padding, 0));
  border: var(--wm-transport-surface-border, var(--wm-component-border, var(--wm-line-width, 1px) solid var(--wm-border, light-dark(#d8d8d8, #333))));
  border-radius: var(--wm-transport-surface-radius, var(--wm-component-radius, var(--wm-control-radius, 0)));
  background: var(--wm-transport-surface-background, var(--wm-component-background, var(--wm-surface, light-dark(#fff, #111))));
  gap: var(--webscore-play-gap, var(--wm-transport-gap, var(--wm-control-gap, 0)));
  color: var(--webscore-play-time-color, var(--wm-transport-foreground, var(--wm-foreground-muted, var(--wm-foreground, light-dark(#444, #ccc)))));
  --wm-fader-track: var(--webscore-play-progress-bg, var(--wm-transport-track, var(--wm-control-border, var(--wm-border, light-dark(#d8d8d8, #333)))));
  --wm-fader-fill: var(--webscore-play-progress-fill, var(--wm-transport-fill, var(--wm-accent, light-dark(#111, #eee))));
  --wm-fader-thumb: var(--wm-transport-thumb, var(--wm-foreground, light-dark(#111, #eee)));
  --wm-fader-radius: var(--wm-transport-radius, var(--wm-control-radius, 0));
}
:where(.webscore-strip *) { box-sizing: border-box; }
:where(.webscore-strip [hidden]) { display: none !important; }
:where(.webscore-strip__play) {
  flex: none; display: flex;
  width: var(--webscore-play-button-width, var(--webscore-play-height, var(--wm-transport-height, var(--wm-control-size, 2rem))));
  height: var(--webscore-play-button-height, var(--webscore-play-height, var(--wm-transport-height, var(--wm-control-size, 2rem))));
  --wm-control-background: var(--webscore-play-button-bg, var(--wm-transport-button-background, var(--wm-accent, light-dark(#111, #eee))));
  --wm-surface-muted: var(--webscore-play-button-bg, var(--wm-transport-button-background, var(--wm-accent, light-dark(#111, #eee))));
  --wm-foreground: var(--webscore-play-button-color, var(--wm-transport-button-foreground, var(--wm-accent-foreground, light-dark(#fff, #111))));
  --wm-control-border: var(--webscore-play-button-border, var(--wm-transport-border, var(--wm-border, light-dark(#111, #eee))));
}
:where(.webscore-strip__play [part~="toggle-icon"]) {
  inset: auto; position: static; margin: auto;
  width: var(--webscore-play-icon-size, 1.25rem); height: var(--webscore-play-icon-size, 1.25rem);
}
:where(.webscore-strip__seek) {
  flex: 1 1 6rem; display: flex; min-width: min(6rem, 100%);
  height: var(--webscore-play-progress-height, var(--webscore-play-height, var(--wm-transport-height, var(--wm-control-size, 2rem))));
  /* The groove stands clear of the ink play button and of the clock, so the square at either end is a mark of its own (DEC-182). */
  padding: 0 var(--wm-transport-seek-padding, .75rem);
  --wm-fader-handle: var(--wm-transport-handle-size, 12px);
}
:where(.webscore-strip__time) {
  flex: 0 1 auto; display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; column-gap: .3em; min-width: 0; max-width: 100%; direction: ltr;
  padding: 0 var(--wm-transport-time-padding, .6rem); white-space: nowrap;
  font: var(--webscore-play-time-font, 0.72rem/1.2 var(--wm-font-mono, ui-monospace, monospace)); font-variant-numeric: tabular-nums;
}
:where(.webscore-strip__volume) {
  flex: none; display: flex;
  width: var(--webscore-play-volume-width, var(--wm-transport-volume-width, 4.5rem));
  height: var(--webscore-play-volume-height, var(--webscore-play-progress-height, var(--webscore-play-height, var(--wm-transport-height, var(--wm-control-size, 2rem)))));
  padding-inline-end: var(--wm-transport-time-padding, .6rem);
  --wm-fader-thumb: var(--webscore-play-volume-thumb, var(--wm-transport-thumb, var(--wm-foreground, light-dark(#111, #eee))));
  --wm-fader-handle: var(--wm-transport-handle-size, 12px);
  --wm-knob-track: var(--webscore-play-progress-bg, var(--wm-transport-track, var(--wm-control-border, var(--wm-border, light-dark(#d8d8d8, #333)))));
  --wm-knob-arc: var(--webscore-play-progress-fill, var(--wm-transport-fill, var(--wm-accent, light-dark(#111, #eee))));
  --wm-knob-pointer: var(--webscore-play-volume-thumb, var(--wm-transport-thumb, var(--wm-foreground, light-dark(#111, #eee))));
}
:where(.webscore-strip__volume[data-shape="knob"]) {
  padding: 0;
  width: var(--webscore-play-volume-size, var(--webscore-play-progress-height, var(--webscore-play-height, var(--wm-transport-height, var(--wm-control-size, 2rem)))));
  height: var(--webscore-play-volume-size, var(--webscore-play-progress-height, var(--webscore-play-height, var(--wm-transport-height, var(--wm-control-size, 2rem)))));
}
`;

/** A level as the desks say it. */
const percent = (value: number): string => `${Math.round(value * 100)}%`;

const installed = new WeakMap<Node, HTMLStyleElement>();

/**
 * One copy of the strip's stylesheet where the strip is: in the document's
 * head, in the shadow root, or in the strip itself while it is in no
 * document. Called after the objects are mounted, so it follows their own
 * stylesheet and its one order-sensitive rule, the glyph's size, holds.
 */
function installStripStyle(element: HTMLElement): HTMLStyleElement | undefined {
  const scope = element.getRootNode();
  const document = element.ownerDocument;
  const target: Node = scope === document || scope.nodeType === 11 ? scope : element;
  if (target !== element && installed.get(target)?.isConnected) return undefined;
  const style = document.createElement('style');
  style.dataset.webscoreStrip = '';
  style.textContent = playerStripStyle;
  if (target === document) (document.head ?? document.documentElement).append(style);
  else target.appendChild(style);
  if (target !== element) installed.set(target, style);
  return target === element ? style : undefined;
}

/** A node of an object, by its public part: breadth first through its children. */
const partOf = <T extends Element>(handle: ControlHandle, part: string): T => {
  const queue: Element[] = [handle.element];
  for (let node = queue.shift(); node; node = queue.shift()) {
    if ((node.getAttribute('part') ?? '').split(/\s+/).includes(part)) return node as T;
    queue.push(...Array.from(node.children ?? []));
  }
  throw new Error(`The UI Kit object has no ${part} part.`);
};

const addClasses = (node: Element, names: string | undefined): void => {
  for (const name of names?.split(/\s+/) ?? []) if (name) node.classList.add(name);
};

const clamp = (value: unknown, fallback = 0): number => {
  const number = Number(value);
  return value !== undefined && Number.isFinite(number) ? Math.max(0, Math.min(1, number)) : fallback;
};

/**
 * Mount the strip at the end of `container`. The binding stays the one owner
 * of the playing state, the position and the volume; the strip and its objects
 * only read it and send it commands.
 */
export function mountPlayerStrip(container: HTMLElement, binding: PlayerStripBinding, options: PlayerStripOptions = {}): PlayerStrip {
  const document = container.ownerDocument;
  const report = (error: unknown): void => { options.onError?.(error); };
  const read = (): PlayerStripState => {
    try { return binding.snapshot(); } catch (error) { report(error); return {playing: false, progress: 0, disabled: true}; }
  };
  // The strip holds the one subscription to the binding and passes each notification to its objects.
  const listeners = new Set<() => void>();
  const subscribe = (notify: () => void): (() => void) => { listeners.add(notify); return () => { listeners.delete(notify); }; };
  const classes = options.classNames ?? {};
  const label = options.label ?? 'Score player';

  const element = document.createElement('div');
  element.className = 'webscore-strip';
  addClasses(element, classes.root);
  element.setAttribute('part', 'score-player-strip');
  element.setAttribute('role', 'group');
  element.setAttribute('aria-label', label);
  const slot = (className: string, part: string): HTMLSpanElement => {
    const node = document.createElement('span');
    node.className = className;
    node.setAttribute('part', part);
    element.append(node);
    return node;
  };
  const playHost = slot('webscore-strip__play', 'score-player-play');
  const seekHost = slot('webscore-strip__seek', 'score-player-seek');
  const time = slot('webscore-strip__time', 'score-player-time');
  addClasses(time, classes.time);
  // The seek slider says the same to assistive technology; the clock is for the eye.
  time.setAttribute('aria-hidden', 'true');
  const timeElapsed = document.createElement('span');
  timeElapsed.setAttribute('part', 'score-player-elapsed');
  const timeTotal = document.createElement('span');
  timeTotal.setAttribute('part', 'score-player-total');
  time.append(timeElapsed, timeTotal);
  const volumeHost = slot('webscore-strip__volume', 'score-player-volume');
  addClasses(volumeHost, classes.volume);
  volumeHost.hidden = true;
  container.append(element);

  const handles: ControlHandle[] = [];
  let volume: ControlHandle | undefined;
  let unsubscribe: (() => void) | undefined;
  try {
    const common = {stylesheet: 'shared' as const, fill: true, onError: report};
    const toggle = mountToggle(playHost, {
      snapshot: () => { const state = read(); return {on: state.playing === true, disabled: state.disabled === true}; },
      setOn: (on) => (on ? binding.play() : binding.pause()),
      subscribe,
    }, {...common, glyph: 'play', labels: {off: options.playLabel ?? 'Play', on: options.pauseLabel ?? 'Pause'}});
    handles.push(toggle);
    const clock = (fraction: number): string => {
      const state = read(), duration = Math.max(0, Number(state.duration) || 0);
      if (duration > 0) return `${formatTime(fraction * duration)} of ${formatTime(duration)}`;
      return state.seekable === false ? formatTime(Math.max(0, Number(state.seconds) || 0)) : `${Math.round(fraction * 100)}%`;
    };
    const seek = mountSlider(seekHost, {
      snapshot: () => { const state = read(); return {value: clamp(state.progress), min: 0, max: 1, float: true, disabled: state.disabled === true || state.seekable === false}; },
      setValue: (value) => binding.seekFraction(clamp(value)),
      subscribe,
    }, {...common, label: `${label} seek`, orientation: 'horizontal', commit: 'release', valueText: clock});
    handles.push(seek);

    const button = partOf<HTMLButtonElement>(toggle, 'toggle-cell');
    const progress = partOf<HTMLDivElement>(seek, 'fader-root');
    const progressFill = partOf<HTMLSpanElement>(seek, 'fader-fill');
    addClasses(button, classes.play);
    addClasses(progress, classes.seek);
    addClasses(progressFill, classes.fill);
    const ownStyle = installStripStyle(element);

    let volumeShape: StripVolume = 'off';
    const mountVolume = (shape: StripVolume): void => {
      volume?.destroy();
      volume = undefined;
      volumeShape = shape;
      volumeHost.hidden = shape === 'off' || !binding.setVolume;
      volumeHost.dataset.shape = shape;
      if (volumeHost.hidden) return;
      const volumeBinding = {
        snapshot: () => { const state = read(); return {value: clamp(state.volume, 1), min: 0, max: 1, float: true, disabled: state.disabled === true}; },
        setValue: (value: number) => binding.setVolume?.(clamp(value)),
        subscribe,
      };
      volume = shape === 'knob'
        ? mountDial(volumeHost, volumeBinding, {...common, label: 'Volume', readout: false, valueText: percent})
        : mountSlider(volumeHost, volumeBinding, {...common, label: 'Volume', orientation: 'horizontal', valueText: percent});
    };

    const paintClock = (): void => {
      const state = read();
      const duration = Math.max(0, Number(state.duration) || 0);
      const seconds = Math.max(0, Number(state.seconds ?? clamp(state.progress) * duration) || 0);
      const elapsed = formatTime(seconds);
      const total = `/ ${state.duration === undefined && state.seekable === false ? '—' : formatTime(duration)}`;
      if (timeElapsed.textContent !== elapsed) timeElapsed.textContent = elapsed;
      if (timeTotal.textContent !== total) timeTotal.textContent = total;
    };
    const update = (): void => {
      paintClock();
      for (const listener of [...listeners]) listener();
    };
    unsubscribe = binding.subscribe(update);
    paintClock();
    let destroyed = false;
    return {
      element,
      button,
      progress,
      progressFill,
      time,
      timeElapsed,
      timeTotal,
      get volume() { return volume?.element; },
      setChrome(chrome) {
        if (chrome.time !== undefined) {
          time.hidden = chrome.time === 'off';
          timeTotal.hidden = chrome.time === 'simple';
        }
        if (chrome.volume !== undefined && chrome.volume !== volumeShape) mountVolume(chrome.volume);
      },
      update,
      destroy() {
        if (destroyed) return;
        destroyed = true;
        try { unsubscribe?.(); } catch (error) { report(error); }
        listeners.clear();
        for (const handle of [...handles, volume]) {
          try { handle?.destroy(); } catch (error) { report(error); }
        }
        ownStyle?.remove();
        element.remove();
      },
    };
  } catch (error) {
    // A failed mount leaves nothing behind.
    try { unsubscribe?.(); } catch (cleanupError) { report(cleanupError); }
    for (const handle of handles) {
      try { handle.destroy(); } catch (cleanupError) { report(cleanupError); }
    }
    element.remove();
    throw error;
  }
}
