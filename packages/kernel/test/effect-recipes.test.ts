import {describe, expect, it} from 'vitest';
import {FakeAudioContext, withoutAutomationRate, type FakeAudioNode} from '../../../test/web-audio';
import {
  EFFECT_ATTRIBUTES,
  EFFECT_TYPES,
  InsertChain,
  bitcrusherEffect,
  chorusEffect,
  delayEffect,
  effectFromAttributes,
  filterEffect,
  gainEffect,
  reverbEffect,
  reverbImpulse,
  tremoloEffect,
} from '../src/effect';

/** Attributes as an element would read them. */
const attributes = (values: Record<string, string>) => (name: string): string | null => values[name] ?? null;

/** What each type exposes to a panel, in order (DEC-158). */
const PARAMETERS: Readonly<Record<string, readonly string[]>> = {
  gain: ['gain'],
  panner: ['pan'],
  filter: ['frequency', 'Q', 'gain'],
  delay: ['time', 'feedback', 'wet', 'dry'],
  reverb: ['wet', 'dry'],
  compressor: ['threshold', 'knee', 'ratio', 'attack', 'release'],
  limiter: ['threshold', 'ratio'],
  tremolo: ['rate', 'depth'],
  chorus: ['rate', 'depth', 'wet'],
  distortion: ['drive', 'wet', 'dry'],
  bitcrusher: ['wet', 'dry'],
};

describe('the effects both families insert (DEC-158)', () => {
  it('offers eleven types, each building the parameters it describes, every one with a unit and a sweep', () => {
    expect([...EFFECT_TYPES]).toEqual(Object.keys(PARAMETERS));
    for (const type of EFFECT_TYPES) {
      const context = new FakeAudioContext();
      const {recipe} = effectFromAttributes(attributes({type}));
      expect(context.nodes, `${type} stays lazy`).toHaveLength(0);
      const nodes = recipe.createAudioNodes(context.native);
      expect(Object.keys(nodes.params ?? {}), type).toEqual(PARAMETERS[type]);
      expect(Object.keys(recipe.parameterDescriptors ?? {}), type).toEqual(PARAMETERS[type]);
      for (const [name, descriptor] of Object.entries(recipe.parameterDescriptors ?? {})) {
        expect(descriptor.unit, `${type} ${name}`).toBeTruthy();
        expect(descriptor.displayRange!.min, `${type} ${name}`).toBeLessThan(descriptor.displayRange!.max);
        expect(descriptor.step, `${type} ${name}`).toBeGreaterThan(0);
      }
      nodes.dispose?.();
    }
  });

  it('takes down only the edges it made, and stops its oscillators, once', () => {
    const context = new FakeAudioContext();
    const nodes = chorusEffect().createAudioNodes(context.native);
    const input = nodes.input as unknown as FakeAudioNode;
    // A host's own branch from the effect's input survives its disposal.
    const host = new FakeAudioContext().destination;
    input.connect(host);
    const oscillator = context.nodes.find((node) => node.type === 'sine')!;
    expect(oscillator.start).toHaveBeenCalledOnce();
    nodes.dispose!();
    nodes.dispose!();
    expect(oscillator.stop).toHaveBeenCalledOnce();
    expect([...input.connections]).toEqual([host]);
    for (const node of context.nodes) if (node !== input) expect([...node.connections], 'every internal edge is gone').toEqual([]);

    const tremolo = tremoloEffect({frequency: 3}).createAudioNodes(context.native);
    expect(tremolo.params!.rate!.value).toBe(3);
    tremolo.dispose!();
  });

  it('takes a tremolo\'s level down by its depth and no further: never under zero, whatever the depth', () => {
    /** The lowest and highest gain a built tremolo reaches, read off its graph. */
    const reach = (depth: number | undefined, turnedTo?: number): number[] => {
      const context = new FakeAudioContext();
      const nodes = tremoloEffect(depth === undefined ? {} : {depth}).createAudioNodes(context.native);
      if (turnedTo !== undefined) nodes.params!.depth!.value = turnedTo;
      const level = (nodes.input as unknown as FakeAudioNode).gain;
      // What swings the level: the gain whose parameter is `depth`, fed by the oscillator through a curve, or as it is.
      const amount = context.nodes.find((node) => node.gain === (nodes.params!.depth as unknown))!;
      expect([...amount.connections]).toEqual([level]);
      const curve = context.nodes.find((node) => node.curve)?.curve as Float32Array | undefined;
      const [trough, crest] = curve ? [curve[0]!, curve[curve.length - 1]!] : [-1, 1];
      nodes.dispose!();
      return [level.value + amount.gain.value * trough, level.value + amount.gain.value * crest].map((value) => Math.round(value * 1000) / 1000);
    };
    expect(reach(undefined)).toEqual([0.5, 1]);
    expect(reach(0.25)).toEqual([0.75, 1]);
    // At its deepest the level reaches silence and comes back: it is never turned over.
    expect(reach(1)).toEqual([0, 1]);
    // The parameter a panel turns is the whole depth: turned from 0.5 to 1, the level still tops at 1.
    expect(reach(0.5, 1)).toEqual([0, 1]);
    expect(reach(0.5, 0)).toEqual([1, 1]);
  });

  it('builds a delay, a filter and a gain with the values given, and a crusher with its curve', () => {
    const context = new FakeAudioContext();
    const delay = delayEffect({delaySeconds: 0.5, feedback: 0.2, wet: 0.4, dry: 0.9}).createAudioNodes(context.native);
    expect(['time', 'feedback', 'wet', 'dry'].map((name) => delay.params![name]!.value)).toEqual([0.5, 0.2, 0.4, 0.9]);
    expect(delayEffect({delaySeconds: 2}).parameterDescriptors!.time!.range).toEqual({min: 0, max: 3});
    const filter = filterEffect({type: 'peaking', frequency: 800, gain: 6}).createAudioNodes(context.native);
    expect([filter.params!.frequency!.value, filter.params!.gain!.value]).toEqual([800, 6]);
    expect(filterEffect({type: 'peaking'}).parameterDescriptors!.Q!.unit).toBe('ratio');
    expect(gainEffect(1.5).createAudioNodes(context.native).params!.gain!.value).toBe(1.5);
    const crusher = bitcrusherEffect({bits: 2}).createAudioNodes(context.native);
    const shaper = context.nodes.find((node) => node.curve)!;
    expect(new Set(Array.from(shaper.curve as Float32Array).map((value) => value.toFixed(3))).size).toBe(4);
    crusher.dispose!();
  });

  it('gives a length no browser holds the longest it does, and leaves every shorter one as it is', () => {
    /** A context as a browser has it: a delay line is shorter than three minutes. The rate is low, so that an hour is a small list. */
    const browser = () => {
      const context = new FakeAudioContext({sampleRate: 100});
      context.createDelay.mockImplementation(((most: number) => {
        if (!(most > 0 && most < 180)) throw new DOMException('The max delay time provided is outside the range (0, 180).', 'NotSupportedError');
        return new FakeAudioContext().createGain();
      }) as never);
      return context;
    };
    /** The delay a recipe is built with, the longest its line holds, and the range of its parameter. */
    const delay = (delaySeconds: number) => {
      const context = browser(), effect = delayEffect({delaySeconds}), {params} = effect.createAudioNodes(context.native);
      return [params!.time!.value, context.createDelay.mock.calls[0]![0 as never], effect.parameterDescriptors!.time!.range];
    };
    expect(delay(2)).toEqual([2, 3, {min: 0, max: 3}]);
    expect(delay(170)).toEqual([170, 171, {min: 0, max: 171}]);
    for (const long of [1e9, 180, 178.5]) expect(delay(long)).toEqual([Math.min(long, 179), 179, {min: 0, max: 179}]);
    expect(delay(-3)).toEqual([0, 1, {min: 0, max: 1}]);
    /** How long a reverb's tail is. */
    const tail = (seconds?: number) => {
      const context = browser();
      reverbEffect({seconds}).createAudioNodes(context.native);
      return context.createBuffer.mock.results[0]!.value.duration;
    };
    expect([undefined, 0.01, 0.5, 12, 60, 3600, 1e9].map(tail)).toEqual([1.8, 0.1, 0.5, 12, 60, 60, 60]);
    // A panel offers what the effect reaches.
    expect(effectFromAttributes(attributes({type: 'delay', time: '1000000000'})).parameterDescriptors.time!.range).toEqual({min: 0, max: 179});
    expect(effectFromAttributes(attributes({type: 'delay', time: '5'})).parameterDescriptors.time!.range).toEqual({min: 0, max: 5});
  });

  it('lets a reverb die away evenly, from its full level to nothing', () => {
    const impulse = reverbImpulse(new FakeAudioContext({sampleRate: 48_000}).native, {seconds: 2, decay: 3});
    for (const channel of [0, 1]) {
      const data = impulse.getChannelData(channel);
      /** The loudest sample of 100 ms from `at` on, beside the level there. */
      const loudest = (at: number) => Math.max(...data.subarray(at * 48_000, (at + 0.1) * 48_000).map(Math.abs)) / (1 - at / 2) ** 3;
      for (const at of [0, 0.5, 1, 1.5]) { expect(loudest(at)).toBeGreaterThan(0.9); expect(loudest(at)).toBeLessThanOrEqual(1); }
      expect(Math.abs(data.at(-1)!)).toBeLessThan(1e-6);
    }
    expect(impulse.getChannelData(0)[100]).not.toBe(impulse.getChannelData(1)[100]);
  });

  it('reads a declaration\'s attributes: its type, a label by type, and ranges that hold a declared value', () => {
    expect(EFFECT_ATTRIBUTES).toContain('filter-type');
    const declared = effectFromAttributes(attributes({type: 'filter', 'filter-type': 'lowshelf', frequency: '15000', gain: '-30'}));
    expect([declared.type, declared.recipe.label]).toEqual(['filter', 'filter']);
    // The declared values lie outside the sweep, so the range grows to hold them; a filter's gain is in dB.
    expect(declared.parameterDescriptors.frequency).toMatchObject({label: 'frequency', unit: 'Hz', range: {min: 20, max: 15000}});
    expect(declared.parameterDescriptors.gain).toMatchObject({unit: 'dB', range: {min: -30, max: 24}});
    // A tremolo's rate is set by `frequency`.
    expect(effectFromAttributes(attributes({type: 'tremolo', frequency: '20'})).parameterDescriptors.rate!.range).toEqual({min: 0.1, max: 20});
    expect(effectFromAttributes(attributes({})).type).toBe('gain');
  });

  it('names the declaration in what it refuses', () => {
    expect(() => effectFromAttributes(attributes({type: 'flanger'}), 'audio-effect')).toThrow('Unknown audio-effect type: flanger');
    expect(() => effectFromAttributes(attributes({type: 'filter', 'filter-type': 'comb'}), 'score-effect')).toThrow('Unknown score-effect filter-type: comb');
    expect(() => effectFromAttributes(attributes({type: 'delay', time: 'soon'}), 'audio-effect')).toThrow('audio-effect time must be a finite number.');
  });

  it('goes into an insert chain with its parameters live', () => {
    const context = new FakeAudioContext();
    const chain = new InsertChain(context.native);
    const declared = effectFromAttributes(attributes({type: 'compressor', threshold: '-12'}));
    chain.setSlot({id: 'one', recipe: declared.recipe, parameterDescriptors: declared.parameterDescriptors});
    const threshold = chain.instances[0]!.params.get('threshold')!;
    expect([threshold.descriptor.label, threshold.descriptor.unit, threshold.snapshot.baseValue]).toEqual(['threshold', 'dB', -12]);
    chain.dispose();
  });

  it('takes modulation and automation in a browser that does not say how often it reads a parameter', () => {
    const context = withoutAutomationRate();
    const chain = new InsertChain(context.native);
    chain.setSlot({id: 'filter', recipe: filterEffect()});
    chain.setSlot({id: 'compressor', recipe: effectFromAttributes(attributes({type: 'compressor'})).recipe});
    // The specification reads a parameter every sample, and a compressor's once a block.
    const rates = chain.instances.map(instance => [...instance.params].map(handle => [handle.descriptor.id, handle.descriptor.updateTiming, handle.descriptor.modulation]));
    expect(rates).toEqual([
      ['frequency', 'Q', 'gain'].map(id => [id, 'scheduled', 'audio-rate']),
      ['threshold', 'knee', 'ratio', 'attack', 'release'].map(id => [id, 'scheduled', 'control-rate']),
    ]);
    const frequency = chain.instances[0]!.params.get('frequency')!, threshold = chain.instances[1]!.params.get('threshold')!;
    const output = context.native.createGain(), range = {min: -1, max: 1};
    expect(frequency.connectModulation({output, rate: 'a-rate', range}, {depth: 500}).active).toBe(true);
    expect(frequency.snapshot.modulationRange).toEqual({min: 500, max: 1500});
    expect(threshold.connectModulation({output, rate: 'k-rate', range}, {depth: 6}).active).toBe(true);
    chain.dispose();
  });

  it('offers no modulation of something that only looks like a parameter of the browser', () => {
    const context = new FakeAudioContext();
    const chain = new InsertChain(context.native);
    const input = context.native.createGain(), amount = {value: 0.5, defaultValue: 0.5, minValue: 0, maxValue: 1};
    chain.setSlot({id: 'own', recipe: {createAudioNodes: () => ({input, output: input, params: {amount: amount as unknown as AudioParam}})}});
    const handle = chain.instances[0]!.params.get('amount')!;
    expect([handle.descriptor.updateTiming, handle.descriptor.modulation]).toEqual(['synchronous', 'none']);
    handle.setBaseValue(1);
    expect(amount.value).toBe(1);
    chain.dispose();
  });
});
