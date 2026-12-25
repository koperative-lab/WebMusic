// The Session as a module (DEC-141): what an app or a graph chooses when it
// wants the transport itself. Commands arrive by message; the beats and bars
// the Session plays, and its start, stop, end and loop, leave as timed
// messages; its tempo, its playback rate and whether it plays are parameters,
// so a control, a binding or an app's choice reaches them as it reaches any
// value.
//
// Beats follow the Session's own passes: each is sent with the audio-clock
// time it sounds, on the content's grid, once in every pass of a loop. A
// command that comes with a time acts at that time, not when it is delivered:
// `TimedCommands` says when each is told.
//
// Ownership: the module borrows the Session and its musical time and never
// commands them except as its inputs and parameters ask; it owns its
// parameter handles, its subscriptions and the clock events it scheduled,
// and releases them on dispose.

import type {ModuleSession, SessionTransportEvent, SessionTransportSnapshot} from '../session';
import {
  DEFAULT_MUSICAL_TEMPO, TempoMap, secondsAtBarsBeatsTicks, timeValueSeconds,
  type MusicalTempo,
} from '../transport';
import {following, reportingTo} from '../module/cascade';
import {GraphModule, type GraphModuleOptions, type ModuleOptionsJson} from '../module/graph-module';
import {isGivenSaved, sentWhileOpening} from '../module/opening';
import {atomsOf, bang, intMessage, type Atom, type Message} from '../module/message';
import {ParamHandle, ParamSurface} from '../module/parameter';
import type {MusicalTimeSource} from '../module/musical-time';
import {GridReader, SAME_MOMENT, TRANSPORT_LATE_LIMIT, nextTempoPlace, tempoMapOf, transportPasses, type GridLine, type PlaceAhead} from '../module/transport-reader';
import {musicalTimeOf} from './session-time';
import {TimedCommands, playsBy, type TimedCommand} from './timed-commands';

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

/** Whether a Session plays, or was asked to and waits until it can be heard. */
const plays = ({paused, waiting}: Pick<SessionTransportSnapshot, 'paused' | 'waiting'>): boolean => !paused || waiting === true;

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
    command: this.input('command', 'play, pause, stop, toggle, seek <position>, loop <start> <end> or loop 0, tempo <bpm>, rate <times>; a position is seconds (5.5) or bar.beat.tick (5.1.0)', value => this.#commands.run(this.#read(value), value.time)),
  };
  readonly outputs = {
    bar: this.output('bar', 'the bar that begins, on its downbeat'),
    beat: this.output('beat', 'the beat of the bar, on each beat while playing'),
    start: this.output('start', 'bang when the Session starts to be heard'),
    stop: this.output('stop', 'bang when the Session stops before its end'),
    end: this.output('end', 'bang when the Session reaches its end'),
    loop: this.output('loop', 'bang when a loop pass begins again'),
  };
  /**
   * `tempo` (bpm), `playing` (0 or 1) and `rate` (1 as written, 0.25 to 4). Turning one changes the Session. `tempo`
   * shows the tempo in force where playback is, and sets the first one: the changes after it stay.
   */
  readonly params: ParamSurface;
  readonly #session?: ModuleSession;
  readonly #tempo: ParamHandle;
  readonly #playing: ParamHandle;
  readonly #rate: ParamHandle;
  /** Rates asked for and not yet settled: until then the Session still says an older one. */
  #rates = 0;
  readonly #releases: (() => void)[] = [];
  #syncing = false;
  /** Whether `start` was sent and neither `stop` nor `end` since. */
  #started = false;
  /** The musical time of the Session it commands, and its beats and loop jumps as playback reaches them. */
  readonly #time?: MusicalTimeSource;
  readonly #steps?: GridReader<PlaceAhead & Partial<GridLine>>;
  /** What takes back the event scheduled next. */
  #cancel?: () => void;
  /** What takes back the look at the tempo where playback comes to another one. */
  #cancelTempo?: () => void;
  /** The beat sent last. */
  #sent?: PlaceAhead & Partial<GridLine>;
  readonly #commands = new TimedCommands(this.clock);

  constructor(options: SessionControlOptions = {}) {
    super(SessionControl.type, options);
    this.#session = options.session ?? this.context?.session;
    if (this.#session) {
      this.#time = musicalTimeOf(this.#session, this.musicalTime, this.context);
      this.#steps = new GridReader(this.#time, () => this.clock.now(), () => 'beat', {jumps: true, stands: (given, line) => given.beat === line.beat && (line.beat !== 1 || given.bar === line.bar)});
    }
    // A project holds its tempo and its rate for the Session itself: what a dial of either was saved with commands nothing.
    this.#tempo = new ParamHandle({id: 'tempo', label: 'Tempo', unit: 'bpm', range: {...SESSION_CONTROL_TEMPO}, defaultValue: 120, step: 1},
      {baseValue: this.#clampTempo(this.#musicalTempo().bpm), apply: bpm => {
        if (this.#syncing || isGivenSaved()) return;
        this.setTempo(bpm);
        // The first tempo is the one set: past a change of the map the music keeps that one's, and it is the one shown.
        const goOn = following() ?? (work => work());
        queueMicrotask(() => goOn(() => this.guard(() => this.#showTempo())));
      }});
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
    this.#started = this.#session?.snapshot.paused === false;
  }

  /** Whether the Session plays, or was asked to and waits until it can be heard. */
  get playing(): boolean { return this.#session !== undefined && plays(this.#session.snapshot); }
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

  /** Start; with `when`, a clock time, no earlier than then, and not where it plays by then already. */
  play(when?: number): void { this.#run(async session => { if (when === undefined || !playsBy(session, when)) await session.play(when); }); }
  /** Pause; with `when`, a clock time a moment ago or ahead, at the place playback has then. */
  pause(when?: number): void { this.#run(session => session.pause(when)); }
  stop(): void { this.#run(session => session.stop()); }
  toggle(): void { if (this.playing) this.pause(); else this.play(); }
  /** Move to a position in Session seconds; `when` is a clock time that comes in a moment, at which playback goes on there. */
  seek(position: number, when?: number): void {
    if (!(Number.isFinite(position) && position >= 0)) throw new RangeError('A Session position is a number of seconds from 0.');
    this.#run(session => session.seek(position, when));
  }
  /** Loop between two positions in Session seconds, or stop looping with `null`. */
  loop(start: number | null, end?: number): void {
    if (start === null) { this.#run(session => session.setLoop(null)); return; }
    if (!(Number.isFinite(start) && start >= 0 && end !== undefined && Number.isFinite(end) && end > start)) throw new RangeError('A loop runs from a position to a later one.');
    this.#run(session => session.setLoop({startSeconds: start, endSeconds: end}));
  }
  /** Set the Session's tempo, where whoever runs the Session lets its modules change it; `when` is as for `pause`. */
  setTempo(bpm: number, when?: number): void {
    if (!(Number.isFinite(bpm) && bpm > 0)) throw new RangeError('A tempo is a number of beats per minute above 0.');
    this.musicalTime?.setTempo?.({bpm}, when);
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
      const follow = following() ?? (work => work());
      try { await session.setRate(rate); } finally {
        // What the Session says once the last one settled, also when it refused.
        if (--this.#rates === 0) follow(() => this.#sync(this.#rate, this.#clampRate(session.snapshot.rate)));
      }
    });
  }

  exportOptions(): ModuleOptionsJson { return {}; }

  protected override onActivate(): void {
    const session = this.#session;
    if (session) {
      if (this.#rates === 0) this.#sync(this.#rate, this.#clampRate(session.snapshot.rate));
      this.#releases.push(session.subscribe(event => this.guard(() => this.#onSession(event))));
    }
    const musical = this.musicalTime;
    // A saved dial may say another tempo than the project does: the Session's is the one shown.
    this.#showTempo();
    if (musical) this.#releases.push(musical.subscribe(() => this.guard(() => this.#showTempo())));
    if (this.#time) this.#releases.push(this.#time.subscribe((change, at) => this.guard(() => { this.#steps!.changed(change, at); this.#schedule(); })));
    this.#schedule();
  }

  protected override onDispose(): void {
    this.#cancel?.(); this.#cancel = undefined;
    this.#cancelTempo?.(); this.#cancelTempo = undefined;
    this.#commands.clear();
    for (const release of this.#releases.splice(0)) release();
    this.#tempo.dispose();
    this.#playing.dispose();
    this.#rate.dispose();
  }

  /** What a message asks for. Throws for one the Session does not take, when it comes and not when its time does. */
  #read(value: Message): TimedCommand {
    // A command's words follow its selector; a plain number is its only atom.
    const atoms = value.selector === 'int' || value.selector === 'float' ? atomsOf(value) : value.atoms;
    const play: TimedCommand = {start: true, run: time => this.play(time)}, pause: TimedCommand = {run: time => this.pause(time)};
    // A loop told for the time of a jump is told of the pass after it, and would keep playback from making that jump.
    const loop = (start: number | null, end?: number): TimedCommand => ({waits: time => this.#jumpsBy(time), run: () => this.loop(start, end)});
    switch (value.selector) {
      case 'play': return play;
      case 'pause': return pause;
      case 'stop': return {moves: true, run: () => this.stop()};
      // Whether it starts or pauses is the Session's state when it acts.
      case 'toggle': case 'bang': return {start: !this.playing, run: time => { if (this.playing) this.pause(time); else this.play(time); }};
      // A number a control sends as its project opens is the value it holds, and starts nothing.
      case 'int': case 'float': return sentWhileOpening() ? {run: () => {}} : seconds(atoms[0]) === 0 ? pause : play;
      case 'seek': {
        // Bars through the Session's map, as its bar and beat events count them.
        const position = sessionPosition(atoms, this.#musicalTempo(), this.musicalTime?.map?.());
        if (position === undefined) throw new TypeError('seek takes seconds, bar beat [tick], or bar.beat.tick.');
        return {moves: true, run: time => this.seek(position, time)};
      }
      case 'loop': {
        const [first] = atoms;
        if (atoms.length === 1 && (seconds(first) === 0 || (first?.type === 'symbol' && first.value === 'off'))) return loop(null);
        const tempo = this.#musicalTempo(), map = this.musicalTime?.map?.();
        const start = sessionPosition(atoms.slice(0, 1), tempo, map), end = sessionPosition(atoms.slice(1, 2), tempo, map);
        if (start === undefined || end === undefined) throw new TypeError('loop takes a start and an end, or 0 to stop looping.');
        return loop(start, end);
      }
      case 'tempo': {
        const bpm = seconds(atoms[0]);
        if (bpm === undefined) throw new TypeError('tempo takes beats per minute.');
        return {run: time => this.setTempo(bpm, time)};
      }
      case 'rate': {
        const rate = seconds(atoms[0]);
        if (rate === undefined) throw new TypeError('rate takes a number of times as written, such as 0.5 or 2.');
        return {waits: time => !!this.#session && playsBy(this.#session, time), run: () => this.setRate(rate)};
      }
      default: {
        // A text sent whole — `seek 0` as one value — arrives as a symbol: say what was sent and how it is written apart.
        const [text] = atoms;
        if (value.selector === 'symbol' && text?.type === 'symbol') throw new TypeError(`The Session does not take the text “${beginning(text.value)}” as one value: send the word and its values apart, as ${beginning(text.value).trim().split(/\s+/).map(word => JSON.stringify(word)).join(', ')}.`);
        throw new TypeError(`The Session does not take ${beginning(value.selector)}.`);
      }
    }
  }

  /** Whether the loop jumps back by clock time `time`, a moment ahead. */
  #jumpsBy(time: number): boolean {
    const [pass] = this.playing && this.#time ? transportPasses(this.#time, this.clock.now()) : [];
    return !!pass && pass.referenceEnd <= time + SAME_MOMENT;
  }

  #run(command: (session: ModuleSession) => Promise<unknown>): void {
    const session = this.#session, report = (error: unknown): void => this.fail(error);
    // The Session counts it, as part of the message that gives it.
    if (session) void reportingTo(report, () => command(session)).catch(report);
  }

  #onSession(event: SessionTransportEvent): void {
    const snapshot = event.snapshot;
    this.#sync(this.#playing, plays(snapshot) ? 1 : 0);
    if (this.#rates === 0) this.#sync(this.#rate, this.#clampRate(snapshot.rate));
    // It starts when it is heard. Standing still until a stream has data again is neither a stop nor another start.
    if (this.#started ? plays(snapshot) : snapshot.paused) return;
    this.#started = !this.#started;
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

  /** Show the tempo now, and again wherever playback comes to another. */
  #showTempo(): void {
    if (this.disposed) return;
    if (this.musicalTime) this.#sync(this.#tempo, this.#clampTempo(this.musicalTime.tempo().bpm));
    this.#watchTempo();
  }
  #watchTempo(after?: PlaceAhead): void {
    this.#cancelTempo?.(); this.#cancelTempo = undefined;
    const time = this.musicalTime, place = time && this.active ? nextTempoPlace(time, this.clock.now(), after) : undefined;
    if (!time || !place) return;
    this.#cancelTempo = this.clock.schedule(place.time, () => {
      this.#cancelTempo = undefined;
      // A clock that fell far behind goes on from now.
      if (this.clock.now() - place.time > TRANSPORT_LATE_LIMIT) { this.#showTempo(); return; }
      this.#sync(this.#tempo, this.#clampTempo(tempoMapOf(time).tempoAt(place.position).bpm));
      this.#watchTempo(place);
    });
  }

  #musicalTempo(): MusicalTempo { return this.musicalTime?.tempo() ?? DEFAULT_MUSICAL_TEMPO; }
  #clampRate(rate: number): number { return Math.min(SESSION_CONTROL_RATE.max, Math.max(SESSION_CONTROL_RATE.min, rate)); }
  #clampTempo(bpm: number): number { return Math.min(SESSION_CONTROL_TEMPO.max, Math.max(SESSION_CONTROL_TEMPO.min, bpm)); }

  /** Schedule what comes next: a beat on the content's grid, or the loop's jump. Each schedules the one after it. */
  #schedule(): void {
    this.#cancel?.(); this.#cancel = undefined;
    const step = this.active && !this.disposed ? this.#steps?.next() : undefined;
    if (!step) return;
    this.#cancel = this.clock.schedule(step.time, at => {
      this.#cancel = undefined;
      // A clock that fell far behind goes on from now instead of sending all it missed.
      if (!this.#steps!.late(step)) {
        this.#steps!.take(step);
        const time = Math.min(at, step.time);
        if (step.jump) this.outputs.loop.send(bang(time));
        else {
          // Another loop may begin where a beat was sent for already: only what says something else is sent as well.
          const sent = this.#sent && Math.abs(this.#sent.time - step.time) < SAME_MOMENT ? this.#sent : undefined;
          this.#sent = step;
          if (step.beat === 1 && (sent?.beat !== 1 || sent.bar !== step.bar)) this.outputs.bar.send(intMessage(step.bar!, time));
          if (step.beat !== sent?.beat) this.outputs.beat.send(intMessage(step.beat!, time));
        }
      }
      this.#schedule();
    });
  }
}
