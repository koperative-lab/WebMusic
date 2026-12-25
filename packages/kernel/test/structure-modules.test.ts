import {afterEach, describe, expect, it} from 'vitest';
import {
  MUSICAL_TIME, ManualMessageClock, ModuleAudioEnvironment, ModuleProjectRuntime, NoteInputPort, NoteOutputPort, ParamHandle, ParamSurface, ProjectPluginRegistry,
  formatMessage, multichannelPlugin, parseMessage, parseModuleProject,
  type Message, type NoteEvent, type ProjectPluginFactory,
} from '../src/module';
import {toOsc} from '../src/message';
import {moduleRecord, portOf} from '../../../test/module-text';
import {createKernelPlugins} from './kernel-plugins';
import {FakeContext, FakeNode, FakeParam} from './processor-fakes';

class MusicContext extends FakeContext {
  createChannelSplitter(channels: number) { return Object.assign(new FakeNode(this, `split${channels}`), {numberOfOutputs: channels}); }
  createChannelMerger(channels: number) { return Object.assign(new FakeNode(this, `merge${channels}`), {numberOfInputs: channels}); }
}

const runtimes: ModuleProjectRuntime[] = [];
afterEach(() => { for (const runtime of runtimes.splice(0)) runtime.dispose(); });

function setup(extra: ProjectPluginFactory[] = []) {
  const audio = new MusicContext();
  audio.state = 'running';
  audio.currentTime = 0;
  const clock = new ManualMessageClock(0);
  const printed: string[] = [];
  const plugins = new ProjectPluginRegistry();
  for (const plugin of [...createKernelPlugins({clock: () => clock, print: (name, text) => printed.push(`${name}: ${text}`)}), ...extra]) plugins.register(plugin);
  const runtime = new ModuleProjectRuntime({audio: new ModuleAudioEnvironment({context: audio as unknown as BaseAudioContext}), plugins});
  runtimes.push(runtime);
  const port = <T>(id: string, name: string) => runtime.getModule(id)!.ports!().find(item => item.id === portOf(id, name)) as T;
  const send = (id: string, text: string, inlet = 'in0') => port<{receive(value: Message): void}>(id, inlet).receive(parseMessage(text));
  const advance = (seconds: number) => { audio.currentTime = seconds; clock.advance(seconds); };
  return {audio, runtime, printed, port, send, advance};
}

const object = (id: string, name: string, args = '', contextId = 'root', extra: object = {}) =>
  moduleRecord(id, `${name} ${args}`, undefined, extra as Record<string, unknown>, contextId);
const cord = (id: string, from: string, to: string, kind = 'message', fromPort = 'out0', toPort = 'in0') =>
  ({id, kind, from: {moduleId: from, port: portOf(from, fromPort)}, to: {moduleId: to, port: portOf(to, toPort)}});

describe('musical time in modules', () => {
  it('reports the transport and locks a metro to the beat while it plays', async () => {
    const {runtime, printed, send, advance} = setup();
    await runtime.restore(parseModuleProject({schema: 'webmusic.module-project', version: 1, id: 'm', contexts: [{id: 'root'}],
      session: {positionSeconds: 0, rate: 1, tempo: {bpm: 120, beatsPerBar: 4, beatUnit: 4}},
      modules: [object('t', 'transport'), object('beat', 'metro', '4n'), object('log', 'print')],
      connections: [cord('a', 't', 'log'), cord('b', 't', 'log', 'message', 'out1'), cord('c', 'beat', 'log')]}));
    send('t', 'bang');
    expect(printed).toEqual(['print: 120.', 'print: 1 1 0']);
    printed.length = 0;
    send('beat', '1');
    advance(1);
    expect(printed).toEqual([]);
    runtime.updateTempo({bpm: 60});
    expect(runtime.exportProject().session.tempo).toEqual({bpm: 60, beatsPerBar: 4, beatUnit: 4});
  });

  it('lets a module change the tempo through the musical time it is lent, and saves it (DEC-108)', async () => {
    const {runtime} = setup();
    await runtime.restore(parseModuleProject({schema: 'webmusic.module-project', version: 1, id: 'm', contexts: [{id: 'root'}],
      session: {positionSeconds: 0, rate: 1, tempo: {bpm: 120, beatsPerBar: 4, beatUnit: 4}}, modules: [object('t', 'transport')]}));
    const musical = runtime.context!.capabilities.get(MUSICAL_TIME)!;
    const heard: number[] = [];
    musical.subscribe(() => heard.push(musical.tempo().bpm));
    musical.setTempo!({bpm: 90, beatsPerBar: 3});
    // Its listeners are told, with the new tempo.
    expect([musical.tempo(), heard.at(-1)]).toEqual([{bpm: 90, beatsPerBar: 3, beatUnit: 4}, 90]);
    expect(runtime.exportProject().session.tempo).toEqual({bpm: 90, beatsPerBar: 3, beatUnit: 4});
    // A tempo a Session cannot hold changes nothing.
    expect(() => musical.setTempo!({bpm: 0})).toThrow();
    expect(musical.tempo().bpm).toBe(90);
  });

  it('opens a project whose session dial was saved at another tempo, and keeps the project\'s (DEC-187)', async () => {
    const {runtime} = setup();
    const project = (bpm: number, params?: Record<string, number>) => parseModuleProject({schema: 'webmusic.module-project', version: 1, id: 'm', contexts: [{id: 'root'}],
      session: {positionSeconds: 0, rate: 1, tempo: {bpm, beatsPerBar: 4, beatUnit: 4}}, modules: [{id: 's', contextId: 'root', plugin: {id: 'webmusic.session-control', version: '1.0.0'}, config: {}, ...(params ? {params} : {})}, object('t', 'transport')]});
    const dial = () => runtime.getModule('s')!.params!.get('tempo')!;
    await runtime.restore(project(120));
    // What an editor does that changes only the tempo: the dial's saved value is still the old one.
    await runtime.restore(project(96, {tempo: 120}));
    expect([runtime.exportProject().session.tempo!.bpm, dial().snapshot.baseValue]).toEqual([96, 96]);
    // Making the module again in place leaves the tempo too, and the dial still turns it.
    await runtime.update(parseModuleProject({...project(96, {tempo: 140}), session: runtime.exportProject().session}));
    expect([runtime.exportProject().session.tempo!.bpm, dial().snapshot.baseValue]).toEqual([96, 96]);
    dial().setBaseValue(80);
    expect(runtime.exportProject().session.tempo!.bpm).toBe(80);
  });
});

describe('note maker', () => {
  it('plays a note at the message time and releases it after the duration', async () => {
    const {runtime, port, advance} = setup();
    await runtime.restore(parseModuleProject({schema: 'webmusic.module-project', version: 1, id: 'n', contexts: [{id: 'root'}],
      modules: [object('make', 'makenote', '64 250')]}));
    const heard: NoteEvent[] = [];
    new NoteInputPort({accept: event => heard.push(event)}).connect(port<NoteOutputPort>('make', 'notes'));
    port<{receive(value: Message): void}>('make', 'in0').receive(parseMessage('60', 0.5));
    port<{receive(value: Message): void}>('make', 'in0').receive(parseMessage('62 0 100'));
    expect(heard.map(event => [event.gate, event.pitch.midi, event.time, event.velocity])).toEqual([['on', 60, 0.5, 64 / 127]]);
    advance(0.76);
    expect(heard.map(event => [event.gate, event.time])).toEqual([['on', 0.5], ['off', expect.closeTo(0.75, 6)]]);
    port<{receive(value: Message): void}>('make', 'in2').receive(parseMessage('8n'));
    port<{receive(value: Message): void}>('make', 'in0').receive(parseMessage('67 100', 1));
    advance(1.3);
    expect(heard.at(-1)).toMatchObject({gate: 'off', time: expect.closeTo(1.25, 6), pitch: {midi: 67}});
  });
});

describe('poly', () => {
  it('sends each note to one voice, steals the oldest, and broadcasts message inlets', async () => {
    const {runtime, port, printed} = setup();
    await runtime.restore(parseModuleProject({schema: 'webmusic.module-project', version: 1, id: 'p',
      contexts: [{id: 'root'}, {id: 'v1', parentId: 'root', ownerModuleId: 'poly'}, {id: 'v2', parentId: 'root', ownerModuleId: 'poly'}],
      modules: [
        {id: 'poly', contextId: 'root', plugin: {id: 'webmusic.poly', version: '1.0.0'}, config: {voices: 2, inlets: ['message'], outlets: ['message']}},
        object('log', 'print'),
        object('voice1', 'voice', '', 'v1'), object('in1', 'inlet', '0', 'v1'), object('out1', 'outlet', '0', 'v1'),
        object('voice2', 'voice', '', 'v2'), object('in2', 'inlet', '0', 'v2'), object('out2', 'outlet', '0', 'v2'),
      ],
      connections: [cord('a', 'in1', 'out1'), cord('b', 'in2', 'out2'), cord('c', 'poly', 'log')]}));
    const voices = [[] as string[], [] as string[]];
    ['voice1', 'voice2'].forEach((id, index) => new NoteInputPort({accept: event => voices[index]!.push(`${event.gate} ${event.pitch.midi}`)}).connect(port<NoteOutputPort>(id, 'notes')));
    const keys = new NoteOutputPort();
    port<NoteInputPort>('poly', 'notes').connect(keys);
    const note = (id: string, midi: number, gate: 'on' | 'off') => keys.emit({occurrenceId: id, sourceId: 'k', pitch: {midi}, velocity: 0.5, gate, axis: 'performance-seconds', time: 0, epoch: 0});
    note('a', 60, 'on'); note('b', 64, 'on'); note('c', 67, 'on');
    note('b', 64, 'off');
    expect(voices).toEqual([['on 60', 'cancel 60', 'on 67'], ['on 64', 'off 64']]);
    port<{receive(value: Message): void}>('poly', 'in0').receive(parseMessage('7'));
    expect(printed).toEqual(['print: 7', 'print: 7']);
  });
});

describe('multichannel', () => {
  it('runs one instance per channel between a splitter and a merger', async () => {
    const created: string[] = [];
    const gain: ProjectPluginFactory = {id: 'test.gain', version: '1', create: ({record, context}) => {
      created.push(record.id);
      const node = context.audio.prepare().createGain();
      return {module: {id: record.id}, ports: [], getInput: () => node, dispose: () => {}};
    }};
    const {runtime} = setup([multichannelPlugin(gain)]);
    await runtime.restore(parseModuleProject({schema: 'webmusic.module-project', version: 1, id: 'mc', contexts: [{id: 'root'}],
      modules: [{id: 'g', contextId: 'root', plugin: {id: 'test.mc.gain', version: '1'}, config: {channels: 3, config: {}}}]}));
    expect(created).toEqual(['g.0', 'g.1', 'g.2']);
    expect(runtime.snapshot().modules[0]!.ports.map(port => port.id)).toEqual(['input', 'output']);
  });
});

describe('the parameters of a multichannel module', () => {
  it('reach every channel with their value, automation and modulation', async () => {
    const drives = new Map<object, object[]>();
    const source = (context: FakeContext) => {
      const node = Object.assign(new FakeNode(context, 'source'), {offset: Object.assign(new FakeParam(0, 'a-rate'), {minValue: -1e9, maxValue: 1e9}), start() {}, stop() {}});
      const connect = node.connect.bind(node);
      node.connect = (target, output, input) => { drives.set(target, [...drives.get(target) ?? [], node]); return connect(target, output, input); };
      return node;
    };
    const gains: FakeParam[] = [];
    const gain: ProjectPluginFactory = {id: 'test.gain', version: '1', create: ({record, context}) => {
      const audio = context.audio.prepare(), node = audio.createGain();
      const handle = new ParamHandle({id: 'gain', unit: 'gain', range: {min: 0, max: 4}, defaultValue: 1, updateTiming: 'scheduled', modulation: 'audio-rate'});
      gains.push(node.gain as unknown as FakeParam);
      handle.bindAudioParam(audio, node.gain, {lazy: true});
      return {module: {id: record.id, params: new ParamSurface([handle])}, ports: [], getInput: () => node, dispose: () => handle.dispose()};
    }};
    const {audio, runtime} = setup([multichannelPlugin(gain)]);
    Object.assign(audio, {createConstantSource: () => source(audio)});
    await runtime.restore(parseModuleProject({schema: 'webmusic.module-project', version: 1, id: 'mc', contexts: [{id: 'root'}],
      modules: [{id: 'g', contextId: 'root', plugin: {id: 'test.mc.gain', version: '1'}, config: {channels: 3, config: {}}}]}));
    const handle = runtime.getModule('g')!.params!.get('gain')!;
    handle.setBaseValue(0.5);
    expect(gains.map(param => param.value)).toEqual([0.5, 0.5, 0.5]);
    handle.connectModulation({output: audio.createGain() as unknown as AudioNode, rate: 'a-rate', range: {min: -1, max: 1}}, {depth: 0.4});
    // One source carries the base with all that moves it, and drives each channel.
    const [first] = drives.get(gains[0]!)!;
    expect(gains.map(param => [param.value, drives.get(param)])).toEqual(gains.map(() => [0, [first]]));
    expect((first as {offset: FakeParam}).offset.value).toBe(0.5);
  });
});

describe('OSC messages', () => {
  it('turns address messages into OSC packets', () => {
    expect(toOsc(parseMessage('/synth/cutoff 0.5 3 saw'))).toEqual({address: '/synth/cutoff', args: [{type: 'f', value: 0.5}, {type: 'i', value: 3}, {type: 's', value: 'saw'}]});
    expect(toOsc(parseMessage('cutoff 1'))).toBeUndefined();
    expect(formatMessage(parseMessage('/a 1'))).toBe('/a 1');
  });
});

