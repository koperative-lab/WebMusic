// Sources and sinks as Headless classes (DEC-097): control signals that
// follow messages on their sample, the Session's musical time as messages,
// and gamepads, HID devices and OSC over a WebSocket.
//
// Ownership: a control source owns its ConstantSourceNode; an input source
// owns its polling timer, device handle or socket; each releases them on
// dispose. Browser APIs are reached only when an instance is activated or
// opened, so importing this file needs no DOM.

import {
  atomsOf, bang, floatAtom, intAtom, isNumberAtom, message, numberOf, symbolAtom,
  type Atom, type Message,
} from '../module/message';
import {decodeOsc, encodeOsc, isOscBundle, type OscArgument, type OscPacket} from '../module/osc';
import type {ControlSignal} from '../module/param-audio';
import {GraphModule, type GraphModuleOptions, type ModuleOptionsJson} from '../module/graph-module';
import {positionAt, tempoMapOf} from '../module/transport-reader';

const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

// --- control signals -----------------------------------------------------------------

/** A ConstantSourceNode whose value follows messages on the scheduled sample. */
function constantControl(audio: BaseAudioContext, initial: number) {
  const node = audio.createConstantSource();
  node.offset.value = initial;
  node.start();
  const segments: {start: number; from: number; end: number; to: number}[] = [];
  const valueAt = (time: number): number => {
    let value = initial;
    for (const segment of segments) {
      if (time >= segment.end) value = segment.to;
      else if (time >= segment.start) value = segment.from + (segment.to - segment.from) * ((time - segment.start) / Math.max(1e-9, segment.end - segment.start));
    }
    return value;
  };
  return {
    control: Object.freeze({output: node, rate: 'a-rate' as const, range: Object.freeze({min: -1, max: 1})}) as ControlSignal,
    /** Jump to `value` at `time`. */
    set(value: number, time: number) {
      node.offset.cancelScheduledValues(time);
      node.offset.setValueAtTime(value, time);
      segments.splice(0, segments.length, {start: time, from: value, end: time, to: value});
    },
    /** Ramp through `[target, ms]` pairs from `time`; returns when it ends. */
    ramp(pairs: readonly (readonly [number, number])[], time: number) {
      let start = time, from = valueAt(time);
      node.offset.cancelScheduledValues(time);
      node.offset.setValueAtTime(from, time);
      segments.splice(0, segments.length);
      for (const [target, ms] of pairs) {
        const end = start + Math.max(0, ms) / 1000;
        if (end > start) node.offset.linearRampToValueAtTime(target, end); else node.offset.setValueAtTime(target, end);
        segments.push({start, from, end, to: target});
        start = end; from = target;
      }
      return start;
    },
    when: (time?: number) => Math.max(audio.currentTime, time ?? audio.currentTime),
    current: () => valueAt(audio.currentTime),
    dispose() { try { node.stop(); } catch { /* Already stopped. */ } node.disconnect(); },
  };
}

/** Options of `ControlSource`: the value it starts at. */
export interface ControlSourceOptions extends GraphModuleOptions {
  /** The value it starts at. Default 0. */
  readonly value?: number;
}

/** A control signal that jumps to each number it receives, on that message's sample. Needs a context. */
export class ControlSource extends GraphModule {
  static readonly type = 'webmusic.control-source';
  readonly inputs = {value: this.input('value', 'value', value => { const number = numberOf(value); if (number === undefined) return false; this.set(number, value.time); })};
  readonly #output: ReturnType<typeof constantControl>;
  #last: number;

  constructor(options: ControlSourceOptions = {}) {
    super(ControlSource.type, options);
    this.#last = finite(options.value) ? options.value : 0;
    this.#output = constantControl(this.audio(), this.#last);
    this.addPort(undefined, {id: 'output', label: 'signal', kind: 'control', direction: 'output'});
  }

  override get control(): ControlSignal { return this.#output.control; }
  /** The last value it was set to. */
  get value(): number { return this.#last; }
  /** Jump to `value` at `time` (now by default). */
  set(value: number, time?: number): void { this.#last = value; this.#output.set(value, this.#output.when(time)); }
  exportOptions(): ModuleOptionsJson { return {value: this.#last}; }
  protected override onDispose(): void { this.#output.dispose(); }
}

/** A control signal that ramps through targets, then sends a bang. Needs a context. */
export class ControlRamp extends GraphModule {
  static readonly type = 'webmusic.control-ramp';
  readonly inputs = {target: this.input('target', 'target, or target and time (ms) pairs', value => {
    const numbers = atomsOf(value).filter(isNumberAtom).map(atom => atom.value);
    if (value.selector === 'stop') { this.stop(value.time); return; }
    if (!numbers.length) return false;
    if (numbers.length === 1) { this.#output.set(numbers[0]!, this.#output.when(value.time)); return; }
    const pairs: [number, number][] = [];
    for (let index = 0; index + 1 < numbers.length; index += 2) pairs.push([numbers[index]!, numbers[index + 1]!]);
    this.ramp(pairs, value.time);
  })};
  readonly outputs = {done: this.output('done', 'bang at the end')};
  readonly #output: ReturnType<typeof constantControl>;
  #cancel?: () => void;

  constructor(options: ControlSourceOptions = {}) {
    super(ControlRamp.type, options);
    this.#output = constantControl(this.audio(), finite(options.value) ? options.value : 0);
    this.addPort(undefined, {id: 'output', label: 'signal', kind: 'control', direction: 'output'});
  }

  override get control(): ControlSignal { return this.#output.control; }
  /** The value the signal has now. */
  get value(): number { return this.#output.current(); }
  /** Ramp through `[target, milliseconds]` pairs from `time` (now by default). */
  ramp(pairs: readonly (readonly [number, number])[], time?: number): void {
    const end = this.#output.ramp(pairs, this.#output.when(time));
    this.#cancel?.();
    this.#cancel = this.clock.schedule(end, when => { this.#cancel = undefined; this.outputs.done.send(bang(when)); });
  }
  /** Hold the value the signal has at `time` (now by default). */
  stop(time?: number): void { this.#output.set(this.#output.current(), this.#output.when(time)); this.#cancel?.(); }
  exportOptions(): ModuleOptionsJson { return {value: this.#output.current()}; }
  protected override onDispose(): void { this.#cancel?.(); this.#output.dispose(); }
}

// --- the Session's musical time ---------------------------------------------------------

/** On a bang, the Session's position as `bar beat tick`, its tempo, its seconds and whether it plays. */
export class TransportReadout extends GraphModule {
  static readonly type = 'webmusic.transport-readout';
  readonly inputs = {trigger: this.input('trigger', 'bang reports the position', value => { if (value.selector !== 'bang') return false; this.report(value.time); })};
  readonly outputs = {
    position: this.output('position', 'bar beat tick'),
    tempo: this.output('tempo', 'tempo (bpm)'),
    seconds: this.output('seconds', 'position (seconds)'),
    playing: this.output('playing', 'playing (0 or 1)'),
  };
  constructor(options: GraphModuleOptions = {}) { super(TransportReadout.type, options); }
  /**
   * Send the four readings, last output first: those of now, or of clock time
   * `time`, for a message comes a little ahead of its own. Without a Session it
   * sends nothing.
   */
  report(time?: number): void {
    const musical = this.musicalTime;
    if (!musical) return;
    const seconds = time === undefined ? musical.position() : positionAt(musical, this.clock.now(), time);
    const map = tempoMapOf(musical), {bar, beat, tick} = map.barsBeatsTicksAt(seconds);
    this.outputs.playing.send(message('int', [intAtom(musical.playing() ? 1 : 0)], time));
    this.outputs.seconds.send(message('float', [floatAtom(seconds)], time));
    this.outputs.tempo.send(message('float', [floatAtom(map.tempoAt(seconds).bpm)], time));
    this.outputs.position.send(message('list', [intAtom(bar), intAtom(beat), intAtom(tick)], time));
  }
  exportOptions(): ModuleOptionsJson { return {}; }
}

// --- gamepad and HID ------------------------------------------------------------------

/** Options of `GamepadSource`: which gamepad it reads. */
export interface GamepadSourceOptions extends GraphModuleOptions {
  /** Which gamepad. Default 0. */
  readonly index?: number;
}

/** While active, each change of a gamepad's button or axis as `button i value` or `axis i value`. */
export class GamepadSource extends GraphModule {
  static readonly type = 'webmusic.gamepad';
  readonly inputs = {trigger: this.input('trigger', 'bang reports every button and axis', value => { if (value.selector !== 'bang') return false; this.report(true); })};
  readonly outputs = {events: this.output('events', 'button i value, axis i value')};
  readonly index: number;
  #previous: {buttons: number[]; axes: number[]} = {buttons: [], axes: []};
  #timer?: ReturnType<typeof setInterval>;

  constructor(options: GamepadSourceOptions = {}) {
    super(GamepadSource.type, options);
    this.index = finite(options.index) ? Math.trunc(options.index) : 0;
  }

  /** Send what changed since the last report, or every button and axis with `all`. */
  report(all = false): void {
    const pads = typeof navigator !== 'undefined' && typeof navigator.getGamepads === 'function' ? navigator.getGamepads() : [];
    const pad = pads[this.index];
    if (!pad) return;
    const current = {buttons: pad.buttons.map(button => button.value), axes: [...pad.axes]};
    const {events} = this.outputs;
    current.buttons.forEach((value, i) => { if (all || this.#previous.buttons[i] !== value) events.send(message('button', [intAtom(i), floatAtom(value)])); });
    current.axes.forEach((value, i) => { if (all || Math.abs((this.#previous.axes[i] ?? 0) - value) > 0.002) events.send(message('axis', [intAtom(i), floatAtom(value)])); });
    this.#previous = current;
  }
  exportOptions(): ModuleOptionsJson { return {index: this.index}; }
  protected override onActivate(): void { this.#timer = setInterval(() => this.guard(() => this.report(false)), 16); }
  protected override onDispose(): void { if (this.#timer) clearInterval(this.#timer); }
}

interface HidDeviceLike {
  readonly opened: boolean;
  readonly productName: string;
  open(): Promise<void>;
  close(): Promise<void>;
  addEventListener(type: 'inputreport', listener: (event: {reportId: number; data: DataView}) => void): void;
  removeEventListener(type: 'inputreport', listener: (event: {reportId: number; data: DataView}) => void): void;
}

/** A HID device the user chooses: each input report as `report id bytes…`. */
export class HidSource extends GraphModule {
  static readonly type = 'webmusic.hid';
  readonly inputs = {control: this.input('control', 'open, close', value => {
    if (value.selector === 'open') void this.open().catch(error => this.fail(error));
    else if (value.selector === 'close') this.close();
    else return false;
  })};
  readonly outputs = {reports: this.output('reports', 'report id bytes…'), device: this.output('device', 'device name')};
  #device?: HidDeviceLike;
  constructor(options: GraphModuleOptions = {}) { super(HidSource.type, options); }

  /** Ask the browser for a device and listen to it. Call it from a click, as the browser requires. */
  async open(): Promise<void> {
    const api = (globalThis.navigator as unknown as {hid?: {requestDevice(options: {filters: object[]}): Promise<HidDeviceLike[]>}} | undefined)?.hid;
    if (!api) throw new Error('This browser has no WebHID.');
    const [chosen] = await api.requestDevice({filters: []});
    if (!chosen || this.disposed) return;
    this.close();
    if (!chosen.opened) await chosen.open();
    this.#device = chosen;
    chosen.addEventListener('inputreport', this.#report);
    this.outputs.device.send(message('symbol', [symbolAtom(chosen.productName || 'HID device')]));
  }
  /** Release the device. */
  close(): void {
    const device = this.#device;
    if (!device) return;
    device.removeEventListener('inputreport', this.#report);
    void device.close().catch(error => this.fail(error));
    this.#device = undefined;
  }
  exportOptions(): ModuleOptionsJson { return {}; }
  protected override onDispose(): void { this.close(); }
  #report = (event: {reportId: number; data: DataView}): void => {
    const bytes = Array.from({length: event.data.byteLength}, (_, i) => intAtom(event.data.getUint8(i)));
    this.outputs.reports.send(message('report', [intAtom(event.reportId), ...bytes]));
  };
}

// --- OSC over a WebSocket -------------------------------------------------------------

/** A message from an OSC packet: the address is the selector. A bundle gives one message per element. */
export function fromOsc(packet: OscPacket): Message[] {
  if (isOscBundle(packet)) return packet.elements.flatMap(fromOsc);
  const atoms = packet.args.flatMap((arg): Atom[] => {
    switch (arg.type) {
      case 'i': return [intAtom(arg.value)];
      case 'f': return [floatAtom(arg.value)];
      case 's': return [symbolAtom(arg.value)];
      case 'T': return [intAtom(1)];
      case 'F': return [intAtom(0)];
      default: return [];
    }
  });
  return [message(packet.address, atoms)];
}

/** An OSC message from a message whose selector is an address. */
export function toOsc(value: Message): OscPacket | undefined {
  if (!value.selector.startsWith('/')) return undefined;
  const args = value.atoms.flatMap((atom): OscArgument[] => {
    if (atom.type === 'int') return [{type: 'i', value: atom.value}];
    if (atom.type === 'float') return [{type: 'f', value: atom.value}];
    if (atom.type === 'symbol') return [{type: 's', value: atom.value}];
    return [];
  });
  return {address: value.selector, args};
}

/** Options of `OscSource` and `OscSink`: the WebSocket address of the OSC bridge. */
export interface OscOptions extends GraphModuleOptions {
  /** The WebSocket address of an OSC bridge: `ws://` or `wss://`. */
  readonly url: string;
}

function bridgeUrl(name: string, url: unknown): string {
  if (typeof url !== 'string' || !url) throw new TypeError(`${name} needs a ws:// or wss:// bridge address.`);
  return url;
}

/** A WebSocket carrying binary OSC packets; it reconnects until closed. */
function oscSocket(url: string, onPacket: ((packet: OscPacket) => void) | undefined, onStatus: (status: string) => void, fail: (error: unknown) => void) {
  if (typeof WebSocket === 'undefined') throw new Error('This environment has no WebSocket.');
  if (!/^wss?:\/\//.test(url)) throw new Error('An OSC bridge address starts with ws:// or wss://.');
  let socket: WebSocket | undefined;
  let closed = false;
  let retry: ReturnType<typeof setTimeout> | undefined;
  const connect = () => {
    if (closed) return;
    socket = new WebSocket(url);
    socket.binaryType = 'arraybuffer';
    socket.onopen = () => onStatus('open');
    socket.onclose = () => { onStatus('closed'); if (!closed) retry = setTimeout(connect, 2000); };
    socket.onerror = () => onStatus('error');
    socket.onmessage = event => {
      if (!onPacket || !(event.data instanceof ArrayBuffer)) return;
      try { onPacket(decodeOsc(event.data)); } catch (error) { fail(error); }
    };
  };
  connect();
  return {
    send(packet: OscPacket) { if (socket?.readyState === 1) socket.send(encodeOsc(packet)); },
    close() { closed = true; if (retry) clearTimeout(retry); socket?.close(); },
  };
}

/** While active, each OSC message arriving through a bridge, as a message named by its address. */
export class OscSource extends GraphModule {
  static readonly type = 'webmusic.osc-in';
  readonly outputs = {messages: this.output('messages', '/address arguments…'), status: this.output('status', 'connection: open, closed, error')};
  readonly url: string;
  #socket?: ReturnType<typeof oscSocket>;
  constructor(options: OscOptions) {
    super(OscSource.type, options);
    this.url = bridgeUrl('An OSC source', options?.url);
  }
  exportOptions(): ModuleOptionsJson { return {url: this.url}; }
  protected override onActivate(): void {
    this.#socket = oscSocket(this.url, packet => { for (const value of fromOsc(packet)) this.outputs.messages.send(value); },
      status => this.outputs.status.send(message('symbol', [symbolAtom(status)])), error => this.fail(error));
  }
  protected override onDispose(): void { this.#socket?.close(); }
}

/** While active, sends each message named by an address through a bridge as OSC. */
export class OscSink extends GraphModule {
  static readonly type = 'webmusic.osc-out';
  readonly inputs = {messages: this.input('messages', '/address arguments…', value => this.send(value))};
  readonly outputs = {status: this.output('status', 'connection: open, closed, error')};
  readonly url: string;
  #socket?: ReturnType<typeof oscSocket>;
  constructor(options: OscOptions) {
    super(OscSink.type, options);
    this.url = bridgeUrl('An OSC sink', options?.url);
  }
  /** Send one message; one whose selector is not an address is dropped. */
  send(value: Message): void { const packet = toOsc(value); if (packet) this.#socket?.send(packet); }
  exportOptions(): ModuleOptionsJson { return {url: this.url}; }
  protected override onActivate(): void {
    this.#socket = oscSocket(this.url, undefined, status => this.outputs.status.send(message('symbol', [symbolAtom(status)])), error => this.fail(error));
  }
  protected override onDispose(): void { this.#socket?.close(); }
}
