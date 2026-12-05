import {describe, expect, it} from 'vitest';
import {FakeAudioContext, type FakeAudioNode} from '../../../test-support/web-audio';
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
  tremoloEffect,
} from '../src/effect';

/** Attributes as an element would read them. */
const attributes = (values: Record<string, string>) => (name: string): string | null => values[name] ?? null;

/** What each type exposes to a panel, in order (DEC-150). */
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

describe('the effects both families insert (DEC-150)', () => {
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
});
