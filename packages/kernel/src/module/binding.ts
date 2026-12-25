// Parameter bindings (DEC-100): what drives a parameter from outside a cord —
// a control device, another parameter, a module's message output, or an
// expression over those — kept as project data and applied wherever the
// project runs, so a component that is exported behaves as it did in its
// editor. `ParameterBindings` is pure: it borrows parameters and message
// outputs through its host, is handed device events, and writes base values.
//
// A control signal summed into a parameter on the audio thread is a project's
// `modulations` record, not a binding: a binding sets a base value at the
// time of the event that caused it.
//
// Ownership: the registry owns its subscriptions to source parameters and
// message outputs and releases them in `dispose()` and whenever a source is
// another object. Parameters, ports and modules are borrowed.

import {compileExpr, type CompiledExpr} from '../message/expr';
import {controlFraction, sourceMatches, type ControlEvent} from './mapping';
import {numberOf, type Message, type MessageOutputPort} from './message';
import type {ParamDescriptor, ParamHandle} from './parameter';
import {same} from './project-merge';
import type {ProjectBindingInput, ProjectBindingRecord, ProjectEndpoint, ProjectMappingSource, ProjectParamEndpoint} from './project-types';

/**
 * What `ParameterBindings` reads from its host: the live parameter, message output
 * and message input of an endpoint, while they are there.
 */
export interface ParameterBindingHost {
  /** The live parameter of an endpoint; undefined while it is not there. */
  parameter(endpoint: ProjectParamEndpoint): ParamHandle | undefined;
  /** The live message output of an endpoint; undefined while it is not there. */
  output(endpoint: ProjectEndpoint): MessageOutputPort | undefined;
  /** Do `action` when a message's time comes; returns what takes it back, or undefined to have it done now. Without it a message is applied when it arrives. */
  later?(time: number, action: () => void): (() => void) | undefined;
  /** A write a parameter refused, or an expression that failed. The binding stays. */
  onError?(error: unknown, binding: ProjectBindingRecord): void;
}

/** Whether a binding is applied now. */
export interface ParameterBindingState {
  readonly id: string;
  /** `bound`: its target and every source are there. `unresolved`: one is not, or its expression does not compile. `disabled`: switched off. */
  readonly status: 'bound' | 'unresolved' | 'disabled';
  /** What is missing or wrong, for an unresolved binding. */
  readonly reason?: string;
}

/** Where `value` sits between `min` and `max`, 0 to 1; by ratio when `logarithmic` and both ends are above zero. */
export function rangePosition(value: number, min: number, max: number, logarithmic = false): number {
  if (max === min) return 0;
  const low = Math.min(min, max), high = Math.max(min, max);
  const bounded = Math.min(high, Math.max(low, value));
  const position = logarithmic && min > 0 && max > 0 ? Math.log(bounded / min) / Math.log(max / min) : (bounded - min) / (max - min);
  return Math.min(1, Math.max(0, position));
}

/** The value at `position`, 0 to 1, between `min` and `max`; by ratio when `logarithmic` and both ends are above zero. `min` above `max` runs backwards. */
export function rangeValue(position: number, min: number, max: number, logarithmic = false): number {
  const bounded = Math.min(1, Math.max(0, position));
  return logarithmic && min > 0 && max > 0 ? min * (max / min) ** bounded : min + bounded * (max - min);
}

const isDevice = (input: ProjectBindingInput): input is ProjectMappingSource => input.kind !== 'parameter' && input.kind !== 'message';
const displayRange = (descriptor: ParamDescriptor) => descriptor.displayRange ?? descriptor.range;

/**
 * The value a binding gives its target for the number `value` from its
 * source, moved into the target's legal range. `position` says the number is
 * already a position, 0 to 1, as a device's is; `source` is the descriptor of
 * a source parameter, whose display range and scale are then the default
 * input range.
 */
export function bindingValue(binding: Pick<ProjectBindingRecord, 'inMin' | 'inMax' | 'min' | 'max' | 'curve'>, value: number, target: ParamDescriptor,
  source?: {readonly position?: boolean; readonly descriptor?: ParamDescriptor}): number {
  const legal = target.range;
  const within = (result: number) => Math.min(legal.max, Math.max(legal.min, result));
  const ranged = source?.position === true || binding.inMin !== undefined || binding.inMax !== undefined || binding.min !== undefined || binding.max !== undefined;
  if (!ranged) return within(value);
  const from = source?.descriptor ? displayRange(source.descriptor) : {min: 0, max: 1};
  const inMin = binding.inMin ?? from.min, inMax = binding.inMax ?? from.max;
  let position = rangePosition(value, inMin, inMax, source?.descriptor?.scale === 'logarithmic');
  if (binding.curve !== undefined && binding.curve > 0 && binding.curve !== 1) position = position ** binding.curve;
  const shown = displayRange(target);
  return within(rangeValue(position, binding.min ?? shown.min, binding.max ?? shown.max, target.scale === 'logarithmic'));
}

interface Input {
  readonly source: ProjectBindingInput;
  /** The last number the source gave; a device's is its position, and a key's flips on each press. */
  value: number;
  /** Whether the source is there and has given a number. */
  known: boolean;
  /** Whether it ever gave one: a source made again that says the same has nothing new to say. */
  heard: boolean;
  handle?: ParamHandle;
  port?: MessageOutputPort;
  release?: () => void;
}
interface Live {
  readonly record: ProjectBindingRecord;
  readonly inputs: Input[];
  readonly expression?: CompiledExpr;
  /** Why the binding can never apply as written: a bad expression, or a parameter bound to itself. */
  readonly fault?: string;
  /** The target it last found: another one has not been given the value yet. */
  target?: ParamHandle;
  applying: boolean;
}

/**
 * Applies a project's bindings. `set` replaces the list; `refresh` looks for
 * each source and target again after the graph changed; `control` hands it a
 * device event. A binding from a parameter is applied when it is bound and
 * whenever that parameter's base value changes, so the target follows it and
 * its own saved value gives way; one from a message output or a device is
 * applied on each message, at its time, or event. Running state
 * (`saved: false`), such as whether a Session plays, is set by a change of the
 * source alone: a project that opens starts nothing.
 */
export class ParameterBindings {
  readonly #host: ParameterBindingHost;
  #records: readonly ProjectBindingRecord[] = [];
  #live: Live[] = [];
  /** What takes back each message that waits for its time. */
  readonly #waiting = new Set<() => void>();
  #disposed = false;

  constructor(host: ParameterBindingHost, bindings: readonly ProjectBindingRecord[] = []) {
    this.#host = host;
    this.set(bindings);
  }

  get bindings(): readonly ProjectBindingRecord[] { return this.#records; }

  /**
   * Replace the list. A new binding from a parameter, or one that says
   * something else than before, is applied; one that stays as it was goes on
   * from where it is, and a target that was moved since is left alone.
   * `settled` is as for {@link refresh}.
   */
  set(bindings: readonly ProjectBindingRecord[], settled?: ReadonlySet<ParamHandle>): void {
    if (this.#disposed) return;
    const before = new Map(this.#live.map(live => [live.record.id, live]));
    // Every source is subscribed again, so that several bindings of one source are applied in the list's order.
    this.#release();
    this.#records = bindings;
    this.#live = bindings.map(record => {
      const was = before.get(record.id);
      if (was && same(was.record, record)) return {...was, record};
      const sources = record.source.kind === 'expression' ? record.source.inputs : [record.source];
      const inputs = sources.map((source): Input => ({source, value: 0, known: false, heard: false}));
      let expression: CompiledExpr | undefined, fault: string | undefined;
      if (record.source.kind === 'expression') {
        try { expression = compileExpr(record.source.expression); } catch (error) { fault = error instanceof Error ? error.message : String(error); }
      } else if (record.source.kind === 'parameter' && record.source.moduleId === record.target.moduleId && record.source.param === record.target.param) {
        fault = 'A parameter cannot be bound to itself.';
      }
      return {record, inputs, applying: false, ...(expression ? {expression} : {}), ...(fault ? {fault} : {})};
    });
    this.refresh(settled);
  }

  /**
   * Look for every source and target again: a module that was added,
   * replaced or removed, or a parameter published late. A source that is
   * another object is subscribed in place of the old one. A binding from a
   * parameter is applied when a source says something else than it last did,
   * and to a target that is newly there, unless that is among `settled`: the
   * targets that have been given the value they are to have.
   */
  refresh(settled?: ReadonlySet<ParamHandle>): void {
    if (this.#disposed) return;
    for (const live of this.#live) {
      if (live.fault || live.record.enabled === false) continue;
      let spoke = false;
      for (const input of live.inputs) {
        const source = input.source;
        if (source.kind === 'parameter') {
          const found = this.#host.parameter({moduleId: source.moduleId, param: source.param});
          const handle = found && !found.snapshot.disposed ? found : undefined;
          if (handle === input.handle) continue;
          input.release?.();
          input.handle = handle;
          input.release = undefined;
          input.known = !!handle;
          if (!handle) continue;
          if (!input.heard || input.value !== handle.snapshot.baseValue) spoke = true;
          input.heard = true;
          input.value = handle.snapshot.baseValue;
          let revision = handle.snapshot.baseRevision;
          input.release = handle.subscribe(snapshot => {
            if (input.handle !== handle) return;
            // A disposed source waits for the next refresh.
            if (snapshot.disposed) { input.release = undefined; input.handle = undefined; input.known = false; return; }
            if (snapshot.baseRevision === revision) return;
            revision = snapshot.baseRevision;
            input.value = snapshot.baseValue;
            this.#apply(live);
          });
        } else if (source.kind === 'message') {
          const port = this.#host.output({moduleId: source.moduleId, port: source.port});
          if (port === input.port) continue;
          input.release?.();
          input.port = port;
          input.release = port?.subscribe((message: Message) => {
            if (input.port !== port) return;
            const number = numberOf(message);
            if (number === undefined) return;
            const take = () => {
              input.value = number;
              input.known = true;
              // Bindings given anew meanwhile hold the same inputs where nothing about them changed.
              const now = this.#live.find(item => item.inputs === live.inputs);
              if (now) this.#apply(now);
            };
            const cancel = message.time === undefined ? undefined : this.#host.later?.(message.time, () => { this.#waiting.delete(cancel!); if (input.port === port) take(); });
            if (cancel) this.#waiting.add(cancel); else take();
          });
        }
      }
      const target = this.#host.parameter(live.record.target);
      const met = target === undefined || target === live.target || settled?.has(target) === true;
      if (target) live.target = target;
      if ((spoke || !met) && target?.descriptor.saved !== false && live.inputs.some(input => input.handle)) this.#apply(live);
    }
  }

  /** Hand the bindings one device event. Returns true when it set at least one parameter. */
  control(event: ControlEvent): boolean {
    if (this.#disposed) return false;
    let applied = false;
    for (const live of this.#live) {
      if (live.fault || live.record.enabled === false) continue;
      let heard = false;
      for (const input of live.inputs) {
        if (!isDevice(input.source) || !sourceMatches(input.source, event)) continue;
        if (event.kind === 'key') {
          // A key flips between the ends on each press; its release sets nothing.
          if (!event.down) continue;
          // A key bound straight to a parameter flips where the parameter is now, whoever moved it last; inside an
          // expression it flips its own input.
          const at = live.expression ? undefined : this.#position(live);
          input.value = (at ?? (input.known ? input.value : 0)) >= 0.5 ? 0 : 1;
        } else {
          const fraction = controlFraction(event);
          if (fraction === undefined) continue;
          input.value = fraction;
        }
        input.known = true;
        heard = true;
      }
      if (heard && this.#apply(live)) applied = true;
    }
    return applied;
  }

  /** Whether each binding is applied now, in the list's order. */
  states(): readonly ParameterBindingState[] {
    return this.#live.map(live => {
      const id = live.record.id;
      if (live.record.enabled === false) return {id, status: 'disabled'};
      if (live.fault) return {id, status: 'unresolved', reason: live.fault};
      const target = this.#host.parameter(live.record.target);
      if (!target || target.snapshot.disposed) return {id, status: 'unresolved', reason: `No parameter ${live.record.target.moduleId}.${live.record.target.param}.`};
      for (const input of live.inputs) {
        const source = input.source;
        if (source.kind === 'parameter' && !input.handle) return {id, status: 'unresolved', reason: `No parameter ${source.moduleId}.${source.param}.`};
        if (source.kind === 'message' && !input.port) return {id, status: 'unresolved', reason: `No message output ${source.moduleId}.${source.port}.`};
      }
      return {id, status: 'bound'};
    });
  }

  dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    for (const cancel of this.#waiting) cancel();
    this.#waiting.clear();
    this.#release();
    this.#live = [];
  }

  #release(): void {
    for (const live of this.#live) for (const input of live.inputs) {
      const release = input.release;
      input.release = undefined; input.handle = undefined; input.port = undefined;
      try { release?.(); } catch { /* A source that is already gone. */ }
    }
  }

  /** Where a binding's target stands between the two ends the binding maps onto, 0 to 1; undefined while it is not there. */
  #position(live: Live): number | undefined {
    const target = this.#host.parameter(live.record.target);
    if (!target || target.snapshot.disposed) return undefined;
    const shown = displayRange(target.descriptor);
    return rangePosition(target.snapshot.baseValue, live.record.min ?? shown.min, live.record.max ?? shown.max, target.descriptor.scale === 'logarithmic');
  }

  /** Write the target from the inputs as they stand. A binding that is writing does not run again inside its own write. */
  #apply(live: Live): boolean {
    if (this.#disposed || live.applying) return false;
    const record = live.record;
    const target = this.#host.parameter(record.target);
    if (!target || target.snapshot.disposed) return false;
    let value: number, source: {position?: boolean; descriptor?: ParamDescriptor} | undefined;
    if (live.expression) {
      // An expression waits for one of its inputs to say something; the others read 0.
      if (!live.inputs.some(input => input.known)) return false;
      try {
        const result = live.expression.evaluate(live.inputs.map(input => input.value));
        // A result that is not a number — a division by zero, a root of a negative — writes nothing: the target stays where it is.
        if (result.invalid) return false;
        value = result.value;
      } catch (error) { this.#host.onError?.(error, record); return false; }
    } else {
      const input = live.inputs[0];
      if (!input?.known) return false;
      value = input.value;
      source = isDevice(input.source) ? {position: true} : input.handle ? {descriptor: input.handle.descriptor} : undefined;
    }
    if (!Number.isFinite(value)) return false;
    live.applying = true;
    try { target.setBaseValue(bindingValue(record, value, target.descriptor, source)); return true; }
    catch (error) { this.#host.onError?.(error, record); return false; }
    finally { live.applying = false; }
  }
}
