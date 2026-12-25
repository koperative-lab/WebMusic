// The Audio playlist's queue, composed from UI Kit objects (DEC-110, DEC-118):
// buttons for the previous and the next entry, a toggle that plays and
// pauses, a slider that seeks in the current entry once a drag is let go,
// then the list of entries — numbered, each with its duration, or the loading
// squares or the failure cross in its place — and the status. The queue is
// this package's own interface; the objects are the kit's.
import {mountButton, mountList, mountSlider, mountToggle, type ControlHandle, type ListItem} from '@webmusic/ui/controls';
import {mountStatus, statusStyle, type StatusHandle, type StatusState} from '@webmusic/ui/status';
import {formatTime} from '../../core/format';

export interface AudioPlaylistQueueItem {
  id: string;
  label: string;
  /** The entry's length, already written: the queue never formats time itself. */
  duration?: string;
  active?: boolean;
  /** `loading` while the entry is fetched or decoded, `error` once it failed. */
  status?: 'loading' | 'error';
}

/** What the queue shows: the binding's state, read again on each notification. */
export interface AudioPlaylistQueueState {
  playing: boolean;
  /** Played part of the current entry, `0…1`. */
  progress: number;
  /** Length of the current entry in seconds, for the seek slider's spoken value. */
  duration?: number;
  /** Whether the current entry has places to choose from: a live stream has none. Default true. */
  seekable?: boolean;
  disabled?: boolean;
  items: readonly AudioPlaylistQueueItem[];
  /** The owner's readiness; an empty list otherwise waits for entries. */
  status?: StatusState;
}

/** The queue's port: what it reads and the commands it sends. It owns no audio. */
export interface AudioPlaylistQueueBinding {
  snapshot(): AudioPlaylistQueueState;
  play(): Promise<void> | void;
  pause(): Promise<void> | void;
  previous(): Promise<void> | void;
  next(): Promise<void> | void;
  /** Seek in the current entry, by a fraction `0…1` of its length. */
  seek(fraction: number): Promise<void> | void;
  select(id: string): Promise<void> | void;
  subscribe?(notify: () => void): () => void;
}

/** What `<audio-playlist>` holds of the interface it mounts: its root, a repaint and its teardown. */
export interface AudioPlaylistQueueHandle {
  element: HTMLElement;
  update(): void;
  destroy(): void;
}

const LINE = 'var(--wapl-queue-line)';

/**
 * The queue's look: the surface `<audio-playlist>` documents, the box of each
 * of its parts, and the tokens that paint the objects in them. Each reads the
 * legacy `--wapl-*` alias, then the element's own token, then the
 * `--wm-playlist-*` token it read before it was built from objects (DEC-118),
 * then the shared role. The objects are recoloured only through their tokens.
 * Every rule is inside `:where()`, so any rule a page writes wins.
 */
export const audioPlaylistQueueStyle = [
  ':where(.wapl-queue){box-sizing:border-box;inline-size:100%;min-inline-size:0;max-inline-size:100%;' +
    'background:var(--wm-audio-playlist-surface-background,var(--wm-playlist-surface-background,var(--wm-component-background,var(--wapl-bg,var(--wm-playlist-background,var(--wm-surface,light-dark(#fff,#111)))))));' +
    'border:var(--wm-audio-playlist-surface-border,var(--wm-playlist-surface-border,var(--wm-component-border,var(--wapl-border,var(--wm-line-width, 1px) solid var(--wm-border,light-dark(#d8d8d8,#333))))));' +
    'padding:var(--wm-audio-playlist-surface-padding,var(--wm-playlist-surface-padding,var(--wm-component-padding,0)));' +
    'border-radius:var(--wm-audio-playlist-surface-radius,var(--wm-playlist-surface-radius,var(--wm-component-radius,var(--wapl-radius,var(--wm-playlist-radius,var(--wm-control-radius,0))))));' +
    'color:var(--wapl-queue-ink);' +
    // Read here, before the parts hand the shared roles over to the objects in them.
    '--wapl-queue-ink:var(--wapl-fg,var(--wm-playlist-text,var(--wm-component-foreground,var(--wm-foreground,light-dark(#111,#eee)))));' +
    '--wapl-queue-line:var(--wm-playlist-border,var(--wm-control-border,var(--wm-border,light-dark(#d8d8d8,#333))));' +
    '--wapl-queue-muted:var(--wapl-muted,var(--wm-playlist-muted,var(--wm-component-foreground-muted,var(--wm-foreground-muted,light-dark(#777,#aaa)))));' +
    '--wapl-queue-active:var(--wapl-active,var(--wm-playlist-active,var(--wm-foreground,light-dark(#111,#eee))));' +
    '--wapl-queue-on-active:var(--wm-playlist-active-foreground,var(--wm-accent-foreground,light-dark(#fff,#111)))}',
  ':where(.wapl-queue *){box-sizing:border-box}',
  ':where(.wapl-queue [hidden]){display:none !important}',
  // A strip (DEC-098): the buttons meet each other and the seek slider takes the rest.
  ':where(.wapl-queue__transport){display:flex;flex-wrap:wrap;align-items:stretch;min-inline-size:0;border-block-end:var(--wm-line-width, 1px) solid ' + LINE + ';' +
    '--wm-control-height:var(--wm-playlist-height,var(--wm-control-size,2rem))}',
  // The buttons are a toolbar's: no face and no frame until they are hovered or on.
  ':where(.wapl-queue__previous,.wapl-queue__play,.wapl-queue__next){display:flex;' +
    '--wm-control-background:transparent;--wm-control-border:transparent;--wm-foreground:var(--wapl-queue-muted)}',
  ':where(.wapl-queue__play > [data-on="true"]){--wm-foreground:var(--wapl-queue-active)}',
  ':where(.wapl-queue__seek){flex:1 1 6rem;display:flex;min-inline-size:min(6rem,100%);border-inline-start:var(--wm-line-width, 1px) solid ' + LINE + ';' +
    'padding-inline:var(--wm-playlist-seek-padding,.75rem);' +
    '--wm-fader-track:var(--wm-playlist-track,var(--wm-control-border,var(--wm-border,light-dark(#d8d8d8,#333))));' +
    '--wm-fader-fill:var(--wapl-accent,var(--wm-playlist-accent,var(--wm-foreground,light-dark(#111,#eee))));' +
    '--wm-fader-thumb:var(--wm-playlist-thumb,var(--wm-foreground,light-dark(#111,#eee)));' +
    '--wm-fader-handle:var(--wm-playlist-handle-size,12px);' +
    '--wm-fader-radius:var(--wm-playlist-thumb-radius,var(--wm-control-radius,0))}',
  // The rows sit on the surface: no face and no frame, the current one inverted ink.
  ':where(.wapl-queue__entries){display:flex;min-inline-size:0;' +
    '--wm-control-background:transparent;--wm-control-border:transparent;' +
    '--wm-foreground:var(--wapl-queue-ink);--wm-foreground-muted:var(--wapl-queue-muted);' +
    '--wm-list-error:var(--wm-playlist-error,var(--wm-error,var(--wm-danger,light-dark(#c0392b,#ef5350))))}',
  ':where(.wapl-queue__entries [aria-selected="true"]){--wm-foreground:var(--wapl-queue-active);--wm-accent-foreground:var(--wapl-queue-on-active)}',
  ':where(.wapl-queue__status .wui-status){min-height:3rem;height:auto}',
].join('\n');

const installed = new WeakMap<Node, HTMLStyleElement>();

/**
 * One copy of the queue's stylesheet, with the status line's, where the
 * queue is: in the document's head, in the shadow root, or in the queue
 * itself while it is in no document. Called after the objects are mounted, so
 * it follows their stylesheets.
 */
function installQueueStyle(element: HTMLElement): HTMLStyleElement | undefined {
  const scope = element.getRootNode();
  const document = element.ownerDocument;
  const target: Node = scope === document || scope.nodeType === 11 ? scope : element;
  if (target !== element && installed.get(target)?.isConnected) return undefined;
  const style = document.createElement('style');
  style.dataset.waplQueue = '';
  // The status line's own rules first: they weigh as much as those here that set its height.
  style.textContent = `${statusStyle}\n${audioPlaylistQueueStyle}`;
  if (target === document) (document.head ?? document.documentElement).append(style);
  else target.appendChild(style);
  if (target !== element) installed.set(target, style);
  return target === element ? style : undefined;
}

const clamp01 = (value: unknown): number => {
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(0, Math.min(1, number)) : 0;
};
const text = (value: unknown): string => (value === undefined || value === null ? '' : String(value));

/** The state with every optional field resolved, and each entry checked. */
function normalize(state: AudioPlaylistQueueState): Required<Omit<AudioPlaylistQueueState, 'duration'>> & {duration: number} {
  const items = Array.from(state?.items ?? [], (item): AudioPlaylistQueueItem => ({
    id: text(item?.id),
    label: text(item?.label),
    duration: text(item?.duration),
    active: item?.active === true,
    ...(item?.status === 'loading' || item?.status === 'error' ? {status: item.status} : {}),
  }));
  // Entries are chosen by id, so a blank one would be out of reach.
  for (const item of items) if (!item.id.trim()) throw new TypeError('Playlist item ids must not be empty');
  return {
    playing: state?.playing === true,
    progress: clamp01(state?.progress),
    duration: Math.max(0, Number(state?.duration) || 0),
    seekable: state?.seekable !== false,
    disabled: state?.disabled === true,
    items,
    status: state?.status ?? {kind: items.length ? 'ready' : 'waiting', message: 'Waiting for playlist entries.'},
  };
}

/**
 * Mount the queue at the end of `host`. The binding stays the one owner of
 * the entries, the current one, the playing state and the position; the queue
 * and its objects only read it and send it commands. Without `transport` it
 * shows only the entries, and the player it is linked to shows the transport.
 */
export function mountAudioPlaylistQueue(
  host: HTMLElement | ShadowRoot,
  binding: AudioPlaylistQueueBinding,
  options: {transport?: boolean; label?: string; onError?: (error: unknown) => void} = {},
): AudioPlaylistQueueHandle {
  const document = host.ownerDocument;
  const report = (error: unknown): void => {
    try { options.onError?.(error); } catch { /* The error boundary is not a second error source. */ }
  };
  let state = normalize({playing: false, progress: 0, items: [], status: {kind: 'ready'}});
  const read = (): typeof state => {
    try { return normalize(binding.snapshot()); } catch (error) { report(error); return {...state, disabled: true}; }
  };
  // The queue holds the one subscription to the binding and passes each notification to its objects.
  const listeners = new Set<() => void>();
  const subscribe = (notify: () => void): (() => void) => { listeners.add(notify); return () => { listeners.delete(notify); }; };
  let update = (): void => {};
  /** Send a command, then repaint once it settles; a rejection reaches the object's onError. */
  const send = (work: () => Promise<void> | void): Promise<void> | void => {
    const result = work();
    if (result && typeof (result as PromiseLike<void>).then === 'function') return Promise.resolve(result).finally(() => update());
    update();
    return result;
  };
  const common = {stylesheet: 'shared' as const, onError: report};
  const node = <K extends keyof HTMLElementTagNameMap>(tag: K, className: string, part: string): HTMLElementTagNameMap[K] => {
    const element = document.createElement(tag);
    element.className = className;
    element.setAttribute('part', part);
    return element;
  };
  const label = options.label ?? 'Playlist';

  const element = node('div', 'wapl-queue', 'audio-playlist-queue');
  const transport = node('div', 'wapl-queue__transport', 'audio-playlist-transport');
  transport.setAttribute('role', 'group');
  transport.setAttribute('aria-label', 'Transport');
  const entries = node('div', 'wapl-queue__entries', 'audio-playlist-entries');
  const statusHost = node('div', 'wapl-queue__status', 'audio-playlist-status');
  statusHost.hidden = true;
  const slot = (kind: string): HTMLSpanElement => transport.appendChild(node('span', `wapl-queue__${kind}`, `audio-playlist-${kind}`));

  const handles: ControlHandle[] = [];
  let status: StatusHandle | undefined;
  let statusState: StatusState = {kind: 'ready'};
  let unsubscribe: (() => void) | undefined;
  let ownStyle: HTMLStyleElement | undefined;
  try {
    // The queue is in its root before the objects mount, so they share one stylesheet there.
    const slots = options.transport !== false ? {previous: slot('previous'), play: slot('play'), next: slot('next'), seek: slot('seek')} : undefined;
    element.append(...(slots ? [transport] : []), entries, statusHost);
    host.append(element);
    if (slots) {
      const disabled = () => ({disabled: state.disabled});
      handles.push(mountButton(slots.previous, {snapshot: disabled, press: () => send(() => binding.previous()), subscribe}, {...common, label: 'Previous', glyph: 'previous'}));
      handles.push(mountToggle(slots.play, {
        snapshot: () => ({on: state.playing, disabled: state.disabled}),
        setOn: (on) => send(() => (on ? binding.play() : binding.pause())),
        subscribe,
      }, {...common, glyph: 'play', labels: {off: 'Play', on: 'Pause'}}));
      handles.push(mountButton(slots.next, {snapshot: disabled, press: () => send(() => binding.next()), subscribe}, {...common, label: 'Next', glyph: 'next'}));
      handles.push(mountSlider(slots.seek, {
        snapshot: () => ({value: state.progress, min: 0, max: 1, float: true, disabled: state.disabled || !state.seekable}),
        setValue: (value) => send(() => binding.seek(clamp01(value))),
        subscribe,
      }, {
        ...common, fill: true, label: 'Seek', orientation: 'horizontal', commit: 'release',
        valueText: (fraction) => (state.duration > 0
          ? `${formatTime(fraction * state.duration)} of ${formatTime(state.duration)}`
          : `${Math.round(fraction * 100)}%`),
      }));
    }
    handles.push(mountList(entries, {
      snapshot: () => ({
        items: state.items.map((item): ListItem => ({
          label: item.label,
          ...(item.duration ? {detail: item.duration} : {}),
          ...(item.status ? {mark: item.status} : {}),
        })),
        index: state.items.findIndex((item) => item.active),
        disabled: state.disabled,
      }),
      select: (index) => {
        const item = state.items[index];
        return item ? send(() => binding.select(item.id)) : undefined;
      },
      subscribe,
    }, {...common, label, numbered: true, followFocus: false}));
    status = mountStatus(statusHost, {snapshot: () => statusState}, {
      stylesheet: false, classNames: {root: 'wui-status--embedded'}, parts: {root: 'status', message: 'status-message', indicator: 'status-indicator'}, onError: report,
    });
    ownStyle = installQueueStyle(element);

    update = (): void => {
      state = read();
      statusState = state.status;
      status!.update();
      statusHost.hidden = statusState.kind === 'ready';
      // With no entries the status stands alone.
      entries.hidden = state.items.length === 0;
      transport.hidden = entries.hidden && statusState.kind !== 'ready';
      element.setAttribute('aria-busy', String(statusState.kind === 'loading' || state.items.some((item) => item.active && item.status === 'loading')));
      for (const listener of [...listeners]) listener();
    };
    unsubscribe = binding.subscribe?.(() => update());
    update();
  } catch (error) {
    // A failed mount leaves nothing behind.
    try { unsubscribe?.(); } catch (cleanupError) { report(cleanupError); }
    for (const handle of [...handles, status]) {
      try { handle?.destroy(); } catch (cleanupError) { report(cleanupError); }
    }
    ownStyle?.remove();
    element.remove();
    throw error;
  }

  let destroyed = false;
  return {
    element,
    update: () => { if (!destroyed) update(); },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      try { unsubscribe?.(); } catch (error) { report(error); }
      listeners.clear();
      for (const handle of [...handles, status]) {
        try { handle?.destroy(); } catch (error) { report(error); }
      }
      ownStyle?.remove();
      element.remove();
    },
  };
}
