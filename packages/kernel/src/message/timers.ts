// Timers and counters as Headless classes (DEC-097): each is constructed with
// typed options, driven by its members or by messages at its inputs, and
// sends timed messages from its outputs. Hot inputs produce output; the
// others store a value. Every output carries the time of what caused it.

import {
  atomsOf, bang, intAtom, isNumberAtom, message, messageFromAtoms, numberOf,
  type Atom, type Message, type MessageInputPort, type MessageOutputPort,
} from '../module/message';
import {timeValueSeconds, timeValueTicks} from '../transport';
import {numberMessage} from './functions';
import {GraphModule, numberedPort, type GraphModuleOptions, type ModuleOptionsJson} from '../module/graph-module';
import {GridReader} from '../module/transport-reader';

/** An atom's plain value, for options that hold a number or a word. */
const plainValue = (atom: Atom | undefined): number | string | undefined =>
  atom && (atom.type === 'int' || atom.type === 'float' || atom.type === 'symbol') ? atom.value : undefined;
const isBang = (value: Message) => value.selector === 'bang';
const isNumber = (value: Message) => value.selector === 'int' || value.selector === 'float';
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const count = (name: string, value: unknown, fallback: number, most: number): number => {
  if (value === undefined) return fallback;
  if (!finite(value)) throw new TypeError(`${name} must be a number.`);
  return Math.max(1, Math.min(most, Math.trunc(value)));
};

// --- load bang -----------------------------------------------------------------

/** Sends a bang when it is activated, and again for anything at its input. */
export class LoadBang extends GraphModule {
  static readonly type = 'webmusic.load-bang';
  readonly inputs = {trigger: this.input('trigger', 'bang', value => this.outputs.bang.send(bang(value.time)))};
  readonly outputs = {bang: this.output('bang', 'bang when the component loads')};
  constructor(options: GraphModuleOptions = {}) { super(LoadBang.type, options); }
  protected override onActivate(): void { this.outputs.bang.send(bang()); }
  exportOptions(): ModuleOptionsJson { return {}; }
}

/**
 * The shortest interval a timer keeps, in milliseconds. Messages are no audio
 * signal: a shorter one is heard as the same, and an interval near zero would
 * leave the page no time for anything else.
 */
const SHORTEST_INTERVAL = 1;

/** What starts a metronome as its graph loads comes within this of its own start: no one hears two ticks so near as two. */
const SAME_MOMENT_SECONDS = 0.005;

// --- metro ---------------------------------------------------------------------

/**
 * Options of `Metro`: the interval, in milliseconds or as a time value that
 * follows the Session's transport, and whether it starts ticking.
 */
export interface MetroOptions extends GraphModuleOptions {
  /** Milliseconds, or a time value (`4n`, `8nt`, `1.0.0`) that follows the Session's transport. At least 1 ms: anything shorter ticks once a millisecond. Default 500. */
  readonly interval?: number | string;
  /** Start ticking when activated. Default false. */
  readonly running?: boolean;
}

type Interval = {readonly kind: 'ms'; readonly ms: number} | {readonly kind: 'musical'; readonly text: string};

function intervalOf(value: unknown, fallback: Interval): Interval {
  const every = (ms: number): Interval => ms > 0 ? {kind: 'ms', ms: Math.max(SHORTEST_INTERVAL, ms)} : fallback;
  if (finite(value)) return every(value);
  if (typeof value !== 'string') return fallback;
  if (timeValueTicks(value) !== undefined) return {kind: 'musical', text: value};
  return every(timeValueSeconds(value) * 1000);
}

/**
 * A metronome. A millisecond interval ticks on the clock from its start; a
 * time value ticks on the transport's grid, only while the Session plays, on
 * each line once in every pass of a loop. Started again at the moment it
 * ticked — by a load bang beside its own `running`, or by a new interval — it
 * goes on from that tick and does not send it twice.
 */
export class Metro extends GraphModule {
  static readonly type = 'webmusic.metro';
  readonly inputs = {
    control: this.input('control', 'on/off, bang, stop', value => this.#control(value)),
    interval: this.input('interval', 'interval (ms or a time value such as 4n)', value => {
      this.#interval = intervalOf(plainValue(atomsOf(value)[0]), this.#interval);
      if (this.#running) this.#begin(this.timeOf(value));
    }),
  };
  readonly outputs = {ticks: this.output('ticks', 'bang')};
  #interval: Interval;
  #running: boolean;
  #cancel?: () => void;
  #release?: () => void;
  /** When the last tick was due, on the clock. */
  #ticked?: number;
  /** The transport's lines, while the interval is a time value. */
  readonly #lines?: GridReader;

  constructor(options: MetroOptions = {}) {
    super(Metro.type, options);
    if (finite(options.interval) && !(options.interval > 0)) throw new RangeError('metro interval must be greater than 0.');
    this.#interval = intervalOf(options.interval, {kind: 'ms', ms: 500});
    this.#running = options.running === true;
    const musical = this.musicalTime;
    if (!musical) return;
    this.#lines = new GridReader(musical, () => this.clock.now(), () => String(this.interval));
    this.#release = musical.subscribe((change, at) => {
      this.#lines!.changed(change, at);
      // Switched off, it has given nothing of what comes but a tick it sent ahead of this pause.
      if (!this.#running && (musical.playing() || change === 'pause' && !(this.#ticked! > this.clock.now()))) this.#lines!.start();
      this.#scheduleLocked();
    });
  }

  /** Whether the metronome is on. A transport-locked one ticks only while the Session plays. */
  get running(): boolean { return this.#running; }
  /** The interval: milliseconds, or the time value it follows. */
  get interval(): number | string { return this.#interval.kind === 'ms' ? this.#interval.ms : this.#interval.text; }

  /** Turn it on from `time` (now by default). Activates the module if it is not yet active. */
  start(time?: number): void {
    this.#running = true;
    if (!this.active) { this.activate(); return; }
    this.#begin(time ?? this.clock.now());
  }
  stop(): void { this.#cancel?.(); this.#cancel = undefined; this.#running = false; }

  exportOptions(): ModuleOptionsJson { return {interval: this.interval, running: this.#running}; }
  protected override onActivate(): void { this.#begin(this.clock.now()); }
  protected override onDispose(): void { this.stop(); this.#release?.(); }

  #control(value: Message): void | false {
    if (value.selector === 'stop' || (isNumber(value) && numberOf(value) === 0)) this.stop();
    else if (isBang(value) || isNumber(value) || value.selector === 'start') { this.#running = true; this.#begin(this.timeOf(value)); }
    else return false;
  }

  /** Whether `time` is the moment of the last tick. */
  #hasTicked(time: number): boolean {
    const apart = this.#interval.kind === 'ms' ? Math.min(SAME_MOMENT_SECONDS, this.#interval.ms / 2000) : SAME_MOMENT_SECONDS;
    return this.#ticked !== undefined && Math.abs(time - this.#ticked) < apart;
  }

  // Free-running: every interval from the start, on the clock.
  #tick = (time: number): void => {
    this.#ticked = time;
    this.outputs.ticks.send(bang(time));
    if (this.#interval.kind === 'ms') this.#cancel = this.clock.schedule(time + this.#interval.ms / 1000, this.#tick);
  };

  // Musical: on the transport's lines (DEC-143), only while it plays. A 4n is a beat of each tempo in turn, through every change.
  #scheduleLocked(): void {
    if (this.#interval.kind !== 'musical') return;
    this.#cancel?.(); this.#cancel = undefined;
    if (!this.#running || !this.active) return;
    let line = this.#lines?.next();
    // Of lines closer than the shortest interval it takes one an interval ahead.
    const ticked = this.#ticked ?? -Infinity, least = ticked + SHORTEST_INTERVAL / 1000;
    for (let tries = 0; tries < 3 && line && line.time > ticked && line.time < least - 1e-9; tries++) { this.#lines!.skip(line, least); line = this.#lines!.next(); }
    if (!line) return;
    this.#cancel = this.clock.schedule(line.time, at => {
      this.#cancel = undefined;
      // Woken long after it was due, it goes on from now instead of ticking all it missed.
      if (!this.#lines!.late(line)) {
        this.#lines!.take(line);
        this.#ticked = line.time;
        this.outputs.ticks.send(bang(Math.min(at, line.time)));
      }
      this.#scheduleLocked();
    });
  }

  #begin(time: number): void {
    this.#cancel?.(); this.#cancel = undefined;
    if (!this.active || !this.#running) return;
    if (this.#interval.kind === 'musical') {
      const lines = this.#lines;
      // Begun again while the transport stands, it still has sent what it sent ahead of the pause.
      if (this.musicalTime?.playing()) lines?.start(time);
      // It has ticked up to the last tick it sent, which may lie a little ahead.
      for (let line = lines?.next(); line && line.time < this.#ticked! + SAME_MOMENT_SECONDS; line = lines!.next()) lines!.take(line);
      this.#scheduleLocked();
      return;
    }
    if (this.#hasTicked(time)) this.#cancel = this.clock.schedule(this.#ticked! + this.#interval.ms / 1000, this.#tick);
    else this.#tick(time);
  }
}

// --- delay and pipe --------------------------------------------------------------

/** Options of `Delay`: the delay in milliseconds. */
export interface DelayOptions extends GraphModuleOptions {
  /** Delay in milliseconds. Default 0. */
  readonly time?: number;
}

/** Sends one bang a time after it is triggered; a new trigger replaces the pending one. */
export class Delay extends GraphModule {
  static readonly type = 'webmusic.delay';
  readonly inputs = {
    trigger: this.input('trigger', 'bang, stop, or delay time to start', value => {
      const number = numberOf(value);
      if (value.selector === 'stop') { this.cancel(); return; }
      if (isNumber(value) && number !== undefined && number >= 0) this.#time = number;
      if (!isBang(value) && !isNumber(value)) return false;
      this.trigger(this.timeOf(value));
    }),
    time: this.input('time', 'delay time (ms)', value => { const number = numberOf(value); if (number === undefined || number < 0) return false; this.#time = number; }),
  };
  readonly outputs = {bang: this.output('bang', 'bang after the delay')};
  #time: number;
  readonly #authored: number;
  #cancel?: () => void;

  constructor(options: DelayOptions = {}) {
    super(Delay.type, options);
    this.#time = this.#authored = finite(options.time) ? options.time : 0;
  }

  /** The delay, in milliseconds. */
  get time(): number { return this.#time; }
  set time(value: number) { if (value >= 0) this.#time = value; }
  /** Send the bang `time` milliseconds after `from` (now by default). */
  trigger(from: number = this.clock.now()): void {
    this.#cancel?.();
    this.#cancel = this.clock.schedule(from + this.#time / 1000, when => { this.#cancel = undefined; this.outputs.bang.send(bang(when)); });
  }
  /** Drop the pending bang. */
  cancel(): void { this.#cancel?.(); this.#cancel = undefined; }

  exportOptions(): ModuleOptionsJson { return {time: this.#authored}; }
  protected override onDispose(): void { this.#cancel?.(); }
}

/** Sends every value it receives a time later, each on its own. */
export class Pipe extends GraphModule {
  static readonly type = 'webmusic.pipe';
  readonly inputs = {
    value: this.input('value', 'value to delay, clear', value => {
      if (value.selector === 'clear') { this.clear(); return; }
      this.send(value);
    }),
    time: this.input('time', 'delay time (ms)', value => { const number = numberOf(value); if (number === undefined || number < 0) return false; this.#time = number; }),
  };
  readonly outputs = {value: this.output('value', 'the value after the delay')};
  #time: number;
  readonly #authored: number;
  readonly #pending = new Set<() => void>();

  constructor(options: DelayOptions = {}) {
    super(Pipe.type, options);
    this.#time = this.#authored = finite(options.time) ? options.time : 0;
  }

  /** The delay, in milliseconds. */
  get time(): number { return this.#time; }
  set time(value: number) { if (value >= 0) this.#time = value; }
  /** Send `value` from the output after the delay, counted from its own time. */
  send(value: Message): void {
    const atoms = atomsOf(value);
    const cancel = this.clock.schedule(this.timeOf(value) + this.#time / 1000, when => {
      this.#pending.delete(cancel);
      this.outputs.value.send(messageFromAtoms(atoms, when));
    });
    this.#pending.add(cancel);
  }
  /** Drop every value still waiting. */
  clear(): void { for (const cancel of this.#pending) cancel(); this.#pending.clear(); }

  exportOptions(): ModuleOptionsJson { return {time: this.#authored}; }
  protected override onDispose(): void { this.clear(); }
}

// --- line ------------------------------------------------------------------------

/** Options of `Line`: where its ramps start, the milliseconds between their values, and whether it sends floats. */
export interface LineOptions extends GraphModuleOptions {
  /** Where the ramp starts. Default 0. */
  readonly value?: number;
  /** Milliseconds between the values of a ramp. At least 1: a shorter one is 1. Default 20. */
  readonly grain?: number;
  /** Send floats; otherwise each value is rounded to an int. Default false. */
  readonly float?: boolean;
}

/** Ramps to a target in steps: one value every `grain` milliseconds, then a bang. */
export class Line extends GraphModule {
  static readonly type = 'webmusic.line';
  readonly inputs = {
    target: this.input('target', 'target, or target and time (ms)', value => {
      const atoms = atomsOf(value);
      if (value.selector === 'stop') { this.stop(); return; }
      if (value.selector === 'set') { const n = numberOf(message('list', atoms.slice(1))); if (n === undefined) return false; this.stop(); this.#current = n; return; }
      const target = isNumberAtom(atoms[0]) ? atoms[0].value : undefined;
      if (target === undefined) return false;
      const duration = isNumberAtom(atoms[1]) ? atoms[1].value : this.#nextTime;
      this.#nextTime = 0;
      this.ramp(target, duration, this.timeOf(value));
    }),
    time: this.input('time', 'ramp time (ms)', value => { const n = numberOf(value); if (n === undefined || n < 0) return false; this.#nextTime = n; }),
    grain: this.input('grain', 'grain (ms)', value => { const n = numberOf(value); if (n === undefined || n <= 0) return false; this.#grain = Math.max(SHORTEST_INTERVAL, n); }),
  };
  readonly outputs = {value: this.output('value', 'ramp values'), done: this.output('done', 'bang at the end')};
  readonly #float: boolean;
  #current: number;
  #nextTime = 0;
  #grain: number;
  readonly #authoredGrain: number;
  #cancel?: () => void;

  constructor(options: LineOptions = {}) {
    super(Line.type, options);
    this.#float = options.float === true;
    this.#current = finite(options.value) ? options.value : 0;
    this.#grain = this.#authoredGrain = finite(options.grain) && options.grain > 0 ? Math.max(SHORTEST_INTERVAL, options.grain) : 20;
  }

  /** The value the ramp has reached. */
  get value(): number { return this.#current; }
  /** Ramp to `target` over `duration` milliseconds from `start` (now by default); 0 jumps. */
  ramp(target: number, duration = 0, start: number = this.clock.now()): void {
    this.stop();
    const {value, done} = this.outputs;
    if (duration <= 0) { this.#current = target; value.send(numberMessage(target, this.#float, start)); done.send(bang(start)); return; }
    const from = this.#current, steps = Math.max(1, Math.ceil(duration / this.#grain));
    let step = 0;
    const next = (time: number) => {
      step++;
      this.#current = step >= steps ? target : from + (target - from) * (step / steps);
      value.send(numberMessage(this.#current, this.#float, time));
      if (step >= steps) { this.#cancel = undefined; done.send(bang(time)); return; }
      this.#cancel = this.clock.schedule(start + (duration / 1000) * ((step + 1) / steps), next);
    };
    this.#cancel = this.clock.schedule(start + (duration / 1000) / steps, next);
  }
  /** Stop where the ramp is. */
  stop(): void { this.#cancel?.(); this.#cancel = undefined; }

  exportOptions(): ModuleOptionsJson { return {value: this.#current, grain: this.#authoredGrain, float: this.#float}; }
  protected override onDispose(): void { this.stop(); }
}

// --- counter -----------------------------------------------------------------------

/** Options of `Counter`: the first value, the last before it wraps, and the value it sends next. */
export interface CounterOptions extends GraphModuleOptions {
  /** The first value, and where the count returns after `maximum`. Default 0. */
  readonly minimum?: number;
  /** The last value before the count wraps. Absent: it never wraps. */
  readonly maximum?: number;
  /** The value the next count sends. Defaults to `minimum`. */
  readonly next?: number;
}

/** Counts up by one for each bang and reports when it wraps. */
export class Counter extends GraphModule {
  static readonly type = 'webmusic.counter';
  readonly inputs = {
    trigger: this.input('trigger', 'bang to count, set, reset, min, max', value => {
      const number = numberOf(value);
      switch (value.selector) {
        case 'bang': this.count(value.time); return;
        case 'reset': this.reset(); return;
        case 'set': if (number !== undefined) this.#next = Math.trunc(number); return;
        case 'min': if (number !== undefined) this.#minimum = Math.trunc(number); return;
        case 'max': if (number !== undefined) this.#maximum = Math.trunc(number); return;
        case 'int': case 'float': if (number !== undefined) { this.#next = Math.trunc(number); this.count(value.time); } return;
        default: return false;
      }
    }),
    next: this.input('next', 'next value', value => { const number = numberOf(value); if (number === undefined) return false; this.#next = Math.trunc(number); }),
  };
  readonly outputs = {count: this.output('count', 'count'), wrap: this.output('wrap', 'bang when it wraps')};
  #minimum: number;
  #maximum: number;
  readonly #authored: {minimum: number; maximum: number};
  #next: number;

  constructor(options: CounterOptions = {}) {
    super(Counter.type, options);
    this.#minimum = finite(options.minimum) ? options.minimum : 0;
    this.#maximum = finite(options.maximum) ? options.maximum : Infinity;
    this.#authored = {minimum: this.#minimum, maximum: this.#maximum};
    this.#next = finite(options.next) ? options.next : this.#minimum;
  }

  /** The value the next count sends. */
  get next(): number { return this.#next; }
  set next(value: number) { this.#next = Math.trunc(value); }
  /** Send the count and advance it; returns the value sent. */
  count(time?: number): number {
    const value = this.#next;
    this.#next = value + 1;
    let wrapped = false;
    if (this.#next > this.#maximum) { this.#next = this.#minimum; wrapped = true; }
    this.outputs.count.send(message('int', [intAtom(value)], time));
    if (wrapped) this.outputs.wrap.send(bang(time));
    return value;
  }
  /** Return to the minimum without sending. */
  reset(): void { this.#next = this.#minimum; }

  exportOptions(): ModuleOptionsJson {
    const {minimum, maximum} = this.#authored;
    return {minimum, ...(Number.isFinite(maximum) ? {maximum} : {}), next: this.#next};
  }
}

// --- gate and switch -----------------------------------------------------------------

/** Options of `Gate` and `Switch`: how many outputs or inputs it chooses among, and which one is open. */
export interface GateOptions extends GraphModuleOptions {
  /** How many outputs (gate) or inputs (switch) there are to choose among. */
  readonly count?: number;
  /** Which one is open, counted from 1; 0 closes all. Default 0. */
  readonly open?: number;
}

/** Passes messages to the one output that is open. */
export class Gate extends GraphModule {
  static readonly type = 'webmusic.gate';
  readonly inputs: {readonly open: MessageInputPort; readonly message: MessageInputPort};
  /** `out0`, `out1`…, one for each output. */
  readonly outputs: Readonly<Record<string, MessageOutputPort>>;
  readonly #count: number;
  readonly #ports: MessageOutputPort[];
  #open: number;

  constructor(options: GateOptions = {}) {
    super(Gate.type, options);
    this.#count = count('gate count', options.count, 1, 64);
    this.#open = this.#clamp(finite(options.open) ? options.open : 0);
    this.inputs = {
      open: this.input('open', 'outlet to open (0 closes)', value => { const n = numberOf(value); if (n === undefined) return false; this.open = n; }),
      message: this.input('message', 'message to pass', value => { if (this.#open > 0) this.#ports[this.#open - 1]!.send(value); }),
    };
    this.#ports = Array.from({length: this.#count}, (_, index) => this.output(numberedPort('out', index), `open ${index + 1}`));
    this.outputs = Object.freeze(Object.fromEntries(this.#ports.map(port => [port.id, port])));
  }

  /** The open output, counted from 1; 0 when closed. */
  get open(): number { return this.#open; }
  set open(value: number) { this.#open = this.#clamp(value); this.changed(); }
  #clamp(value: number): number { return Math.max(0, Math.min(this.#count, Math.trunc(value))); }
  exportOptions(): ModuleOptionsJson { return {count: this.#count, open: this.#open}; }
}

/** Passes the messages of the one input that is open. */
export class Switch extends GraphModule {
  static readonly type = 'webmusic.switch';
  /** `in0` chooses the open input; `in1`, `in2`… are the inputs. */
  readonly inputs: Readonly<Record<string, MessageInputPort>>;
  readonly outputs: {readonly message: MessageOutputPort};
  readonly #count: number;
  #open: number;

  constructor(options: GateOptions = {}) {
    super(Switch.type, options);
    this.#count = count('switch count', options.count, 2, 64);
    this.#open = this.#clamp(finite(options.open) ? options.open : 0);
    const ports = [
      this.input(numberedPort('in', 0), 'inlet to pass (0 closes)', value => { const n = numberOf(value); if (n === undefined) return false; this.open = n; }),
      ...Array.from({length: this.#count}, (_, index) =>
        this.input(numberedPort('in', index + 1), `input ${index + 1}`, value => { if (index + 1 === this.#open) this.outputs.message.send(value); })),
    ];
    this.inputs = Object.freeze(Object.fromEntries(ports.map(port => [port.id, port])));
    this.outputs = {message: this.output('message', 'the open input')};
  }

  /** The open input, counted from 1; 0 when closed. */
  get open(): number { return this.#open; }
  set open(value: number) { this.#open = this.#clamp(value); }
  #clamp(value: number): number { return Math.max(0, Math.min(this.#count, Math.trunc(value))); }
  exportOptions(): ModuleOptionsJson { return {count: this.#count, open: this.#open}; }
}
