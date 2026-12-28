// Shared buffers and the modules that use them (DEC-077, DEC-097): a named
// buffer, a player and a recorder of it, and a microphone input. A buffer is
// named within one AudioContext; every module that names it reads the same
// samples and hears when they change.
//
// Ownership: a BufferModule owns its entry and removes it on dispose unless
// another module of the same name still owns it; the name then holds again what
// it held before the module declared it. A BufferPlayer owns the
// source nodes it starts; a BufferRecorder owns its capture nodes; a
// MicrophoneInput borrows a microphone stream shared per AudioContext and
// stops it with its last user. Each borrows its context.

import {
  AudioOutputPort, ControlModule, GraphModule, MODULE_PLUGIN_VERSION, ProjectModuleUnavailableError, assertStructuredOptions, atomsOf, bang,
  floatAtom, intAtom, isNumberAtom, message, modulePlugin, moduleBaseOptions, routeModuleOutput, symbolAtom,
  type ConnectionLease, type GraphModuleOptions, type JsonValue, type Message, type MessageInputPort, type MessageOutputPort,
  type ModuleEnvironment, type ModuleOptionsJson,
  type ProjectFactoryRequest, type ProjectModuleInstance, type ProjectPluginFactory,
} from '@webmusic/kernel/module';
import {AudioClip} from '../../core';
import {microphoneEndError, microphoneEnded, onMicrophoneEnd} from './microphone-end';

// Keep module IDs on the class. Lowered static field assignments pull the
// recording and microphone graph into consumers of the shared clip clock, and
// so does a lowered private method: what asks for the microphone is a field.

/** What a name holds. `key` is of samples a module declared; `made`, the revision they were put there at, of those and of a take that covers others. */
interface NamedSamples {
  readonly buffer: AudioBuffer;
  readonly revision: number;
  readonly owners: Set<object>;
  readonly key?: string;
  readonly made?: number;
  /** What the name held before, and holds again once these samples have gone. */
  covers?: NamedSamples;
}

/**
 * Named AudioBuffers of one AudioContext. An entry has owners, the BufferModule
 * instances that declare it, and a key describing how it was made; writes by
 * anyone else (a recording, an edit) keep both. While a graph is rebuilt the
 * old and the new module both own it, so a discarded rebuild or the
 * old graph's disposal never removes what the other still uses. A module that
 * declares a name in another way covers what the name held, a host's own buffer
 * or another module's, and gives it back as it goes; a project's does so once
 * its graph is the one that plays.
 */
export class SharedBuffers {
  readonly #entries = new Map<string, NamedSamples>();
  /** The highest revision each name has had: samples that are there again have the one they had. */
  readonly #revisions = new Map<string, number>();
  readonly #listeners = new Map<string, Set<() => void>>();

  get(name: string): AudioBuffer | undefined { return this.#entries.get(name)?.buffer; }
  /** Goes up with every change of `name`, and back with samples that are there again; 0 when it holds nothing. */
  revision(name: string): number { return this.#entries.get(name)?.revision ?? 0; }
  names(): readonly string[] { return [...this.#entries.keys()].sort(); }
  /**
   * True when `name` holds samples nobody made from a declaration (DEC-146):
   * a recording, an edit, or a buffer written without a module that made it.
   * A buffer made empty or loaded from an asset, and not written since, is not.
   */
  edited(name: string): boolean {
    const entry = this.#entries.get(name);
    return !!entry && (entry.key === undefined || entry.revision > entry.made!);
  }

  /** Replace the samples of `name`, keeping its owner. */
  set(name: string, buffer: AudioBuffer): void {
    this.#hold(name, {owners: new Set(), ...this.#entries.get(name), buffer, revision: this.#next(name)});
  }

  /**
   * Add `owner` to the owners of `name`. An entry made the same way (`key`)
   * keeps its samples, so a rebuilt graph keeps what was recorded into it;
   * otherwise `create` makes new samples, over what the name held. Returns the
   * buffer it holds.
   */
  claim(name: string, owner: object, key: string, create: () => AudioBuffer): AudioBuffer {
    const entry = this.#entries.get(name);
    if (entry && entry.key === key) { entry.owners.add(owner); return entry.buffer; }
    const buffer = create(), revision = this.#next(name);
    this.#hold(name, {buffer, revision, owners: new Set([owner]), key, made: revision, covers: entry});
    return buffer;
  }

  /** Put a take over what `name` holds until `owner` releases it, as an app does with those of a document (DEC-146). */
  cover(name: string, owner: object, buffer: AudioBuffer): void {
    const revision = this.#next(name);
    this.#hold(name, {buffer, revision, made: revision, owners: new Set([owner]), covers: this.#entries.get(name)});
  }

  /** True when `name` holds samples made as `key`. */
  madeAs(name: string, key: string): boolean { return this.#entries.get(name)?.key === key; }
  /** True when the samples `name` holds are a module's. A host's own buffer is not declared, nor is a take, also one over a module's samples. */
  declared(name: string): boolean { return this.#entries.get(name)?.key !== undefined; }

  /**
   * Drop `owner`. Samples go with their last owner, and `name` holds again what
   * they covered, or nothing. What was recorded or written meanwhile stays for
   * another module that still declares the name.
   */
  release(name: string, owner: object): void {
    const top = this.#entries.get(name);
    let left = top, above: NamedSamples | undefined;
    for (let entry = top; entry; entry = entry.covers) {
      if (!entry.owners.delete(owner) || entry.owners.size) above = entry;
      else if (above) above.covers = entry.covers;
      else left = entry.covers;
    }
    if (left === top) return;
    const {buffer, revision, made} = top!;
    this.#hold(name, left?.key !== undefined && made !== undefined && revision > made ? {...left, buffer, revision} : left);
  }

  /**
   * Let go of samples no module declares (DEC-146): a take that was recorded
   * or written under `name` and belongs to nothing mounted now. What it
   * covered is there again. A buffer a `BufferModule` declares is left as it
   * is. Returns whether it went.
   */
  forget(name: string): boolean {
    const entry = this.#entries.get(name);
    if (!entry || entry.key !== undefined) return false;
    this.#hold(name, entry.covers);
    return true;
  }

  subscribe(name: string, listener: () => void): () => void {
    let set = this.#listeners.get(name);
    if (!set) { set = new Set(); this.#listeners.set(name, set); }
    set.add(listener);
    return () => { set!.delete(listener); };
  }

  #next(name: string): number {
    const revision = (this.#revisions.get(name) ?? 0) + 1;
    this.#revisions.set(name, revision);
    return revision;
  }
  #hold(name: string, samples: NamedSamples | undefined): void {
    if (samples) this.#entries.set(name, samples); else this.#entries.delete(name);
    for (const listener of [...(this.#listeners.get(name) ?? [])]) { try { listener(); } catch { /* Observers cannot undo a buffer change. */ } }
  }
}

const shared = new WeakMap<BaseAudioContext, SharedBuffers>();
/** The shared buffers of an AudioContext. */
export function sharedBuffersFor(context: BaseAudioContext): SharedBuffers {
  let buffers = shared.get(context);
  if (!buffers) { buffers = new SharedBuffers(); shared.set(context, buffers); }
  return buffers;
}


/** An hour of stereo at 48 kHz is some 1.4 GB: what is longer, a browser may give and not survive the use of. */
const LONGEST_BUFFER = 3600;

function bufferName(what: string, name: unknown): string {
  if (typeof name !== 'string' || !name.trim()) throw new TypeError(`${what} needs the name of its buffer.`);
  return name;
}
function contextOf(what: string, context: GraphModuleOptions['context']): NonNullable<GraphModuleOptions['context']> {
  if (!context) throw new Error(`${what} needs a module context.`);
  return context;
}
/**
 * What disposes `module`. One whose project is given up before it plays lets go
 * of the name with that, and not some turns later as the project is taken
 * apart: whoever gave it up may use the name next.
 */
function untilGivenUp(module: BufferModule, signal: AbortSignal): () => void {
  const givenUp = () => { if (!module.active) module.dispose(); };
  signal.addEventListener('abort', givenUp, {once: true});
  return () => { signal.removeEventListener('abort', givenUp); module.dispose(); };
}

export interface BufferModuleOptions extends GraphModuleOptions {
  /** The buffer's name within its AudioContext. */
  readonly name: string;
  /** How long it starts, silent, when no clip is given: up to 3600, an hour. Default 1. */
  readonly seconds?: number;
  /** The recording it starts with. */
  readonly clip?: AudioClip;
  /**
   * Says how the content was made. A module made with the same key as the one
   * that already holds the name keeps those samples, so a rebuilt graph keeps
   * what was recorded. Defaults to the length and whether a clip was given.
   */
  readonly contentKey?: string;
}
/** What a project's plugin lends a buffer beside its options: the module leaves a name that holds other samples as it is, and says here how to take it. */
const LATER = /* @__PURE__ */ Symbol('later');
interface ProjectBufferOptions extends BufferModuleOptions { readonly [LATER]: {take?: () => void} }

/**
 * Holds a named buffer for the modules that play, record or show it. `size
 * seconds` and `clear` at its `control` input replace it; a bang sends `name
 * seconds channels` from `info`. What the name held before is there again
 * once the module is disposed. Needs a context.
 */
export class BufferModule extends ControlModule {
  static get type() { return 'webmusic.buffer' as const; }
  readonly kind = 'buffer';
  readonly inputs = {control: this.input('control', 'size seconds, clear, bang', value => this.receive(value))};
  readonly outputs = {info: this.output('info', 'name seconds channels')};
  readonly name: string;
  readonly seconds: number;
  readonly #store: SharedBuffers;
  readonly #audio: BaseAudioContext;
  readonly #owner = {};
  readonly #release: () => void;

  constructor(options: BufferModuleOptions) {
    super(BufferModule.type, options);
    this.name = bufferName('A buffer', options?.name);
    contextOf(BufferModule.type, this.context);
    if (options.clip !== undefined && !(options.clip instanceof AudioClip)) throw new TypeError('A buffer starts with an AudioClip.');
    this.seconds = typeof options.seconds === 'number' && options.seconds > 0 ? Math.min(LONGEST_BUFFER, options.seconds) : 1;
    const audio = this.#audio = this.audio();
    this.#store = sharedBuffersFor(audio);
    const clip = options.clip, key = options.contentKey ?? JSON.stringify([this.seconds, clip ? 'clip' : '']);
    const create = () => clip ? clip.toAudioBuffer(audio) : audio.createBuffer(2, Math.max(1, Math.round(this.seconds * audio.sampleRate)), audio.sampleRate);
    const claim = (samples = create) => this.#store.claim(this.name, this.#owner, key, samples);
    const later = (options as Partial<ProjectBufferOptions>)[LATER];
    if (later) {
      // They are made now, so that taking the name is quick, and held no longer than until then.
      let samples: AudioBuffer | undefined = this.buffer && !this.#store.madeAs(this.name, key) ? create() : claim();
      later.take = () => { const mine = samples; samples = undefined; if (mine) claim(() => mine); };
    } else claim();
    this.#release = this.#store.subscribe(this.name, () => this.changed());
  }

  /** The samples the name holds now. */
  get buffer(): AudioBuffer | undefined { return this.#store.get(this.name); }
  /** Replace the buffer with silence of `seconds`, up to 3600. */
  resize(seconds: number): void { this.#silence(Math.min(LONGEST_BUFFER, seconds)); }
  /** Replace the buffer with silence of its own length. */
  clear(): void { this.#silence(this.buffer?.duration ?? this.seconds); }
  #silence(seconds: number): void {
    const audio = this.#audio;
    this.#store.set(this.name, audio.createBuffer(this.buffer?.numberOfChannels ?? 2, Math.max(1, Math.round(seconds * audio.sampleRate)), audio.sampleRate));
  }

  snapshot(): JsonValue {
    const buffer = this.buffer;
    return {name: this.name, seconds: buffer?.duration ?? 0, channels: buffer?.numberOfChannels ?? 0, revision: this.#store.revision(this.name)};
  }
  exportOptions(): ModuleOptionsJson { return {name: this.name, seconds: this.seconds}; }
  protected receive(value: Message): void | false {
    const number = atomsOf(value).find(isNumberAtom)?.value;
    if (value.selector === 'size' && number && number > 0) this.resize(number);
    else if (value.selector === 'clear') this.clear();
    else if (value.selector === 'bang') {
      const buffer = this.buffer;
      this.outputs.info.send(message('list', [symbolAtom(this.name), floatAtom(buffer?.duration ?? 0), intAtom(buffer?.numberOfChannels ?? 0)], value.time));
    } else return false;
  }
  protected override onDispose(): void { this.#release(); this.#store.release(this.name, this.#owner); }
}

export interface BufferUserOptions extends GraphModuleOptions {
  /** The name of the buffer it uses. */
  readonly name: string;
}

/**
 * Plays a named buffer. At its `control` input a number starts at that many
 * seconds; a bang or `play` starts at the loop start; `stop` stops; `loop
 * start end` sets the loop in seconds (end 0 is the buffer's end); `looping
 * 0/1` and `rate r` change how it plays. Starts and stops happen at the
 * message's time, and `done` bangs when a sound that does not loop ends.
 * Needs a context.
 */
export class BufferPlayer extends GraphModule {
  static get type() { return 'webmusic.buffer-player' as const; }
  readonly inputs = {control: this.input('control', 'seconds to start, play, stop, loop start end, looping, rate', value => this.#receive(value))};
  readonly outputs: {readonly done: MessageOutputPort};
  readonly name: string;
  readonly #audio: BaseAudioContext;
  readonly #store: SharedBuffers;
  readonly #output: GainNode;
  readonly #port: AudioOutputPort;
  #source?: AudioBufferSourceNode;
  /** What was told to stop and has not ended, and when it will. */
  readonly #stopping = new Map<AudioBufferSourceNode, number>();
  #loop = {start: 0, end: 0, on: false};
  #rate = 1;
  #route?: ConnectionLease;

  constructor(options: BufferUserOptions) {
    super(BufferPlayer.type, options);
    this.name = bufferName('A buffer player', options?.name);
    contextOf(BufferPlayer.type, this.context);
    const audio = this.#audio = this.audio();
    this.#store = sharedBuffersFor(audio);
    this.#output = audio.createGain();
    this.#port = new AudioOutputPort(this.#output, {id: 'output'});
    this.addPort(undefined, {id: 'output', label: 'audio', kind: 'audio', direction: 'output'});
    this.outputs = {done: this.output('done', 'bang at the end')};
  }

  getPort(id: string): AudioOutputPort | undefined { return id === 'output' ? this.#port : undefined; }
  /** Follow the context's default route until a cord replaces it. */
  prepare(): void { if (!this.disposed && !this.#route) this.#route = routeModuleOutput(contextOf(this.type, this.context), this, this.#port); }

  /** Start at `offset` seconds into the buffer, at `time` (now by default). */
  play(offset = this.#loop.start, time: number = this.#audio.currentTime): void {
    const audio = this.#audio;
    const buffer = this.#store.get(this.name);
    if (!buffer) return;
    this.stop(time);
    const node = audio.createBufferSource();
    node.buffer = buffer;
    node.playbackRate.value = this.#rate;
    node.loop = this.#loop.on;
    node.loopStart = this.#loop.start;
    node.loopEnd = this.#loop.end > this.#loop.start ? this.#loop.end : 0;
    node.connect(this.#output);
    node.onended = () => { if (this.#source === node) { this.#source = undefined; this.outputs.done.send(bang()); } node.disconnect(); };
    node.start(Math.max(audio.currentTime, time), Math.max(0, Math.min(buffer.duration, offset)));
    this.#source = node;
  }
  /** Stop at `time` (now by default). */
  stop(time: number = this.#audio.currentTime): void {
    const at = Math.max(this.#audio.currentTime, time), playing = this.#source;
    this.#source = undefined;
    if (playing) {
      this.#stopping.set(playing, Infinity);
      // It is let go when it has ended: the context's time is not the page's, and in an offline render runs ahead of it or behind.
      playing.onended = () => { this.#stopping.delete(playing); playing.disconnect(); };
    }
    // A start at a later time leaves what sounds going until then.
    for (const [node, until] of this.#stopping) {
      if (until <= at) continue;
      this.#stopping.set(node, at);
      try { node.stop(at); } catch { this.#stopping.delete(node); node.disconnect(); }
    }
  }
  /** Loop between `start` and `end` seconds; an end of 0 is the buffer's end. */
  setLoop(start: number, end = 0): void {
    this.#loop = {start: Math.max(0, start), end: Math.max(0, end), on: true};
    const source = this.#source;
    if (source) { source.loop = true; source.loopStart = this.#loop.start; source.loopEnd = this.#loop.end > this.#loop.start ? this.#loop.end : 0; }
  }
  set looping(on: boolean) { this.#loop = {...this.#loop, on}; if (this.#source) this.#source.loop = on; }
  get looping(): boolean { return this.#loop.on; }
  /** Playback rate; 1 is the recorded speed. */
  setRate(rate: number, time: number = this.#audio.currentTime): void {
    this.#rate = rate;
    this.#source?.playbackRate.setValueAtTime(rate, Math.max(this.#audio.currentTime, time));
  }

  exportOptions(): ModuleOptionsJson { return {name: this.name}; }
  protected override onDispose(): void { this.stop(); this.#route?.release(); this.#port.dispose(); this.#output.disconnect(); }

  #receive(value: Message): void | false {
    const numbers = atomsOf(value).filter(isNumberAtom).map(atom => atom.value);
    const time = value.time ?? this.#audio.currentTime;
    switch (value.selector) {
      case 'int': case 'float': this.play(numbers[0]!, time); return;
      case 'bang': case 'play': case 'start': this.play(this.#loop.start, time); return;
      case 'stop': this.stop(time); return;
      case 'loop': this.setLoop(numbers[0] ?? 0, numbers[1] ?? 0); return;
      case 'looping': this.looping = (numbers[0] ?? 1) !== 0; return;
      case 'rate': this.setRate(numbers[0] ?? 1, time); return;
      default: return false;
    }
  }
}

/**
 * Records its audio `input` into a named buffer. `start` (or 1) at its
 * `control` input records from the beginning; `stop` (or 0) ends it, replaces
 * the buffer with what was recorded and bangs from `done`. Capture runs on a
 * ScriptProcessor, as the Audio recorder does, so no worklet file is needed.
 * Needs a context.
 */
export class BufferRecorder extends GraphModule {
  static get type() { return 'webmusic.buffer-recorder' as const; }
  readonly inputs: {readonly control: MessageInputPort};
  readonly outputs: {readonly done: MessageOutputPort};
  readonly name: string;
  readonly #audio: BaseAudioContext;
  readonly #input: GainNode;
  /** What records now, and the samples the name held when it began. */
  #capture?: {processor: ScriptProcessorNode; silent: GainNode; chunks: Float32Array[][]; frames: number; held?: AudioBuffer};

  constructor(options: BufferUserOptions) {
    super(BufferRecorder.type, options);
    this.name = bufferName('A buffer recorder', options?.name);
    contextOf(BufferRecorder.type, this.context);
    this.#audio = this.audio();
    this.#input = this.#audio.createGain();
    this.addPort(undefined, {id: 'input', label: 'audio to record', kind: 'audio', direction: 'input'});
    this.inputs = {control: this.input('control', 'start or 1, stop or 0', value => {
      const number = atomsOf(value).find(isNumberAtom)?.value;
      if (value.selector === 'start' || (number !== undefined && number !== 0 && value.selector !== 'stop')) this.start();
      else if (value.selector === 'stop' || number === 0) this.stop(value.time);
      else return false;
    })};
    this.outputs = {done: this.output('done', 'bang when recorded')};
  }

  /** True while it captures. */
  get recording(): boolean { return !!this.#capture; }
  getInput(id: string): AudioNode | undefined { return id === 'input' ? this.#input : undefined; }

  start(): void {
    if (this.#capture) return;
    const audio = this.#audio as AudioContext;
    const processor = audio.createScriptProcessor(4096, 2, 2);
    const silent = audio.createGain();
    silent.gain.value = 0;
    const chunks: Float32Array[][] = [[], []];
    const state = {processor, silent, chunks, frames: 0, held: sharedBuffersFor(audio).get(this.name)};
    processor.onaudioprocess = event => {
      for (let channel = 0; channel < 2; channel++) chunks[channel]!.push(Float32Array.from(event.inputBuffer.getChannelData(Math.min(channel, event.inputBuffer.numberOfChannels - 1))));
      state.frames += event.inputBuffer.length;
    };
    this.#input.connect(processor);
    // A ScriptProcessor runs only while its output is connected.
    processor.connect(silent).connect(audio.destination);
    this.#capture = state;
  }
  /** End the recording; the buffer takes what was captured and `done` bangs at `time`. */
  stop(time?: number): void {
    const capture = this.#capture;
    if (!capture) return;
    const audio = this.#audio;
    const {processor, silent, chunks, frames} = capture;
    this.#capture = undefined;
    processor.onaudioprocess = null;
    this.#input.disconnect(processor); processor.disconnect(); silent.disconnect();
    if (!frames) return;
    const buffer = audio.createBuffer(2, frames, audio.sampleRate);
    for (let channel = 0; channel < 2; channel++) {
      let offset = 0;
      for (const chunk of chunks[channel]!) { buffer.copyToChannel(chunk as Float32Array<ArrayBuffer>, channel, offset); offset += chunk.length; }
    }
    sharedBuffersFor(audio).set(this.name, buffer);
    this.outputs.done.send(bang(time));
  }

  exportOptions(): ModuleOptionsJson { return {name: this.name}; }
  protected override onDispose(): void {
    // Where the graph that comes next has declared the name by now, its samples stay: the take was of the graph that goes.
    const capture = this.#capture;
    if (capture && sharedBuffersFor(this.#audio).get(this.name) !== capture.held) capture.frames = 0;
    this.stop();
    this.#input.disconnect();
  }
}

/** The microphone of a context: what was asked for, the stream once it is given, and how many inputs wait for it or use it. */
interface SharedMicrophone { readonly asked: Promise<MediaStream>; stream?: MediaStream; users: number }
const microphones = new WeakMap<BaseAudioContext, SharedMicrophone>();
const stopStream = (stream: MediaStream): void => { for (const track of stream.getTracks()) track.stop(); };

/**
 * The microphone, asked for once per AudioContext and shared, at the audio
 * port `output`. It never follows the default route — wire it on, or it would
 * feed back through the speakers. It is closed until `connect()`, which a page
 * calls when somebody presses something. Needs a context.
 */
export class MicrophoneInput extends GraphModule {
  static get type() { return 'webmusic.microphone' as const; }
  readonly #audio: AudioContext;
  readonly #output: GainNode;
  readonly #port: AudioOutputPort;
  #source?: MediaStreamAudioSourceNode;
  #shared?: SharedMicrophone;
  #opening?: Promise<void>;
  #offEnd?: () => void;

  constructor(options: GraphModuleOptions = {}) {
    super(MicrophoneInput.type, options);
    contextOf(MicrophoneInput.type, this.context);
    const audio = this.#audio = this.audio() as AudioContext;
    if (typeof audio.createMediaStreamSource !== 'function') throw new TypeError('This audio context cannot take a microphone.');
    this.#output = audio.createGain();
    this.#port = new AudioOutputPort(this.#output, {id: 'output'});
    this.addPort(undefined, {id: 'output', label: 'microphone', kind: 'audio', direction: 'output'});
  }

  /** True once the microphone feeds the output. */
  get open(): boolean { return !!this.#source; }
  getPort(id: string): AudioOutputPort | undefined { return id === 'output' ? this.#port : undefined; }

  /**
   * Ask for the microphone and connect it. Rejects when the browser gives none or the user refuses; it may
   * then be called again. A call while one is under way returns the same promise. When the microphone ends, as
   * one that is unplugged does, the module closes and tells `onError`, and this asks anew.
   */
  connect(): Promise<void> {
    if (this.#source || this.disposed) return Promise.resolve();
    return this.#opening ??= this.#open().finally(() => { this.#opening = undefined; });
  }

  exportOptions(): ModuleOptionsJson { return {}; }
  protected override onDispose(): void {
    this.#port.dispose(); this.#output.disconnect();
    this.#release();
  }

  readonly #open = async (): Promise<void> => {
    const media = typeof navigator !== 'undefined' ? navigator.mediaDevices : undefined;
    if (!media?.getUserMedia) throw new Error('This browser gives no microphone access.');
    const audio = this.#audio;
    let shared = microphones.get(audio);
    if (!shared) microphones.set(audio, shared = {asked: media.getUserMedia({audio: {echoCancellation: false, noiseSuppression: false, autoGainControl: false}}), users: 0});
    // An input that waits is a user already, so one that goes in the meantime does not stop the stream of another.
    shared.users += 1;
    this.#shared = shared;
    try {
      const stream = shared.stream = await shared.asked;
      if (this.disposed) return;
      if (microphoneEnded(stream)) throw microphoneEndError();
      this.#listen();
      audio.addEventListener('statechange', this.#listen);
      this.#offEnd = onMicrophoneEnd(stream, this.#ended);
    } catch (error) {
      this.#release();
      // A refusal is an answer to this request, not to the next one.
      if (microphones.get(audio) === shared) microphones.delete(audio);
      throw error;
    }
  };
  /**
   * Hear the stream through a new node, now and whenever the context runs again. What the microphone gave while the
   * context stood still waits in the node that was there, and everything after it would come that much too late: a second
   * after a pause of a second in WebKit, and some 30 ms in Chromium.
   */
  readonly #listen = (): void => {
    const former = this.#source, stream = this.#shared?.stream;
    if (!stream || (former && this.#audio.state !== 'running')) return;
    this.#source = this.#audio.createMediaStreamSource(stream);
    this.#source.connect(this.#output);
    former?.disconnect();
  };
  /** The stream gives no more sound to anybody: the next to connect, here or in another input, asks for a new one. */
  readonly #ended = (): void => {
    if (microphones.get(this.#audio) === this.#shared) microphones.delete(this.#audio);
    this.#release();
    this.fail(microphoneEndError());
  };
  /** Close, and leave the shared stream, which stops with the last to leave it: at once, or as it arrives when they left before. */
  readonly #release = (): void => {
    this.#audio.removeEventListener('statechange', this.#listen);
    this.#offEnd?.();
    this.#source?.disconnect();
    this.#offEnd = this.#source = undefined;
    const shared = this.#shared;
    if (!shared) return;
    this.#shared = undefined;
    if (--shared.users > 0) return;
    if (microphones.get(this.#audio) === shared) microphones.delete(this.#audio);
    if (shared.stream) stopStream(shared.stream); else shared.asked.then(stopStream, () => { /* None was given. */ });
  };
}

/** What `createBufferPlugins` asks of a host beside the environment of its modules. */
export interface BufferPluginOptions {
  /**
   * What opens the microphone of a project. It is given each `MicrophoneInput` as the project is restored, still
   * closed, and calls its `connect()` when it will: from a press, as a browser expects. What it returns is waited
   * for, so `input => input.connect()` asks while the project is restored, and a refusal then leaves the module
   * unresolved with the reason. Without it nothing would open the module, which is left unresolved and says so.
   */
  readonly microphone?: (input: MicrophoneInput) => void | Promise<void>;
}

/**
 * Project plugins that restore `BufferModule`, `BufferPlayer`,
 * `BufferRecorder` and `MicrophoneInput`. A buffer record names its buffer,
 * and loads the recording of its `source` asset when it has one. Restoring a
 * project opens no microphone by itself: its host says what does, with
 * `options.microphone`.
 */
export function createBufferPlugins(environment: ModuleEnvironment = {}, options: BufferPluginOptions = {}): readonly ProjectPluginFactory[] {
  const unavailable = (error: unknown) => new ProjectModuleUnavailableError(error instanceof Error ? error.message : String(error), {cause: error});
  const buffer: ProjectPluginFactory = Object.freeze({
    id: BufferModule.type, version: MODULE_PLUGIN_VERSION,
    async create(request: ProjectFactoryRequest): Promise<ProjectModuleInstance> {
      const {record, context} = request;
      assertStructuredOptions(record.config);
      let name: string;
      try { name = bufferName('A buffer', record.config.name); } catch (error) { throw unavailable(error); }
      const seconds = typeof record.config.seconds === 'number' && record.config.seconds > 0 ? record.config.seconds : 1;
      const contentKey = JSON.stringify([seconds, record.assets?.source ?? '']);
      // A rebuilt graph keeps what the name already holds; the asset is read only for new content.
      const clip = record.assets?.source && !sharedBuffersFor(context.audio.prepare()).madeAs(name, contentKey) ? await request.resolveAsset('source') : undefined;
      // Given up as the recording arrived: a module made now would take the name from whoever has it next.
      request.signal.throwIfAborted();
      if (clip !== undefined && !(clip instanceof AudioClip)) throw new TypeError('A buffer source asset must resolve to an AudioClip.');
      const options: ProjectBufferOptions = {...moduleBaseOptions(request, environment), name, seconds, contentKey, [LATER]: {}, ...(clip ? {clip} : {})};
      const module = new BufferModule(options);
      return {module, ports: module.describePorts(), exportConfig: () => ({...record.config, ...module.exportOptions()}),
        takeOver: () => options[LATER].take?.(), activate: () => module.activate(), dispose: untilGivenUp(module, request.signal)};
    },
  });
  const microphone: ProjectPluginFactory = Object.freeze({
    id: MicrophoneInput.type, version: MODULE_PLUGIN_VERSION,
    async create(request: ProjectFactoryRequest): Promise<ProjectModuleInstance> {
      assertStructuredOptions(request.record.config);
      let module: MicrophoneInput | undefined;
      try {
        if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) throw new Error('This browser gives no microphone access.');
        if (!options.microphone) throw new Error('This project has a microphone, and its host does not say what opens it.');
        module = new MicrophoneInput(moduleBaseOptions(request, environment));
      } catch (error) { throw unavailable(error); }
      try { await options.microphone(module); }
      catch (error) {
        module.dispose();
        throw new ProjectModuleUnavailableError(`The microphone is unavailable: ${error instanceof Error ? error.message : String(error)}`, {cause: error});
      }
      const created = module;
      return {module: created, ports: created.describePorts(), exportConfig: () => ({...request.record.config}),
        activate: () => created.activate(), dispose: () => created.dispose()};
    },
  });
  return Object.freeze([
    buffer,
    modulePlugin<BufferUserOptions>(BufferPlayer.type, options => new BufferPlayer(options), environment),
    modulePlugin<BufferUserOptions>(BufferRecorder.type, options => new BufferRecorder(options), environment),
    microphone,
  ]);
}
