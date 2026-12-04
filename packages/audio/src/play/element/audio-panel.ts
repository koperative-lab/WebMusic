// <audio-panel> — the parameters of an Audio player and its inserts (DEC-108).
//
// The panel finds a target as <audio-effect> does: `.moduleTarget`, then the
// `target` selector, then the nearest module scope's target, such as the
// <audio-player> it is nested in. It shows the target's own parameters and,
// for each insert in the target's chain, that insert's parameters, one
// captioned group each, as dials that write the exact handles: the panel
// keeps no copy of a value.
//
// The dials are UI Kit objects, laid out by internal/parameter-dials (DEC-124).
//
// Ownership: the panel owns its subscriptions and its dials. It borrows
// the target, its chain and every handle, and never builds or disposes one.

import type {ModuleHandle, ParamHandle} from '@webmusic/kernel/module';
import {observeModuleContext, observeModuleTarget} from '@webmusic/kernel/element';
import {mountAudioParameterDials, type AudioParameterDialsHandle, type AudioParameterItem} from './internal/parameter-dials';
import {parameterGroupsOf, watchParameterGroups, type ParameterGroup} from '../headless/parameter-groups';
import {WebMusicElement, upgradeProperties} from './internal/base';
import {AUDIO_PLAY_STYLE_CONTRACTS} from './internal/style-contracts';


export class AudioPanelElement extends WebMusicElement {
  /** What of this Element can be styled (DEC-101): the presenters it mounts, its own parts and tokens, and its style attributes. */
  static readonly styleContract = AUDIO_PLAY_STYLE_CONTRACTS['audio-panel'];
  static get observedAttributes(): string[] { return ['target']; }

  #explicit?: ModuleHandle | null;
  #target?: ModuleHandle;
  #resolution?: () => void;
  #unwatch?: () => void;
  #groups: readonly ParameterGroup[] = [];
  #rack?: AudioParameterDialsHandle;
  #listeners = new Set<() => void>();
  #generation = 0;

  /** An explicit target, which wins over the `target` selector and containment; `null` binds nothing. */
  set moduleTarget(target: ModuleHandle | null | undefined) {
    this.#explicit = target;
    if (this.isConnected) this.#bind();
  }
  get moduleTarget(): ModuleHandle | null | undefined { return this.#explicit; }

  /** The module whose parameters the panel shows now. */
  get target(): ModuleHandle | undefined { return this.#target; }

  /** The parameters shown, by group: the target's own first, then each insert in chain order. */
  get groups(): readonly {readonly label: string; readonly parameters: readonly string[]}[] {
    return this.#groups.map((group) => ({label: group.label, parameters: group.handles.map((handle) => handle.descriptor.id)}));
  }

  protected override onMount(): void {
    upgradeProperties(this, ['moduleTarget']);
    const root = this.shadowRoot ?? this.attachShadow({mode: 'open'});
    this.#rack = mountAudioParameterDials(root, {
      snapshot: () => ({parameters: this.#items()}),
      setValue: (id, value) => this.#handle(id)?.setBaseValue(value),
      subscribe: (notify) => { this.#listeners.add(notify); return () => { this.#listeners.delete(notify); }; },
    }, {emptyLabel: 'No parameters', onError: (error) => this.#report(error)});
    this.#bind();
  }

  protected override onUnmount(): void {
    this.#generation += 1;
    this.#resolution?.();
    this.#resolution = undefined;
    this.#stopWatching();
    this.#target = undefined;
    this.#groups = [];
    this.#rack?.destroy();
    this.#rack = undefined;
  }

  attributeChangedCallback(name: string): void {
    if (name === 'target' && this.isConnected && this.#explicit === undefined) this.#bind();
  }

  #bind(): void {
    const generation = ++this.#generation;
    this.#resolution?.();
    this.#resolution = undefined;
    const take = (target: ModuleHandle | undefined) => {
      if (generation !== this.#generation || !this.isConnected) return;
      this.#target = target;
      this.#refresh();
    };
    const keep = (release: () => void) => {
      if (generation === this.#generation && this.isConnected) this.#resolution = release;
      else release();
    };
    if (this.#explicit !== undefined) take(this.#explicit ?? undefined);
    else if (this.hasAttribute('target')) keep(observeModuleTarget(this, this.getAttribute('target') ?? '', take));
    else keep(observeModuleContext(this, (context) => take(context?.target)));
  }

  /** Read the groups again and watch what can change them: the target, its chain and each handle. */
  #refresh = (): void => {
    this.#stopWatching();
    this.#groups = parameterGroupsOf(this.#target);
    try {
      this.#unwatch = watchParameterGroups(this.#target, (regroup) => { if (regroup) this.#refresh(); else this.#notify(); });
    } catch (error) { this.#report(error); }
    this.#notify();
  };

  #stopWatching(): void {
    const unwatch = this.#unwatch;
    this.#unwatch = undefined;
    try { unwatch?.(); } catch (error) { this.#report(error); }
  }

  #items(): AudioParameterItem[] {
    return this.#groups.flatMap((group) => group.handles.map((handle) => {
      const {descriptor} = handle;
      const view = descriptor.displayRange ?? descriptor.range;
      return {
        id: `${group.key}\u0000${descriptor.id}`,
        label: descriptor.label ?? descriptor.id,
        value: handle.snapshot.baseValue,
        min: view.min,
        max: view.max,
        ...(descriptor.step !== undefined ? {step: descriptor.step} : {}),
        ...(descriptor.unit ? {unit: descriptor.unit} : {}),
        ...(descriptor.choices ? {options: descriptor.choices} : {}),
        group: group.label,
      };
    }));
  }

  #handle(id: string): ParamHandle | undefined {
    const [key, parameter] = id.split('\u0000');
    return this.#groups.find((group) => group.key === key)?.handles.find((handle) => handle.descriptor.id === parameter);
  }

  #notify(): void {
    for (const listener of [...this.#listeners]) { try { listener(); } catch (error) { this.#report(error); } }
  }

  #report(error: unknown): void {
    this.dispatchEvent(new CustomEvent('webaudio:error', {detail: error, bubbles: true, composed: true}));
  }
}

/** Register <audio-panel> (or a custom tag). Idempotent and SSR-safe. */
export function defineAudioPanelElement(tag = 'audio-panel'): void {
  if (typeof customElements !== 'undefined' && !customElements.get(tag)) customElements.define(tag, AudioPanelElement);
}
