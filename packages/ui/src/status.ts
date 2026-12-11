import {installStyle, zeroSpecificity} from './internal/style';
import {claimHost, createErrorSink} from './internal/lifecycle';
import {addClassNames, setParts, partTokens} from './internal/dom';
import {componentSurfaceCss} from './internal/surface';
const statusPart = partTokens('status');
/** What the status part says: that something is ready, loading, waiting, empty or has failed. */
export type StatusKind = 'ready' | 'loading' | 'waiting' | 'empty' | 'error';

/** Domain-neutral state for passive loading, waiting, empty, or failure feedback. */
export interface StatusState {
  kind: StatusKind;
  message?: string;
}

/** The binding `mountStatus` and `mountStatusOver` take: `snapshot()` and `subscribe()`. */
export interface StatusBinding {
  snapshot(): StatusState;
  subscribe?(notify: () => void): () => void;
}

/** Class names of your own for each node the status part draws, by part, added beside its own. */
export interface StatusClassNames {
  root?: string;
  indicator?: string;
  message?: string;
}

/**
 * Part names of your own for each node the status part draws, by part, added
 * to its `part` attribute beside the names its style contract declares.
 */
export interface StatusParts {
  root?: string;
  indicator?: string;
  message?: string;
}

/** Options of `mountStatus`: `classNames`, `parts`, `onError()` and `stylesheet`. */
export interface StatusOptions {
  classNames?: StatusClassNames;
  parts?: StatusParts;
  onError?: (error: unknown) => void;
  /** Install the exported stylesheet into the host. Defaults to true. */
  stylesheet?: boolean;
}

/** What `mountStatus` returns: `element`, `indicator`, `message`, `update()` and `destroy()`. */
export interface StatusHandle {
  element: HTMLElement;
  indicator: HTMLSpanElement;
  message: HTMLSpanElement;
  update(): void;
  destroy(): void;
}

type StatusHost = HTMLElement | ShadowRoot;

const mounted = new WeakMap<StatusHost, StatusHandle>();

/** The stylesheet of the status entry's objects, at zero specificity; a mount installs it unless its `stylesheet` option is false. */
export const statusStyle = /* @__PURE__ */ zeroSpecificity(String.raw`
:where(.wui-status) {
${componentSurfaceCss('status', {
  padding: 'var(--wm-status-padding, .6rem)',
  border: 'var(--wm-status-border, var(--wm-line-width, 1px) solid var(--wm-border, light-dark(#d8d8d8, #333)))',
  radius: 'var(--wm-status-radius, var(--wm-control-radius, 0))',
  background: 'var(--wm-status-background, var(--wm-surface, light-dark(#fff, #111)))',
})}
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  min-width: 0;
  min-height: var(--wm-status-height, 3rem);
  color: var(--wm-status-foreground, var(--wm-foreground-muted, light-dark(#777, #aaa)));
  font: 500 .8125rem/1.3 var(--wm-font-family, system-ui, sans-serif);
  text-align: center;
}
:where(.wui-status__message) { min-width: 0; max-width: 100%; overflow-wrap: anywhere; }
:where(.wui-status[hidden]) { display: none; }
:where(.wui-status__indicator) {
  box-sizing: border-box;
  display: grid;
  flex: 0 0 auto;
  grid-template-columns: repeat(2, 1fr);
  grid-template-rows: repeat(2, 1fr);
  gap: 20%;
  width: var(--wm-status-indicator-size, 1.25rem);
  height: var(--wm-status-indicator-size, 1.25rem);
  color: inherit;
}
:where(.wui-status__indicator[hidden]) { display: none; }
:where(.wui-status__indicator > span) { background: currentColor; }
:where(.wui-status[data-kind="loading"] .wui-status__indicator > span) {
  animation: wui-status-loading var(--wm-status-loading-duration, 1.2s) ease-in-out infinite;
}
:where(.wui-status[data-kind="loading"] .wui-status__indicator > span:nth-child(2)) {
  animation-delay: calc(var(--wm-status-loading-duration, 1.2s) * -.75);
}
:where(.wui-status[data-kind="loading"] .wui-status__indicator > span:nth-child(3)) {
  animation-delay: calc(var(--wm-status-loading-duration, 1.2s) * -.25);
}
:where(.wui-status[data-kind="loading"] .wui-status__indicator > span:nth-child(4)) {
  animation-delay: calc(var(--wm-status-loading-duration, 1.2s) * -.5);
}
:where(.wui-status[data-kind="waiting"] .wui-status__indicator) {
  border: var(--wm-line-width, 1px) solid currentColor;
  animation: wui-status-waiting var(--wm-status-waiting-duration, 2.4s) ease-in-out infinite;
}
:where(.wui-status[data-kind="waiting"] .wui-status__indicator > span) { visibility: hidden; }
/* Loading, waiting and empty carry no visible prose (Visual design → Type): the
   indicator or the empty surface is the visible state, the sentence is for
   assistive technology. An error keeps its one visible line. */
:where(
  .wui-status[data-kind="loading"] .wui-status__message,
  .wui-status[data-kind="waiting"] .wui-status__message,
  .wui-status[data-kind="empty"] .wui-status__message
) {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
  border: 0;
}
@keyframes wui-status-loading {
  0%, 60%, 100% { opacity: .22; }
  30% { opacity: .9; }
}
@keyframes wui-status-waiting {
  0%, 100% { opacity: .3; }
  50% { opacity: .75; }
}
:where(
  :is([data-motion="none"], [data-motion="stepped"]) .wui-status[data-kind="loading"] .wui-status__indicator > span,
  :is([data-motion="none"], [data-motion="stepped"]) .wui-status[data-kind="waiting"] .wui-status__indicator
) {
  animation: none;
  opacity: .65;
}
@media (prefers-reduced-motion: reduce) {
  :where(.wui-status[data-kind="loading"] .wui-status__indicator > span, .wui-status[data-kind="waiting"] .wui-status__indicator) {
    animation: none;
    opacity: .65;
  }
}
:where(.wui-status[data-kind="error"]) {
  border-style: solid;
  color: var(--wm-status-error, var(--wm-danger, light-dark(#b42318, #f97066)));
}
:where(.wui-status.wui-status--embedded) {
  min-height: 100%;
  height: 100%;
  padding: 0;
  border: 0;
  border-radius: 0;
  background: transparent;
}
`);

function defaultMessage(kind: StatusKind): string {
  if (kind === 'loading') return 'Loading…';
  if (kind === 'waiting') return 'Waiting for a source…';
  if (kind === 'empty') return 'Nothing to show.';
  if (kind === 'error') return 'Something went wrong.';
  return '';
}

/** Mount a passive, accessible status surface into caller-owned DOM. */
export function mountStatus(
  host: StatusHost,
  binding: StatusBinding,
  options: StatusOptions = {},
): StatusHandle {
  const document = host.ownerDocument;
  const style = installStyle(document, 'status', statusStyle, options.stylesheet);

  const root = document.createElement('div');
  root.className = 'wui-status';
  addClassNames(root, options.classNames?.root);
  setParts(root, statusPart('root'), options.parts?.root);

  const indicator = document.createElement('span');
  indicator.className = 'wui-status__indicator';
  indicator.hidden = true;
  indicator.setAttribute('aria-hidden', 'true');
  addClassNames(indicator, options.classNames?.indicator);
  setParts(indicator, statusPart('indicator'), options.parts?.indicator);
  for (let index = 0; index < 4; index++) {
    const dot = document.createElement('span');
    dot.setAttribute('part', 'status-dot');
    indicator.append(dot);
  }

  const message = document.createElement('span');
  message.className = 'wui-status__message';
  addClassNames(message, options.classNames?.message);
  setParts(message, statusPart('message'), options.parts?.message);
  root.append(indicator, message);

  let destroyed = false;
  let currentKind: StatusKind | undefined;
  let unsubscribe: (() => void) | undefined;

  const report = createErrorSink(options.onError);

  const update = (): void => {
    if (destroyed) return;
    try {
      const state = binding.snapshot();
      const kind: StatusKind =
        state.kind === 'loading' || state.kind === 'waiting' || state.kind === 'empty' || state.kind === 'error'
          ? state.kind
          : 'ready';
      if (kind !== currentKind) {
        currentKind = kind;
        root.dataset.kind = kind;
        root.hidden = kind === 'ready';
        indicator.hidden = kind !== 'loading' && kind !== 'waiting';
        if (kind === 'ready') {
          root.removeAttribute('role');
          root.removeAttribute('aria-live');
        } else {
          root.setAttribute('role', kind === 'error' ? 'alert' : 'status');
          root.setAttribute('aria-live', kind === 'error' ? 'assertive' : 'polite');
        }
        if (kind === 'loading') root.setAttribute('aria-busy', 'true');
        else root.removeAttribute('aria-busy');
      }
      const text = state.message ?? defaultMessage(kind);
      if (message.textContent !== text) message.textContent = text;
    } catch (error) {
      report(error);
    }
  };

  const handle: StatusHandle = {
    element: root,
    indicator,
    message,
    update,
    destroy(): void {
      if (destroyed) return;
      destroyed = true;
      try {
        unsubscribe?.();
      } catch (error) {
        report(error);
      }
      claim.release();
      root.remove();
      style?.remove();
    },
  };

  // Claim the host before destroying the previous surface: its cleanup may
  // mount a replacement, and that replacement must win.
  const claim = claimHost(mounted, host, handle);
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
  if (binding.subscribe) {
    try {
      unsubscribe = binding.subscribe(update);
    } catch (error) {
      report(error);
    }
  }
  return handle;
}

/** Options of `mountStatusOver`: those of `StatusOptions`, and `layerPart`. */
export interface StatusOverOptions extends StatusOptions {
  /** The layer's `part`; by default the kind the binding reports when it is mounted. */
  layerPart?: string;
}

/** What `mountStatusOver` returns: a `StatusHandle` with `layer`. */
export interface StatusOverHandle extends StatusHandle {
  /** The layer over the surface that holds the status. */
  readonly layer: HTMLElement;
}

/**
 * Put a status over a surface already drawn (DEC-082, DEC-094): a layer that
 * covers `host` — which must be its positioning context — takes no pointer
 * input and holds an embedded status, so what the surface shows stays in
 * view under it. The layer's `part` names the state. `destroy()` removes the
 * layer with its status. The Elements that show their empty surface while
 * they wait use this one helper.
 */
export function mountStatusOver(host: HTMLElement | ShadowRoot, binding: StatusBinding, options: StatusOverOptions = {}): StatusOverHandle {
  const document = host.ownerDocument;
  const layer = document.createElement('div');
  layer.setAttribute('part', `${options.layerPart ?? binding.snapshot().kind} status-layer`);
  layer.style.cssText = 'position: absolute; inset: 0; display: grid; pointer-events: none;';
  host.append(layer);
  const classNames = {...options.classNames, root: ['wui-status--embedded', options.classNames?.root].filter(Boolean).join(' ')};
  let status: StatusHandle;
  try { status = mountStatus(layer, binding, {...options, classNames}); }
  catch (error) { layer.remove(); throw error; }
  return {
    element: status.element, indicator: status.indicator, message: status.message, layer,
    update: () => status.update(),
    destroy: () => { status.destroy(); layer.remove(); },
  };
}
