// A picture drawn by code (DEC-146): an author's `draw(ctx, frame)` runs in a
// Worker on an `OffscreenCanvas` the page hands it, once a frame, with the
// Session's time — its position, bar, beat and the phase of the beat — and
// the module's declared parameters; messages reach its handlers as a
// script's do (`bang`, `msg_int`, `msg_float`, `list`, any word, `anything`),
// and `outlet(index, …values)` sends from the module. The page never runs
// the author's code: it only shows the canvas.
//
// Code that never returns holds up only its own thread, and not for good: a
// Worker that has owed an answer for five seconds is ended, and the drawing says
// so. New code then starts in a new Worker, with all the drawing was given and
// with a new surface, for a canvas goes to one thread once.
//
// Ownership: the module owns its Worker, which it terminates on dispose, and
// its parameter handles; the canvas is lent by whoever shows it, until the
// release `attach` returned is called.

import {createDrawnText} from './drawn-text';
import {createFigureGeometry} from './figures';
import {GraphModule, type GraphModuleOptions, type ModuleOptionsJson} from '../module/graph-module';
import {ModuleCapabilities} from '../module/capability';
import {MODULE_CONTROL, type DrawingPointer, type DrawingReading, type DrawingSurface, type ModuleControl} from '../module/module-control';
import {MessageStackOverflowError, message, type JsonValue, type Message} from '../module/message';
import {NoteInputPort} from '../module/note-port';
import {ParamHandle, ParamSurface} from '../module/parameter';
import type {ProjectJson} from '../module/project-types';
import {publishedParameterDescriptors, publishedParameterSpec, type PublishedParameterSpec} from '../module/published-parameter';
import {scriptAtom, scriptMessage} from './script';
import {scriptHandlerFor} from './script-words';
import {WorkerLink, workerError, workerSource, type ScriptWorkerLike} from './worker-link';
import {inputClockFor} from '../input-clock';
import type {ThreadData} from '../thread-link';
import type {MusicalTimeSource} from '../module/musical-time';
import {wakeEvery} from '../wake';

/** What the drawing calls itself, with a context or an event that no message carries: as a message, such a word is one like any other. */
const CALLED: ReadonlySet<string> = new Set(['setup', 'draw', 'param', 'noteEvent', 'pointer', 'resourceReady']);

/** The source the drawing's Worker runs first. Exported for tests that run it elsewhere. */
export const DRAWING_PRELUDE = workerSource(String.raw`
self.figures = (${createFigureGeometry.toString()})();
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
  if (kind === 'image' || kind === 'font') send({type: 'refresh'});
};
let program, canvas, context, ratio = 1, width = 0, height = 0, frames = 0;
// What the author writes on the canvas is kept beside it, so that it can be read (DEC-186).
const words = (${createDrawnText.toString()})();
const fit = () => { canvas.width = Math.max(1, Math.round(width * ratio)); canvas.height = Math.max(1, Math.round(height * ratio)); };
const reading = () => {
  const found = {texts: words.read(), frames};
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
// What an async function throws comes later, by its promise.
const run = (found, ...args) => { const result = found(...args); if (result && typeof result.then === 'function') result.then(undefined, failed); };
const call = (name, ...args) => { const found = program && program.find(name); if (found) run(found, ...args); };
const called = new Set(${JSON.stringify([...CALLED])});
const handler = name => called.has(name) ? undefined : program.find(name);
self.onmessage = ({data}) => {
  if (taken(data)) return;
  words.begin();
  try {
    if (data.type === 'timeline') {
      timeline = data.value ? table(data.value) : undefined;
    } else if (data.type === 'resource') {
      provide(data).catch(failed);
    } else if (data.type === 'fields') {
      fields = immutable(data.fields);
      layers = immutable(Object.fromEntries(data.layers.map(layer => [layer.id, layer])));
    } else if (data.type === 'canvas') {
      canvas = data.canvas; context = canvas.getContext('2d');
      frames = 0;
      ratio = data.ratio || 1; width = data.width; height = data.height;
      fit();
      if (context) words.watch(context, canvas, ratio);
      call('setup', context, {width, height});
    } else if (data.type === 'release') {
      canvas = undefined; context = undefined;
    } else if (data.type === 'resize') {
      // A canvas given its size is blank, so one shown as before is left alone.
      if ((data.ratio || ratio) === ratio && data.width === width && data.height === height) return;
      ratio = data.ratio || ratio; width = data.width; height = data.height;
      if (canvas) { fit(); words.resized(ratio); }
    } else if (data.type === 'load') {
      send({type: 'loading'});
      try { program = compile(data.code); } catch (error) { send({type: 'loaded', error: told(error)}); return; }
      send({type: 'loaded', pointer: !!program.find('pointer')});
      if (context) call('setup', context, {width, height});
    } else if (data.type === 'params') {
      self.params = Object.freeze({...self.params, ...data.values});
      if (!data.silent) for (const name of Object.keys(data.values)) call('param', name, data.values[name]);
    } else if (data.type === 'note') {
      call('noteEvent', immutable(data.event));
    } else if (data.type === 'pointer') {
      call('pointer', immutable(data.event));
    } else if (data.type === 'message') {
      if (!program) return;
      const {selector, values} = data;
      const direct = handler(selector === 'int' ? 'msg_int' : selector === 'float' ? 'msg_float' : selector);
      const anything = program.find('anything');
      if (direct) run(direct, ...values);
      // One text sent alone arrives as symbol <text>: it is the word it is, as a message typed in a box is.
      else if (selector === 'symbol' && typeof values[0] === 'string') {
        const own = handler(values[0]);
        if (own) run(own); else if (anything) run(anything, values[0]); else count({type: 'ignored', selector, values}, weigh(values));
      } else if (anything) run(anything, selector, ...values);
      else count({type: 'ignored', selector, values}, weigh(values));
    } else if (data.type === 'read') {
      const found = canvas ? reading() : null, said = image => send({type: 'read', id: data.id, reading: image ? {...found, image} : found}, image ? [image] : []);
      if (found && data.image && typeof createImageBitmap === 'function') createImageBitmap(canvas).then(said, () => said());
      else said();
    } else if (data.type === 'frame') {
      const start = now(), drawn = (...errors) => send({type: 'drawn', drawMs: Math.max(0, now() - start), ...(errors.length ? {error: told(errors[0])} : {})});
      const draw = context && program && program.find('draw');
      let result;
      try {
        if (context && program) { context.setTransform(ratio, 0, 0, ratio, 0, 0); frames += 1; }
        if (draw) result = draw(context, {...data.frame, width, height, params: self.params, layers, data: fields, timeline, resource, bytes});
      } catch (error) { drawn(error); return; }
      // One frame at a time, also of a draw that waits for something.
      if (result && typeof result.then === 'function') result.then(() => drawn(), drawn); else drawn();
    }
  } catch (error) { failed(error); }
};
`);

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

/** What `setTimeline` lends a drawing: `frames` values of each named column, `fps` of them a second. */
interface DrawingTimeline {
  readonly duration: number;
  readonly frames: number;
  readonly fps: number;
  readonly columns: Readonly<Record<string, Float32Array>>;
}

/** Options of `Drawing`: the author's code, its natural size, the parameters it declares and where its Worker comes from. */
export interface DrawingOptions extends GraphModuleOptions {
  /** Small declarative values. Large tables and binary assets are lent separately. */
  readonly data?: JsonValue;
  /** Regions exposed for editing, available by id on each frame. */
  readonly layers?: readonly {readonly id: string; readonly [key: string]: JsonValue}[];
  /**
   * The author's code: `draw(ctx, frame)`, and optionally `setup(ctx, size)`,
   * `param(name, value)`, `noteEvent(event)`, `pointer(event)` and message
   * handlers. It runs with the rights of the page's site: see `ScriptSandbox`.
   */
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

/** How often a drawing looks whether its Worker has answered, how long it may owe an answer, and how long while newer code waits for it, in milliseconds. */
const LOOK = 500, LIMIT = 5000, REPLACED = 1000;

/** A canvas as a page hands one over: transferred to the drawing's thread. */
interface Transferable { transferControlToOffscreen?(): unknown }

/**
 * A picture drawn by code (`webmusic.canvas`, DEC-146). Shown by the control
 * of kind `canvas`, which lends it a canvas and asks for a frame each time
 * the page draws one. Messages into `control` reach the code's handlers;
 * `notes` delivers each typed gate to `noteEvent(event)` as received.
 * `outlet(0, …)` leaves from `out`. Code that does not answer for five seconds
 * is stopped and says so in `error`; `setCode` starts it again.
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
  readonly #createWorker?: (source: string) => ScriptWorkerLike;
  /** The Worker the code runs in; none once it was stopped, until there is new code. */
  #link?: WorkerLink;
  /** What the page lends a canvas to: one for each Worker. */
  #shown!: DrawingSurface;
  readonly #print: (text: string) => void;
  readonly #listeners = new Set<() => void>();
  readonly #releases: (() => void)[] = [];
  readonly #capabilities: ModuleCapabilities;
  #code: string;
  #error?: string;
  /** The newest code did not run: what draws is the code before it. */
  #unloaded = false;
  /** How often this Worker was given code, and how often it has begun with it. */
  #loads = 0;
  #begun = 0;
  /** The answers this Worker owes, and how often the drawing has looked since it last took a message. */
  #owed = 0;
  #silent = 0;
  #looked = 0;
  #watching?: () => void;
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
  /** What the Worker was given, for the next one. */
  #timeline?: DrawingTimeline;
  readonly #resources = new Map<string, {readonly value: JsonValue | Uint8Array | ArrayBuffer | Blob; readonly kind: 'json' | 'binary' | 'image' | 'font'}>();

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
      for (const handle of this.#handles) this.#releases.push(handle.subscribe(() => { if (!this.disposed) this.#link?.setValues({[handle.descriptor.id]: handle.snapshot.baseValue}); }));
    }
    this.#createWorker = options.createWorker;
    this.#open();
    const shown = () => this.#shown;
    const control: ModuleControl & {readonly surface: DrawingSurface} = {
      kind: 'canvas',
      snapshot: () => ({width: this.width, height: this.height, ...(this.#pointer ? {pointer: true} : {}), ...(this.#error ? {error: this.#error} : {})}) as JsonValue,
      subscribe: listener => { this.#listeners.add(listener); return () => { this.#listeners.delete(listener); }; },
      interact: value => this.#deliver(value),
      get surface() { return shown(); },
    };
    this.#capabilities = new ModuleCapabilities().with(MODULE_CONTROL, control);
  }

  override get capabilities(): ModuleCapabilities { return this.#capabilities; }
  /** The parameters the drawing declares (DEC-100), turned, cabled, bound and saved as any module's. */
  get params(): ParamSurface | undefined { return this.#surface; }
  /** The author's code. */
  get code(): string { return this.#code; }
  /** The last error the code threw, until a frame is drawn without one, and why it was stopped or did not start. */
  get error(): string | undefined { return this.#error; }

  /**
   * What the canvas shows now (DEC-186): its words, whether its picture changed
   * and, with `image`, that picture. Undefined while it has no canvas, and where
   * the code does not answer: within five seconds.
   */
  read(options: {readonly image?: boolean} = {}): Promise<DrawingReading | undefined> {
    if (!this.#attached || this.disposed) return Promise.resolve(undefined);
    return new Promise(resolve => {
      const id = ++this.#read;
      this.#reads.set(id, resolve);
      this.#ask({type: 'read', id, ...(options.image ? {image: true} : {})});
    });
  }

  /** Lend a column table to the Worker by structured clone. It stays out of project JSON; the drawing keeps it, not a copy, for a Worker started again. */
  setTimeline(value: DrawingTimeline | undefined): void {
    if (value && (!Number.isFinite(value.duration) || value.duration < 0 || !Number.isFinite(value.fps) || value.fps <= 0 ||
      !Number.isSafeInteger(value.frames) || value.frames < 1 || Object.values(value.columns).some(column =>
        !(column instanceof Float32Array) || column.length !== value.frames))) throw new RangeError('Invalid drawing timeline or column length.');
    this.#timeline = value;
    this.#post({type: 'timeline', value});
  }

  /**
   * Provide a declared resource. The Worker owns its copy and gives the author
   * a fresh copy of binary data on each read; the drawing keeps `value` itself
   * for a Worker started again, so leave it as it is.
   */
  setResource(key: string, value: JsonValue | Uint8Array | ArrayBuffer | Blob, kind: 'json' | 'binary' | 'image' | 'font' = 'json'): void {
    if (!key || key.length > 128) throw new TypeError('A resource needs a name of 1 to 128 characters.');
    this.#resources.set(key, {value, kind});
    this.#post({type: 'resource', key, value, kind});
  }

  /**
   * Replace the code; the next frame draws with it. Where the code before it
   * was stopped, or does not return within a second, this one starts in a new
   * Worker, and the control has a new `surface`, which needs a canvas of its
   * own.
   */
  setCode(code: string): void {
    this.#code = code;
    this.#error = undefined;
    if (this.#link) { this.#load(); this.#look(); }
    else this.#reopen();
    this.#changed();
  }

  exportOptions(): ModuleOptionsJson {
    return {...this.#fields, code: this.#code, width: this.width, height: this.height,
      ...(this.#handles.length ? {parameters: this.#handles.map(handle => publishedParameterSpec(handle.descriptor)) as unknown as ProjectJson} : {})};
  }

  protected override onDispose(): void {
    for (const release of this.#releases.splice(0)) release();
    this.#close();
    for (const handle of this.#handles) handle.dispose();
    this.#listeners.clear();
    this.#timeline = undefined;
    this.#resources.clear();
  }

  /** Start a Worker with the code and all it was given, and a surface for a canvas that is its own. */
  #open(): void {
    const link: WorkerLink = this.#link = new WorkerLink({
      name: 'drawing', source: DRAWING_PRELUDE, createWorker: this.#createWorker,
      arrived: data => this.#answered(data),
      take: data => this.#receive(data),
      fail: error => this.#fail(error.message, error instanceof MessageStackOverflowError ? error : undefined),
      lost: error => { this.#close(); this.#fail(error.message); },
    });
    this.#loads = this.#begun = 0;
    this.#unloaded = false;
    const {data = {}, layers = []} = this.#fields;
    this.#post({type: 'fields', fields: data, layers});
    link.setValues(Object.fromEntries(this.#handles.map(handle => [handle.descriptor.id, handle.snapshot.baseValue])), {silent: true});
    if (this.#timeline) this.#post({type: 'timeline', value: this.#timeline});
    for (const [key, resource] of this.#resources) this.#post({type: 'resource', key, ...resource});
    this.#load();
    // Another object, by which whoever shows the drawing sees that it needs another canvas.
    this.#shown = {
      attach: (canvas, shown) => this.#attach(canvas, shown),
      frame: () => this.#frame(),
      resize: shown => this.#post({type: 'resize', ...shown}),
      freeze: seconds => {
        if (seconds !== null && (!Number.isFinite(seconds) || seconds < 0)) throw new RangeError('A reference frame needs a nonnegative position in seconds.');
        this.#hold = seconds;
        this.#dirty = true;
        if (seconds !== null) this.#frame();
      },
      read: options => this.read(options),
      pointer: (event, gesture) => this.#point(event, gesture),
      statistics: () => ({frames: this.#frames, dropped: this.#dropped, fps: this.#fps, drawMs: this.#drawMs}),
    };
  }

  /** Open again, after the Worker before it was ended. */
  #reopen(): void { try { this.#open(); } catch (error) { this.#fail(error instanceof Error ? error.message : String(error)); } }

  /** End the Worker and what waits for it. */
  #close(): void {
    this.#link?.end();
    this.#link = undefined;
    this.#watching?.();
    this.#watching = undefined;
    this.#owed = this.#silent = 0;
    this.#attached = this.#drawing = this.#pointer = false;
    const reads = [...this.#reads.values()];
    this.#reads.clear();
    for (const resolve of reads) resolve(undefined);
  }

  #load(): void {
    this.#loads++;
    this.#ask({type: 'load', code: this.#code});
  }

  /** Post what the Worker answers, and see that the answer comes. */
  #ask(data: ThreadData): void {
    this.#owed++;
    this.#watching ??= wakeEvery(LOOK, () => {
      // A page that slept, or was busy itself, is called for all it missed at once: that is one look.
      const now = performance.now();
      if (now - this.#looked < LOOK / 2) return;
      this.#looked = now;
      this.#silent++;
      this.#look();
    });
    this.#post(data);
  }

  #answered(data: ThreadData): void {
    this.#silent = 0;
    if (data.type === 'loading') this.#begun++;
    else if (data.type === 'loaded' || data.type === 'drawn' || data.type === 'read') this.#owed--;
  }

  /** End a Worker whose code does not return. Code it was given meanwhile, and has not begun with, is not to blame: that starts at once. */
  #look(): void {
    if (!this.#owed) { this.#watching?.(); this.#watching = undefined; this.#silent = 0; return; }
    const replaced = this.#begun > 0 && this.#begun < this.#loads, limit = replaced ? REPLACED : LIMIT;
    if (this.#silent * LOOK <= limit) return;
    this.#close();
    if (replaced) {
      this.#reopen();
      this.fail(new Error('canvas: its code did not return and was stopped. The new code runs instead.'));
      this.#changed();
    } else this.#fail(`its code did not return for ${LIMIT / 1000} seconds and was stopped. New code starts the drawing again.`);
  }

  #attach(canvas: unknown, shown: {readonly width: number; readonly height: number; readonly ratio?: number}): () => void {
    const target = canvas as Transferable;
    if (this.#attached) throw new Error('This drawing already has a canvas.');
    if (typeof target.transferControlToOffscreen !== 'function') {
      this.#fail('This browser cannot draw off the page: it has no OffscreenCanvas.');
      return () => {};
    }
    const link = this.#link;
    // Stopped: it shows nothing until it is given new code.
    if (!link) return () => {};
    const offscreen = target.transferControlToOffscreen();
    this.#attached = true;
    this.#dirty = true;
    this.#start = Date.now();
    this.#sample = this.#frames;
    link.post({type: 'canvas', canvas: offscreen, ...shown}, [offscreen]);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      if (this.#link !== link) return;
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
    this.#ask({type: 'frame', frame});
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
    const port = new NoteInputPort({accept: event => { this.#link?.tell({type: 'note', event}); }});
    this.addPort(port, {id: port.id, label: 'live or scheduled notes for noteEvent(event)', kind: 'note', direction: 'input'});
    return port;
  }

  /** What a pointer did, with the time of its gesture as heard, or now where no audio clock can place it. */
  #point(event: DrawingPointer, gesture?: {readonly timeStamp: number}): void {
    if (!this.#pointer) return;
    let time = 0;
    try { time = gesture ? inputClockFor(this.audio()).timeOfEvent(gesture) : this.clock.now(); }
    catch { try { time = this.clock.now(); } catch { /* A drawing without a clock reads 0. */ } }
    this.#link?.tell({type: 'pointer', event: {...event, time}});
  }

  #deliver(value: Message): void {
    const values = value.atoms.map(atom => atom.value);
    this.#link?.tell({type: 'message', selector: value.selector, values}, values);
  }

  /** Post what is more than an event, after which a held frame is drawn again. */
  #post(data: ThreadData): void {
    if (this.disposed) return;
    if (data.type !== 'frame') this.#dirty = true;
    try { this.#link?.post(data); } catch (error) { this.#fail(error instanceof Error ? error.message : String(error)); }
  }

  #receive(data: ThreadData): void {
    if (this.disposed) return;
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
      if (data.error) this.#threw(data.error);
      else if (this.#error !== undefined && !this.#unloaded) { this.#error = undefined; this.#changed(); }
      return;
    }
    if (data.type === 'loaded') {
      if (data.error) { this.#unloaded = true; this.#threw(data.error); return; }
      const pointer = data.pointer === true, changed = pointer !== this.#pointer || this.#error !== undefined;
      this.#pointer = pointer;
      this.#error = undefined;
      this.#unloaded = false;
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
      this.ignored({port: 'control', message: message(selector, values.map(scriptAtom)), takes: scriptHandlerFor(selector, values[0], CALLED)});
      return;
    }
    if (data.type === 'error') this.#fail(workerError(data.error, 'Drawing error').message);
  }

  /** Tell what a frame or the code itself threw: once while it stays the same, frame after frame, and not again what the exchange with the Worker has told. */
  #threw(thrown: unknown): void {
    const error = workerError(thrown, 'Drawing error');
    if (error.message !== this.#error && !(error instanceof MessageStackOverflowError)) this.#fail(error.message);
  }

  #fail(text: string, error: Error = new Error(`canvas: ${text}`)): void {
    this.#error = text;
    this.#changed();
    this.fail(error);
  }

  #changed(): void {
    for (const listener of [...this.#listeners]) { try { listener(); } catch { /* A listener cannot stop a drawing. */ } }
    this.changed();
  }
}

