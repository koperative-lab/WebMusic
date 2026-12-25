// ParameterPad (DEC-105): a control of two parameters of a module beside it,
// as one point a person drags on a surface — the first parameter along it,
// the second up it. Like ParameterControl (DEC-100) and ParameterEnvelope
// (DEC-104) it is a view of those parameters, not values cabled to them:
// each range, unit, scale and label is its parameter's own, a write goes to
// the parameter, and a write made anywhere else is shown and sent on. It
// holds no value of its own.
//
// A pad may say what the two parameters are to each other, so that a
// presenter can draw it behind the point: with `response`, the first is a
// filter's cutoff and the second its resonance, and the surface shows the
// response of such a filter. Which response may follow a third parameter.
//
// Ownership: the control owns its ports and what it watches of the
// parameters, and releases them in `dispose()`. The parameter handles and
// the module that owns them are borrowed through the context's registry.

import type {GraphModuleOptions, ModuleOptionsJson} from './graph-module';
import {floatAtom, intMessage, message, numberOf, type JsonValue, type Message} from './message';
import {ControlModule} from './module-control';
import {ParameterAhead} from './parameter-ahead';
import {watchParameter, type WatchedAxis, type WatchedParameter} from './parameter-watch';

/** The filter responses a pad can be told it shows. */
export const PAD_RESPONSES = Object.freeze(['lowpass', 'bandpass', 'highpass', 'notch'] as const);
/** One of `PAD_RESPONSES`: the filter response a pad draws, `lowpass`, `bandpass`, `highpass` or `notch`. */
export type PadResponse = typeof PAD_RESPONSES[number];

/** Options of `ParameterPad`: the module and the two parameters the pad moves, and the response it draws. */
export interface ParameterPadOptions extends GraphModuleOptions {
  /** The module whose parameters this shows: a module ID in the control's own context. Without one the control is disabled. */
  readonly module?: string;
  /** The parameter along the pad, by its ID on that module. */
  readonly x?: string;
  /** The parameter up the pad. */
  readonly y?: string;
  /** What the pad is of: with it, `x` is the cutoff of a filter of that response and `y` its resonance, for a presenter to draw. */
  readonly response?: PadResponse;
  /** A parameter of the same module that chooses the response: its whole value counts `responses`. */
  readonly type?: string;
  /** The responses `type` chooses among, in the order its values count them. By default low, band and high. */
  readonly responses?: readonly PadResponse[];
}

const id = (label: string, value: unknown): string => {
  if (value === undefined) return '';
  if (typeof value !== 'string') throw new TypeError(`A parameter pad's ${label} is an ID.`);
  return value;
};
const isResponse = (value: unknown): value is PadResponse => (PAD_RESPONSES as readonly unknown[]).includes(value);

/** One point on a surface that shows and sets two parameters of a module in the same context. Needs a context. */
export class ParameterPad extends ControlModule {
  static readonly type = 'webmusic.parameter-pad';
  readonly kind = 'pad';
  /** The target module's ID; empty when none was named. */
  readonly module: string;
  /** The parameter each direction names on that module; `type` is empty when none chooses the response. */
  readonly parameters: Readonly<{x: string; y: string; type: string}>;
  readonly response: PadResponse | undefined;
  readonly responses: readonly PadResponse[];
  /** It holds no value: what drives it drives its parameters. */
  override get ofParameter(): boolean { return true; }
  readonly inputs = {value: this.input('value', 'two numbers set the first and the second parameter; x or y and a number set that one; press 1 or 0; set, bang', value => this.receive(value))};
  readonly outputs = {
    value: this.output('value', 'the two values as a list, on every change'),
    press: this.output('press', '1 when the pad is pressed, 0 when it is let go'),
  };
  #pressed = false;
  readonly #x: WatchedParameter;
  readonly #y: WatchedParameter;
  readonly #type?: WatchedParameter;
  readonly #ahead = new ParameterAhead((time, action) => this.later(time, action));
  /** Above zero while both are written as one: what is sent is sent once. */
  #writing = 0;
  #pending = false;
  #silent = false;
  #time?: number;

  constructor(options: ParameterPadOptions = {}) {
    super(ParameterPad.type, options);
    this.module = id('module', options.module);
    if (options.response !== undefined && !isResponse(options.response)) throw new TypeError(`A pad's response is one of ${PAD_RESPONSES.join(', ')}.`);
    if (options.responses !== undefined && !(Array.isArray(options.responses) && options.responses.length > 0 && options.responses.every(isResponse))) {
      throw new TypeError(`A pad's responses are a list of ${PAD_RESPONSES.join(', ')}.`);
    }
    this.response = options.response;
    this.responses = Object.freeze([...(options.responses ?? ['lowpass', 'bandpass', 'highpass'])]) as readonly PadResponse[];
    this.parameters = Object.freeze({x: id('x', options.x), y: id('y', options.y), type: id('type', options.type)});
    const watch = (parameter: string) => watchParameter(this.context, {module: this.module, parameter}, this, base => this.#observed(base));
    this.#x = watch(this.parameters.x);
    this.#y = watch(this.parameters.y);
    if (this.parameters.type) this.#type = watchParameter(this.context, {module: this.module, parameter: this.parameters.type}, this, () => { if (!this.disposed) this.changed(); });
  }

  /** The two base values; undefined while either parameter is not there. */
  get value(): Readonly<{x: number; y: number}> | undefined {
    const x = this.#x.handle, y = this.#y.handle;
    return x && y ? {x: x.snapshot.baseValue, y: y.snapshot.baseValue} : undefined;
  }

  /**
   * Set either or both, each moved into its parameter's legal range, and
   * send the pair once; `silent` sets them without sending. With a `time`
   * ahead on the module's clock the parameters take them then, and the pair is
   * sent at once and carries the time. Returns false when a parameter is not
   * there or refuses its write.
   */
  set(value: Readonly<{x?: number; y?: number}>, options: {silent?: boolean; time?: number} = {}): boolean {
    const now = this.value;
    if (!now) return false;
    const expected = this.#ahead.expected([now.x, now.y]);
    const next = [this.#x, this.#y].map((parameter, index) => {
      const given = index ? value.y : value.x, {range} = parameter.handle!.descriptor;
      return given !== undefined && Number.isFinite(given) ? Math.min(range.max, Math.max(range.min, given)) : expected[index]!;
    });
    if (this.#ahead.set(options.time, [now.x, now.y], next, () => { this.set(value, {silent: true}); }, options.silent ? undefined : () => this.#sendPair(next[0]!, next[1]!, options.time))) return true;
    this.#silent = options.silent === true;
    this.#time = options.time;
    this.#writing += 1;
    let written = true;
    try {
      if (value.x !== undefined) written = this.#x.write(value.x) && written;
      if (value.y !== undefined) written = this.#y.write(value.y) && written;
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

  /** Whether a person holds the pad now (DEC-188). It is not saved. */
  get pressed(): boolean { return this.#pressed; }
  /** Say that the pad is pressed or let go; the same twice is sent once. */
  setPressed(on: boolean, time?: number): void {
    if (this.disposed || on === this.#pressed) return;
    this.#pressed = on;
    this.outputs.press.send(intMessage(on ? 1 : 0, time));
  }

  /** The response the pad shows now: the one `type` chooses, else the one it was given; undefined for a plain pad. */
  get shown(): PadResponse | undefined {
    const chosen = this.#type?.handle;
    if (chosen) return this.responses[Math.min(this.responses.length - 1, Math.max(0, Math.round(chosen.snapshot.baseValue - chosen.descriptor.range.min)))];
    return this.response;
  }

  /**
   * Each direction's `value` with its parameter's range, `unit`, `scale` and
   * `label`; under `modulation`, how far each can be carried, where a signal
   * moves it; the `response` it shows, if any; the `target` it names; and
   * `disabled` while either parameter is not there, when both stand at 0
   * over 0–1.
   */
  snapshot(): JsonValue {
    const target = {module: this.module, x: this.parameters.x, y: this.parameters.y, ...(this.parameters.type ? {type: this.parameters.type} : {})};
    const x = this.#x.axis(), y = this.#y.axis();
    const response = this.shown;
    if (!x || !y) {
      const none: WatchedAxis = {value: 0, min: 0, max: 1, unit: '', scale: 'linear', label: ''};
      return {x: {...none}, y: {...none}, disabled: true, target, ...(response ? {response} : {})};
    }
    const reachX = this.#x.reach(), reachY = this.#y.reach();
    return {x: {...x}, y: {...y}, disabled: false, target, ...(response ? {response} : {}),
      ...(reachX || reachY ? {modulation: {...(reachX ? {x: reachX} : {}), ...(reachY ? {y: reachY} : {})}} : {})};
  }

  /** Where the modulation has the two now (DEC-104): each direction that a signal moves, and nothing when none does. */
  override live(): JsonValue | undefined {
    const x = this.#x.live(), y = this.#y.live();
    if (x === undefined && y === undefined) return undefined;
    return {...(x !== undefined ? {x} : {}), ...(y !== undefined ? {y} : {})};
  }

  /** The target and what the pad shows. The values are the parameters' own and are saved with the module that owns them. */
  exportOptions(): ModuleOptionsJson {
    return {...(this.module ? {module: this.module} : {}), ...(this.parameters.x ? {x: this.parameters.x} : {}), ...(this.parameters.y ? {y: this.parameters.y} : {}),
      ...(this.response ? {response: this.response} : {}), ...(this.parameters.type ? {type: this.parameters.type, responses: [...this.responses]} : {})};
  }

  /**
   * Two numbers are the first and the second parameter, each in its own
   * unit; one sets the first. `x` or `y` with a number sets that one. `set`
   * before either writes without sending. `press 1` and `press 0` say that the
   * pad is held and let go. A bang sends the pair as it is.
   */
  protected receive(input: Message): void | false {
    if (input.selector === 'bang') { this.#send(input.time); return; }
    if (input.selector === 'press') { this.setPressed(numberOf({...input, selector: 'list'}) !== 0, input.time); return; }
    const silent = input.selector === 'set';
    const atoms = input.atoms;
    const named = input.selector === 'x' || input.selector === 'y' ? input.selector
      : silent && atoms[0]?.type === 'symbol' && (atoms[0].value === 'x' || atoms[0].value === 'y') ? atoms[0].value : undefined;
    const numbers = atoms.filter(atom => atom.type === 'int' || atom.type === 'float').map(atom => atom.value as number);
    if (!numbers.length) { const one = numberOf(input); if (one !== undefined) numbers.push(one); }
    if (!numbers.length) return false;
    if (named) { this.set({[named]: numbers[0]}, {silent, time: input.time}); return; }
    this.set({x: numbers[0], ...(numbers.length > 1 ? {y: numbers[1]} : {})}, {silent, time: input.time});
  }

  /** A graph that commits has prepared every module: bind a target that published its parameters without saying so. */
  protected override onActivate(): void { this.#x.resolve(); this.#y.resolve(); this.#type?.resolve(); }
  protected override onDispose(): void { this.#x.release(); this.#y.release(); this.#type?.release(); }

  #send(time?: number): void {
    const value = this.value;
    if (value) this.#sendPair(value.x, value.y, time);
  }
  #sendPair(x: number, y: number, time?: number): void { this.outputs.value.send(message('list', [floatAtom(x), floatAtom(y)], time)); }

  #observed(base: boolean): void {
    if (this.disposed) return;
    this.changed();
    if (!base) return;
    // Written here with the other, it is sent with it; written anywhere else, it is sent now.
    if (this.#writing > 0) { this.#pending = true; return; }
    this.#send();
  }
}
