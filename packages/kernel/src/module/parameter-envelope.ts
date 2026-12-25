// ParameterEnvelope (DEC-104): a control of the four parameters that shape an
// envelope on a module beside it — attack, decay, sustain and release — as
// one curve a person drags. Like ParameterControl (DEC-100) it is a view of
// those parameters, not values cabled to them: each range, unit and label is
// its parameter's own, a write goes to the parameter, and a write made
// anywhere else — a dial of the same parameter, a preset, a cord — is shown
// and sent on. It holds no value of its own.
//
// Ownership: the control owns its ports and its subscriptions to the
// registry, the target module and the four parameters, and releases them in
// `dispose()`. The parameter handles and the module that owns them are
// borrowed through the context's registry and never disposed here.

import type {GraphModuleOptions, ModuleOptionsJson} from './graph-module';
import {floatAtom, message, numberOf, type JsonValue, type Message} from './message';
import {ControlModule} from './module-control';
import {ParameterAhead} from './parameter-ahead';
import {followParameter, type ParameterFollower} from './parameter-follow';
import type {ParamHandle, ParamSnapshot} from './parameter';

/** The stages of the envelope, in the order a list names them. */
export const ENVELOPE_STAGES = Object.freeze(['attack', 'decay', 'sustain', 'release'] as const);
/** One of `ENVELOPE_STAGES`: `attack`, `decay`, `sustain` or `release`. */
export type EnvelopeStage = typeof ENVELOPE_STAGES[number];

/** Options of `ParameterEnvelope`: the module whose envelope it shows, and the parameter of each stage. */
export interface ParameterEnvelopeOptions extends GraphModuleOptions {
  /** The module whose envelope this shows: a module ID in the control's own context. Without one the control is disabled. */
  readonly module?: string;
  /** The parameter's ID on that module for each stage; by default the stage's own name. */
  readonly attack?: string;
  readonly decay?: string;
  readonly sustain?: string;
  readonly release?: string;
}

const name = (label: string, value: unknown, fallback: string): string => {
  if (value === undefined) return fallback;
  if (typeof value !== 'string' || !value) throw new TypeError(`A parameter envelope's ${label} is an ID.`);
  return value;
};

/** An envelope curve that shows and sets the attack, decay, sustain and release parameters of a module in the same context. Needs a context. */
export class ParameterEnvelope extends ControlModule {
  static readonly type = 'webmusic.parameter-envelope';
  readonly kind = 'envelope';
  /** The target module's ID; empty when none was named. */
  readonly module: string;
  /** The parameter each stage names on that module. */
  readonly parameters: Readonly<Record<EnvelopeStage, string>>;
  readonly inputs = {value: this.input('value', 'four numbers set attack, decay, sustain and release; a stage\'s name and a number set that one; set, bang', value => this.receive(value))};
  readonly outputs = {value: this.output('value', 'attack, decay, sustain and release as a list, on every change')};
  readonly #targets: Record<EnvelopeStage, ParameterFollower>;
  readonly #revisions: Record<EnvelopeStage, number> = {attack: -1, decay: -1, sustain: -1, release: -1};
  readonly #releases: Partial<Record<EnvelopeStage, () => void>> = {};
  readonly #ahead = new ParameterAhead((time, action) => this.later(time, action));
  /** Above zero while several stages are written as one: what is sent is sent once, when they all are. */
  #writing = 0;
  #pending = false;
  #silent = false;
  #time?: number;

  constructor(options: ParameterEnvelopeOptions = {}) {
    super(ParameterEnvelope.type, options);
    this.module = options.module === undefined ? '' : name('module', options.module, '');
    this.parameters = Object.freeze({
      attack: name('attack', options.attack, 'attack'), decay: name('decay', options.decay, 'decay'),
      sustain: name('sustain', options.sustain, 'sustain'), release: name('release', options.release, 'release'),
    });
    const follow = (stage: EnvelopeStage) => followParameter(this.context, {module: this.module, parameter: this.parameters[stage]}, this, handle => {
      this.#releases[stage]?.();
      this.#revisions[stage] = handle?.snapshot.baseRevision ?? -1;
      this.#releases[stage] = handle?.subscribe(snapshot => this.#observed(stage, handle, snapshot));
      this.changed();
    });
    this.#targets = {attack: follow('attack'), decay: follow('decay'), sustain: follow('sustain'), release: follow('release')};
  }

  /** The parameter of one stage, borrowed; undefined while the target is not there. */
  handle(stage: EnvelopeStage): ParamHandle | undefined { return this.#targets[stage].handle; }

  /** The four base values; undefined while any of the four parameters is not there. */
  get envelope(): Readonly<Record<EnvelopeStage, number>> | undefined {
    const handles = this.#handles();
    return handles && {attack: handles.attack.snapshot.baseValue, decay: handles.decay.snapshot.baseValue, sustain: handles.sustain.snapshot.baseValue, release: handles.release.snapshot.baseValue};
  }

  /**
   * Set the stages named, each moved into its parameter's legal range, and
   * send the envelope once; `silent` sets them without sending. With a `time`
   * ahead on the module's clock the parameters take them then, and the envelope
   * is sent at once and carries the time. Returns false when the target is not
   * there or a parameter refuses its write; the stages written before it stay.
   */
  set(envelope: Partial<Readonly<Record<EnvelopeStage, number>>>, options: {silent?: boolean; time?: number} = {}): boolean {
    const handles = this.#handles();
    if (!handles) return false;
    const now = ENVELOPE_STAGES.map(stage => handles[stage].snapshot.baseValue), expected = this.#ahead.expected(now);
    const next = ENVELOPE_STAGES.map((stage, index) => {
      const value = envelope[stage], {min, max} = handles[stage].descriptor.range;
      return value !== undefined && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : expected[index]!;
    });
    if (this.#ahead.set(options.time, now, next, () => { this.set(envelope, {silent: true}); }, options.silent ? undefined : () => this.#sendStages(next, options.time))) return true;
    this.#silent = options.silent === true;
    this.#time = options.time;
    this.#writing += 1;
    let written = true;
    try {
      for (const stage of ENVELOPE_STAGES) {
        const value = envelope[stage];
        if (value === undefined) continue;
        if (!Number.isFinite(value)) { written = false; continue; }
        const {min, max} = handles[stage].descriptor.range;
        handles[stage].setBaseValue(Math.min(max, Math.max(min, value)));
      }
    } catch (error) { this.fail(error); written = false; }
    finally {
      this.#writing -= 1;
      const send = this.#pending && !this.#silent && this.#writing === 0;
      if (this.#writing === 0) this.#pending = false;
      const time = this.#time;
      this.#silent = false;
      this.#time = undefined;
      if (send) this.#send(time);
    }
    return written;
  }

  /**
   * The envelope's state: each stage's `value`, with its parameter's range,
   * `unit`, `scale` and `label` under `stages`; the `target` it names; and `disabled`
   * while any of the four parameters is not there, when every value is 0
   * over the range 0–1.
   */
  snapshot(): JsonValue {
    const target = {module: this.module, ...this.parameters};
    const handles = this.#handles();
    if (!handles) {
      const none = {value: 0, min: 0, max: 1, unit: '', scale: 'linear', label: ''};
      return {attack: 0, decay: 0, sustain: 0, release: 0, stages: {attack: none, decay: none, sustain: none, release: none}, disabled: true, target};
    }
    const stage = (handle: ParamHandle) => {
      const range = handle.descriptor.displayRange ?? handle.descriptor.range, value = handle.snapshot.baseValue;
      const min = Math.min(range.min, value), max = Math.max(range.max, value);
      return {value, min, max, unit: handle.descriptor.unit, scale: handle.descriptor.scale === 'logarithmic' && min > 0 ? 'logarithmic' : 'linear',
        label: handle.descriptor.label ?? handle.descriptor.id};
    };
    const stages = {attack: stage(handles.attack), decay: stage(handles.decay), sustain: stage(handles.sustain), release: stage(handles.release)};
    return {attack: stages.attack.value, decay: stages.decay.value, sustain: stages.sustain.value, release: stages.release.value, stages, disabled: false, target};
  }

  /** The target and the parameter of each stage that is not named for the stage. The values are the parameters' own and are saved with the module that owns them. */
  exportOptions(): ModuleOptionsJson {
    return {...(this.module ? {module: this.module} : {}),
      ...Object.fromEntries(ENVELOPE_STAGES.filter(stage => this.parameters[stage] !== stage).map(stage => [stage, this.parameters[stage]]))};
  }

  /**
   * Four numbers are attack, decay, sustain and release, in each
   * parameter's own unit; fewer set the first of them. A stage's name with a
   * number (`sustain 0.4`) sets that stage. `set` before either writes
   * without sending. A bang sends the envelope as it is.
   */
  protected receive(input: Message): void | false {
    if (input.selector === 'bang') { this.#send(input.time); return; }
    const silent = input.selector === 'set';
    const atoms = input.atoms;
    const named = ENVELOPE_STAGES.find(stage => stage === input.selector) ?? (silent && atoms[0]?.type === 'symbol' ? ENVELOPE_STAGES.find(stage => stage === atoms[0]!.value) : undefined);
    if (named) {
      const value = atoms.map(atom => atom.type === 'int' || atom.type === 'float' ? atom.value as number : undefined).find(item => item !== undefined);
      if (value === undefined) return false;
      this.set({[named]: value}, {silent, time: input.time});
      return;
    }
    const numbers = atoms.filter(atom => atom.type === 'int' || atom.type === 'float').map(atom => atom.value as number);
    if (!numbers.length) { const one = numberOf(input); if (one !== undefined) numbers.push(one); }
    if (!numbers.length) return false;
    this.set(Object.fromEntries(ENVELOPE_STAGES.slice(0, numbers.length).map((stage, index) => [stage, numbers[index]!])), {silent, time: input.time});
  }

  /** A graph that commits has prepared every module: bind a target that published its parameters without saying so. */
  protected override onActivate(): void { for (const stage of ENVELOPE_STAGES) this.#targets[stage].resolve(); }

  protected override onDispose(): void {
    for (const stage of ENVELOPE_STAGES) {
      this.#releases[stage]?.();
      delete this.#releases[stage];
      this.#targets[stage].release();
    }
  }

  #handles(): Record<EnvelopeStage, ParamHandle> | undefined {
    const found = {} as Record<EnvelopeStage, ParamHandle>;
    for (const stage of ENVELOPE_STAGES) {
      const handle = this.#targets[stage].handle;
      if (!handle || handle.snapshot.disposed) return undefined;
      found[stage] = handle;
    }
    return found;
  }

  #send(time?: number): void {
    const envelope = this.envelope;
    if (envelope) this.#sendStages(ENVELOPE_STAGES.map(stage => envelope[stage]), time);
  }
  #sendStages(values: readonly number[], time?: number): void { this.outputs.value.send(message('list', values.map(value => floatAtom(value)), time)); }

  #observed(stage: EnvelopeStage, handle: ParamHandle, snapshot: ParamSnapshot): void {
    if (this.disposed || handle !== this.#targets[stage].handle || snapshot.disposed) return;
    if (snapshot.baseRevision === this.#revisions[stage]) return;
    this.#revisions[stage] = snapshot.baseRevision;
    this.changed();
    // Written here with others, it is sent with them; written anywhere else, it is sent now.
    if (this.#writing > 0) { this.#pending = true; return; }
    this.#send();
  }
}
