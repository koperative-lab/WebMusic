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

import {createFigureGeometry} from './figures';
import {GraphModule, type GraphModuleOptions, type ModuleOptionsJson} from '../module/graph-module';
import {ModuleCapabilities} from '../module/capability';
import {MODULE_CONTROL, type DrawingPointer, type DrawingReading, type DrawingSurface, type ModuleControl} from '../module/module-control';
import {message, type JsonValue, type Message} from '../module/message';
import {NoteInputPort} from '../module/note-port';
import {ParamHandle, ParamSurface} from '../module/parameter';
import type {ProjectJson} from '../module/project-types';
import {publishedParameterDescriptors, publishedParameterSpec, type PublishedParameterSpec} from '../module/published-parameter';
import {scriptAtom, scriptMessage, type ScriptWorkerLike} from './script';
import {scriptHandlerFor} from './script-words';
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
self.figures = (${createFigureGeometry.toString()})();
self.post = post;
self.outlet = outlet;
self.params = Object.freeze({});
const immutable = value => {
  if (value && typeof value === 'object') {
    for (const child of Object.values(value)) immutable(child);
    Object.freeze(value);
  }
  return value;
};
const table = ({duration, fps, frames, columns}) => {
  const keys = Object.keys(columns);
  const row = i => {
    const result = {seconds: i / fps};
    for (const key of keys) result[key] = columns[key][i];
    return Object.freeze(result);
  };
  const pos = t => {
    if (!Number.isFinite(t)) throw new RangeError('A time is a finite number of seconds.');
    return Math.max(0, Math.min(frames, t * fps));
  };
  return Object.freeze({duration, fps, frames, keys: Object.freeze(keys),
    at: t => row(Math.min(frames - 1, Math.floor(pos(t) + 1e-9))),
    get: (name, t) => {
      if (!Object.hasOwn(columns, name)) return undefined;
      const data = columns[name], p = Math.min(frames - 1, pos(t)), i = Math.floor(p);
      return data[i] + (data[Math.min(frames - 1, i + 1)] - data[i]) * (p - i);
    },
    range: (a, b) => {
      const first = Math.ceil(pos(a) - 1e-9), last = pos(b) - 1e-9, out = [];
      for (let i = first; i < last; i++) out.push(row(i));
      return out;
    },
  });
};
let timeline, layers = Object.freeze({}), fields = Object.freeze({});
const resources = new Map(), versions = new Map();
const bytes = key => {
  const value = resources.get(key);
  return value instanceof Uint8Array ? value.slice() : undefined;
};
const resource = key => bytes(key) ?? resources.get(key);
const now = () => typeof performance === 'undefined' ? Date.now() : performance.now();
const provide = async ({key, kind, value}) => {
  const rev = (versions.get(key) || 0) + 1;
  versions.set(key, rev);
  let next;
  if (kind === 'image') next = await createImageBitmap(value);
  else if (kind === 'font') next = await new FontFace(key, value).load();
  else if (kind === 'binary') next = new Uint8Array(value);
  else next = immutable(value);
  if (versions.get(key) !== rev) { if (kind === 'image') next.close(); return; }
  const previous = resources.get(key);
  if (typeof ImageBitmap !== 'undefined' && previous instanceof ImageBitmap) previous.close();
  if (typeof FontFace !== 'undefined' && previous instanceof FontFace) self.fonts.delete(previous);
  if (kind === 'font') self.fonts.add(next);
  resources.set(key, next);
  call('resourceReady', key);
  if (kind === 'image' || kind === 'font') postMessage({type: 'refresh'});
};
let program, canvas, context, ratio = 1, width = 0, height = 0;
const fail = error => postMessage({type: 'error', error: {name: error && error.name || 'Error', message: error && error.message || String(error)}});
// What the author writes on the canvas is kept beside it, so that it can be read (DEC-186): a word at each place,
// until the place is cleared.
let texts = new Map(), frames = 0;
const watched = new WeakSet();
const watch = context => {
  if (!context || watched.has(context)) return;
  watched.add(context);
  const place = (x, y) => {
    const at = typeof context.getTransform === 'function' ? context.getTransform() : undefined;
    return at && Number.isFinite(at.a) ? [(at.a * x + at.c * y + at.e) / ratio, (at.b * x + at.d * y + at.f) / ratio] : [x, y];
  };
  const around = (name, after) => {
    const own = context[name];
    if (typeof own !== 'function') return;
    Object.defineProperty(context, name, {configurable: true, writable: true, value(...args) {
      const result = own.apply(context, args);
      try { after(...args); } catch {}
      return result;
    }});
  };
  const wrote = (text, x, y) => {
    const [left, top] = place(Number(x) || 0, Number(y) || 0), key = Math.round(left) + ',' + Math.round(top);
    texts.delete(key);
    if (String(text).trim()) texts.set(key, {text: String(text).slice(0, 200), x: Math.round(left * 10) / 10, y: Math.round(top * 10) / 10});
    if (texts.size > 400) texts.delete(texts.keys().next().value);
  };
  const cleared = (x, y, w, h) => {
    const [a, b] = place(x, y), [c, d] = place(x + w, y + h);
    for (const [key, item] of texts) if (item.x >= Math.min(a, c) - 1 && item.x <= Math.max(a, c) + 1 && item.y >= Math.min(b, d) - 1 && item.y <= Math.max(b, d) + 1) texts.delete(key);
  };
  around('fillText', wrote); around('strokeText', wrote); around('clearRect', cleared); around('reset', () => texts.clear());
  // A filled ground covers what was written; a faint one, as a trail is drawn with, does not.
  around('fillRect', (x, y, w, h) => { if (!(context.globalAlpha < 0.5)) cleared(x, y, w, h); });
};
const reading = () => {
  const found = {texts: [...texts.values()], frames};
  try {
    const small = new OffscreenCanvas(64, 64), pen = small.getContext('2d', {willReadFrequently: true});
    pen.drawImage(canvas, 0, 0, 64, 64);
    const data = pen.getImageData(0, 0, 64, 64).data;
    let sum = 0, ink = 0;
    for (let index = 0; index < data.length; index += 1) sum = (sum * 31 + data[index]) | 0;
    for (let index = 3; index < data.length; index += 4) if (data[index] > 8) ink += 1;
    found.picture = sum; found.ink = Math.round(ink / 4096 * 1000) / 1000;
  } catch {}
  return found;
};
const call = (name, ...args) => { const found = program && program.find(name); if (found) return found(...args); };
self.onmessage = ({data}) => {
  try {
    if (data.type === 'timeline') {
      timeline = data.value ? table(data.value) : undefined;
    } else if (data.type === 'resource') {
      provide(data).catch(fail);
    } else if (data.type === 'fields') {
      fields = immutable(data.fields);
      layers = immutable(Object.fromEntries(data.layers.map(layer => [layer.id, layer])));
    } else if (data.type === 'canvas') {
      canvas = data.canvas; context = canvas.getContext('2d');
      texts = new Map(); frames = 0;
      ratio = data.ratio || 1; width = data.width; height = data.height;
      canvas.width = Math.max(1, Math.round(width * ratio)); canvas.height = Math.max(1, Math.round(height * ratio));
      watch(context);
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
      postMessage({type: 'loaded', pointer: !!program.find('pointer')});
    } else if (data.type === 'params') {
      self.params = Object.freeze({...self.params, ...data.values});
      if (!data.silent) for (const name of Object.keys(data.values)) call('param', name, data.values[name]);
    } else if (data.type === 'note') {
      call('noteEvent', immutable(data.event));
    } else if (data.type === 'pointer') {
      call('pointer', immutable(data.event));
    } else if (data.type === 'message') {
      const named = data.selector === 'int' ? 'msg_int' : data.selector === 'float' ? 'msg_float' : data.selector;
      const direct = program && program.find(named);
      if (direct) direct(...data.values);
      // One text sent alone arrives as symbol <text>: it is the word it is, as a message typed in a box is.
      else if (data.selector === 'symbol' && typeof data.values[0] === 'string') {
        if (!program) return;
        const own = program.find(data.values[0]);
        if (own) own(); else if (program.find('anything')) call('anything', data.values[0]); else postMessage({type: 'ignored', selector: data.selector, values: data.values});
      } else if (program && program.find('anything')) call('anything', data.selector, ...data.values);
      else if (program) postMessage({type: 'ignored', selector: data.selector, values: data.values});
    } else if (data.type === 'read') {
      const found = canvas ? reading() : null, said = image => postMessage({type: 'read', id: data.id, reading: image ? {...found, image} : found}, image ? [image] : []);
      if (found && data.image && typeof createImageBitmap === 'function') createImageBitmap(canvas).then(said, () => said());
      else said();
    } else if (data.type === 'frame') {
      const start = now();
      if (context && program) {
        context.setTransform(ratio, 0, 0, ratio, 0, 0);
        frames += 1;
        call('draw', context, {...data.frame, width, height, params: self.params, layers, data: fields, timeline, resource, bytes});
      }
      postMessage({type: 'drawn', drawMs: Math.max(0, now() - start)});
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
  /** Small declarative values. Large tables and binary assets are lent separately. */
  readonly data?: JsonValue;
  /** Regions exposed for editing, available by id on each frame. */
  readonly layers?: readonly {readonly id: string; readonly [key: string]: JsonValue}[];
  /** The author's code: `draw(ctx, frame)`, and optionally `setup(ctx, size)`, `param(name, value)`, `noteEvent(event)`, `pointer(event)` and message handlers. */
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
 * `notes` delivers each typed gate to `noteEvent(event)` as received.
 * `outlet(0, …)` leaves from `out`.
 */
export class Drawing extends GraphModule {
  static readonly type = 'webmusic.canvas';
  readonly inputs = {control: this.input('control', 'anything: the drawing\'s handlers (bang, msg_int, list, a word, anything)', value => this.#deliver(value))};
  /** Live or scheduled gates. The author decides when to draw them using their axis and time. */
  readonly notes = this.#noteInput();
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
  /** Whether the code has a `pointer` function: only then does the page hand it what is pressed. */
  #pointer = false;
  #attached = false;
  #drawing = false;
  readonly #reads = new Map<number, (reading: DrawingReading | undefined) => void>();
  #read = 0;
  #hold: number | null = null;
  #dirty = true;
  #frames = 0;
  #dropped = 0;
  #start = 0;
  #sample = 0;
  #fps = 0;
  #drawMs = 0;
  readonly #fields: ModuleOptionsJson;

  constructor(options: DrawingOptions = {}) {
    super(Drawing.type, options);
    this.#code = typeof options.code === 'string' ? options.code : DEFAULT_DRAWING;
    const layers = options.layers ?? [];
    if (!Array.isArray(layers) || layers.length > 512 || layers.some(layer => !layer || typeof layer.id !== 'string' || !layer.id || layer.id.length > 128) ||
      new Set(layers.map(layer => layer.id)).size !== layers.length) throw new TypeError('A drawing needs at most 512 layers with unique IDs.');
    this.#fields = {...(options.data !== undefined ? {data: options.data} : {}), ...(options.layers ? {layers} : {})} as ModuleOptionsJson;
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
    this.#post({type: 'fields', fields: options.data ?? {}, layers});
    this.#post({type: 'params', values: Object.fromEntries(this.#handles.map(handle => [handle.descriptor.id, handle.snapshot.baseValue])), silent: true});
    this.#post({type: 'load', code: this.#code});
    const control: ModuleControl & {readonly surface: DrawingSurface} = {
      kind: 'canvas',
      snapshot: () => ({width: this.width, height: this.height, ...(this.#pointer ? {pointer: true} : {}), ...(this.#error ? {error: this.#error} : {})}) as JsonValue,
      subscribe: listener => { this.#listeners.add(listener); return () => { this.#listeners.delete(listener); }; },
      interact: value => this.#deliver(value),
      surface: {
        attach: (canvas, shown) => this.#attach(canvas, shown), frame: () => this.#frame(), resize: shown => this.#post({type: 'resize', ...shown}),
        freeze: seconds => {
          if (seconds !== null && (!Number.isFinite(seconds) || seconds < 0)) throw new RangeError('A reference frame needs a nonnegative position in seconds.');
          this.#hold = seconds;
          this.#dirty = true;
          if (seconds !== null) this.#frame();
        },
        read: options => this.read(options),
        pointer: (event, gesture) => this.#point(event, gesture),
        statistics: () => ({frames: this.#frames, dropped: this.#dropped, fps: this.#fps, drawMs: this.#drawMs}),
      },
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

  /** What the canvas shows now (DEC-186): its words, whether its picture changed and, with `image`, that picture. Undefined while it has no canvas. */
  read(options: {readonly image?: boolean} = {}): Promise<DrawingReading | undefined> {
    if (!this.#attached || this.disposed) return Promise.resolve(undefined);
    return new Promise(resolve => { const id = ++this.#read; this.#reads.set(id, resolve); this.#post({type: 'read', id, ...(options.image ? {image: true} : {})}); });
  }

  /** Lend a column table to the Worker by structured clone. It stays out of project JSON. */
  setTimeline(value: {readonly duration: number; readonly frames: number; readonly fps: number; readonly columns: Readonly<Record<string, Float32Array>>} | undefined): void {
    if (value && (!Number.isFinite(value.duration) || value.duration < 0 || !Number.isFinite(value.fps) || value.fps <= 0 ||
      !Number.isSafeInteger(value.frames) || value.frames < 1 || Object.values(value.columns).some(column =>
        !(column instanceof Float32Array) || column.length !== value.frames))) throw new RangeError('Invalid drawing timeline or column length.');
    this.#post({type: 'timeline', value});
  }

  /** Provide a declared resource. The Worker owns its copy and gives the author a fresh copy of binary data on each read. */
  setResource(key: string, value: JsonValue | Uint8Array | ArrayBuffer | Blob, kind: 'json' | 'binary' | 'image' | 'font' = 'json'): void {
    if (!key || key.length > 128) throw new TypeError('A resource needs a name of 1 to 128 characters.');
    this.#post({type: 'resource', key, value, kind});
  }

  /** Replace the code; the next frame draws with it. */
  setCode(code: string): void {
    this.#code = code;
    this.#error = undefined;
    this.#post({type: 'load', code});
    this.#changed();
  }

  exportOptions(): ModuleOptionsJson {
    return {...this.#fields, code: this.#code, width: this.width, height: this.height,
      ...(this.#handles.length ? {parameters: this.#handles.map(handle => publishedParameterSpec(handle.descriptor)) as unknown as ProjectJson} : {})};
  }

  protected override onDispose(): void {
    for (const release of this.#releases.splice(0)) release();
    this.#worker.onmessage = null;
    this.#worker.onerror = null;
    this.#worker.terminate();
    for (const resolve of this.#reads.values()) resolve(undefined);
    this.#reads.clear();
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
    this.#dirty = true;
    this.#start = Date.now();
    this.#sample = this.#frames;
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
    if (!this.#attached || this.disposed || (this.#hold !== null && !this.#dirty)) return;
    if (this.#drawing) { this.#dropped++; return; }
    this.#dirty = false;
    const musical = this.musicalTime;
    const playing = this.#hold === null && (musical?.playing() ?? false);
    const position = this.#hold ?? this.#heard(musical, playing);
    const map = musical?.map?.();
    const tempo = map ? map.tempoAt(position) : musical?.tempo();
    const bbt = map ? map.barsBeatsTicksAt(position) : musical?.barsBeatsTicks();
    // The ticks of one beat: 480 a quarter note, so fewer for a shorter beat.
    const ppq = 480 * 4 / (tempo?.beatUnit ?? 4);
    const frame: DrawingFrame = {
      time: this.#hold ?? this.clock.now(),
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

  #noteInput(): NoteInputPort {
    const port = new NoteInputPort({accept: event => this.#post({type: 'note', event})});
    this.addPort(port, {id: port.id, label: 'live or scheduled notes for noteEvent(event)', kind: 'note', direction: 'input'});
    return port;
  }

  /** What a pointer did, with the time of its gesture as heard, or now where no audio clock can place it. */
  #point(event: DrawingPointer, gesture?: {readonly timeStamp: number}): void {
    if (!this.#pointer) return;
    let time = 0;
    try { time = gesture ? inputClockFor(this.audio()).timeOfEvent(gesture) : this.clock.now(); }
    catch { try { time = this.clock.now(); } catch { /* A drawing without a clock reads 0. */ } }
    this.#post({type: 'pointer', event: {...event, time}});
  }

  #deliver(value: Message): void {
    this.#post({type: 'message', selector: value.selector, values: value.atoms.map(atom => atom.value)});
  }

  #post(data: Record<string, unknown>): void {
    if (this.disposed) return;
    if (data.type !== 'frame' && data.type !== 'message' && data.type !== 'note' && data.type !== 'pointer' && data.type !== 'params') this.#dirty = true;
    try { this.#worker.postMessage(data); } catch (error) { this.#fail(error instanceof Error ? error.message : String(error)); }
  }

  #receive(data: Record<string, unknown>): void {
    if (this.disposed || !data || typeof data !== 'object') return;
    if (data.type === 'refresh') { this.#dirty = true; return; }
    if (data.type === 'drawn') {
      this.#drawing = false;
      this.#frames++;
      this.#drawMs = typeof data.drawMs === 'number' ? data.drawMs : 0;
      const now = Date.now();
      if (now - this.#start >= 500) {
        this.#fps = (this.#frames - this.#sample) * 1000 / (now - this.#start);
        this.#sample = this.#frames;
        this.#start = now;
      }
      return;
    }
    if (data.type === 'loaded') {
      const pointer = data.pointer === true, changed = pointer !== this.#pointer || this.#error !== undefined;
      this.#pointer = pointer;
      this.#error = undefined;
      if (changed) this.#changed();
      return;
    }
    if (data.type === 'read') {
      const id = Number(data.id), resolve = this.#reads.get(id);
      this.#reads.delete(id);
      resolve?.((data.reading ?? undefined) as DrawingReading | undefined);
      return;
    }
    if (data.type === 'post') { this.#print(String(data.text)); return; }
    if (data.type === 'outlet') {
      if (Number(data.index) === 0) this.outputs.out.send(scriptMessage(Array.isArray(data.values) ? data.values : [], this.clock.now()));
      return;
    }
    if (data.type === 'ignored') {
      const selector = String(data.selector), values = Array.isArray(data.values) ? data.values : [];
      this.ignored({port: 'control', message: message(selector, values.map(scriptAtom)), takes: scriptHandlerFor(selector, values[0])});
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

