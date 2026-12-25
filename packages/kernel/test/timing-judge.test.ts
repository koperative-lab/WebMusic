// @vitest-environment jsdom
// A judge as it runs (DEC-143): on an audio clock whose output is heard later
// than it is rendered, in a project as in code, with notes announced a little
// ahead, gestures on their own axis, and a Session that pauses, turns and moves.
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {
  AudioMessageClock, ManualMessageClock, ModuleAudioEnvironment, ModuleContext, ModuleProjectRuntime, NoteOutputPort, ProjectPluginRegistry, createMusicalTimeSource, parseMessage, parseModuleProject,
  type Message, type ModuleEnvironment, type NoteEvent, type NoteInputPort,
} from '../src/module';
import {KeySource, LatencyCheck, TimingJudge, judgeTiming, type TimingJudgeOptions, type TimingResult} from '../src/message';
import {Sequencer, createSequence, type Sequence} from '../src/sequence';
import {SessionTransport} from '../src/session';
import {createKernelPlugins} from './kernel-plugins';
import {FakeContext} from './processor-fakes';

/** An audio context on the page's own (fake) time, heard `delay` seconds after it is rendered. */
class Output extends FakeContext {
  readonly delay: number;
  constructor(delay: number) {
    super();
    this.state = 'running';
    this.delay = delay;
    Object.defineProperty(this, 'currentTime', {get: () => performance.now() / 1000});
  }
  getOutputTimestamp() { return {contextTime: this.currentTime - this.delay, performanceTime: performance.now()}; }
}

const disposals: (() => void)[] = [];
beforeEach(async () => { vi.useFakeTimers(); await vi.advanceTimersByTimeAsync(1000); });
afterEach(() => { for (const dispose of disposals.splice(0).reverse()) dispose(); vi.useRealTimers(); });

const now = () => performance.now() / 1000;
const until = (time: number) => vi.advanceTimersByTimeAsync(Math.max(0, Math.round((time - now()) * 1000)));
const at = (time: number, work: () => void) => { setTimeout(work, Math.max(0, (time - now()) * 1000)); };

let count = 0;
/** A note on the audio clock, as a sequence or a score announces it. */
const note = (time: number, pitch = 60, more: Partial<NoteEvent> = {}): NoteEvent =>
  ({occurrenceId: `note-${++count}`, sourceId: 'music', pitch: {midi: pitch}, velocity: 0.8, gate: 'on', axis: 'audio-context-seconds', time, epoch: 0, ...more});
/** A key of a MIDI keyboard pressed to what is heard at `time`: the page hears of it a moment later, with the time it was pressed. */
const press = (output: Output, time: number, played: Pick<NoteInputPort, 'accept'>, pitch = 60) =>
  at(time + output.delay + 0.006, () => played.accept(note((time + output.delay), pitch, {sourceId: 'keys', axis: 'performance-seconds'})));

type Judge = Pick<TimingJudge, 'expected' | 'played'> & {value(name: string): number; reset(): void; readonly results: string[]; readonly sent: number[]};
/** What a judge sends: `hit <ms> <grade>`, `miss` or `extra`, each with its time, and when it was sent. */
function judged(ports: readonly {readonly id: string}[], value: (name: string) => number): Judge {
  const port = <T>(id: string) => ports.find(item => item.id === id) as unknown as T;
  const results: string[] = [], sent: number[] = [];
  port<{subscribe(listener: (value: Message) => void): void}>('result').subscribe(item => {
    results.push(`${item.selector}${item.atoms.slice(1).map(atom => ` ${atom.value}`).join('')} @${item.time!.toFixed(3)}`);
    sent.push(now());
  });
  return {expected: port('expected'), played: port('played'), results, sent, value, reset: () => port<{receive(value: Message): void}>('command').receive(parseMessage('reset'))};
}
const judgeInCode = (options: TimingJudgeOptions): Judge => {
  const judge = new TimingJudge(options);
  judge.activate();
  disposals.push(() => judge.dispose());
  return judged(judge.ports(), name => judge.params.get(name)!.snapshot.baseValue);
};
const contextOf = (output: Output, session?: SessionTransport): ModuleContext => {
  const audio = new ModuleAudioEnvironment({context: output as unknown as BaseAudioContext});
  disposals.push(() => { session?.dispose(); audio.dispose(); });
  return new ModuleContext({id: 'root', audio, ...(session ? {session} : {})});
};

/** A project with a judge and, when given, a sequence cabled to what it expects. */
async function projectWith(output: Output, options: {readonly judge?: object; readonly sequence?: Sequence; readonly environment?: ModuleEnvironment; readonly bpm?: number} = {}) {
  const errors: unknown[] = [];
  const plugins = new ProjectPluginRegistry();
  for (const plugin of createKernelPlugins({onError: error => errors.push(error), ...options.environment})) plugins.register(plugin);
  const runtime = new ModuleProjectRuntime({audio: new ModuleAudioEnvironment({context: output as unknown as BaseAudioContext}), plugins});
  disposals.push(() => runtime.dispose());
  await runtime.restore(parseModuleProject({
    schema: 'webmusic.module-project', version: 1, id: 'practice', contexts: [{id: 'root'}],
    session: {positionSeconds: 0, rate: 1, tempo: {bpm: options.bpm ?? 120, beatsPerBar: 4, beatUnit: 4}},
    modules: [{id: 'judge', contextId: 'root', plugin: {id: TimingJudge.type, version: '1.0.0'}, config: options.judge ?? {}},
      ...(options.sequence ? [{id: 'line', contextId: 'root', plugin: {id: Sequencer.type, version: '1.0.0'}, config: {sequence: options.sequence}}] : [])],
    connections: options.sequence ? [{id: 'c', kind: 'note', from: {moduleId: 'line', port: 'notes'}, to: {moduleId: 'judge', port: 'expected'}}] : [],
  }));
  const module = runtime.getModule('judge')!;
  return {runtime, errors, session: runtime.session!, judge: judged(module.ports!(), name => module.params!.get(name)!.snapshot.baseValue)};
}
/** Quarter notes at 120 to the minute, at the given beats. */
const line = (...beats: number[]) => createSequence({length: 480 * (Math.max(...beats) + 32), tracks: [{id: 'line', kind: 'note', events: beats.map(beat => ({time: beat * 480, duration: 120, value: 60}))}]});

const asSent = (result: TimingResult) => result.kind === 'hit' ? `hit ${Math.round(result.error * 10000) / 10} ${result.grade} @${result.played.toFixed(3)}`
  : result.kind === 'miss' ? `miss @${(result.expected + 0.12).toFixed(3)}` : `extra @${result.played.toFixed(3)}`;

describe('a judge is the same however it is made', () => {
  const makes: Record<string, (output: Output) => Promise<Judge>> = {
    'in code': async output => judgeInCode({context: contextOf(output)}),
    'by a project': async output => (await projectWith(output)).judge,
    'on a clock a host lends that calls a quarter of a second ahead': async output =>
      (await projectWith(output, {environment: {clock: context => new AudioMessageClock(context, {lookahead: 0.25})}})).judge,
  };
  for (const [name, make] of Object.entries(makes)) {
    it.each([['a sound card', 0.03], ['wireless headphones', 0.2]])(`${name}: it grades presses from 115 ms early to 115 ms late as \`judgeTiming\` does, heard through %s`, async (_, delay) => {
      const output = new Output(delay), judge = await make(output);
      const errors = [-0.115, -0.09, -0.06, -0.03, 0, 0.03, 0.06, 0.09, 0.115];
      const expected = errors.map((_error, index) => 2 + index * 0.5), played = errors.map((error, index) => expected[index]! + error);
      // A sequence announces its notes when its clock calls, a little ahead.
      for (const time of expected) at(time - 0.045, () => judge.expected.accept(note(time)));
      for (const time of played) press(output, time, judge.played);
      await until(7);
      expect(judge.results).toEqual(judgeTiming(expected.map(time => ({time})), played.map(time => ({time}))).map(asSent));
      expect(judge.results.map(result => result.split(' ')[2])).toEqual(['good', 'good', 'great', 'perfect', 'perfect', 'perfect', 'great', 'good', 'good']);
      expect([judge.value('combo'), judge.value('accuracy')]).toEqual([9, expect.closeTo(1700 / 2700, 6)]);
    });
  }

  it('takes a host\'s own clock with no audio behind it as exact, and what it says of its lookahead', () => {
    const exact = new ManualMessageClock(0), judge = judgeInCode({clock: exact});
    judge.expected.accept(note(1));
    exact.advance(1.12);
    expect(judge.results).toEqual(['miss @1.120']);
    // One that calls 100 ms ahead says so, and the rest of the window is waited out.
    const early = {clock: new ManualMessageClock(0), lookahead: 0.1, now: () => early.clock.now(),
      schedule: (time: number, callback: (time: number) => void) => early.clock.schedule(Math.max(early.clock.now(), time - 0.1), callback)};
    const other = judgeInCode({clock: early});
    other.expected.accept(note(1));
    early.clock.advance(1.05);
    other.played.accept(note(1.05));
    early.clock.advance(2);
    expect(other.results).toEqual(['hit 50 great @1.050']);
  });

  it('waits out a clock that calls earlier than it says, and does not ask it again without end', async () => {
    // A host's wrapper that passes on neither the lookahead of the clock behind it nor its context.
    const output = new Output(0.03), clock = new AudioMessageClock(output as unknown as BaseAudioContext, {lookahead: 0.25});
    disposals.push(() => clock.dispose());
    let asked = 0;
    const judge = judgeInCode({clock: {now: () => clock.now(), schedule: (time, callback) => { if (++asked > 12) throw new Error('asked without end'); return clock.schedule(time, callback); }}});
    judge.expected.accept(note(2));
    judge.expected.accept(note(3));
    at(2.1, () => judge.played.accept(note(2.1)));
    await until(4);
    expect(judge.results).toEqual(['hit 100 good @2.100', 'miss @3.120']);
    expect(judge.sent[1]).toBeGreaterThanOrEqual(3.119);
  });

  it('makes no audio context until a note comes', () => {
    const create = vi.fn(() => new Output(0.03) as unknown as BaseAudioContext);
    const audio = new ModuleAudioEnvironment({create});
    disposals.push(() => audio.dispose());
    const judge = judgeInCode({context: new ModuleContext({id: 'root', audio})});
    judge.reset();
    expect(create).not.toHaveBeenCalled();
    judge.expected.accept(note(2));
    expect(create).toHaveBeenCalledTimes(1);
  });
});

describe('a press and the notes it may be for', () => {
  it('grades a press at once when its note is announced, and keeps an earlier one until its note is', async () => {
    const output = new Output(0.03), judge = judgeInCode({context: contextOf(output)});
    at(1.955, () => judge.expected.accept(note(2)));
    press(output, 1.98, judge.played);
    at(2.455, () => judge.expected.accept(note(2.5)));
    press(output, 2.39, judge.played);
    await until(2.44);
    expect(judge.results).toEqual(['hit -20 perfect @1.980']);
    expect(judge.sent[0]).toBeCloseTo(2.016, 2); // as the page heard of it
    await until(3);
    expect(judge.results.slice(1)).toEqual(['hit -110 good @2.390']);
    expect(judge.sent[1]).toBeCloseTo(2.455, 2); // as the note was announced
  });

  it('grades a press for the nearest of the notes it could be for', async () => {
    const output = new Output(0.03), judge = judgeInCode({context: contextOf(output)});
    at(1.9, () => { for (const time of [2, 2.1, 2.2]) judge.expected.accept(note(time)); });
    press(output, 2.07, judge.played);
    press(output, 2.08, judge.played);
    await until(3);
    expect(judge.results).toEqual(['hit -30 perfect @2.070', 'hit 80 good @2.080', 'miss @2.320']);
  });

  it('reports an extra once no note can be announced for it, with the time it was played, and counts nothing for it', async () => {
    const output = new Output(0.03), judge = judgeInCode({context: contextOf(output)});
    press(output, 2, judge.played);
    await until(2.14);
    expect(judge.results).toEqual([]);
    await until(2.3);
    expect(judge.results).toEqual(['extra @2.000']);
    expect(judge.sent[0]).toBeGreaterThanOrEqual(2.149);
    expect(judge.sent[0]).toBeLessThan(2.17);
    expect([judge.value('score'), judge.value('combo'), judge.value('accuracy')]).toEqual([0, 0, 1]);
  });

  it('gives an announced note to the first press that waits in its lane, and the next press the next note', async () => {
    const output = new Output(0.03), judge = judgeInCode({context: contextOf(output), match: 'pitch'});
    press(output, 1.9, judge.played, 60);
    press(output, 1.91, judge.played, 62);
    press(output, 1.92, judge.played, 60);
    at(1.96, () => { judge.expected.accept(note(2, 60)); judge.expected.accept(note(2.02, 60)); judge.expected.accept(note(2, 64)); });
    await until(2.5);
    expect(judge.results).toEqual(['hit -100 good @1.900', 'hit -100 good @1.920', 'extra @1.910', 'miss @2.120']);
  });

  it('calls a note nobody played before the hit that comes after it, so a combo counts in the order of the music', async () => {
    const output = new Output(0.03), judge = judgeInCode({context: contextOf(output)});
    for (const time of [2, 2.25]) at(time - 0.045, () => judge.expected.accept(note(time)));
    press(output, 2.135, judge.played); // the first note's window ended 15 ms before
    await until(3);
    expect(judge.results).toEqual(['miss @2.120', 'hit -115 good @2.135']);
    expect(judge.value('combo')).toBe(1);
    // Known when it is pressed, it settles what was over before it.
    at(3, () => { judge.expected.accept(note(3.1)); judge.expected.accept(note(3.3)); });
    press(output, 3.225, judge.played);
    await until(3.8);
    expect(judge.results.slice(2)).toEqual(['miss @3.220', 'hit -75 good @3.225']);
    expect(judge.value('combo')).toBe(1);
  });

  it('hears first of what was played while the page was held up', async () => {
    const output = new Output(0.03), judge = judgeInCode({context: contextOf(output)});
    at(1.95, () => judge.expected.accept(note(2)));
    await until(2);
    // The page does nothing for 300 ms; the clock's timer is the first to run after it, and the press waits its turn.
    vi.setSystemTime(Date.now() + 300);
    const held = vi.spyOn(performance, 'now').mockReturnValue(2300);
    await vi.advanceTimersByTimeAsync(15);
    judge.played.accept(note(2.04 + 0.03, 60, {sourceId: 'keys', axis: 'performance-seconds'}));
    held.mockRestore();
    await until(3);
    expect(judge.results).toEqual(['hit 40 great @2.040']);
  });
});

describe('a press and an expected note are placed from the axis they name', () => {
  it('takes a MIDI key, a computer key and a note scheduled on the Session as one that is on the audio clock', async () => {
    const output = new Output(0.03), session = new SessionTransport(() => output.currentTime);
    const context = contextOf(output, session), target = new EventTarget();
    const judge = judgeInCode({context, match: 'any'});
    const keys = new KeySource({context, target});
    keys.activate();
    disposals.push(() => keys.dispose());
    const midi = new NoteOutputPort({id: 'midi'});
    (judge.played as NoteInputPort).connect(keys.notes);
    (judge.played as NoteInputPort).connect(midi);
    await session.play();
    const start = session.clock.timeAt(0);
    judge.expected.accept(note(start + 1));
    judge.expected.accept(note(2, 60, {axis: 'session-seconds'}));
    judge.expected.accept(note(3, 60, {axis: 'session-seconds'}));
    press(output, start + 1.02, {accept: event => midi.emit(event)});
    at(start + 2.02 + 0.036, () => target.dispatchEvent(Object.defineProperty(new KeyboardEvent('keydown', {code: 'KeyD'}), 'timeStamp', {value: (start + 2.02 + 0.03) * 1000})));
    press(output, start + 3.02, judge.played);
    await until(start + 4);
    expect(judge.results.map(result => result.split(' @')[0])).toEqual(['hit 20 perfect', 'hit 20 perfect', 'hit 20 perfect']);
  });

  it('grades a gesture that another clock dated by when the page heard of it', async () => {
    const output = new Output(0.03), judge = judgeInCode({context: contextOf(output)});
    judge.expected.accept(note(2));
    at(2.07, () => judge.played.accept(note(8.2e8, 60, {axis: 'performance-seconds'})));
    await until(3);
    expect(judge.results).toEqual([expect.stringMatching(/^hit (39|40) great /)]);
  });

  it('refuses an axis it cannot place, and says which', () => {
    const errors: string[] = [], onError = (error: unknown) => { errors.push((error as Error).message); };
    const judge = judgeInCode({clock: new ManualMessageClock(0), onError});
    judge.played.accept(note(1, 60, {axis: 'beats'}));
    judge.expected.accept(note(1, 60, {axis: 'session-seconds'}));
    judge.played.accept(note(1, 60, {axis: 'performance-seconds'}));
    expect(errors).toEqual([
      'A note on the beats axis cannot be placed on the audio clock: say audio-context-seconds, session-seconds or performance-seconds.',
      'A note on the session-seconds axis is placed through a Session, and there is none.',
      'A note on the performance-seconds axis is placed through an audio context, and there is none.',
    ]);
    expect(judge.results).toEqual([]);
  });
});

describe('a judge follows the Session', () => {
  const beat = 0.5;
  /** Play a project's line, and pause it `before` seconds ahead of its second note. */
  async function pausedBefore(before: number, options: {readonly press?: number; readonly delay?: number; readonly rate?: number} = {}) {
    const output = new Output(options.delay ?? 0.03), project = await projectWith(output, {sequence: line(1, 2, 3)});
    await project.session.setRate(options.rate ?? 1);
    await project.session.play();
    const second = project.session.clock.timeAt(2 * beat);
    press(output, project.session.clock.timeAt(beat), project.judge.played);
    if (options.press !== undefined) press(output, second + options.press, project.judge.played);
    await until(second - before);
    await project.session.pause();
    return {output, ...project};
  }

  it('withdraws a note announced and not begun when the Session pauses, and judges it once when it is announced again', async () => {
    const {output, session, judge, errors} = await pausedBefore(0.02);
    await until(now() + 1);
    expect(judge.results).toHaveLength(1); // no miss while the music stands still
    await session.play();
    press(output, session.clock.timeAt(2 * beat) + 0.01, judge.played);
    await until(session.clock.timeAt(3 * beat) - 0.1);
    expect(judge.results.map(result => result.split(' @')[0])).toEqual(['hit 0 perfect', 'hit 10 perfect']);
    expect([judge.value('score'), judge.value('combo'), judge.value('accuracy')]).toEqual([600, 2, 1]);
    expect(errors).toEqual([]);
  });

  it('judges a note once that was played before the pause and is announced again after it', async () => {
    const {session, judge} = await pausedBefore(0.01, {press: -0.045});
    expect(judge.results.map(result => result.split(' @')[0])).toEqual(['hit 0 perfect', 'hit -45 great']);
    await until(now() + 1);
    await session.play();
    await until(session.clock.timeAt(3 * beat) - 0.1);
    expect(judge.results).toHaveLength(2);
    expect([judge.value('score'), judge.value('accuracy')]).toEqual([500, expect.closeTo(5 / 6, 6)]);
  });

  it('lets a press that waits wait on through a pause: it takes a note announced within its window, and is an extra after it', async () => {
    // Pressed 100 ms ahead of a note that the pause keeps from being announced.
    const {output, session, judge} = await pausedBefore(0.055, {press: -0.1}), pressed = now() - 0.045;
    await until(now() + 1);
    expect(judge.results.slice(1)).toEqual([`extra @${pressed.toFixed(3)}`]);
    await session.play();
    press(output, session.clock.timeAt(2 * beat), judge.played);
    await until(session.clock.timeAt(3 * beat) - 0.1);
    expect(judge.results.map(result => result.split(' @')[0])).toEqual(['hit 0 perfect', 'extra', 'hit 0 perfect']);
    expect([judge.value('score'), judge.value('combo'), judge.value('accuracy')]).toEqual([600, 2, 1]);
    // Made in the pause, a moment before the music goes on with its note.
    const going = await pausedBefore(0.005);
    await until(now() + 1);
    press(going.output, now(), going.judge.played);
    await until(now() + 0.04);
    await going.session.play();
    expect(going.session.clock.timeAt(2 * beat) - now()).toBeCloseTo(0.065, 3);
    await until(going.session.clock.timeAt(3 * beat) - 0.1);
    expect(going.judge.results.map(result => result.split(' @')[0])).toEqual(['hit 0 perfect', 'hit -105 good']);
    // And where that note had just begun when the pause came.
    const begun = await pausedBefore(-0.005);
    await until(now() + 1);
    press(begun.output, now(), begun.judge.played);
    await until(now() + 0.04);
    await begun.session.play();
    await until(begun.session.clock.timeAt(3 * beat) - 0.1);
    expect(begun.judge.results.map(result => result.split(' @')[0])).toEqual(['hit 0 perfect', 'hit -95 good']);
  });

  it('takes a press in a pause for a note that has begun, and judges it once', async () => {
    const {output, session, judge} = await pausedBefore(-0.01);
    press(output, now() + 0.05, judge.played);
    await until(now() + 1);
    expect(judge.results.map(result => result.split(' @')[0])).toEqual(['hit 0 perfect', 'hit 60 great']);
    await session.play();
    await until(session.clock.timeAt(3 * beat) - 0.1);
    expect(judge.results).toHaveLength(2);
  });

  it.each([
    ['once', async () => {}],
    ['and again before the music went on', async (session: SessionTransport) => { await session.pause(); await until(now() + 1); await session.play(); }],
    ['once, and told twice to play', (session: SessionTransport) => session.play()],
  ])('lets the window of a note that has begun stand still with the music: paused %s', async (_, then) => {
    for (const rate of [1, 0.5]) for (const [played, result] of [[-0.03, 'hit -30 perfect'], [0.06, 'hit 60 great'], [0.115, 'hit 115 good'], [undefined, 'miss']] as const) {
      const {output, session, judge} = await pausedBefore(-0.01, {rate});
      await until(now() + 1);
      await session.play();
      await until(now() + 0.02);
      await then(session);
      expect(judge.results).toHaveLength(1);
      // It goes on as if it had begun 10 ms before the music does.
      if (played !== undefined) press(output, session.clock.state.originTime - 0.01 + played, judge.played);
      await until(session.clock.timeAt(3 * beat) - 0.1);
      expect(judge.results.slice(1).map(item => item.split(' @')[0]), `${rate} ${played}`).toEqual([result]);
    }
  }, 30_000);

  it('judges what was heard before a pause by when it was heard, as it reaches wireless headphones 200 ms later', async () => {
    // A pause so short that the page hears of the press after it, and one pause after the other.
    const {session, judge} = await pausedBefore(-0.05, {delay: 0.2, press: 0.04});
    await until(now() + 0.1);
    await session.play();
    await until(session.clock.timeAt(3 * beat) - 0.1);
    expect(judge.results.map(result => result.split(' @')[0])).toEqual(['hit 0 perfect', 'hit 40 great']);
    const twice = await pausedBefore(-0.02, {delay: 0.2});
    await until(now() + 1);
    await twice.session.play();
    const {originTime} = twice.session.clock.state;
    press(twice.output, originTime + 0.03, twice.judge.played); // 50 ms after it began
    await until(originTime + 0.06);
    await twice.session.pause();
    await until(now() + 1);
    expect(twice.judge.results.map(result => result.split(' @')[0])).toEqual(['hit 0 perfect', 'hit 50 great']);
    // The whole window of this one was played when the pause came, so it does not wait for the music to go on.
    const over = await pausedBefore(-0.13, {delay: 0.2});
    await until(now() + 1);
    expect(over.judge.results.map(result => result.split(' @')[0])).toEqual(['hit 0 perfect', 'miss']);
  });

  it.each([-0.03, -0.01, 0.005, 0.015, 0.04])('judges each note once when the rate changes %s s before one, whether it was played already or not', async before => {
    for (const played of [undefined, -0.045, 0.02]) {
      const output = new Output(0.03), {session, judge} = await projectWith(output, {sequence: line(1, 2, 3)});
      await session.play();
      const start = session.clock.timeAt(0), second = start + 2 * beat;
      press(output, start + beat, judge.played);
      if (played !== undefined && second + played + output.delay + 0.006 < second - before) press(output, second + played, judge.played);
      await until(second - before);
      const early = judge.results.length > 1;
      // As a slider sends them: one after another.
      for (const rate of [0.9, 0.8, 0.7]) await session.setRate(rate);
      // A note that had begun was heard when it was; one that had not comes at the new rate.
      if (played !== undefined && !early) press(output, (before < 0 ? second : session.clock.timeAt(2 * beat)) + played, judge.played);
      await until(session.clock.timeAt(3 * beat) - 0.12);
      expect(judge.results.map(result => result.split(' ')[0]), `played ${played}`).toEqual(['hit', played === undefined ? 'miss' : 'hit']);
    }
  });

  it('judges a note once that a change of tempo announces again', async () => {
    for (const played of [undefined, -0.045, 0.02]) {
      const output = new Output(0.03), {runtime, session, judge} = await projectWith(output, {sequence: line(1, 2, 6)});
      await session.play();
      const start = session.clock.timeAt(0), second = start + 2 * beat;
      press(output, start + beat, judge.played);
      if (played !== undefined && played < 0) press(output, second + played, judge.played);
      await until(second - 0.005);
      runtime.updateTempo({bpm: 119.5});
      const moved = session.clock.timeAt(2 * 60 / 119.5);
      if (played !== undefined && played > 0) press(output, moved + played, judge.played);
      await until(second + 0.8);
      expect(judge.results.map(result => result.split(' ')[0]), `played ${played}`).toEqual(['hit', played === undefined ? 'miss' : 'hit']);
    }
  });

  it('takes back what a source had announced that says no more of it, as a score does not', async () => {
    const output = new Output(0.03), session = new SessionTransport(() => output.currentTime), judge = judgeInCode({context: contextOf(output, session)});
    await session.play();
    const start = session.clock.timeAt(0);
    judge.expected.accept(note(start + 0.5));
    press(output, start + 0.5, judge.played);
    judge.expected.accept(note(start + 1));
    await until(start + 0.98);
    await session.pause();
    await until(now() + 1);
    expect(judge.results).toHaveLength(1);
    await session.play();
    const second = session.clock.timeAt(1);
    judge.expected.accept(note(second));
    press(output, second + 0.01, judge.played);
    await until(second + 1);
    expect(judge.results.map(result => result.split(' @')[0])).toEqual(['hit 0 perfect', 'hit 10 perfect']);
    // The note the music starts on, where it is paused before it does.
    await session.seek(0);
    await session.pause();
    await session.play();
    judge.expected.accept(note(session.clock.timeAt(0)));
    await until(now() + 0.02);
    await session.pause();
    await until(now() + 1);
    expect(judge.results).toHaveLength(2);
    await session.play();
    const first = session.clock.timeAt(0);
    judge.expected.accept(note(first));
    press(output, first + 0.02, judge.played);
    await until(first + 1);
    expect(judge.results.slice(2).map(result => result.split(' @')[0])).toEqual(['hit 20 perfect']);
  });

  it('knows a note again where the loop it was played in goes, though the Session counted its passes', async () => {
    const output = new Output(0.03), session = new SessionTransport(() => output.currentTime), judge = judgeInCode({context: contextOf(output, session)});
    await session.setLoop({startSeconds: 0, endSeconds: 1});
    await session.play();
    const third = session.clock.timeAt(0) + 2.5; // the note at 0.5 s, in the third pass
    judge.expected.accept(note(third));
    press(output, third - 0.045, judge.played);
    await until(third - 0.005);
    await session.setLoop(null);
    judge.expected.accept(note(session.clock.timeAt(0.5)));
    await until(third + 1);
    expect(judge.results.map(result => result.split(' @')[0])).toEqual(['hit -45 great']);
  });

  it('starts the count again when the music is played again after its end, and keeps it to be read until then', async () => {
    const output = new Output(0.03), session = new SessionTransport(() => output.currentTime, {range: {startSeconds: 0, endSeconds: 1.2}});
    const judge = judgeInCode({context: contextOf(output, session)});
    await session.play();
    const start = session.clock.timeAt(0);
    for (const time of [0.5, 1, 1.1, 1.15]) judge.expected.accept(note(start + time));
    press(output, start + 0.5, judge.played);
    press(output, start + 1.25, judge.played); // the last note, played when the music is over
    await until(start + 1.21);
    session.checkDrift(); // it looks for its end now and then: now
    expect(session.snapshot.ended).toBe(true);
    await until(start + 2);
    expect(judge.results.map(result => result.split(' @')[0])).toEqual(['hit 0 perfect', 'miss', 'miss', 'hit 100 good']);
    expect([judge.value('score'), judge.value('accuracy')]).toEqual([400, expect.closeTo(1 / 3, 6)]);
    await session.play();
    expect([judge.value('score'), judge.value('accuracy')]).toEqual([0, 1]);
  });

  it('starts the count again when the music is played again after a pause on the very line where it ends', async () => {
    const output = new Output(0.03), session = new SessionTransport(() => output.currentTime, {range: {startSeconds: 0, endSeconds: 1.2}});
    const judge = judgeInCode({context: contextOf(output, session)});
    // As a sequence does: it gives its notes at the anchor itself.
    session.scheduling.subscribe(({type, snapshot}) => {
      if (type === 'anchor' && !snapshot.paused && snapshot.originPosition < 1) judge.expected.accept(note(session.clock.timeAt(1.1), 60, {noteId: 'last', epoch: snapshot.epoch}));
    });
    for (const time of [1, 2]) {
      await session.play();
      expect([judge.value('score'), judge.value('accuracy')], `${time}`).toEqual([0, 1]);
      const start = session.clock.timeAt(0);
      press(output, start + 1.1, judge.played);
      await until(start + 1.16);
      await session.pause(start + 1.2);
      expect(session.snapshot).toMatchObject({paused: true, ended: false, position: expect.closeTo(1.2, 6)});
      await until(start + 2);
      expect(judge.results.map(result => result.split(' @')[0])).toEqual(Array(time).fill('hit 0 perfect'));
    }
  });

  it.each([
    ['play and a loop', async (session: SessionTransport) => { await session.pause(); await until(now() + 1); void session.play(); await session.setLoop({startSeconds: 0, endSeconds: 8}); }],
    ['a pause, play and a loop', async (session: SessionTransport) => { void session.pause(); void session.play(); await session.setLoop({startSeconds: 0, endSeconds: 8}); }],
    ['a pause and a loop', async (session: SessionTransport) => { void session.pause(); await session.setLoop({startSeconds: 0, endSeconds: 8}); await until(now() + 1); await session.play(); }],
  ])('takes the passes a loop had played off once, whatever is told in one turn: %s', async (_, tell) => {
    const output = new Output(0.03), session = new SessionTransport(() => output.currentTime), judge = judgeInCode({context: contextOf(output, session)});
    await session.setLoop({startSeconds: 0, endSeconds: 1});
    await session.play();
    const third = session.clock.timeAt(0) + 2.5; // the note at 0.5 s, in the third pass
    judge.expected.accept(note(third));
    await until(third + 0.02);
    await tell(session);
    await until(now() + 0.001);
    expect(judge.results).toEqual([]);
    // Its window goes on where the music does, 20 ms after it began.
    const {originTime, originPosition} = session.clock.state;
    expect(originPosition).toBeCloseTo(0.52, 2);
    press(output, originTime - (originPosition - 0.5) + 0.06, judge.played);
    await until(now() + 1);
    expect(judge.results.map(result => result.split(' @')[0])).toEqual(['hit 60 great']);
  });

  it('starts the count again at a seek, and when the music is played again after a stop, and drops what it expected', async () => {
    const output = new Output(0.03), {session, judge} = await projectWith(output, {sequence: line(1, 2, 3)});
    await session.play();
    press(output, session.clock.timeAt(beat), judge.played);
    await until(session.clock.timeAt(2 * beat) - 0.02);
    press(output, now() - 0.2, judge.played); // an extra that waits
    await until(now() + 0.01);
    await session.seek(0);
    expect([judge.value('score'), judge.value('accuracy')]).toEqual([0, 1]);
    await until(session.clock.timeAt(beat) - 0.1);
    expect(judge.results).toEqual([expect.stringMatching(/^hit 0/)]); // neither the note nor the press it dropped
    press(output, session.clock.timeAt(beat), judge.played);
    await until(session.clock.timeAt(2 * beat) - 0.02);
    await session.stop();
    await until(now() + 1);
    expect(judge.results).toHaveLength(2);
    expect(judge.value('score')).toBe(300); // what was played is there to be read
    await session.play();
    expect(judge.value('score')).toBe(0);
  });
});

describe('a judge with a stream that stands still', () => {
  it.each([[0.05, 1], [0.4, 2]])('expects again what the music plays another time, but not where it goes back so little that one press is for both: %s s', async (back, times) => {
    const output = new Output(0.03), session = new SessionTransport(() => output.currentTime), judge = judgeInCode({context: contextOf(output, session)});
    let from = 0, since = 0, asked = false, waiting = false;
    const place = () => from + (asked && !waiting ? Math.max(0, now() - since) : 0);
    const put = (position: number, when = now()) => { from = position; since = Math.max(now(), when); };
    session.register({
      play: async (when?: number) => { if (!asked) put(from, when); asked = true; }, pause: () => { put(place()); asked = false; }, stop: () => { asked = false; from = 0; },
      seek: position => { put(position); }, setRate: () => {},
      get position() { return place(); }, get running() { return asked; }, get waiting() { return asked && waiting; },
    }, {axis: 'clip-seconds', durationSeconds: 60, endPolicy: 'participant', ended: () => false});
    const heard: number[] = [];
    session.scheduling.subscribe(({type, snapshot}) => {
      if (type !== 'anchor' || snapshot.paused || snapshot.originPosition > 1) return;
      const time = session.clock.timeAt(1);
      heard.push(time);
      judge.expected.accept(note(time, 60, {noteId: 'one', epoch: snapshot.epoch}));
      press(output, time, judge.played);
    });
    void session.play();
    await until(now() + 0.2);
    await until(session.clock.timeAt(1.0 + back - 0.02));
    expect(judge.results.map(result => result.split(' @')[0])).toEqual(back < 0.1 ? [] : ['hit 0 perfect']);
    put(0.98); waiting = true; // its data ended there, and it says so only now
    session.checkDrift();
    await until(now() + 1);
    waiting = false; put(0.98);
    session.checkDrift();
    await until(now() + 2);
    expect(heard).toHaveLength(2);
    expect(judge.results.filter(result => result.startsWith('hit'))).toHaveLength(times);
  });
});

describe('a judge follows the music where a change of tempo puts it', () => {
  // The Session keeps its place in seconds: a minute into the music, one step from 120 to 119 goes back half a second.
  const study = line(...Array.from({length: 300}, (_, index) => index + 1)), early = 122;

  /**
   * Somebody plays along from a minute into the music, each note 10 ms late, but the one at beat 122 60 ms early; and
   * before that note begins the tempo is another. Gives the beats the music played, in their order.
   */
  async function playAlong(change: (project: Awaited<ReturnType<typeof projectWith>>, to: number) => Promise<void>, to: number, options: {readonly repeats?: boolean} = {}) {
    const output = new Output(0.03), project = await projectWith(output, {sequence: study}), {runtime, session, judge} = project;
    const music: number[] = [], coming = new Set<string>();
    let bpm = 120;
    (runtime.getModule('line')!.ports!().find(port => port.id === 'notes') as unknown as NoteOutputPort).subscribe(({occurrenceId, gate, time}) => {
      if (gate === 'cancel') coming.delete(occurrenceId);
      if (gate !== 'on') return;
      const beat = Math.round(session.clock.positionAt(time) * bpm / 60);
      coming.add(occurrenceId);
      at(time + 0.01, () => {
        if (!coming.has(occurrenceId)) return;
        if (beat !== early && (options.repeats !== false || !music.includes(beat))) press(output, time + 0.01, judge.played);
        music.push(beat);
      });
    });
    await session.seek(60.2);
    await session.play();
    press(output, session.clock.timeAt(early / 2 - 0.06), judge.played);
    await until(session.clock.timeAt(early / 2 - 0.015));
    expect(judge.results.map(result => result.split(' @')[0])).toEqual(['hit 10 perfect', 'hit -60 great']);
    bpm = to;
    await change(project, to);
    await until(now() + Math.max(0, early * 60 / to - session.position) + 0.8);
    expect(project.errors).toEqual([]);
    return {music, results: judge.results.map(result => result.split(' ')[0]), value: judge.value};
  }
  const turn = async ({runtime}: Awaited<ReturnType<typeof projectWith>>, to: number) => { runtime.updateTempo({bpm: to}); };
  const turnInPause = async (project: Awaited<ReturnType<typeof projectWith>>, to: number) => {
    await project.session.pause();
    await until(now() + 1);
    project.runtime.updateTempo({bpm: to});
    await project.session.play();
  };

  it.each([['as it plays', turn], ['in a pause', turnInPause]])('judges a note once that was played before a slower tempo took it back, however much later it comes: %s', async (_, change) => {
    for (const to of [119.5, 119, 118, 112]) {
      const {music, results, value} = await playAlong(change, to);
      expect(music.filter(beat => beat === early), `${to}`).toEqual([early]);
      // Every note has one result each time the music plays it; that of the early press was given before.
      expect(results, `${to}`).toEqual(music.map(() => 'hit'));
      expect(value('combo'), `${to}`).toBe(music.length);
    }
  });

  it('gives a note that a faster tempo passes over the result it had, and no other', async () => {
    for (const to of [121, 130]) {
      const {music, results} = await playAlong(turn, to);
      expect(music, `${to}`).not.toContain(early);
      expect(results, `${to}`).toEqual(['hit', ...music.map(() => 'hit')]);
    }
  });

  it('expects the notes again that a slower tempo plays again, as in the next pass of a loop', async () => {
    const {music, results} = await playAlong(turn, 119, {repeats: false});
    expect(music.slice(0, 4)).toEqual([121, 121, 122, 123]);
    expect(results).toEqual(['hit', 'hit', 'miss', 'hit']);
  });

  it.each([['a little before it began', -0.03, 'hit -30 perfect'], ['when it began', 0.01, 'hit 10 perfect'], ['when it comes again', 0.111, 'hit 10 perfect'], ['not at all', undefined, 'miss']])(
    'judges a note once that has begun and comes again a moment later, played %s', async (_, played, result) => {
      // Through wireless headphones the page hears of the press when the note has been announced again.
      for (const delay of [0.03, 0.2]) {
        const output = new Output(delay), {runtime, session, judge} = await projectWith(output, {sequence: line(121)});
        await session.seek(60.2);
        await session.play();
        const begins = session.clock.timeAt(60.5);
        if (played !== undefined) press(output, begins + played, judge.played);
        await until(begins + 0.05);
        runtime.updateTempo({bpm: 119.8}); // it is a tenth of a second later now
        await until(begins + 1);
        expect(judge.results.map(item => item.split(' @')[0]), `${delay}`).toEqual([result]);
      }
    });

  it.each([['played already', 1.005], ['not played yet', 1.03], ['never played', undefined]])(
    'keeps a note where it began that one change of tempo announces again and the next takes back, %s', async (_, played) => {
      const output = new Output(0.03), {runtime, session, judge} = await projectWith(output, {sequence: line(2)});
      await session.play();
      const start = session.clock.timeAt(0);
      if (played !== undefined) press(output, start + played, judge.played);
      await until(start + 1.045);
      runtime.updateTempo({bpm: 111}); // the note at 1 s comes again at 1.081
      await until(start + 1.055);
      runtime.updateTempo({bpm: 102}); // and now at 1.176, which is another time
      await until(start + 1.5);
      expect(judge.results.map(item => item.split(' @')[0])).toEqual([played === undefined ? 'miss' : `hit ${Math.round((played - 1) * 1000)} perfect`, 'miss']);
    });

  it.each([['played', 1.01, ['hit 10 perfect', 'extra']], ['not played', undefined, ['hit 20 perfect']]])(
    'judges a note once that comes again a moment later in the music, though it was paused between, %s the first time', async (_, played, results) => {
      const output = new Output(0.03), {runtime, session, judge} = await projectWith(output, {sequence: line(2)});
      await session.play();
      const start = session.clock.timeAt(0);
      if (played !== undefined) press(output, start + played, judge.played);
      await until(start + 1.02);
      runtime.updateTempo({bpm: 111}); // the note at 1 s comes again at 1.081
      await until(start + 1.05);
      await session.pause();
      await until(start + 2);
      await session.play();
      press(output, session.clock.timeAt(120 / 111) + 0.02, judge.played);
      await until(start + 3);
      expect(judge.results.map(item => item.split(' @')[0])).toEqual(results);
    });
});

describe('a judge knows a note by the name its source gives it', () => {
  /** A judge on a Session that plays, and a source that names its notes and takes them back. */
  async function listening({loop, rate = 1, ...options}: {loop?: {startSeconds: number; endSeconds: number}; rate?: number} & TimingJudgeOptions = {}) {
    const output = new Output(0.03), session = new SessionTransport(() => output.currentTime), judge = judgeInCode({context: contextOf(output, session), ...options});
    if (loop) await session.setLoop(loop);
    await session.setRate(rate);
    await session.play();
    const start = session.clock.timeAt(0), results = () => judge.results.map(result => result.replace(/[\d.]+$/, time => (Number(time) - start).toFixed(2)));
    const announce = (noteId: string, time: number, sourceId = 'music') => {
      const event = note(start + time, 60, {noteId, sourceId});
      judge.expected.accept(event);
      return () => judge.expected.accept({...event, gate: 'cancel'});
    };
    return {session, start, results, announce, press: (time: number) => press(output, start + time, judge.played)};
  }

  it('keeps the result of one played before it was taken back, however much later it comes, and gives it to no other of its pitch', async () => {
    const {start, results, announce, press} = await listening();
    const takeBack = announce('second', 1);
    press(0.94);
    await until(start + 0.99);
    takeBack();
    announce('first', 1.05); // the music goes back to the note before it, which comes in time for the press
    await until(start + 62);
    announce('second', 62.05); // at half the speed, a minute into the music
    announce('third', 62.5);
    await until(start + 63);
    expect(results()).toEqual(['hit -60 great @0.94', 'miss @1.17', 'miss @62.62']);
  });

  it('keeps it through one change after another, as a slider sends them', async () => {
    const {start, results, announce, press} = await listening();
    let takeBack = announce('second', 1);
    press(0.94);
    for (const later of [0.4, 0.9, 0.3]) {
      await until(start + 0.99);
      takeBack();
      takeBack = announce('second', 1.02 + later);
    }
    await until(start + 2);
    expect(results()).toEqual(['hit -60 great @0.94']);
  });

  it('expects it again in the next pass of the Session\'s loop, whatever became of it in this one', async () => {
    const {start, results, announce, press} = await listening({loop: {startSeconds: 0, endSeconds: 2}});
    announce('first', 0.5);
    const takeBack = announce('second', 1);
    press(0.94);
    await until(start + 0.99);
    takeBack(); // and a faster tempo passes over it
    await until(start + 2.45);
    announce('first', 2.5);
    announce('second', 3);
    await until(start + 3.5);
    expect(results()).toEqual(['miss @0.62', 'hit -60 great @0.94', 'miss @2.62', 'miss @3.12']);
  });

  it('expects one note where a source announces it again that takes nothing back, at its time or at another', async () => {
    const {start, results, announce, press} = await listening();
    announce('first', 1);
    announce('second', 2);
    await until(start + 0.9);
    announce('first', 1); // as after an edit
    announce('second', 2.06);
    press(1.01);
    press(2.01);
    await until(start + 3);
    expect(results()).toEqual(['hit 10 perfect @1.01', 'hit -50 great @2.01']);
    // A name is its source's own: the same from another is another note.
    for (const source of ['music', 'another']) announce('third', 4, source);
    await until(start + 5);
    expect(results().slice(2)).toEqual(['miss @4.12', 'miss @4.12']);
  });

  it('expects it again where it comes too long after it began for one press, whatever was announced between', async () => {
    const {start, results, announce, press} = await listening();
    announce('first', 1);
    press(1.01);
    await until(start + 1.02);
    announce('first', 1.07);
    await until(start + 1.05);
    announce('first', 1.15);
    press(1.16);
    await until(start + 2);
    expect(results()).toEqual(['hit 10 perfect @1.01', 'hit 10 perfect @1.16']);
    // At half the speed a tenth of a second of the music takes two.
    const slow = await listening({rate: 0.5});
    slow.announce('first', 1);
    slow.press(1.01);
    await until(slow.start + 1.1);
    slow.announce('first', 1.2);
    await until(slow.start + 2);
    expect(slow.results()).toEqual(['hit 10 perfect @1.01', 'miss @1.32']);
    // And what went by at twice the speed was heard in half the time, whatever the speed is now.
    const slower = await listening({rate: 2});
    slower.announce('first', 1);
    slower.press(1.01);
    await until(slower.start + 1.05);
    await slower.session.setRate(0.5);
    slower.announce('first', 1.1);
    await until(slower.start + 2);
    expect(slower.results()).toEqual(['hit 10 perfect @1.01']);
  });

  it('knows a note a player begins again after a break, though the widest window is narrower than that', async () => {
    const {start, results, announce, press} = await listening({windows: {perfect: 5, great: 10, good: 20}});
    announce('first', 1);
    announce('second', 2);
    press(1.007);
    for (const time of [1, 2]) {
      await until(start + time + 0.025);
      announce(time === 1 ? 'first' : 'second', time + 0.03);
    }
    await until(start + 3);
    expect(results()).toEqual(['hit 7 great @1.01', 'miss @2.05']);
  });

  it('keeps the results of a chord that has begun and comes again a moment later, whatever is taken back between', async () => {
    const {start, results, announce, press} = await listening();
    announce('low', 1);
    announce('high', 1);
    press(1.01);
    press(1.02);
    await until(start + 1.045);
    const takeBack = [announce('low', 1.06), announce('high', 1.06)];
    await until(start + 1.055);
    for (const cancel of takeBack) cancel();
    announce('low', 1.08);
    announce('high', 1.08);
    await until(start + 2);
    expect(results()).toEqual(['hit 10 perfect @1.01', 'hit 20 perfect @1.02']);
  });

  it('knows where a note had begun in a loop, when the loop goes and a pause takes back that it comes again', async () => {
    const {session, start, results, announce} = await listening({loop: {startSeconds: 0, endSeconds: 1}});
    announce('first', 2.5); // in the third pass
    await until(start + 2.51);
    announce('first', 2.56);
    await session.setLoop(null);
    await until(start + 2.53);
    await session.pause();
    await until(start + 4);
    await session.play();
    const goesOn = session.clock.timeAt(session.clock.state.originPosition) - start - 0.03;
    await until(start + 6);
    expect(results()).toEqual([`miss @${(goesOn + 0.12).toFixed(2)}`]);
  });
});

describe('a note its source takes back or takes up', () => {
  it('drops a note cancelled before it begins, keeps one that has begun, and a press sent ahead can be taken back too', async () => {
    const output = new Output(0.03), judge = judgeInCode({context: contextOf(output), match: 'pitch'});
    const music = new NoteOutputPort({id: 'music'}), bot = new NoteOutputPort({id: 'bot'});
    const lease = (judge.expected as NoteInputPort).connect(music);
    (judge.played as NoteInputPort).connect(bot);
    const coming = note(1.05, 60), begun = note(1, 62), taken = note(1.04, 64);
    music.emit(begun); music.emit(coming); bot.emit(taken);
    await until(1.02);
    music.emit({...coming, gate: 'cancel'}); music.emit({...begun, gate: 'cancel'}); bot.emit({...taken, gate: 'cancel'});
    // A source that goes away takes back what it had announced.
    music.emit(note(1.06, 65));
    lease.release();
    await until(2);
    expect(judge.results).toEqual(['miss @1.120']);
  });

  it('judges a cancelled note once that was played already and is announced again', async () => {
    const output = new Output(0.03), judge = judgeInCode({context: contextOf(output)});
    const first = note(2);
    at(1.94, () => judge.expected.accept(first));
    press(output, 1.935, judge.played);
    at(1.98, () => { judge.expected.accept({...first, gate: 'cancel'}); judge.expected.accept(note(2.01)); });
    await until(2.5);
    expect(judge.results).toEqual(['hit -65 great @1.935']);
    // The next note of its pitch is another.
    judge.expected.accept(note(2.6));
    await until(3);
    expect(judge.results.slice(1)).toEqual(['miss @2.720']);
  });

  it('expects nothing where a score goes on with a note in its middle', async () => {
    const output = new Output(0.03), judge = judgeInCode({context: contextOf(output)});
    judge.expected.accept(note(1.05, 60, {continued: true}));
    judge.expected.accept(note(1.05, 62, {continued: false}));
    await until(2);
    expect(judge.results).toEqual(['miss @1.170']);
    expect(() => judge.expected.accept(note(1.05, 60, {continued: 'yes' as never}))).toThrow(/continued must be a boolean/);
    expect(() => judge.expected.accept(note(1.05, 60, {noteId: ''}))).toThrow(/noteId/);
  });
});

describe('a judge of several sources, on a page that listens', () => {
  it('tells sources apart that use one name for themselves and for their notes, as two sequences made in code do', async () => {
    const output = new Output(0.03), session = new SessionTransport(() => output.currentTime), context = contextOf(output, session);
    const judge = judgeInCode({context}), musicalTime = createMusicalTimeSource(session, () => ({bpm: 120, beatsPerBar: 4, beatUnit: 4}));
    for (const pitch of [48, 72]) {
      const music = new Sequencer({context, musicalTime, sequence: createSequence({length: 3840, tracks: [{id: 'line', kind: 'note', events: [1, 2, 3].map(beat => ({time: beat * 480, duration: 120, value: pitch}))}]})});
      disposals.push(() => music.dispose());
      music.activate();
      (judge.expected as NoteInputPort).connect(music.notes);
    }
    await session.play();
    for (const beat of [1, 2, 3]) for (const pitch of [48, 72]) press(output, session.clock.timeAt(beat * 0.5) + 0.01, judge.played, pitch);
    await until(session.clock.timeAt(2));
    expect(judge.results.map(result => result.split(' @')[0])).toEqual(Array(6).fill('hit 10 perfect'));
    expect([judge.value('combo'), judge.value('accuracy')]).toEqual([6, 1]);
  });

  it('takes back a note, or a press, of the source that says so, and not of another under its name', async () => {
    const output = new Output(0.03), judge = judgeInCode({context: contextOf(output)}), same = {occurrenceId: 'one', sourceId: 'notes', noteId: 'e1'};
    const ports = [60, 72].map(pitch => ({pitch, notes: new NoteOutputPort(), keys: new NoteOutputPort()}));
    for (const {pitch, notes, keys} of ports) {
      (judge.expected as NoteInputPort).connect(notes);
      (judge.played as NoteInputPort).connect(keys);
      notes.emit(note(1.05, pitch, same));
      keys.emit(note(1.06, pitch + 1, same));
    }
    await until(1.02);
    ports[1]!.notes.emit(note(1.05, 72, {...same, gate: 'cancel'}));
    ports[1]!.keys.emit(note(1.06, 73, {...same, gate: 'cancel'}));
    await until(2);
    expect(judge.results).toEqual(['extra @1.060', 'miss @1.170']);
  });

  it('knows the notes again of a sequence that an edit made anew: one played already keeps its result', async () => {
    const output = new Output(0.03), {runtime, session, judge, errors} = await projectWith(output, {sequence: line(1, 2, 3)});
    await session.play();
    press(output, session.clock.timeAt(0.5), judge.played);
    press(output, session.clock.timeAt(1) - 0.045, judge.played);
    await until(session.clock.timeAt(1) - 0.005);
    const project = runtime.exportProject();
    await runtime.update({...project, modules: project.modules.map(module => module.id === 'line' ? {...module, config: {...module.config, sequence: line(1, 2, 3, 4)}} : module)});
    press(output, session.clock.timeAt(1.5), judge.played);
    await until(session.clock.timeAt(3));
    expect(judge.results.map(result => result.split(' @')[0])).toEqual(['hit 0 perfect', 'hit -45 great', 'hit 0 perfect', 'miss']);
    expect(errors).toEqual([]);
  });

  it.each([['a game that is over', false], ['a phrase to be played again', true]])('counts nothing more of a chord once a listener starts the count again at one of its misses: %s', async (_, again) => {
    const output = new Output(0.03), module = new TimingJudge({context: contextOf(output)});
    module.activate();
    disposals.push(() => module.dispose());
    const judge = judged(module.ports(), name => module.params.get(name)!.snapshot.baseValue);
    let lives = 3;
    module.outputs.result.subscribe(({selector}) => {
      if (selector !== 'miss' || --lives) return;
      judge.reset();
      if (again) for (const time of [2.5, 2.75, 3]) judge.expected.accept(note(time));
    });
    for (const pitch of [60, 64, 67, 70, 73]) judge.expected.accept(note(2, pitch));
    // After the window of the chord, and before the judge has called it: what was missed comes first.
    press(output, 2.125, judge.played, 90);
    if (!again) at(2.4, () => judge.expected.accept(note(2.5)));
    for (const time of again ? [2.5, 2.75, 3] : [2.5]) press(output, time, judge.played);
    await until(4);
    expect(judge.results.map(result => result.split(' @')[0])).toEqual(['miss', 'miss', 'miss', 'extra', ...Array(again ? 3 : 1).fill('hit 0 perfect')]);
    expect([judge.value('score'), judge.value('accuracy')]).toEqual([again ? 900 : 300, 1]);
  });

  it('calls what nobody plays though its browser reports a nonsense of days for the output at first, as WebKit does', async () => {
    const output = new Output(0.03), began = now(), starts = () => now() - began < 0.04;
    Object.defineProperties(output, {
      outputLatency: {get: () => starts() ? 94724.2825 : 0.015},
      getOutputTimestamp: {value: () => starts() ? {contextTime: 0, performanceTime: 0} : {contextTime: output.currentTime, performanceTime: performance.now()}},
    });
    const judge = judgeInCode({context: contextOf(output)});
    for (const beat of [0.3, 0.55, 0.8]) judge.expected.accept(note(began + beat));
    await until(began + 3);
    expect(judge.results).toEqual([0.42, 0.67, 0.92].map(time => `miss @${(began + time).toFixed(3)}`));
  });
});

describe('a latency check hears a tap that names no time', () => {
  it('sets it against the click that is heard, not the one being rendered', async () => {
    const output = new Output(0.08), check = new LatencyCheck({context: contextOf(output), clicks: 6, interval: 0.5});
    disposals.push(() => check.dispose());
    const sent: string[] = [];
    check.outputs.offset.subscribe?.((value: Message) => sent.push(`${value.selector} ${value.atoms[0]?.value}`));
    check.inputs.command.receive(parseMessage('start'));
    for (const time of check.times) at(time + 0.08 + 0.02, () => check.inputs.tap.receive(parseMessage('bang')));
    await until(check.times.at(-1)! + 0.5);
    expect(sent.at(-1)).toBe('offset 20');
  });
});
