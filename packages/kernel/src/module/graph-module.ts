// GraphModule: the Headless base of the modules a graph places (DEC-097). A
// subclass names its ports, holds its own state and is used from code through
// its members; a graph reaches the same instance through `ports()`, and a
// project saves it as its type and `exportOptions()`.
//
// Ownership: a module owns its ports, the clock events it scheduled and
// whatever its subclass creates, and releases them in `dispose()`, which is
// repeatable. The context, its audio clock and its Session are borrowed and
// never closed.

import type {ModuleCapabilities} from './capability';
import {FAILURE, asOne, countWork, inCascade, refuseEvent, reportingTo, stackWasFull} from './cascade';
import type {ModuleContext} from './context';
import {
  MAX_WAITING_MESSAGES, MessageInputPort, MessageOutputPort, MessageStackOverflowError, atAudioTime, messageClockFor,
  type Message, type MessageClock,
} from './message';
import {MUSICAL_TIME, type MusicalTimeSource} from './musical-time';
import {whileOpening} from './opening';
import type {NoteEvent} from './note-port';
import {noteAudioTime} from './note-time';
import type {ControlSignal} from './param-audio';
import type {ProjectJsonObject, ProjectPortDescriptor, ProjectSignalKind} from './project-types';
import {assertModuleId, type ModuleHandle, type ModulePort} from './registry';

/** A message an input did nothing with (DEC-190): which input, the message, and what that input takes. */
export interface IgnoredMessage {
  /** The input's ID. */
  readonly port: string;
  readonly message: Message;
  /** What the input takes, in words: its label, or the functions a script would need. */
  readonly takes: string;
}

/** What every graph module takes: its ID, a borrowed module context, and a borrowed environment. */
export interface GraphModuleOptions {
  /** The module's ID. Defaults to the short name of its type, such as `metro`. */
  readonly id?: string;
  /** Borrowed. Lends the audio clock, the Session's musical time and the registry of the modules beside this one. */
  readonly context?: ModuleContext;
  /** Borrowed clock for timed output. Defaults to the shared clock of the context's AudioContext. */
  readonly clock?: MessageClock;
  /** Borrowed musical time. Defaults to the one the context lends, when it has a Session. */
  readonly musicalTime?: MusicalTimeSource;
  /** Receives a failure inside a handler. Without it the failure is rethrown in a microtask. */
  readonly onError?: (error: unknown) => void;
  /** Told of each message an input had no use for (DEC-190); such a message still does nothing. */
  readonly onIgnored?: (ignored: IgnoredMessage) => void;
}

/** A value saved for a module: its options and the state it exports, by name. */
export type ModuleOptionsJson = ProjectJsonObject;

/**
 * The Headless base of the modules a graph places (DEC-097): a subclass names
 * its ports, holds its state and is used from code through its members, while
 * a graph reaches the same instance through `ports()` and a project saves it as
 * its `type` and `exportOptions()`. It owns its ports and the clock events it
 * scheduled and releases them in `dispose()`; the context is borrowed.
 */
export abstract class GraphModule implements ModuleHandle {
  /** The ID it is registered and saved under: `options.id`, or the short name of its type. */
  readonly id: string;
  /** The module type this instance is saved as, such as `webmusic.metro`. */
  readonly type: string;
  readonly #options: GraphModuleOptions;
  readonly #ports: ModulePort[] = [];
  readonly #descriptors: ProjectPortDescriptor[] = [];
  readonly #scheduled = new Set<() => void>();
  readonly #watchers = new Set<() => void>();
  /** Why no other clock event is taken now, once that has happened, and whether it was told: once, until half of those that wait have run. */
  #crowded?: {readonly error: MessageStackOverflowError; told: boolean};
  /** Where a limit is told that a message to this module passed. */
  readonly #limited = (error: unknown): void => { this.fail(error); };
  #clock?: MessageClock;
  #active = false;
  #disposed = false;

  protected constructor(type: string, options: GraphModuleOptions = {}) {
    const id = options.id ?? type.slice(type.lastIndexOf('.') + 1);
    assertModuleId(id);
    this.id = id;
    this.type = type;
    this.#options = options;
  }

  /** True once `activate()` ran: timers run and load-time output has been sent. */
  get active(): boolean { return this.#active; }
  /** True once `dispose()` has run. */
  get disposed(): boolean { return this.#disposed; }
  /** Capabilities this module lends, when it has any. */
  get capabilities(): ModuleCapabilities | undefined { return undefined; }
  /** A control output for modulation, when the module has one. */
  get control(): ControlSignal | undefined { return undefined; }

  /** Every port, inputs first, in the order the module declares them. */
  ports(): readonly ModulePort[] { return this.#ports; }
  /** Each port's ID, label, kind and direction, in the same order. */
  describePorts(): readonly ProjectPortDescriptor[] { return this.#descriptors; }

  /**
   * Start the module: timers begin and load-time output is sent. Call it once
   * the ports are connected; a project runtime calls it when its graph
   * commits. Repeated calls do nothing.
   */
  activate(): void {
    if (this.#disposed || this.#active) return;
    this.#active = true;
    whileOpening(() => this.guard(() => this.onActivate()));
  }

  /** Be told after each change of the module's displayed state. Returns the cleanup. */
  watch(listener: () => void): () => void {
    this.#watchers.add(listener);
    return () => { this.#watchers.delete(listener); };
  }

  /**
   * The options a project saves: those the module was made with and the state
   * it keeps, so that `new Type(module.exportOptions())` restores it. A value
   * an input merely stored for the next output is not saved.
   */
  abstract exportOptions(): ModuleOptionsJson;

  /** Release its ports, the clock events it scheduled and what its subclass created; the context stays borrowed. Repeatable. */
  dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    for (const cancel of [...this.#scheduled]) cancel();
    this.#scheduled.clear();
    this.guard(() => this.onDispose());
    for (const port of this.#ports) (port as {dispose?(): void}).dispose?.();
    this.#watchers.clear();
  }

  // --- for subclasses --------------------------------------------------------

  /** Runs once, in `activate()`. */
  protected onActivate(): void {}
  /** Runs once, in `dispose()`, before the ports are released. */
  protected onDispose(): void {}

  /** The context this module borrows, when it was given one. */
  protected get context(): ModuleContext | undefined { return this.#options.context; }
  /** The Session's musical time, when the module was lent one. */
  protected get musicalTime(): MusicalTimeSource | undefined {
    return this.#options.musicalTime ?? this.#options.context?.capabilities.get(MUSICAL_TIME);
  }

  /** The context's AudioContext, created on first use. */
  protected audio(): BaseAudioContext {
    const context = this.#options.context;
    if (!context) throw new Error(`${this.type} needs a module context for its audio.`);
    return context.audio.prepare();
  }

  /**
   * The module's clock. Everything scheduled through it is cancelled on
   * dispose. While `MAX_WAITING_MESSAGES` of its events wait, another is
   * refused with a `MessageStackOverflowError`.
   */
  protected get clock(): MessageClock {
    if (this.#clock) return this.#clock;
    const shared = (): MessageClock => {
      if (this.#options.clock) return this.#options.clock;
      if (!this.#options.context) throw new Error(`${this.type} needs a clock or a module context.`);
      return messageClockFor(this.#options.context.audio.prepare());
    };
    let resolved: MessageClock | undefined;
    const clock = () => resolved ??= shared();
    const report = (error: unknown) => this.fail(error);
    return this.#clock = {
      now: () => clock().now(),
      schedule: (time, callback) => {
        if (this.#disposed) return () => {};
        const waiting = this.#scheduled.size;
        if (waiting >= MAX_WAITING_MESSAGES) {
          refuseEvent();
          this.#crowded ??= {error: new MessageStackOverflowError('waiting', `${MAX_WAITING_MESSAGES} events of ${this.type} wait for their time; it takes no other until some have run.`), told: false};
          throw this.#crowded.error;
        }
        if (waiting <= MAX_WAITING_MESSAGES / 2) this.#crowded = undefined;
        const entry = {cancel: () => {}};
        const stop = () => { entry.cancel(); this.#scheduled.delete(stop); };
        entry.cancel = reportingTo(report, () => clock().schedule(time, at => { this.#scheduled.delete(stop); if (!this.#disposed) this.guard(() => callback(at)); }));
        this.#scheduled.add(stop);
        return stop;
      },
      get lookahead() { return clock().lookahead; },
      get context() { return clock().context; },
    };
  }

  /** The time of a message, or now for an untimed one. */
  protected timeOf(value: Message): number { return value.time ?? this.clock.now(); }

  /**
   * Have `action` done when a message's time comes and not ahead of it, for what takes effect rather than being sent on:
   * a parameter that is written. False when that time is not ahead, or there is no clock to wait on: do it now.
   */
  protected later(time: number | undefined, action: () => void): boolean {
    if (time === undefined || this.#disposed || !(this.#options.clock || this.#options.context)) return false;
    const {clock} = this, {context} = clock;
    const run = () => { this.#scheduled.delete(stop); if (!this.#disposed) this.guard(action); };
    // A clock of another kind than the audio's calls at the time itself.
    const cancel = context ? atAudioTime(context, time, run) : time > clock.now() ? clock.schedule(time, run) : undefined;
    const stop = () => { cancel?.(); this.#scheduled.delete(stop); };
    if (cancel) this.#scheduled.add(stop);
    return cancel !== undefined;
  }

  /** A note as code that knows the audio clock alone reads it: on that clock, or as it came when its axis cannot be placed there. */
  protected noteOnClock(event: NoteEvent): NoteEvent {
    let time: number | undefined;
    try { time = noteAudioTime(event, {session: this.context?.session, audio: () => this.clock.context ?? this.audio()}); } catch { /* An axis of the producer's own. */ }
    return time === undefined ? event : {...event, axis: 'audio-context-seconds', time};
  }

  /** Declare a message input. Its handler runs guarded and never after dispose, and returns `false` for a message it has no use for. */
  protected input(id: string, label: string, handler: (value: Message) => void | false): MessageInputPort {
    const port = new MessageInputPort(value => {
      if (this.#disposed) return;
      // Each call less between two deliveries lets them nest deeper before the stack is full: only what comes from outside takes the longer way.
      if (!inCascade()) { this.guard(() => port.receive(value)); return; }
      try { if (handler(value) === false) this.ignored({port: id, message: value, takes: label}); } catch (error) { this.fail(error); }
    }, {id});
    this.addPort(port, {id, label, kind: 'message', direction: 'input'});
    return port;
  }

  /** Declare a message output. */
  protected output(id: string, label: string): MessageOutputPort {
    const port = new MessageOutputPort({id, onListenerError: error => this.fail(error)});
    this.addPort(port, {id, label, kind: 'message', direction: 'output'});
    return port;
  }

  /** Declare a port of another family that the subclass made, or one with no port object. */
  protected addPort(port: ModulePort | undefined, descriptor: {id: string; label: string; kind: ProjectSignalKind; direction: 'input' | 'output'}): void {
    if (port) this.#ports.push(port);
    this.#descriptors.push(Object.freeze({...descriptor}));
  }

  /** Report a message nothing was done with (DEC-190). */
  protected ignored(ignored: IgnoredMessage): void {
    try { this.#options.onIgnored?.(ignored); } catch { /* Reporting never stops a module. */ }
  }

  /** Report a failure without stopping the graph. */
  protected fail(error: unknown): void {
    if (stackWasFull(error, this.#limited)) return;
    const crowded = this.#crowded;
    if (crowded && crowded.error === error) {
      if (crowded.told) return;
      crowded.told = true;
    }
    countWork(FAILURE, this.#limited);
    const report = this.#options.onError;
    if (report) { try { report(error); } catch { /* Reporting never stops a module. */ } }
    else queueMicrotask(() => { throw error; });
  }

  /** Run work whose failure is reported and stops nothing; all it sends counts as set off by one message. */
  protected guard(work: () => void): void {
    try { asOne(work); } catch (error) { this.fail(error); }
  }

  /** Tell watchers that the displayed state changed. */
  protected changed(): void {
    for (const listener of [...this.#watchers]) this.guard(listener);
  }
}

/** Ports `in0`, `in1`… or `out0`, `out1`… for a module whose port count follows its options. */
export const numberedPort = (direction: 'in' | 'out', index: number): string => `${direction}${index}`;
