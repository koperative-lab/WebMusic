// Time for interaction (DEC-143): commands that land on the grid, gestures
// graded against what was expected, and the computer keyboard as lanes.
//
// `Quantizer` passes a message on at the Session's next grid line, with that
// time. `judgeTiming` grades played times against expected ones; the
// `TimingJudge` module does it live — expected notes arrive ahead of when
// they sound, played notes with the time they were played — and sends a
// timed result for each, keeping score, combo and accuracy as values. A
// `KeySource` turns chosen keys into notes and messages with the time each
// was pressed, on the audio clock.
//
// Ownership: each module borrows the Session, the clock and the page's
// keyboard; it owns its ports, parameters, scheduled events and listeners,
// and releases them on dispose.

import type {ModuleSession} from '../session';
import type {SessionScheduleSegment} from '../session-scheduling';
import {DEFAULT_MUSICAL_TEMPO, timeValueSeconds, type MusicalTempo} from '../transport';
import {inputClockFor, writeInputOffset} from '../input-clock';
import {GraphModule, type GraphModuleOptions, type ModuleOptionsJson} from '../module/graph-module';
import {AudioMessageClock, floatAtom, intAtom, message, messageClockFor, symbolAtom, type Message, type MessageClock} from '../module/message';
import {NoteInputPort, NoteOutputPort, type NoteEvent} from '../module/note-port';
import {ParamHandle, ParamSurface} from '../module/parameter';

const EPSILON = 1e-9;

/** How long after a gesture a page may hear of it, in seconds: a judge waits this much past a window before it calls a miss. */
const HANDLING = 0.03;

/** The length of a grid in Session seconds: `beat`, `bar`, or a time value such as `8n` or `16t`. */
export function gridSeconds(grid: string, tempo: MusicalTempo = DEFAULT_MUSICAL_TEMPO): number {
  const beat = 60 / tempo.bpm * 4 / tempo.beatUnit;
  if (grid === 'beat') return beat;
  if (grid === 'bar') return beat * tempo.beatsPerBar;
  const seconds = timeValueSeconds(grid, tempo);
  if (!(Number.isFinite(seconds) && seconds > 0)) throw new RangeError(`${grid} is not a grid: say beat, bar or a note value such as 8n.`);
  return seconds;
}

/**
 * The first grid line at or after audio-clock `time` in a stretch of the
 * Session's schedule: its audio-clock time and its Session position.
 * Undefined when the stretch has none.
 */
export function nextGridLine(segments: readonly SessionScheduleSegment[], time: number, grid: number | ((position: number) => number)): {time: number; position: number} | undefined {
  for (const segment of segments) {
    if (segment.referenceEnd <= time) continue;
    const from = segment.positionStart + Math.max(0, time - segment.referenceStart) * segment.rate;
    // A grid in seconds is even from position 0; a function finds the line itself, as a tempo map does (DEC-143).
    const line = typeof grid === 'number' ? Math.ceil(from / grid - EPSILON) * grid : grid(from);
    if (line < segment.positionEnd - EPSILON) return {time: segment.referenceStart + (line - segment.positionStart) / segment.rate, position: line};
  }
  return undefined;
}

/** Options of `Quantizer`: the grid it waits for and the Session it reads. */
export interface QuantizerOptions extends GraphModuleOptions {
  /** `beat` (default), `bar` or a note value such as `8n`. */
  readonly grid?: string;
  /** Borrowed. Defaults to the Session the context lends. */
  readonly session?: ModuleSession;
}

/**
 * Pass a message on at the Session's next grid line, with that time
 * (DEC-143): a press becomes a start on the next bar. While the Session does
 * not play, a message passes at once.
 */
export class Quantizer extends GraphModule {
  static readonly type = 'webmusic.quantize';
  readonly inputs = {
    message: this.input('message', 'anything: passed on at the next grid line', value => this.#take(value)),
    grid: this.input('grid', 'beat, bar or a note value such as 8n: the grid from now on', value => this.#setGrid(value)),
  };
  readonly outputs = {message: this.output('message', 'what came in, on the grid, with the time it lands')};
  readonly #session?: ModuleSession;
  #grid: string;

  constructor(options: QuantizerOptions = {}) {
    super(Quantizer.type, options);
    this.#session = options.session ?? this.context?.session;
    this.#grid = 'beat';
    if (options.grid !== undefined) { gridSeconds(options.grid); this.#grid = options.grid; }
  }

  get grid(): string { return this.#grid; }
  exportOptions(): ModuleOptionsJson { return {grid: this.#grid}; }

  /** When a message given now, or at `time`, would land. Undefined while the Session does not play. */
  landing(time = this.clock.now()): number | undefined {
    const session = this.#session;
    if (!session || session.snapshot.paused) return undefined;
    const map = this.musicalTime?.map?.();
    const grid = gridSeconds(this.#grid, this.musicalTime?.tempo() ?? DEFAULT_MUSICAL_TEMPO);
    return nextGridLine(session.scheduling.segments(time, time + grid * 4 + 1), time, map ? (position: number) => map.nextLine(position, this.#grid) : grid)?.time;
  }

  #take(value: Message): void {
    const at = this.landing(this.timeOf(value));
    if (at === undefined) { this.outputs.message.send(value); return; }
    this.clock.schedule(at, () => this.outputs.message.send({...value, time: at}));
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
interface Pending { readonly time: number; readonly lane: number; cancel: () => void }

/** Options of `TimingJudge`: its windows, how a played note finds its expected one, and the Session it counts on. */
export interface TimingJudgeOptions extends GraphModuleOptions {
  /** Window sizes in milliseconds. */
  readonly windows?: Partial<Record<keyof TimingWindows, number>>;
  /** How a played note finds its expected one: by `pitch` (default), by `lane` (its pitch modulo `lanes`), or `any`. */
  readonly match?: 'pitch' | 'lane' | 'any';
  readonly lanes?: number;
  /** Borrowed. Defaults to the Session the context lends; a seek on it starts the count again. */
  readonly session?: ModuleSession;
}

/**
 * A judge (DEC-143): expected notes in — as a score's note stream sends
 * them, ahead of when they sound — and played notes in, with the times they
 * were played; for each, a timed result out, `hit <lane> <ms> <grade>`,
 * `miss <lane>` or `extra <lane>`; and `score`, `combo` and `accuracy` as
 * values. `reset` starts the count again, and so does a seek of the Session.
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
  readonly #lent?: MessageClock;
  readonly #pending: Pending[] = [];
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
    this.expected = new NoteInputPort({accept: event => this.guard(() => this.#expect(event))}, {id: 'expected'});
    this.played = new NoteInputPort({accept: event => this.guard(() => this.#play(event))}, {id: 'played'});
    this.addPort(this.expected, {id: 'expected', label: 'the notes expected, ahead of their time', kind: 'note', direction: 'input'});
    this.addPort(this.played, {id: 'played', label: 'the notes played, with the time they were played', kind: 'note', direction: 'input'});
    this.#score = new ParamHandle({id: 'score', label: 'Score', unit: 'value', type: 'integer', range: {min: 0, max: 1e7}, defaultValue: 0, saved: false}, {baseValue: 0});
    this.#combo = new ParamHandle({id: 'combo', label: 'Combo', unit: 'value', type: 'integer', range: {min: 0, max: 1e5}, defaultValue: 0, saved: false}, {baseValue: 0});
    this.#accuracy = new ParamHandle({id: 'accuracy', label: 'Accuracy', unit: 'value', range: {min: 0, max: 1}, defaultValue: 1, saved: false}, {baseValue: 1});
    this.params = new ParamSurface([this.#score, this.#combo, this.#accuracy]);
    this.#session = options.session ?? this.context?.session;
    this.#lent = options.clock;
  }

  exportOptions(): ModuleOptionsJson {
    const windows = {perfect: Math.round(this.windows.perfect * 1000), great: Math.round(this.windows.great * 1000), good: Math.round(this.windows.good * 1000)};
    const changed = Object.entries(windows).some(([key, value]) => value !== Math.round(DEFAULT_TIMING_WINDOWS[key as keyof TimingWindows] * 1000));
    return {...(changed ? {windows} : {}), ...(this.match !== 'pitch' ? {match: this.match} : {}), ...(this.match === 'lane' && this.lanes !== 4 ? {lanes: this.lanes} : {})};
  }

  /** Start the count again: nothing expected, score, combo and accuracy back to their start. */
  reset(): void {
    for (const item of this.#pending.splice(0)) item.cancel();
    this.#judged = 0;
    this.#earned = 0;
    this.#score.setBaseValue(0);
    this.#combo.setBaseValue(0);
    this.#accuracy.setBaseValue(1);
    this.changed();
  }

  protected override onActivate(): void {
    // A seek takes back what was expected: the count starts again from where the music is.
    this.#stopSession = this.#session?.subscribe(event => {
      if (event.type === 'invalidate' && event.command.type === 'seek') this.guard(() => this.reset());
    });
  }
  protected override onDispose(): void {
    this.#stopSession?.();
    for (const item of this.#pending.splice(0)) item.cancel();
  }

  #lane(event: NoteEvent): number {
    const pitch = Math.round(event.pitch.midi);
    return this.match === 'any' ? 0 : this.match === 'lane' ? ((pitch % this.lanes) + this.lanes) % this.lanes : pitch;
  }

  #expect(event: NoteEvent): void {
    if (event.gate !== 'on') return;
    const item: Pending = {time: event.time, lane: this.#lane(event), cancel: () => {}};
    const end = event.time + this.windows.good;
    const miss = (at: number) => {
      const index = this.#pending.indexOf(item);
      if (index < 0) return;
      this.#pending.splice(index, 1);
      this.#count(undefined);
      this.outputs.result.send(message('miss', [intAtom(item.lane)], at));
    };
    // Not played by the end of the widest window: a miss, with that time. The clock says so ahead of it,
    // and what is heard then was sent to the speakers before it: the rest of the window is waited out.
    const close = (at: number) => {
      const left = this.#left(end);
      if (left <= 0.001) { miss(at); return; }
      item.cancel = this.clock.schedule(this.clock.now() + (this.#audioClock()?.lookahead ?? 0) + left, () => close(at));
    };
    item.cancel = this.clock.schedule(end, close);
    this.#pending.push(item);
  }

  /** The audio clock it keeps time by, which delivers early; none on another clock a host lends, which is taken to be exact. */
  #audioClock(): AudioMessageClock | undefined {
    const clock = this.#lent ?? messageClockFor(this.audio());
    return clock instanceof AudioMessageClock ? clock : undefined;
  }

  /** Seconds until a gesture made at `end`, as heard, has reached the page. */
  #left(end: number): number {
    const context = this.#audioClock()?.context;
    if (!context) return 0;
    // An offline render has no speakers and nobody playing to them.
    if (typeof (context as {getOutputTimestamp?: unknown}).getOutputTimestamp !== 'function') return end - context.currentTime;
    return end + HANDLING - Math.min(context.currentTime, inputClockFor(context).now());
  }

  #play(event: NoteEvent): void {
    if (event.gate !== 'on') return;
    const lane = this.#lane(event), time = event.time;
    let best: Pending | undefined;
    for (const item of this.#pending) {
      if (item.lane !== lane || Math.abs(time - item.time) > this.windows.good) continue;
      if (!best || Math.abs(time - item.time) < Math.abs(time - best.time)) best = item;
    }
    if (!best) { this.outputs.result.send(message('extra', [intAtom(lane)], time)); return; }
    this.#pending.splice(this.#pending.indexOf(best), 1);
    best.cancel();
    const error = time - best.time;
    const grade = timingGrade(error, this.windows)!;
    this.#count(grade);
    this.outputs.result.send(message('hit', [intAtom(lane), floatAtom(Math.round(error * 10000) / 10), symbolAtom(grade)], time));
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
 * ends it and sends `<lane> 0`, each with the time it was pressed on the
 * audio clock. A key typed into a field, or pressed with Command, Control
 * or Alt, is not a lane's; a key that comes up always ends its lane, and
 * Command coming up or the window losing the keyboard ends every lane.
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

  /** Press or release lane `lane` at audio-clock `time` (now by default), as its key would. */
  press(lane: number, down: boolean, time = this.clock.now()): void {
    if (!(lane >= 0 && lane < this.keys.length)) return;
    const held = this.#held.get(lane);
    if (down === !!held) return;
    const occurrenceId = held ?? `${this.type}:${++this.#count}`;
    if (down) this.#held.set(lane, occurrenceId); else this.#held.delete(lane);
    this.notes.emit({occurrenceId, sourceId: KeySource.type, pitch: {midi: this.base + lane}, velocity: 0.8, gate: down ? 'on' : 'off', axis: 'audio-context-seconds', time,
      epoch: this.context?.session?.scheduling.epoch ?? 0});
    this.outputs.lane.send(message('list', [intAtom(lane), intAtom(down ? 1 : 0)], time));
  }

  protected override onActivate(): void {
    const target = this.#target ?? (typeof document !== 'undefined' ? document : undefined);
    if (!target) return;
    const timeOf = (event: Event): number => { try { return inputClockFor(this.audio()).timeOfEvent(event); } catch { return this.clock.now(); } };
    const releaseAll = (event: Event) => this.guard(() => { const time = timeOf(event); for (const lane of [...this.#held.keys()]) this.press(lane, false, time); });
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
        if (key.repeat || key.metaKey || key.ctrlKey || key.altKey) return;
        const element = key.target as {localName?: string; isContentEditable?: boolean} | null;
        if (element && (element.isContentEditable || ['input', 'textarea', 'select'].includes(element.localName ?? ''))) return;
      }
      this.press(lane, down, timeOf(key));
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
    tap: this.input('tap', 'a tap, with the time of its gesture', value => this.tap(this.timeOf(value))),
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
