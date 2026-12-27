// SoundModule (DEC-097): any Sound as an instrument in a graph, with a note
// input and an audio output. It owns no player and no timeline: notes arrive
// from whatever is connected, live or scheduled, and are placed on the audio
// clock through the context's Session.
//
// Ownership: the module borrows its context, the Session and, unless
// `soundOwnership` is `owned`, the Sound. It owns its note input, its output
// node and port, its default route and its registration, and releases them
// in `dispose()`, which is repeatable. A producer that disconnects takes its
// own voices with it, including release tails already scheduled.

import {
  AudioOutputPort, MODULE_PLUGIN_VERSION, NoteInputPort, assertStructuredOptions, routeModuleOutput, staysScheduled,
  type ConnectionLease, type ModuleContext, type ModuleHandle, type ModulePort, type NoteEvent, type NoteOutputPort, type ParamSurface,
  type ProjectFactoryRequest, type ProjectJsonObject, type ProjectModuleInstance, type ProjectPluginFactory,
} from '@webmusic/kernel/module';
import {createTickSource, type TickSource} from '@webmusic/kernel/tick';
import type {SynthOwnership} from './audio-contracts';
import {reportPlaybackOperationFailure} from './playback-events';
import {Sound, type WavetableOptions} from './sound';

export interface SoundModuleOptions {
  /** Borrowed. Lends the audio, the Session, the default route and the registry. */
  readonly context: ModuleContext;
  /** The module's ID. Default `sound`. */
  readonly id?: string;
  /** `owned` disposes the Sound with the module; `borrowed`, the default, only disconnects it. */
  readonly soundOwnership?: SynthOwnership;
  /** Stops preparation once aborted. */
  readonly signal?: AbortSignal;
}

/** How long after its onset a note is let go that a Sound without handles can no longer take back: its strike has to come first. */
const RELEASE_AFTER_ONSET_SECONDS = 0.01;
/**
 * How far ahead of its time a release is given to a Sound that cannot take one back, and how often the clock is read for it.
 * Such a Sound may heed the first release of a note alone, so one given with the note would let it ring to its written end after a pause.
 * A render is not paused, and is given them at once.
 */
const RELEASE_AHEAD_SECONDS = 0.1;
const RELEASE_TICK_MS = 25;

interface Occurrence {
  /** What releases this very note; undefined where the Sound releases by pitch, as a SoundFont or a Tone.js Sampler does. */
  handle: unknown;
  pitch: number;
  onset: number;
  /** When it is let go. */
  end: number;
  scheduled: boolean;
  /** Its end is known and the Sound was not told yet. */
  waits?: boolean;
  /** Whether its source follows the Session and ends it itself. */
  follows?: boolean;
  releaseSeconds: number;
  expires: number;
  producer?: NoteOutputPort;
}

/** A Sound played by the notes at its `notes` input, heard at its `output`. */
export class SoundModule implements ModuleHandle {
  readonly id: string;
  readonly sound: Sound;
  /** Notes in. Events on `performance-seconds` play now; `audio-context-seconds` and `session-seconds` are scheduled. */
  readonly notes: NoteInputPort;
  readonly #context: ModuleContext;
  readonly #owned: boolean;
  readonly #signal?: AbortSignal;
  readonly #occurrences = new Map<string, Occurrence>();
  readonly #producers = new WeakMap<NoteOutputPort, number>();
  #nextProducer = 1;
  #output?: GainNode;
  #port?: AudioOutputPort;
  #route?: ConnectionLease;
  #registration?: ConnectionLease;
  #unsubscribe?: () => void;
  #ticks?: TickSource;
  #disposed = false;
  #preparing = false;

  constructor(sound: Sound, options: SoundModuleOptions) {
    if (!(sound instanceof Sound)) throw new TypeError('A SoundModule plays a Sound.');
    if (!options?.context) throw new TypeError('A SoundModule needs a module context.');
    options.signal?.throwIfAborted();
    this.id = options.id ?? 'sound';
    this.sound = sound;
    this.#context = options.context;
    this.#owned = options.soundOwnership === 'owned';
    this.#signal = options.signal;
    this.notes = new NoteInputPort({
      accept: (event, producer) => this.#accept(event, producer),
      disconnect: producer => this.#cancelWhere(entry => entry.producer === producer),
    }, {id: 'notes'});
    try {
      this.#registration = this.#context.registry.register(this);
      // A command to the Session retires what was scheduled, but where playback goes on a note whose source follows it; live notes stay.
      this.#unsubscribe = this.#context.session?.scheduling.subscribe(event => {
        if (event.type !== 'invalidate' && event.type !== 'dispose') return;
        this.#cancelWhere(entry => entry.scheduled && !(event.type === 'invalidate' && staysScheduled(entry, event.cause)));
      });
    } catch (error) { try { this.dispose(); } catch { /* The creation failure is the one to report. */ } throw error; }
  }

  get disposed(): boolean { return this.#disposed; }
  /** The Sound's parameters. */
  get params(): ParamSurface { return this.sound.params; }
  getPort(name: string): AudioOutputPort | undefined { return name === 'output' ? this.#port : undefined; }
  ports(): readonly ModulePort[] { return this.#port ? [this.notes, this.#port] : [this.notes]; }

  /** Create the output and its default route. Nothing is allocated before this, or before the first note. */
  prepare(): void {
    if (this.#disposed) throw new Error('The sound module has been disposed.');
    this.#signal?.throwIfAborted();
    if (this.#port) return;
    if (this.#preparing) throw new Error('Sound module preparation cannot re-enter.');
    this.#preparing = true;
    let candidate: GainNode | undefined;
    let candidatePort: AudioOutputPort | undefined;
    let candidateRoute: ConnectionLease | undefined;
    try {
      candidate = this.#context.audio.prepare().createGain();
      this.sound.connect(candidate);
      candidatePort = new AudioOutputPort(candidate, {id: 'output'});
      candidateRoute = routeModuleOutput(this.#context, this, candidatePort);
      this.#signal?.throwIfAborted();
      if (this.#disposed || !candidateRoute.active) throw new Error('Sound module preparation was cancelled.');
      this.#output = candidate; this.#port = candidatePort; this.#route = candidateRoute;
    } catch (error) {
      for (const cleanup of [() => candidateRoute?.release(), () => candidatePort?.dispose(),
        () => this.#disposed && this.#owned ? this.sound.dispose() : this.sound.disconnect(), () => candidate?.disconnect()]) {
        try { cleanup(); } catch { /* The preparation failure is the one to report. */ }
      }
      throw error;
    } finally { this.#preparing = false; }
  }

  dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    let failure: unknown;
    for (const cleanup of [() => this.#unsubscribe?.(), () => this.notes.dispose(), () => this.#route?.release(),
      () => this.#registration?.release(), () => this.#port?.dispose(),
      () => this.#owned ? this.sound.dispose() : this.sound.disconnect(), () => this.#output?.disconnect()]) {
      try { cleanup(); } catch (error) { failure ??= error; }
    }
    this.#ticks?.dispose();
    this.#occurrences.clear();
    if (failure !== undefined) throw failure;
  }

  #now(): number { return this.#context.audio.peek()?.currentTime ?? 0; }

  #accept(event: NoteEvent, producer?: NoteOutputPort): void {
    if (this.#disposed) return;
    let producerId = producer ? this.#producers.get(producer) : 0;
    if (producer && producerId === undefined) { producerId = this.#nextProducer++; this.#producers.set(producer, producerId); }
    // Two producers may use the same labels, such as two copies of one component.
    const key = JSON.stringify([producerId, event.sourceId, event.occurrenceId]);
    const held = this.#occurrences.get(key);
    // A disconnect supplies the original attack event. Cancellation is always
    // immediate, whatever its old timestamp, axis or scheduling epoch.
    if (event.gate === 'cancel') {
      if (held) {
        this.#occurrences.delete(key);
        this.#withdraw(held, this.#now());
      }
      return;
    }
    // Only a note that is held here is let go, in whatever epoch it began.
    if (event.gate === 'off' && !held) return;
    const scheduled = event.axis !== 'performance-seconds';
    const binding = this.#context.session?.scheduling;
    if (event.axis !== 'performance-seconds' && event.axis !== 'audio-context-seconds' && event.axis !== 'session-seconds') {
      throw new TypeError(`A sound module cannot place notes on the ${event.axis} axis.`);
    }
    if (event.axis === 'session-seconds' && !binding) throw new TypeError('The session-seconds note axis requires a Session.');
    if (event.gate === 'on' && scheduled && binding && (event.epoch !== binding.epoch || binding.snapshot.phase !== 'ready')) return;
    if (event.axis === 'session-seconds' && binding!.snapshot.paused) return;
    this.prepare();
    const now = this.#context.audio.peek()!.currentTime;
    this.#releaseDue(now);
    for (const [id, entry] of this.#occurrences) if (entry.expires <= now) this.#occurrences.delete(id);
    const requested = !scheduled ? now : event.axis === 'audio-context-seconds' ? event.time : binding!.clock.timeAt(event.time);
    if (!Number.isFinite(requested)) throw new RangeError('A note time must map to finite audio seconds.');
    const time = Math.max(now, requested, 0);
    if (event.gate === 'on') {
      if (this.#occurrences.has(key)) return;
      const pitch = event.pitch.midi + (event.pitch.cents ?? 0) / 100;
      const frequency = 440 * 2 ** ((pitch - 69) / 12);
      if (!Number.isFinite(frequency) || frequency <= 0) throw new RangeError('A note pitch must map to a finite positive frequency.');
      // What ends by then is let go first: a key is not struck and then released at one time.
      this.#releaseDue(time);
      const handle = this.sound.noteOn(pitch, event.velocity * 127, time, Infinity);
      this.#occurrences.set(key, {handle, pitch, onset: time, end: Infinity, scheduled, follows: event.follows, producer, expires: Infinity,
        releaseSeconds: this.sound.params.get('releaseSeconds')?.snapshot.baseValue ?? 0});
    } else if (held && held.expires === Infinity) {
      held.end = time;
      if (time > now + RELEASE_AHEAD_SECONDS && !this.sound.supportsScheduledCancellation && !('startRendering' in this.#context.audio.peek()!)) this.#wait(held);
      else this.#release(held, time);
      // Exact handles are kept until their tails finish, so a seek or a
      // disconnect can still cancel a release scheduled in the future.
      held.expires = time + held.releaseSeconds;
    }
  }

  #wait(entry: Occurrence): void {
    entry.waits = true;
    this.#ticks ??= this.#context.audio.createTickSource?.(RELEASE_TICK_MS)
      ?? createTickSource({intervalMs: RELEASE_TICK_MS, context: this.#context.audio.peek()});
    if (!this.#ticks.running) this.#ticks.start(() => {
      try { this.#releaseDue(this.#now() + RELEASE_AHEAD_SECONDS); }
      catch (error) { reportPlaybackOperationFailure('SoundModule', 'noteOff', error); }
    });
  }

  /** Give the Sound the releases that waited and come at or before `until`, in their order. */
  #releaseDue(until: number): void {
    if (!this.#ticks?.running) return;
    const waiting = [...this.#occurrences.values()].filter(entry => entry.waits), due = waiting.filter(entry => entry.end <= until);
    if (due.length === waiting.length) this.#ticks.stop();
    const now = this.#now();
    let failure: unknown;
    for (const entry of due.sort((a, b) => a.end - b.end)) {
      entry.waits = false;
      try { this.#release(entry, Math.max(now, entry.end)); } catch (error) { failure ??= error; }
    }
    if (failure !== undefined) throw failure;
  }

  /** End a note now, its later release with it; a Sound that cannot withdraw one, such as a MIDI output, releases it. */
  #withdraw(entry: Occurrence, now: number): void {
    if (this.sound.supportsScheduledCancellation) this.sound.cancelScheduledNote(entry.handle, now);
    else this.#release(entry, entry.handle === undefined && entry.onset > now ? entry.onset + RELEASE_AFTER_ONSET_SECONDS : now);
  }

  /** Let a note go. Without a handle its pitch is released, unless another note held at that time still needs it. */
  #release(entry: Occurrence, time: number): void {
    if (entry.handle !== undefined) { this.sound.noteOffById(entry.handle, time); return; }
    for (const other of this.#occurrences.values()) {
      if (other !== entry && other.handle === undefined && other.pitch === entry.pitch && other.onset < time && other.end > time) return;
    }
    this.sound.noteOff(entry.pitch, time);
  }

  #cancelWhere(matches: (entry: Occurrence) => boolean): void {
    const now = this.#now();
    let failure: unknown;
    for (const [key, entry] of this.#occurrences) {
      if (!matches(entry)) continue;
      this.#occurrences.delete(key);
      try { this.#withdraw(entry, now); } catch (error) { failure ??= error; }
    }
    if (failure !== undefined) throw failure;
  }
}

function wavetableOptions(config: ProjectJsonObject): WavetableOptions {
  const coefficients = (key: 'real' | 'imag'): number[] | undefined => {
    const value = config[key];
    if (value === undefined) return undefined;
    if (!Array.isArray(value) || value.length < 2 || value.length > 4096 ||
      Array.from(value).some(item => typeof item !== 'number' || !Number.isFinite(item) || !Number.isFinite(Math.fround(item)))) {
      throw new RangeError(`Wavetable ${key} must contain 2–4096 finite Float32 coefficients.`);
    }
    return [...value] as number[];
  };
  let real = coefficients('real');
  let imag = coefficients('imag');
  real ??= imag ? new Array<number>(imag.length).fill(0) : [0, 1, 0.5, 0.25, 0.12];
  imag ??= new Array<number>(real.length).fill(0);
  if (real.length !== imag.length) throw new RangeError('Wavetable real and imag must have equal lengths.');
  const options: WavetableOptions = {real, imag};
  for (const key of ['gain', 'attackSeconds', 'decaySeconds', 'sustainLevel', 'releaseSeconds'] as const) {
    const value = config[key];
    if (value === undefined) continue;
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 ||
      (key === 'sustainLevel' && value > 1) || (key === 'gain' && !Number.isFinite(Math.fround(value)))) {
      throw new RangeError(`Invalid wavetable ${key}.`);
    }
    options[key] = value;
  }
  return options;
}

const WAVEFORMS: readonly OscillatorType[] = ['sine', 'square', 'sawtooth', 'triangle'];

/** The module type a {@link SoundModule} is saved as. */
export const SOUND_MODULE_TYPE = 'webmusic.sound';

/**
 * The project plugin that restores a {@link SoundModule}. A record's `sound`
 * names which Sound it plays: `wavetable` (the default) with `real` and
 * `imag` coefficients, `gain` and the ADSR times, or `oscillator` with a
 * `waveform`. Its parameters are saved as the record's `params`.
 */
export function soundModulePlugin(): ProjectPluginFactory {
  return Object.freeze({
    id: SOUND_MODULE_TYPE,
    version: MODULE_PLUGIN_VERSION,
    create({context, record, signal}: ProjectFactoryRequest): ProjectModuleInstance {
      signal.throwIfAborted();
      assertStructuredOptions(record.config);
      const kind = record.config.sound ?? 'wavetable';
      let sound: Sound;
      let saved: ProjectJsonObject;
      if (kind === 'wavetable') {
        const options = wavetableOptions(record.config);
        sound = Sound.wavetable(options);
        saved = {sound: 'wavetable', real: [...options.real!], imag: [...options.imag!]};
      } else if (kind === 'oscillator') {
        const waveform = record.config.waveform ?? 'sine';
        if (!WAVEFORMS.includes(waveform as OscillatorType)) throw new RangeError('An oscillator waveform is sine, square, sawtooth or triangle.');
        sound = Sound.oscillator({type: waveform as OscillatorType});
        saved = {sound: 'oscillator', waveform: waveform as string};
      } else throw new RangeError('A sound module plays a wavetable or an oscillator.');
      let module: SoundModule;
      try { module = new SoundModule(sound, {context, id: record.id, soundOwnership: 'owned', signal}); }
      catch (error) { sound.dispose(); throw error; }
      return {
        module,
        ports: [{id: 'notes', direction: 'input', kind: 'note'}, {id: 'output', direction: 'output', kind: 'audio'}],
        exportConfig: () => ({...record.config, ...saved}),
        dispose: () => module.dispose(),
      };
    },
  });
}
