import {AudioOutputPort} from './audio-port';
import {GraphModule, numberedPort, type GraphModuleOptions, type ModuleOptionsJson} from './graph-module';
import {routeModuleOutput} from './context';
import {createConnectionLease, type ConnectionLease} from './lease';
import {ModuleRegistry, type ModuleHandle} from './registry';
import {
  ProjectModuleUnavailableError,
  type ProjectFactoryRequest, type ProjectJsonObject, type ProjectModuleInstance, type ProjectPluginFactory,
} from './project-types';

// ============================================================================
// Multichannel (DEC-077), as Max's MC: one cord carries N channels, and an
// `mc.` module runs one instance of an audio plugin per channel. Web Audio
// connections already carry several channels; this splits them, runs each
// channel through its own instance and merges them again.
// ============================================================================

/** The most channels a multichannel module splits a connection into. */
export const MAX_MC_CHANNELS = 32;

function channelCount(value: unknown): number {
  const channels = Math.trunc(Number(value ?? 2));
  if (!(channels >= 1 && channels <= MAX_MC_CHANNELS)) throw new ProjectModuleUnavailableError(`A multichannel module takes 1 to ${MAX_MC_CHANNELS} channels.`);
  return channels;
}

/**
 * Wrap an audio plugin with one `input` and one `output` as `mc.<id>`: the
 * record's `config.channels` instances, each given `config.config`, process
 * one channel each between a splitter and a merger. The first instance's
 * parameters are the module's: a value, an automation and a modulation of one
 * reach every channel.
 */
export function multichannelPlugin(inner: ProjectPluginFactory, id = `${inner.id.replace(/^(.*\.)?/, '$1mc.')}`): ProjectPluginFactory {
  return Object.freeze({
    id,
    version: inner.version,
    async create(request: ProjectFactoryRequest): Promise<ProjectModuleInstance> {
      const {record, context} = request;
      const channels = channelCount(record.config.channels);
      const audio = context.audio.prepare();
      const splitter = audio.createChannelSplitter(channels);
      const merger = audio.createChannelMerger(channels);
      const taps = Array.from({length: channels}, () => audio.createGain());
      taps.forEach((tap, channel) => tap.connect(merger, 0, channel));
      const instances: ProjectModuleInstance[] = [];
      const registries: ModuleRegistry[] = [];
      const leases: ConnectionLease[] = [];
      const cleanup = () => {
        for (const lease of leases.splice(0)) { try { lease.release(); } catch { /* Keep releasing. */ } }
        for (const instance of instances.splice(0)) { try { instance.dispose(); } catch { /* Keep releasing. */ } }
        for (const registry of registries.splice(0)) { try { registry.dispose(); } catch { /* Keep releasing. */ } }
        for (const node of [splitter, merger, ...taps]) node.disconnect();
      };
      try {
        for (let channel = 0; channel < channels; channel++) {
          const registry = new ModuleRegistry();
          registries.push(registry);
          // Each instance's output goes to its channel of the merger, not to the context's route.
          const scoped = context.derive({id: `${context.id}/${record.id}.${channel}`, registry, admit: null, destination: () => taps[channel]});
          const config = (record.config.config ?? {}) as ProjectJsonObject;
          instances.push(await inner.create({...request, context: scoped, record: {...record, id: `${record.id}.${channel}`, config}}));
        }
      } catch (error) { cleanup(); throw error; }
      const port = new AudioOutputPort(merger, {id: 'output'});
      const first = instances[0]!.module;
      let disposed = false;
      let mirroring = false;
      const module: ModuleHandle = {
        id: record.id,
        get params() { return first.params; },
        getPort: name => name === 'output' ? port : undefined,
        prepare: async () => {
          if (disposed) return;
          for (const instance of instances) await instance.module.prepare?.();
          instances.forEach((instance, channel) => {
            const input = instance.getInput?.('input');
            if (input) { splitter.connect(input, channel, 0); leases.push(createConnectionLease(() => { try { splitter.disconnect(input); } catch { /* Gone. */ } })); }
          });
          // One parameter, every channel: what moves the first instance's on the audio thread moves the others' through its one
          // bus, and its base value is written to them too, for a parameter that has no native target.
          for (const handle of first.params ?? []) {
            for (const instance of instances.slice(1)) instance.module.params?.get(handle.descriptor.id)?.follow(handle);
            leases.push(createConnectionLease(handle.subscribe(snapshot => {
              if (mirroring || snapshot.disposed) return;
              mirroring = true;
              try { for (const instance of instances.slice(1)) instance.module.params?.get(handle.descriptor.id)?.setBaseValue(snapshot.baseValue); }
              finally { mirroring = false; }
            })));
          }
          leases.push(routeModuleOutput(context, module, port));
        },
      };
      const registration = context.registry.register(module);
      return {
        module,
        ports: [{id: 'input', label: `${channels} channels in`, kind: 'audio', direction: 'input'}, {id: 'output', label: `${channels} channels out`, kind: 'audio', direction: 'output'}],
        getInput: name => name === 'input' ? splitter : undefined,
        exportConfig: () => record.config,
        dispose: () => {
          if (disposed) return;
          disposed = true;
          registration.release();
          port.dispose();
          cleanup();
        },
      };
    },
  });
}

/** Options of `ChannelPack` and `ChannelUnpack`: how many channels, 1 to 32. */
export interface ChannelOptions extends GraphModuleOptions {
  /** How many channels, 1 to 32. Default 2. */
  readonly channels?: number;
}

/** Mono inputs `in0`, `in1`… joined into one multichannel output, `output`. Needs a context. */
export class ChannelPack extends GraphModule {
  static readonly type = 'webmusic.mc.pack';
  readonly channels: number;
  readonly #inputs: GainNode[];
  readonly #merger: ChannelMergerNode;
  readonly #port: AudioOutputPort;

  constructor(options: ChannelOptions = {}) {
    super(ChannelPack.type, options);
    const channels = this.channels = channelCount(options.channels);
    const audio = this.audio();
    const merger = this.#merger = audio.createChannelMerger(channels);
    this.#inputs = Array.from({length: channels}, (_, channel) => {
      const gain = audio.createGain(); gain.channelCount = 1; gain.channelCountMode = 'explicit'; gain.connect(merger, 0, channel);
      this.addPort(undefined, {id: numberedPort('in', channel), label: `channel ${channel + 1}`, kind: 'audio', direction: 'input'});
      return gain;
    });
    this.#port = new AudioOutputPort(merger, {id: 'output'});
    this.addPort(undefined, {id: 'output', label: `${channels} channels`, kind: 'audio', direction: 'output'});
  }
  getPort(name: string): AudioOutputPort | undefined { return name === 'output' ? this.#port : undefined; }
  getInput(name: string): AudioNode | undefined { return /^in\d+$/.test(name) ? this.#inputs[Number(name.slice(2))] : undefined; }
  exportOptions(): ModuleOptionsJson { return {channels: this.channels}; }
  protected override onDispose(): void { this.#port.dispose(); for (const node of [this.#merger, ...this.#inputs]) node.disconnect(); }
}

/** One multichannel input, `input`, split into mono outputs `out0`, `out1`…. Needs a context. */
export class ChannelUnpack extends GraphModule {
  static readonly type = 'webmusic.mc.unpack';
  readonly channels: number;
  readonly #splitter: ChannelSplitterNode;
  readonly #outputs: GainNode[];
  readonly #ports: AudioOutputPort[];

  constructor(options: ChannelOptions = {}) {
    super(ChannelUnpack.type, options);
    const channels = this.channels = channelCount(options.channels);
    const audio = this.audio();
    const splitter = this.#splitter = audio.createChannelSplitter(channels);
    this.addPort(undefined, {id: 'input', label: `${channels} channels`, kind: 'audio', direction: 'input'});
    this.#outputs = Array.from({length: channels}, (_, channel) => { const gain = audio.createGain(); splitter.connect(gain, channel, 0); return gain; });
    this.#ports = this.#outputs.map((gain, channel) => {
      this.addPort(undefined, {id: numberedPort('out', channel), label: `channel ${channel + 1}`, kind: 'audio', direction: 'output'});
      return new AudioOutputPort(gain, {id: numberedPort('out', channel)});
    });
  }
  getPort(name: string): AudioOutputPort | undefined { return this.#ports.find(port => port.id === name); }
  getInput(name: string): AudioNode | undefined { return name === 'input' ? this.#splitter : undefined; }
  exportOptions(): ModuleOptionsJson { return {channels: this.channels}; }
  protected override onDispose(): void { for (const port of this.#ports) port.dispose(); for (const node of [this.#splitter, ...this.#outputs]) node.disconnect(); }
}
