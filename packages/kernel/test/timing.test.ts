// @vitest-environment jsdom
// Time for interaction (DEC-143): a gesture's time on the audio clock, a
// message landed on the Session's grid, a judge's grades, and keys as lanes.
import {afterEach, describe, expect, it, vi} from 'vitest';
import {MUSICAL_TIME, ManualMessageClock, ModuleAudioEnvironment, ModuleContext, ModuleProjectRuntime, ProjectPluginRegistry, createMusicalTimeSource, parseMessage, parseModuleProject, type Message, type NoteEvent, type NoteInputPort} from '../src/module';
import {GridWait, KeySource, LatencyCheck, Quantizer, TimingJudge, gridSeconds, judgeTiming, timingGrade} from '../src/message';
import {SessionTransport} from '../src/session';
import {InputClock, createMusicalTempo, readInputOffset, writeInputOffset, outputStampOf, reportedOutputDelay, gestureTime} from '../src/transport';
import {createKernelPlugins} from './kernel-plugins';
import {FakeContext} from './processor-fakes';
import {endRigs, sessionRig, type SessionRigOptions} from './session-rig';

const runtimes: ModuleProjectRuntime[] = [];
afterEach(() => { for (const runtime of runtimes.splice(0)) runtime.dispose(); });

const QUANTUM = 128 / 48000;

describe('a gesture has a time (DEC-143, APPS-A7)', () => {
  it('places a gesture on the audio clock within one render quantum of a stand-in truth, with and without an offset', () => {
    // The stand-in: at performance time 5000 ms the speakers were playing context time 10 s.
    const context = {currentTime: 10.2, sampleRate: 48000, getOutputTimestamp: () => ({contextTime: 10, performanceTime: 5000})} as unknown as BaseAudioContext;
    const clock = new InputClock(context, {now: () => 5100});
    const truth = 10.1;
    expect(Math.abs(clock.audioTimeOf(5100) - truth)).toBeLessThan(QUANTUM);
    expect(Math.abs(clock.timeOfEvent({timeStamp: 4950}) - 9.95)).toBeLessThan(QUANTUM);
    clock.setOffset(0.025);
    expect(Math.abs(clock.audioTimeOf(5100) - (truth - 0.025))).toBeLessThan(QUANTUM);
    clock.setOffset(3);
    expect(clock.offset).toBe(0.5);
    // A context with no output timestamp: its time less what passed since and its output latency.
    const older = {currentTime: 10, outputLatency: 0.04} as unknown as BaseAudioContext;
    const fallback = new InputClock(older, {now: () => 5000});
    expect(Math.abs(fallback.audioTimeOf(4900) - (10 - 0.1 - 0.04))).toBeLessThan(QUANTUM);
  });

  // What each browser gives for a context that has run for ten seconds of a page's thirty, sample for sample as measured: the
  // time rendered, the pair of `getOutputTimestamp()`, and the latencies it reports.
  const outputs = {
    // Chromium's pair counts the device in: 33.4 ms behind what is rendered, read 3.7 ms ago.
    chromium: {currentTime: 10, baseLatency: 0.0053, outputLatency: 0.032, stamp: {contextTime: 9.9666, performanceTime: 29996.3}, delay: 0.0297, rendered: 0.0334},
    // Firefox moves both halves back by the output latency, and has no base latency.
    firefox: {currentTime: 10, baseLatency: 0, outputLatency: 0.0227, stamp: {contextTime: 9.9773, performanceTime: 29977.3}, delay: 0.0227, rendered: 0.0227},
    // WebKit gives what it has just rendered, and leaves the output latency to be added.
    webkit: {currentTime: 10, baseLatency: 0.0027, outputLatency: 0.0158, stamp: {contextTime: 9.9973, performanceTime: 29998}, delay: 0.0165, rendered: 0.0185},
  };
  it.each(Object.entries(outputs))('counts the delay of the output into a gesture\'s time, as %s reports it', (_, output) => {
    const context = {currentTime: output.currentTime, baseLatency: output.baseLatency, outputLatency: output.outputLatency, getOutputTimestamp: () => output.stamp};
    const clock = new InputClock(context, {now: () => 30000});
    expect(clock.now()).toBeCloseTo(10 - output.delay, 4);
    expect(clock.audioTimeOf(29900)).toBeCloseTo(9.9 - output.delay, 4);
    // What the pair says is leaving the speakers, for whoever reckons from what was rendered.
    const stamp = outputStampOf(context, () => 30000)!;
    expect(context.currentTime - stamp.contextTime).toBeCloseTo(output.rendered, 4);
    expect(stamp.contextTime + (30 - stamp.performanceTime / 1000)).toBeCloseTo(10 - output.delay, 4);
  });

  it('gives a gesture one time, however late in a task it is asked for, where the context\'s clock stands still while the page works', () => {
    // Firefox moves `currentTime` on between tasks, and its pair's page time with every reading.
    let now = 30000, state = 'running', currentTime = 10;
    const context = {get currentTime() { return currentTime; }, get state() { return state; }, outputLatency: 0.0227, getOutputTimestamp: () => ({contextTime: currentTime - 0.0227, performanceTime: now - 22.7})};
    const clock = new InputClock(context, {now: () => now});
    expect(clock.audioTimeOf(29995)).toBeCloseTo(9.9723, 6);
    now = 30020;
    expect(clock.audioTimeOf(29995)).toBeCloseTo(9.9723, 6);
    expect(clock.now()).toBeCloseTo(9.9973, 6);
    // Read as it moves on; then a press 50 ms into a task of 60 is placed where it was made, past the time the page still reads.
    currentTime = 10.02;
    expect(clock.now()).toBeCloseTo(9.9973, 6);
    now = 30080;
    expect(clock.audioTimeOf(30070)).toBeCloseTo(10.0473, 6);
    // First read 15 ms into a task of the page: as old as it was seen to be.
    currentTime = 10.1;
    now = 30115;
    expect(clock.now()).toBeCloseTo(10.0923, 6);
    // An output that lost 40 ms of sound is behind by them from then on, whatever was read before.
    for (now = 30200; now <= 35200; now += 100) { currentTime = (now - 20040) / 1000; clock.now(); }
    expect(clock.now()).toBeCloseTo(currentTime - 0.0227 + 0.1, 6);
    // While it does not run a press belongs to where it stands, and what comes after starts from there.
    state = 'suspended';
    now = 38000;
    expect(clock.audioTimeOf(37000)).toBe(currentTime);
    state = 'running';
    currentTime += 0.01;
    expect(clock.now()).toBeCloseTo(currentTime - 0.0227, 6);
  });

  it('reckons with the latencies a context reports where it has no pair yet, and hears a context that stands still no further than it has come', () => {
    const context = {currentTime: 0.01, baseLatency: 0.005, outputLatency: 0.03, getOutputTimestamp: () => ({contextTime: 0, performanceTime: 0})};
    expect(reportedOutputDelay(context)).toBeCloseTo(0.035);
    expect(reportedOutputDelay({currentTime: 1})).toBe(0);
    expect(outputStampOf(context, () => 30000)).toBeUndefined();
    expect(new InputClock(context, {now: () => 30000}).now()).toBeCloseTo(-0.025);
    // Interrupted at 4 s: a press two seconds into the silence is no later than what had been sent out.
    const still = {currentTime: 4, state: 'interrupted', baseLatency: 0.005, outputLatency: 0.03, getOutputTimestamp: () => ({contextTime: 3.97, performanceTime: 28000})};
    expect(new InputClock(still, {now: () => 30000}).audioTimeOf(29990)).toBe(4);
    // A pair that is late by a stumble of the output says what it said: what is heard goes on from it.
    const late = {currentTime: 4, state: 'running', baseLatency: 0.005, outputLatency: 0.03, getOutputTimestamp: () => ({contextTime: 3.967, performanceTime: 29975})};
    expect(new InputClock(late, {now: () => 30000}).now()).toBeCloseTo(3.992, 6);
  });

  it('takes what a context says is heard for the time it is asked, where it gives no page time with it', () => {
    let stamp: {contextTime?: number; performanceTime?: number} = {contextTime: 9.94};
    const context = {currentTime: 10, baseLatency: 0.01, outputLatency: 0.02, getOutputTimestamp: () => stamp};
    const clock = new InputClock(context, {now: () => 30000});
    for (const performanceTime of [undefined, 0, Number.NaN]) {
      stamp = {contextTime: 9.94, ...(performanceTime === undefined ? {} : {performanceTime})};
      expect(outputStampOf(context, () => 30000)).toEqual({contextTime: 9.94, performanceTime: 30000});
      expect(clock.audioTimeOf(29990)).toBeCloseTo(9.93, 6);
    }
    // What was rendered last is still to be heard there too, and nothing at all is said by an empty stamp.
    stamp = {contextTime: 9.999};
    expect(clock.now()).toBeCloseTo(9.979, 6);
    stamp = {};
    expect(outputStampOf(context, () => 30000)).toBeUndefined();
  });

  it('takes now for an event that another clock dated: a time to come, one longer ago than a page holds an event back, or none', () => {
    expect([29990, 30001, 21000].map(timeStamp => gestureTime({timeStamp}, 30000))).toEqual([29990, 30000, 21000]);
    expect([8.2e11, 15000, 0, Number.NaN, undefined].map(timeStamp => gestureTime({timeStamp}, 30000))).toEqual([30000, 30000, 30000, 30000, 30000]);
    const clock = new InputClock({currentTime: 10, getOutputTimestamp: () => ({contextTime: 9.9, performanceTime: 29950})}, {now: () => 30000});
    expect(clock.timeOfEvent({timeStamp: 8.2e11})).toBeCloseTo(9.95, 6);
  });

  it('keeps a device\'s offset, and refuses one that is not an offset', () => {
    const kept = new Map<string, string>();
    const store = {getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value)};
    expect(readInputOffset(store)).toBeUndefined();
    writeInputOffset(0.032, store);
    expect(readInputOffset(store)).toBe(0.032);
    expect(() => writeInputOffset(2, store)).toThrow(/between -0.5 and 0.5/);
  });
});

describe('a judge grades (DEC-143, APPS-A8)', () => {
  it('grades early, late, doubled and missing gestures, by lane', () => {
    const results = judgeTiming(
      [{time: 1, lane: 0}, {time: 2, lane: 0}, {time: 3, lane: 1}, {time: 4, lane: 0}],
      [{time: 0.98, lane: 0}, {time: 2.05, lane: 0}, {time: 2.06, lane: 0}, {time: 3.2, lane: 1}, {time: 4.11, lane: 1}],
    );
    expect(results.map(result => result.kind === 'hit' ? `hit ${result.lane} ${result.grade}` : `${result.kind} ${result.lane}`)).toEqual([
      'hit 0 perfect', 'hit 0 great', 'extra 0', 'miss 1', 'extra 1', 'miss 0', 'extra 1',
    ]);
    expect(results.filter(result => result.kind === 'hit').map(result => Math.round((result as {error: number}).error * 1000))).toEqual([-20, 50]);
    expect([timingGrade(0.03), timingGrade(-0.06), timingGrade(0.11), timingGrade(0.2)]).toEqual(['perfect', 'great', 'good', undefined]);
  });

  it('judges live: expected notes ahead, played notes with their time, a result for each, and its values; matches by pitch or lane and starts again on reset', () => {
    const clock = new ManualMessageClock(0);
    const judge = new TimingJudge({clock, match: 'lane', lanes: 4});
    const heard: string[] = [];
    judge.outputs.result.subscribe?.((value: Message) => heard.push(`${value.selector} ${value.atoms.map(atom => atom.value).join(' ')}@${value.time}`));
    const note = (pitch: number, time: number, gate: 'on' | 'off' = 'on'): NoteEvent => ({occurrenceId: `${pitch}-${time}`, sourceId: 'test', pitch: {midi: pitch}, velocity: 0.8, gate, axis: 'audio-context-seconds', time, epoch: 0});
    judge.activate?.();
    judge.expected.accept(note(60, 1));
    judge.expected.accept(note(61, 2));
    judge.played.accept(note(64, 1.01)); // lane 0
    clock.advance(1.5);
    clock.advance(2.2); // lane 1 was not played: a miss at the end of its window
    judge.played.accept(note(62, 2.5)); // lane 2, and nothing was expected of it by the end of its window
    clock.advance(2.61);
    expect(heard).toHaveLength(2);
    clock.advance(2.63);
    expect(heard).toEqual(['hit 0 10 perfect@1.01', 'miss 1@2.12', 'extra 2@2.5']);
    expect([judge.params.get('score')!.snapshot.baseValue, judge.params.get('combo')!.snapshot.baseValue, judge.params.get('accuracy')!.snapshot.baseValue]).toEqual([300, 0, 0.5]);
    judge.inputs.command.receive(parseMessage('reset'));
    expect([judge.params.get('score')!.snapshot.baseValue, judge.params.get('accuracy')!.snapshot.baseValue]).toEqual([0, 1]);
    expect(judge.exportOptions()).toEqual({match: 'lane'});
    judge.dispose();
  });

  it('is told of a whole chart at once without looking for each note among all the others', () => {
    const count = 40000, clock = new ManualMessageClock(0), judge = new TimingJudge({clock});
    judge.activate();
    const note = (time: number, sourceId: string): NoteEvent => ({occurrenceId: `${time}`, sourceId, pitch: {midi: 60}, velocity: 1, gate: 'on', axis: 'audio-context-seconds', time, epoch: 0});
    const from = performance.now();
    for (let index = 1; index <= count; index++) judge.expected.accept(note(index, 'chart'));
    // It takes a tenth of a second, and took several with a search through them all.
    expect(performance.now() - from).toBeLessThan(2000);
    for (const time of [1, 2]) { clock.advance(time); judge.played.accept(note(time, 'keys')); }
    expect(judge.params.get('combo')!.snapshot.baseValue).toBe(2);
    judge.dispose();
  });

  it('keeps a window open until a gesture made at its end, as heard, has reached the page (DEC-189)', async () => {
    vi.useFakeTimers();
    try {
      // The speakers play what the context sent 40 ms before.
      const context = {currentTime: 0, getOutputTimestamp: () => ({contextTime: context.currentTime - 0.04, performanceTime: performance.now() || 1e-6})} as {currentTime: number; getOutputTimestamp(): {contextTime: number; performanceTime: number}};
      const judge = new TimingJudge({context: {audio: {prepare: () => context}} as never, match: 'any', windows: {good: 100}});
      const heard: string[] = [];
      let now = 0;
      judge.outputs.result.subscribe?.((value: Message) => heard.push(`${value.selector} ${value.atoms.slice(1).map(atom => atom.value).join(' ')}@${value.time?.toFixed(2)} at ${now.toFixed(2)}`));
      const note = (time: number): NoteEvent => ({occurrenceId: `${time}`, sourceId: 'test', pitch: {midi: 60}, velocity: 0.8, gate: 'on', axis: 'audio-context-seconds', time, epoch: 0});
      judge.activate?.();
      judge.expected.accept(note(1));
      judge.expected.accept(note(2));
      const until = async (time: number) => { while (now < time - 1e-6) { now += 0.005; context.currentTime = now; await vi.advanceTimersByTimeAsync(5); } };
      await until(1.15); // what is heard now was sent at 1.11, and a press made at 1.095 is only now handled
      judge.played.accept(note(1.095));
      await until(3);
      expect(heard[0]).toBe('hit 95 good@1.09 at 1.15');
      expect(heard[1]).toMatch(/^miss @2\.10 at 2\.1[7-9]$/);
      expect(heard).toHaveLength(2);
      judge.dispose();
    } finally { vi.useRealTimers(); }
  });
});

describe('a judge of what a sequence plays (DEC-143)', () => {
  type Rig = Awaited<ReturnType<typeof sessionRig>>;
  /** A sequence with one note on the third beat, at 1 s, given to a judge 50 ms ahead. */
  const setup = async () => {
    const rig = await sessionRig({tracks: [{id: 'lead', kind: 'note', events: [{time: 960, duration: 240, value: 60}]}],
      modules: [{id: 'judge', contextId: 'root', plugin: {id: 'webmusic.judge', version: '1.0.0'}, config: {}}],
      connections: [{id: 'due', kind: 'note', from: {moduleId: 'seq', port: 'notes'}, to: {moduleId: 'judge', port: 'expected'}}]});
    rig.listen('judge', 'result');
    await rig.play();
    await rig.run(0.96);
    return rig;
  };
  afterEach(endRigs);

  it.each<[string, (rig: Rig) => void | Promise<void>, number]>([
    ['another tempo moves it', rig => rig.runtime.updateTempo({bpm: 112}), 120 / 112],
    ['another rate moves it', rig => rig.session.setRate(0.5), 1],
    ['the Session pauses, and plays on', async rig => { rig.session.pause(); await rig.step(0.3); await rig.session.play(); }, 1],
    ['the Session pauses on it, and plays on', async rig => { rig.session.pause(rig.started() + 1); await rig.step(0.3); await rig.session.play(); }, 1],
  ])('expects a note once where %s when it has been given', async (_, command, position) => {
    for (const plays of [false, true]) {
      const rig = await setup(), played = rig.runtime.getModule('judge')!.ports!().find(port => port.id === 'played') as NoteInputPort;
      await command(rig);
      const due = rig.session.clock.timeAt(position) - rig.started();
      await rig.run(due + 0.01);
      if (plays) played.accept({occurrenceId: 'key', sourceId: 'keys', pitch: {midi: 60}, velocity: 0.8, gate: 'on', axis: 'audio-context-seconds', time: rig.started() + due, epoch: 0});
      await rig.run(due + 1);
      expect(rig.raw('result').map(({text}) => text)).toEqual([plays ? 'perfect' : '60']);
      expect(rig.errors).toEqual([]);
    }
  });

  it('expects no note that a loop leaves out, and still one that had begun when its source took it back', async () => {
    const left = await setup();
    left.session.setLoop({startSeconds: 0, endSeconds: 0.98});
    await left.run(3);
    expect(left.log('result')).toEqual([]);

    const clock = new ManualMessageClock(0), judge = new TimingJudge({clock}), heard: string[] = [];
    judge.outputs.result.subscribe?.((value: Message) => heard.push(`${value.selector}@${value.time}`));
    judge.activate?.();
    const note = (occurrenceId: string, time: number, gate: NoteEvent['gate']): NoteEvent => ({occurrenceId, sourceId: 'lead', pitch: {midi: 60}, velocity: 0.8, gate, axis: 'audio-context-seconds', time, epoch: 0});
    judge.expected.accept(note('a', 1, 'on'));
    judge.expected.accept(note('b', 1.02, 'on'));
    clock.advance(1.01);
    judge.expected.accept(note('a', 1.01, 'cancel'));
    judge.expected.accept(note('b', 1.02, 'cancel'));
    clock.advance(2);
    expect(heard).toEqual(['miss@1.12']);
    judge.dispose();
  });
});

describe('commands land on the grid (DEC-143)', () => {
  it('knows how long a grid is, and a quantizer sends on its next line with the line\'s time', async () => {
    expect([gridSeconds('beat'), gridSeconds('bar'), gridSeconds('8n')]).toEqual([0.5, 2, 0.25]);
    expect(() => gridSeconds('soon')).toThrow();

    const audio = new FakeContext();
    audio.state = 'running';
    audio.currentTime = 0;
    const clock = new ManualMessageClock(0);
    const plugins = new ProjectPluginRegistry();
    for (const plugin of createKernelPlugins({clock: () => clock})) plugins.register(plugin);
    const runtime = new ModuleProjectRuntime({audio: new ModuleAudioEnvironment({context: audio as unknown as BaseAudioContext}), plugins});
    runtimes.push(runtime);
    await runtime.restore(parseModuleProject({schema: 'webmusic.module-project', version: 1, id: 'q', contexts: [{id: 'root'}],
      session: {positionSeconds: 0, rate: 1, tempo: {bpm: 120, beatsPerBar: 4, beatUnit: 4}},
      modules: [{id: 'quantize', contextId: 'root', plugin: {id: Quantizer.type, version: '1.0.0'}, config: {grid: 'bar'}}]}));
    const quantize = runtime.getModule('quantize')!;
    const port = <T>(id: string, direction: string) => quantize.ports!().find(item => item.id === id && (item as {direction?: string}).direction === direction) as T;
    const heard: Message[] = [];
    port<{subscribe(listener: (value: Message) => void): () => void}>('message', 'output').subscribe(value => heard.push(value));
    // Paused, a message passes at once.
    port<{receive(value: Message): void}>('message', 'input').receive(parseMessage('go'));
    expect(heard.map(value => value.time)).toEqual([undefined]);
    await runtime.session!.play();
    const start = runtime.session!.clock.timeAt(0)!;
    for (let at = clock.now(); at < start + 0.3;) { at += 0.005; audio.currentTime = at; clock.advance(at); }
    port<{receive(value: Message): void}>('message', 'input').receive({...parseMessage('go'), time: start + 0.3});
    expect(heard).toHaveLength(1);
    for (let at = clock.now(); at < start + 2.1;) { at += 0.005; audio.currentTime = at; clock.advance(at); }
    expect(heard).toHaveLength(2);
    expect(Math.abs(heard[1]!.time! - (start + 2))).toBeLessThan(1e-6);
  });
});

describe.each(['ahead', 'due'] as const)('what waits for a line waits for the line and not for a time (DEC-143), on a clock that calls %s', clock => {
  afterEach(endRigs);
  /** A project at 120, four beats a bar, playing, with a message given to a quantizer at 0.3 s. */
  async function waiting(grid = 'bar', options: SessionRigOptions = {}) {
    const it = await sessionRig({clock, ...options, modules: [{id: 'quantize', contextId: 'root', plugin: {id: Quantizer.type, version: '1.0.0'}, config: {grid}}]});
    it.listen('quantize', 'message', 'landed');
    await it.play();
    await it.run(0.3);
    await it.send('quantize', 'go', 0.3);
    expect(it.log('landed')).toEqual([]);
    /** The time from the start at which the Session's anchor lies. */
    const origin = () => Math.round((it.session.scheduling.snapshot.originTime - it.audio.currentTime + it.now()) * 1000) / 1000;
    return {...it, origin};
  }

  it('comes on the next line from where a seek puts playback', async () => {
    const it = await waiting();
    await it.session.seek(5);
    const at = it.origin() + 1;
    await it.run(4);
    expect(it.log('landed')).toEqual([`go@${Math.round(at * 1000) / 1000}`]);
  });

  it('comes on the line where another tempo or rate puts it', async () => {
    const slow = await waiting();
    await slow.send('session', 'tempo 60');
    await slow.run(5);
    expect(slow.log('landed')).toEqual(['go@4']);
    const fast = await waiting();
    await fast.run(1);
    await fast.session.setRate(2);
    await fast.run(3);
    expect(fast.log('landed')).toEqual(['go@1.5']);
  });

  it('comes with the line that a faster tempo passes over, as a metronome clicks it, and not with one before it that a slower tempo puts ahead', async () => {
    const it = await waiting();
    // At 125 the bar at 2 s is at 1.92 s, 10 ms behind playback, and is clicked late.
    await it.run(1.93);
    await it.send('session', 'tempo 125');
    await it.run(2.2);
    expect([it.log('landed'), it.log('bar')]).toEqual([['go@1.92'], ['1@0', '2@1.92']]);
    // 5 ms after the bar at 3.84 s, for the one after it. At 124.5 that bar lies 10 ms ahead, and has been.
    await it.run(3.845);
    await it.send('quantize', 'on', 3.845);
    await it.send('session', 'tempo 124.5');
    await it.run(6);
    expect([it.log('landed'), it.log('bar')]).toEqual([['on@5.783'], ['3@3.84', '4@5.783']]);
  });

  it('comes with that line also where it lies before the time the message was given then, and with the one after where the message was for a time after the tempo', async () => {
    // Given 30 ms before the bar at 2 s, which another tempo then puts at 1.92 s; and for 1.99 s, where that tempo is one from 1.96 s on.
    const landed: string[] = [];
    for (const [given, tempo] of [[1.97, 1.97], [1.99, 1.96]] as const) {
      const it = await waiting();
      await it.run(Math.min(given, tempo));
      await it.send('quantize', 'on', given);
      await it.send('session', 'tempo 125', tempo);
      await it.run(4);
      landed.push(...it.log('landed').filter(line => line.startsWith('on')));
    }
    expect(landed).toEqual(['on@1.92', 'on@3.84']);
  });

  it('waits while playback is paused, and comes when it goes on to the line', async () => {
    const it = await waiting();
    await it.run(1.5);
    await it.session.pause();
    await it.step(3);
    expect(it.log('landed')).toEqual([]);
    await it.session.play();
    const at = it.origin() + 0.5;
    await it.run(at + 1);
    expect(it.log('landed')).toEqual([`go@${Math.round(at * 1000) / 1000}`]);
  });

  it('comes where the loop begins again when its line is the loop\'s end, or lies past it', async () => {
    const it = await waiting();
    // Bar 2 at 2 s is the end of this loop: it is bar 1 of the next pass.
    await it.session.setLoop({startSeconds: 0, endSeconds: 2});
    await it.run(3.2);
    expect(it.log('landed')).toEqual(['go@2']);
    // In the second pass, for a loop whose only bar line is where it begins.
    await it.send('quantize', 'again', 3.2);
    await it.session.setLoop({startSeconds: 0, endSeconds: 1.5});
    await it.run(5);
    expect(it.log('landed')).toEqual(['again@3.5']);
  });

  it('is dropped by a stop, and passes at once where no line will come', async () => {
    const it = await waiting();
    await it.session.stop();
    await it.session.play();
    await it.run(it.origin() + 2.5);
    expect(it.log('landed')).toEqual([]);
    // Bars begin at whole numbers of two seconds: this loop has none.
    await it.session.setLoop({startSeconds: 0.5, endSeconds: 1.5});
    await it.send('quantize', 'now', it.now());
    expect(it.log('landed').map(text => text.split('@')[0])).toEqual(['now']);
  });

  it('stops and starts again on one line, for a stop and a start that waited for it together', async () => {
    const it = await waiting();
    await it.session.setLoop({startSeconds: 0, endSeconds: 8});
    const other: string[] = [], wait = new GridWait(it.runtime.context!.capabilities.get(MUSICAL_TIME)!, it.clock);
    wait.add('bar', () => { void it.session.stop(); }, {due: true});
    wait.add('bar', time => { void it.session.play(time); }, {due: true});
    wait.add('bar', time => other.push(`later@${time}`), {from: it.audio.currentTime + 2});
    await it.run(2.2);
    // Nothing else outlives the stop: not what waited for the bar after.
    expect([it.session.snapshot.paused, wait.size, other]).toEqual([false, 0, []]);
    // Told a hair before the line it begins on it. A clock that calls once the line has come leaves the lead-in to wait for.
    expect(it.origin()).toBeCloseTo(clock === 'ahead' ? 2 : 2.0625, clock === 'ahead' ? 9 : 2);
    expect(it.session.position).toBeCloseTo(2.2 - it.origin(), 6);
  });

  it('counts a grid that is a length of time from the start of the Session, whatever the tempo', async () => {
    const it = await waiting('250ms');
    await it.send('session', 'tempo 97');
    await it.run(0.8);
    // Nor does the tempo put one behind playback, or ahead of it again.
    await it.send('quantize', 'on', 0.8);
    await it.run(0.93);
    await it.send('session', 'tempo 90');
    await it.run(1.2);
    await it.session.setLoop({startSeconds: 0.1, endSeconds: 1.3});
    await it.send('quantize', 'round', 1.2);
    await it.run(2);
    expect(it.log('landed')).toEqual(['go@0.5', 'on@1', 'round@1.25']);
    const last = await waiting('250ms');
    await last.run(1.1);
    await last.session.setLoop({startSeconds: 0.1, endSeconds: 1.2});
    await last.send('quantize', 'round', 1.1);
    await last.run(2);
    // 1.25 s is not reached: from 0.1 s on, a quarter of a second is the first.
    expect(last.log('landed')).toEqual(['go@0.5', 'round@1.35']);
  });
});

describe('the work that waits for a line', () => {
  it('is told as far ahead of the line as sound is, or a hair before it, and is forgotten with the Session\'s end', async () => {
    const now = {at: 0}, clock = new ManualMessageClock(0);
    // It calls 50 ms ahead, as the audio clock does.
    const early = {now: () => clock.now(), schedule: (time: number, callback: (at: number) => void) => clock.schedule(Math.max(clock.now(), time - 0.05), () => callback(time))};
    const session = new SessionTransport(() => now.at, {range: {startSeconds: 0, endSeconds: 3.2}, leadInSeconds: 0, driftCheckIntervalMs: 0});
    const run = (to: number) => { while (now.at < to - 1e-9) { now.at = Math.min(to, now.at + 0.005); clock.advance(now.at); session.checkDrift(); } };
    const wait = new GridWait(createMusicalTimeSource(session, () => createMusicalTempo({bpm: 120})), early), done: string[] = [];
    const note = (name: string) => (time: number) => done.push(`${name}@${time} at ${Math.round(now.at * 1000) / 1000}`);
    expect(wait.add('beat', note('paused'))).toBeUndefined();
    await session.play();
    wait.add('beat', note('sound'), {from: 0.2});
    wait.add('beat', note('command'), {from: 0.2, due: true});
    const back = wait.add('beat', note('taken back'));
    expect([wait.size, wait.landing('bar', 0.2)]).toEqual([3, 2]);
    back!();
    run(1.4);
    expect(done).toEqual(['sound@0.5 at 0.45', 'command@0.5 at 0.46']);
    // The next bar begins at 4 s, and the Session ends before it.
    wait.add('bar', note('late'), {from: 2.5});
    await Promise.resolve();
    run(3.4);
    await Promise.resolve();
    expect([session.snapshot.ended, wait.size]).toEqual([true, 0]);
    await session.play();
    run(6);
    expect(done).toHaveLength(2);
    wait.clear();
    session.dispose();
  });
});

describe('keys are lanes (DEC-143)', () => {
  afterEach(() => { document.body.replaceChildren(); });

  it('plays a note and sends its lane for each chosen key, with the time it was pressed', () => {
    const target = new EventTarget();
    const keys = new KeySource({clock: new ManualMessageClock(3), target, keys: ['KeyA', 'KeyS'], base: 48});
    const notes: string[] = [], lanes: string[] = [];
    keys.notes.subscribe(event => notes.push(`${event.gate} ${event.pitch.midi}`));
    keys.outputs.lane.subscribe?.((value: Message) => lanes.push(`${value.atoms.map(atom => atom.value).join(' ')}@${value.time}`));
    keys.activate?.();
    for (const [type, code] of [['keydown', 'KeyS'], ['keydown', 'KeyS'], ['keyup', 'KeyS'], ['keydown', 'KeyQ']] as const) target.dispatchEvent(new KeyboardEvent(type, {code}));
    expect(notes).toEqual(['on 49', 'off 49']);
    expect(lanes).toEqual(['1 1@3', '1 0@3']); // with no audio to hear, the clock's own time
    expect(keys.exportOptions()).toEqual({keys: ['KeyA', 'KeyS'], base: 48});
    keys.press(0, true);
    keys.dispose();
    expect(notes.slice(-2)).toEqual(['on 48', 'off 48']);
  });

  it('plays live gestures: its notes are on the page\'s clock, as a MIDI keyboard\'s are, and its lanes say what was heard (DEC-192)', async () => {
    // The speakers played 9.97 s at performance time 5000 ms.
    const context = {currentTime: 10, getOutputTimestamp: () => ({contextTime: 9.97, performanceTime: 5000})} as unknown as AudioContext;
    const session = new SessionTransport(() => 10), audio = new ModuleAudioEnvironment({context});
    await session.seek(1);
    const target = new EventTarget();
    const keys = new KeySource({context: new ModuleContext({id: 'root', audio, session}), target});
    const notes: NoteEvent[] = [], lanes: (number | undefined)[] = [];
    keys.notes.subscribe(event => notes.push(event));
    keys.outputs.lane.subscribe?.((value: Message) => lanes.push(value.time));
    keys.activate();
    const page = vi.spyOn(performance, 'now').mockReturnValue(5015);
    const key = (type: string, timeStamp: number) => target.dispatchEvent(Object.defineProperty(new KeyboardEvent(type, {code: 'KeyD'}), 'timeStamp', {value: timeStamp}));
    key('keydown', 4980);
    await session.seek(2);
    keys.press(0, false, 5010);
    // One that another clock dated is a key pressed now.
    key('keydown', 8.2e11);
    page.mockRestore();
    expect(notes.map(event => [event.gate, event.axis, event.time])).toEqual([['on', 'performance-seconds', 4.98], ['off', 'performance-seconds', 5.01], ['on', 'performance-seconds', 5.015]]);
    expect(lanes).toEqual([expect.closeTo(9.95, 6), expect.closeTo(9.98, 6), expect.closeTo(9.985, 6)]);
    keys.dispose(); session.dispose(); audio.dispose();
  });

  it('leaves a key to the field it is typed into, on the page and in a component\'s shadow tree', () => {
    const keys = new KeySource({clock: new ManualMessageClock(3), keys: ['KeyA']});
    const heard: string[] = [];
    keys.notes.subscribe(event => heard.push(event.gate));
    keys.activate();
    const press = (element: Element) => {
      heard.length = 0;
      for (const type of ['keydown', 'keyup']) element.dispatchEvent(new KeyboardEvent(type, {code: 'KeyA', key: 'a', bubbles: true, composed: true}));
      return heard;
    };
    const component = (parent: Node, mode: ShadowRootMode) => parent.appendChild(document.createElement('practice-log')).attachShadow({mode});
    const open = component(document.body, 'open');
    for (const [where, place] of Object.entries({'on the page': document.body, 'in a component': open, 'in a component of a component': component(open, 'open'), 'in a closed component': component(document.body, 'closed')})) {
      expect(press(place.appendChild(document.createElement('input'))), where).toEqual([]);
    }
    expect(press(open.appendChild(document.createElement('button')))).toEqual(['on', 'off']);
    expect(press(document.body)).toEqual(['on', 'off']);
    keys.dispose();
  });

  it('leaves a focused control the keys that work it, a drawn slider its arrows and a button Space, and takes the others', () => {
    const keys = new KeySource({clock: new ManualMessageClock(3), keys: ['ArrowLeft', 'Space', 'KeyA']});
    const heard: string[] = [];
    keys.notes.subscribe(event => { if (event.gate === 'on') heard.push(keys.keys[event.pitch.midi - keys.base]!); });
    keys.activate();
    const drawn = document.createElement('div');
    drawn.setAttribute('role', 'slider');
    for (const [focused, lanes] of [[drawn, ['Space', 'KeyA']], [document.createElement('button'), ['ArrowLeft', 'KeyA']], [document.createElement('div'), ['ArrowLeft', 'Space', 'KeyA']]] as const) {
      document.body.append(focused);
      heard.length = 0;
      for (const [code, key] of [['ArrowLeft', 'ArrowLeft'], ['Space', ' '], ['KeyA', 'a']] as const) {
        for (const type of ['keydown', 'keyup']) focused.dispatchEvent(new KeyboardEvent(type, {code, key, bubbles: true}));
      }
      expect(heard, focused.outerHTML).toEqual(lanes);
    }
    keys.dispose();
  });

  it('ends a lane when its key comes up, whatever is held with it and wherever the focus went, and when the window loses the keyboard', () => {
    const target = document;
    const keys = new KeySource({clock: new ManualMessageClock(3), keys: ['KeyA', 'KeyS'], base: 48});
    const notes: string[] = [];
    keys.notes.subscribe(event => notes.push(`${event.gate} ${event.pitch.midi}`));
    keys.activate?.();
    const field = document.body.appendChild(document.createElement('input'));
    const key = (type: string, init: KeyboardEventInit, from: EventTarget = target) => { from.dispatchEvent(new KeyboardEvent(type, {...init, bubbles: true})); };
    // A shortcut does not press a lane, but a key that comes up with Control held still ends its note.
    key('keydown', {code: 'KeyA', ctrlKey: true});
    expect(notes).toEqual([]);
    key('keydown', {code: 'KeyA'}); key('keyup', {code: 'KeyA', ctrlKey: true});
    expect(notes).toEqual(['on 48', 'off 48']);
    // Let go after the focus moved into a field.
    key('keydown', {code: 'KeyS'}); key('keyup', {code: 'KeyS'}, field);
    expect(notes.slice(2)).toEqual(['on 49', 'off 49']);
    // Command coming up ends what is held: its keys send no key-up of their own on macOS.
    key('keydown', {code: 'KeyA'}); key('keydown', {code: 'KeyS'}); key('keyup', {code: 'MetaLeft', key: 'Meta'});
    expect(notes.slice(4)).toEqual(['on 48', 'on 49', 'off 48', 'off 49']);
    // The window loses the keyboard with a key down.
    key('keydown', {code: 'KeyA'});
    window.dispatchEvent(new Event('blur'));
    expect(notes.slice(8)).toEqual(['on 48', 'off 48']);
    keys.dispose();
    window.dispatchEvent(new Event('blur'));
    expect(notes).toHaveLength(10);
  });
});

describe('a latency check (DEC-143)', () => {
  it('sets taps against its clicks and sends the middle of their errors as the device\'s offset', () => {
    const clock = new ManualMessageClock(0);
    const check = new LatencyCheck({clock, clicks: 6, interval: 0.5});
    const sent: string[] = [];
    check.outputs.offset.subscribe?.((value: Message) => sent.push(`${value.selector} ${value.atoms[0]?.value}`));
    check.inputs.command.receive(parseMessage('start'));
    expect(check.times).toEqual([0.5, 1, 1.5, 2, 2.5, 3]);
    for (const [index, error] of [0.03, 0.04, 0.02, 0.05, 0.9].entries()) check.inputs.tap.receive({...parseMessage('tap'), time: check.times[index]! + error});
    // The fifth tap is half an interval off any click and is not counted.
    expect(sent).toEqual(['offset 35']);
    expect(check.params.get('offset')!.snapshot.baseValue).toBe(35);
    check.dispose();
  });

  it('plays one set of clicks: one begun again, a reset and its end take back those that have not sounded', () => {
    const clicks: {connected: boolean; starts: number; stops: number}[] = [];
    const node = () => ({gain: {setValueAtTime() {}, exponentialRampToValueAtTime() {}}, numberOfOutputs: 1, connect: (to: unknown) => to, disconnect() {}});
    const context = {state: 'running', sampleRate: 48_000, currentTime: 0, destination: node(), createGain: node, createOscillator: () => {
      const click = {connected: false, starts: Infinity, stops: Infinity};
      clicks.push(click);
      return {...node(), frequency: {value: 0}, connect(to: unknown) { click.connected = true; return to; }, disconnect() { click.connected = false; }, start(at: number) { click.starts = at; }, stop(at = 0) { click.stops = at; }};
    }} as unknown as BaseAudioContext;
    const audible = () => clicks.filter(click => click.connected && click.stops > click.starts).length;
    const check = new LatencyCheck({clicks: 4, clock: new ManualMessageClock(0), context: new ModuleContext({id: 'root', audio: new ModuleAudioEnvironment({context})})});
    const heard = ['start', 'start', 'reset', 'start'].map(command => { check.inputs.command.receive(parseMessage(command)); return audible(); });
    expect(heard).toEqual([4, 4, 0, 4]);
    check.dispose();
    expect(audible()).toBe(0);
  });
});
