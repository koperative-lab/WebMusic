// The Score Rack's desk, composed from UI Kit objects (DEC-110, DEC-117):
// buttons to play, pause and stop, then a master strip and a strip for each
// channel — an upright slider, the channel's name, and toggles to mute and to
// solo it — and the status. The desk is this package's own interface; the
// objects are the kit's.
import {mountButton, mountSlider, mountToggle, type ControlHandle} from '@webmusic/ui/controls';
import {mountStatus, statusStyle, type StatusHandle, type StatusState} from '@webmusic/ui/status';

export interface ScoreRackDeskChannel {
  id: string;
  label: string;
  /** Linear level, `0…1`. */
  value: number;
  disabled?: boolean;
  muted?: boolean;
  solo?: boolean;
}

/** What the desk shows: the binding's state, read again on each notification. */
export interface ScoreRackDeskState {
  master: number;
  channels: readonly ScoreRackDeskChannel[];
  /** The sources' readiness; the strips stay usable beside it. */
  status?: StatusState;
  disabled?: boolean;
}

/** The desk's port: what it reads and the commands it sends. It owns no audio. */
export interface ScoreRackDeskBinding {
  snapshot(): ScoreRackDeskState;
  setMaster(value: number): Promise<void> | void;
  setChannel(id: string, value: number): Promise<void> | void;
  /** Without it no mute toggles are drawn. */
  setMuted?(id: string, muted: boolean): Promise<void> | void;
  /** Exclusive: one channel, or `null` for none. Without it no solo toggles are drawn. */
  setSolo?(id: string | null): Promise<void> | void;
  play?(): Promise<void> | void;
  pause?(): Promise<void> | void;
  stop?(): Promise<void> | void;
  subscribe?(notify: () => void): () => void;
}

/** What `<score-rack-control>` holds of the interface it mounts: its root, a repaint and its teardown. */
export interface ScoreRackDeskHandle {
  element: HTMLElement;
  update(): void;
  destroy(): void;
}

const LINE = 'var(--wrc-desk-line)';

/**
 * The desk's look: the surface `<score-rack-control>` documents, the box of each of
 * its parts, and the tokens that paint the objects in them. Each reads the
 * legacy `--rc-*` alias, then the element's own token, then the
 * `--wm-mixer-*` token it read before it was built from objects (DEC-117),
 * then the shared role. The objects are recoloured only through their tokens.
 * Every rule is inside `:where()`, so any rule a page writes wins.
 */
export const scoreRackDeskStyle = [
  ':where(.wrc-desk){box-sizing:border-box;inline-size:100%;min-inline-size:0;max-inline-size:100%;' +
    'background:var(--wm-rack-control-surface-background,var(--wm-mixer-surface-background,var(--wm-component-background,var(--wm-mixer-background,var(--wm-surface,light-dark(#fff,#111))))));' +
    'border:var(--wm-rack-control-surface-border,var(--wm-mixer-surface-border,var(--wm-component-border,var(--wm-line-width, 1px) solid var(--rc-border,var(--wm-mixer-border,var(--wm-border,light-dark(#d8d8d8,#333)))))));' +
    // The desk's rows run edge to edge inside the frame; strips carry their own inset.
    'padding:var(--wm-rack-control-surface-padding,var(--wm-mixer-surface-padding,var(--wm-component-padding,var(--wm-mixer-padding,0))));' +
    'border-radius:var(--wm-rack-control-surface-radius,var(--wm-mixer-surface-radius,var(--wm-component-radius,var(--wm-mixer-radius,var(--wm-control-radius,0)))));' +
    'color:var(--wm-mixer-text,var(--wm-foreground,light-dark(#111,#eee)));' +
    'font:.8rem/1.35 var(--wm-font-family,system-ui,sans-serif);' +
    // Read here, before the strips hand the shared roles over to the objects in them.
    '--wrc-desk-line:var(--rc-border,var(--wm-mixer-border,var(--wm-control-border,var(--wm-border,light-dark(#d8d8d8,#333)))));' +
    '--wrc-desk-ink:var(--wm-foreground,light-dark(#111,#eee));' +
    '--wrc-desk-muted:var(--wm-foreground-muted,light-dark(#777,#aaa));' +
    '--wrc-desk-on:var(--wm-foreground,light-dark(#111,#eee));' +
    '--wrc-desk-on-ink:var(--wm-mixer-active-text,var(--wm-accent-foreground,light-dark(#fff,#111)))}',
  ':where(.wrc-desk *){box-sizing:border-box}',
  ':where(.wrc-desk [hidden]){display:none !important}',
  ':where(.wrc-desk__transport){display:flex;flex-wrap:wrap;align-items:stretch;min-inline-size:0;border-block-end:var(--wm-line-width, 1px) solid ' + LINE + ';' +
    '--wm-control-height:var(--wm-mixer-height,var(--wm-control-size,2rem))}',
  // The buttons are a toolbar's: no face and no frame until they are hovered or on.
  ':where(.wrc-desk__play,.wrc-desk__pause,.wrc-desk__stop,.wrc-desk__mute,.wrc-desk__solo){display:flex;' +
    '--wm-control-background:transparent;--wm-control-border:transparent;--wm-foreground:var(--wrc-desk-muted)}',
  ':where(.wrc-desk__mute > [data-on="true"],.wrc-desk__solo > [data-on="true"]){--wm-foreground:var(--wrc-desk-on);--wm-accent-foreground:var(--wrc-desk-on-ink)}',
  ':where(.wrc-desk__board){display:flex;align-items:stretch;min-inline-size:0}',
  // Every strip is shown (DEC-099): strips narrow to what a fader needs, and nothing scrolls.
  ':where(.wrc-desk__channels){display:flex;align-items:stretch;flex:1 1 auto;min-inline-size:0}',
  ':where(.wrc-desk__strip){display:flex;flex-direction:column;align-items:center;gap:.45rem;flex:0 1 auto;min-inline-size:min-content;padding:.6rem .5rem .5rem}',
  ':where(.wrc-desk__channels > .wrc-desk__strip + .wrc-desk__strip){border-inline-start:var(--wm-line-width, 1px) solid ' + LINE + '}',
  ':where(.wrc-desk__master){border-inline-end:var(--wm-line-width, 1px) solid ' + LINE + '}',
  ':where(.wrc-desk__fader){display:flex;' +
    '--wm-fader-width:var(--rc-fader-width,var(--wm-mixer-fader-width,2rem));--wm-fader-height:var(--rc-fader-height,var(--wm-mixer-fader-height,96px));' +
    '--wm-fader-track:var(--rc-track,var(--wm-mixer-track,var(--wm-surface-muted,light-dark(#f3f3f3,#1c1c1c))));' +
    '--wm-fader-track-border:var(--rc-track-border,var(--wm-mixer-track-border,var(--wm-control-border,var(--wm-border,light-dark(#d8d8d8,#333)))));' +
    // A level is neutral ink, not an accent colour (Visual design → Palette).
    '--wm-fader-fill:var(--rc-fill,var(--wm-mixer-fill,var(--wm-foreground-muted,light-dark(#777,#aaa))));' +
    '--wm-fader-thumb:var(--rc-thumb,var(--wm-mixer-thumb,var(--wm-foreground,light-dark(#111,#eee))));' +
    '--wm-fader-handle:var(--rc-handle,var(--wm-mixer-handle,.7rem));--wm-fader-radius:var(--rc-radius,var(--wm-mixer-radius,var(--wm-control-radius,0)));' +
    // A desk's faders are framed, filled tracks, not the slim groove a slider draws alone (DEC-179).
    '--wm-fader-track-thickness:100%;--wm-fader-thumb-thickness:100%}',
  ':where(.wrc-desk__label){max-inline-size:7rem;min-block-size:2.4em;overflow-wrap:anywhere;text-align:center;color:var(--rc-text,var(--wm-mixer-text,var(--wm-foreground-muted,light-dark(#777,#aaa))));' +
    'font:500 .625rem/1.2 var(--wm-font-mono,ui-monospace,monospace);text-transform:uppercase;letter-spacing:.08em}',
  ':where(.wrc-desk__master .wrc-desk__label){color:var(--wrc-desk-ink)}',
  ':where(.wrc-desk__actions){display:flex;flex-wrap:wrap;justify-content:center}',
  ':where(.wrc-desk__status .wui-status){min-height:3rem;height:auto}',
].join('\n');

const installed = new WeakMap<Node, HTMLStyleElement>();

/**
 * One copy of the desk's stylesheet, with the status line's, where the desk
 * is: in the document's head, in the shadow root, or in the desk itself while
 * it is in no document. Called after the objects are mounted, so it follows
 * their stylesheets.
 */
function installDeskStyle(element: HTMLElement): HTMLStyleElement | undefined {
  const scope = element.getRootNode();
  const document = element.ownerDocument;
  const target: Node = scope === document || scope.nodeType === 11 ? scope : element;
  if (target !== element && installed.get(target)?.isConnected) return undefined;
  const style = document.createElement('style');
  style.dataset.wrcDesk = '';
  style.textContent = `${scoreRackDeskStyle}\n${statusStyle}`;
  if (target === document) (document.head ?? document.documentElement).append(style);
  else target.appendChild(style);
  if (target !== element) installed.set(target, style);
  return target === element ? style : undefined;
}

const clamp01 = (value: unknown): number => {
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(0, Math.min(1, number)) : 0;
};
const percent = (value: number): string => `${Math.round(value * 100)}%`;

/** The first node under `root`, breadth first, that `match` accepts. */
function find(root: Element, match: (node: Element) => boolean): Element | undefined {
  const queue: Element[] = [root];
  for (let node = queue.shift(); node; node = queue.shift()) {
    if (match(node)) return node;
    queue.push(...Array.from(node.children ?? []));
  }
  return undefined;
}
const hasPart = (part: string) => (node: Element): boolean => (node.getAttribute('part') ?? '').split(/\s+/).includes(part);

interface Strip {
  element: HTMLElement;
  paint(channel: ScoreRackDeskChannel, disabled: boolean): void;
  destroy(): void;
}

/**
 * Mount the desk at the end of `host`. The binding stays the one owner of the
 * levels, the mutes and solos and the transport; the desk and its objects only
 * read it and send it commands. Strips are kept and repainted in place, so a
 * drag or the focus on one survives the repaint its own command causes.
 */
export function mountScoreRackDesk(
  host: HTMLElement | ShadowRoot,
  binding: ScoreRackDeskBinding,
  options: {master?: boolean; onError?: (error: unknown) => void} = {},
): ScoreRackDeskHandle {
  const document = host.ownerDocument;
  const report = (error: unknown): void => {
    try { options.onError?.(error); } catch { /* The error boundary is not a second error source. */ }
  };
  let state: ScoreRackDeskState = {master: 1, channels: []};
  const read = (): ScoreRackDeskState => {
    try { return binding.snapshot(); } catch (error) { report(error); return {...state, disabled: true}; }
  };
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

  const element = node('div', 'wrc-desk', 'score-rack-control-desk');
  const controls: ControlHandle[] = [];
  const transport = node('div', 'wrc-desk__transport', 'score-rack-control-transport');
  transport.setAttribute('role', 'group');
  transport.setAttribute('aria-label', 'Transport');
  const board = node('div', 'wrc-desk__board', 'score-rack-control-board');
  const channels = node('div', 'wrc-desk__channels', 'score-rack-control-channels');
  channels.setAttribute('role', 'group');
  channels.setAttribute('aria-label', 'Mixer channels');
  const statusHost = node('div', 'wrc-desk__status', 'score-rack-control-status');
  statusHost.hidden = true;

  const createStrip = (initial: ScoreRackDeskChannel, master: boolean): Strip => {
    let current = initial;
    let disabled = initial.disabled === true;
    const strip = node('div', `wrc-desk__strip${master ? ' wrc-desk__master' : ''}`, master ? 'score-rack-control-strip score-rack-control-master' : 'score-rack-control-strip score-rack-control-channel');
    const faderHost = node('span', 'wrc-desk__fader', 'score-rack-control-fader');
    const label = node('div', 'wrc-desk__label', 'score-rack-control-label');
    strip.append(faderHost, label);
    // In place before its objects mount, so they share the desk's one stylesheet.
    if (master) board.insertBefore(strip, channels);
    else channels.append(strip);
    const handles: ControlHandle[] = [];
    handles.push(mountSlider(faderHost, {
      snapshot: () => ({value: clamp01(current.value), min: 0, max: 1, float: true, disabled}),
      setValue: (value) => send(() => (master ? binding.setMaster(clamp01(value)) : binding.setChannel(current.id, clamp01(value)))),
      subscribe,
    }, {...common, label: `${initial.label} volume`, orientation: 'vertical', valueText: percent}));
    let mute: ControlHandle | undefined;
    let solo: ControlHandle | undefined;
    if (!master && (binding.setMuted || binding.setSolo)) {
      const actions = node('div', 'wrc-desk__actions', 'score-rack-control-actions');
      strip.append(actions);
      if (binding.setMuted) {
        mute = mountToggle(actions.appendChild(node('span', 'wrc-desk__mute', 'score-rack-control-mute')), {
          snapshot: () => ({on: current.muted === true, disabled}),
          setOn: (on) => send(() => binding.setMuted!(current.id, on)),
          subscribe,
        }, {...common, label: `Mute ${initial.label}`, text: 'M'});
        handles.push(mute);
      }
      if (binding.setSolo) {
        solo = mountToggle(actions.appendChild(node('span', 'wrc-desk__solo', 'score-rack-control-solo')), {
          snapshot: () => ({on: current.solo === true, disabled}),
          setOn: (on) => send(() => binding.setSolo!(on ? current.id : null)),
          subscribe,
        }, {...common, label: `Solo ${initial.label}`, text: 'S'});
        handles.push(solo);
      }
    }
    /** An object is named once, at mount: a renamed channel renames its slider and toggles here. */
    const rename = (handle: ControlHandle | undefined, match: (node: Element) => boolean, name: string, titled: boolean): void => {
      const target = handle && find(handle.element, match);
      if (!target) return;
      target.setAttribute('aria-label', name);
      if (titled) target.setAttribute('title', name);
    };
    return {
      element: strip,
      paint(channel, nextDisabled) {
        // The name is written on the first paint, and again only when it changes.
        const renamed = label.textContent !== channel.label;
        current = channel;
        disabled = nextDisabled;
        strip.dataset.channelId = channel.id;
        if (renamed) {
          label.textContent = channel.label;
          label.title = channel.label;
          rename(handles[0], (node) => node.getAttribute('role') === 'slider', `${channel.label} volume`, false);
          rename(mute, hasPart('toggle-cell'), `Mute ${channel.label}`, true);
          rename(solo, hasPart('toggle-cell'), `Solo ${channel.label}`, true);
        }
      },
      destroy() {
        for (const handle of handles) {
          try { handle.destroy(); } catch (error) { report(error); }
        }
      },
    };
  };

  const strips = new Map<string, Strip>();
  let masterStrip: Strip | undefined;
  let status: StatusHandle | undefined;
  let statusState: StatusState = {kind: 'ready'};
  let unsubscribe: (() => void) | undefined;
  let ownStyle: HTMLStyleElement | undefined;
  try {
    // The desk is in its root before any object mounts, so they all share one stylesheet there.
    board.append(channels);
    element.append(transport, board, statusHost);
    host.append(element);
    for (const [kind, glyph, label, work] of [
      ['play', 'play', 'Play', binding.play],
      ['pause', 'pause', 'Pause', binding.pause],
      ['stop', 'stop', 'Stop', binding.stop],
    ] as const) {
      if (!work) continue;
      controls.push(mountButton(transport.appendChild(node('span', `wrc-desk__${kind}`, `score-rack-control-${kind}`)), {
        snapshot: () => ({disabled: state.disabled === true}),
        press: () => send(() => work.call(binding)),
        subscribe,
      }, {...common, label, glyph}));
    }
    if (!transport.childElementCount) transport.remove();
    masterStrip = options.master === false ? undefined : createStrip({id: 'master', label: 'master', value: state.master}, true);
    status = mountStatus(statusHost, {snapshot: () => statusState}, {
      stylesheet: false, classNames: {root: 'wui-status--embedded'}, parts: {root: 'status', message: 'status-message', indicator: 'status-indicator'}, onError: report,
    });
    ownStyle = installDeskStyle(element);

    update = (): void => {
      state = read();
      statusState = state.status ?? {kind: 'ready'};
      status!.update();
      statusHost.hidden = statusState.kind === 'ready';
      // With nothing to mix yet the status stands alone.
      const unavailable = statusState.kind !== 'ready' && state.channels.length === 0;
      board.hidden = unavailable;
      transport.hidden = unavailable;
      element.setAttribute('aria-busy', String(statusState.kind === 'loading'));
      const disabled = state.disabled === true;
      masterStrip?.paint({id: 'master', label: 'master', value: state.master}, disabled);
      const seen = new Set<string>();
      const order: HTMLElement[] = [];
      for (const channel of state.channels) {
        // Two channels may share an id; the second is keyed apart and keeps its own strip.
        let key = channel.id;
        for (let n = 1; seen.has(key); n += 1) key = `${channel.id}#${n}`;
        seen.add(key);
        const shown = disabled || channel.disabled === true;
        let strip = strips.get(key);
        if (!strip) {
          strip = createStrip(channel, false);
          strips.set(key, strip);
        }
        strip.paint(channel, shown);
        order.push(strip.element);
      }
      for (const [key, strip] of [...strips]) {
        if (seen.has(key)) continue;
        strip.destroy();
        strip.element.remove();
        strips.delete(key);
      }
      // Move only what is out of place: a node left alone keeps its pointer capture and focus.
      order.forEach((strip, index) => {
        const occupant = channels.children[index];
        if (occupant !== strip) channels.insertBefore(strip, occupant ?? null);
      });
      for (const listener of [...listeners]) listener();
    };
    const next = binding.subscribe?.(() => update());
    unsubscribe = next;
    update();
  } catch (error) {
    // A failed mount leaves nothing behind.
    for (const handle of [...controls, status]) {
      try { handle?.destroy(); } catch (cleanupError) { report(cleanupError); }
    }
    for (const strip of [...strips.values(), masterStrip]) strip?.destroy();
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
      for (const handle of [...controls, status]) {
        try { handle?.destroy(); } catch (error) { report(error); }
      }
      for (const strip of [...strips.values(), masterStrip]) strip?.destroy();
      strips.clear();
      ownStyle?.remove();
      element.remove();
    },
  };
}
