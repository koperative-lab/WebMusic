// The Session as a module (DEC-141): what an app or a graph chooses when it
// wants the transport itself. Commands arrive by message; the beats and bars
// the Session plays, and its start, stop, end and loop, leave as timed
// messages; its tempo, its playback rate and whether it plays are parameters,
// so a control, a binding or an app's choice reaches them as it reaches any
// value.
//
// Beats follow the Session's own scheduling binding: each is sent with the
// audio-clock time it sounds, on the content's grid, through loop passes, and
// a pause, seek or tempo change takes back what was scheduled from the old
// anchor.
//
// Ownership: the module borrows the Session and its musical time and never
// commands them except as its inputs and parameters ask; it owns its
// parameter handles, its subscriptions and the clock events it scheduled,
// and releases them on dispose.

import type {ModuleSession, SessionTransportEvent} from '../session';
import type {SessionScheduleSegment} from '../session-scheduling';
import {
  DEFAULT_MUSICAL_TEMPO, TempoMap, secondsAtBarsBeatsTicks, timeValueSeconds,
  type MusicalTempo,
} from '../transport';
import {COMMAND, countWork} from '../module/cascade';
import {GraphModule, type GraphModuleOptions, type ModuleOptionsJson} from '../module/graph-module';
import {isGivenSaved, sentWhileOpening} from '../module/opening';
import {atomsOf, bang, intMessage, type Atom, type Message} from '../module/message';
import {ParamHandle, ParamSurface} from '../module/parameter';

/** A text as an error quotes it: a long one by its beginning. */
const beginning = (text: string): string => text.length > 60 ? `${text.slice(0, 60)}…` : text;

/** Options of `SessionControl`: the Session it commands. */
export interface SessionControlOptions extends GraphModuleOptions {
  /** Borrowed. Defaults to the Session the context lends. */
  readonly session?: ModuleSession;
}

/** The tempo a `tempo` parameter shows and takes, in quarter notes per minute. */
export const SESSION_CONTROL_TEMPO = Object.freeze({min: 20, max: 300});

/** The playback rate a `rate` parameter shows and takes, 1 as written: what every player of the packages can follow. */
export const SESSION_CONTROL_RATE = Object.freeze({min: 0.25, max: 4});

/** How far ahead the module looks for the next beat or loop pass, in seconds of the audio clock. */
const WINDOW = 2;
/** How late an event may be found and still be sent, in seconds: a clock that fell further behind rejoins instead of bursting. */
const LATE = 0.1;
/** Two events this close, in seconds, are one: well under a sample at any rate a context runs at. */
const SAME = 1e-5;

const seconds = (atom: Atom | undefined): number | undefined =>
  atom && (atom.type === 'int' || atom.type === 'float') && Number.isFinite(atom.value) ? atom.value : undefined;

/**
 * A Session position from message atoms: one number is seconds; two or three
 * whole numbers are bar, beat and tick; a word is `bar.beat[.tick]` or a time
 * value such as `0.5s` or `250ms`. Undefined for anything else. Bars are
 * counted through `map` when one is given — the Session's, with its downbeat
 * and changes, as its bar and beat events count them — else at `tempo`.
 */
export function sessionPosition(atoms: readonly Atom[], tempo: MusicalTempo = DEFAULT_MUSICAL_TEMPO, map?: Pick<TempoMap, 'secondsAt'>): number | undefined {
  const [first, second, third] = atoms;
  const at = (position: {bar: number; beat: number; tick: number}) => map ? map.secondsAt(position) : secondsAtBarsBeatsTicks(position, tempo);
  if (first?.type === 'symbol') {
    const bbt = /^(\d+)\.(\d+)(?:\.(\d+(?:\.\d+)?))?$/.exec(first.value);
    if (bbt) return at({bar: Number(bbt[1]), beat: Number(bbt[2]), tick: Number(bbt[3] ?? 0)});
    if (!/^\d+(?:\.\d+)?\s*(ms|s)$/i.test(first.value.trim())) return undefined;
    try { return timeValueSeconds(first.value, tempo); } catch { return undefined; }
  }
  if (first?.type === 'int' && second?.type === 'int') {
    return at({bar: first.value, beat: second.value, tick: third?.type === 'int' ? third.value : 0});
  }
  const value = seconds(first);
  return value !== undefined && value >= 0 ? value : undefined;
}

/**
 * The Session's transport as a module: commands in, beats, bars and changes
 * out, tempo, rate and playing as parameters. Needs a Session to act; without
 * one it takes commands and does nothing. Whether the Session plays is not
 * part of a project: `playing` is never saved, and a number that arrives
 * while the project opens starts nothing. A load bang that sends `play` does.
 */
export class SessionControl extends GraphModule {
  static readonly type = 'webmusic.session-control';
  readonly inputs = {
    command: this.input('command', 'play, pause, stop, toggle, seek <position>, loop <start> <end> or loop 0, tempo <bpm>, rate <times>; a position is seconds (5.5) or bar.beat.tick (5.1.0)', value => this.#command(value)),
  };
  readonly outputs = {
    bar: this.output('bar', 'the bar that begins, on its downbeat'),
    beat: this.output('beat', 'the beat of the bar, on each beat while playing'),
    start: this.output('start', 'bang when the Session starts'),
    stop: this.output('stop', 'bang when the Session stops before its end'),
    end: this.output('end', 'bang when the Session reaches its end'),
    loop: this.output('loop', 'bang when a loop pass begins again'),
  };
  /** `tempo` (bpm), `playing` (0 or 1) and `rate` (1 as written, 0.25 to 4). Turning one changes the Session. */
  readonly params: ParamSurface;
  readonly #session?: ModuleSession;
  readonly #tempo: ParamHandle;
  readonly #playing: ParamHandle;
  readonly #rate: ParamHandle;
  /** Rates asked for and not yet settled: until then the Session still says an older one. */
  #rates = 0;
  readonly #releases: (() => void)[] = [];
  #syncing = false;
  #wasPaused = true;
  #cancel?: () => void;
  /** Where to look for the next event from: the audio-clock time, and whether a grid line exactly there is due. */
  #cursor?: {time: number; inclusive: boolean};
  /**
   * The audio-clock times of the last beat and loop pass sent. A start that
   * waits for its origin is anchored again as its players join; the clock
   * calls an event a little early, so the anchor can come after a beat was
   * sent and before it sounds. Nothing is sent twice for one time.
   */
  #lastBeat = Number.NEGATIVE_INFINITY;
  #lastLoop = Number.NEGATIVE_INFINITY;

  constructor(options: SessionControlOptions = {}) {
    super(SessionControl.type, options);
    this.#session = options.session ?? this.context?.session;
    // A project holds its tempo and its rate for the Session itself: what a dial of either was saved with commands nothing.
    this.#tempo = new ParamHandle({id: 'tempo', label: 'Tempo', unit: 'bpm', range: {...SESSION_CONTROL_TEMPO}, defaultValue: 120, step: 1},
      {baseValue: this.#clampTempo(this.#musicalTempo().bpm), apply: bpm => { if (!this.#syncing && !isGivenSaved()) this.setTempo(bpm); }});
    this.#playing = new ParamHandle({id: 'playing', label: 'Playing', unit: 'value', type: 'boolean', range: {min: 0, max: 1}, defaultValue: 0, saved: false},
      {baseValue: this.playing ? 1 : 0, apply: on => {
        if (this.#syncing) return;
        // A project opens as it was asked to: a value it holds, sent by a parameter that opens with it, moves nothing.
        if (sentWhileOpening()) queueMicrotask(() => this.#sync(this.#playing, this.playing ? 1 : 0));
        else if (on) this.play(); else this.pause();
      }});
    // Linear, so that a control with a range of its own reads as the rate it sets.
    this.#rate = new ParamHandle({id: 'rate', label: 'Rate', unit: 'ratio', range: {...SESSION_CONTROL_RATE}, defaultValue: 1, step: 0.01},
      {baseValue: this.#clampRate(this.rate), apply: rate => { if (!this.#syncing && !isGivenSaved()) this.setRate(rate); }});
    this.params = new ParamSurface([this.#tempo, this.#playing, this.#rate]);
    this.#wasPaused = this.#session?.snapshot.paused ?? true;
  }

  /** Whether the Session plays. */
  get playing(): boolean { return this.#session ? !this.#session.snapshot.paused : false; }
  /** The Session's tempo and meter. */
  get tempo(): MusicalTempo { return this.#musicalTempo(); }
  /** How fast the Session plays its content: 1 as written, 2 twice as fast. */
  get rate(): number { return this.#session?.snapshot.rate ?? 1; }
  /** The Session's position now, in Session seconds, folded into a loop. */
  position(): number { return this.#session?.position ?? this.musicalTime?.position() ?? 0; }
  /** How far through the current beat and bar the Session is, each from 0 to 1. */
  phase(): {readonly beat: number; readonly bar: number} {
    // Through the tempo map (DEC-143), as the bar and beat events are found: from its downbeat, in the meter in force.
    const map = this.musicalTime?.map?.() ?? new TempoMap(this.#musicalTempo());
    const position = this.position();
    const meter = map.tempoAt(position);
    const {bar} = map.barsBeatsTicksAt(position);
    // Quarter notes into the bar under way; before the downbeat, none.
    const into = Math.max(0, map.quarterAt(position) - map.quarterAt(map.secondsAt({bar, beat: 1, tick: 0})));
    const inBeat = into * meter.beatUnit / 4;
    const inBar = inBeat / meter.beatsPerBar;
    return Object.freeze({beat: inBeat - Math.floor(inBeat), bar: inBar - Math.floor(inBar)});
  }

  play(): void { this.#run(session => session.play()); }
  pause(): void { this.#run(session => session.pause()); }
  stop(): void { this.#run(session => session.stop()); }
  toggle(): void { if (this.playing) this.pause(); else this.play(); }
  /** Move to a position in Session seconds. */
  seek(position: number): void {
    if (!(Number.isFinite(position) && position >= 0)) throw new RangeError('A Session position is a number of seconds from 0.');
    this.#run(session => session.seek(position));
  }
  /** Loop between two positions in Session seconds, or stop looping with `null`. */
  loop(start: number | null, end?: number): void {
    if (start === null) { this.#run(session => session.setLoop(null)); return; }
    if (!(Number.isFinite(start) && start >= 0 && end !== undefined && Number.isFinite(end) && end > start)) throw new RangeError('A loop runs from a position to a later one.');
    this.#run(session => session.setLoop({startSeconds: start, endSeconds: end}));
  }
  /** Set the Session's tempo, where whoever runs the Session lets its modules change it. */
  setTempo(bpm: number): void {
    if (!(Number.isFinite(bpm) && bpm > 0)) throw new RangeError('A tempo is a number of beats per minute above 0.');
    this.musicalTime?.setTempo?.({bpm});
  }
  /**
   * Set how fast the Session plays, from 0.25 to 4 times as written. Every
   * player follows it: a score keeps its pitches, and a recording played from
   * memory is heard higher as it plays faster. The tempo stays what the
   * content is written in.
   */
  setRate(rate: number): void {
    const {min, max} = SESSION_CONTROL_RATE;
    if (!(rate >= min && rate <= max)) throw new RangeError(`A playback rate is a number from ${min} to ${max}; 1 plays as written.`);
    this.#run(async session => {
      ++this.#rates;
      try { await session.setRate(rate); } finally {
        // What the Session says once the last one settled, also when it refused.
        if (--this.#rates === 0) this.#sync(this.#rate, this.#clampRate(session.snapshot.rate));
      }
    });
  }

  exportOptions(): ModuleOptionsJson { return {}; }

  protected override onActivate(): void {
    const session = this.#session;
    if (session) {
      if (this.#rates === 0) this.#sync(this.#rate, this.#clampRate(session.snapshot.rate));
      this.#releases.push(session.subscribe(event => this.guard(() => this.#onSession(event))));
      this.#releases.push(session.scheduling.subscribe(event => {
        if (event.type === 'anchor') this.#schedule({time: this.clock.now(), inclusive: true});
        else this.#cancelPending();
      }));
    }
    const musical = this.musicalTime;
    // A saved dial may say another tempo than the project does: the Session's is the one shown.
    if (musical) this.#sync(this.#tempo, this.#clampTempo(musical.tempo().bpm));
    if (musical) this.#releases.push(musical.subscribe(() => this.guard(() => {
      this.#sync(this.#tempo, this.#clampTempo(musical.tempo().bpm));
      this.#schedule(this.#cursor ?? {time: this.clock.now(), inclusive: true});
    })));
    this.#schedule({time: this.clock.now(), inclusive: true});
  }

  protected override onDispose(): void {
    this.#cancelPending();
    for (const release of this.#releases.splice(0)) release();
    this.#tempo.dispose();
    this.#playing.dispose();
    this.#rate.dispose();
  }

  #command(value: Message): void {
    // A command's words follow its selector; a plain number is its only atom.
    const atoms = value.selector === 'int' || value.selector === 'float' ? atomsOf(value) : value.atoms;
    switch (value.selector) {
      case 'play': this.play(); return;
      case 'pause': this.pause(); return;
      case 'stop': this.stop(); return;
      case 'toggle': case 'bang': this.toggle(); return;
      case 'int': case 'float':
        if (sentWhileOpening()) return;
        if (seconds(atoms[0]) === 0) this.pause(); else this.play();
        return;
      case 'seek': {
        // Bars through the Session's map, as its bar and beat events count them.
        const position = sessionPosition(atoms, this.#musicalTempo(), this.musicalTime?.map?.());
        if (position === undefined) throw new TypeError('seek takes seconds, bar beat [tick], or bar.beat.tick.');
        this.seek(position);
        return;
      }
      case 'loop': {
        const [first] = atoms;
        if (atoms.length === 1 && (seconds(first) === 0 || (first?.type === 'symbol' && first.value === 'off'))) { this.loop(null); return; }
        const tempo = this.#musicalTempo(), map = this.musicalTime?.map?.();
        const start = sessionPosition(atoms.slice(0, 1), tempo, map), end = sessionPosition(atoms.slice(1, 2), tempo, map);
        if (start === undefined || end === undefined) throw new TypeError('loop takes a start and an end, or 0 to stop looping.');
        this.loop(start, end);
        return;
      }
      case 'tempo': {
        const bpm = seconds(atoms[0]);
        if (bpm === undefined) throw new TypeError('tempo takes beats per minute.');
        this.setTempo(bpm);
        return;
      }
      case 'rate': {
        const rate = seconds(atoms[0]);
        if (rate === undefined) throw new TypeError('rate takes a number of times as written, such as 0.5 or 2.');
        this.setRate(rate);
        return;
      }
      default: {
        // A text sent whole — `seek 0` as one value — arrives as a symbol: say what was sent and how it is written apart.
        const [text] = atoms;
        if (value.selector === 'symbol' && text?.type === 'symbol') throw new TypeError(`The Session does not take the text “${beginning(text.value)}” as one value: send the word and its values apart, as ${beginning(text.value).trim().split(/\s+/).map(word => JSON.stringify(word)).join(', ')}.`);
        throw new TypeError(`The Session does not take ${beginning(value.selector)}.`);
      }
    }
  }

  #run(command: (session: ModuleSession) => Promise<unknown>): void {
    const session = this.#session;
    // A command goes on after the message, in what follows from its promise.
    if (!session || !countWork(COMMAND, error => this.fail(error))) return;
    void command(session).catch(error => this.fail(error));
  }

  #onSession(event: SessionTransportEvent): void {
    const snapshot = event.snapshot;
    this.#sync(this.#playing, snapshot.paused ? 0 : 1);
    if (this.#rates === 0) this.#sync(this.#rate, this.#clampRate(snapshot.rate));
    if (snapshot.paused === this.#wasPaused) return;
    this.#wasPaused = snapshot.paused;
    // A start that waits for its origin sounds at the origin, not when it was asked for.
    const scheduling = this.#session?.scheduling.snapshot;
    const time = Math.max(this.clock.now(), !snapshot.paused && scheduling?.holding ? scheduling.originTime : snapshot.referenceTime);
    if (!snapshot.paused) this.outputs.start.send(bang(time));
    else if (snapshot.ended) this.outputs.end.send(bang(time));
    else this.outputs.stop.send(bang(time));
  }

  /** Set a handle to what the Session says, without commanding the Session back. */
  #sync(handle: ParamHandle, value: number): void {
    if (handle.snapshot.disposed || handle.snapshot.baseValue === value) return;
    this.#syncing = true;
    // Inside the handle's own write the same value is about to be stored: there is nothing to do.
    try { handle.setBaseValue(value); } catch { /* Re-entered from its own write. */ } finally { this.#syncing = false; }
  }

  #musicalTempo(): MusicalTempo { return this.musicalTime?.tempo() ?? DEFAULT_MUSICAL_TEMPO; }
  #clampRate(rate: number): number { return Math.min(SESSION_CONTROL_RATE.max, Math.max(SESSION_CONTROL_RATE.min, rate)); }
  #clampTempo(bpm: number): number { return Math.min(SESSION_CONTROL_TEMPO.max, Math.max(SESSION_CONTROL_TEMPO.min, bpm)); }

  #cancelPending(): void { this.#cancel?.(); this.#cancel = undefined; }

  /**
   * Schedule the next event after `cursor`: the next beat on the content's
   * grid, or the end of a loop pass when that comes first. Each event
   * schedules the one after it.
   */
  #schedule(cursor: {time: number; inclusive: boolean}): void {
    this.#cancelPending();
    this.#cursor = cursor;
    const session = this.#session;
    if (!this.active || this.disposed || !session || session.snapshot.paused) return;
    // Beats are the tempo map's (DEC-143): through its changes, from its downbeat.
    const map = this.musicalTime?.map?.() ?? new TempoMap(this.#musicalTempo());
    const beatAfter = (position: number, inclusive: boolean) => map.nextLine(position, 'beat', inclusive);
    // The clock may run a little past an event before calling it: look from the event, unless it is long gone.
    const now = this.clock.now();
    const from = cursor.time >= now - LATE ? cursor.time : now;
    const segments = session.scheduling.segments(from, from + WINDOW);
    const loop = session.scheduling.snapshot.loop;
    const next = this.#next(segments, beatAfter, cursor.inclusive && from === cursor.time, loop, from + WINDOW);
    if (!next) {
      // Nothing in the window: look again at its end.
      if (segments.length) this.#cancel = this.clock.schedule(from + WINDOW, at => { this.#cancel = undefined; this.#schedule({time: at, inclusive: true}); });
      return;
    }
    this.#cancel = this.clock.schedule(next.time, at => {
      this.#cancel = undefined;
      if (next.kind === 'loop') {
        this.#lastLoop = next.time;
        this.outputs.loop.send(bang(at));
        this.#schedule({time: next.time, inclusive: true});
        return;
      }
      this.#lastBeat = next.time;
      const {bar, beat: inBar} = map.barsBeatsTicksAt(next.position);
      if (inBar === 1) this.outputs.bar.send(intMessage(bar, at));
      this.outputs.beat.send(intMessage(inBar, at));
      this.#schedule({time: next.time, inclusive: false});
    });
  }

  #next(segments: readonly SessionScheduleSegment[], beatAfter: (position: number, inclusive: boolean) => number, inclusive: boolean,
    loop: {readonly startSeconds: number; readonly endSeconds: number} | null, windowEnd: number): {kind: 'beat' | 'loop'; time: number; position: number} | undefined {
    const timeOf = (segment: SessionScheduleSegment, line: number) => segment.referenceStart + (line - segment.positionStart) / segment.rate;
    for (const [index, segment] of segments.entries()) {
      let line = beatAfter(segment.positionStart, !(index === 0 && !inclusive));
      // A beat already sent for this time is not sent again.
      while (line < segment.positionEnd - 1e-9 && timeOf(segment, line) <= this.#lastBeat + SAME) line = beatAfter(line, false);
      if (line < segment.positionEnd - 1e-9) return {kind: 'beat', time: timeOf(segment, line), position: line};
      // A pass that ends at the loop's end begins again there, whether or not the window shows the next pass.
      const next = segments[index + 1];
      const wraps = next ? next.iteration > segment.iteration : Math.abs(segment.positionEnd - (loop?.endSeconds ?? Number.NaN)) < 1e-9 && segment.referenceEnd < windowEnd;
      if (loop && wraps && segment.referenceEnd > this.#lastLoop + SAME) return {kind: 'loop', time: segment.referenceEnd, position: loop.startSeconds};
    }
    return undefined;
  }
}
