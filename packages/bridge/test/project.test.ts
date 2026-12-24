import {afterEach, describe, expect, it, vi} from 'vitest';
import {ScoreBuilder} from '@webmusic/score';
import {ScoreRackModule} from '@webmusic/score/play/headless';
import {AudioClipPlayer, sharedBuffersFor} from '@webmusic/audio/play/headless';
import {createAudioClip} from '@webmusic/audio';
import {
  ModuleAudioEnvironment, ModuleContext, ModuleProjectRuntime, ProjectPluginRegistry, parseModuleProject, AudioOutputPort, createConnectionLease,
  type ProjectFactoryRequest, type ProjectJson, type ProjectModuleInstance,
} from '@webmusic/kernel/module';
import {SessionTransport} from '@webmusic/kernel/session';
import {EFFECT_TYPES} from '@webmusic/kernel/effect';
import {createWebMusicProjectPlugins} from '../src/project';
import {FakeAudioContext} from '../../../test/web-audio';

const Context = FakeAudioContext;
const cleanups: Array<() => void> = [];
afterEach(() => { for (const dispose of cleanups.splice(0).reverse()) dispose(); vi.restoreAllMocks(); });

function setup(observe?: (instance: ProjectModuleInstance) => void) {
  const audio = new Context();
  const environment = new ModuleAudioEnvironment({context: audio.native});
  const plugins = new ProjectPluginRegistry();
  for (const factory of createWebMusicProjectPlugins()) plugins.register(observe ? {...factory,
    create: async request => { const instance = await factory.create(request); observe(instance); return instance; },
  } : factory);
  const runtime = new ModuleProjectRuntime({audio: environment, plugins});
  cleanups.push(() => runtime.dispose());
  return {audio, environment, plugins, runtime};
}

describe('standard WebMusic project factories', () => {
  it('decodes one source once for two drawings and a player, recomputes after replacement and exports only the binding', async () => {
    const environment = new ModuleAudioEnvironment({context: new Context().native});
    const tables: {columns: {peak: Float32Array}}[] = [];
    const resolveAsset = vi.fn(({id}: {id: string}) => createAudioClip({sampleRate: 48000,
      channelData: [new Float32Array(4800).fill(id === 'first' ? 0.25 : 0.75)]}));
    const plugins = new ProjectPluginRegistry();
    for (const factory of createWebMusicProjectPlugins({modules: {createScriptWorker: () => ({
      onmessage: null, onerror: null, terminate() {}, postMessage(message: unknown) {
        const data = message as {type: string; value: typeof tables[number]};
        if (data.type === 'timeline') tables.push(data.value);
      },
    })}})) plugins.register(factory);
    const runtime = new ModuleProjectRuntime({audio: environment, plugins, resolveAsset});
    cleanups.push(() => runtime.dispose());
    const project = (asset: string) => parseModuleProject({schema: 'webmusic.module-project', version: 1, id: 'desk',
      contexts: [{id: 'root'}], assets: [{id: asset, uri: asset + '.wav'}], modules: [
        {id: 'track', contextId: 'root', plugin: {id: 'webmusic.audio-player', version: '1.0.0'}, config: {}, assets: {source: asset}},
        ...['left', 'right'].map(id => ({id, contextId: 'root', plugin: {id: 'webmusic.canvas', version: '1.0.0'},
          config: {timeline: {track: 'track', fps: 20}}, assets: {timeline: asset}})),
      ]});
    await runtime.restore(project('first'));
    expect(tables).toHaveLength(2);
    expect(tables[0]).toBe(tables[1]);
    expect(tables[0]!.columns.peak[0]).toBeCloseTo(0.25);
    expect(resolveAsset).toHaveBeenCalledTimes(1);
    await runtime.restore(project('second'));
    expect(tables[2]!.columns.peak[0]).toBeCloseTo(0.75);
    expect(resolveAsset).toHaveBeenCalledTimes(2);
    expect(runtime.exportProject().modules[1]).toMatchObject({assets: {timeline: 'second'}, config: {timeline: {track: 'track'}}});
    expect(JSON.stringify(runtime.exportProject())).not.toContain('columns');
  });
  it('refuses a script a buffer that is too long before any of it is copied', async () => {
    const audio = new Context(), said: unknown[] = [];
    const worker = {onmessage: null as ((event: {data: unknown}) => void) | null, onerror: null, terminate() {}, postMessage: (data: unknown) => { said.push(data); }};
    const plugins = new ProjectPluginRegistry();
    for (const factory of createWebMusicProjectPlugins({modules: {createScriptWorker: () => worker}})) plugins.register(factory);
    const runtime = new ModuleProjectRuntime({audio: new ModuleAudioEnvironment({context: audio.native}), plugins});
    cleanups.push(() => runtime.dispose());
    await runtime.restore(parseModuleProject({schema: 'webmusic.module-project', version: 1, id: 'reader', contexts: [{id: 'root'}],
      modules: [{id: 'js', contextId: 'root', plugin: {id: 'webmusic.script', version: '1.0.0'}, config: {code: ''}}]}));
    const hold = (name: string, length: number) => {
      const channel = Float32Array.from({length}, () => 0.5), copy = vi.spyOn(channel, 'slice');
      sharedBuffersFor(audio.native).set(name, {numberOfChannels: 1, length, sampleRate: 48000, duration: length / 48000, getChannelData: () => channel} as unknown as AudioBuffer);
      return copy;
    };
    const copied = hold('an hour', 2_000_001);
    hold('a note', 3);
    for (const [id, name] of [[1, 'an hour'], [2, 'a note']] as const) worker.onmessage!({data: {type: 'host', id, name: 'read', args: [name], cost: 1}});
    await vi.waitFor(() => expect(said.filter(data => (data as {type: string}).type === 'reply')).toHaveLength(2));
    expect(said).toContainEqual({type: 'reply', id: 1, error: {name: 'RangeError', message: 'an hour is larger than a script may read at once.'}});
    expect(said).toContainEqual({type: 'reply', id: 2, value: {sampleRate: 48000, channels: [[0.5, 0.5, 0.5]]}});
    expect(copied).not.toHaveBeenCalled();
  });

  it('restores every one of Kernel\'s effect types as an effect module, each with its live parameters (DEC-158)', async () => {
    const {runtime} = setup();
    const options: Record<string, Record<string, number>> = {gain: {gain: 0.5}, panner: {pan: -0.5}, limiter: {threshold: -6}, tremolo: {frequency: 3},
      chorus: {frequency: 1.2}, distortion: {drive: 2}, bitcrusher: {bits: 4}};
    const project = parseModuleProject({schema: 'webmusic.module-project', version: 1, id: 'desk', contexts: [{id: 'root'}],
      modules: EFFECT_TYPES.map((type) => ({id: type, contextId: 'root', plugin: {id: 'webmusic.effect', version: '1.0.0'}, config: {type, options: options[type] ?? {}}}))});
    expect((await runtime.restore(project)).status).toBe('committed');
    for (const type of EFFECT_TYPES) {
      const module = runtime.getModule(type);
      expect([...(module?.params ?? [])].length, type).toBeGreaterThan(0);
    }
    expect(runtime.getModule('panner')!.params!.get('pan')!.snapshot.baseValue).toBe(-0.5);
    expect(runtime.getModule('tremolo')!.params!.get('rate')!.snapshot.baseValue).toBe(3);
  });

  it('restores actual effect parameters and nested normal routing with stable IDs', async () => {
    const {runtime, audio} = setup();
    const project = parseModuleProject({schema: 'webmusic.module-project', version: 1, id: 'desk',
      contexts: [{id: 'root'}, {id: 'channel', parentId: 'root', ownerModuleId: 'bus'}],
      modules: [
        {id: 'bus', contextId: 'root', plugin: {id: 'webmusic.audio-bus', version: '1.0.0'}, config: {gain: 0.7}},
        {id: 'voice', contextId: 'channel', plugin: {id: 'webmusic.effect', version: '1.0.0'}, config: {type: 'gain'}, params: {gain: 0.3}},
      ],
    });
    expect((await runtime.restore(project)).status).toBe('committed');
    const bus = runtime.getModule('bus')!, voice = runtime.getModule('voice')!;
    expect(voice.getPort?.('output')?.defaultDestination).toBe(bus.inserts?.input);
    expect(voice.params?.get('gain')?.snapshot.baseValue).toBe(0.3);
    voice.params!.get('gain')!.setBaseValue(0.6);
    const exported = runtime.exportProject();
    expect(exported.modules[1].params?.gain).toBe(0.6);
    runtime.updateLayout({modules: [{moduleId: 'voice', x: 40, y: 80}]});
    expect(runtime.getModule('voice')).toBe(voice);
    await runtime.restore(exported);
    expect(runtime.getModule('voice')).not.toBe(voice);
    expect(runtime.getModule('voice')?.params?.get('gain')?.snapshot.baseValue).toBe(0.6);
    expect(voice.getPort?.('output')?.disposed).toBe(true);
    runtime.dispose();
    expect(audio.close).not.toHaveBeenCalled();
    expect(audio.nodes.every(node => node.edges.size === 0)).toBe(true);
  });

  it('keeps the active graph when a known plugin configuration cannot be constructed', async () => {
    const {runtime} = setup();
    const project = {schema: 'webmusic.module-project', version: 1, id: 'desk', contexts: [{id: 'root'}],
      modules: [{id: 'bus', contextId: 'root', plugin: {id: 'webmusic.audio-bus', version: '1.0.0'}, config: {gain: 0.7}}]};
    await runtime.restore(project);
    const bus = runtime.getModule('bus');
    await expect(runtime.restore({...project, modules: [{...project.modules[0], config: {gain: 'invalid'}}]})).rejects.toThrow('gain');
    expect(runtime.getModule('bus')).toBe(bus);
    expect(bus?.getPort?.('output')?.disposed).toBe(false);
  });

  it.each(['webmusic.score-player', 'webmusic.audio-player'])('borrows assets and creates a lazy owned %s participant', async id => {
    const audio = new Context();
    const environment = new ModuleAudioEnvironment({context: audio.native});
    const session = new SessionTransport(() => audio.currentTime);
    cleanups.push(() => session.dispose());
    const context = new ModuleContext({id: 'root', audio: environment, session});
    const asset = id === 'webmusic.score-player' ? new ScoreBuilder().build() : createAudioClip({sampleRate: 48000, channelData: [new Float32Array(480)]});
    const request: ProjectFactoryRequest = {record: {id: 'lead', contextId: 'root', plugin: {id, version: '1.0.0'}, config: {}},
      context, signal: new AbortController().signal, asset: () => undefined, resolveAsset: async () => asset};
    const plugin = createWebMusicProjectPlugins().find(plugin => plugin.id === id)!;
    const instance = await plugin.create(request);
    cleanups.push(() => instance.dispose());
    expect(instance.module.id).toBe('lead');
    expect(context.registry.get('lead')).toBe(instance.module);
    expect(session.participantCount).toBe(1);
    const child = instance.childContext!(context.derive({id: 'child'}));
    expect(child.id).toBe('child');
    expect(child.target).toBe(instance.module);
    expect(child.audio).toBe(environment);
    expect(child.session).toBe(session);
    expect(audio.createGain).not.toHaveBeenCalled();
    instance.dispose(); instance.dispose();
    expect(context.registry.get('lead')).toBeUndefined();
    expect(session.participantCount).toBe(0);
    expect(audio.close).not.toHaveBeenCalled();
  });

  it('restores and exports Rack channel mixes by stable module ID, including unresolved channels', async () => {
    const racks: ScoreRackModule[] = [];
    const {runtime} = setup(instance => { if (instance.module instanceof ScoreRackModule) racks.push(instance.module); });
    await runtime.restore({schema: 'webmusic.module-project', version: 1, id: 'rack',
      contexts: [{id: 'root'}, {id: 'parts', parentId: 'root', ownerModuleId: 'desk'}], modules: [
        {id: 'desk', contextId: 'root', plugin: {id: 'webmusic.score-rack', version: '1.0.0'}, config: {masterVolume: 0.8, channels: {
          first: {volume: 0.3, muted: true}, second: {volume: 0.7, solo: true}, missing: {volume: 0.4, solo: false},
        }}},
        {id: 'first', contextId: 'parts', plugin: {id: 'webmusic.effect', version: '1.0.0'}, config: {type: 'gain'}},
        {id: 'second', contextId: 'parts', plugin: {id: 'webmusic.effect', version: '1.0.0'}, config: {type: 'gain'}},
      ]});
    const rack = racks[0];
    expect(rack.masterVolume).toBe(0.8);
    expect(rack.list().map(({id, volume, muted, solo}) => ({id, volume, muted, solo}))).toEqual([
      {id: 'first', volume: 0.3, muted: true, solo: false}, {id: 'second', volume: 0.7, muted: false, solo: true},
    ]);
    rack.setVolume('first', 0.6); rack.mute('first', false); rack.solo('second', false);
    const saved = runtime.exportProject();
    expect(saved.modules[0].config.channels).toEqual({first: {volume: 0.6, muted: false, solo: false},
      second: {volume: 0.7, muted: false, solo: false}, missing: {volume: 0.4, solo: false}});
    await runtime.restore(saved);
    const restored = racks[1];
    expect(restored.list().map(channel => channel.volume)).toEqual([0.6, 0.7]);
  });

  it('keeps a Rack channel as it is when an edit makes its module again, and its mix for one that comes back', async () => {
    const racks: ScoreRackModule[] = [];
    const {runtime} = setup(instance => { if (instance.module instanceof ScoreRackModule) racks.push(instance.module); });
    const project = (gain: number) => ({schema: 'webmusic.module-project', version: 1, id: 'rack',
      contexts: [{id: 'root'}, {id: 'parts', parentId: 'root', ownerModuleId: 'desk'}], modules: [
        {id: 'desk', contextId: 'root', plugin: {id: 'webmusic.score-rack', version: '1.0.0'}, config: {channels: {first: {volume: 0.3, muted: true}}}},
        {id: 'first', contextId: 'parts', plugin: {id: 'webmusic.effect', version: '1.0.0'}, config: {type: 'gain', options: {gain}}},
        {id: 'second', contextId: 'parts', plugin: {id: 'webmusic.effect', version: '1.0.0'}, config: {type: 'gain'}},
      ]});
    await runtime.restore(project(1));
    const [rack] = racks;
    rack!.setVolume('first', 0.6); rack!.setPan('first', -0.5); rack!.mute('first', false); rack!.solo('first', true);
    const inserts = rack!.channelInserts('first'), channels = () => rack!.list().map(({id, module: _module, ...mix}) => [id, mix]);
    expect((await runtime.update(project(0.5)))?.made).toEqual(['first']);
    expect(runtime.getModule('first')!.params!.get('gain')!.snapshot.baseValue).toBe(0.5);
    const mix = {volume: 0.6, pan: -0.5, muted: false, solo: true}, second = ['second', {volume: 1, pan: 0, muted: false, solo: false}];
    expect([racks.length, channels(), rack!.channelInserts('first') === inserts]).toEqual([1, [['first', mix], second], true]);
    runtime.removeModule('first');
    expect(channels()).toEqual([second]);
    await runtime.addModule(parseModuleProject(project(0.5)).modules[1]!);
    expect(channels()).toEqual([second, ['first', mix]]);
    const saved = runtime.exportProject();
    expect(saved.modules[0]!.config.channels).toEqual({first: mix, second: {volume: 1, muted: false, solo: false}});
    await runtime.restore(saved);
    expect(racks[1]!.channel('first')).toMatchObject(mix);
  });

  it('validates Rack channel state before allocating or registering a Rack', async () => {
    const {audio, environment} = setup();
    const context = new ModuleContext({id: 'root', audio: environment});
    const plugin = createWebMusicProjectPlugins().find(plugin => plugin.id === 'webmusic.score-rack')!;
    const invalidChannels: ProjectJson[] = [{lead: {volume: 2}}, {lead: {pan: -2}}, {lead: {muted: 'yes'}}, []];
    for (const channels of invalidChannels) {
      const request: ProjectFactoryRequest = {record: {id: 'desk', contextId: 'root', plugin, config: {channels}},
        context, signal: new AbortController().signal, asset: () => undefined, resolveAsset: async () => undefined};
      expect(() => plugin.create(request)).toThrow();
      expect(context.registry.get('desk')).toBeUndefined();
    }
    expect(audio.createGain).not.toHaveBeenCalled();
  });

  it('releases an insert candidate if admission disposes its owning module reentrantly', async () => {
    const {audio, environment} = setup();
    const released = vi.fn();
    const context = new ModuleContext({id: 'root', audio: environment, admit: (_module, port) => {
      instance.dispose(); port.setDefault(audio.destination as unknown as AudioNode);
      return createConnectionLease(() => { port.setDefault(undefined); released(); });
    }});
    const plugin = createWebMusicProjectPlugins().find(plugin => plugin.id === 'webmusic.effect')!;
    const instance: ProjectModuleInstance = await plugin.create({record: {id: 'gain', contextId: 'root', plugin, config: {type: 'gain'}}, context,
      signal: new AbortController().signal, asset: () => undefined, resolveAsset: async () => undefined});
    expect(() => instance.module.prepare!()).toThrow('cancelled');
    expect(released).toHaveBeenCalledOnce();
    expect(context.registry.get('gain')).toBeUndefined();
    expect(audio.nodes.every(node => node.edges.size === 0)).toBe(true);
    expect(instance.module.getPort?.('output')).toBeUndefined();
  });

  it('releases an Audio admission that arrives after reentrant factory disposal', async () => {
    const {audio, environment} = setup();
    const port = new AudioOutputPort(audio.createGain() as unknown as AudioNode);
    cleanups.push(() => port.dispose());
    vi.spyOn(AudioClipPlayer.prototype, 'preload').mockResolvedValue();
    vi.spyOn(AudioClipPlayer.prototype, 'outputPort', 'get').mockReturnValue(port);
    const released = vi.fn();
    const context = new ModuleContext({id: 'root', audio: environment, admit: () => {
      instance.dispose();
      return createConnectionLease(released);
    }});
    const plugin = createWebMusicProjectPlugins().find(plugin => plugin.id === 'webmusic.audio-player')!;
    const instance: ProjectModuleInstance = await plugin.create({record: {id: 'clip', contextId: 'root', plugin, config: {}}, context,
      signal: new AbortController().signal, asset: () => undefined,
      resolveAsset: async () => createAudioClip({sampleRate: 48000, channelData: [new Float32Array(480)]})});
    await expect(instance.module.prepare!()).rejects.toThrow('cancelled');
    expect(released).toHaveBeenCalledOnce();
    expect(context.registry.get('clip')).toBeUndefined();
  });

  it('disposes a newly created LFO when its factory was disposed during native allocation', async () => {
    const {audio, environment} = setup();
    const session = new SessionTransport(() => audio.currentTime);
    cleanups.push(() => session.dispose());
    const context = new ModuleContext({id: 'root', audio: environment, session});
    const plugin = createWebMusicProjectPlugins().find(plugin => plugin.id === 'webmusic.lfo')!;
    const instance = await plugin.create({record: {id: 'lfo', contextId: 'root', plugin, config: {}}, context,
      signal: new AbortController().signal, asset: () => undefined, resolveAsset: async () => undefined});
    const create = audio.createGain.getMockImplementation()!;
    audio.createGain.mockImplementationOnce(() => { instance.dispose(); return create(); });
    expect(() => instance.module.prepare!()).toThrow('cancelled');
    expect(instance.getControl?.('output')).toBeUndefined();
    expect(context.registry.get('lfo')).toBeUndefined();
    expect(audio.nodes.every(node => node.edges.size === 0)).toBe(true);
  });

  it('runs an LFO free of the Session when its project says so, and refuses any other word (DEC-104)', async () => {
    const {audio, environment} = setup();
    const session = new SessionTransport(() => audio.currentTime);
    cleanups.push(() => session.dispose());
    const context = new ModuleContext({id: 'root', audio: environment, session});
    const plugin = createWebMusicProjectPlugins().find(plugin => plugin.id === 'webmusic.lfo')!;
    const make = (id: string, config: ProjectJson) => plugin.create({record: {id, contextId: 'root', plugin, config: config as never}, context,
      signal: new AbortController().signal, asset: () => undefined, resolveAsset: async () => undefined});
    // On the Session's clock it waits for the Session to play.
    const synced = await make('synced', {frequency: 2});
    synced.module.prepare!();
    expect(audio.createBufferSource).not.toHaveBeenCalled();
    // Free of it, it runs from when it is prepared, and its project keeps the word.
    const free = await make('free', {frequency: 2, run: 'free'});
    free.module.prepare!();
    expect(audio.createBufferSource).toHaveBeenCalledTimes(1);
    expect(free.exportConfig!()).toMatchObject({frequency: 2, run: 'free'});
    expect(free.getControl?.('output')).toBeDefined();
    const wrong = await make('wrong', {run: 'always'});
    expect(() => wrong.module.prepare!()).toThrow('session, free or note');
    // With a note it has a note input, and runs from the first note held to the last one let go.
    const gated = await make('gated', {frequency: 2, run: 'note'});
    expect(gated.ports).toEqual([{id: 'output', direction: 'output', kind: 'control'}, {id: 'notes', direction: 'input', kind: 'note'}, {id: 'shape', direction: 'input', kind: 'message'}]);
    expect(free.ports).toEqual([{id: 'output', direction: 'output', kind: 'control'}, {id: 'shape', direction: 'input', kind: 'message'}]);
    gated.module.prepare!();
    const input = gated.module.ports!().find(port => port.id === 'notes') as unknown as {accept(event: object): void};
    const note = (occurrenceId: string, gate: 'on' | 'off') => input.accept({occurrenceId, sourceId: 'keys', pitch: {midi: 60}, velocity: 0.8, gate, axis: 'audio-context-seconds', time: 0, epoch: 0});
    const started = () => audio.createBufferSource.mock.calls.length;
    const before = started();
    note('a', 'on');
    expect(started()).toBe(before + 1);
    note('b', 'on');
    note('a', 'off');
    note('a', 'off');
    expect(started()).toBe(before + 1);
    note('b', 'off');
    note('c', 'on');
    expect(started()).toBe(before + 2);
    for (const instance of [synced, free, wrong, gated]) instance.dispose();
  });

  it('rejects wrong or cancelled source assets before publishing a module', async () => {
    const {environment} = setup();
    const context = new ModuleContext({id: 'root', audio: environment});
    const controller = new AbortController();
    const plugin = createWebMusicProjectPlugins()[0];
    const request: ProjectFactoryRequest = {record: {id: 'lead', contextId: 'root', plugin, config: {}}, context,
      signal: controller.signal, asset: () => undefined, resolveAsset: async () => ({})};
    await expect(plugin.create(request)).rejects.toThrow('Score');
    controller.abort();
    await expect(plugin.create(request)).rejects.toThrow();
    expect(context.registry.snapshot()).toHaveLength(0);
  });
});
