// @vitest-environment node
// Tone.js as a provider of building blocks (DEC-234), with Tone.js itself over
// a stand-in Web Audio graph, and `Sound.blocks`, which plays notes with them.
import {beforeEach, describe, expect, it, vi} from 'vitest';
import {InsertChain, nativeBlocks, toneBlocks, type AudioBlock, type BlockProvider, type ToneModule} from '@webmusic/kernel';
import {FakeAudioContext, FakeAudioNode, FakeAudioParam} from '../../../../test/web-audio';
import {Sound} from '../../src/play/headless/sound';

/** Whether the params of new nodes can hold a value, which Firefox's cannot. */
let holds = true;

const KINDS = ['Gain', 'Analyser', 'ConstantSource', 'Oscillator', 'BiquadFilter', 'Delay', 'Convolver', 'WaveShaper', 'StereoPanner',
  'DynamicsCompressor', 'BufferSource', 'ChannelMerger', 'ChannelSplitter', 'Panner', 'IIRFilter'];

class ToneAudioContext extends FakeAudioContext {
  readonly made: Record<string, FakeAudioNode[]> = {};
  readonly listener = Object.fromEntries(['positionX', 'positionY', 'positionZ', 'forwardX', 'forwardY', 'forwardZ', 'upX', 'upY', 'upZ']
    .map(name => [name, new FakeAudioParam()]));
  constructor() {
    super();
    for (const kind of KINDS) Object.assign(this, {[`create${kind}`]: () => {
      const node = Object.assign(new FakeAudioNode(this), {
        numberOfInputs: 1, numberOfOutputs: 1, channelCount: 2, channelCountMode: 'max', channelInterpretation: 'speakers',
        addEventListener: () => {}, removeEventListener: () => {},
      });
      if (!holds) for (const param of Object.values(node)) if (param instanceof FakeAudioParam) Object.assign(param, {cancelAndHoldAtTime: undefined});
      (this.made[kind] ??= []).push(node);
      this.nodes.push(node);
      return node;
    }});
  }
}
class ToneOfflineContext extends ToneAudioContext { readonly length = 48_000; startRendering() {} }
vi.stubGlobal('window', {
  AudioContext: ToneAudioContext, BaseAudioContext: ToneAudioContext, OfflineAudioContext: ToneOfflineContext, AudioNode: FakeAudioNode,
  AudioParam: FakeAudioParam, AudioBuffer: class {},
});
const Tone = await import('tone');
// It renders its own impulse, which a stand-in graph cannot.
vi.spyOn(Tone.Reverb.prototype, 'generate').mockImplementation(async function (this: InstanceType<typeof Tone.Reverb>) { return this; });
const tone = toneBlocks(Tone);

const NAMES = ['oscillator', 'noise', 'constant', 'add', 'multiply', 'scale', 'abs', 'power', 'compare', 'filter', 'delay', 'envelope',
  'gain', 'panner', 'crossFade', 'compressor', 'limiter', 'gate'] as const;

let audio: ToneAudioContext;
beforeEach(() => { holds = true; audio = new ToneAudioContext(); });

/** The native params that hold a value, among everything the context made. */
const holding = (value: number): FakeAudioParam[] => [...new Set(audio.nodes.flatMap(node => Object.values(node)
  .filter((param): param is FakeAudioParam => param instanceof FakeAudioParam && param.value === value)))];

describe('toneBlocks', () => {
  it.each(NAMES)('%s has the parameters of the native block, with the same descriptors, and disposes twice', (name) => {
    const native = nativeBlocks[name](new FakeAudioContext().native), block: AudioBlock = tone[name](audio.native);
    const described = (of: AudioBlock) => of.params.handles.map(handle => handle.descriptor);
    expect(described(block)).toEqual(described(native));
    expect(block.range).toEqual(native.range);
    expect(block.input === undefined).toBe(native.input === undefined);
    for (const handle of block.params.handles) expect((block as unknown as Record<string, unknown>)[handle.descriptor.id]).toBe(handle);
    expect([block.context, (block.output as unknown as FakeAudioNode).context]).toEqual([audio, audio]);
    block.dispose();
    block.dispose();
    expect(() => block.connect(audio.native.createGain())).toThrow('disposed');
  });

  it('refuses the values the native blocks refuse', () => {
    const providers: BlockProvider[] = [nativeBlocks, tone];
    for (const provider of providers) {
      expect(() => provider.oscillator(audio.native, {frequency: -1})).toThrow(RangeError);
      expect(() => provider.oscillator(audio.native, {type: 'fatsine' as never})).toThrow(TypeError);
      expect(() => provider.filter(audio.native, {rolloff: -36 as never})).toThrow(RangeError);
      expect(() => provider.panner(audio.native, {pan: 3})).toThrow(RangeError);
      expect(() => provider.crossFade(audio.native, {fade: -1})).toThrow(RangeError);
      expect(() => provider.envelope(audio.native, {sustain: 3})).toThrow(RangeError);
    }
    expect(() => tone.noise(audio.native, {seed: 1})).toThrow('nativeBlocks.noise');
  });

  it('writes a parameter to the native AudioParam under the node of Tone.js', () => {
    const filter = tone.filter(audio.native, {frequency: 321});
    expect(holding(321).length).toBeGreaterThan(0);
    filter.frequency.setBaseValue(654);
    expect(holding(654)).toHaveLength(1);
  });

  it('makes a filter as steep as it says, though Tone.js calls three in a row -48', () => {
    for (const [rolloff, stages] of [[-12, 1], [-24, 2], [-48, 4], [-96, 8]] as const) {
      audio = new ToneAudioContext();
      const filter = tone.filter(audio.native, {rolloff, Q: 7});
      expect(audio.made.BiquadFilter).toHaveLength(stages);
      filter.Q.setBaseValue(9);
      expect(holding(9)).toHaveLength(stages / 4 > 1 ? 2 : 1);
    }
  });

  it('keeps one Tone.Context for each AudioContext', () => {
    const made = tone.contextOf<InstanceType<typeof Tone.Context>>(audio.native);
    expect(made.rawContext).toBe(audio);
    expect(tone.contextOf(audio.native)).toBe(made);
    expect(tone.contextOf(new ToneAudioContext().native)).not.toBe(made);
  });

  it('needs only the classes that are used, and says which one is missing', () => {
    const {Context, connect, Gain} = Tone;
    const few = toneBlocks({Context, connect, Gain});
    expect(few.gain(audio.native, {gain: 0.5}).gain.snapshot.baseValue).toBe(0.5);
    expect(() => few.filter(audio.native)).toThrow('Tone.Filter');
    expect(() => toneBlocks({} as ToneModule)).toThrow("import * as Tone from 'tone'");
  });

  it('works where a param cannot hold its value, as in Firefox, without touching others', () => {
    holds = false;
    vi.stubGlobal('AudioParam', class { static [Symbol.hasInstance](value: unknown) { return value instanceof FakeAudioParam; } });
    try {
      const foreign = audio.native.createGain();
      const own = toneBlocks(Tone), oscillator = own.oscillator(audio.native), envelope = own.envelope(audio.native, {attack: 0.1, decay: 0.1, release: 0.1});
      oscillator.connect(envelope);
      oscillator.start(0);
      for (const time of [0, 0.2, 0.4]) { envelope.trigger(time); envelope.release(time + 0.1); }
      oscillator.dispose();
      envelope.dispose();
      expect(foreign.gain.cancelAndHoldAtTime).toBeUndefined();
    } finally { vi.unstubAllGlobals(); }
  });

  it('gives its effects the parameters of the native recipes, and one sound at the same wet and dry', () => {
    for (const name of ['delay', 'reverb', 'chorus', 'distortion'] as const) {
      const chain = (provider: BlockProvider, context: BaseAudioContext) => {
        const made = new InsertChain(context);
        made.setSlot({id: 'one', recipe: provider.effects[name]({wet: 0.4})});
        return made.instances[0]!;
      };
      const mine = chain(tone, audio.native), native = chain(nativeBlocks, new FakeAudioContext().native);
      // How far a chorus swings is not a parameter of Tone.js.
      const expected = native.params.handles.filter(handle => name !== 'chorus' || handle.descriptor.id !== 'depth');
      expect(mine.params.handles.map(handle => handle.descriptor)).toEqual(expected.map(handle => handle.descriptor));
      expect(mine.recipe.label).toBe(native.recipe.label);
    }
  });

  it('takes the lengths a browser has no room for as the longest there are, and any feedback, as the native recipes do', () => {
    const values = (provider: BlockProvider, context: BaseAudioContext) => {
      const chain = new InsertChain(context);
      chain.setSlot({id: 'delay', recipe: provider.effects.delay({delaySeconds: 200, feedback: -1.2})});
      chain.setSlot({id: 'reverb', recipe: provider.effects.reverb({seconds: 0.05})});
      return chain.instances[0]!.params.handles.map(handle => [handle.descriptor.id, handle.snapshot.baseValue]);
    };
    expect(values(tone, audio.native)).toEqual(values(nativeBlocks, new FakeAudioContext().native));
  });

  it('takes any other node, as a block or as an effect, with the values it was made with', () => {
    const block = tone.block(audio.native, context => new Tone.PanVol({context, pan: -0.5, volume: -6}), {parameters: ['pan']});
    expect(block.params.handles.map(handle => [handle.descriptor.id, handle.snapshot.baseValue])).toEqual([['pan', -0.5]]);
    const effect = tone.effect(context => new Tone.Phaser({context, frequency: 2, wet: 0.25}), {label: 'Phaser', parameters: {wet: {}, frequency: {range: {min: 0, max: 10}}}});
    const chain = new InsertChain(audio.native);
    chain.setSlot({id: 'phaser', recipe: effect});
    expect(chain.instances[0]!.params.handles.map(handle => [handle.descriptor.label, handle.snapshot.baseValue])).toEqual([['Wet', 0.25], ['Frequency', 2]]);
    chain.dispose();
  });

  it('gives a control a range to sweep, not all that the audio thread takes', () => {
    const sweeps = (parameters: Parameters<typeof tone.effect>[1]) => {
      const chain = new InsertChain(audio.native);
      chain.setSlot({id: 'one', recipe: tone.effect(context => new Tone.PingPongDelay({context, delayTime: 0.3}), parameters)});
      const found = Object.fromEntries(chain.instances[0]!.params.handles.map(({descriptor}) => [descriptor.id, descriptor.displayRange]));
      chain.dispose();
      return found;
    };
    expect(sweeps({parameters: ['wet', 'feedback', 'delayTime']})).toEqual({wet: undefined, feedback: {min: 0, max: 0.95}, delayTime: {min: 0, max: 1}});
    // A range of the application's own is the sweep, unless it names another.
    expect(sweeps({parameters: {delayTime: {range: {min: 0, max: 3}}}})).toEqual({delayTime: undefined});
    expect(sweeps({parameters: {delayTime: {range: {min: 0, max: 3}, displayRange: {min: 0, max: 2}}}})).toEqual({delayTime: {min: 0, max: 2}});

    const phaser = tone.block(audio.native, context => new Tone.Phaser({context, frequency: 0.5}), {parameters: ['frequency', 'wet']});
    expect(phaser.params.get('frequency')!.descriptor.displayRange).toEqual({min: 0, max: 20});
    const filter = (own?: object) => tone.block(audio.native, context => new Tone.Filter({context, frequency: 800}), {parameters: {frequency: {...own}, Q: {}, detune: {}, gain: {}}});
    for (const {descriptor} of filter().params) {
      const {min, max} = descriptor.displayRange!;
      expect(max - min, descriptor.id).toBeLessThanOrEqual(2400);
      expect(min >= descriptor.range.min && max <= descriptor.range.max, descriptor.id).toBe(true);
    }
    expect(filter({range: {min: 20, max: 8000}}).params.get('frequency')!.descriptor.displayRange).toBeUndefined();
  });

  it('refuses a name it does not know, a member that is no parameter, another context and what is no node', () => {
    const phaser = (context: InstanceType<typeof Tone.Context>) => new Tone.Phaser({context});
    expect(() => tone.block(audio.native, phaser, {parameters: ['octaves']})).toThrow('Describe it');
    expect(() => tone.block(audio.native, phaser, {parameters: {octaves: {unit: 'octaves'}}})).toThrow('Set it on the node itself');
    expect(() => tone.block(audio.native, () => phaser(new Tone.Context(new ToneAudioContext().native)))).toThrow('another AudioContext');
    expect(() => tone.block(audio.native, () => ({}) as never)).toThrow('return a node');
  });

  it('starts a node for each start, in any order and twice at one time, and takes back every start behind a stop', () => {
    // The noise of Tone.js cannot fill its buffer in a stand-in graph; another of its sources takes its place.
    class Noise extends Tone.Oscillator { constructor({context}: {context: InstanceType<typeof Tone.Context>}) { super({context}); } }
    const provider = toneBlocks({...Tone, Noise});
    for (const source of [provider.oscillator(audio.native, {frequency: 300}), provider.noise(audio.native, {type: 'white'})]) {
      audio.made.Gain = [];
      const output = source.output as unknown as FakeAudioNode;
      for (const time of [0.5, 0.1, 0.1]) source.start(time);
      const levels = audio.made.Gain!.filter(node => node.connections.has(output));
      expect(levels).toHaveLength(3);
      source.stop(0.05);
      // Each is silent from the earliest of its ends on.
      for (const level of levels) expect(level.gain.setValueAtTime).toHaveBeenLastCalledWith(0, 0.05);
      source.dispose();
      expect(levels.some(level => level.connections.size)).toBe(false);
    }
  });

  it('gives every start the parameters of the block, also those set before it', () => {
    const source = tone.oscillator(audio.native, {frequency: 300});
    source.frequency.setBaseValue(654);
    source.start(0);
    source.start(1);
    expect(holding(654)).toHaveLength(2);
    source.frequency.setBaseValue(321);
    expect(holding(321)).toHaveLength(2);
  });

  it('takes back a strike planned for later when it is released before it', () => {
    const envelope = tone.envelope(audio.native, {sustain: 0.5});
    const cancel = vi.spyOn(Tone.AmplitudeEnvelope.prototype, 'cancel'), release = vi.spyOn(Tone.AmplitudeEnvelope.prototype, 'triggerRelease');
    envelope.trigger(1);
    envelope.release(0.5);
    expect(cancel).toHaveBeenLastCalledWith(0.5);
    expect(release).not.toHaveBeenCalled();
    envelope.trigger(1);
    envelope.release(2);
    expect(release).toHaveBeenCalledWith(2);
    vi.restoreAllMocks();
    vi.spyOn(Tone.Reverb.prototype, 'generate').mockImplementation(async function (this: InstanceType<typeof Tone.Reverb>) { return this; });
  });

  it('goes to the sustain level where the decay takes no time, and keeps the stages it was given', () => {
    const given: unknown[] = [];
    class Told extends Tone.AmplitudeEnvelope { constructor(options: object) { super(options); given.push(options); } }
    const envelope = toneBlocks({...Tone, AmplitudeEnvelope: Told}).envelope(audio.native, {decay: 0, sustain: 0.3, release: 0});
    expect(given).toMatchObject([{decay: 1 / 48_000, release: 1 / 48_000, sustain: 0.3}]);
    expect(envelope.stages).toMatchObject({decay: 0, release: 0});
  });

  it('pans a sound of two channels as one of two', () => {
    tone.panner(audio.native);
    expect(audio.made.StereoPanner!.map((node) => { const {channelCount, channelCountMode} = node as unknown as AudioNode; return [channelCount, channelCountMode]; })).toEqual([[2, 'clamped-max']]);
  });

  it('takes a Q in decibels below 0, and a value at an end of its range that 32 bits cannot hold', () => {
    expect(tone.filter(audio.native, {Q: -3}).Q.snapshot.baseValue).toBe(-3);
    expect(holding(-3)).toHaveLength(1);
    const wet = tone.block(audio.native, (context) => {
      const node = new Tone.PingPongDelay({context, wet: 0.1});
      (node.wet as unknown as {input: FakeAudioParam}).input.value = Math.fround(0.1);
      return node;
    }, {parameters: {wet: {range: {min: 0, max: 0.1}}}});
    expect(wet.params.get('wet')!.snapshot.baseValue).toBe(0.1);
  });

  it('gives an effect the defaults it was made with', () => {
    const chain = new InsertChain(audio.native);
    chain.setSlot({id: 'one', recipe: tone.effect(context => new Tone.Filter({context, frequency: 800}), {parameters: {frequency: {range: {min: 20, max: 12_000}}}})});
    expect(chain.instances[0]!.params.get('frequency')!.descriptor.defaultValue).toBe(800);
  });

  it("leaves the page its own state handler, and ends Tone's clock with the AudioContext", () => {
    const own = vi.fn();
    Object.assign(audio, {onstatechange: own});
    const made = tone.contextOf<InstanceType<typeof Tone.Context>>(audio.native), heard = vi.fn();
    made.on('statechange', heard);
    expect((audio as unknown as AudioContext).onstatechange).toBe(own);
    expect(made.clockSource).not.toBe('offline');
    audio.dispatchEvent(new Event('statechange'));
    expect(heard).toHaveBeenCalledOnce();
    expect(made.clockSource).not.toBe('offline');
    audio.state = 'closed';
    audio.dispatchEvent(new Event('statechange'));
    expect(made.clockSource).toBe('offline');

    const offline = new ToneOfflineContext(), rendered = tone.contextOf<InstanceType<typeof Tone.Context>>(offline.native);
    offline.dispatchEvent(new Event('complete'));
    expect(rendered.clockSource).toBe('offline');
  });

  it('connects to native blocks both ways', () => {
    const source = tone.oscillator(audio.native), filter = nativeBlocks.filter(audio.native), level = tone.gain(audio.native);
    source.connect(filter);
    filter.connect(level);
    expect(filter.connect(level.gain, {depth: 0.5}).depth).toBe(0.5);
    expect((source.output as unknown as FakeAudioNode).connections.has(filter.input)).toBe(true);
  });
});

describe('Sound.blocks', () => {
  /** A voice whose blocks tell what is done to them. */
  const voice = (release = 0.5) => {
    const calls: string[] = [];
    const sound = Sound.blocks(({context, frequency, velocity, time}) => {
      const oscillator = nativeBlocks.oscillator(context, {frequency}), envelope = nativeBlocks.envelope(context, {release});
      calls.push(`note ${frequency.toFixed(1)} ${velocity.toFixed(2)} ${time}`);
      for (const [name, block] of Object.entries({oscillator, envelope})) for (const method of ['start', 'stop', 'trigger', 'release', 'dispose']) {
        const own = (block as unknown as Record<string, (...values: number[]) => void>)[method];
        if (own) Object.assign(block, {[method]: (...values: number[]) => { calls.push([name, method, ...values].join(' ')); own.apply(block, values); }});
      }
      oscillator.connect(envelope);
      return [oscillator, envelope];
    });
    const release_ = sound.connect(audio.native.destination);
    return {sound, calls, disconnect: release_};
  };

  it('strikes, lets go and disposes the blocks of each note', () => {
    const {sound, calls} = voice();
    const handle = sound.noteOn(69, 127, 1, 1);
    expect(calls.splice(0)).toEqual(['note 440.0 1.00 1', 'envelope trigger 1 1', 'oscillator start 1']);
    sound.noteOffById(handle, 2);
    expect(calls.splice(0)).toEqual(['envelope release 2', 'oscillator stop 2.5']);
    // A later end does not count, an earlier one does.
    sound.noteOffById(handle, 3);
    expect(calls).toEqual([]);
    sound.noteOffById(handle, 1.5);
    expect(calls.splice(0)).toEqual(['envelope release 1.5', 'oscillator stop 2']);
    const end = audio.made.ConstantSource!.find(node => node.offset.value === 0 && node.stop.mock.calls.some(([time]) => time === 2))!;
    end.onended!();
    expect(calls.splice(0)).toEqual(['oscillator dispose', 'envelope dispose']);
    sound.dispose();
    expect(calls).toEqual([]);
  });

  it('never sounds a note that is taken back before it begins, and ends all with the connection', () => {
    const {sound, calls, disconnect} = voice();
    const later = sound.noteOn(60, 100, 5, 1);
    calls.length = 0;
    sound.cancelScheduledNote(later, 0);
    expect(calls.splice(0)).toEqual(['oscillator dispose', 'envelope dispose']);
    sound.noteOn(60, 100, 0, 1);
    sound.noteOn(64, 100, 0, 1);
    calls.length = 0;
    (disconnect as () => void)();
    expect(calls.filter(call => call.endsWith('dispose'))).toHaveLength(4);
  });

  it('gives every note what the connection shares, and disposes it once', () => {
    const dispose = vi.fn(), seen: unknown[] = [];
    const sound = Sound.blocks(({context, shared}) => { seen.push(shared); return [nativeBlocks.gain(context)]; }, {shared: () => ({lfo: {dispose}, amount: 3})});
    sound.connect(audio.native.destination);
    sound.noteOn(60, 100, 0, 1);
    sound.noteOn(62, 100, 0, 1);
    expect(seen[0]).toBe(seen[1]);
    sound.dispose();
    sound.dispose();
    expect(dispose).toHaveBeenCalledOnce();
  });

  it('plays blocks of Tone.js, and refuses a voice without blocks', () => {
    const sound = Sound.blocks(({context, frequency}) => {
      const oscillator = tone.oscillator(context, {frequency}), envelope = tone.envelope(context);
      oscillator.connect(envelope);
      return [oscillator, envelope];
    });
    sound.connect(audio.native.destination);
    const handle = sound.noteOn(69, 100, 0.1, 1);
    expect(holding(440).length).toBeGreaterThan(0);
    sound.noteOffById(handle, 0.5);
    sound.dispose();
    const empty = Sound.blocks(() => []);
    empty.connect(audio.native.destination);
    expect(() => empty.noteOn(60, 100, 0, 1)).toThrow('returns the blocks');
    expect(() => Sound.blocks(null as never)).toThrow(TypeError);
  });
});
