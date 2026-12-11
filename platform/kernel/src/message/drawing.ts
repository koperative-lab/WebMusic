// A picture drawn by code (DEC-146): an author's `draw(ctx, frame)` runs in a
// Worker on an `OffscreenCanvas` the page hands it, once a frame, with the
// Session's time — its position, bar, beat and the phase of the beat — and
// the module's declared parameters; messages reach its handlers as a
// script's do (`bang`, `msg_int`, `msg_float`, `list`, any word, `anything`),
// and `outlet(index, …values)` sends from the module. The page never runs
// the author's code: it only shows the canvas.
//
// Ownership: the module owns its Worker, which it terminates on dispose, and
// its parameter handles; the canvas is lent by whoever shows it, until the
// release `attach` returned is called.

import {GraphModule, type GraphModuleOptions, type ModuleOptionsJson} from '../module/graph-module';
import {ModuleCapabilities} from '../module/capability';
import {MODULE_CONTROL, type DrawingSurface, type ModuleControl} from '../module/module-control';
import type {JsonValue, Message} from '../module/message';
import {ParamHandle, ParamSurface} from '../module/parameter';
import type {ProjectJson} from '../module/project-types';
import {publishedParameterDescriptors, publishedParameterSpec, type PublishedParameterSpec} from '../module/published-parameter';
import {scriptMessage, type ScriptWorkerLike} from './script';
import {inputClockFor} from '../input-clock';
import type {MusicalTimeSource} from '../module/musical-time';

/** The source the drawing's Worker runs first. Exported for tests that run it elsewhere. */
export const DRAWING_PRELUDE = String.raw`
'use strict';
for (const name of ['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'importScripts']) {
  try { Object.defineProperty(self, name, {value: undefined, configurable: false, writable: false}); } catch {}
}
const format = value => { if (typeof value === 'string') return value; try { return JSON.stringify(value); } catch { return String(value); } };
const post = (...values) => postMessage({type: 'post', text: values.map(format).join(' ')});
const outlet = (index, ...values) => postMessage({type: 'outlet', index, values: JSON.parse(JSON.stringify(values))});
self.post = post;
self.outlet = outlet;
self.params = Object.freeze({});
let program, canvas, context, ratio = 1, width = 0, height = 0;
const fail = error => postMessage({type: 'error', error: {name: error && error.name || 'Error', message: error && error.message || String(error)}});
const call = (name, ...args) => { const found = program && program.find(name); if (found) return found(...args); };
self.onmessage = ({data}) => {
  try {
    if (data.type === 'canvas') {
      canvas = data.canvas; context = canvas.getContext('2d');
      ratio = data.ratio || 1; width = data.width; height = data.height;
      canvas.width = Math.max(1, Math.round(width * ratio)); canvas.height = Math.max(1, Math.round(height * ratio));
      if (program) call('setup', context, {width, height});
    } else if (data.type === 'release') {
      canvas = undefined; context = undefined;
    } else if (data.type === 'resize') {
      ratio = data.ratio || ratio; width = data.width; height = data.height;
      if (canvas) { canvas.width = Math.max(1, Math.round(width * ratio)); canvas.height = Math.max(1, Math.round(height * ratio)); }
    } else if (data.type === 'load') {
      program = new Function('outlet', 'post', data.code +
        '\n;return {find(name) { return /^[A-Za-z_$][\\w$]*$/.test(name) ? eval("typeof " + name + " === \\"function\\" ? " + name + " : undefined") : undefined; }};')(outlet, post);
      if (context) call('setup', context, {width, height});
      postMessage({type: 'loaded'});
    } else if (data.type === 'params') {
      self.params = Object.freeze({...self.params, ...data.values});
      if (!data.silent) for (const name of Object.keys(data.values)) call('param', name, data.values[name]);
    } else if (data.type === 'message') {
      const named = data.selector === 'int' ? 'msg_int' : data.selector === 'float' ? 'msg_float' : data.selector;
      const direct = program && program.find(named);
      if (direct) direct(...data.values); else call('anything', data.selector, ...data.values);
    } else if (data.type === 'frame') {
      if (context && program) {
        context.setTransform(ratio, 0, 0, ratio, 0, 0);
        call('draw', context, {...data.frame, width, height, params: self.params});
      }
      postMessage({type: 'drawn'});
    }
  } catch (error) {
    fail(error);
    if (data.type === 'frame') postMessage({type: 'drawn'});
  }
};
`;

/**
 * What `draw` is given each frame, beside `width` and `height` in CSS pixels
 * and `params`. A picture shows what is heard: while the Session plays, its
 * position, bar, beat, phase and tempo are those leaving the speakers, which
 * is what was scheduled the output's latency ago (the input clock's reckoning,
 * the device's measured offset included, at most half a second).
 */
export interface DrawingFrame {
  /** The audio clock's time now, in seconds. */
  readonly time: number;
  /** The Session's position as heard, in seconds; 0 without one. */
  readonly position: number;
  readonly playing: boolean;
  readonly bar: number;
  readonly beat: number;
  /** How far through the beat, 0 to 1. */
  readonly phase: number;
  readonly bpm: number;
}

/** Options of `Drawing`: the author's code, its natural size, the parameters it declares and where its Worker comes from. */
export interface DrawingOptions extends GraphModuleOptions {
  /** The author's code: `draw(ctx, frame)`, and optionally `setup(ctx, size)`, `param(name, value)` and message handlers. */
  readonly code?: string;
  /** Natural size in CSS pixels. Default 192 × 96. */
  readonly width?: number;
  readonly height?: number;
  /** The parameters the drawing declares (DEC-100); it reads `params.<name>`. */
  readonly parameters?: readonly PublishedParameterSpec[];
  /** Creates the Worker from the prelude's source text. Defaults to a Worker from a Blob URL. */
  readonly createWorker?: (source: string) => ScriptWorkerLike;
  /** Receives `post(…)` output. Defaults to `console.log`. */
  readonly print?: (text: string) => void;
}

/** The code a new `Drawing` starts with: a disc that shrinks over each beat of the Session. */
export const DEFAULT_DRAWING = `// Called once a frame: ctx is a 2D context of the canvas, frame has the Session's time.
function draw(ctx, frame) {
  ctx.clearRect(0, 0, frame.width, frame.height);
  const size = (1 - frame.phase) * Math.min(frame.width, frame.height) / 2;
  ctx.fillStyle = frame.playing ? '#111' : '#777';
  ctx.beginPath();
  ctx.arc(frame.width / 2, frame.height / 2, Math.max(2, size), 0, Math.PI * 2);
  ctx.fill();
}`;

const size = (value: unknown, fallback: number) => typeof value === 'number' && Number.isFinite(value) && value >= 16 && value <= 4096 ? Math.round(value) : fallback;

function defaultWorker(source: string): ScriptWorkerLike {
  if (typeof Worker === 'undefined' || typeof Blob === 'undefined' || typeof URL === 'undefined') throw new Error('A drawing needs Web Workers.');
  const url = URL.createObjectURL(new Blob([source], {type: 'text/javascript'}));
  const worker = new Worker(url);
  URL.revokeObjectURL(url);
  return worker as unknown as ScriptWorkerLike;
}

/** A canvas as a page hands one over: transferred to the drawing's thread. */
interface Transferable { transferControlToOffscreen?(): unknown }

/**
 * A picture drawn by code (`webmusic.canvas`, DEC-146). Shown by the control
 * of kind `canvas`, which lends it a canvas and asks for a frame each time
 * the page draws one. Messages into `control` reach the code's handlers;
 * `outlet(0, …)` leaves from `out`.
 */
export class Drawing extends GraphModule {
  static readonly type = 'webmusic.canvas';
  readonly inputs = {control: this.input('control', 'anything: the drawing\'s handlers (bang, msg_int, list, a word, anything)', value => this.#deliver(value))};
  readonly outputs = {out: this.output('out', 'what the drawing sends with outlet(0, …)')};
  readonly width: number;
  readonly height: number;
  readonly #handles: readonly ParamHandle[];
  readonly #surface?: ParamSurface;
  readonly #worker: ScriptWorkerLike;
  readonly #print: (text: string) => void;
  readonly #listeners = new Set<() => void>();
  readonly #releases: (() => void)[] = [];
  readonly #capabilities: ModuleCapabilities;
  #code: string;
  #error?: string;
  #attached = false;
  #drawing = false;

  constructor(options: DrawingOptions = {}) {
    super(Drawing.type, options);
    this.#code = typeof options.code === 'string' ? options.code : DEFAULT_DRAWING;
    this.width = size(options.width, 192);
    this.height = size(options.height, 96);
    this.#print = options.print ?? (text => console.log(text));
    this.#handles = publishedParameterDescriptors(options.parameters).map(descriptor => new ParamHandle(descriptor));
    if (this.#handles.length) {
      this.#surface = new ParamSurface(this.#handles);
      for (const handle of this.#handles) this.#releases.push(handle.subscribe(() => this.#post({type: 'params', values: {[handle.descriptor.id]: handle.snapshot.baseValue}})));
    }
    this.#worker = (options.createWorker ?? defaultWorker)(DRAWING_PRELUDE);
    this.#worker.onmessage = event => this.#receive(event.data as Record<string, unknown>);
    this.#worker.onerror = event => this.#fail(event.message ?? 'Drawing error');
    this.#post({type: 'params', values: Object.fromEntries(this.#handles.map(handle => [handle.descriptor.id, handle.snapshot.baseValue])), silent: true});
    this.#post({type: 'load', code: this.#code});
    const control: ModuleControl & {readonly surface: DrawingSurface} = {
      kind: 'canvas',
      snapshot: () => ({width: this.width, height: this.height, ...(this.#error ? {error: this.#error} : {})}) as JsonValue,
      subscribe: listener => { this.#listeners.add(listener); return () => { this.#listeners.delete(listener); }; },
      interact: value => this.#deliver(value),
      surface: {attach: (canvas, shown) => this.#attach(canvas, shown), frame: () => this.#frame(), resize: shown => this.#post({type: 'resize', ...shown})},
    };
    this.#capabilities = new ModuleCapabilities().with(MODULE_CONTROL, control);
  }

  override get capabilities(): ModuleCapabilities { return this.#capabilities; }
  /** The parameters the drawing declares (DEC-100), turned, cabled, bound and saved as any module's. */
  get params(): ParamSurface | undefined { return this.#surface; }
  /** The author's code. */
  get code(): string { return this.#code; }
  /** The last error the code threw, until it draws again without one. */
  get error(): string | undefined { return this.#error; }

  /** Replace the code; the next frame draws with it. */
  setCode(code: string): void {
    this.#code = code;
    this.#error = undefined;
    this.#post({type: 'load', code});
    this.#changed();
  }

  exportOptions(): ModuleOptionsJson {
    return {code: this.#code, width: this.width, height: this.height,
      ...(this.#handles.length ? {parameters: this.#handles.map(handle => publishedParameterSpec(handle.descriptor)) as unknown as ProjectJson} : {})};
  }

  protected override onDispose(): void {
    for (const release of this.#releases.splice(0)) release();
    this.#worker.onmessage = null;
    this.#worker.onerror = null;
    this.#worker.terminate();
    for (const handle of this.#handles) handle.dispose();
    this.#listeners.clear();
  }

  #attach(canvas: unknown, shown: {readonly width: number; readonly height: number; readonly ratio?: number}): () => void {
    const target = canvas as Transferable;
    if (this.#attached) throw new Error('This drawing already has a canvas.');
    if (typeof target.transferControlToOffscreen !== 'function') {
      this.#fail('This browser cannot draw off the page: it has no OffscreenCanvas.');
      return () => {};
    }
    const offscreen = target.transferControlToOffscreen();
    this.#attached = true;
    this.#worker.postMessage({type: 'canvas', canvas: offscreen, ...shown}, [offscreen]);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.#attached = false;
      this.#drawing = false;
      this.#post({type: 'release'});
    };
  }

  /** One frame of the Session's time, unless the last one is still being drawn. */
  #frame(): void {
    if (!this.#attached || this.#drawing || this.disposed) return;
    const musical = this.musicalTime;
    const playing = musical?.playing() ?? false;
    const position = this.#heard(musical, playing);
    const map = musical?.map?.();
    const tempo = map ? map.tempoAt(position) : musical?.tempo();
    const bbt = map ? map.barsBeatsTicksAt(position) : musical?.barsBeatsTicks();
    // The ticks of one beat: 480 a quarter note, so fewer for a shorter beat.
    const ppq = 480 * 4 / (tempo?.beatUnit ?? 4);
    const frame: DrawingFrame = {
      time: this.clock.now(),
      position,
      playing,
      bar: bbt?.bar ?? 1,
      beat: bbt?.beat ?? 1,
      phase: bbt ? Math.min(1, Math.max(0, bbt.tick / ppq)) : 0,
      bpm: tempo?.bpm ?? 120,
    };
    this.#drawing = true;
    this.#post({type: 'frame', frame});
  }

  /**
   * The Session's position as heard: while it plays, what is scheduled now
   * leaves the speakers after the output's latency, which the input clock of
   * its context reckons. Paused, or without a context, it is the position.
   */
  #heard(musical: MusicalTimeSource | undefined, playing: boolean): number {
    const position = musical?.position() ?? 0;
    if (!musical || !playing) return position;
    let audio: BaseAudioContext;
    try { audio = this.audio(); } catch { return position; }
    const lag = audio.currentTime - inputClockFor(audio).now();
    if (!Number.isFinite(lag) || lag <= 0) return position;
    // Seconds of the Session in one second of the clock, at its rate.
    const now = musical.timeAt(position), later = musical.timeAt(position + 1);
    const rate = now !== undefined && later !== undefined && later > now ? 1 / (later - now) : 1;
    return Math.max(0, position - Math.min(0.5, lag) * rate);
  }

  #deliver(value: Message): void {
    this.#post({type: 'message', selector: value.selector, values: value.atoms.map(atom => atom.value)});
  }

  #post(data: Record<string, unknown>): void {
    if (this.disposed) return;
    try { this.#worker.postMessage(data); } catch (error) { this.#fail(error instanceof Error ? error.message : String(error)); }
  }

  #receive(data: Record<string, unknown>): void {
    if (this.disposed || !data || typeof data !== 'object') return;
    if (data.type === 'drawn') { this.#drawing = false; return; }
    if (data.type === 'loaded') { if (this.#error) { this.#error = undefined; this.#changed(); } return; }
    if (data.type === 'post') { this.#print(String(data.text)); return; }
    if (data.type === 'outlet') {
      if (Number(data.index) === 0) this.outputs.out.send(scriptMessage(Array.isArray(data.values) ? data.values : [], this.clock.now()));
      return;
    }
    if (data.type === 'error') this.#fail((data.error as {message?: string} | undefined)?.message ?? 'Drawing error');
  }

  #fail(text: string): void {
    this.#error = text;
    this.#changed();
    this.fail(new Error(`canvas: ${text}`));
  }

  #changed(): void {
    for (const listener of [...this.#listeners]) { try { listener(); } catch { /* A listener cannot stop a drawing. */ } }
    this.changed();
  }
}

