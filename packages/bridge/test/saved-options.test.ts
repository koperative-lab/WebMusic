// The module types a component adds to Kernel's — players, racks, effects,
// MIDI, sounds, buffers, analysis — hold after saving and opening what they
// held before it. Kernel's own types are in Kernel's test of the same name.
import {afterEach, describe, expect, it, vi} from 'vitest';
import {ScoreBuilder} from '@webmusic/score';
import {createAudioClip} from '@webmusic/audio';
import {MidiAccessSource, type ScoreRackModule} from '@webmusic/score/play/headless';
import {createMessagePlugins} from '@webmusic/kernel/message';
import {sequencerPlugin} from '@webmusic/kernel/sequence';
import {ModuleAudioEnvironment, ModuleProjectRuntime, ProjectPluginRegistry, createStructurePlugins, parseMessage, parseModuleProject, type Message, type ModuleOptionsJson, type ProjectModuleInstance} from '@webmusic/kernel/module';
import {createComponentPlugins} from '../src/component';
import {FakeAudioContext} from '../../../test/web-audio';

class SplitContext extends FakeAudioContext {
  readonly createChannelSplitter = vi.fn(() => this.createGain());
  readonly createChannelMerger = vi.fn(() => this.createGain());
  readonly createMediaStreamSource = vi.fn(() => this.createGain());
}
const midi = () => new MidiAccessSource(async () => ({
  inputs: new Map([['in', {id: 'in', name: 'Keys', onmidimessage: null}]]),
  outputs: new Map([['out', {id: 'out', name: 'Synth', send() {}}]]),
}));

const runtimes: ModuleProjectRuntime[] = [];
afterEach(() => { for (const runtime of runtimes.splice(0)) runtime.dispose(); vi.unstubAllGlobals(); });

interface Row { readonly config: ModuleOptionsJson; readonly asset?: 'score' | 'clip'; readonly change?: (instance: ProjectModuleInstance) => void; readonly after?: ModuleOptionsJson }
const say = (instance: ProjectModuleInstance, port: string, text: string) =>
  (instance.module.ports!().find(item => item.id === port) as unknown as {receive(value: Message): void}).receive(parseMessage(text));

const ROWS: Readonly<Record<string, Row>> = {
  'score-player': {config: {waveform: 'triangle', offsetSeconds: 1}, asset: 'score'},
  'audio-player': {config: {offsetSeconds: 2, positionScale: 1}, asset: 'clip'},
  'score-rack': {config: {masterVolume: 0.4, channels: {}}, change: instance => (instance.module as ScoreRackModule).setMasterVolume(1), after: {masterVolume: 1, channels: {}}},
  'audio-bus': {config: {gain: 0.5}},
  effect: {config: {type: 'filter', options: {frequency: 900}}},
  lfo: {config: {frequency: 2, waveform: 'custom', shape: [[0, 0], [1, 1]]}, change: instance => say(instance, 'shape', '0 1 0 1 0 0'), after: {frequency: 2, waveform: 'custom', shape: [[0, 1], [1, 0]]}},
  'midi-note-source': {config: {device: 'Keys', channel: 2}},
  'midi-control-source': {config: {device: 'Keys'}},
  'midi-clock-source': {config: {device: 'Keys'}},
  'midi-note-sink': {config: {device: 'Synth', channel: 3}},
  'midi-message-sink': {config: {device: 'Synth'}},
  'midi-clock-sink': {config: {device: 'Synth'}},
  sound: {config: {sound: 'oscillator', waveform: 'square'}},
  buffer: {config: {name: 'take', seconds: 2}},
  'buffer-player': {config: {name: 'take'}},
  'buffer-recorder': {config: {name: 'take'}},
  microphone: {config: {}},
  analyze: {config: {kind: 'tempo', buffer: 'take'}, change: instance => say(instance, 'run', 'kind key'), after: {kind: 'key', buffer: 'take'}},
  'mc.effect': {config: {channels: 2, config: {type: 'gain', options: {gain: 0.5}}}},
};

describe('what the modules of a component save', () => {
  it('has a row for every type a component adds to Kernel\'s, but the processor, whose definition its own tests save', () => {
    const kernel = new Set([...createMessagePlugins(), ...createStructurePlugins(), sequencerPlugin()].map(plugin => plugin.id));
    const added = createComponentPlugins().map(plugin => plugin.id).filter(id => !kernel.has(id));
    expect([...Object.keys(ROWS).map(name => `webmusic.${name}`), 'webmusic.processor'].sort()).toEqual(added.sort());
  });

  it.each(Object.entries(ROWS))('%s: opened again it holds what it held when it was saved', async (name, {config, asset, change, after = config}) => {
    vi.stubGlobal('navigator', {mediaDevices: {getUserMedia: async () => ({getTracks: () => []})}});
    const host = {look: {tint: 'warm'}};
    const open = async (saved: ModuleOptionsJson) => {
      let made: ProjectModuleInstance | undefined;
      const plugins = new ProjectPluginRegistry();
      for (const plugin of createComponentPlugins({midi: midi(), microphone: input => input.connect()})) plugins.register({...plugin, create: async request => made = await plugin.create(request)});
      const runtime = new ModuleProjectRuntime({audio: new ModuleAudioEnvironment({context: new SplitContext().native}), plugins,
        resolveAsset: ({id}) => id === 'score' ? new ScoreBuilder().build() : createAudioClip({sampleRate: 48000, channelData: [new Float32Array(480)]})});
      runtimes.push(runtime);
      await runtime.restore(parseModuleProject({schema: 'webmusic.module-project', version: 1, id: 'p', contexts: [{id: 'root'}],
        assets: asset ? [{id: asset, uri: `${asset}.bin`}] : [],
        modules: [{id: 'm', contextId: 'root', plugin: {id: `webmusic.${name}`, version: '1.0.0'}, config: saved, ...(asset ? {assets: {source: asset}} : {})}]}));
      expect(runtime.snapshot().unresolved).toEqual([]);
      return {instance: made!, saved: () => runtime.exportProject().modules[0]!.config};
    };
    const first = await open({...config, ...host});
    expect(first.saved()).toMatchObject({...config, ...host});
    change?.(first.instance);
    const saved = first.saved();
    expect(saved).toMatchObject({...after, ...host});
    expect((await open(saved)).saved()).toEqual(saved);
  });
});
