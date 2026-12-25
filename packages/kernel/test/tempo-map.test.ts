// A tempo with a downbeat and changes (DEC-143, APPS-A10): positions, bars
// and grid lines through tempo and meter changes, and the beats a Session
// sends, a timer's ticks and a quantized message staying on them.
import {afterEach, describe, expect, it} from 'vitest';
import {MUSICAL_TIME, ManualMessageClock, ModuleAudioEnvironment, ModuleProjectRuntime, ProjectPluginRegistry, createMusicalTimeSource, nextTempoPlace, parseMessage, parseModuleProject, type Message, type NoteEvent} from '../src/module';
import {Quantizer, SessionControl} from '../src/message';
import {SessionTransport} from '../src/session';
import {TempoMap, barsBeatsTicksAt, createMusicalTempo, type TempoMapInit} from '../src/transport';
import {createSequence} from '../src/sequence';
import {createKernelPlugins} from './kernel-plugins';
import {FakeContext} from './processor-fakes';
import {endRigs, hundredths, sessionRig} from './session-rig';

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

  it('counts whole ticks, so the last of a beat is never a beat\'s worth of ticks', () => {
    const tempo = createMusicalTempo({bpm: 120});
    const plain = new TempoMap(tempo);
    // Half a tick before beat 2 is still tick 479 of beat 1, as the one-tempo count reads it.
    for (const seconds of [0.49975, 0.4999, 0.5, 1.99999, 2, 7.123]) expect(plain.barsBeatsTicksAt(seconds)).toEqual(barsBeatsTicksAt(seconds, tempo));
    expect(plain.barsBeatsTicksAt(0.49975)).toEqual({bar: 1, beat: 1, tick: 479});
    // Through a change and a meter in eighths: 3/8 from 2 s at 60, where a beat is 240 ticks.
    const map = new TempoMap(tempo, {changes: [{at: 2, bpm: 60, beatsPerBar: 3, beatUnit: 8}]});
    expect(map.barsBeatsTicksAt(2.4999)).toEqual({bar: 2, beat: 1, tick: 239});
    expect(map.barsBeatsTicksAt(2.5)).toEqual({bar: 2, beat: 2, tick: 0});
  });
});

describe('the Session\'s tempo parameter follows its tempo map', () => {
  afterEach(endRigs);
  const changes = [{at: 1, bpm: 60}, {at: 3, bpm: 90}];

  it.each(['ahead', 'due'] as const)('shows the tempo in force as playback comes to it, through a loop, a seek and a pause: a clock that calls %s', async clock => {
    const rig = await sessionRig({clock, tempo: {changes}});
    const tempo = rig.runtime.getModule('session')!.params!.get('tempo')!, seen: string[] = [];
    let last = tempo.snapshot.baseValue;
    tempo.subscribe(({baseValue}) => { if (baseValue !== last) seen.push(`${last = baseValue}@${hundredths(rig.now())}`); });
    /** What was shown since, each within the 50 ms that the clock is ahead. */
    const shown = (...expected: [number, number][]) => {
      expect(seen.map(item => Number(item.split('@')[0]))).toEqual(expected.map(([bpm]) => bpm));
      seen.splice(0).forEach((item, index) => expect(Math.abs(Number(item.split('@')[1]) - expected[index]![1]), item).toBeLessThanOrEqual(0.07));
    };
    await rig.play();
    await rig.run(4);
    shown([60, 1], [90, 3]);
    await rig.session.seek(0.5);
    await rig.run(4.1);
    shown([120, 4]);
    await rig.session.setLoop({startSeconds: 0, endSeconds: 2});
    await rig.session.seek(0);
    await rig.play();
    await rig.run(4.5);
    shown([60, 1], [120, 2], [60, 3], [120, 4]);
    await rig.session.pause();
    await rig.run(8);
    shown();
    expect(rig.errors).toEqual([]);
  });

  it('sets the first tempo and shows the one that is played, with the changes after it kept', async () => {
    const rig = await sessionRig({tempo: {changes: [{at: 1, bpm: 60}]}});
    const tempo = rig.runtime.getModule('session')!.params!.get('tempo')!;
    await rig.play();
    await rig.run(1.5);
    tempo.setBaseValue(100);
    await rig.step(0.005);
    expect(tempo.snapshot.baseValue).toBe(60);
    await rig.session.seek(0);
    expect(tempo.snapshot.baseValue).toBe(100);
  });

  it('schedules nothing for a tempo that stays as it is', () => {
    const at = (changes: TempoMapInit['changes'], loop = false) => nextTempoPlace({
      playing: () => true, position: () => 2, timeAt: position => position - 2, tempo: () => createMusicalTempo({bpm: 120}),
      map: () => new TempoMap(createMusicalTempo({bpm: 120}), {changes}),
      passes: () => [{iteration: 0, referenceStart: 0, positionStart: 2, referenceEnd: loop ? 1 : Infinity, positionEnd: loop ? 3 : Infinity, rate: 1},
        ...(loop ? [{iteration: 1, referenceStart: 1, positionStart: 1.5, referenceEnd: 2.5, positionEnd: 3, rate: 1}] : [])],
    }, 0);
    expect([at([]), at([{at: 1, bpm: 60}]), at([{at: 1, bpm: 60}], true)]).toEqual([undefined, undefined, undefined]);
    expect(at([{at: 2.5, bpm: 60}])).toMatchObject({position: 2.5, time: 0.5});
    expect(at([{at: 1.8, bpm: 60}], true)).toMatchObject({position: 1.5, time: 1, jump: true});
  });
});

describe('the Session\'s phase follows its tempo map (DEC-143)', () => {
  it('reads how far through the beat and the bar the Session is from the downbeat and in the meter in force', async () => {
    const session = new SessionTransport(() => 0, {driftCheckIntervalMs: 0});
    // Bar 1 begins at 0.25 s, two beats a bar at 120; from 2.25 s (bar 3) the tempo is 60 and a bar has three beats.
    const map = new TempoMap(createMusicalTempo({bpm: 120, beatsPerBar: 2}), {anchor: 0.25, changes: [{at: 2.25, bpm: 60, beatsPerBar: 3}]});
    const control = new SessionControl({session, clock: new ManualMessageClock(0), musicalTime: createMusicalTimeSource(session, () => map.tempo, undefined, () => map)});
    const at = async (position: number) => { await session.seek(position); const {beat, bar} = control.phase(); return [Math.round(beat * 1000) / 1000, Math.round(bar * 1000) / 1000]; };
    // On the downbeat both begin; before it neither has.
    expect(await at(0.25)).toEqual([0, 0]);
    expect(await at(0.1)).toEqual([0, 0]);
    // Half a beat into bar 1, then on its second beat.
    expect(await at(0.5)).toEqual([0.5, 0.25]);
    expect(await at(0.75)).toEqual([0, 0.5]);
    // After the change a beat is a second and a bar three of them: 3.75 s is half-way through the second beat of bar 3.
    expect(await at(2.25)).toEqual([0, 0]);
    expect(await at(3.75)).toEqual([0.5, 0.5]);
    control.dispose();
    session.dispose();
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
        {id: 'quantize', contextId: 'root', plugin: {id: Quantizer.type, version: '1.0.0'}, config: {grid: 'bar'}},
      ]}));
    const session = runtime.session!, heard: string[] = [];
    const port = <T>(module: string, id: string, direction = 'output') => runtime.getModule(module)!.ports!().find(item => item.id === id && item.direction === direction) as unknown as T;
    // Every time counts from where playback last began, and stands beside the position it is for.
    let start = 0, from = 0;
    const subscribe = (module: string, id: string, label: string) => port<{subscribe(listener: (value: Message) => void): () => void}>(module, id)
      .subscribe(value => heard.push(`${label}@${Math.round((value.time! - start + from) * 1000) / 1000}`));
    subscribe('session', 'beat', 'beat'); subscribe('metro', 'ticks', 'tick'); subscribe('quantize', 'message', 'go');
    const begun = () => { start = session.scheduling.snapshot.originTime; from = session.scheduling.snapshot.originPosition; };
    const give = (at: number) => port<{receive(value: Message): void}>('quantize', 'message', 'input').receive({...parseMessage('go'), time: start + at - from});
    const of = (label: string) => heard.filter(item => item.startsWith(label)).map(item => Number(item.split('@')[1]));
    await session.play();
    begun();
    run(start + 0.7);
    give(0.7);
    run(start + 4.05);
    // Two beats a second up to 2 s, then one a second: the timer ticks with them, and bar 2 begins at 1 s.
    expect(of('beat')).toEqual([0, 0.5, 1, 1.5, 2, 3, 4]);
    expect(of('tick')).toEqual([0, 0.5, 1, 1.5, 2, 3, 4]);
    expect(of('go')).toEqual([1]);
    expect(runtime.context!.capabilities.get(MUSICAL_TIME)!.tempo().bpm).toBe(60);

    // Back before the change: from there on, the same lines.
    heard.length = 0;
    await session.seek(1.2);
    begun();
    run(start + 0.5);
    give(1.7);
    run(start + 1.9);
    expect(of('beat')).toEqual([1.5, 2, 3]);
    expect(of('tick')).toEqual([1.5, 2, 3]);
    expect(of('go')).toEqual([2]);

    // From 3.1 s, a loop from 1.5 s to 4 s, with the change in it: beats at 1.5, 2 and 3 in each pass, two and a half seconds long.
    heard.length = 0;
    await session.setLoop({startSeconds: 1.5, endSeconds: 4});
    // The bar after bar 3 begins at 4 s, where the loop ends: the next bar line of the loop is bar 3 again, at 2 s.
    give(3.2);
    run(start + 8.2);
    const passes = [4, 4.5, 5.5, 6.5, 7, 8, 9];
    expect(of('beat')).toEqual(passes);
    expect(of('tick')).toEqual(passes);
    expect(of('go')).toEqual([4.5]);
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

  it('holds a note in ticks through the change, and gives a note that begins on it its length', async () => {
    const {runtime, run} = setup();
    // 120 up to 1 s, then 60. A note from tick 480 for two quarters is held through the change; one begins on it.
    await runtime.restore(parseModuleProject({schema: 'webmusic.module-project', version: 1, id: 'held', contexts: [{id: 'root'}],
      session: {positionSeconds: 0, rate: 1, tempo: {bpm: 120, beatsPerBar: 4, beatUnit: 4, changes: [{at: 1, bpm: 60}]}},
      modules: [{id: 's', contextId: 'root', plugin: {id: 'webmusic.sequencer', version: '1.0.0'}, config: {
        sequence: createSequence({tracks: [{id: 'notes', kind: 'note', events: [
          {time: 480, duration: 960, value: {pitch: 60}}, {time: 960, duration: 240, value: {pitch: 64}}, {time: 1440, duration: 240, value: {pitch: 67}},
        ]}]}),
      }}]}));
    const heard: string[] = [];
    let start: number | undefined;
    const origin = () => start ??= runtime.session!.clock.timeAt(0);
    (runtime.getModule('s')!.ports!().find(item => item.id === 'notes') as unknown as {subscribe(listener: (value: NoteEvent) => void): () => void})
      .subscribe(event => heard.push(`${event.gate} ${event.pitch.midi}@${Math.round((event.time - origin()) * 1000) / 1000}`));
    await runtime.session!.play();
    run(origin() + 2.6);
    // Quarters at 0.5 s at 120, then 1 and 2 s at 60: the held note ends at 2 s, and half a quarter at 60 is half a second.
    expect(heard).toEqual(['on 60@0.5', 'on 64@1', 'off 64@1.5', 'off 60@2', 'on 67@2', 'off 67@2.5']);
  });
});
