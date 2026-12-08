// A tempo with a downbeat and changes (DEC-143, APPS-A10): positions, bars
// and grid lines through tempo and meter changes, and the beats a Session
// sends, a timer's ticks and a quantized message staying on them.
import {afterEach, describe, expect, it} from 'vitest';
import {ManualMessageClock, ModuleAudioEnvironment, ModuleProjectRuntime, ProjectPluginRegistry, parseMessage, parseModuleProject, type Message} from '../src/module';
import {SessionControl} from '../src/message';
import {TempoMap, createMusicalTempo} from '../src/transport';
import {createSequence} from '../src/sequence';
import {createKernelPlugins} from './kernel-plugins';
import {FakeContext} from './processor-fakes';

const runtimes: ModuleProjectRuntime[] = [];
afterEach(() => { for (const runtime of runtimes.splice(0)) runtime.dispose(); });

describe('a tempo map (DEC-143)', () => {
  it('is the single tempo it was with no changes, and places bars and beats through a tempo and a meter change', () => {
    const plain = new TempoMap(createMusicalTempo({bpm: 120}));
    expect(plain.simple).toBe(true);
    expect([plain.quarterAt(1), plain.secondsAtQuarter(4), plain.nextLine(0.1, 'beat'), plain.nextLine(0.1, 'bar')]).toEqual([2, 2, 0.5, 2]);
    // Bar 1 begins at 1 s; from 5 s (bar 3) the tempo is 60; from 9 s (bar 4, beat 1 at 60 bpm) the meter is 3/4.
    const map = new TempoMap(createMusicalTempo({bpm: 120}), {anchor: 1, changes: [{at: 5, bpm: 60}, {at: 9, beatsPerBar: 3}]});
    expect(map.simple).toBe(false);
    expect(map.barsBeatsTicksAt(1)).toEqual({bar: 1, beat: 1, tick: 0});
    expect(map.barsBeatsTicksAt(5)).toEqual({bar: 3, beat: 1, tick: 0});
    expect(map.barsBeatsTicksAt(6)).toEqual({bar: 3, beat: 2, tick: 0});
    expect(map.barsBeatsTicksAt(9)).toEqual({bar: 4, beat: 1, tick: 0});
    expect(map.barsBeatsTicksAt(12)).toEqual({bar: 5, beat: 1, tick: 0});
    expect(map.tempoAt(10)).toEqual({bpm: 60, beatsPerBar: 3, beatUnit: 4});
    expect(map.secondsAt({bar: 5, beat: 2, tick: 0})).toBe(13);
    // Beats: half a second apart before the change, a second apart after it.
    const beats: number[] = [];
    for (let at = 3.5, n = 0; n < 6; n++) { at = map.nextLine(at, 'beat', n === 0); beats.push(at); }
    expect(beats).toEqual([3.5, 4, 4.5, 5, 6, 7]);
    expect([map.nextLine(9.2, 'bar'), map.nextLine(3.2, '8n')]).toEqual([12, 3.25]);
    expect(map.toJSON()).toEqual({anchor: 1, changes: [{at: 5, bpm: 60}, {at: 9, beatsPerBar: 3}]});
    expect(() => map.nextLine(1, 'soon')).toThrow(/not a grid/);
  });
});

describe('the Session follows a tempo map (DEC-143, APPS-A10)', () => {
  function setup() {
    const audio = new FakeContext();
    audio.state = 'running';
    audio.currentTime = 0;
    const clock = new ManualMessageClock(0);
    const plugins = new ProjectPluginRegistry();
    for (const plugin of createKernelPlugins({clock: () => clock})) plugins.register(plugin);
    const runtime = new ModuleProjectRuntime({audio: new ModuleAudioEnvironment({context: audio as unknown as BaseAudioContext}), plugins});
    runtimes.push(runtime);
    const run = (to: number) => { for (let at = clock.now(); at < to - 1e-9;) { at = Math.min(to, at + 0.005); audio.currentTime = at; clock.advance(at); } };
    return {runtime, run};
  }

  it('sends its beats, a 4n timer\'s ticks and a quantized message on the map\'s lines, through a change, a seek and a loop', async () => {
    const {runtime, run} = setup();
    await runtime.restore(parseModuleProject({schema: 'webmusic.module-project', version: 1, id: 'map', contexts: [{id: 'root'}],
      session: {positionSeconds: 0, rate: 1, tempo: {bpm: 120, beatsPerBar: 2, beatUnit: 4, changes: [{at: 2, bpm: 60}]}},
      modules: [
        {id: 'session', contextId: 'root', plugin: {id: SessionControl.type, version: '1.0.0'}, config: {}},
        {id: 'metro', contextId: 'root', plugin: {id: 'webmusic.metro', version: '1.0.0'}, config: {interval: '4n', running: true}},
      ]}));
    const heard: string[] = [];
    const subscribe = (module: string, port: string, label: string) => (runtime.getModule(module)!.ports!().find(item => item.id === port) as unknown as {subscribe(listener: (value: Message) => void): () => void})
      .subscribe(value => heard.push(`${label}@${Math.round((value.time! - origin()) * 1000) / 1000}`));
    let start: number | undefined;
    const origin = () => start ??= runtime.session!.clock.timeAt(0);
    subscribe('session', 'beat', 'beat');
    subscribe('metro', 'ticks', 'tick');
    await runtime.session!.play();
    run(origin() + 4.05);
    // Two beats a second up to 2 s, then one a second: the timer ticks with them.
    expect(heard.filter(item => item.startsWith('beat'))).toEqual(['beat@0', 'beat@0.5', 'beat@1', 'beat@1.5', 'beat@2', 'beat@3', 'beat@4']);
    expect(heard.filter(item => item.startsWith('tick'))).toEqual(['tick@0', 'tick@0.5', 'tick@1', 'tick@1.5', 'tick@2', 'tick@3', 'tick@4']);
    expect(runtime.context!.capabilities.get((await import('../src/module')).MUSICAL_TIME)!.tempo().bpm).toBe(60);
    void parseMessage;
  });

  it('seeks and loops to bars counted through the map, as its bar events count them', async () => {
    const {runtime} = setup();
    // Two beats a bar at 120 up to 2 s (bars 1 and 2), then 60: bar 3 is at 2 s, bar 4 at 4 s, bar 5 at 6 s.
    await runtime.restore(parseModuleProject({schema: 'webmusic.module-project', version: 1, id: 'map', contexts: [{id: 'root'}],
      session: {positionSeconds: 0, rate: 1, tempo: {bpm: 120, beatsPerBar: 2, beatUnit: 4, changes: [{at: 2, bpm: 60}]}},
      modules: [{id: 'session', contextId: 'root', plugin: {id: SessionControl.type, version: '1.0.0'}, config: {}}]}));
    const control = runtime.getModule('session')!.ports!().find(item => item.id === 'command') as unknown as {receive(value: Message): void};
    // A bar is a word of three numbers, or two whole numbers: `4.1` alone is a number of seconds.
    control.receive(parseMessage('seek 4.1.0'));
    await Promise.resolve();
    expect(runtime.session!.position).toBeCloseTo(4, 3);
    control.receive(parseMessage('loop 3.1.0 5.1.0'));
    await Promise.resolve();
    expect(runtime.session!.snapshot.loop).toMatchObject({startSeconds: 2, endSeconds: 6});
    control.receive(parseMessage('seek 2 2'));
    await Promise.resolve();
    expect(runtime.session!.position).toBeCloseTo(1.5, 3);
  });

  it('plays a sequence in ticks on the map\'s quarters, through the change', async () => {
    const {runtime, run} = setup();
    await runtime.restore(parseModuleProject({schema: 'webmusic.module-project', version: 1, id: 'seq', contexts: [{id: 'root'}],
      session: {positionSeconds: 0, rate: 1, tempo: {bpm: 120, beatsPerBar: 4, beatUnit: 4, changes: [{at: 1, bpm: 60}]}},
      modules: [{id: 's', contextId: 'root', plugin: {id: 'webmusic.sequencer', version: '1.0.0'}, config: {
        sequence: createSequence({tracks: [{id: 'fx', kind: 'message', events: [0, 480, 960, 1440].map(time => ({time, value: `at ${time}`}))}]}),
      }}]}));
    const heard: string[] = [];
    let start: number | undefined;
    const origin = () => start ??= runtime.session!.clock.timeAt(0);
    (runtime.getModule('s')!.ports!().find(item => item.id === 'events') as unknown as {subscribe(listener: (value: Message) => void): () => void})
      .subscribe(value => heard.push(`${value.selector} ${value.atoms.map(atom => atom.value).join(' ')}@${Math.round((value.time! - origin()) * 1000) / 1000}`));
    await runtime.session!.play();
    run(origin() + 2.2);
    // Quarters at 0 and 0.5 s at 120, then 1 and 2 s at 60.
    expect(heard).toEqual(['fx at 0@0', 'fx at 480@0.5', 'fx at 960@1', 'fx at 1440@2']);
  });
});
