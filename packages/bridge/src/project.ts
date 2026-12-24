import {registerAudioParticipant} from './audio-participant';
import {Score} from '@webmusic/score';
import {Effect, MidiAccessSource, ScorePlayerModule, ScoreRackModule, Sound, createMidiPlugins, soundModulePlugin} from '@webmusic/score/play/headless';
import {AudioClip} from '@webmusic/audio';
import {AudioClipPlayer, createBufferPlugins, sharedBuffersFor, type BufferPluginOptions} from '@webmusic/audio/play/headless';
import {acquireAudioTimeline, createAnalysisPlugins, type AudioTimelineOptions} from '@webmusic/audio/analyze/headless';
import {InsertChain} from '@webmusic/kernel/effect';
import {Drawing, type ScriptBuffers, createMessagePlugins} from '@webmusic/kernel/message';
import {
  AudioOutputPort, MessageInputPort, NoteInputPort, ParamHandle, ParamSurface, atomsOf, createStructurePlugins, curveFromList, isNumberAtom, normalizeCurve, routeModuleOutput,
  type ConnectionLease, type CurvePoint, type ModuleEnvironment, type ModuleHandle, type ProjectFactoryRequest,
  type ProjectJsonObject, type ProjectModuleInstance, type ProjectPluginFactory,
} from '@webmusic/kernel/module';
import {sequencerPlugin} from '@webmusic/kernel/sequence';
import {SESSION_LFO_WAVEFORMS, SessionLFO, type SessionLFOWaveform} from '@webmusic/kernel/session';

const version = '1.0.0';
const audioOutput = Object.freeze([{id: 'output', direction: 'output' as const, kind: 'audio' as const}]);
const audioInsert = Object.freeze([{id: 'input', direction: 'input' as const, kind: 'audio' as const}, ...audioOutput]);

/**
 * Options of `createWebMusicProjectPlugins`: where module failures go and the
 * clock for timed messages, the Web MIDI the MIDI modules share, and what opens
 * the microphone of a project (see Audio's `BufferPluginOptions`), without which
 * a microphone module stays unresolved.
 */
export interface WebMusicProjectPluginOptions extends BufferPluginOptions {
  /** Where printing, script output and module failures go, and the clock for timed messages; see Kernel's `ModuleEnvironment`. */
  readonly modules?: ModuleEnvironment;
  /** Web MIDI for the MIDI modules; one is made when omitted, and asks for access only when a module needs a device. */
  readonly midi?: MidiAccessSource;
}

/**
 * The standard set (DEC-097): the Bridge's own players, rack, bus, effect and
 * LFO, which need both domains, with the module types each package registers
 * — Kernel's message, structure and sequence modules, Score's MIDI and sound
 * modules, and Audio's buffer modules. Trusted, explicit factories; asset
 * resolution and storage remain application responsibilities.
 */
export function createWebMusicProjectPlugins(options: WebMusicProjectPluginOptions = {}): readonly ProjectPluginFactory[] {
  // A script reads and writes the context's named buffers (DEC-144), unless the host lends its own.
  const environment = {...options.modules, scriptBuffers: options.modules?.scriptBuffers ?? sharedScriptBuffers};
  // One decoded clip per declared recording and staged graph. A new restore owns a
  // new signal, so the old graph can continue playing until replacement succeeds.
  const graphs = new WeakMap<AbortSignal, Map<string, Promise<unknown>>>();
  const recording = (request: ProjectFactoryRequest, role: string) => {
    let cache = graphs.get(request.signal);
    if (!cache) graphs.set(request.signal, cache = new Map());
    const asset = request.asset(role);
    if (!asset) return request.resolveAsset(role);
    const key = JSON.stringify([asset.id, asset.uri, asset.mediaType]);
    const found = cache.get(key);
    if (found) return found;
    const pending = request.resolveAsset(role);
    cache.set(key, pending);
    pending.catch(() => { if (cache.get(key) === pending) cache.delete(key); });
    return pending;
  };
  return Object.freeze([
    {id: 'webmusic.score-player', version, create: createScore},
    {id: 'webmusic.audio-player', version, create: (request: ProjectFactoryRequest) => createAudio({...request, resolveAsset: role => recording(request, role)})},
    {id: 'webmusic.score-rack', version, create: createRack},
    {id: 'webmusic.audio-bus', version, create: (request: ProjectFactoryRequest) => createInsert(request, Effect.gain(number(request.record.config, 'gain', 1)))},
    {id: 'webmusic.effect', version, create: (request: ProjectFactoryRequest) => createInsert(request, effectRecipe(request.record.config))},
    {id: 'webmusic.lfo', version, create: createLfo},
    ...createMessagePlugins(environment).map(factory => factory.id !== Drawing.type ? factory : {
      ...factory, create: (request: ProjectFactoryRequest) => drawingWithData(factory, request, recording),
    }),
    ...createStructurePlugins(environment),
    sequencerPlugin(environment),
    ...createMidiPlugins(options.midi ?? new MidiAccessSource()),
    soundModulePlugin(),
    ...createBufferPlugins(environment, {microphone: options.microphone}),
    // An offline analysis of a named buffer, as a job with one result (DEC-144).
    ...createAnalysisPlugins(environment),
  ]);
}

/** Each drawing has one lease. Only its declared roles reach the drawing's Worker. */
async function drawingWithData(factory: ProjectPluginFactory, request: ProjectFactoryRequest,
  recording: (request: ProjectFactoryRequest, role: string) => Promise<unknown>): Promise<ProjectModuleInstance> {
  const instance = await factory.create(request);
  const drawing = instance.module as Drawing;
  let release: (() => void) | undefined;
  try {
    if (request.asset('timeline')) {
      const clip = await recording(request, 'timeline');
      request.signal.throwIfAborted();
      if (!(clip instanceof AudioClip)) throw new TypeError('A drawing timeline requires a decoded recording.');
      const options = request.record.config.timeline as AudioTimelineOptions | undefined;
      const lease = acquireAudioTimeline(clip, {...options, signal: request.signal});
      release = lease.release;
      const timeline = await lease.ready;
      request.signal.throwIfAborted();
      drawing.setTimeline(timeline.data);
    }
    for (const role of Object.keys(request.record.assets ?? {})) {
      const match = /^(image|font|binary|json)-([a-zA-Z][a-zA-Z0-9_-]{0,95})$/.exec(role);
      if (!match) continue;
      const [, kind, name] = match;
      const asset = await request.resolveAsset(role);
      request.signal.throwIfAborted();
      if (!(asset instanceof Blob || asset instanceof Uint8Array || asset instanceof ArrayBuffer)) throw new TypeError(`Expected bytes for ${role}.`);
      const blob = asset instanceof Blob ? asset : new Blob([asset instanceof Uint8Array ? new Uint8Array(asset) : asset]);
      if (blob.size > 32 * 1024 * 1024) throw new RangeError('A drawing resource must be at most 32 MiB.');
      if (kind === 'image') drawing.setResource(name!, blob, 'image');
      else if (kind === 'json') drawing.setResource(name!, JSON.parse(await blob.text()));
      else drawing.setResource(name!, await blob.arrayBuffer(), kind === 'font' ? 'font' : 'binary');
    }
    request.signal.throwIfAborted();
    return {...instance, dispose: () => { release?.(); return instance.dispose(); }};
  } catch (error) {
    release?.();
    instance.dispose();
    throw error;
  }
}

async function createScore(request: ProjectFactoryRequest): Promise<ProjectModuleInstance> {
  const score = await request.resolveAsset('source');
  request.signal.throwIfAborted();
  if (!(score instanceof Score)) throw new TypeError('The score-player source asset must resolve to a Score.');
  const config = request.record.config;
  const sound = Sound.oscillator({type: waveform(config.waveform)});
  let module: ScorePlayerModule;
  try {
    module = new ScorePlayerModule(score, {
      context: request.context, id: request.record.id, synth: sound, synthOwnership: 'owned', reverb: false,
      offsetSeconds: number(config, 'offsetSeconds', 0), positionScale: number(config, 'positionScale', 1),
    });
  } catch (error) { sound.dispose(); throw error; }
  // Its score's notes as they are committed to sound (DEC-143), for a judge or a lane view.
  return {module, ports: [...audioOutput, {id: 'scored', direction: 'output', kind: 'note'}], childContext: child => child.derive({id: child.id, target: module}),
    exportConfig: () => config, dispose: () => module.dispose()};
}

async function createAudio(request: ProjectFactoryRequest): Promise<ProjectModuleInstance> {
  const clip = await request.resolveAsset('source');
  request.signal.throwIfAborted();
  if (!(clip instanceof AudioClip)) throw new TypeError('The audio-player source asset must resolve to an AudioClip.');
  const {context, record} = request;
  const player = new AudioClipPlayer(clip, {moduleContext: context});
  const volume = new ParamHandle({id: 'volume', unit: 'ratio', range: {min: 0, max: 1}, defaultValue: 1, modulation: 'none'}, {apply: value => player.setVolume(value)});
  const pan = new ParamHandle({id: 'pan', unit: 'ratio', range: {min: -1, max: 1}, defaultValue: 0, modulation: 'none'}, {apply: value => player.setPan(value)});
  const params = new ParamSurface([volume, pan]);
  let route: ConnectionLease | undefined;
  let registration: ConnectionLease | undefined;
  let participant: {release(): void} | undefined;
  let disposed = false;
  const module: ModuleHandle = {
    id: record.id, params,
    get inserts() { return player.insertChain; },
    getPort: name => name === 'output' ? player.peekOutputPort() : undefined,
    prepare: async () => {
      if (disposed) throw new Error('Project audio player has been disposed.');
      await player.preload();
      if (disposed) throw new Error('Project audio player preparation was cancelled.');
      if (!route) {
        const candidate = routeModuleOutput(context, module, player.outputPort);
        if (disposed || !candidate.active) { candidate.release(); throw new Error('Project audio player admission was cancelled.'); }
        route = candidate;
      }
    },
  };
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    clean([() => participant?.release(), () => route?.release(), () => registration?.release(),
      () => volume.dispose(), () => pan.dispose(), () => player.dispose()]);
  };
  try {
    registration = context.registry.register(module);
    participant = context.session ? registerAudioParticipant(context.session, player, {
      offsetSeconds: number(record.config, 'offsetSeconds', 0), positionScale: number(record.config, 'positionScale', 1),
      prepare: () => module.prepare!(),
    }) : undefined;
  } catch (error) { try { dispose(); } catch { /* Preserve creation failure. */ } throw error; }
  return {module, ports: audioOutput, childContext: child => child.derive({id: child.id, target: module}),
    exportConfig: () => record.config, dispose};
}

interface ProjectRackChannelState { volume?: number; pan?: number; muted?: boolean; solo?: boolean }

function rackChannels(config: ProjectJsonObject): Record<string, ProjectRackChannelState> {
  const channels = config.channels ?? {};
  if (channels === null || typeof channels !== 'object' || Array.isArray(channels)) throw new TypeError('Rack channels must be an object keyed by stable module ID.');
  const result: Record<string, ProjectRackChannelState> = Object.create(null);
  for (const [id, value] of Object.entries(channels)) {
    if (!id.trim() || value === null || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('Rack channel state requires a module ID and an object.');
    const fields = value as ProjectJsonObject;
    const state: ProjectRackChannelState = {};
    if (fields.volume !== undefined) {
      const volume = number(fields, 'volume', 1);
      if (volume < 0 || volume > 1) throw new RangeError('Rack channel volume must be in [0, 1].');
      state.volume = volume;
    }
    if (fields.pan !== undefined) {
      const pan = number(fields, 'pan', 0);
      if (pan < -1 || pan > 1) throw new RangeError('Rack channel pan must be in [-1, 1].');
      state.pan = pan;
    }
    for (const key of ['muted', 'solo'] as const) {
      if (fields[key] !== undefined) {
        if (typeof fields[key] !== 'boolean') throw new TypeError(`Rack channel ${key} must be boolean.`);
        state[key] = fields[key];
      }
    }
    result[id] = state;
  }
  return result;
}

function createRack({context, record}: ProjectFactoryRequest): ProjectModuleInstance {
  const channels = rackChannels(record.config);
  const masterVolume = number(record.config, 'masterVolume', 1);
  if (masterVolume < 0 || masterVolume > 1) throw new RangeError('Rack masterVolume must be in [0, 1].');
  const rack = new ScoreRackModule(context, {id: record.id});
  try { rack.setMasterVolume(masterVolume); }
  catch (error) { rack.dispose(); throw error; }
  // A channel that comes has the mix it was saved with, or the one it left with, and `channels` follows what is done to it.
  let here: ReadonlySet<string> = new Set();
  rack.subscribe(() => {
    const before = here;
    here = new Set(rack.list().map(({id}) => id));
    for (const id of here) {
      const {volume, pan, muted, solo} = before.has(id) ? {} : channels[id] ?? {};
      if (volume !== undefined) rack.setVolume(id, volume);
      if (pan !== undefined) rack.setPan(id, pan);
      if (muted !== undefined) rack.mute(id, muted);
      if (solo !== undefined) rack.solo(id, solo);
    }
    for (const {id, volume, pan, muted, solo} of rack.list()) channels[id] = {volume, ...(pan ? {pan} : {}), muted, solo};
  });
  return {
    module: rack, ports: audioInsert, getInput: name => name === 'input' ? rack.input : undefined,
    // The Rack's own way to admit: it hands a channel over to a module that an edit makes again.
    childContext: child => child.derive({id: child.id, target: rack, admit: rack.context.admit}),
    exportConfig: () => ({...record.config, masterVolume: rack.masterVolume, channels: Object.fromEntries(Object.entries(channels).map(([id, state]) => [id, {...state}]))}),
    dispose: () => rack.dispose(),
  };
}

function createInsert({context, record}: ProjectFactoryRequest, recipe: Effect): ProjectModuleInstance {
  let chain: InsertChain | undefined;
  let port: AudioOutputPort | undefined;
  let route: ConnectionLease | undefined;
  let disposed = false;
  let preparing = false;
  const module: ModuleHandle = {
    id: record.id,
    get params() { return chain?.instances[0]?.params; },
    get inserts() { return chain; },
    getPort: name => name === 'output' ? port : undefined,
    prepare: () => {
      if (disposed) throw new Error('Project insert has been disposed.');
      if (chain) return;
      if (preparing) throw new Error('Project insert preparation cannot re-enter.');
      preparing = true;
      let candidate: InsertChain | undefined;
      let candidateRoute: ConnectionLease | undefined;
      let candidatePort: AudioOutputPort | undefined;
      try {
        candidate = new InsertChain(context.audio.prepare());
        candidate.setSlot({id: 'effect', recipe});
        candidatePort = new AudioOutputPort(candidate.output, {id: `${record.id}:output`});
        candidateRoute = routeModuleOutput(context, module, candidatePort);
        if (disposed || !candidateRoute.active) throw new Error('Project insert admission was cancelled.');
        chain = candidate; port = candidatePort; route = candidateRoute;
      } catch (error) {
        try { candidateRoute?.release(); } catch { /* Preserve preparation failure. */ }
        try { candidatePort?.dispose(); } catch { /* Preserve preparation failure. */ }
        try { candidate?.dispose(); } catch { /* Preserve preparation failure. */ }
        throw error;
      } finally { preparing = false; }
    },
  };
  const registration = context.registry.register(module);
  return {
    module, ports: audioInsert, getInput: name => name === 'input' ? chain?.input : undefined,
    childContext: child => child.derive({id: child.id, target: module, admit: null, destination: () => chain?.input}),
    exportConfig: () => record.config,
    dispose: () => {
      if (disposed) return;
      disposed = true;
      clean([() => route?.release(), () => registration?.release(), () => port?.dispose(), () => chain?.dispose()]);
    },
  };
}

function createLfo({context, record}: ProjectFactoryRequest): ProjectModuleInstance {
  let lfo: SessionLFO | undefined;
  let params: ParamSurface | undefined;
  let disposed = false;
  let preparing = false;
  // An LFO that runs with a note (DEC-104) takes the notes that open it: it runs from the first one held to the last
  // one let go, whoever plays them. An occurrence is counted once, so a release that comes twice closes nothing early.
  const held = new Set<string>();
  const follow = () => { try { lfo?.gate(held.size > 0); } catch { /* It may be disposed under a note that is still held. */ } };
  const notes = record.config.run === 'note' ? new NoteInputPort({
    accept: event => {
      if (event.gate === 'on') held.add(event.occurrenceId); else held.delete(event.occurrenceId);
      follow();
    },
    // A cord taken away takes its notes with it.
    disconnect: () => { held.clear(); follow(); },
  }, {id: 'notes'}) : undefined;
  // The cycle it plays when its waveform is `custom` (DEC-105): saved with the module, and drawn into it by a curve
  // cabled to `shape`. A curve that arrives is what the oscillator plays from then on, so drawing one is choosing it.
  let drawn: readonly CurvePoint[] | undefined = savedShape(record.config.shape);
  const shape = new MessageInputPort(value => {
    const curve = curveFromList(atomsOf(value).filter(isNumberAtom).map(atom => atom.value));
    if (!curve) return;
    drawn = curve;
    try { lfo?.setShape(curve); if (value.selector !== 'set') lfo?.setWaveform('custom'); } catch { /* It may be disposed under a curve that is still being drawn. */ }
  }, {id: 'shape'});
  const module: ModuleHandle = {
    id: record.id,
    get params() { return params; },
    ports: () => notes ? [notes, shape] : [shape],
    prepare: () => {
      if (disposed) throw new Error('Project LFO has been disposed.');
      if (lfo) return;
      if (preparing) throw new Error('Project LFO preparation cannot re-enter.');
      if (!context.session) throw new Error('A project LFO requires a Session.');
      const loop = record.config.loop ?? 'repeat';
      if (loop !== 'repeat' && loop !== 'once') throw new TypeError('LFO loop must be repeat or once.');
      // On the Session's clock unless the project says it runs free of it (DEC-104).
      const run = record.config.run ?? 'session';
      if (run !== 'session' && run !== 'free' && run !== 'note') throw new TypeError('LFO run must be session, free or note.');
      preparing = true;
      try {
        const candidate = new SessionLFO(context.audio.prepare(), context.session.scheduling, {
          frequency: number(record.config, 'frequency', 1), phase: number(record.config, 'phase', 0),
          waveform: lfoWaveform(record.config.waveform), loop, run, ...(drawn ? {shape: drawn} : {}),
        });
        if (disposed) { candidate.dispose(); throw new Error('Project LFO preparation was cancelled.'); }
        lfo = candidate;
        params = new ParamSurface([lfo.frequency, lfo.phase, lfo.shapeParam]);
        follow();
      } finally { preparing = false; }
    },
  };
  const registration = context.registry.register(module);
  return {
    module, ports: [{id: 'output', direction: 'output', kind: 'control'}, ...(notes ? [{id: 'notes', direction: 'input' as const, kind: 'note' as const}] : []),
      {id: 'shape', direction: 'input', kind: 'message'}],
    getControl: name => name === 'output' ? lfo?.signal : undefined,
    exportConfig: () => ({...record.config, waveform: lfo?.waveform ?? lfoWaveform(record.config.waveform),
      ...(drawn ? {shape: drawn.map(point => point.bend ? [point.x, point.y, point.bend] : [point.x, point.y])} : {})}),
    dispose: () => { if (disposed) return; disposed = true; held.clear(); clean([() => registration.release(), () => notes?.dispose(), () => shape.dispose(), () => lfo?.dispose()]); },
  };
}

function effectRecipe(config: ProjectJsonObject): Effect {
  const options = config.options ?? {};
  if (options === null || typeof options !== 'object' || Array.isArray(options)) throw new TypeError('Effect options must be an object.');
  const values = options as ProjectJsonObject;
  const numeric = (keys: readonly string[]) => Object.fromEntries(keys.filter(key => values[key] !== undefined).map(key => [key, number(values, key, 0)]));
  // Every one of Kernel's effect types (DEC-158), with the options its recipe names.
  switch (config.type) {
    case 'gain': return Effect.gain(number(values, 'gain', 1));
    case 'panner': return Effect.panner(number(values, 'pan', 0));
    case 'delay': return Effect.delay(numeric(['delaySeconds', 'feedback', 'wet', 'dry']));
    case 'compressor': return Effect.compressor(numeric(['threshold', 'knee', 'ratio', 'attack', 'release']));
    case 'limiter': return Effect.limiter(numeric(['threshold', 'release']));
    case 'reverb': return Effect.reverb(numeric(['seconds', 'decay', 'wet', 'dry']));
    case 'tremolo': return Effect.tremolo(numeric(['frequency', 'depth']));
    case 'chorus': return Effect.chorus(numeric(['delaySeconds', 'frequency', 'depth', 'wet']));
    case 'distortion': return Effect.distortion(numeric(['amount', 'drive', 'wet', 'dry']));
    case 'bitcrusher': return Effect.bitcrusher(numeric(['bits', 'wet', 'dry']));
    case 'filter': {
      const type = values.type ?? 'lowpass';
      if (!['lowpass', 'highpass', 'bandpass', 'lowshelf', 'highshelf', 'peaking', 'notch', 'allpass'].includes(String(type))) throw new TypeError('Unsupported filter type.');
      return Effect.filter({...numeric(['frequency', 'Q', 'gain']), type: type as BiquadFilterType});
    }
    default: throw new TypeError('Unsupported project effect type.');
  }
}

function number(config: ProjectJsonObject, key: string, fallback: number): number {
  const value = config[key] ?? fallback;
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new TypeError(`${key} must be a finite number.`);
  return value;
}

function waveform(value: unknown): Exclude<OscillatorType, 'custom'> {
  const accepted = value ?? 'sine';
  if (!['sine', 'square', 'sawtooth', 'triangle'].includes(String(accepted))) throw new TypeError('Unsupported oscillator waveform.');
  return accepted as Exclude<OscillatorType, 'custom'>;
}

/** An LFO's waveform: an oscillator's, or `custom` for the cycle drawn into it (DEC-105). */
function lfoWaveform(value: unknown): SessionLFOWaveform {
  const accepted = value ?? 'sine';
  if (!(SESSION_LFO_WAVEFORMS as readonly unknown[]).includes(accepted)) throw new TypeError('Unsupported LFO waveform.');
  return accepted as SessionLFOWaveform;
}

/** The drawn cycle an LFO was saved with: points as `[x, y]` or `[x, y, bend]`; none when the record has none. */
function savedShape(value: unknown): readonly CurvePoint[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || !value.every(point => Array.isArray(point) && point.length >= 2 && point.length <= 3 && point.every(item => typeof item === 'number' && Number.isFinite(item)))) {
    throw new TypeError('An LFO\'s shape is a list of [x, y] or [x, y, bend].');
  }
  return normalizeCurve((value as number[][]).map(([x, y, bend]) => ({x: x!, y: y!, bend: bend ?? 0})));
}

function clean(callbacks: readonly (() => void)[]): void {
  let failure: unknown;
  for (const callback of callbacks) { try { callback(); } catch (error) { failure ??= error; } }
  if (failure !== undefined) throw failure;
}

/** The named buffers of a context, as a script reads and writes them (DEC-144): copies in, copies out. The script module copies what it reads, once it knows that it is not too long. */
function sharedScriptBuffers(context: BaseAudioContext): ScriptBuffers {
  const store = sharedBuffersFor(context);
  return {
    read(name) {
      const buffer = store.get(name);
      return buffer ? {sampleRate: buffer.sampleRate, channels: Array.from({length: buffer.numberOfChannels}, (_, index) => buffer.getChannelData(index))} : undefined;
    },
    write(name, sampleRate, channels) {
      const length = Math.max(1, ...channels.map(channel => channel.length));
      const buffer = context.createBuffer(channels.length, length, sampleRate);
      channels.forEach((channel, index) => buffer.getChannelData(index).set(channel));
      store.set(name, buffer);
    },
  };
}
