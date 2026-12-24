// ============================================================================
// SSR-safe custom-element base + attribute helpers shared by every element
// module of Score, Audio and Bridge.
//
// `HTMLElement` does not exist in Node, so `class X extends HTMLElement` at
// module top level throws a ReferenceError the moment the module is imported
// server-side. Extending `HTMLElementBase` instead keeps the modules importable
// anywhere; the `define*` guards already prevent registration outside the
// browser, and the class is never instantiated without a DOM.
// ============================================================================

import {observeElementTarget, type ElementTargetState} from './element-target';

/** `HTMLElement` in a browser and an empty class elsewhere: the base every package Element extends, so its module imports in Node, workers and SSR. */
export const HTMLElementBase = (
  typeof HTMLElement !== "undefined" ? HTMLElement : (class {} as unknown)
) as typeof HTMLElement;

export {isTyping} from './typing';
export {
  provideModuleContext,
  requestModuleContext,
  observeModuleContext,
  getModuleContextState,
  hasModuleContextBoundary,
  notifyModuleContext,
  observeModuleTarget,
  observeModuleInput,
  observeCompanionInput,
  notifyModuleChange,
  observeElementModule,
  moduleOwner,
  type ModuleContextState,
  type ModuleInputState,
  type ObserveModuleInputOptions,
  type CompanionInput,
  type ObserveCompanionInputOptions,
} from './element-module';

/** Cleanup owned by one connected lifetime of a {@link WebMusicElement}. */
export type ElementCleanup = () => void;

interface ElementMountScope {
  generation: number;
  cleanups: ElementCleanup[];
}

/**
 * Minimal lifecycle base for WebMusic custom elements.
 *
 * It deliberately owns no Shadow DOM, UI profile, presenter, registration or
 * domain state. Subclasses mount those concerns in {@link onMount}, and either
 * return a cleanup or register several cleanups with {@link own}. Every
 * connection gets a fresh cleanup scope, so disconnect/reconnect is safe.
 */
export abstract class WebMusicElement extends HTMLElementBase {
  #mounted = false;
  #generation = 0;
  #cleanups: ElementCleanup[] = [];
  #mountScopes: ElementMountScope[] = [];

  /** Browser lifecycle entry point. Prefer overriding {@link onMount}. */
  connectedCallback(): void {
    if (this.#mounted) return;
    this.#mounted = true;
    const generation = ++this.#generation;
    const cleanups: ElementCleanup[] = [];
    const scope: ElementMountScope = { generation, cleanups };
    this.#cleanups = cleanups;
    this.#mountScopes.push(scope);

    try {
      const cleanup = this.onMount();
      if (cleanup !== undefined) {
        if (
          this.#mounted &&
          this.#generation === generation &&
          this.#cleanups === cleanups
        ) {
          cleanups.push(cleanup);
        } else {
          // onMount may synchronously disconnect/reconnect before returning.
          // Its returned cleanup belongs to that stale lifetime, never to the
          // newly connected one.
          // The surrounding catch reports a failed cleanup exactly once.
          cleanup();
        }
      }
    } catch (error) {
      const errors: unknown[] = [error];
      if (this.#generation === generation) {
        this.#mounted = false;
        this.#generation += 1;
        if (this.#cleanups === cleanups) this.#cleanups = [];
      }
      errors.push(...this.#drainCleanups(cleanups));
      this.#report(errors);
    } finally {
      const scopeIndex = this.#mountScopes.lastIndexOf(scope);
      if (scopeIndex >= 0) this.#mountScopes.splice(scopeIndex, 1);
    }
  }

  /** Browser lifecycle entry point. Prefer overriding {@link onUnmount}. */
  disconnectedCallback(): void {
    if (!this.#mounted) return;
    this.#mounted = false;
    this.#generation += 1;
    // Detach this lifetime's stack before invoking any user cleanup. A cleanup
    // may synchronously reconnect the element and register a fresh stack.
    const cleanups = this.#cleanups;
    this.#cleanups = [];

    const errors: unknown[] = [];
    try {
      this.onUnmount();
    } catch (error) {
      errors.push(error);
    }
    errors.push(...this.#drainCleanups(cleanups));
    this.#report(errors);
  }

  /** Mount UI and domain bindings for the current connected lifetime. */
  protected onMount(): ElementCleanup | void {}

  /** Run subclass-specific unmount work before owned cleanups are released. */
  protected onUnmount(): void {}

  /**
   * Own a cleanup for the current connected lifetime.
   *
   * Cleanups run once in reverse registration order. Registering outside an
   * active mount is rejected, preventing resources from silently leaking.
   */
  protected own<T extends ElementCleanup>(cleanup: T): T {
    const scope = this.#mountScopes[this.#mountScopes.length - 1];
    if (!scope && !this.#mounted) {
      throw new Error("WebMusicElement can only own cleanup while mounted");
    }
    if (typeof cleanup !== "function") {
      throw new TypeError("WebMusicElement cleanup must be a function");
    }
    if (scope) {
      if (
        this.#mounted &&
        this.#generation === scope.generation &&
        this.#cleanups === scope.cleanups
      ) {
        scope.cleanups.push(cleanup);
      } else {
        // A stale onMount can resume after it synchronously disconnected and a
        // nested connection installed a fresh cleanup scope. Release late
        // ownership immediately instead of attaching it to the new lifetime.
        cleanup();
      }
      return cleanup;
    }
    this.#cleanups.push(cleanup);
    return cleanup;
  }

  /**
   * Handle a mount, unmount or cleanup failure after rollback has completed.
   * Override to integrate an application's error reporting policy.
   */
  protected onLifecycleError(error: unknown): void {
    throw error;
  }

  #drainCleanups(cleanups: ElementCleanup[]): unknown[] {
    const errors: unknown[] = [];
    while (cleanups.length > 0) {
      const cleanup = cleanups.pop();
      try {
        cleanup?.();
      } catch (error) {
        errors.push(error);
      }
    }
    return errors;
  }

  #report(errors: readonly unknown[]): void {
    let reportingFailure: unknown;
    let reportingFailed = false;
    for (const error of errors) {
      try {
        this.onLifecycleError(error);
      } catch (failure) {
        if (!reportingFailed) {
          reportingFailed = true;
          reportingFailure = failure;
        }
      }
    }
    if (reportingFailed) throw reportingFailure;
  }
}

/**
 * Classic "lazy properties" upgrade fix: if a property was assigned on the
 * instance BEFORE the element was upgraded (e.g. `el.score = s` ran before
 * `customElements.define`), the plain own property shadows the class accessor.
 * Re-routing it through the (now installed) prototype setter makes the value
 * take effect. Call from `connectedCallback` for each public property.
 */
export function upgradeProperty(el: HTMLElement, prop: string): void {
  if (Object.prototype.hasOwnProperty.call(el, prop)) {
    const value = (el as unknown as Record<string, unknown>)[prop];
    delete (el as unknown as Record<string, unknown>)[prop];
    (el as unknown as Record<string, unknown>)[prop] = value;
  }
}

/** {@link upgradeProperty} for several properties at once. */
export function upgradeProperties(
  el: HTMLElement,
  props: readonly string[],
): void {
  for (const prop of props) upgradeProperty(el, prop);
}

/**
 * Read a numeric attribute with a fallback and optional clamping. Unlike
 * `Number(this.getAttribute(...))`, an absent, empty or non-numeric value
 * (e.g. `pixels-per-second="abc"` → NaN) falls back instead of poisoning
 * downstream maths (NaN widths, NaN lane heights, …).
 */
export function numAttr(
  el: Element,
  name: string,
  fallback: number,
  min?: number,
  max?: number,
): number {
  const raw = el.getAttribute(name);
  let value = raw == null || raw.trim() === "" ? fallback : Number(raw);
  if (!Number.isFinite(value)) value = fallback;
  if (min !== undefined) value = Math.max(min, value);
  if (max !== undefined) value = Math.min(max, value);
  return value;
}

/**
 * Read a tri-state boolean attribute: absent → `fallback`; present reads
 * `false` / `0` / `no` / `off` (any case) as false and anything else —
 * including the bare attribute — as true.
 */
export function boolAttr(el: Element, name: string, fallback = false): boolean {
  const raw = el.getAttribute(name);
  if (raw == null) return fallback;
  return !/^(false|0|no|off)$/i.test(raw.trim());
}

/**
 * Whether a player shows its transport (DEC-159): `auto` lets the player
 * decide — shown alone, hidden as an inherited leaf of another player's
 * Session — and `show` and `hide` decide for it.
 */
export type PlayerControls = 'auto' | 'show' | 'hide';
/** How much of the clock a player's transport shows: none, the elapsed time (`0:12`), or `0:12 / 3:40`. */
export type PlayerTimeControl = 'off' | 'simple' | 'full';
/** The volume control a player's transport carries: none, a horizontal fader, or a rotary knob. */
export type PlayerVolumeControl = 'off' | 'fader' | 'knob';

/**
 * Read a player's `controls` attribute as both families' players read it
 * (DEC-159): `show`; `hide`, or a false word (`false` / `0` / `no` / `off`);
 * anything else — absent, bare, `auto`, `true` — is `auto`.
 */
export function playerControlsAttr(el: Element, name = 'controls'): PlayerControls {
  const raw = el.getAttribute(name)?.trim().toLowerCase();
  if (raw === 'show') return 'show';
  return raw === 'hide' || (raw !== undefined && /^(false|0|no|off)$/.test(raw)) ? 'hide' : 'auto';
}

/**
 * Read a player's `time-control` attribute (DEC-159): `off`, `simple` or
 * `full`. Absent, or a word the player does not know, is the default `full`,
 * so a typo leaves the clock where it was.
 */
export function timeControlAttr(el: Element, name = 'time-control'): PlayerTimeControl {
  const raw = el.getAttribute(name)?.trim().toLowerCase();
  return raw === 'off' || raw === 'simple' ? raw : 'full';
}

/**
 * Read a player's `volume-control` attribute (DEC-159): `off`, `fader` or
 * `knob`. Absent, or a word the player does not know, is the default `off`.
 */
export function volumeControlAttr(el: Element, name = 'volume-control'): PlayerVolumeControl {
  const raw = el.getAttribute(name)?.trim().toLowerCase();
  return raw === 'fader' || raw === 'knob' ? raw : 'off';
}

/**
 * Interpret a size attribute as a CSS length: a bare number is pixels
 * (`width="640"` → `640px`), anything else passes through untouched
 * (`width="100%"`, `height="12rem"`). Empty / absent → `undefined`.
 */
export function cssSizeAttr(el: Element, name: string): string | undefined {
  const raw = el.getAttribute(name)?.trim();
  if (!raw) return undefined;
  return /^-?\d+(\.\d+)?$/.test(raw) ? `${raw}px` : raw;
}

/**
 * Register `ctor` at `tag`; a no-op outside the browser or where the tag is
 * taken. A browser takes a class under one tag only, so a class that has one
 * already is registered at a further tag as a subclass of itself: the same
 * Element at both, by `instanceof`, static members and behavior.
 */
export function defineOnce(tag: string, ctor: CustomElementConstructor): void {
  if (typeof customElements === "undefined" || customElements.get(tag)) return;
  try {
    customElements.define(tag, ctor);
  } catch (error) {
    // The tag is free, so this is the class: it has a tag, given here or by the page itself.
    if ((error as {name?: unknown} | null)?.name !== "NotSupportedError") throw error;
    const further = class extends ctor {};
    Object.defineProperty(further, "name", {value: ctor.name});
    customElements.define(tag, further);
  }
}

export {observeElementTarget, type ElementTargetState} from './element-target';
export {adoptHostRule} from './host-rule';
export {elementFitOf, fitElementHeight, type ElementFitOptions, type ElementHeightFit} from './host-fit';

/** A selected element may exist before its non-reflected source is available. */
export type ElementSourceState = ElementTargetState | 'unavailable';

/**
 * Options of `observeElementSource`: an explicit source, a selector to find one,
 * the property it is read from, and the test it must pass.
 */
export interface ElementSourceOptions<T> {
  /** An explicit value takes precedence. Only undefined enables selector lookup. */
  readonly source?: unknown;
  readonly selector?: string;
  readonly property: string;
  /** Domain validation belongs to the consumer; Kernel has no domain types. */
  readonly accepts: (value: unknown) => value is T;
}

/**
 * What `observeElementSource` resolved: its state and, when ready, the source and
 * the element it came from, or the error.
 */
export interface ElementSourceResolution<T> {
  readonly state: ElementSourceState;
  readonly source?: T;
  readonly target?: Element;
  readonly error?: unknown;
}

/**
 * Resolve an explicit source or a selected element's public object property.
 * Captures one configuration; dispose and rebind when that configuration changes.
 * Does not subscribe to, own, or dispose the borrowed domain source. Source
 * changes on the same target use the existing webmusic:sourcechange protocol.
 */
export function observeElementSource<T>(
  host: Element,
  options: ElementSourceOptions<T>,
  listener: (resolution: ElementSourceResolution<T>) => void,
): () => void {
  const read = (value: unknown, target?: Element): ElementSourceResolution<T> => {
    if (value === undefined) return {state: 'unavailable', target};
    try {
      return options.accepts(value)
        ? {state: 'ready', source: value, target}
        : {state: 'invalid', target, error: new TypeError(`Invalid ${options.property} source`)};
    } catch (error) { return {state: 'invalid', target, error}; }
  };
  if (options.source !== undefined) {
    listener(read(options.source));
    return () => {};
  }
  if (!options.selector) {
    listener({state: 'missing'});
    return () => {};
  }
  return observeElementTarget(host, options.selector, (target, state) => {
    if (!target || state !== 'ready') { listener({state, target}); return; }
    let resolution: ElementSourceResolution<T>;
    try { resolution = read((target as unknown as Record<string, unknown>)[options.property], target); }
    catch (error) { resolution = {state: 'invalid', target, error}; }
    listener(resolution);
  });
}

/** What a mixing desk's `solo` attribute says (DEC-161): whether its solo toggles are drawn, and which channel it solos. */
export interface MixerSolo {
  readonly shown: boolean;
  readonly channel: string | null;
}

/**
 * Read a mixing desk's `solo` attribute as both families' desks read it
 * (DEC-161): absent, bare or `true` draws the solo toggles and solos nothing;
 * a false word (`false` / `0` / `no` / `off`) removes them; any other value
 * names the channel to solo.
 */
export function mixerSoloAttr(el: Element, name = 'solo'): MixerSolo {
  const raw = el.getAttribute(name)?.trim();
  if (raw === undefined || raw === '' || raw.toLowerCase() === 'true') return {shown: true, channel: null};
  if (/^(false|0|no|off)$/i.test(raw)) return {shown: false, channel: null};
  return {shown: true, channel: raw};
}
