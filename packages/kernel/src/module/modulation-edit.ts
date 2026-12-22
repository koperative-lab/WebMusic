// Setting a modulation's depth on the control of what it moves (DEC-104).
//
// One source at a time may be chosen in a context: while it is, a control of
// a parameter that source modulates writes that modulation's depth where it
// would write the parameter's value. `ModulationEdit` is the switch that
// chooses a source; `ParameterControl` reads the choice.
//
// Ownership: the choice belongs to the registry the modules share and holds
// no module. A `ModulationEdit` owns its ports and its subscription, and
// takes its own choice back when it is disposed.

import type {ModuleContext} from './context';
import type {GraphModuleOptions, ModuleOptionsJson} from './graph-module';
import {intMessage, numberOf, type JsonValue, type Message} from './message';
import {ControlModule} from './module-control';

/** Which modulation source the controls of one context are setting the depth of, if any. */
export interface ModulationEditState {
  /** The chosen source module's ID; undefined while none is chosen. */
  readonly source: string | undefined;
  /** Choose a source, or none. Choosing another lets the first go. */
  choose(source: string | undefined): void;
  subscribe(listener: () => void): () => void;
}

const states = new WeakMap<object, ModulationEditState>();

/** The choice shared by the modules of `context`'s registry; undefined without a context. */
export function modulationEditOf(context: ModuleContext | undefined): ModulationEditState | undefined {
  const registry = context?.registry;
  if (!registry) return undefined;
  let state = states.get(registry);
  if (!state) {
    let source: string | undefined;
    const listeners = new Set<() => void>();
    state = Object.freeze({
      get source() { return source; },
      choose(next: string | undefined) {
        if (next !== undefined && (typeof next !== 'string' || !next)) throw new TypeError('A modulation source is a module ID.');
        if (next === source) return;
        source = next;
        for (const listener of [...listeners]) { try { listener(); } catch { /* One observer does not stop the others. */ } }
      },
      subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    });
    states.set(registry, state);
  }
  return state;
}

/** Options of `ModulationEdit`: the module whose modulations are set while it is on. */
export interface ModulationEditOptions extends GraphModuleOptions {
  /** The module whose modulations are set while this is on: a module ID in the switch's own context. Without one it is disabled. */
  readonly source?: string;
}

/**
 * A switch that chooses a modulation source (DEC-104). While it is on, a
 * control of a parameter that source modulates sets how far it is carried:
 * a drag on the dial moves the end of the modulation's reach and leaves the
 * value where it is. It is a mode of the interface and is not saved.
 */
export class ModulationEdit extends ControlModule {
  static readonly type = 'webmusic.modulation-edit';
  readonly kind = 'toggle';
  /** The source module's ID; empty when none was named. */
  readonly source: string;
  readonly inputs = {value: this.input('value', 'a number above zero turns it on, zero off; a bang flips it', value => this.receive(value))};
  readonly outputs = {value: this.output('value', '1 when it is turned on, 0 when off')};
  readonly #state?: ModulationEditState;
  readonly #release?: () => void;
  #on = false;

  constructor(options: ModulationEditOptions = {}) {
    super(ModulationEdit.type, options);
    if (options.source !== undefined && (typeof options.source !== 'string' || !options.source)) throw new TypeError('A modulation switch\'s source is an ID.');
    this.source = options.source ?? '';
    this.#state = modulationEditOf(this.context);
    this.#on = !!this.source && this.#state?.source === this.source;
    // Another switch that takes the choice turns this one off.
    this.#release = this.#state?.subscribe(() => {
      const on = !!this.source && this.#state?.source === this.source;
      if (on === this.#on) return;
      this.#on = on;
      this.changed();
      this.outputs.value.send(intMessage(on ? 1 : 0));
    });
  }

  /** Whether this switch's source is the one being set. */
  get on(): boolean { return this.#on; }

  /** Turn it on or off. Returns false without a source or a context. */
  set(on: boolean): boolean {
    if (!this.source || !this.#state) return false;
    if (on) this.#state.choose(this.source);
    else if (this.#state.source === this.source) this.#state.choose(undefined);
    return true;
  }

  /** `on`, the `source` it names, and `disabled` without one. */
  snapshot(): JsonValue { return {on: this.#on, source: this.source, disabled: !this.source || !this.#state}; }

  /** The source. Whether it is on is not saved: a component opens with every control setting its own value. */
  exportOptions(): ModuleOptionsJson { return this.source ? {source: this.source} : {}; }

  protected receive(input: Message): void | false {
    if (input.selector === 'bang') { this.set(!this.#on); return; }
    const number = numberOf(input);
    if (number === undefined) return false;
    this.set(number > 0);
  }

  protected override onDispose(): void {
    this.#release?.();
    if (this.source && this.#state?.source === this.source) this.#state.choose(undefined);
  }
}
