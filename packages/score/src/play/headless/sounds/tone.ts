import {isOfflineModuleContext} from '@webmusic/kernel/module';
import type {HeadlessSynth} from '../audio-contracts';
import {reportPlaybackOperationFailure} from '../playback-events';
import type {SoundOptions} from './contracts';

// Sound.tone (DEC-233): a Tone.js instrument as a Sound. Nothing here imports
// Tone.js; the types below name the public members that tell its instruments apart.

interface ToneInstrumentBase {
  connect(destination: AudioNode): unknown;
  disconnect(destination?: AudioNode): unknown;
  dispose(): unknown;
  readonly disposed?: boolean;
  readonly context?: {readonly rawContext?: unknown};
}

/** The instruments of Tone.js that {@link Sound.tone} plays, by kind. */
export interface ToneInstruments {
  /** One voice, let go by time: Synth, AMSynth, FMSynth, MonoSynth, DuoSynth, MembraneSynth, MetalSynth and PluckSynth. */
  monophonic: ToneInstrumentBase & {
    triggerAttack(frequency: number, time?: number, velocity?: number): unknown;
    triggerRelease(time?: number): unknown;
    readonly frequency?: {cancelScheduledValues?(time: number): unknown};
    readonly portamento?: unknown;
    readonly releaseAll?: never;
    /** A NoiseSynth plays no pitch: use `Sound.noise()`, or `Sound.custom()` around it. */
    readonly noise?: never;
  };
  /** PolySynth: a voice for each note, let go by its frequency. */
  polyphonic: ToneInstrumentBase & {
    triggerAttack(frequency: number, time?: number, velocity?: number): unknown;
    triggerRelease(frequency: number, time?: number): unknown;
    releaseAll(time?: number): unknown;
    readonly maxPolyphony: number;
  };
  /** Sampler: every sample of a key is let go at once. */
  sampler: ToneInstrumentBase & {
    triggerAttack(frequency: number, time?: number, velocity?: number): unknown;
    triggerRelease(frequency: number, time?: number): unknown;
    releaseAll(time?: number): unknown;
    readonly loaded: boolean;
  };
}

/** How a Tone.js instrument takes and lets go its notes. */
export type ToneInstrumentKind = keyof ToneInstruments;

/** Makes a new instrument in the AudioContext it is given. Called once for each connection. */
export type ToneInstrumentFactory<
  K extends ToneInstrumentKind = ToneInstrumentKind,
  I extends ToneInstruments[K] = ToneInstruments[K],
> = (context: AudioContext) => I;

export interface ToneSoundOptions<
  K extends ToneInstrumentKind = ToneInstrumentKind,
  I extends ToneInstruments[K] = ToneInstruments[K],
> extends SoundOptions {
  /** `monophonic` for one voice, `polyphonic` for a PolySynth, `sampler` for a Sampler. Refused where the instrument is of another kind. */
  readonly kind: K;
  /** Settles once the instrument can sound, for example `() => Tone.loaded()` for a Sampler. `Sound.ready` waits for it. */
  readonly ready?: (instrument: I) => PromiseLike<unknown>;
}

/** A note is handed to Tone.js this long before its time, and can be taken back until then. */
const LEAD_SECONDS = 0.05;
/** The least time Tone.js needs between two attacks of one voice, and between an attack and its release. */
const STEP_SECONDS = 0.001;
/** Onsets closer than this are one onset, as they are to Tone.js. */
const SAME_TIME = 1e-6;
/**
 * Firefox has no `cancelAndHoldAtTime`. Tone.js asks an AudioParam for it when
 * a note starts or ends exactly where the last curve of an envelope or a glide
 * ends, and at 0: the note is then lost, or never let go. There the times given
 * to Tone.js lie a few microseconds late, less than a sample, and each moment by
 * another amount than those before it. The amounts do not rise in equal steps,
 * which a curve shortened by one of them would follow. Notes in time with the
 * envelope then keep clear of its curves; only by rare chance do two still meet.
 * A release has the smallest amount, and stays before an attack.
 */
const RELEASE_APART_SECONDS = 3e-6;
const ATTACK_APART_SECONDS = [6e-6, 12e-6, 9e-6, 18e-6, 15e-6] as const;
/** How often a context that stands still is asked whether it runs. */
const POLL_MS = 50;
/** A timer for longer than this many milliseconds fires at once: it is set again. */
const LONGEST_TIMER = 2 ** 31 - 1;

interface Strike {
  readonly midi: number;
  readonly frequency: number;
  readonly level: number;
  readonly onset: number;
  /** When it was to end as it was given: a player may strike the key again a moment before it lets this go. */
  readonly planned: number;
  /** When it is let go. */
  end: number;
  /** Whether its attack has still to be handed over. */
  waiting: boolean;
  /** The time Tone.js was given for its attack. */
  at?: number;
  /** When a later strike takes the voice of a monophonic instrument from it. */
  lostAt: number;
}

const KINDS: readonly ToneInstrumentKind[] = ['monophonic', 'polyphonic', 'sampler'];
/** The last strike each monophonic instrument was given, through whatever Sound: Tone.js refuses an earlier one. */
const lastStrikes = new WeakMap<object, Strike>();
/** The last moment each instrument was given an attack for, and which amount it had. */
const lastMoments = new WeakMap<object, {at: number; turn: number}>();
let struck = 0;

/** The key a Sampler files a frequency under. */
const samplerKey = (strike: Strike): number => Math.round(69 + 12 * Math.log2(strike.frequency / 440));

export function assertToneKind(kind: unknown): asserts kind is ToneInstrumentKind {
  if (!KINDS.includes(kind as ToneInstrumentKind)) {
    throw new TypeError(`Sound.tone: options.kind is 'monophonic', 'polyphonic' or 'sampler', not ${JSON.stringify(kind)}.`);
  }
}

/** Refuse what is not an instrument of this kind. */
export function assertToneInstrument(instrument: unknown, kind: ToneInstrumentKind): void {
  const found = instrument as {[name: string]: unknown} | null | undefined;
  if (['triggerAttack', 'triggerRelease', 'connect', 'disconnect', 'dispose'].some(name => typeof found?.[name] !== 'function')) {
    throw new TypeError('Sound.tone: this is not a Tone.js instrument, or a function that makes one.');
  }
  if ('noise' in found!) {
    throw new TypeError('Sound.tone: a NoiseSynth plays no pitch. Use Sound.noise(), or Sound.custom() around the NoiseSynth.');
  }
  const actual = typeof found!.releaseAll !== 'function' ? 'monophonic' : 'maxPolyphony' in found! ? 'polyphonic' : 'sampler';
  if (actual !== kind) throw new TypeError(`Sound.tone: this instrument is ${actual}, not ${kind}. Pass {kind: '${actual}'}.`);
}

/**
 * Plays one Tone.js instrument for `Sound.tone()`. Attacks and releases wait
 * here until shortly before their time, because Tone.js takes none back.
 */
export class ToneSoundBackend<K extends ToneInstrumentKind, I extends ToneInstruments[K]> implements HeadlessSynth {
  /** A Sampler lets go every sample of a key at once. */
  readonly supportsNoteOccurrences: boolean;
  readonly preload?: () => Promise<void>;
  /** Only where the instrument was made here; one that was given is never disposed. */
  readonly dispose?: () => void;
  private readonly instrument: ToneInstruments[ToneInstrumentKind];
  private readonly kind: ToneInstrumentKind;
  private readonly offline: boolean;
  /** Whether the browser cannot hold a value by itself, and times have to lie apart. */
  private readonly apart = typeof AudioParam === 'function' && !('cancelAndHoldAtTime' in AudioParam.prototype);
  private readonly strikes = new Set<Strike>();
  private timer?: ReturnType<typeof setTimeout>;

  constructor(private readonly context: AudioContext, source: I | ToneInstrumentFactory<K, I>, {kind, ready}: ToneSoundOptions<K, I>) {
    const owned = typeof source === 'function';
    const instrument = owned ? source(context) : source;
    this.instrument = instrument;
    this.kind = kind;
    this.offline = isOfflineModuleContext(context) || 'startRendering' in context;
    this.supportsNoteOccurrences = kind !== 'sampler';
    if (ready) this.preload = async () => { await ready(instrument); };
    if (owned) this.dispose = () => { instrument.dispose(); };
    try {
      assertToneInstrument(instrument, kind);
      const raw = instrument.context?.rawContext;
      if (raw !== undefined && raw !== context) {
        throw new Error('Sound.tone: this instrument belongs to another AudioContext than its player. ' +
          'Pass a function that makes it in the context it is given: ' +
          `Sound.tone((context) => new Tone.Synth({context: toneContextOf(context)}), {kind: '${kind}'}), ` +
          'where toneContextOf keeps one new Tone.Context(context) for each AudioContext.');
      }
      if (instrument.disposed) {
        throw new Error('Sound.tone: this instrument has been disposed. A function given to Sound.tone makes a new one for each connection.');
      }
      if (kind === 'polyphonic' && this.offline) {
        throw new Error('Sound.tone: a PolySynth cannot be rendered offline, because it starts its notes by a clock that does not run there. ' +
          'Render with a built-in Sound or a SoundFont.');
      }
    } catch (error) {
      try { this.dispose?.(); } catch { /* The refusal is the error to report. */ }
      throw error;
    }
  }

  connect(destination: AudioNode): () => void {
    this.instrument.connect(destination);
    return () => {
      clearTimeout(this.timer);
      let failure: {error: unknown} | undefined;
      if (!this.instrument.disposed) {
        for (const strike of [...this.strikes]) {
          strike.end = Math.min(strike.end, this.context.currentTime);
          try { this.release(strike); } catch (error) { failure ??= {error}; }
        }
        try { this.instrument.disconnect(destination); } catch { /* The application has already removed this edge. */ }
      }
      this.strikes.clear();
      if (failure) throw failure.error;
    };
  }

  noteOn(midi: number, velocity: number, time: number, durationSeconds: number): Strike {
    let frequency = 440 * 2 ** ((midi - 69) / 12);
    // A PolySynth finds the voice to release by its frequency: none is the same as another, by less than 0.002 cents.
    if (this.kind === 'polyphonic') frequency *= 1 + (struck++ % 1000) * 1e-9;
    const strike: Strike = {
      midi, frequency, level: Math.min(1, Math.max(0, velocity / 127)), onset: time, planned: time + durationSeconds,
      end: Infinity, waiting: true, lostAt: Infinity,
    };
    this.strikes.add(strike);
    try { this.handOver(); } catch (error) {
      // The caller gets no handle to let this one go with.
      strike.end = this.context.currentTime;
      try { this.release(strike); } catch { /* The failed attack is the error to report. */ }
      throw error;
    }
    return strike;
  }

  noteOff(midi: number, time: number): void {
    let failure: {error: unknown} | undefined;
    for (const strike of [...this.strikes]) {
      if (strike.midi === midi) try { this.noteOffById(strike, time); } catch (error) { failure ??= {error}; }
    }
    if (failure) throw failure.error;
  }

  /** Lets one strike go. The earliest of several ends counts; a strike let go before its onset never sounds. */
  noteOffById(handle: unknown, time: number): void {
    const strike = handle as Strike;
    if (!this.strikes.has(strike) || !(time < strike.end)) return;
    strike.end = time;
    try {
      if (strike.waiting ? time <= strike.onset : this.isDue(strike)) this.release(strike);
    } finally {
      // What the release took back is struck again from a timer, so that a pause can let that go first.
      if (this.offline) this.handOver(); else this.arm();
    }
  }

  private isDue(strike: Strike): boolean {
    if (this.offline) return strike.waiting || strike.end < Infinity;
    const running = !this.context.state || this.context.state === 'running';
    if (strike.waiting) return running && strike.onset <= this.context.currentTime + LEAD_SECONDS;
    return strike.end <= this.context.currentTime + (running ? LEAD_SECONDS : 0);
  }

  /** The strike whose attack or release comes next. At one time a key is let go before it is struck again. */
  private next(): Strike | undefined {
    let first: Strike | undefined;
    const time = (strike: Strike) => strike.waiting ? strike.onset : strike.end;
    for (const strike of this.strikes) {
      if (!first || time(strike) < time(first) || (time(strike) === time(first) && first.waiting && !strike.waiting)) first = strike;
    }
    return first;
  }

  /** Give Tone.js all that is due, in order of time. */
  private handOver(): void {
    let failure: {error: unknown} | undefined;
    for (let strike = this.next(); strike && this.isDue(strike); strike = this.next()) {
      try {
        if (strike.waiting) this.attack(strike); else this.release(strike);
      } catch (error) {
        this.strikes.delete(strike);
        failure ??= {error};
      }
    }
    this.arm();
    if (failure) throw failure.error;
  }

  private arm(): void {
    clearTimeout(this.timer);
    const strike = this.next();
    if (!strike || this.offline || this.context.state === 'closed') return;
    const time = strike.waiting ? strike.onset : strike.end;
    if (time === Infinity) return;
    const running = !this.context.state || this.context.state === 'running';
    const delay = running ? Math.max(0, (time - LEAD_SECONDS - this.context.currentTime) * 1000) : POLL_MS;
    this.timer = setTimeout(() => {
      try { this.handOver(); } catch (error) { reportPlaybackOperationFailure('Sound.tone', 'scheduled note', error); }
    }, Math.min(delay, LONGEST_TIMER));
  }

  private attack(strike: Strike): void {
    const {instrument, kind} = this;
    const last = kind === 'monophonic' ? lastStrikes.get(instrument) : undefined;
    if (last?.at !== undefined && last !== strike && Math.abs(strike.onset - last.onset) <= SAME_TIME && last.end > strike.onset) {
      // The first note of a chord has the only voice.
      Object.assign(strike, {waiting: false, at: last.at, lostAt: -Infinity});
      return;
    }
    // Later than the last attack Tone.js still has. One that is handed over again only has to be later than its own.
    const before = last?.waiting && strike.at !== undefined ? strike.at : last?.at;
    const at = Math.max(strike.onset, this.context.currentTime, before === undefined ? 0 : before + STEP_SECONDS);
    // Its end has passed, or its whole length: a page that stood still strikes nothing after the event.
    const missed = strike.at === undefined && strike.planned > strike.onset && strike.planned <= this.context.currentTime;
    if (strike.end <= at || missed) { this.release(strike); return; }
    if (kind === 'sampler' && !this.offline) {
      const held = this.sharing(strike);
      if (held.every(other => other.planned <= at + STEP_SECONDS)) {
        for (const other of held) { other.end = Math.min(other.end, at); this.release(other); }
      }
    }
    instrument.triggerAttack(strike.frequency, this.apart ? at + this.attackApart(at) : at, strike.level);
    Object.assign(strike, {waiting: false, at, lostAt: Infinity});
    if (kind !== 'monophonic') return;
    if (last && last !== strike) last.lostAt = at;
    lastStrikes.set(instrument, strike);
  }

  /** Notes of one chord have one amount; the next moment of the instrument, through whatever Sound, has another. */
  private attackApart(at: number): number {
    const last = lastMoments.get(this.instrument);
    const turn = !last ? 0 : Math.abs(at - last.at) <= SAME_TIME ? last.turn : (last.turn + 1) % ATTACK_APART_SECONDS.length;
    lastMoments.set(this.instrument, {at, turn});
    return ATTACK_APART_SECONDS[turn]!;
  }

  private release(strike: Strike): void {
    const {instrument, kind} = this;
    this.strikes.delete(strike);
    if (strike.at === undefined) return;
    const at = Math.max(strike.end, this.context.currentTime, strike.at + STEP_SECONDS);
    if (at >= strike.lostAt) return;
    const others = this.sharing(strike);
    // A key of a Sampler sounds until its last strike is let go.
    if (kind === 'sampler' && others.some(other => other.at! <= at)) return;
    // Tone.js drops what the voice was given for later: it is handed over again.
    const taken = others.filter(other => other.at! > at);
    for (const other of taken) other.waiting = true;
    if (kind === 'monophonic') {
      const voice = instrument as ToneInstruments['monophonic'];
      voice.triggerRelease(this.apart ? at + RELEASE_APART_SECONDS : at);
      // It keeps their pitch, which the note that fades out would take. A glide is left alone: it may have begun before.
      if (taken.length && !voice.portamento) voice.frequency?.cancelScheduledValues?.(Math.min(...taken.map(other => other.at!)));
    } else (instrument as ToneInstruments['polyphonic']).triggerRelease(strike.frequency, this.apart ? at + RELEASE_APART_SECONDS : at);
  }

  /** The other strikes given to Tone.js that a release of this one ends too: all of one voice, and those of one key of a Sampler. */
  private sharing(strike: Strike): Strike[] {
    if (this.kind === 'polyphonic') return [];
    return [...this.strikes].filter(other => other !== strike && other.at !== undefined
      && (this.kind === 'monophonic' || samplerKey(other) === samplerKey(strike)));
  }
}
