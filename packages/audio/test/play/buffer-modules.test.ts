import {afterEach, describe, expect, it, vi} from 'vitest';
import {ManualMessageClock, ModuleAudioEnvironment, ModuleProjectRuntime, ProjectPluginRegistry, parseMessage, parseModuleProject, type Message} from '@webmusic/kernel/module';
import {ModuleContext, moduleControlOf} from '@webmusic/kernel/module';
import {createMessagePlugins} from '@webmusic/kernel/message';
import {createAudioClip} from '../../src/core';
import {BufferModule, BufferPlayer, MicrophoneInput, createBufferPlugins, sharedBuffersFor} from '../../src/play/headless/buffers';
import {clipFromAudioBuffer} from '../../src/io';
import {moduleRecord, portOf} from '../../../../test/module-text';

class Node {
  readonly connections = new Set<Node>();
  gain = {value: 1, setValueAtTime: vi.fn(), cancelScheduledValues: vi.fn(), linearRampToValueAtTime: vi.fn(), setTargetAtTime: vi.fn()};
  playbackRate = {value: 1, setValueAtTime: vi.fn()};
  buffer?: unknown; loop = false; loopStart = 0; loopEnd = 0;
  onended: (() => void) | null = null;
  onaudioprocess: ((event: {inputBuffer: FakeBuffer}) => void) | null = null;
  start = vi.fn(); stop = vi.fn();
  constructor(readonly context: Context, readonly kind: string) {}
  connect(destination: Node): Node { this.connections.add(destination); return destination; }
  disconnect(destination?: Node): void { if (destination) this.connections.delete(destination); else this.connections.clear(); }
}
class FakeBuffer {
  readonly channels: Float32Array[];
  constructor(readonly numberOfChannels: number, readonly length: number, readonly sampleRate: number) { this.channels = Array.from({length: numberOfChannels}, () => new Float32Array(length)); }
  get duration() { return this.length / this.sampleRate; }
  getChannelData(channel: number) { return this.channels[channel]!; }
  copyToChannel(source: Float32Array, channel: number, offset = 0) { this.channels[channel]!.set(source, offset); }
}
class Context extends EventTarget {
  currentTime = 0; state = 'running'; sampleRate = 100;
  destination = new Node(this, 'destination');
  nodes: Node[] = [];
  resume = async () => {};
  createGain() { return this.node('gain'); }
  createBufferSource() { return this.node('source'); }
  createScriptProcessor() { return this.node('processor'); }
  createBuffer(channels: number, length: number, rate: number) { return new FakeBuffer(channels, length, rate); }
  node(kind: string) { const node = new Node(this, kind); this.nodes.push(node); return node; }
}

const runtimes: ModuleProjectRuntime[] = [];
afterEach(() => { for (const runtime of runtimes.splice(0)) runtime.dispose(); vi.useRealTimers(); });

function setup(audio = new Context()) {
  const clock = new ManualMessageClock(0);
  const printed: string[] = [];
  const plugins = new ProjectPluginRegistry();
  for (const plugin of [...createMessagePlugins({clock: () => clock, print: (_name, text) => printed.push(text)}), ...createBufferPlugins()]) plugins.register(plugin);
  const source = createAudioClip({sampleRate: 100, channelData: [Float32Array.from({length: 200}, (_, i) => i / 200)]});
  const runtime = new ModuleProjectRuntime({audio: new ModuleAudioEnvironment({context: audio as unknown as BaseAudioContext}), plugins, resolveAsset: async () => source});
  runtimes.push(runtime);
  // A module that waits until it is told how its loading ends.
  let end!: (failed?: Error) => void;
  plugins.register({id: 'slow', version: '1', create: ({record}) => new Promise((resolve, reject) => { end = failed => failed ? reject(failed) : resolve({module: {id: record.id}, dispose() {}}); })});
  const send = (id: string, text: string, time?: number) => (runtime.getModule(id)!.ports!().find(port => port.id === portOf(id, 'in0')) as unknown as {receive(value: Message): void}).receive(parseMessage(text, time));
  return {audio, runtime, printed, send, end: (failed?: Error) => end(failed)};
}
const object = (id: string, name: string, args: string, extra: object = {}) => ({...moduleRecord(id, `${name} ${args}`), ...extra});
const cord = (id: string, from: string, to: string) => ({id, kind: 'message', from: {moduleId: from, port: portOf(from, 'out0')}, to: {moduleId: to, port: portOf(to, 'in0')}});

const lasting = (duration: number) => ({duration}) as AudioBuffer;

describe('shared buffers', () => {
  it('tell a buffer recorded or written apart from one made from a declaration (DEC-146)', () => {
    const store = sharedBuffersFor({} as BaseAudioContext);
    const owner = {};
    const made = store.claim('loop', owner, 'key', () => ({duration: 1}) as AudioBuffer);
    expect([store.edited('loop'), store.edited('none')]).toEqual([false, false]);
    store.claim('loop', {}, 'key', () => { throw new Error('A rebuild keeps the samples.'); });
    expect(store.edited('loop')).toBe(false);
    store.set('loop', made);
    expect(store.edited('loop')).toBe(true);
    // Written with no module that made it: a take.
    store.set('take', {duration: 2} as AudioBuffer);
    expect(store.edited('take')).toBe(true);
  });

  it('forget a take no module declares, and leave a declared buffer to its module (DEC-146)', () => {
    const store = sharedBuffersFor({} as BaseAudioContext);
    const owner = {};
    store.claim('loop', owner, 'key', () => ({duration: 1}) as AudioBuffer);
    store.set('loop', {duration: 3} as AudioBuffer);
    store.set('take', {duration: 2} as AudioBuffer);
    let told = 0;
    store.subscribe('take', () => { told++; });
    // A recording into a declared buffer stays while its module does; the take goes, and whoever shows it is told.
    expect([store.forget('loop'), store.forget('take'), store.forget('none')]).toEqual([false, true, false]);
    expect([store.names(), store.get('take'), store.edited('take'), told]).toEqual([['loop'], undefined, false, 1]);
    store.release('loop', owner);
    expect(store.names()).toEqual([]);
  });

  it('hold again what a module covered once that module goes: the samples of another, and a host\'s own', () => {
    const store = sharedBuffersFor({} as BaseAudioContext), own = lasting(1), told: (number | undefined)[] = [];
    store.set('loop', own);
    const revision = store.revision('loop');
    store.subscribe('loop', () => told.push(store.get('loop')?.duration));
    for (const order of [[0, 1], [1, 0]]) {
      const modules = [{}, {}];
      store.claim('loop', modules[0]!, 'two seconds', () => lasting(2));
      store.claim('loop', modules[1]!, 'three seconds', () => lasting(3));
      expect([store.declared('loop'), store.edited('loop')]).toEqual([true, false]);
      for (const index of order) store.release('loop', modules[index]!);
      expect([store.get('loop'), store.revision('loop'), store.declared('loop')]).toEqual([own, revision, false]);
    }
    // One that goes from below another changes nothing.
    expect(told).toEqual([2, 3, 1, 2, 3, 2, 1]);
    store.set('loop', lasting(4));
    expect(store.revision('loop')).toBe(revision + 5);
  });

  it('give a host its own samples back, and not what was recorded into the buffer that covered them', () => {
    const store = sharedBuffersFor({} as BaseAudioContext), own = lasting(1), over: ((owner: object) => void)[] = [
      owner => { store.claim('loop', owner, 'two seconds', () => lasting(2)); },
      owner => { store.cover('loop', owner, lasting(2)); },
    ];
    store.set('loop', own);
    for (const put of over) {
      const owner = {};
      put(owner);
      store.set('loop', lasting(5));
      store.release('loop', owner);
      expect(store.get('loop')).toBe(own);
    }
  });

  it('keep a recording for another module that still declares its name, however that was made', () => {
    const store = sharedBuffersFor({} as BaseAudioContext), first = {}, second = {};
    store.claim('loop', first, 'two seconds', () => lasting(2));
    store.claim('loop', second, 'three seconds', () => lasting(3));
    store.set('loop', lasting(5));
    store.release('loop', second);
    expect([store.get('loop')?.duration, store.edited('loop'), store.madeAs('loop', 'two seconds')]).toEqual([5, true, true]);
    store.release('loop', first);
    expect(store.names()).toEqual([]);
  });

  it('keep what was recorded over a take for the module that declares the name beneath it', () => {
    const store = sharedBuffersFor({} as BaseAudioContext), module = {}, app = {};
    for (const recorded of [false, true]) {
      store.claim('loop', module, 'two seconds', () => lasting(2));
      store.cover('loop', app, lasting(3));
      if (recorded) store.set('loop', lasting(5));
      expect(store.edited('loop')).toBe(true);
      store.release('loop', app);
      expect([store.get('loop')?.duration, store.edited('loop'), store.declared('loop')]).toEqual([recorded ? 5 : 2, recorded, true]);
      store.release('loop', module);
    }
  });

  it('hold a take over what is there until it is let go, by whoever put it there or as one no module declares (DEC-146)', () => {
    const store = sharedBuffersFor({} as BaseAudioContext), own = lasting(1), module = {}, app = {};
    store.set('loop', own);
    store.cover('loop', app, lasting(2));
    expect([store.get('loop')?.duration, store.edited('loop'), store.declared('loop')]).toEqual([2, true, false]);
    // A module makes samples of its own over it, and the take can go from below those.
    store.claim('loop', module, 'three seconds', () => lasting(3));
    store.release('loop', app);
    expect([store.get('loop')?.duration, store.forget('loop')]).toEqual([3, false]);
    store.release('loop', module);
    expect(store.get('loop')).toBe(own);
    store.cover('loop', app, lasting(4));
    expect([store.forget('loop'), store.get('loop')]).toEqual([true, own]);
    // Over a module's samples as well, which are not what the name holds until the take has gone.
    store.claim('loop', module, 'three seconds', () => lasting(3));
    store.cover('loop', app, lasting(4));
    expect([store.get('loop')?.duration, store.declared('loop')]).toEqual([4, false]);
    store.release('loop', app);
    expect([store.get('loop')?.duration, store.declared('loop')]).toEqual([3, true]);
  });

  it.each([['made empty', {}], ['loaded from its asset', {assets: {source: 'a'}}]])('let go of a name at once with a project that is given up, for a buffer %s', async (_how, extra) => {
    const context = new Context() as unknown as BaseAudioContext, store = sharedBuffersFor(context), plugins = new ProjectPluginRegistry();
    for (const plugin of createBufferPlugins()) plugins.register(plugin);
    const runtime = new ModuleProjectRuntime({audio: new ModuleAudioEnvironment({context}), plugins, resolveAsset: async () => createAudioClip({sampleRate: 100, channelData: [new Float32Array(200)]})});
    runtimes.push(runtime);
    const project = parseModuleProject({schema: 'webmusic.module-project', version: 1, id: 'b', contexts: [{id: 'root'}], assets: [{id: 'a', uri: 'Arabesque%20No.1.wav'}], modules: [object('buf', 'buffer', 'loop', extra)]});
    let changes = 0, turn = 0;
    store.subscribe('loop', () => { changes++; });
    for (let committed = false; !committed; turn++) {
      const restored = runtime.restore(project);
      for (let passed = 0; passed < turn; passed++) await undefined;
      runtime.cancelRestore();
      const names = store.names(), before = changes;
      committed = (await restored).status === 'committed';
      await new Promise(resolve => setTimeout(resolve, 0));
      // Whoever gave it up may have put something of its own there by now.
      expect([turn, names, changes - before]).toEqual([turn, committed ? ['loop'] : [], 0]);
    }
    expect(turn).toBeGreaterThan(3);
  });

  it('loads a named buffer from its asset and shares it with a player', async () => {
    const {audio, runtime, printed, send} = setup();
    await runtime.restore(parseModuleProject({schema: 'webmusic.module-project', version: 1, id: 'b', contexts: [{id: 'root'}],
      assets: [{id: 'a', uri: 'Arabesque%20No.1.wav'}],
      modules: [object('buf', 'buffer', 'loop', {assets: {source: 'a'}}), object('play', 'groove', 'loop'), object('log', 'print', '')],
      connections: [cord('c', 'buf', 'log')]}));
    const store = sharedBuffersFor(audio as unknown as BaseAudioContext);
    expect(store.get('loop')?.duration).toBe(2);
    send('buf', 'bang');
    expect(printed).toEqual(['loop 2. 1']);
    send('play', 'loop 0.5 1.5');
    send('play', 'bang', 0.25);
    const source = audio.nodes.find(node => node.kind === 'source')!;
    expect(source.start).toHaveBeenCalledWith(0.25, 0.5);
    expect([source.loop, source.loopStart, source.loopEnd]).toEqual([true, 0.5, 1.5]);
    send('play', 'stop', 1);
    expect(source.stop).toHaveBeenCalledWith(1);
    expect(clipFromAudioBuffer(store.get('loop')!).duration).toBe(2);
    runtime.dispose();
    expect(store.get('loop')).toBeUndefined();
  });

  it('records its input into the buffer and bangs', async () => {
    const {audio, runtime, printed, send} = setup();
    await runtime.restore(parseModuleProject({schema: 'webmusic.module-project', version: 1, id: 'r', contexts: [{id: 'root'}],
      modules: [object('buf', 'buffer', 'take 0.5'), object('rec', 'record', 'take'), object('log', 'print', '')],
      connections: [cord('c', 'rec', 'log')]}));
    const store = sharedBuffersFor(audio as unknown as BaseAudioContext);
    expect(store.get('take')?.length).toBe(50);
    const changed = vi.fn();
    store.subscribe('take', changed);
    send('rec', 'start');
    const processor = audio.nodes.find(node => node.kind === 'processor')!;
    const chunk = new FakeBuffer(1, 4, 100); chunk.channels[0]!.set([1, 2, 3, 4]);
    processor.onaudioprocess!({inputBuffer: chunk});
    processor.onaudioprocess!({inputBuffer: chunk});
    send('rec', 'stop');
    expect(Array.from(store.get('take')!.getChannelData(1))).toEqual([1, 2, 3, 4, 1, 2, 3, 4]);
    expect(changed).toHaveBeenCalledTimes(1);
    expect(printed).toEqual(['bang']);
  });

  it('refuses an unnamed buffer', async () => {
    const {runtime} = setup();
    await runtime.restore(parseModuleProject({schema: 'webmusic.module-project', version: 1, id: 'u', contexts: [{id: 'root'}], modules: [object('buf', 'buffer', '')]}));
    expect(runtime.snapshot().modules[0]!.status).not.toBe('ready');
  });
});

describe('renderAudioDocument', () => {
  it('renders an edited clip back to samples', async () => {
    const {createAudioClipEditor} = await import('../../src/view/headless');
    const {renderAudioDocument} = await import('../../src/play/api');
    const editor = createAudioClipEditor(createAudioClip({sampleRate: 8000, channelData: [Float32Array.from({length: 8}, (_, i) => i)]}));
    editor.execute({version: 1, documentId: editor.getSnapshot().documentId, expectedRevision: 0, label: 'Trim', operations: [{type: 'trim', startFrame: 2, endFrame: 6}]});
    const clip = await renderAudioDocument(editor);
    expect([clip.sampleRate, Array.from(clip.channelData(0)!)]).toEqual([8000, [2, 3, 4, 5]]);
    editor.dispose();
  });
});

describe('buffer ownership', () => {
  it('keeps recorded samples across a rebuild with the same buffer, and releases with its owner', async () => {
    const {audio, runtime} = setup();
    const project = (args: string) => parseModuleProject({schema: 'webmusic.module-project', version: 1, id: 'k', contexts: [{id: 'root'}], modules: [object('buf', 'buffer', args)]});
    await runtime.restore(project('keep 0.5'));
    const store = sharedBuffersFor(audio as unknown as BaseAudioContext);
    const take = audio.createBuffer(2, 7, 100) as unknown as AudioBuffer;
    store.set('keep', take);
    await runtime.restore(project('keep 0.5'));
    expect(store.get('keep')).toBe(take);
    await runtime.restore(project('keep 2'));
    expect(store.get('keep')?.length).toBe(200);
    runtime.dispose();
    expect(store.get('keep')).toBeUndefined();
  });
});

describe('overlapping rebuilds', () => {
  it('keeps a buffer when a pending rebuild is cancelled', async () => {
    const {audio, runtime} = setup();
    const project = (extra: object[] = []) => parseModuleProject({schema: 'webmusic.module-project', version: 1, id: 'o', contexts: [{id: 'root'}],
      assets: [{id: 'a', uri: 'Arabesque%20No.1.wav'}], modules: [object('buf', 'buffer', 'keep 0.5'), ...extra]});
    await runtime.restore(project());
    const store = sharedBuffersFor(audio as unknown as BaseAudioContext);
    const kept = store.get('keep');
    // The candidate claims `keep`, then waits for its asset and is cancelled.
    const pending = runtime.restore(project([object('wav', 'buffer', 'other', {assets: {source: 'a'}})]));
    await Promise.resolve();
    runtime.cancelRestore();
    expect((await pending).status).toBe('cancelled');
    expect(store.get('keep')).toBe(kept);
  });
});

describe('a buffer an edit declares anew', () => {
  it('leaves the samples of its name to what plays until the edit is there, and for good when it fails', async () => {
    const {audio, runtime, end} = setup();
    const project = (args: string, modules: object[] = []) => parseModuleProject({schema: 'webmusic.module-project', version: 1, id: 'k', contexts: [{id: 'root'}], modules: [object('buf', 'buffer', args), ...modules]});
    const slow = {id: 'slow', contextId: 'root', plugin: {id: 'slow', version: '1'}, config: {}};
    const store = sharedBuffersFor(audio as unknown as BaseAudioContext);
    await runtime.restore(project('keep 0.5'));
    const take = audio.createBuffer(2, 7, 100) as unknown as AudioBuffer;
    store.set('keep', take);
    // The edit that is on its way, and another project that is opened in its place.
    for (const change of [() => runtime.update(project('keep 2', [slow])), () => runtime.restore(project('keep 2', [slow]))]) {
      const changed = change();
      await new Promise(resolve => setTimeout(resolve, 0));
      expect(store.get('keep')).toBe(take);
      end(new Error('No such file.'));
      await expect(changed).rejects.toThrow('No such file.');
      expect([store.get('keep') === take, store.edited('keep')]).toEqual([true, true]);
    }
    const changed = runtime.update(project('keep 2', [slow]));
    await new Promise(resolve => setTimeout(resolve, 0));
    end();
    await changed;
    expect([store.get('keep')?.length, store.edited('keep')]).toEqual([200, false]);
  });
});

describe('a module that plays a buffer as its project starts', () => {
  // The buffers are listed last, so what plays them acts before they do.
  const project = (buffers: readonly string[], tag = '') => parseModuleProject({schema: 'webmusic.module-project', version: 1, id: 'k', contexts: [{id: 'root'}],
    modules: [object('load', 'loadbang', '', {config: {tag}}), object('play', 'groove', 'take'), ...buffers.map((args, index) => object(`buf${index}`, 'buffer', args))], connections: [cord('c', 'load', 'play')]});
  const played = (audio: Context) => audio.nodes.filter(({kind}) => kind === 'source').map(({buffer}) => (buffer as FakeBuffer).length);

  it.each(['restore', 'update'] as const)('plays the samples of that project where the one before had others under the name (%s)', async way => {
    const {audio, runtime} = setup(), store = sharedBuffersFor(audio as unknown as BaseAudioContext);
    await runtime.restore(project(['take 0.5']));
    const held: (number | undefined)[] = [];
    store.subscribe('take', () => held.push(store.get('take')?.length));
    await runtime[way](project(['take 2'], 'again'));
    expect(played(audio)).toEqual([50, 200]);
    // Who shows the buffer hears of one change, and never of a name that holds nothing.
    expect(held).toEqual([200]);
    runtime.dispose();
    expect(store.names()).toEqual([]);
  });

  it.each(['restore', 'update'] as const)('plays them where the one before was still recording under the name (%s)', async way => {
    const {audio, runtime, send} = setup(), store = sharedBuffersFor(audio as unknown as BaseAudioContext);
    const recording = (buffer: string) => parseModuleProject({schema: 'webmusic.module-project', version: 1, id: 'k', contexts: [{id: 'root'}],
      modules: [object('buf0', 'buffer', buffer), object('rec', 'record', 'take')]});
    const record = () => {
      send('rec', 'start');
      audio.nodes.filter(({kind}) => kind === 'processor').at(-1)!.onaudioprocess!({inputBuffer: new FakeBuffer(1, 4, 100)});
    };
    await runtime.restore(recording('take 0.5'));
    record();
    await runtime[way](project(['take 2'], 'again'));
    expect(played(audio)).toEqual([200]);
    expect([store.get('take')?.length, store.edited('take')]).toEqual([200, false]);
    // Taken out of a graph that keeps the buffer, it leaves there what it has recorded.
    await runtime.restore(recording('take 2'));
    record();
    await runtime.update(project(['take 2']));
    expect([store.get('take')?.length, store.edited('take')]).toEqual([4, true]);
  });

  it('plays them also where another project of the page goes on having the name', async () => {
    const one = setup(), other = setup(one.audio);
    await one.runtime.restore(project(['take 0.5']));
    await other.runtime.restore(project(['take 2']));
    expect(played(one.audio)).toEqual([50, 200]);
  });

  it.each(['restore', 'update'] as const)('plays the last of two that declare one name, whatever the name held before (%s)', async way => {
    for (const before of ['take 0.5', 'take 1', 'take 2']) {
      const {audio, runtime} = setup();
      await runtime.restore(project([before]));
      await runtime[way](project(['take 0.5', 'take 2'], 'again'));
      expect(played(audio).at(-1), before).toBe(200);
      expect(sharedBuffersFor(audio as unknown as BaseAudioContext).get('take')?.length, before).toBe(200);
    }
  });
});

describe('buffer classes without a project runtime (FORM-A2)', () => {
  it('a buffer and its player are constructed with typed options and share samples by name', () => {
    const audio = new Context();
    const context = new ModuleContext({id: 'root', audio: new ModuleAudioEnvironment({context: audio as unknown as BaseAudioContext})});
    const buffer = new BufferModule({name: 'loop', seconds: 0.5, context});
    const player = new BufferPlayer({name: 'loop', context, id: 'play'});
    expect(buffer.buffer?.length).toBe(50);
    expect(moduleControlOf(buffer)!.snapshot()).toMatchObject({name: 'loop', seconds: 0.5, channels: 2});
    const seen = vi.fn();
    buffer.watch(seen);
    buffer.resize(2);
    expect(seen).toHaveBeenCalledTimes(1);
    player.setLoop(0.5, 1.5);
    player.play(undefined, 0.25);
    const source = audio.nodes.find(node => node.kind === 'source')!;
    expect(source.start).toHaveBeenCalledWith(0.25, 0.5);
    expect(player.describePorts().map(port => `${port.kind}/${port.direction}/${port.id}`)).toEqual(['message/input/control', 'audio/output/output', 'message/output/done']);
    expect(buffer.exportOptions()).toEqual({name: 'loop', seconds: 0.5});
    expect(player.exportOptions()).toEqual({name: 'loop'});
    player.dispose(); player.dispose();
    buffer.dispose(); buffer.dispose();
    expect(sharedBuffersFor(audio as unknown as BaseAudioContext).get('loop')).toBeUndefined();
    expect(() => new BufferModule({name: '', context})).toThrow(/needs the name of its buffer/);
  });

  it('a buffer is an hour long at most, declared so or resized, and a longer recording is cleared at its own length', () => {
    const audio = new Context(), errors: unknown[] = [];
    // A second is one sample here: an hour is short, and a million million seconds is what no browser gives.
    audio.sampleRate = 1;
    const make = audio.createBuffer.bind(audio);
    audio.createBuffer = (channels, length, rate) => { if (length > 1e9) throw new DOMException('createBuffer failed', 'NotSupportedError'); return make(channels, length, rate); };
    const context = new ModuleContext({id: 'root', audio: new ModuleAudioEnvironment({context: audio as unknown as BaseAudioContext})});
    const buffer = new BufferModule({name: 'long', seconds: 1e12, context, onError: error => errors.push(error)});
    expect([buffer.seconds, buffer.buffer!.duration, buffer.exportOptions()]).toEqual([3600, 3600, {name: 'long', seconds: 3600}]);
    buffer.inputs.control.receive(parseMessage('size 20'));
    expect(buffer.buffer!.duration).toBe(20);
    buffer.inputs.control.receive(parseMessage('size 1000000000000'));
    expect([buffer.buffer!.duration, errors]).toEqual([3600, []]);
    sharedBuffersFor(audio as unknown as BaseAudioContext).set('long', make(2, 5000, 1) as unknown as AudioBuffer);
    buffer.clear();
    expect(buffer.buffer!.duration).toBe(5000);
    buffer.dispose();
  });
});

describe('the microphone of a project', () => {
  /** A context that can take a stream, and a browser that gives one when told to, or refuses. */
  function microphone() {
    const audio = new Context() as Context & {createMediaStreamSource(stream: unknown): Node};
    const sources: Node[] = [];
    audio.createMediaStreamSource = () => { const node = audio.node('microphone'); sources.push(node); return node; };
    const track = () => Object.assign(new EventTarget(), {stop: vi.fn(), readyState: 'live'});
    const streams: {tracks: ReturnType<typeof track>[]}[] = [];
    /** The device of the stream given last is unplugged. */
    const end = (told = true) => { const last = streams.at(-1)!.tracks[0]!; last.readyState = 'ended'; if (told) last.dispatchEvent(new Event('ended')); };
    const answers: {give(): void; refuse(message: string): void}[] = [];
    const getUserMedia = vi.fn(() => new Promise((resolve, reject) => {
      answers.push({
        give: () => { const tracks = [track()]; streams.push({tracks}); resolve({getTracks: () => tracks}); },
        refuse: message => reject(new Error(message)),
      });
    }));
    vi.stubGlobal('navigator', {mediaDevices: {getUserMedia}});
    const context = new ModuleContext({id: 'scope', audio: new ModuleAudioEnvironment({context: audio as unknown as BaseAudioContext})});
    return {audio, sources, streams, answers, getUserMedia, context, end, stopped: () => streams.map(({tracks}) => tracks[0]!.stop.mock.calls.length)};
  }
  const project = parseModuleProject({schema: 'webmusic.module-project', version: 1, id: 'm', contexts: [{id: 'root'}],
    modules: [{id: 'mic', contextId: 'root', plugin: {id: 'webmusic.microphone', version: '1.0.0'}, config: {}}, object('log', 'print', '')], connections: []});
  const restore = async (audio: Context, ...options: unknown[]) => {
    const plugins = new ProjectPluginRegistry();
    for (const plugin of [...createMessagePlugins(), ...(createBufferPlugins as (...all: unknown[]) => ReturnType<typeof createBufferPlugins>)({}, ...options)]) plugins.register(plugin);
    const runtime = new ModuleProjectRuntime({audio: new ModuleAudioEnvironment({context: audio as unknown as BaseAudioContext}), plugins});
    runtimes.push(runtime);
    await runtime.restore(project);
    return {runtime, unresolved: () => runtime.snapshot().unresolved.map(item => [item.id, item.reason])};
  };
  afterEach(() => { vi.unstubAllGlobals(); });

  it('is not asked for as the project is restored: a host that does not say what opens it is told so', async () => {
    const {audio, getUserMedia} = microphone();
    const {runtime, unresolved} = await restore(audio);
    expect(getUserMedia).not.toHaveBeenCalled();
    expect(unresolved()).toEqual([['mic', expect.stringMatching(/its host does not say what opens it/)]]);
    expect(runtime.getModule('log')).toBeDefined();
  });

  it('is given to the host closed, which opens it when it will, without holding the project', async () => {
    const {audio, sources, answers, getUserMedia} = microphone();
    const given: MicrophoneInput[] = [];
    const {runtime, unresolved} = await restore(audio, {microphone: (input: MicrophoneInput) => { given.push(input); }});
    expect([given.map(input => [input.id, input.open]), unresolved()]).toEqual([[['mic', false]], []]);
    expect(getUserMedia).not.toHaveBeenCalled();
    const opened = given[0]!.connect();
    answers[0]!.give();
    await opened;
    expect([given[0]!.open, sources.length]).toEqual([true, 1]);
    // The module the graph holds is the one the host opened: the stream reaches its output.
    expect(sources[0]!.connections.has((runtime.getModule('mic')!.getPort!('output') as unknown as {node: Node}).node)).toBe(true);
  });

  it('is waited for when the host returns its opening, and a refusal leaves the module unresolved with the reason', async () => {
    const {audio, answers, getUserMedia} = microphone();
    const open = {microphone: (input: MicrophoneInput) => input.connect()};
    const pending = restore(audio, open);
    await vi.waitFor(() => expect(getUserMedia).toHaveBeenCalledTimes(1));
    answers[0]!.refuse('Permission denied');
    const {runtime, unresolved} = await pending;
    expect(unresolved()).toEqual([['mic', 'The microphone is unavailable: Permission denied']]);
    expect(runtime.getModule('log')).toBeDefined();
    const again = restore(audio, open);
    await vi.waitFor(() => expect(getUserMedia).toHaveBeenCalledTimes(2));
    answers[1]!.give();
    expect((await again).unresolved()).toEqual([]);
  });

  it('is heard through a new node once its context runs again: what a pause held back would make the old one late', async () => {
    const {audio, context, sources, answers, getUserMedia} = microphone();
    const input = new MicrophoneInput({context});
    const opened = input.connect();
    answers[0]!.give();
    await opened;
    const output = (input.getPort('output') as unknown as {node: Node}).node;
    const turn = (state: string) => { audio.state = state; audio.dispatchEvent(new Event('statechange')); return sources.map(node => node.connections.has(output)); };
    expect(turn('suspended')).toEqual([true]);
    expect(turn('running')).toEqual([false, true]);
    expect([getUserMedia.mock.calls.length, input.open]).toEqual([1, true]);
    input.dispose();
    expect(turn('running')).toEqual([false, false]);
  });

  it('is asked for once however often it is told to connect, and let go with its module', async () => {
    const {context, sources, answers, getUserMedia, stopped} = microphone();
    const input = new MicrophoneInput({context});
    const both = Promise.all([input.connect(), input.connect()]);
    answers[0]!.give();
    await both;
    expect([getUserMedia.mock.calls.length, sources.length, input.open]).toEqual([1, 1, true]);
    input.dispose();
    expect(stopped()).toEqual([1]);
  });

  it('stays open for one module when another that waited for it goes', async () => {
    const {context, answers, getUserMedia, stopped} = microphone();
    const first = new MicrophoneInput({context, id: 'first'}), second = new MicrophoneInput({context, id: 'second'});
    const both = Promise.all([first.connect(), second.connect()]);
    first.dispose();
    answers[0]!.give();
    await both;
    expect([getUserMedia.mock.calls.length, first.open, second.open, stopped()]).toEqual([1, false, true, [0]]);
    second.dispose();
    expect(stopped()).toEqual([1]);
  });

  it('is let go when nobody waits for the answer any more, and can be asked for again', async () => {
    const {context, answers, getUserMedia, stopped} = microphone();
    const input = new MicrophoneInput({context});
    const opened = input.connect();
    input.dispose();
    const next = new MicrophoneInput({context, id: 'next'});
    const reopened = next.connect();
    expect(getUserMedia).toHaveBeenCalledTimes(2);
    answers[0]!.give(); answers[1]!.give();
    await Promise.all([opened, reopened]);
    await vi.waitFor(() => expect(stopped()).toEqual([1, 0]));
    expect([input.open, next.open]).toEqual([false, true]);
  });

  it('is let go when the context refuses its stream, as one of another sample rate may', async () => {
    const {audio, context, answers, stopped} = microphone();
    audio.createMediaStreamSource = () => { throw new Error('another sample rate'); };
    const input = new MicrophoneInput({context});
    const opened = input.connect();
    answers[0]!.give();
    await expect(opened).rejects.toThrow('another sample rate');
    expect([input.open, stopped()]).toEqual([false, [1]]);
  });

  it('closes every input of the context when it is unplugged, says so to each, and is asked for anew', async () => {
    const {audio, context, sources, answers, getUserMedia, stopped, end} = microphone();
    const told: string[] = [];
    const make = (id: string) => new MicrophoneInput({context, id, onError: error => { told.push(`${id}: ${(error as Error).message}`); }});
    const first = make('first'), second = make('second');
    const both = Promise.all([first.connect(), second.connect()]);
    answers[0]!.give();
    await both;
    end();
    const reason = 'The microphone ended: it was unplugged, or its permission was taken back.';
    expect([first.open, second.open, told]).toEqual([false, false, [`first: ${reason}`, `second: ${reason}`]]);
    // Nothing holds on to the dead stream, also when the context comes back later.
    audio.dispatchEvent(new Event('statechange'));
    expect([sources.map(node => node.connections.size), stopped()]).toEqual([[0, 0], [1]]);
    const again = Promise.all([second.connect(), first.connect()]);
    expect(getUserMedia).toHaveBeenCalledTimes(2);
    answers[1]!.give();
    await again;
    expect([first.open, second.open, stopped()]).toEqual([true, true, [1, 0]]);
    // It does not hear of a stream that it has left, nor of its own end.
    first.dispose(); second.dispose();
    end();
    expect([told.length, stopped()]).toEqual([2, [1, 1]]);
  });

  it('refuses a stream that ended before it was heard, and lets the next call ask for another', async () => {
    const {context, answers, getUserMedia, end} = microphone();
    const first = new MicrophoneInput({context, id: 'first', onError: () => {}}), second = new MicrophoneInput({context, id: 'second'});
    const opened = first.connect();
    answers[0]!.give();
    await opened;
    // The browser has not said it yet.
    end(false);
    await expect(second.connect()).rejects.toThrow('The microphone ended');
    const again = second.connect();
    expect(getUserMedia).toHaveBeenCalledTimes(2);
    answers[1]!.give();
    await again;
    expect(second.open).toBe(true);
    first.dispose(); second.dispose();
  });

  it('stops what a restart at a later time has left sounding', () => {
    const audio = new Context();
    const context = new ModuleContext({id: 'root', audio: new ModuleAudioEnvironment({context: audio as unknown as BaseAudioContext})});
    const buffer = new BufferModule({name: 'loop', seconds: 40, context}), player = new BufferPlayer({name: 'loop', context, id: 'play'});
    const stops = () => audio.nodes.filter(node => node.kind === 'source').map(node => node.stop.mock.calls.map(call => call[0] as number));
    player.play(0, 0);
    audio.currentTime = 1;
    player.play(0, 11);
    expect(stops()).toEqual([[11], []]);
    // A later stop does not make the first go on longer.
    player.stop(20);
    expect(stops()).toEqual([[11], [20]]);
    player.stop();
    expect(stops()).toEqual([[11, 1], [20, 1]]);
    // What has ended is told nothing more.
    for (const node of audio.nodes) node.onended?.();
    player.play(0, 5);
    player.dispose();
    expect(stops()).toEqual([[11, 1], [20, 1], [1]]);
    buffer.dispose();
  });

  it('lets a stopped sound go when it has ended, not when a timer of the page says so', () => {
    vi.useFakeTimers();
    const audio = new Context();
    const context = new ModuleContext({id: 'root', audio: new ModuleAudioEnvironment({context: audio as unknown as BaseAudioContext})});
    const buffer = new BufferModule({name: 'loop', seconds: 4, context}), player = new BufferPlayer({name: 'loop', context, id: 'play'});
    player.play(0, 0);
    const source = audio.nodes.find(node => node.kind === 'source')!;
    player.stop(2);
    expect(source.stop).toHaveBeenCalledWith(2);
    // An offline render may need more of the page's time than it renders.
    vi.advanceTimersByTime(10_000);
    expect(source.connections.size).toBe(1);
    source.onended!();
    expect(source.connections.size).toBe(0);
    player.dispose(); buffer.dispose();
  });
});
