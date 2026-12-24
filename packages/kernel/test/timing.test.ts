// @vitest-environment jsdom
// Time for interaction (DEC-143): a gesture's time on the audio clock, a
// message landed on the Session's grid, a judge's grades, and keys as lanes.
import {afterEach, describe, expect, it, vi} from 'vitest';
import {ManualMessageClock, ModuleAudioEnvironment, ModuleContext, ModuleProjectRuntime, ProjectPluginRegistry, parseMessage, parseModuleProject, type Message, type NoteEvent} from '../src/module';
import {KeySource, LatencyCheck, Quantizer, TimingJudge, gridSeconds, judgeTiming, nextGridLine, timingGrade} from '../src/message';
import {SessionTransport} from '../src/session';
import {InputClock, readInputOffset, writeInputOffset} from '../src/transport';
import {createKernelPlugins} from './kernel-plugins';
import {FakeContext} from './processor-fakes';

const runtimes: ModuleProjectRuntime[] = [];
afterEach(() => { for (const runtime of runtimes.splice(0)) runtime.dispose(); });

const QUANTUM = 128 / 48000;

describe('a gesture has a time (DEC-143, APPS-A7)', () => {
  it('places a gesture on the audio clock within one render quantum of a stand-in truth, with and without an offset', () => {
    // The stand-in: at performance time 5000 ms the speakers were playing context time 10 s.
    const context = {currentTime: 10.2, sampleRate: 48000, getOutputTimestamp: () => ({contextTime: 10, performanceTime: 5000})} as unknown as BaseAudioContext;
    const clock = new InputClock(context);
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
    const note = (pitch: number, time: number, gate: 'on' | 'off' = 'on'): NoteEvent => ({occurrenceId: `${pitch}-${time}`, sourceId: 'test', pitch: {midi: pitch}, velocity: 0.8, gate, axis: 'context', time, epoch: 0});
    judge.activate?.();
    judge.expected.accept(note(60, 1));
    judge.expected.accept(note(61, 2));
    judge.played.accept(note(64, 1.01)); // lane 0
    clock.advance(1.5);
    clock.advance(2.2); // lane 1 was not played: a miss at the end of its window
    judge.played.accept(note(62, 2.5)); // lane 2, nothing expected
    expect(heard).toEqual(['hit 0 10 perfect@1.01', 'miss 1@2.12', 'extra 2@2.5']);
    expect([judge.params.get('score')!.snapshot.baseValue, judge.params.get('combo')!.snapshot.baseValue, judge.params.get('accuracy')!.snapshot.baseValue]).toEqual([300, 0, 0.5]);
    judge.inputs.command.receive(parseMessage('reset'));
    expect([judge.params.get('score')!.snapshot.baseValue, judge.params.get('accuracy')!.snapshot.baseValue]).toEqual([0, 1]);
    expect(judge.exportOptions()).toEqual({match: 'lane'});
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
      const note = (time: number): NoteEvent => ({occurrenceId: `${time}`, sourceId: 'test', pitch: {midi: 60}, velocity: 0.8, gate: 'on', axis: 'context', time, epoch: 0});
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

describe('commands land on the grid (DEC-143)', () => {
  it('finds the next grid line through the Session\'s schedule, and a quantizer sends on it with its time', async () => {
    expect([gridSeconds('beat'), gridSeconds('bar'), gridSeconds('8n')]).toEqual([0.5, 2, 0.25]);
    expect(() => gridSeconds('soon')).toThrow();
    const segment = {epoch: 0, iteration: 0, referenceStart: 10, referenceEnd: 14, positionStart: 0.2, positionEnd: 4.2, rate: 1};
    expect(nextGridLine([segment], 10, 0.5)).toEqual({time: 10.3, position: 0.5});
    expect(nextGridLine([segment], 10.3, 2)).toEqual({time: 11.8, position: 2});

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

describe('keys are lanes (DEC-143)', () => {
  it('plays a note and sends its lane for each chosen key, with the time it was pressed, and leaves a field\'s keys alone', () => {
    const target = new EventTarget();
    const clock = new ManualMessageClock(3);
    const keys = new KeySource({clock, target, keys: ['KeyA', 'KeyS'], base: 48});
    const notes: string[] = [], lanes: string[] = [];
    keys.notes.subscribe(event => notes.push(`${event.gate} ${event.pitch.midi}`));
    keys.outputs.lane.subscribe?.((value: Message) => lanes.push(value.atoms.map(atom => atom.value).join(' ')));
    keys.activate?.();
    const key = (type: string, code: string, field = false) => {
      const event = new KeyboardEvent(type, {code});
      if (field) Object.defineProperty(event, 'target', {value: document.createElement('input')});
      target.dispatchEvent(event);
    };
    key('keydown', 'KeyS'); key('keydown', 'KeyS'); key('keyup', 'KeyS'); key('keydown', 'KeyQ'); key('keydown', 'KeyA', true);
    expect(notes).toEqual(['on 49', 'off 49']);
    expect(lanes).toEqual(['1 1', '1 0']);
    expect(keys.exportOptions()).toEqual({keys: ['KeyA', 'KeyS'], base: 48});
    keys.press(0, true, 3.5);
    keys.dispose();
    expect(notes.slice(-2)).toEqual(['on 48', 'off 48']);
  });

  it('places its notes on the audio clock, in the Session\'s epoch, so a sound module takes them (DEC-192)', async () => {
    const session = new SessionTransport(() => 3), audio = new ModuleAudioEnvironment({context: {} as AudioContext});
    await session.seek(1);
    const keys = new KeySource({clock: new ManualMessageClock(3), context: new ModuleContext({id: 'root', audio, session}), target: new EventTarget()});
    const heard: NoteEvent[] = [];
    keys.notes.subscribe(event => heard.push(event));
    keys.press(0, true, 3.5);
    await session.seek(2);
    keys.press(0, false, 4);
    expect(heard.map(event => event.axis)).toEqual(['audio-context-seconds', 'audio-context-seconds']);
    expect(heard[0]!.epoch).toBeGreaterThan(0);
    expect(heard[1]!.epoch).toBe(session.scheduling.epoch);
    keys.dispose(); session.dispose(); audio.dispose();
  });

  it('ends a lane when its key comes up, whatever is held with it and wherever the focus went, and when the window loses the keyboard', () => {
    const target = new EventTarget();
    const keys = new KeySource({clock: new ManualMessageClock(3), target, keys: ['KeyA', 'KeyS'], base: 48});
    const notes: string[] = [];
    keys.notes.subscribe(event => notes.push(`${event.gate} ${event.pitch.midi}`));
    keys.activate?.();
    const key = (type: string, init: KeyboardEventInit, field = false) => {
      const event = new KeyboardEvent(type, init);
      if (field) Object.defineProperty(event, 'target', {value: document.createElement('input')});
      target.dispatchEvent(event);
    };
    // A shortcut does not press a lane, but a key that comes up with Control held still ends its note.
    key('keydown', {code: 'KeyA', ctrlKey: true});
    expect(notes).toEqual([]);
    key('keydown', {code: 'KeyA'}); key('keyup', {code: 'KeyA', ctrlKey: true});
    expect(notes).toEqual(['on 48', 'off 48']);
    // Let go after the focus moved into a field.
    key('keydown', {code: 'KeyS'}); key('keyup', {code: 'KeyS'}, true);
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
