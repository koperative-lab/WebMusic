// Time for interaction (DEC-143): commands that land on the grid, gestures
// graded against what was expected, and the computer keyboard as lanes.
//
// `Quantizer` passes a message on at the Session's next grid line, with that
// time, through whatever moves the Session until then. `judgeTiming` grades
// played times against expected ones; the `TimingJudge` module does it live —
// expected notes arrive ahead of when they sound, played notes with the time
// they were played — and sends a timed result for each, keeping score, combo
// and accuracy as values. A `KeySource` turns chosen keys into notes and
// messages with the time each was pressed.
//
// Ownership: each module borrows the Session, the clock and the page's
// keyboard; it owns its ports, parameters, scheduled events and listeners,
// and releases them on dispose.

import type {ModuleSession} from '../session';
import type {SessionSchedulingEvent, SessionSchedulingSnapshot} from '../session-scheduling';
import {gestureTime, inputClockFor, writeInputOffset} from '../input-clock';
import {isTyping} from '../typing';
import {GraphModule, type GraphModuleOptions, type ModuleOptionsJson} from '../module/graph-module';
import {floatAtom, intAtom, message, symbolAtom, type Message} from '../module/message';
import {NoteInputPort, NoteOutputPort, staysScheduled, type NoteEvent} from '../module/note-port';
import {noteAudioTime, type NoteTimeSource} from '../module/note-time';
import {ParamHandle, ParamSurface} from '../module/parameter';
import {GridWait, gridSeconds} from './grid-wait';
import {musicalTimeOf} from './session-time';

/** How long after a gesture a page may hear of it, in seconds: a judge waits this much more before it calls a miss or an extra. */
const HANDLING = 0.03;

/**
 * How far from itself, in seconds of the music, a note announced again may be though nothing moved it: after a break a
 * sequence goes back a little for what it may have missed, and a score takes a note that has only just begun up as if
 * it began there.
 */
const SAME = 0.031;

/** Options of `Quantizer`: the grid it waits for and the Session it reads. */
export interface QuantizerOptions extends GraphModuleOptions {
  /** `beat` (default), `bar` or a note value such as `8n`. */
  readonly grid?: string;
  /** Borrowed. Defaults to the Session the context lends. */
  readonly session?: ModuleSession;
}

/**
 * Pass a message on at the Session's next grid line, with that time
 * (DEC-143): a press becomes a start on the next bar. It waits for the line,
 * not for a time: a seek, a loop, another tempo or rate puts it on the next
 * line from the new place, a pause holds it until playback goes on, and a stop
 * or the Session's end drops it. While the Session does not play, or loops
 * where no line lies, a message passes at once.
 */
export class Quantizer extends GraphModule {
  static readonly type = 'webmusic.quantize';
  readonly inputs = {
    message: this.input('message', 'anything: passed on at the next grid line', value => this.#take(value)),
    grid: this.input('grid', 'beat, bar or a note value such as 8n: the grid from now on', value => this.#setGrid(value)),
  };
  readonly outputs = {message: this.output('message', 'what came in, on the grid, with the time it lands')};
  readonly #wait?: GridWait;
  #grid: string;

  constructor(options: QuantizerOptions = {}) {
    super(Quantizer.type, options);
    const session = options.session ?? this.context?.session;
    if (session) this.#wait = new GridWait(musicalTimeOf(session, this.musicalTime, this.context), this.clock);
    this.#grid = 'beat';
    if (options.grid !== undefined) { gridSeconds(options.grid); this.#grid = options.grid; }
  }

  get grid(): string { return this.#grid; }
  exportOptions(): ModuleOptionsJson { return {grid: this.#grid}; }
  protected override onDispose(): void { this.#wait?.clear(); }

  /** When a message given now, or at `time`, would land. Undefined while the Session does not play, or when its loop has no line. */
  landing(time = this.clock.now()): number | undefined { return this.#wait?.landing(this.#grid, time); }

  #take(value: Message): void {
    const waits = this.#wait?.add(this.#grid, time => this.outputs.message.send({...value, time}), {from: this.timeOf(value)});
    if (!waits) this.outputs.message.send(value);
  }

  #setGrid(value: Message): void {
    const word = value.atoms[0]?.type === 'symbol' ? value.atoms[0].value : value.selector;
    gridSeconds(word);
    this.#grid = word;
    this.changed();
  }
}

/** A judge's windows (DEC-143), in seconds either side of the expected time. */
export interface TimingWindows { readonly perfect: number; readonly great: number; readonly good: number }
/** The windows a judge grades with unless it is given others: 35, 70 and 120 ms. */
export const DEFAULT_TIMING_WINDOWS: TimingWindows = Object.freeze({perfect: 0.035, great: 0.07, good: 0.12});
/** How close a hit was: within the perfect, the great or the good window. */
export type TimingGrade = 'perfect' | 'great' | 'good';

/** What was expected, or played, at a time in a lane. */
export interface TimedHit { readonly time: number; readonly lane?: number }
/** What a judge found for one note: a hit with its error and grade, an expected note missed, or a played one nothing expected. */
export type TimingResult =
  | {readonly kind: 'hit'; readonly lane: number; readonly expected: number; readonly played: number; readonly error: number; readonly grade: TimingGrade}
  | {readonly kind: 'miss'; readonly lane: number; readonly expected: number}
  | {readonly kind: 'extra'; readonly lane: number; readonly played: number};

/** The grade of an error in seconds, or undefined outside the widest window. */
export function timingGrade(error: number, windows: TimingWindows = DEFAULT_TIMING_WINDOWS): TimingGrade | undefined {
  const size = Math.abs(error);
  return size <= windows.perfect ? 'perfect' : size <= windows.great ? 'great' : size <= windows.good ? 'good' : undefined;
}

/**
 * Grade what was played against what was expected (DEC-143). Each played
 * time takes the nearest expected one of its lane not yet taken, within the
 * widest window; a second play for one expected time is an extra; an
 * expected time no play took is a miss. Results are in time order.
 */
export function judgeTiming(expected: readonly TimedHit[], played: readonly TimedHit[], windows: TimingWindows = DEFAULT_TIMING_WINDOWS): TimingResult[] {
  const open = [...expected].map(item => ({time: item.time, lane: item.lane ?? 0, taken: false})).sort((a, b) => a.time - b.time);
  const results: TimingResult[] = [];
  for (const play of [...played].sort((a, b) => a.time - b.time)) {
    const lane = play.lane ?? 0;
    let best: typeof open[number] | undefined;
    for (const item of open) {
      if (item.taken || item.lane !== lane || Math.abs(play.time - item.time) > windows.good) continue;
      if (!best || Math.abs(play.time - item.time) < Math.abs(play.time - best.time)) best = item;
    }
    if (!best) { results.push({kind: 'extra', lane, played: play.time}); continue; }
    best.taken = true;
    const error = play.time - best.time;
    results.push({kind: 'hit', lane, expected: best.time, played: play.time, error, grade: timingGrade(error, windows)!});
  }
  for (const item of open) if (!item.taken) results.push({kind: 'miss', lane: item.lane, expected: item.time});
  const at = (result: TimingResult) => result.kind === 'extra' ? result.played : result.expected;
  return results.sort((a, b) => at(a) - at(b));
}

const POINTS: Readonly<Record<TimingGrade, number>> = {perfect: 300, great: 200, good: 100};

/**
 * A note a judge was told of: open until it is played or its window ends, and remembered for a while after, so that it
 * is judged once each time the music plays it, however often its source announces it.
 */
interface ExpectedNote {
  /** Its occurrence, which a `cancel` names. */
  readonly id: string;
  /** What it has in common with itself announced again: its source, and that source's name for it, or its pitch where the source gives none. */
  readonly key: string;
  readonly named: boolean;
  readonly lane: number;
  /** When it is due, on the audio clock. */
  readonly time: number;
  /** The times a press may be for: when it is due, when it had begun as it was announced before, and where it goes on after a pause. */
  times: readonly number[];
  /** When its window is over. Never while the Session is paused within it: the music stands still, and the window with it. */
  ends: number;
  /** Where the Session's clock is then, which counts a loop's passes on, and where in the music that is. Neither while the Session does not play. */
  place?: number;
  readonly position?: number;
  open: boolean;
  /** When the press that was graded for it was made. */
  played?: number | undefined;
  /** The Session's schedule was remade after it was announced: its source may announce it again. */
  again?: boolean;
  /** It was judged and then taken back before it began, so the music has not played it yet. */
  withdrawn?: boolean;
  /** Its source follows the Session: where playback goes on, it keeps the note or takes it back itself. */
  readonly follows: boolean;
  /** Itself where it had begun, when it comes again so soon after that one press is for both. That was heard, even if this one is taken back. */
  begun?: ExpectedNote | undefined;
  cancel: () => void;
}

/** A press no note was known for: it waits until none can be announced for it any more. */
interface EarlyPress { readonly id: string; readonly lane: number; readonly time: number; cancel: () => void }

/** Options of `TimingJudge`: its windows, how a played note finds its expected one, and the Session it counts on. */
export interface TimingJudgeOptions extends GraphModuleOptions {
  /** Window sizes in milliseconds. */
  readonly windows?: Partial<Record<keyof TimingWindows, number>>;
  /** How a played note finds its expected one: by `pitch` (default), by `lane` (its pitch modulo `lanes`), or `any`. */
  readonly match?: 'pitch' | 'lane' | 'any';
  readonly lanes?: number;
  /** Borrowed. Defaults to the Session the context lends; a seek on it starts the count again, and so does playing from its start after a stop or its end. */
  readonly session?: ModuleSession;
}

/**
 * A judge (DEC-143): expected notes in — as a score's note stream sends
 * them, ahead of when they sound — and played notes in, with the times they
 * were played; for each, a timed result out, `hit <lane> <ms> <grade>`,
 * `miss <lane>` or `extra <lane>`; and `score`, `combo` and `accuracy` as
 * values. `reset` starts the count again, and so does a seek of the Session.
 *
 * A press is graded at once against the nearest note of its lane announced
 * by then. One that comes before its note is announced waits for it, and is an
 * extra when no note can be announced for it any more: the widest window after
 * it. A miss is called when a press made at the end of its window, as heard,
 * would have reached the page.
 *
 * A note is judged once each time the music plays it. One announced and not
 * begun when the Session pauses, or when its rate or tempo changes, is taken
 * back and expected again where it comes then; if it was played already it
 * keeps the result it has, however much later that is. One that has begun stays
 * expected until its window is over, and while the Session is paused the window
 * stands still with the music. If the music goes back to it, as it does at a
 * slower tempo or where a stream had stood still, it is expected again, as in the
 * next pass of a loop, unless it comes so soon after that one press is for both. The judge knows a note by its
 * source's name for it, `noteId`, and one without a name by its pitch and its place.
 */
export class TimingJudge extends GraphModule {
  static readonly type = 'webmusic.judge';
  readonly inputs = {
    command: this.input('command', 'reset starts the count again', value => { if (value.selector !== 'reset' && value.selector !== 'bang') return false; this.reset(); }),
  };
  readonly outputs = {result: this.output('result', 'hit <lane> <ms> <grade>, miss <lane> or extra <lane>, timed')};
  readonly expected: NoteInputPort;
  readonly played: NoteInputPort;
  readonly params: ParamSurface;
  readonly windows: TimingWindows;
  readonly match: 'pitch' | 'lane' | 'any';
  readonly lanes: number;
  readonly #score: ParamHandle;
  readonly #combo: ParamHandle;
  readonly #accuracy: ParamHandle;
  readonly #session?: ModuleSession;
  /** What places a note given on another axis than the audio clock's. */
  readonly #placing: NoteTimeSource;
  /** Who sends notes under each source's label, since two may use the same: a port has the place of one that has gone, as a module made again has. */
  readonly #senders = new Map<string, (NoteOutputPort | undefined)[]>();
  /** The notes that are open, in the order of their times. */
  readonly #open: ExpectedNote[] = [];
  /** Those that have their result, for as long as their sources may announce them again. */
  #past: ExpectedNote[] = [];
  readonly #early: EarlyPress[] = [];
  /** Where the Session's clock was when its schedule was broken, and the loop it played. */
  #broken?: {readonly place: number; readonly loop: SessionSchedulingSnapshot['loop']};
  /** The music was stopped: playing it again starts the count again. */
  #over = false;
  #stopSession?: () => void;
  #judged = 0;
  #earned = 0;

  constructor(options: TimingJudgeOptions = {}) {
    super(TimingJudge.type, options);
    const ms = (value: number | undefined, fallback: number) => value !== undefined && Number.isFinite(value) && value > 0 ? value / 1000 : fallback;
    const perfect = ms(options.windows?.perfect, DEFAULT_TIMING_WINDOWS.perfect);
    const great = Math.max(perfect, ms(options.windows?.great, DEFAULT_TIMING_WINDOWS.great));
    const good = Math.max(great, ms(options.windows?.good, DEFAULT_TIMING_WINDOWS.good));
    this.windows = Object.freeze({perfect, great, good});
    this.match = options.match === 'lane' || options.match === 'any' ? options.match : 'pitch';
    this.lanes = Math.max(1, Math.min(16, Math.trunc(options.lanes ?? 4)));
    const input = (id: string, take: (event: NoteEvent, source: string) => void) => new NoteInputPort({
      accept: (event, producer) => this.guard(() => take(event, this.#source(id, event, producer))),
      disconnect: producer => { for (const senders of this.#senders.values()) if (senders.includes(producer)) senders[senders.indexOf(producer)] = undefined; },
    }, {id});
    this.expected = input('expected', (event, source) => this.#expect(event, source));
    this.played = input('played', (event, source) => this.#play(event, source));
    this.addPort(this.expected, {id: 'expected', label: 'the notes expected, ahead of their time', kind: 'note', direction: 'input'});
    this.addPort(this.played, {id: 'played', label: 'the notes played, with the time they were played', kind: 'note', direction: 'input'});
    this.#score = new ParamHandle({id: 'score', label: 'Score', unit: 'value', type: 'integer', range: {min: 0, max: 1e7}, defaultValue: 0, saved: false}, {baseValue: 0});
    this.#combo = new ParamHandle({id: 'combo', label: 'Combo', unit: 'value', type: 'integer', range: {min: 0, max: 1e5}, defaultValue: 0, saved: false}, {baseValue: 0});
    this.#accuracy = new ParamHandle({id: 'accuracy', label: 'Accuracy', unit: 'value', range: {min: 0, max: 1}, defaultValue: 1, saved: false}, {baseValue: 1});
    this.params = new ParamSurface([this.#score, this.#combo, this.#accuracy]);
    this.#session = options.session ?? this.context?.session;
    this.#placing = {session: this.#session, audio: () => this.clock.context ?? this.audio()};
  }

  exportOptions(): ModuleOptionsJson {
    const windows = {perfect: Math.round(this.windows.perfect * 1000), great: Math.round(this.windows.great * 1000), good: Math.round(this.windows.good * 1000)};
    const changed = Object.entries(windows).some(([key, value]) => value !== Math.round(DEFAULT_TIMING_WINDOWS[key as keyof TimingWindows] * 1000));
    return {...(changed ? {windows} : {}), ...(this.match !== 'pitch' ? {match: this.match} : {}), ...(this.match === 'lane' && this.lanes !== 4 ? {lanes: this.lanes} : {})};
  }

  /** Start the count again: nothing expected and no press waiting, score, combo and accuracy back to their start. */
  reset(): void {
    this.#clear();
    this.#over = false;
    this.#judged = 0;
    this.#earned = 0;
    this.#score.setBaseValue(0);
    this.#combo.setBaseValue(0);
    this.#accuracy.setBaseValue(1);
    this.changed();
  }

  protected override onActivate(): void {
    this.#stopSession = this.#session?.scheduling.subscribe(event => this.guard(() => this.#follow(event)));
  }
  protected override onDispose(): void {
    this.#stopSession?.();
    this.#clear();
  }

  #clear(): void {
    // A listener to a result may start the count again while the rest of a chord is gone through.
    for (const note of this.#open.splice(0)) { note.open = false; note.cancel(); }
    this.#past = [];
    for (const press of this.#early.splice(0)) press.cancel();
  }

  /**
   * The Session's schedule is remade. A seek puts the music elsewhere, and so
   * does playing it again after a stop or its end: the count starts again.
   * Otherwise it goes on from where it is, and its sources announce again what
   * has not begun: such a note is taken back, unless it still comes when it was to,
   * or its source follows the Session and says so itself.
   * The window of one that has begun stands still in a pause, and goes on after it.
   */
  #follow({type, cause, snapshot}: SessionSchedulingEvent): void {
    const session = this.#session!, {paused, referenceTime: now, originTime, originPosition, rate} = snapshot;
    const place = session.scheduling.clock.positionAt(now);
    if (type === 'invalidate') {
      this.#broken = {place, loop: snapshot.loop};
      if (cause === 'seek' || cause === 'play' && (this.#over || this.#atEnd(session))) this.reset();
      else if (cause === 'stop') { this.#clear(); this.#over = true; }
    } else if (type === 'anchor') {
      // The Session's clock counts the passes of a loop, and starts over when the loop goes or moves.
      const loop = this.#broken?.loop, length = loop ? loop.endSeconds - loop.startSeconds : 0;
      const passes = length ? Math.round((this.#broken!.place - place) / length) * length : 0;
      const back = (this.#broken?.place ?? place) - passes - place;
      // A start that waits comes with an anchor more: they are taken off once.
      if (passes) this.#broken = undefined;
      for (const note of [...this.#past, ...this.#open]) {
        if (note.place === undefined || note.position === undefined) continue;
        const stays = staysScheduled(note, cause);
        for (let item: ExpectedNote | undefined = note; item; item = item.begun) {
          if (item.place !== undefined) item.place -= passes;
          if (!stays) item.again = true;
        }
        const comes = !paused && Math.abs(session.scheduling.positionAt(note.time) - note.position) < 1e-3;
        if (note.time > now && !comes && !stays) this.#takeBack(note);
      }
      // A stream that stood still or was late puts the music back a little, and what it plays another time is expected
      // again, but for so short a way that one press is for both.
      if (cause === 'waiting' && back > Math.max(this.windows.good, SAME)) {
        this.#past = this.#past.filter(note => note.withdrawn || note.time > now || note.place === undefined || note.place < place - SAME);
      }
      for (const note of [...this.#open]) {
        if (!note.open || note.place === undefined || note.time > now || note.ends <= now) continue;
        const come = note.times.filter(time => time <= now);
        if (paused && !session.snapshot.ended) {
          note.times = come;
          note.ends = Infinity;
        } else if (note.ends === Infinity || come.length < note.times.length) {
          const goesOn = originTime + (note.place - originPosition) / rate;
          note.times = [...come, goesOn];
          note.ends = goesOn + this.windows.good;
        } else continue;
        this.#arm(note);
        this.#serve(note);
      }
    }
  }

  /** Whether the Session stands at its end, where a play begins anew: it came there, or a pause was asked for on that very line. */
  #atEnd({snapshot: {ended, loop, position, range, durationSeconds}}: ModuleSession): boolean {
    const end = range?.endSeconds ?? durationSeconds;
    return ended || !loop && typeof end === 'number' && position >= end - 1e-3;
  }

  #lane(event: NoteEvent): number {
    const pitch = Math.round(event.pitch.midi);
    return this.match === 'any' ? 0 : this.match === 'lane' ? ((pitch % this.lanes) + this.lanes) % this.lanes : pitch;
  }

  /** A name for who sends a note to an input: its label and, of the ports that use that one, which. What comes from no port is of one sender. */
  #source(input: string, {sourceId}: NoteEvent, producer: NoteOutputPort | undefined): string {
    const label = JSON.stringify([input, sourceId]), senders = this.#senders.get(label) ?? [];
    this.#senders.set(label, senders);
    let place = producer ? senders.indexOf(producer) : -1;
    if (producer && place < 0) {
      const free = senders.indexOf(undefined);
      senders[place = free < 0 ? senders.length : free] = producer;
    }
    return `${label} ${place}`;
  }

  #expect(event: NoteEvent, source: string): void {
    const id = `${source} ${event.occurrenceId}`;
    if (event.gate === 'cancel') { this.#withdraw(id); return; }
    // A note taken up in its middle does not begin here: nobody is to play it.
    if (event.gate !== 'on' || event.continued) return;
    const time = noteAudioTime(event, this.#placing);
    if (time === undefined) return;
    const scheduling = this.#session?.scheduling;
    const note: ExpectedNote = {
      id, key: JSON.stringify([source, event.noteId ?? event.pitch.midi]), named: event.noteId !== undefined, follows: event.follows === true, lane: this.#lane(event), time,
      ...(scheduling && !scheduling.clock.paused ? {place: scheduling.clock.positionAt(time), position: scheduling.positionAt(time)} : {}),
      times: [time], ends: time + this.windows.good, open: true, cancel: () => {},
    };
    // Announced again, it takes its own place: with the result it has, or expected where it comes now. If it had begun
    // before it was announced last, and that time has not come, it is again what it was where it had begun.
    const now = this.clock.now();
    let known = this.#known(note);
    if (known?.begun && known.time > now) { this.#takeBack(known); known = this.#known(note); }
    if (known) {
      this.#drop(known);
      if (!known.withdrawn && known.time <= now) { note.begun = known; note.times = [...known.times, time]; }
      if (!known.open) { this.#past.push(Object.assign(note, {open: false, played: known.played})); return; }
    }
    this.#await(note);
    this.#serve(note);
  }

  /** The note is open until it is played, or until its window ends as heard. */
  #await(note: ExpectedNote): void {
    this.#open.splice(this.#openAt(note.time, true), 0, note);
    this.#arm(note);
  }

  /** Call the note a miss once its window is over as heard. */
  #arm(note: ExpectedNote): void {
    note.cancel();
    note.cancel = note.ends === Infinity ? () => {} : this.#when(note.ends + (this.#listened ? HANDLING : 0), () => this.#heard(), () => this.#miss(note));
  }

  /** The first press that waits for a note of its lane takes it, as it would have when it was made. */
  #serve(note: ExpectedNote): void {
    const press = this.#early.filter(item => item.lane === note.lane && Math.abs(this.#error(note, item.time)) <= this.windows.good).sort((a, b) => a.time - b.time)[0];
    if (!press) return;
    this.#answer(press);
    this.#hit(note, press.time);
  }

  /**
   * The note this one is, if the judge was told of it before: one that is where it was in the music, as after a pause.
   * A source that names its notes says which it is elsewhere too. It is the same where it was taken back before it
   * began, wherever it comes in that pass of the Session's loop, and where the music comes to it so soon that one press
   * would be for both; later the music plays it another time. Without a name, one of its pitch that was taken back is
   * the same if it comes in time for the press it was judged by.
   */
  #known(note: ExpectedNote): ExpectedNote | undefined {
    const {good} = this.windows, {place, position} = note;
    const same = (item: ExpectedNote): boolean => {
      if (item.key !== note.key) return false;
      const placed = place !== undefined && item.place !== undefined;
      if (!note.named) return placed && !!item.again && Math.abs(place - item.place!) < SAME || !!item.withdrawn && Math.abs(note.time - item.played!) <= good;
      const passes = placed ? Math.abs(place - position! - (item.place! - item.position!)) : 0;
      return Math.abs(this.#since(item, note)) <= Math.max(good, SAME) || !!item.withdrawn && passes < 1e-3;
    };
    return [...this.#past, ...this.#about(note.time)].find(same);
  }

  /** How long the music plays from a note to a time and its place. A pause between is no time: the music stood still. */
  #since({time, place}: ExpectedNote, to: {readonly time: number; readonly place?: number | undefined}): number {
    const played = place === undefined || to.place === undefined ? Infinity : (to.place - place) / this.#session!.scheduling.clock.rate;
    return Math.abs(played) < Math.abs(to.time - time) ? played : to.time - time;
  }

  /** Where `time` is among the open notes: the first at or after it, or the first after it. */
  #openAt(time: number, after = false): number {
    let low = 0, high = this.#open.length;
    while (low < high) {
      const middle = (low + high) >>> 1, at = this.#open[middle]!.time;
      if (after ? at <= time : at < time) low = middle + 1; else high = middle;
    }
    return low;
  }

  /** The open notes that come about `time`, and those that have begun or soon do: one of these may have come then, before a pause. */
  #about(time: number): ExpectedNote[] {
    const reach = this.windows.good + 1e-6, begun = this.#openAt(this.clock.now() + reach);
    return [...this.#open.slice(0, begun), ...this.#open.slice(Math.max(begun, this.#openAt(time - reach)), this.#openAt(time + reach))];
  }

  /** How far `time` is from the note: from the nearest of the times a press may be for. */
  #error(note: ExpectedNote, time: number): number {
    return note.times.map(at => time - at).reduce((nearest, error) => Math.abs(error) < Math.abs(nearest) ? error : nearest);
  }

  /** A source takes a note back before it begins. One that has begun was heard, and stays expected. */
  #withdraw(id: string): void {
    const now = this.clock.now(), named = (item: ExpectedNote) => item.id === id && item.time > now;
    const note = this.#past.find(named) ?? this.#open.find(named);
    if (note) this.#takeBack(note);
  }

  /**
   * The note does not come when it was to. If it was judged, that is its result when it is announced again. One that had
   * begun a moment before is as it was there: expected, or judged for that time.
   */
  #takeBack(note: ExpectedNote): void {
    const {begun, open, played} = note;
    if (!open && !begun) { note.withdrawn = true; return; }
    this.#drop(note);
    if (!begun) return;
    if (open) this.#await(begun); else this.#past.push(Object.assign(begun, {open, played}));
  }

  #play(event: NoteEvent, source: string): void {
    const id = `${source} ${event.occurrenceId}`;
    if (event.gate === 'cancel') {
      // One sent ahead of its time may be taken back; what was played was played.
      const press = this.#early.find(item => item.id === id && item.time > this.clock.now());
      if (press) this.#answer(press);
    }
    if (event.gate !== 'on') return;
    const time = noteAudioTime(event, this.#placing);
    if (time === undefined) return;
    // What nobody played in time comes before what is played after it, so a combo counts in the order of the music.
    const {good} = this.windows, until = Math.min(time, this.#heard());
    for (const note of this.#open.slice(0, this.#openAt(until - good))) if (note.open && note.ends < until) this.#miss(note);
    const lane = this.#lane(event), distance = (note: ExpectedNote) => Math.abs(this.#error(note, time));
    let best: ExpectedNote | undefined;
    for (const note of this.#about(time)) {
      if (note.lane === lane && distance(note) <= good && (!best || distance(note) < distance(best))) best = note;
    }
    if (best) { this.#hit(best, time); return; }
    const press: EarlyPress = {id, lane, time, cancel: () => {}};
    this.#early.push(press);
    // A note is announced before its time, so none comes for this press once the clock is past its window.
    press.cancel = this.#when(Math.max(time + good, this.clock.now()) + (this.#listened ? HANDLING : 1e-6), () => this.clock.now(), () => {
      this.#answer(press);
      this.outputs.result.send(message('extra', [intAtom(lane)], time));
    });
  }

  #hit(note: ExpectedNote, time: number): void {
    const error = this.#error(note, time), grade = timingGrade(error, this.windows)!;
    note.played = time;
    this.#close(note);
    this.#count(grade);
    this.outputs.result.send(message('hit', [intAtom(note.lane), floatAtom(Math.round(error * 10000) / 10), symbolAtom(grade)], time));
  }

  /** Not played by the end of the widest window: a miss, with that time. */
  #miss(note: ExpectedNote): void {
    this.#close(note);
    this.#count(undefined);
    this.outputs.result.send(message('miss', [intAtom(note.lane)], note.ends));
  }

  #answer(press: EarlyPress): void {
    press.cancel();
    this.#early.splice(this.#early.indexOf(press), 1);
  }

  #drop(note: ExpectedNote): void {
    note.cancel();
    const notes = note.open ? this.#open : this.#past;
    notes.splice(notes.indexOf(note), 1);
  }

  /** The note has its result. It is remembered, and those are forgotten that the music is past. */
  #close(note: ExpectedNote): void {
    this.#drop(note);
    note.open = false;
    this.#past = [...this.#past.filter(item => !this.#isPast(item)), note];
  }

  /**
   * Whether the music is past a note, and comes to it again only to play it another time. While the Session is paused
   * the music stands, and what it had just played is remembered. A note that was judged and taken back, and has a name
   * to be known by, is still to come until its pass of the Session's loop is over.
   */
  #isPast(note: ExpectedNote): boolean {
    const scheduling = this.#session?.scheduling, time = this.clock.now(), place = scheduling?.clock.positionAt(time);
    if (this.#since(note, {time, place}) <= this.windows.good + 2 * SAME) return false;
    if (!note.withdrawn || !note.named) return true;
    return place !== undefined && note.place !== undefined && place - scheduling!.positionAt(time) > note.place - note.position! + 1e-3;
  }

  /** Whether somebody listens and plays to the clock's audio: an offline render has no speakers, and a clock of another kind is taken to be exact. */
  get #listened(): boolean { return typeof (this.clock.context as {getOutputTimestamp?: unknown} | undefined)?.getOutputTimestamp === 'function'; }

  /** What is heard now, on the audio clock: what was rendered is still on its way to the speakers. */
  #heard(): number {
    const now = this.clock.now();
    return this.#listened ? Math.min(now, inputClockFor(this.clock.context!).now()) : now;
  }

  /**
   * Call `work` once `read()` has come to `time`. The clock calls ahead of what it is asked for, and what is heard is
   * behind it: the rest is waited out. One that calls earlier than it says is asked for as much later, or it would call
   * again at once, without end. A page that was held up has gestures and notes to hear of first, and gets one more turn.
   */
  #when(time: number, read: () => number, work: () => void): () => void {
    let stop = () => {}, held = false, ahead = this.clock.lookahead ?? 0;
    const wait = (until: number) => {
      const asked = until + this.clock.now() - read() + ahead;
      stop = this.clock.schedule(asked, () => {
        const late = read() - time;
        if (late < -0.001) { ahead = Math.max(ahead, asked - this.clock.now()); wait(time); }
        else if (late > HANDLING && this.#listened && !held) { held = true; wait(read() + HANDLING); }
        else work();
      });
    };
    wait(time);
    return () => stop();
  }

  #count(grade: TimingGrade | undefined): void {
    this.#judged++;
    this.#earned += grade ? POINTS[grade] / POINTS.perfect : 0;
    this.#score.setBaseValue(this.#score.snapshot.baseValue + (grade ? POINTS[grade] : 0));
    this.#combo.setBaseValue(grade ? this.#combo.snapshot.baseValue + 1 : 0);
    this.#accuracy.setBaseValue(this.#earned / this.#judged);
    this.changed();
  }
}

/** Options of `KeySource`: the keys that are lanes, the pitch the first plays and where key presses come from. */
export interface KeySourceOptions extends GraphModuleOptions {
  /** The keys that are lanes, by their codes (`KeyD`, `Space`, `ArrowLeft`); lane 0 first. Default D F J K. */
  readonly keys?: readonly string[];
  /** The MIDI pitch lane 0 plays; the others follow. Default 60. */
  readonly base?: number;
  /** Where key presses come from; the page's document by default. */
  readonly target?: EventTarget;
}

/**
 * The computer keyboard as lanes (DEC-143): each chosen key, pressed, plays
 * a note — pitch `base` plus its lane — and sends `<lane> 1`, and released
 * ends it and sends `<lane> 0`. Its notes are live gestures, on the page's
 * performance clock as a MIDI keyboard's are: a sound plays one at once and
 * holds it for as long as the key is down, whatever the Session does. Its
 * messages carry the time of the press on the audio clock, as heard. A key
 * typed into a field, or pressed with Command, Control or Alt, is not a
 * lane's; a key that comes up always ends its lane, and Command coming up or
 * the window losing the keyboard ends every lane.
 */
export class KeySource extends GraphModule {
  static readonly type = 'webmusic.key';
  readonly outputs = {lane: this.output('lane', '<lane> 1 when its key goes down, <lane> 0 when it comes up, timed')};
  readonly notes: NoteOutputPort;
  readonly keys: readonly string[];
  readonly base: number;
  readonly #target?: EventTarget;
  readonly #held = new Map<number, string>();
  #count = 0;
  #listening?: () => void;

  constructor(options: KeySourceOptions = {}) {
    super(KeySource.type, options);
    const keys = (options.keys ?? ['KeyD', 'KeyF', 'KeyJ', 'KeyK']).filter(key => typeof key === 'string' && /^[\w]{1,24}$/.test(key)).slice(0, 16);
    this.keys = Object.freeze(keys.length ? keys : ['KeyD', 'KeyF', 'KeyJ', 'KeyK']);
    this.base = Math.max(0, Math.min(127 - this.keys.length, Math.trunc(options.base ?? 60)));
    this.#target = options.target;
    this.notes = new NoteOutputPort({id: 'notes'});
    this.addPort(this.notes, {id: 'notes', label: 'a note for each key held, at the time it was pressed', kind: 'note', direction: 'output'});
  }

  exportOptions(): ModuleOptionsJson {
    const standard = this.keys.join() === 'KeyD,KeyF,KeyJ,KeyK';
    return {...(standard ? {} : {keys: [...this.keys]}), ...(this.base !== 60 ? {base: this.base} : {})};
  }

  /** Press or release lane `lane` as its key would, at a time of the page's clock in milliseconds, as an event's `timeStamp` gives it (now by default). */
  press(lane: number, down: boolean, at = performance.now()): void {
    if (!(lane >= 0 && lane < this.keys.length)) return;
    const held = this.#held.get(lane);
    if (down === !!held) return;
    // Two of them may play one instrument, so a note is named for the one it comes from.
    const occurrenceId = held ?? `${this.id}:${++this.#count}`;
    if (down) this.#held.set(lane, occurrenceId); else this.#held.delete(lane);
    this.notes.emit({occurrenceId, sourceId: KeySource.type, pitch: {midi: this.base + lane}, velocity: 0.8, gate: down ? 'on' : 'off', axis: 'performance-seconds', time: at / 1000, epoch: 0});
    this.outputs.lane.send(message('list', [intAtom(lane), intAtom(down ? 1 : 0)], this.#heardAt(at)));
  }

  /** What was heard at a time of the page's clock; the clock's now where no audio says so. */
  #heardAt(at: number): number { try { return inputClockFor(this.audio()).audioTimeOf(at); } catch { return this.clock.now(); } }

  protected override onActivate(): void {
    const target = this.#target ?? (typeof document !== 'undefined' ? document : undefined);
    if (!target) return;
    const releaseAll = (event: Event) => this.guard(() => { for (const lane of [...this.#held.keys()]) this.press(lane, false, gestureTime(event)); });
    const listener = (event: Event) => this.guard(() => {
      const key = event as KeyboardEvent;
      const down = key.type === 'keydown';
      // A key let go while Command is held sends no key-up on macOS: Command coming up ends every lane.
      if (!down && key.key === 'Meta') { releaseAll(event); return; }
      const lane = this.keys.indexOf(key.code);
      if (lane < 0) return;
      // Only a press is the field's or a shortcut's: a key that comes up ends its note whatever is held with it and
      // wherever the focus went, so no lane stays down.
      if (down) {
        if (key.repeat || key.metaKey || key.ctrlKey || key.altKey || isTyping(key)) return;
      }
      this.press(lane, down, gestureTime(key));
    });
    // A window that loses the keyboard hears no key come up: its lanes end there.
    const view = (target as {defaultView?: EventTarget | null}).defaultView ?? (typeof window !== 'undefined' ? window : undefined);
    target.addEventListener('keydown', listener);
    target.addEventListener('keyup', listener);
    view?.addEventListener('blur', releaseAll);
    this.#listening = () => { target.removeEventListener('keydown', listener); target.removeEventListener('keyup', listener); view?.removeEventListener('blur', releaseAll); };
  }

  protected override onDispose(): void {
    this.#listening?.();
    for (const lane of [...this.#held.keys()]) this.press(lane, false);
  }
}

/** Options of `LatencyCheck`: how many clicks it plays and how far apart. */
export interface LatencyCheckOptions extends GraphModuleOptions {
  /** How many clicks a check plays. Default 8. */
  readonly clicks?: number;
  /** Seconds between clicks. Default 0.5. */
  readonly interval?: number;
}

/**
 * A latency check (DEC-143): `start` plays clicks; a person taps along —
 * `tap`, or any message, with the time of the gesture — and each tap is set
 * against the click nearest it. After four taps or more, `offset` is the
 * middle of their errors added to the offset the device already uses, sent
 * as `offset <ms>`; `keep` makes it the device's offset, for every input
 * clock of this page and the next visit.
 */
export class LatencyCheck extends GraphModule {
  static readonly type = 'webmusic.latency';
  readonly inputs = {
    command: this.input('command', 'start plays the clicks, keep keeps the offset, reset ends the check and forgets its taps', value => this.#command(value)),
    tap: this.input('tap', 'a tap, with the time of its gesture', value => this.tap(value.time ?? this.#heard())),
  };
  readonly outputs = {offset: this.output('offset', 'offset <ms>: what the taps say the device adds')};
  readonly params: ParamSurface;
  readonly clicks: number;
  readonly interval: number;
  readonly #offset: ParamHandle;
  #times: number[] = [];
  #errors: number[] = [];
  #output?: GainNode;

  constructor(options: LatencyCheckOptions = {}) {
    super(LatencyCheck.type, options);
    this.clicks = Math.max(4, Math.min(32, Math.trunc(options.clicks ?? 8)));
    this.interval = Math.max(0.25, Math.min(2, options.interval ?? 0.5));
    this.#offset = new ParamHandle({id: 'offset', label: 'Offset', unit: 'ms', range: {min: -500, max: 500}, defaultValue: 0, step: 1, saved: false}, {baseValue: 0});
    this.params = new ParamSurface([this.#offset]);
  }

  exportOptions(): ModuleOptionsJson { return {...(this.clicks !== 8 ? {clicks: this.clicks} : {}), ...(this.interval !== 0.5 ? {interval: this.interval} : {})}; }

  /** What is heard now, which a tap that names no time was made to; the clock's now where no audio says so. */
  #heard(): number { try { return inputClockFor(this.audio()).now(); } catch { return this.clock.now(); } }

  /** The clicks of the check under way, on the audio clock. */
  get times(): readonly number[] { return this.#times; }

  /** Play the clicks, from half a second from now; those of a check still under way are taken back. */
  start(): void {
    this.#silence();
    const from = this.clock.now() + 0.5;
    this.#times = Array.from({length: this.clicks}, (_, index) => from + index * this.interval);
    this.#errors = [];
    try {
      const context = this.audio();
      this.#output ??= context.createGain();
      if (this.#output.numberOfOutputs && !this.#connected) { this.#output.connect(context.destination); this.#connected = true; }
      for (const time of this.#times) {
        const osc = context.createOscillator(), gain = context.createGain();
        osc.frequency.value = 1500;
        gain.gain.setValueAtTime(0.4, time);
        gain.gain.exponentialRampToValueAtTime(0.001, time + 0.04);
        osc.connect(gain).connect(this.#output);
        osc.start(time);
        osc.stop(time + 0.05);
        this.#clicking.push(osc);
      }
    } catch { /* No audio: the clicks are kept to set taps against, as a test or a visual cue does. */ }
  }
  #connected = false;
  #clicking: OscillatorNode[] = [];
  #silence(): void {
    for (const osc of this.#clicking.splice(0)) { try { osc.stop(); osc.disconnect(); } catch { /* It is over. */ } }
  }

  /** Set a tap at audio-clock `time` against the nearest click; after four, send the offset. */
  tap(time: number): void {
    if (!this.#times.length) return;
    const nearest = this.#times.reduce((best, click) => Math.abs(click - time) < Math.abs(best - time) ? click : best);
    if (Math.abs(nearest - time) > this.interval / 2) return;
    this.#errors.push(time - nearest);
    if (this.#errors.length < 4) return;
    const sorted = [...this.#errors].sort((a, b) => a - b);
    const middle = sorted.length % 2 ? sorted[(sorted.length - 1) / 2]! : (sorted[sorted.length / 2 - 1]! + sorted[sorted.length / 2]!) / 2;
    let current: number;
    try { current = inputClockFor(this.audio()).offset; } catch { current = 0; }
    const ms = Math.round((current + middle) * 1000);
    this.#offset.setBaseValue(Math.max(-500, Math.min(500, ms)));
    this.outputs.offset.send(message('offset', [intAtom(ms)]));
    this.changed();
  }

  /** Make the measured offset the device's own. */
  keep(): void {
    const seconds = this.#offset.snapshot.baseValue / 1000;
    try { inputClockFor(this.audio()).setOffset(seconds); } catch { /* No audio clock to set. */ }
    try { writeInputOffset(seconds); } catch { /* Out of range: nothing kept. */ }
  }

  #command(value: Message): void | false {
    if (value.selector === 'start' || value.selector === 'bang') this.start();
    else if (value.selector === 'keep') this.keep();
    else if (value.selector === 'reset') { this.#silence(); this.#times = []; this.#errors = []; }
    else return false;
  }

  protected override onDispose(): void { this.#silence(); try { this.#output?.disconnect(); } catch { /* Already gone. */ } }
}
