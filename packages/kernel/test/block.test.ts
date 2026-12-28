import {describe, expect, it, vi} from 'vitest';
import {FakeAudioContext, FakeAudioNode, FakeAudioParam, withoutAutomationRate} from '../../../test/web-audio';
import {connectAudio, nativeBlocks, type AudioBlock, type BlockProvider} from '../src/block';
import {Bus, Channel, CrossFade, Gain, Panner} from '../src/channel';
import {Compressor, Limiter, NoiseGate} from '../src/dynamics';
import {delayEffect} from '../src/effect';
import {DelayLine, Filter} from '../src/filter';
import {AmplitudeEnvelope, ControlLFO} from '../src/modulation';
import {ParamHandle} from '../src/parameter';
import {
  AbsSignal, AddSignal, ClampSignal, CompareSignal, ConstantSignal, MultiplySignal, PowerSignal, ScaleSignal, ShapeSignal, SmoothSignal,
} from '../src/signal';
import {Noise, Oscillator, SampleSource} from '../src/source';

const fake = (node: AudioNode | undefined): FakeAudioNode => node as unknown as FakeAudioNode;
const feeds = (from: AudioNode | undefined, to: unknown): boolean => fake(from).connections.has(to);
/** What an AudioParam holds, rounded to the 32 bits a browser keeps. */
const held = (param: unknown): number => (param as FakeAudioParam).value;

/** The blocks a context makes with their defaults, the ones a provider has and the ones only the browser's nodes give. */
const NAMES = ['oscillator', 'noise', 'constant', 'add', 'multiply', 'scale', 'abs', 'power', 'compare', 'filter', 'delay', 'envelope',
  'gain', 'panner', 'crossFade', 'compressor', 'limiter', 'gate'] as const;
const more: Record<string, (context: BaseAudioContext) => AudioBlock> = {
  clamp: context => new ClampSignal(context), smooth: context => new SmoothSignal(context), shape: context => new ShapeSignal(context, {map: Math.sin}),
  bus: context => new Bus(context), channel: context => new Channel(context),
  sample: context => new SampleSource(context, {buffer: context.createBuffer(1, 10, 48_000)}),
};
const all = Object.entries({...Object.fromEntries(NAMES.map(name => [name, (context: BaseAudioContext) => nativeBlocks[name](context)])), ...more});

describe('a building block (DEC-234)', () => {
  it.each(all)('%s names each parameter as a member too, and leaves nothing connected or bound once disposed', (_name, make) => {
    for (const context of [new FakeAudioContext(), withoutAutomationRate()]) {
      const block = make(context.native), other = new Gain(context.native);
      expect(block.context).toBe(context);
      for (const handle of block.params.handles) {
        expect((block as unknown as Record<string, unknown>)[handle.descriptor.id]).toBe(handle);
        expect(handle.descriptor.label).toBeTruthy();
        expect(handle.descriptor.updateTiming).toBe('scheduled');
      }
      block.connect(other);
      expect(feeds(block.output, other.input)).toBe(true);
      block.dispose();
      block.dispose();
      other.dispose();
      expect(context.nodes.filter(node => node.connections.size)).toEqual([]);
      expect(block.params.handles.every(handle => handle.snapshot.disposed)).toBe(true);
      expect(() => block.connect(other)).toThrow('disposed');
    }
  });

  it('refuses a value outside its range before it makes a sound', () => {
    const {native} = new FakeAudioContext();
    expect(() => new Panner(native, {pan: 2})).toThrow(RangeError);
    expect(() => new Oscillator(native, {frequency: NaN})).toThrow(RangeError);
    expect(() => new Oscillator(native, {type: 'saw' as never})).toThrow('sawtooth');
    expect(() => new Oscillator(native, {type: 'sine', partials: [1]})).toThrow('without a type');
    expect(() => new Noise(native, {type: 'blue' as never})).toThrow('white, pink or brown');
    expect(() => new Filter(native, {rolloff: -36 as never})).toThrow('-48');
    expect(() => new DelayLine(native, {time: 2, maxTime: 1})).toThrow(RangeError);
    expect(() => new ScaleSignal(native, {inMin: 1, inMax: 1})).toThrow('two different ends');
    expect(() => new ShapeSignal(native, {map: () => NaN})).toThrow('finite');
    expect(() => new AmplitudeEnvelope(native, {sustain: 2})).toThrow('sustain');
    expect(() => new Compressor(native, {ratio: 0})).toThrow(RangeError);
    expect(() => new NoiseGate(native, {smoothing: 0})).toThrow(RangeError);
  });
});

describe('NoiseGate', () => {
  it('compares each channel for itself and opens for all of them, so that a sound on one side passes whole', () => {
    const context = new FakeAudioContext(), gate = new NoiseGate(context.native);
    // On the way to the level of the gate the channels become one, behind the comparison of each.
    const before = (node: unknown): FakeAudioNode[] => context.nodes.filter(other => other.connections.has(node));
    const mixed = context.nodes.filter(node => (node as unknown as AudioNode).channelCountMode === 'explicit' && (node as unknown as AudioNode).channelCount === 1);
    expect(mixed).toHaveLength(1);
    expect(before(mixed[0]).every(node => node.curve !== null)).toBe(true);
    gate.dispose();
    expect(context.nodes.filter(node => node.connections.size)).toEqual([]);
  });
});

describe('connectAudio', () => {
  it('counts equal connections and cuts at the last lease, to a node and to a native parameter', () => {
    const context = new FakeAudioContext(), a = new Gain(context.native), b = new Gain(context.native), target = context.native.createGain();
    for (const destination of [b, target, target.gain] as const) {
      const native = 'input' in destination ? destination.input : destination;
      const first = connectAudio(a, destination), second = connectAudio(a, destination);
      first.release();
      first.release();
      expect(feeds(a.output, native)).toBe(true);
      second.release();
      expect(feeds(a.output, native)).toBe(false);
    }
  });

  it.each(all)('lets go of what %s fed once it is disposed, though the browser has cut it already', (_name, make) => {
    const context = new FakeAudioContext(), target = context.native.createGain();
    for (const destination of [target, target.gain]) {
      const source = make(context.native), lease = connectAudio(source, destination);
      source.dispose();
      fake(source.output).disconnect();
      expect(() => lease.release()).not.toThrow();
    }
  });

  it('still tells of a cut the browser refuses for another reason', () => {
    const context = new FakeAudioContext(), source = new Gain(context.native);
    for (const destination of [context.native.createGain(), context.native.createGain().gain]) {
      const lease = connectAudio(source, destination);
      vi.spyOn(fake(source.output), 'disconnect').mockImplementationOnce(() => { throw new Error('refused'); });
      expect(() => lease.release()).toThrow('refused');
    }
  });

  it('scales by a depth, on a way of its own', () => {
    const context = new FakeAudioContext(), a = new Gain(context.native), b = new Gain(context.native);
    const lease = a.connect(b, {depth: -0.5});
    const [way] = [...fake(a.output).connections] as FakeAudioNode[];
    expect(way!.gain.value).toBe(-0.5);
    expect(way!.connections.has(b.input)).toBe(true);
    lease.release();
    expect(way!.connections.size + fake(a.output).connections.size).toBe(0);
    expect(() => a.connect(b, {depth: Infinity})).toThrow(RangeError);
  });

  it('adds a signal to a parameter as it is, times the depth, whatever range its source states', () => {
    const context = new FakeAudioContext(), filter = new Filter(context.native);
    const sources = [new ConstantSignal(context.native), new ScaleSignal(context.native, {outMin: 200, outMax: 800}),
      new ScaleSignal(context.native, {outMin: -3, outMax: 1}), new ControlLFO(context.native), new ControlLFO(context.native).signal, context.native.createGain()];
    for (const source of sources) {
      const mapping = connectAudio(source, filter.detune, {depth: 1200});
      expect(mapping.depth).toBeCloseTo(1200, 9);
      const output = source instanceof FakeAudioNode ? source : (source as {signal?: {output: AudioNode}}).signal?.output ?? (source as {output: AudioNode}).output;
      const scale = [...fake(output as AudioNode).connections].at(-1) as FakeAudioNode;
      expect(scale.gain.value).toBeCloseTo(1200, 9);
      mapping.setDepth(300);
      expect([scale.gain.value, mapping.depth]).toEqual([expect.closeTo(300, 9), expect.closeTo(300, 9)]);
      expect(filter.detune.modulations).toHaveLength(1);
      mapping.release();
      expect(mapping.active).toBe(false);
    }
    // The parameter shows where a signal that is never negative takes it.
    filter.detune.setBaseValue(100);
    connectAudio(sources[1]!, filter.detune);
    expect(filter.detune.snapshot.modulationRange).toEqual({min: 100, max: 900});
  });

  it('allows a loop, and refuses a source as a destination, another context and what is neither', () => {
    const context = new FakeAudioContext(), delay = new DelayLine(context.native), feedback = new Gain(context.native, {gain: 0.5});
    delay.connect(feedback);
    feedback.connect(delay);
    feedback.connect(feedback, {depth: 0.1});
    expect(feeds(feedback.output, delay.input)).toBe(true);
    expect(() => delay.connect(new Oscillator(context.native))).toThrow('no input');
    expect(() => delay.connect(new Gain(new FakeAudioContext().native))).toThrow('same context');
    expect(() => connectAudio({} as never, delay)).toThrow(TypeError);
    expect(() => connectAudio(delay, null as never)).toThrow(TypeError);
  });
});

describe('sources', () => {
  it('make a new node for each start, moved by the same parameters, and take it down when it ends', () => {
    const context = new FakeAudioContext(), oscillator = new Oscillator(context.native, {type: 'square', frequency: 220});
    oscillator.start(1);
    const [first] = context.createOscillator.mock.results.map(result => result.value as FakeAudioNode);
    expect(first!.type).toBe('square');
    expect(held(first!.frequency)).toBe(220);
    expect(first!.start).toHaveBeenCalledWith(1);
    oscillator.frequency.setBaseValue(330);
    expect(held(first!.frequency)).toBe(330);
    oscillator.stop(2);
    first!.onended!();
    expect(first!.connections.size).toBe(0);
    context.currentTime = 3;
    oscillator.start();
    const second = context.createOscillator.mock.results[1]!.value as FakeAudioNode;
    expect(second.start).toHaveBeenCalledWith(3);
    expect(held(second.frequency)).toBe(330);
    oscillator.frequency.setBaseValue(440);
    expect(held(first!.frequency)).toBe(330);
    oscillator.dispose();
    expect(second.stop).toHaveBeenCalled();
    expect(() => oscillator.start()).toThrow('disposed');
  });

  it('sound once at a time: a start ends the one before it and ends where a later one begins', () => {
    const context = new FakeAudioContext(), oscillator = new Oscillator(context.native);
    const node = (index: number) => context.createOscillator.mock.results[index]!.value as FakeAudioNode;
    oscillator.start(1);
    oscillator.start(5);
    expect(node(0).stop).toHaveBeenLastCalledWith(5);
    oscillator.start(3);
    expect(node(0).stop).toHaveBeenLastCalledWith(3);
    expect(node(2).stop).toHaveBeenLastCalledWith(5);
    oscillator.stop(6);
    expect(node(1).stop).toHaveBeenLastCalledWith(6);
    // The others end sooner already.
    expect(node(0).stop).toHaveBeenCalledTimes(2);
    expect(node(2).stop).toHaveBeenCalledTimes(1);
    expect(() => oscillator.start(-1)).toThrow(RangeError);
  });

  it('take partials with the loudest point at 1, and noise that a seed repeats', () => {
    const context = new FakeAudioContext({sampleRate: 1000});
    new Oscillator(context.native, {partials: [1, 0, 0.5]}).start();
    expect(context.createPeriodicWave).toHaveBeenCalledWith(new Float32Array(4), Float32Array.from([0, 1, 0, 0.5]));
    const samples = (options: ConstructorParameters<typeof Noise>[1]) => {
      const noise = new Noise(context.native, options);
      noise.start();
      const node = context.createBufferSource.mock.results.at(-1)!.value as FakeAudioNode;
      return (node.buffer as AudioBuffer).getChannelData(0);
    };
    for (const type of ['white', 'pink', 'brown'] as const) {
      const once = samples({type, seed: 4});
      expect(samples({type, seed: 4})).toEqual(once);
      expect(samples({type, seed: 5})).not.toEqual(once);
      expect(Math.max(...once.map(Math.abs))).toBeLessThanOrEqual(1);
      expect(Math.max(...once.map(Math.abs))).toBeGreaterThan(0.95);
      expect(samples({type})).toBe(samples({type}));
    }
  });

  it('play a part of an AudioBuffer', () => {
    const context = new FakeAudioContext(), buffer = context.native.createBuffer(1, 48_000, 48_000);
    const make = context.createBufferSource.getMockImplementation()!;
    context.createBufferSource.mockImplementation(() => { const node = make(); node.playbackRate.automationRate = 'k-rate'; return node; });
    const source = new SampleSource(context.native, {buffer, loop: true, loopStart: 0.25, playbackRate: 2});
    source.start(1, 0.5);
    source.start(2, 0.5, 0.1);
    const nodes = context.createBufferSource.mock.results.map(result => result.value as FakeAudioNode & {loop: boolean; loopStart: number; loopEnd: number});
    expect(nodes[0]).toMatchObject({buffer, loop: true, loopStart: 0.25, loopEnd: 1});
    expect(held(nodes[0]!.playbackRate)).toBe(2);
    expect(nodes[0]!.start).toHaveBeenCalledWith(1, 0.5);
    expect(nodes[1]!.start).toHaveBeenCalledWith(2, 0.5, 0.1);
    expect(() => source.start(0, 2)).toThrow(RangeError);
    expect(() => new SampleSource(context.native, {} as never)).toThrow('AudioBuffer');
  });
});

describe('signals', () => {
  /** What a shaper of the block gives for one input, as a WaveShaperNode reads its curve. */
  const shaped = (context: FakeAudioContext, block: AudioBlock, input: number): number => {
    const curve = fake(block.output).curve as Float32Array;
    const centre = context.createConstantSource.mock.results.at(-1)!.value as FakeAudioNode;
    const x = Math.min(1, Math.max(-1, input * fake(block.input).gain.value + centre.offset.value));
    const place = (x + 1) / 2 * (curve.length - 1), index = Math.min(curve.length - 2, Math.floor(place));
    return curve[index]! + (curve[index + 1]! - curve[index]!) * (place - index);
  };

  it('shape a signal over the range they state, and hold it at the ends', () => {
    const context = new FakeAudioContext(), {native} = context;
    const cases: Array<[AudioBlock | (() => AudioBlock), Array<[number, number]>]> = [
      [() => new ClampSignal(native), [[-1, 0], [0.3, 0.3], [2, 1]]],
      [() => new ClampSignal(native, {min: -5, max: 20}), [[-9, -5], [7, 7], [50, 20]]],
      [() => new AbsSignal(native, {max: 10}), [[-4, 4], [0, 0], [30, 10]]],
      [() => new PowerSignal(native, {exponent: 3}), [[0.5, 0.125], [-0.5, 0.125], [1, 1]]],
      [() => new ShapeSignal(native, {map: value => value * value, min: 0, max: 5}), [[3, 9], [-1, 0], [8, 25]]],
    ];
    for (const [make, values] of cases) {
      const block = (make as () => AudioBlock)();
      for (const [input, output] of values) expect(shaped(context, block, input)).toBeCloseTo(output, 4);
    }
    expect(new ShapeSignal(native, {map: value => value * 3}).range).toEqual({min: -3, max: 3});
  });

  it('have the numbers they add, multiply by and compare with as parameters', () => {
    const {native} = new FakeAudioContext();
    expect(held(fake(new ConstantSignal(native, {value: 3}).output).offset)).toBe(3);
    expect(new AddSignal(native, {value: 2}).value.snapshot.baseValue).toBe(2);
    expect(held(fake(new MultiplySignal(native, {factor: -1}).output).gain)).toBe(-1);
    expect(new CompareSignal(native, {threshold: 0.3}).threshold.snapshot.baseValue).toBe(0.3);
    const scale = new ScaleSignal(native, {inMin: -1, outMin: 800, outMax: 200});
    expect(held(fake(scale.input).gain)).toBe(-300);
    expect(scale.range).toEqual({min: 200, max: 800});
  });
});

describe('filters, levels and dynamics', () => {
  it('makes a steeper filter of several, moved together', () => {
    const context = new FakeAudioContext(), filter = new Filter(context.native, {type: 'highpass', rolloff: -48, frequency: 500});
    const stages = context.createBiquadFilter.mock.results.map(result => result.value as FakeAudioNode);
    expect(stages.map(stage => stage.type)).toEqual(Array(4).fill('highpass'));
    expect(stages.slice(1).every((stage, index) => stages[index]!.connections.has(stage))).toBe(true);
    filter.frequency.setBaseValue(700);
    expect(stages.map(stage => held(stage.frequency))).toEqual([700, 700, 700, 700]);
  });

  it('fades between two sounds at equal power', () => {
    const context = new FakeAudioContext(), fade = new CrossFade(context.native);
    const curves = context.createWaveShaper.mock.results.map(result => (result.value as FakeAudioNode).curve as Float32Array);
    const at = (curve: Float32Array, value: number) => curve[Math.round((value + 1) / 2 * (curve.length - 1))]!;
    for (const value of [0, 0.25, 0.5, 1]) expect(at(curves[0]!, value) ** 2 + at(curves[1]!, value) ** 2).toBeCloseTo(1, 6);
    expect([at(curves[0]!, 0), at(curves[1]!, 1)]).toEqual([1, 1]);
    expect(fade.input).toBe(fade.a);
  });

  it('sends from before or after the fader, mutes without touching the gain, and gives sends back', () => {
    const context = new FakeAudioContext(), channel = new Channel(context.native, {gain: 0.5, muted: true}), bus = new Bus(context.native);
    const pre = channel.send(bus, {tap: 'pre', level: 0.2}), post = channel.send(bus);
    expect(fake(channel.inserts.output).connections.size).toBe(2);
    expect(fake(channel.output).connections.size).toBe(1);
    expect([pre.level.snapshot.baseValue, post.level.snapshot.baseValue]).toEqual([0.2, 1]);
    channel.setMuted(false);
    expect([channel.muted, channel.gain.snapshot.baseValue]).toEqual([false, 0.5]);
    post.release();
    expect(fake(channel.output).connections.size).toBe(0);
    bus.inserts.setSlot({id: 'echo', recipe: delayEffect()});
    channel.dispose();
    expect(pre.active).toBe(false);
    expect(() => new Channel(context.native).send(bus, {tap: 'mid' as never})).toThrow('pre or post');
  });

  it('keeps the browser’s compressor and a limiter apart', () => {
    const {native} = new FakeAudioContext();
    expect(new Compressor(native, {ratio: 4}).params.handles.map(handle => handle.descriptor.id)).toEqual(['threshold', 'knee', 'ratio', 'attack', 'release']);
    const limiter = new Limiter(native, {threshold: -6});
    expect([held(fake(limiter.input).ratio), held(fake(limiter.input).threshold)]).toEqual([20, -6]);
  });
});

describe('an amplitude envelope', () => {
  it('is silent until it is triggered, and takes a time that has just passed as now', () => {
    const context = new FakeAudioContext({currentTime: 2}), envelope = new AmplitudeEnvelope(context.native, {attack: 0, release: 1});
    expect(envelope.stages).toEqual({attack: 0, decay: 0.1, sustain: 0.7, release: 1});
    expect(held(fake(envelope.input).gain)).toBe(0);
    envelope.trigger(1.9, 0.5);
    const {offset} = context.createConstantSource.mock.results[0]!.value as FakeAudioNode;
    expect(offset.setValueAtTime).toHaveBeenCalledWith(0.5, 2);
    envelope.release(3);
    expect(offset.linearRampToValueAtTime).toHaveBeenLastCalledWith(0, 4);
    expect(() => envelope.trigger(3, 2)).toThrow('velocity');
  });

  it('plays a late note while the clock goes on between two lines of one task, as Chromium\'s does', () => {
    const context = new FakeAudioContext({currentTime: 2}), envelope = new AmplitudeEnvelope(context.native, {attack: 0});
    let reads = 0;
    Object.defineProperty(context, 'currentTime', {get: () => 2 + reads++ * 128 / 48000});
    expect(() => { envelope.trigger(1.9); envelope.release(1.95); }).not.toThrow();
  });
});

describe('ParamHandle.rampTo', () => {
  it('ramps from the value it has, at once or later, and needs a context', () => {
    const context = new FakeAudioContext({currentTime: 1}), gain = new Gain(context.native, {gain: 0.5});
    gain.gain.rampTo(1, 2);
    const {offset} = context.createConstantSource.mock.results[0]!.value as FakeAudioNode;
    expect(offset.linearRampToValueAtTime).toHaveBeenLastCalledWith(1, 3);
    context.currentTime = 2;
    expect(gain.gain.snapshot.baseValue).toBe(0.75);
    gain.gain.rampTo(0.1, 1, {at: 4, shape: 'exponential'});
    expect(offset.setValueAtTime).toHaveBeenLastCalledWith(0.75, 4);
    expect(offset.exponentialRampToValueAtTime).toHaveBeenLastCalledWith(0.1, 5);
    gain.gain.rampTo(0.3, 0);
    expect(gain.gain.snapshot.baseValue).toBe(0.3);
    expect(() => gain.gain.rampTo(1, -1)).toThrow(RangeError);
    expect(() => gain.gain.rampTo(1, 1, {shape: 'curve' as never})).toThrow(TypeError);
    const free = new ParamHandle({id: 'free', unit: 'ratio', range: {min: 0, max: 1}, defaultValue: 0, updateTiming: 'scheduled', modulation: 'audio-rate'});
    expect(() => free.rampTo(1, 1)).toThrow('belongs to no AudioContext');
  });
});

describe('a provider', () => {
  it('has every kind of block, and gives way to another for one of them', () => {
    const {native} = new FakeAudioContext();
    expect(Object.keys(nativeBlocks).filter(name => !['name', 'effects'].includes(name)).sort()).toEqual([...NAMES].sort());
    const gain = vi.fn(nativeBlocks.gain), mixed: BlockProvider = {...nativeBlocks, name: 'mine', gain};
    mixed.gain(native, {gain: 2}).connect(mixed.filter(native));
    expect(gain).toHaveBeenCalledOnce();
    expect(Object.keys(nativeBlocks.effects)).toEqual(['delay', 'reverb', 'chorus', 'distortion']);
  });
});
