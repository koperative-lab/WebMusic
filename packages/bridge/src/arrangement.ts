// The arrangement (DEC-145): clip tracks along one Session. Its sequence is a
// Kernel sequence in seconds whose `clip` tracks hold regions — of a named
// buffer, of an asset's recording, or of a score — and it plays each region
// at its place on the Session it is lent: Audio plays buffer regions
// (`playBufferRegion`) and Score plays score regions (`playScoreRegion`), each
// at the clock time of its Session position, as the players do.
//
// Regions are scheduled a little ahead of the Session, through its loop's
// passes: each pass plays them from the loop's start, and cuts them at its
// end. A seek, a play, a pause, another rate or loop and every edit let go of
// what was scheduled and schedule again from where the Session is. Edits
// change the sequence only: a region's buffer, asset or score is never touched.
// A buffer a project declares anew is played on from there too; one recorded
// into is heard the next time a region of it starts.
//
// It is a module in a graph (`webmusic.arrangement`): its `output` plays the
// mix through its context's destination; with `outputs` set, each clip track
// plays from `track<N>` instead, which reaches only what it is cabled to (a
// desk's strip), and the last output takes the tracks past the count.
//
// Ownership: the arrangement owns its document, its gains, its synths and
// the sounds it started; the context, its Session, its buffers and the
// scores and clips it is given are borrowed.

import {
  AudioOutputPort, MUSICAL_TIME, createMusicalTimeSource, messageClockFor, passTimeAt, routeModuleOutput, transportPasses,
  type ConnectionLease, type MessageClock, type ModuleContext, type ModuleHandle, type MusicalTimeSource,
} from '@webmusic/kernel/module';
import {
  CLIP_TRACK, SequenceDocument, addTrack, clipRegionValue, createSequence, insertEvents, moveRegion, regionsBetween, removeRegion,
  splitRegion, trimRegion, updateTrack, type ClipRegion, type Sequence, type SequenceTrack,
} from '@webmusic/kernel/sequence';
import {createMusicalTempo} from '@webmusic/kernel/transport';
import {playBufferRegion, sharedBuffersFor} from '@webmusic/audio/play/headless';
import {createOscillatorSynth, playScoreRegion, type OscillatorSynth} from '@webmusic/score/play/headless';
import type {Score} from '@webmusic/score';

/** Options of `Arrangement`: where it plays, the sequence it starts with, its outputs, what its regions name and how it schedules. */
export interface ArrangementOptions {
  /** Where it plays: its Session's position and clock, its AudioContext and its destination. */
  readonly context: ModuleContext;
  readonly id?: string;
  /** The sequence it starts with: a `Sequence` or its saved JSON. An empty one in seconds when omitted. */
  readonly sequence?: unknown;
  /** How many track outputs it has; 0, the default, plays one mix through `output`. */
  readonly outputs?: number;
  /** A score by the ID a region names. */
  readonly scores?: (id: string) => Score | undefined;
  /** An asset's recording by the ID a region names. */
  readonly clips?: (id: string) => AudioBuffer | undefined;
  /** How many edits undo returns through. Default 100. */
  readonly historyLimit?: number;
  /** How far ahead of the Session regions are scheduled, in seconds. Default 1. */
  readonly lookahead?: number;
  /** Receives what failed while scheduling; a region that cannot play is skipped. */
  readonly onError?: (error: unknown) => void;
  /** The clock that wakes it to schedule; the AudioContext's shared message clock by default. */
  readonly clock?: MessageClock;
}

/** Where a new region comes from and where it goes. */
export interface ArrangementPlacement {
  readonly source: ClipRegion['source'];
  /** Session position it starts at, in seconds. */
  readonly start: number;
  /** Its length; the rest of its buffer or clip from `offset` when omitted, and required for a score. */
  readonly duration?: number;
  readonly offset?: number;
  readonly gain?: number;
  readonly fadeIn?: number;
  readonly fadeOut?: number;
}

const DEFAULT_TEMPO = createMusicalTempo();
/** How often the window ahead is filled, in seconds. */
const PUMP = 0.25;

/**
 * Clip tracks along the Session (DEC-145). Read and edit `document`, or use
 * the edits here; listen with `subscribe`. Plays while the Session plays.
 */
export class Arrangement implements ModuleHandle {
  static readonly type = 'webmusic.arrangement';
  readonly id: string;
  /** The sequence it plays: commit to it, undo and redo, subscribe. */
  readonly document: SequenceDocument;
  readonly #context: ModuleContext;
  readonly #audio: BaseAudioContext;
  readonly #musical: MusicalTimeSource;
  readonly #clock: MessageClock;
  readonly #options: ArrangementOptions;
  readonly #mix: GainNode;
  readonly #ports = new Map<string, AudioOutputPort>();
  readonly #gains = new Map<string, GainNode>();
  readonly #synths = new Map<string, OscillatorSynth>();
  readonly #sounding = new Map<string, {readonly end: number; readonly stop: () => void; readonly source: ClipRegion['source']}>();
  /** The named buffers its regions have played: it hears when they are declared anew. */
  readonly #heard = new Set<string>();
  readonly #listeners = new Set<() => void>();
  readonly #releases: (() => void)[] = [];
  readonly #lookahead: number;
  readonly #outputs: number;
  #route?: ConnectionLease;
  #cancelPump?: () => void;
  #disposed = false;

  constructor(options: ArrangementOptions) {
    const context = options.context;
    this.#options = options;
    this.#context = context;
    this.id = options.id ?? 'arrangement';
    this.#audio = context.audio.prepare();
    // A context without a project's musical time still has a Session: it is read at one tempo.
    const musical = context.capabilities.get(MUSICAL_TIME) ?? (context.session ? createMusicalTimeSource(context.session, () => DEFAULT_TEMPO) : undefined);
    if (!musical) throw new TypeError('An arrangement needs a Session: its context has none.');
    this.#musical = musical;
    this.#clock = options.clock ?? messageClockFor(this.#audio);
    this.#lookahead = Math.max(PUMP * 2, options.lookahead ?? 1);
    this.#outputs = Math.max(0, Math.min(16, Math.floor(options.outputs ?? 0)));
    this.document = new SequenceDocument(options.sequence ?? createSequence({unit: 'seconds', tracks: [{id: 'track1', kind: CLIP_TRACK, label: 'Track 1'}]}),
      {historyLimit: options.historyLimit ?? 100, onListenerError: error => this.#report(error)});
    if (this.document.snapshot.sequence.unit !== 'seconds') {
      this.document.dispose();
      throw new TypeError('An arrangement\'s sequence is in seconds.');
    }
    this.#mix = this.#audio.createGain();
    if (this.#outputs === 0) {
      const output = new AudioOutputPort(this.#mix, {id: 'output'});
      this.#ports.set('output', output);
      this.#route = routeModuleOutput(context, this, output);
    } else {
      for (let index = 1; index <= this.#outputs; index++) {
        const gain = index === 1 ? this.#mix : this.#audio.createGain();
        this.#ports.set(`track${index}`, new AudioOutputPort(gain, {id: `track${index}`}));
      }
    }
    this.#releases.push(this.document.subscribe(() => { this.#restart(); this.#notify(); }));
    // With a Session, its scheduling says when the timeline broke (a play, a pause, a seek, a loop set), and that a
    // command is about to break it. Another tempo moves nothing here: the sequence is in seconds.
    const scheduling = context.session?.scheduling;
    if (scheduling) this.#releases.push(scheduling.subscribe(event => { if (event.type === 'anchor') this.#restart(); else this.#stopAll(); }));
    else { this.#releases.push(this.#musical.subscribe(change => { if (change !== 'tempo') this.#restart(); })); this.#restart(); }
  }

  /** The sequence now. */
  get sequence(): Sequence { return this.document.snapshot.sequence; }
  /** The clip tracks, in order. */
  get tracks(): readonly SequenceTrack[] { return this.sequence.tracks.filter(track => track.kind === CLIP_TRACK); }
  /** Its musical time: position, tempo map, playing. */
  get musicalTime(): MusicalTimeSource { return this.#musical; }
  /** The context it was lent. */
  get context(): ModuleContext { return this.#context; }
  get disposed(): boolean { return this.#disposed; }
  /** How many regions are scheduled or sounding now. */
  get sounding(): number { return this.#sounding.size; }

  /** `output` with one mix, `track<N>` with track outputs. */
  getPort(name: string): AudioOutputPort | undefined { return this.#ports.get(name); }
  /** Told after every change of the sequence. */
  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => { this.#listeners.delete(listener); };
  }

  /** Add a clip track at the end; returns its ID. */
  addTrack(label?: string): string {
    const used = new Set(this.sequence.tracks.map(track => track.id));
    let number = this.sequence.tracks.length + 1;
    while (used.has(`track${number}`)) number++;
    const id = `track${number}`;
    this.document.commit(sequence => addTrack(sequence, {id, kind: CLIP_TRACK, label: label ?? `Track ${number}`}));
    return id;
  }

  /** Mute or unmute a track: it is kept and edited, not played. */
  muteTrack(trackId: string, muted: boolean): void { this.document.commit(sequence => updateTrack(sequence, trackId, {muted})); }

  /** Place a region on a track; returns its event ID. */
  place(trackId: string, placement: ArrangementPlacement): string {
    const offset = Math.max(0, placement.offset ?? 0);
    const duration = placement.duration ?? this.#lengthOf(placement.source, offset);
    if (!(duration !== undefined && duration > 0)) throw new RangeError('A region needs a length: give one, or a source whose length is known.');
    const value = clipRegionValue({source: placement.source, offset, gain: placement.gain ?? 1, fadeIn: placement.fadeIn ?? 0, fadeOut: placement.fadeOut ?? 0});
    let id = '';
    this.document.commit(sequence => {
      const before = new Set(sequence.tracks.find(track => track.id === trackId)?.events.map(event => event.id));
      const next = insertEvents(sequence, trackId, [{time: Math.max(0, placement.start), duration, value}]);
      id = next.tracks.find(track => track.id === trackId)!.events.find(event => !before.has(event.id))!.id;
      return next;
    });
    return id;
  }

  /** Place the whole of a named buffer, such as a finished take, where the Session is or at `start`. */
  placeBuffer(name: string, trackId = this.tracks[0]?.id ?? this.addTrack(), start = this.#musical.position()): string {
    return this.place(trackId, {source: {buffer: name}, start});
  }

  move(trackId: string, eventId: string, start: number): void { this.document.commit(sequence => moveRegion(sequence, trackId, eventId, start)); }
  trim(trackId: string, eventId: string, start: number, end: number): void { this.document.commit(sequence => trimRegion(sequence, trackId, eventId, start, end)); }
  split(trackId: string, eventId: string, at: number): void { this.document.commit(sequence => splitRegion(sequence, trackId, eventId, at)); }
  remove(trackId: string, eventId: string): void { this.document.commit(sequence => removeRegion(sequence, trackId, eventId)); }
  undo(): boolean { return this.document.undo(); }
  redo(): boolean { return this.document.redo(); }

  /** Let go of what sounds, its gains, synths and outputs. */
  dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    this.#stopAll();
    this.#cancelPump?.();
    for (const release of this.#releases.splice(0)) release();
    this.#route?.release();
    for (const port of this.#ports.values()) port.dispose();
    for (const synth of this.#synths.values()) synth.dispose?.();
    for (const gain of this.#gains.values()) gain.disconnect();
    this.#mix.disconnect();
    this.#listeners.clear();
    this.document.dispose();
  }

  /** A source's length from `offset`, when it can be known now. */
  #lengthOf(source: ClipRegion['source'], offset: number): number | undefined {
    const buffer = 'buffer' in source ? sharedBuffersFor(this.#audio).get(source.buffer) : 'asset' in source ? this.#options.clips?.(source.asset) : undefined;
    return buffer ? buffer.duration - offset : undefined;
  }

  /** The node a track plays into: its gain, into its output. */
  #trackNode(track: SequenceTrack): AudioNode {
    let gain = this.#gains.get(track.id);
    if (gain) return gain;
    gain = this.#audio.createGain();
    const index = this.tracks.findIndex(item => item.id === track.id);
    const output = this.#outputs === 0 ? undefined : this.#ports.get(`track${Math.min(this.#outputs, index + 1)}`);
    gain.connect(output?.node ?? this.#mix);
    this.#gains.set(track.id, gain);
    return gain;
  }

  #synthFor(track: SequenceTrack): OscillatorSynth {
    let synth = this.#synths.get(track.id);
    if (!synth) {
      synth = createOscillatorSynth(this.#audio as AudioContext);
      synth.connect(this.#trackNode(track));
      this.#synths.set(track.id, synth);
    }
    return synth;
  }

  /** Schedule again from where the Session is: all of it, or the regions of the buffer `name`. */
  #restart(name?: string): void {
    if (this.#disposed) return;
    this.#stopAll(name);
    this.#cancelPump?.();
    this.#cancelPump = undefined;
    if (this.#musical.playing()) this.#pump();
  }

  /**
   * Schedule what starts in the window ahead, then come back before it runs
   * out. The Session's passes are known ahead, so a region at the loop's start
   * is scheduled before the jump and sounds without a gap.
   */
  #pump = (): void => {
    this.#cancelPump = undefined;
    if (this.#disposed || !this.#musical.playing()) return;
    const now = this.#clock.now(), until = now + this.#lookahead;
    // Regions that ended are forgotten; what sounds keeps sounding.
    for (const [key, sound] of this.#sounding) if (sound.end <= now) this.#sounding.delete(key);
    for (const pass of transportPasses(this.#musical, now)) {
      if (pass.referenceStart >= until) break;
      const {positionStart, positionEnd, rate} = pass;
      for (const found of regionsBetween(this.sequence, positionStart, Math.min(positionEnd, positionStart + (until - pass.referenceStart) * rate))) {
        // A pass of a loop is its own: the region sounds again on the next one. It is cut where the loop ends.
        const key = `${found.track.id}\u0000${found.event.id}\u0000${pass.iteration}`;
        if (this.#sounding.has(key)) continue;
        const begin = Math.max(found.start, positionStart), end = Math.min(found.end, positionEnd);
        // Less than a sample of it lies in this pass.
        if (end - begin < 1e-6) continue;
        const when = passTimeAt(pass, begin);
        try {
          const stop = this.#start(found.track, found.region, {when, from: begin - found.start, duration: end - found.start, rate});
          if (stop) this.#sounding.set(key, {end: when + (end - begin) / rate, stop, source: found.region.source});
        } catch (error) { this.#report(error); }
      }
    }
    this.#cancelPump = this.#clock.schedule(now + PUMP, this.#pump);
  };

  #start(track: SequenceTrack, region: ClipRegion, at: {when: number; from: number; duration: number; rate: number}): (() => void) | undefined {
    const {source} = region;
    if ('score' in source) {
      const score = this.#options.scores?.(source.score);
      return score ? playScoreRegion(this.#synthFor(track), score, {...at, offset: region.offset, gain: region.gain}) : undefined;
    }
    const buffer = 'buffer' in source ? this.#named(source.buffer) : this.#options.clips?.(source.asset);
    return buffer ? playBufferRegion(this.#audio, this.#trackNode(track), buffer, {...at, offset: region.offset, gain: region.gain, fadeIn: region.fadeIn, fadeOut: region.fadeOut}) : undefined;
  }

  /** The samples of a named buffer. A project that is opened already playing takes its names once it plays: what has started with others starts again. */
  #named(name: string): AudioBuffer | undefined {
    const store = sharedBuffersFor(this.#audio);
    if (!this.#heard.has(name)) {
      this.#heard.add(name);
      this.#releases.push(store.subscribe(name, () => { if (store.get(name) && !store.edited(name)) this.#restart(name); }));
    }
    return store.get(name);
  }

  #stopAll(name?: string): void {
    for (const [key, {stop, source}] of this.#sounding) {
      if (name !== undefined && !('buffer' in source && source.buffer === name)) continue;
      this.#sounding.delete(key);
      try { stop(); } catch (error) { this.#report(error); }
    }
  }

  #notify(): void {
    for (const listener of [...this.#listeners]) { try { listener(); } catch (error) { this.#report(error); } }
  }

  #report(error: unknown): void {
    if (this.#options.onError) this.#options.onError(error);
    else queueMicrotask(() => { throw error; });
  }
}
