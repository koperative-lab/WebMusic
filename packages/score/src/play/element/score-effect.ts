import {Effect} from '../headless/effects';
import type {EffectInstance, InsertChain} from '@webmusic/kernel/effect';
import type {ModuleHandle, ParamDescriptor} from '@webmusic/kernel/module';
import {notifyModuleChange, observeModuleContext, observeModuleTarget} from '@webmusic/kernel/element';
import {WebMusicElement, upgradeProperties} from './internal/base';
import {PARAM_RANGE, PARAM_UNIT} from './internal/effect-params';
import {SCORE_PLAY_STYLE_CONTRACTS} from './internal/style-contracts';

let declarationSequence = 0;

/** A nonvisual declaration of one insert, owned by its target's live chain. */
export class ScoreEffectElement extends WebMusicElement {
  /** What of this Element can be styled (DEC-101): the presenters it mounts, its own parts and tokens, and its style attributes. */
  static readonly styleContract = SCORE_PLAY_STYLE_CONTRACTS['score-effect'];
  static get observedAttributes(): string[] {
    return [...EFFECT_ATTRIBUTES, 'target'];
  }

  /** Stable runtime identity; changing a DOM id never transfers an instance. */
  readonly slotId = `score-effect-${++declarationSequence}`;
  private explicitEffect?: Effect;
  private recipe?: Effect;
  private explicitModuleTarget?: ModuleHandle | null;
  private target?: ModuleHandle;
  private chain?: InsertChain;
  private instance?: EffectInstance;
  /** The realized insert, with the label a panel titles it by. */
  private instanceModule?: ModuleHandle & {readonly label?: string};
  private resolutionRelease?: () => void;
  private targetRelease?: () => void;
  private chainRelease?: () => void;
  private generation = 0;
  private reconciling = false;
  private configurationRevision = 0;
  private bindingGeneration = 0;
  private readonly listeners = new Set<() => void>();

  /** Custom recipe, overriding the built-in `type` and numeric attributes. */
  set effect(effect: Effect | undefined) {
    this.configurationRevision += 1;
    this.explicitEffect = effect;
    this.recipe = undefined;
    if (this.isConnected) this.reconcile();
  }
  get effect(): Effect | undefined { return this.explicitEffect; }

  /** Object target takes precedence over the `target` selector and context. */
  set moduleTarget(target: ModuleHandle | null | undefined) {
    this.configurationRevision += 1;
    this.explicitModuleTarget = target;
    if (this.isConnected) this.bind();
  }
  get moduleTarget(): ModuleHandle | null | undefined { return this.explicitModuleTarget; }

  /** Panels borrow this exact realized instance; no second effect is built. */
  get module(): ModuleHandle | undefined { return this.instanceModule; }

  protected override onMount(): void {
    this.generation += 1;
    this.style.setProperty('display', 'none');
    upgradeProperties(this, ['effect', 'moduleTarget']);
    this.bind();
  }

  protected override onUnmount(): void {
    const generation = ++this.generation;
    try { this.releaseResolution(); } catch (error) { this.reportError(error); }
    // Synchronous layout moves retain their slot/instance/order. A real
    // removal releases this declaration alone at the next microtask.
    queueMicrotask(() => {
      if (this.isConnected || generation !== this.generation) return;
      try { this.detachChain(); } catch (error) { this.reportError(error); }
    });
  }

  attributeChangedCallback(name: string): void {
    this.configurationRevision += 1;
    if (name === 'target') {
      if (this.isConnected) this.bind();
      return;
    }
    this.recipe = undefined;
    if (this.isConnected) this.reconcile();
  }

  private releaseResolution(): void {
    this.bindingGeneration += 1;
    const releases = [this.resolutionRelease, this.targetRelease];
    this.resolutionRelease = this.targetRelease = undefined;
    this.target = undefined;
    let failure: unknown;
    for (const release of releases) {
      try { release?.(); } catch (error) { failure ??= error; }
    }
    if (failure !== undefined) throw failure;
  }

  private bind(): void {
    this.releaseResolution();
    const generation = this.bindingGeneration;
    const bind = (target: ModuleHandle | undefined): void => {
      if (generation !== this.bindingGeneration || !this.isConnected) return;
      this.targetRelease?.();
      this.targetRelease = undefined;
      this.target = target;
      if (target?.subscribe) {
        const release = target.subscribe(() => {
          if (generation === this.bindingGeneration && target === this.target) this.reconcile();
        });
        if (generation === this.bindingGeneration && target === this.target) this.targetRelease = release;
        else release();
      }
      this.reconcile();
    };
    const ownResolution = (release: () => void): void => {
      if (generation === this.bindingGeneration && this.isConnected) this.resolutionRelease = release;
      else release();
    };
    if (this.explicitModuleTarget !== undefined) bind(this.explicitModuleTarget ?? undefined);
    else if (this.hasAttribute('target')) {
      ownResolution(observeModuleTarget(this, this.getAttribute('target') ?? '', bind));
    } else {
      ownResolution(observeModuleContext(this, (context) => bind(this.channelTarget(context?.target))));
    }
  }

  /**
   * Inside a Rack part, or with `slot="channel"` there, the effect belongs to
   * that part's post-fader channel inserts rather than the desk master
   * (DEC-068). `slot="master"` keeps the desk master.
   */
  private channelTarget(target: ModuleHandle | undefined): ModuleHandle | undefined {
    const desk = target as (ModuleHandle & {channelInserts?(id: string): InsertChain | undefined}) | undefined;
    const part = this.parentElement as (Element & {module?: ModuleHandle; rackPartDeclaration?: unknown}) | null;
    if (!desk?.channelInserts || this.getAttribute('slot') === 'master' || !part || typeof part.rackPartDeclaration !== 'function') return target;
    return {
      id: `${desk.id}:channel`,
      get inserts() { const id = part.module?.id; return id ? desk.channelInserts!(id) : undefined; },
      subscribe: (listener) => desk.subscribe?.(listener) ?? (() => {}),
    };
  }

  private reconcile(): void {
    if (!this.isConnected || this.reconciling) return;
    this.reconciling = true;
    const revision = this.configurationRevision;
    const generation = this.bindingGeneration;
    try {
      const next = this.target?.inserts;
      if (next !== this.chain || next?.disposed) this.detachChain();
      if (!next || next.disposed) return;
      const recipe = this.recipe ?? this.explicitEffect ?? declaredEffect(this);
      const existing = next.instances.find((instance) => instance.slotId === this.slotId);
      if (existing?.recipe !== recipe) {
        next.setSlot({id: this.slotId, recipe, parameterDescriptors: this.explicitEffect ? undefined : effectParameterDescriptors(this)});
      }
      if (!this.isConnected || generation !== this.bindingGeneration || next !== this.target?.inserts) {
        if (!next.disposed) next.removeSlot(this.slotId);
        if (this.isConnected) queueMicrotask(() => this.reconcile());
        return;
      }
      this.recipe = recipe;
      if (this.chain !== next) {
        this.chain = next;
        this.chainRelease = next.subscribe(() => this.publishInstance());
      }
      this.publishInstance();
    } catch (error) {
      this.reportError(error);
    } finally {
      this.reconciling = false;
      if (this.isConnected && revision !== this.configurationRevision) queueMicrotask(() => this.reconcile());
    }
  }

  private publishInstance(): void {
    const instance = this.chain?.disposed ? undefined : this.chain?.instances.find((entry) => entry.slotId === this.slotId);
    if (instance === this.instance) return;
    this.instance = instance;
    this.instanceModule = instance ? {
      id: instance.id,
      // What the insert is, for a panel that titles it (`filter`, `reverb`, ...).
      label: (instance.recipe as {label?: string}).label ?? this.getAttribute('type') ?? 'gain',
      params: instance.params,
      subscribe: (notify) => {
        this.listeners.add(notify);
        return () => { this.listeners.delete(notify); };
      },
    } : undefined;
    for (const listener of [...this.listeners]) {
      if (!this.listeners.has(listener)) continue;
      try { listener(); } catch (error) { this.reportError(error); }
    }
    notifyModuleChange(this);
  }

  private reportError(error: unknown): void {
    this.dispatchEvent(new CustomEvent('webscore:error', {
      detail: {operation: 'score-effect', error}, bubbles: true, composed: true,
    }));
  }

  private detachChain(): void {
    const chain = this.chain;
    this.chain = undefined;
    this.chainRelease?.();
    this.chainRelease = undefined;
    try {
      if (chain && !chain.disposed) chain.removeSlot(this.slotId);
    } finally {
      this.publishInstance();
    }
  }
}

/**
 * The `type` values `<score-effect>` accepts, in the order a list shows them
 * (DEC-094). A host that offers a choice of effects reads them here.
 */
export const SCORE_EFFECT_TYPES = Object.freeze(['gain', 'panner', 'filter', 'delay', 'reverb', 'compressor', 'limiter', 'tremolo', 'chorus', 'distortion', 'bitcrusher'] as const);
export type ScoreEffectType = typeof SCORE_EFFECT_TYPES[number];

const EFFECT_ATTRIBUTES = [
  'type', 'gain', 'pan', 'frequency', 'q', 'filter-type', 'time', 'feedback',
  'wet', 'dry', 'seconds', 'decay', 'threshold', 'ratio', 'knee', 'attack',
  'release', 'depth', 'amount', 'bits', 'drive',
] as const;

function effectParameterDescriptors(host: Element): Readonly<Record<string, Partial<Omit<ParamDescriptor, 'id'>>>> {
  const descriptors: Record<string, Partial<Omit<ParamDescriptor, 'id'>>> = {};
  for (const [name, [min, max, step]] of Object.entries(PARAM_RANGE)) {
    const attribute = name === 'Q' ? 'q' : name === 'rate' ? 'frequency' : name;
    const raw = host.getAttribute(attribute);
    const value = raw === null ? undefined : Number(raw);
    descriptors[name] = {
      label: name,
      unit: PARAM_UNIT[name] ?? (name === 'time' ? 's' : name === 'pan' ? 'pan' : 'ratio'),
      range: {min: value === undefined ? min : Math.min(min, value), max: value === undefined ? max : Math.max(max, value)},
      step,
      ...(name === 'rate' ? {defaultValue: value ?? (host.getAttribute('type') === 'chorus' ? 0.8 : 5)} : {}),
    };
  }
  return descriptors;
}

/** Attribute recipes stay lazy: declaration/discovery never creates audio. */
function declaredEffect(host: Element): Effect {
  const number = (name: string): number | undefined => {
    const raw = host.getAttribute(name);
    if (raw === null) return undefined;
    const value = Number(raw);
    if (!raw.trim() || !Number.isFinite(value)) {
      throw new TypeError(`score-effect ${name} must be a finite number.`);
    }
    return value;
  };
  const type = host.getAttribute('type') ?? 'gain';
  const effect = recipeFor(type, host, number);
  // Controls title the insert by what it is.
  effect.label = type;
  return effect;
}

function recipeFor(type: string, host: Element, number: (name: string) => number | undefined): Effect {
  switch (type) {
    case 'gain': return Effect.gain(number('gain'));
    case 'panner': return Effect.panner(number('pan'));
    case 'filter': {
      const type = host.getAttribute('filter-type') ?? 'lowpass';
      if (!['lowpass', 'highpass', 'bandpass', 'lowshelf', 'highshelf', 'peaking', 'notch', 'allpass'].includes(type)) {
        throw new TypeError(`Unknown score-effect filter-type: ${type}`);
      }
      return Effect.filter({type: type as BiquadFilterType, frequency: number('frequency'), Q: number('q'), gain: number('gain')});
    }
    case 'delay': return Effect.delay({delaySeconds: number('time'), feedback: number('feedback'), wet: number('wet'), dry: number('dry')});
    case 'reverb': return Effect.reverb({seconds: number('seconds'), decay: number('decay'), wet: number('wet'), dry: number('dry')});
    case 'compressor': return Effect.compressor({threshold: number('threshold'), ratio: number('ratio'), knee: number('knee'), attack: number('attack'), release: number('release')});
    case 'limiter': return Effect.limiter({threshold: number('threshold'), release: number('release')});
    case 'tremolo': return Effect.tremolo({frequency: number('frequency'), depth: number('depth')});
    case 'chorus': return Effect.chorus({delaySeconds: number('time'), frequency: number('frequency'), depth: number('depth'), wet: number('wet')});
    case 'distortion': return Effect.distortion({amount: number('amount'), drive: number('drive'), wet: number('wet'), dry: number('dry')});
    case 'bitcrusher': return Effect.bitcrusher({bits: number('bits'), wet: number('wet'), dry: number('dry')});
    default: throw new TypeError(`Unknown score-effect type: ${host.getAttribute('type')}`);
  }
}

export function defineScoreEffectElement(tag = 'score-effect'): void {
  if (typeof customElements !== 'undefined' && !customElements.get(tag)) {
    customElements.define(tag, ScoreEffectElement);
  }
}
