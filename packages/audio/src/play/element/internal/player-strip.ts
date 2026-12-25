// The Audio player's transport strip, composed from UI Kit objects (DEC-110,
// DEC-115): a toggle that plays and pauses, a slider that seeks once a drag is
// let go, the clock as text, and a slider or a dial for the volume when asked
// — the same parts as Score's strip, shown by the same words (DEC-159). The
// strip is this package's own interface; the objects are the kit's.
import {mountDial, mountSlider, mountToggle, type ControlHandle} from '@webmusic/ui/controls';
import type {PlayerTimeControl, PlayerVolumeControl} from '@webmusic/kernel/element';
import {formatTime} from '../../core/format';

/** What the strip shows: the binding's state, read again on each notification. */
export interface AudioPlayerStripState {
  /** Whether the toggle offers Pause: while it plays, and from the press on that asked for it. */
  playing: boolean;
  /** Played part of the clip, `0…1`. */
  progress: number;
  seconds?: number;
  /** Seconds; left out while the length is unknown, and for a live stream, which has none. */
  duration?: number;
  /** Whether the seek slider can be moved. A source without a known length has no places to choose from. Default true. */
  seekable?: boolean;
  disabled?: boolean;
  /** Linear volume for the volume control. */
  volume?: number;
}

/** The strip's port: what it reads and the commands it sends. */
export interface AudioPlayerStripBinding {
  snapshot(): AudioPlayerStripState;
  play(): Promise<void> | void;
  pause(): void;
  seekFraction(value: number): Promise<void> | void;
  /** Without it no volume control is drawn. */
  setVolume?(value: number): Promise<void> | void;
  subscribe(notify: () => void): () => void;
}

/** What the strip shows besides the toggle and the seek slider: the clock and the volume control. */
export interface AudioPlayerStripChrome {
  time?: PlayerTimeControl;
  volume?: PlayerVolumeControl;
}

/**
 * What `<audio-player>` holds of the interface it mounts: its root, a repaint
 * and its teardown, and — when the interface has them — the clock and the
 * volume control shown in place.
 */
export interface AudioPlayerStripHandle {
  element: HTMLElement;
  setChrome?(chrome: AudioPlayerStripChrome): void;
  update(): void;
  destroy(): void;
}

export interface AudioPlayerStrip extends AudioPlayerStripHandle {
  element: HTMLDivElement;
  /** The play toggle's button. */
  button: HTMLButtonElement;
  /** The seek slider: the focusable, labelled track. */
  progress: HTMLDivElement;
  /** The clock: the time played and, after it, the length of the clip. */
  time: HTMLSpanElement;
  /** The volume control's root, while one is shown. */
  readonly volume: HTMLElement | undefined;
  /** Show the clock and the volume control in place; only the volume control is ever remounted. */
  setChrome(chrome: AudioPlayerStripChrome): void;
}

/**
 * The strip's look: the surface `<audio-player>` documents, the box of each
 * of its parts, and the tokens that paint the objects in them. Each reads the
 * element's own token, then the `--wm-transport-*` token it read before the
 * strip was built from objects (DEC-115), then the shared role, with the
 * legacy `--wap-*` aliases where it had them. The objects are recoloured only
 * through their tokens. Every rule is inside `:where()`, so any rule a page
 * writes wins.
 */
export const audioPlayerStripStyle = [
  ':where(.wap-strip){box-sizing:border-box;display:flex;flex-wrap:wrap;align-items:center;width:100%;min-width:0;max-width:100%;' +
    'min-height:var(--wap-height,0);' +
    'gap:var(--wm-transport-gap,var(--wm-control-gap,0));' +
    'background:var(--wm-audio-player-surface-background,var(--wm-transport-surface-background,var(--wm-component-background,var(--wap-bg,var(--wm-surface,light-dark(#fff,#111))))));' +
    'border:var(--wm-audio-player-surface-border,var(--wm-transport-surface-border,var(--wm-component-border,var(--wm-line-width, 1px) solid var(--wm-border,light-dark(#d8d8d8,#333)))));' +
    'padding:var(--wm-audio-player-surface-padding,var(--wm-transport-surface-padding,var(--wm-component-padding,0)));' +
    'border-radius:var(--wm-audio-player-surface-radius,var(--wm-transport-surface-radius,var(--wm-component-radius,var(--wap-radius,var(--wm-control-radius,0)))));' +
    'color:var(--wap-fg,var(--wm-transport-foreground,var(--wm-component-foreground,var(--wm-foreground-muted,light-dark(#444,#ccc)))));' +
    '--wm-fader-track:var(--wap-track,var(--wm-transport-track,var(--wm-control-border,var(--wm-border,light-dark(#d8d8d8,#333)))));' +
    '--wm-fader-fill:var(--wap-accent,var(--wm-transport-fill,var(--wm-accent,light-dark(#111,#eee))));' +
    '--wm-fader-thumb:var(--wm-transport-thumb,var(--wm-foreground,light-dark(#111,#eee)));' +
    '--wm-fader-radius:var(--wm-transport-radius,var(--wm-control-radius,0))}',
  ':where(.wap-strip *){box-sizing:border-box}',
  ':where(.wap-strip [hidden]){display:none !important}',
  // The play toggle: the strip's ink square, as it was before it was an object.
  ':where(.wap-strip__play){flex:none;display:flex;' +
    'width:var(--wm-transport-height,var(--wm-control-size,2rem));height:var(--wm-transport-height,var(--wm-control-size,2rem));' +
    '--wm-control-background:var(--wm-transport-button-background,var(--wm-accent,light-dark(#111,#eee)));' +
    '--wm-surface-muted:var(--wm-transport-button-background,var(--wm-accent,light-dark(#111,#eee)));' +
    '--wm-foreground:var(--wap-fg,var(--wm-transport-button-foreground,var(--wm-accent-foreground,light-dark(#fff,#111))));' +
    '--wm-control-border:var(--wm-transport-border,var(--wm-border,light-dark(#111,#eee)))}',
  // The groove stands clear of the ink play button and of the clock, so the square at either end is a mark of its own (DEC-182).
  ':where(.wap-strip__seek){flex:1 1 6rem;display:flex;min-width:min(6rem,100%);' +
    'height:var(--wm-transport-height,var(--wm-control-size,2rem));' +
    'padding:0 var(--wm-transport-seek-padding,.75rem);' +
    '--wm-fader-handle:var(--wm-transport-handle-size,12px)}',
  ':where(.wap-strip__time){flex:0 1 auto;display:flex;flex-wrap:wrap;justify-content:flex-end;column-gap:.3em;min-width:0;max-width:100%;direction:ltr;' +
    'padding:0 var(--wm-transport-time-padding,.6rem);white-space:nowrap;' +
    'font:0.72rem/1.2 var(--wm-font-mono,ui-monospace,monospace);font-variant-numeric:tabular-nums}',
  ':where(.wap-strip__volume){flex:none;display:flex;width:var(--wm-transport-volume-width,4.5rem);' +
    'height:var(--wm-transport-height,var(--wm-control-size,2rem));' +
    'padding-inline-end:var(--wm-transport-time-padding,.6rem);--wm-fader-handle:var(--wm-transport-handle-size,12px);' +
    '--wm-knob-track:var(--wap-track,var(--wm-transport-track,var(--wm-control-border,var(--wm-border,light-dark(#d8d8d8,#333)))));' +
    '--wm-knob-arc:var(--wap-accent,var(--wm-transport-fill,var(--wm-accent,light-dark(#111,#eee))));' +
    '--wm-knob-pointer:var(--wm-transport-thumb,var(--wm-foreground,light-dark(#111,#eee)))}',
  ':where(.wap-strip__volume[data-shape="knob"]){padding:0;width:var(--wm-transport-height,var(--wm-control-size,2rem))}',
].join('\n');

/** A level as the desks say it. */
const percent = (value: number): string => `${Math.round(value * 100)}%`;

const installed = new WeakMap<Node, HTMLStyleElement>();

/**
 * One copy of the strip's stylesheet where the strip is: in the document's
 * head, in the shadow root, or in the strip itself while it is in no
 * document. Called after the objects are mounted, so it follows their own
 * stylesheet.
 */
function installStripStyle(element: HTMLElement): HTMLStyleElement | undefined {
  const scope = element.getRootNode();
  const document = element.ownerDocument;
  const target: Node = scope === document || scope.nodeType === 11 ? scope : element;
  if (target !== element && installed.get(target)?.isConnected) return undefined;
  const style = document.createElement('style');
  style.dataset.wapStrip = '';
  style.textContent = audioPlayerStripStyle;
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

const clamp = (value: unknown, fallback = 0): number => {
  const number = Number(value);
  return value !== undefined && Number.isFinite(number) ? Math.max(0, Math.min(1, number)) : fallback;
};

/** The clock's face, `m:ss`, from any value. */
const clock = (value: unknown): string => formatTime(Math.max(0, Number(value) || 0));

/**
 * Mount the strip at the end of `host`. The binding stays the one owner of
 * the playing state and the position; the strip and its objects only read it
 * and send it commands.
 */
export function mountAudioPlayerStrip(
  host: HTMLElement | ShadowRoot,
  binding: AudioPlayerStripBinding,
  options: {label?: string; onError?: (error: unknown) => void} = {},
): AudioPlayerStrip {
  const document = host.ownerDocument;
  const report = (error: unknown): void => { options.onError?.(error); };
  const read = (): AudioPlayerStripState => {
    try { return binding.snapshot(); } catch (error) { report(error); return {playing: false, progress: 0, disabled: true}; }
  };
  // The strip holds the one subscription to the binding and passes each notification to its objects.
  const listeners = new Set<() => void>();
  const subscribe = (notify: () => void): (() => void) => { listeners.add(notify); return () => { listeners.delete(notify); }; };
  const label = options.label ?? 'Audio player';

  const element = document.createElement('div');
  element.className = 'wap-strip';
  element.setAttribute('part', 'audio-player-strip');
  element.setAttribute('role', 'group');
  element.setAttribute('aria-label', label);
  const slot = (className: string, part: string): HTMLSpanElement => {
    const node = document.createElement('span');
    node.className = className;
    node.setAttribute('part', part);
    element.append(node);
    return node;
  };
  const playHost = slot('wap-strip__play', 'audio-player-play');
  const seekHost = slot('wap-strip__seek', 'audio-player-seek');
  const time = slot('wap-strip__time', 'audio-player-time');
  // The seek slider says the same to assistive technology; the clock is for the eye.
  time.setAttribute('aria-hidden', 'true');
  const elapsed = document.createElement('span');
  elapsed.setAttribute('part', 'audio-player-elapsed');
  const total = document.createElement('span');
  total.setAttribute('part', 'audio-player-total');
  time.append(elapsed, total);
  const volumeHost = slot('wap-strip__volume', 'audio-player-volume');
  volumeHost.hidden = true;
  host.append(element);

  const handles: ControlHandle[] = [];
  let volume: ControlHandle | undefined;
  let unsubscribe: (() => void) | undefined;
  try {
    const common = {stylesheet: 'shared' as const, fill: true, onError: report};
    const toggle = mountToggle(playHost, {
      snapshot: () => { const state = read(); return {on: state.playing === true, disabled: state.disabled === true}; },
      setOn: (on) => (on ? binding.play() : binding.pause()),
      subscribe,
    }, {...common, glyph: 'play', labels: {off: 'Play', on: 'Pause'}});
    handles.push(toggle);
    const seek = mountSlider(seekHost, {
      snapshot: () => { const state = read(); return {value: clamp(state.progress), min: 0, max: 1, float: true, disabled: state.disabled === true || state.seekable === false}; },
      setValue: (value) => binding.seekFraction(clamp(value)),
      subscribe,
    }, {
      ...common, label: `${label} seek`, orientation: 'horizontal', commit: 'release',
      valueText: (fraction) => {
        const state = read(), duration = Math.max(0, Number(state.duration) || 0);
        if (duration > 0) return `${clock(fraction * duration)} of ${clock(duration)}`;
        return state.seekable === false ? clock(state.seconds) : `${Math.round(fraction * 100)}%`;
      },
    });
    handles.push(seek);
    const button = partOf<HTMLButtonElement>(toggle, 'toggle-cell');
    const progress = partOf<HTMLDivElement>(seek, 'fader-root');
    const ownStyle = installStripStyle(element);

    let volumeShape: PlayerVolumeControl = 'off';
    const mountVolume = (shape: PlayerVolumeControl): void => {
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
      const now = clock(state.seconds ?? clamp(state.progress) * duration);
      const length = `/ ${state.duration === undefined && state.seekable === false ? '—' : clock(duration)}`;
      if (elapsed.textContent !== now) elapsed.textContent = now;
      if (total.textContent !== length) total.textContent = length;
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
      time,
      get volume() { return volume?.element; },
      setChrome(chrome) {
        if (chrome.time !== undefined) {
          time.hidden = chrome.time === 'off';
          total.hidden = chrome.time === 'simple';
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
