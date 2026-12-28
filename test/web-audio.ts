// A stand-in Web Audio graph shared by every workspace's tests (DEC-094).
// jsdom has no AudioContext; tests that only need a graph to be built, cabled
// and torn down use this one instead of each writing its own. It plays
// nothing and computes nothing: analysers read silence, parameters keep the
// value last set, and every node remembers what it is connected to.
//
// Import it by relative path from a test (`../../../test/web-audio`).
// It is test code: no package source imports it and it is never published.
import {vi} from 'vitest';

/** An AudioParam that keeps its value and records automation calls. */
export class FakeAudioParam {
  value: number;
  readonly defaultValue: number;
  readonly minValue = -3.4028234663852886e38;
  readonly maxValue = 3.4028234663852886e38;
  automationRate: AutomationRate = 'a-rate';
  readonly setValueAtTime = vi.fn((value: number) => { this.value = value; return this; });
  readonly linearRampToValueAtTime = vi.fn((value: number) => { this.value = value; return this; });
  readonly exponentialRampToValueAtTime = vi.fn((value: number) => { this.value = value; return this; });
  readonly setTargetAtTime = vi.fn((value: number) => { this.value = value; return this; });
  readonly cancelScheduledValues = vi.fn(() => this);
  readonly cancelAndHoldAtTime = vi.fn(() => this);
  constructor(value = 0) { this.value = value; this.defaultValue = value; }
}

/** Any node: it records its outgoing connections, and owns every parameter a node of its kind may have. */
export class FakeAudioNode {
  readonly connections = new Set<unknown>();
  readonly gain = new FakeAudioParam(1);
  readonly offset = this.gain;
  readonly frequency = new FakeAudioParam(440);
  readonly detune = new FakeAudioParam(0);
  readonly Q = new FakeAudioParam(1);
  readonly pan = new FakeAudioParam(0);
  readonly delayTime = new FakeAudioParam(0);
  readonly playbackRate = new FakeAudioParam(1);
  // A dynamics compressor's, at the browser's defaults.
  readonly threshold = new FakeAudioParam(-24);
  readonly knee = new FakeAudioParam(30);
  readonly ratio = new FakeAudioParam(12);
  readonly attack = new FakeAudioParam(0.003);
  readonly release = new FakeAudioParam(0.25);
  type = '';
  buffer: unknown = null;
  curve: unknown = null;
  oversample = 'none';
  fftSize = 2048;
  frequencyBinCount = 1024;
  readonly start = vi.fn();
  readonly stop = vi.fn();
  readonly setPeriodicWave = vi.fn();
  onended: (() => void) | null = null;
  constructor(readonly context: FakeAudioContext) {}
  /** The same set as `connections`, under the name some tests use. */
  get edges(): Set<unknown> { return this.connections; }
  connect<T>(destination: T): T { this.connections.add(destination); return destination; }
  disconnect(destination?: unknown): void {
    if (destination === undefined) this.connections.clear();
    // As a browser does, which knows no cut that has nothing to cut.
    else if (!this.connections.delete(destination)) throw new DOMException('the given destination is not connected.', 'InvalidAccessError');
  }
  getFloatTimeDomainData(values: Float32Array): void { values.fill(0); }
  getByteTimeDomainData(values: Uint8Array): void { values.fill(128); }
  getByteFrequencyData(values: Uint8Array): void { values.fill(0); }
  getFloatFrequencyData(values: Float32Array): void { values.fill(-100); }
}

/** A buffer whose channels are real arrays. */
export function fakeAudioBuffer(numberOfChannels: number, length: number, sampleRate: number) {
  const channels = Array.from({length: numberOfChannels}, () => new Float32Array(length));
  return {
    numberOfChannels, length, sampleRate, duration: length / sampleRate,
    getChannelData: (index: number) => channels[index]!,
    copyFromChannel: (target: Float32Array, index: number, offset = 0) => target.set(channels[index]!.subarray(offset, offset + target.length)),
    copyToChannel: (source: Float32Array, index: number, offset = 0) => channels[index]!.set(source, offset),
  };
}

/**
 * A context whose factories are spies that make {@link FakeAudioNode}s and
 * list them in `nodes`, so a test can count what was built or check that
 * everything was disconnected. Pass `native` where code wants a real context.
 */
export class FakeAudioContext extends EventTarget {
  currentTime = 0;
  state: AudioContextState = 'running';
  sampleRate = 48_000;
  readonly nodes: FakeAudioNode[] = [];
  readonly destination = new FakeAudioNode(this);
  readonly resume = vi.fn(async () => { this.state = 'running'; });
  readonly suspend = vi.fn(async () => { this.state = 'suspended'; });
  readonly close = vi.fn(async () => { this.state = 'closed'; });
  readonly createGain = vi.fn(() => this.node());
  readonly createAnalyser = vi.fn(() => this.node());
  readonly createConstantSource = vi.fn(() => this.node());
  readonly createOscillator = vi.fn(() => this.node('sine'));
  readonly createPeriodicWave = vi.fn((real: Float32Array, imag: Float32Array) => ({real: Array.from(real), imag: Array.from(imag)}));
  readonly createIIRFilter = vi.fn((_feedforward: number[], _feedback: number[]) => this.node());
  readonly createBiquadFilter = vi.fn(() => this.node('lowpass'));
  readonly createDelay = vi.fn(() => this.node());
  readonly createConvolver = vi.fn(() => this.node());
  readonly createWaveShaper = vi.fn(() => this.node());
  readonly createStereoPanner = vi.fn(() => this.node());
  readonly createDynamicsCompressor = vi.fn(() => this.node());
  readonly createBufferSource = vi.fn(() => this.node());
  readonly createBuffer = vi.fn(fakeAudioBuffer);
  constructor(options: {sampleRate?: number; currentTime?: number} = {}) {
    super();
    if (options.sampleRate !== undefined) this.sampleRate = options.sampleRate;
    if (options.currentTime !== undefined) this.currentTime = options.currentTime;
  }
  /** This context typed as the browser's, for APIs that take one. */
  get native(): AudioContext { return this as unknown as AudioContext; }
  private node(type = ''): FakeAudioNode {
    const node = new FakeAudioNode(this);
    node.type = type;
    this.nodes.push(node);
    return node;
  }
}

/** What the specification gives a dynamics compressor's parameters: the least, the most and the default. */
const COMPRESSOR = {threshold: [-100, 0, -24], knee: [0, 40, 30], ratio: [1, 20, 12], attack: [0, 1, 0.003], release: [0, 1, 0.25]} as const;

/**
 * The context of a browser whose AudioParams do not say how often they are
 * read, as Firefox's do not: they are AudioParams all the same, and a
 * compressor's have their own limits.
 */
export function withoutAutomationRate(context = new FakeAudioContext()): FakeAudioContext {
  for (const [name, member] of Object.entries(context) as [string, unknown][]) {
    if (!name.startsWith('create') || !vi.isMockFunction(member)) continue;
    const make = member.getMockImplementation() as (...values: unknown[]) => unknown;
    member.mockImplementation((...values: unknown[]) => {
      const node = make(...values);
      if (!(node instanceof FakeAudioNode)) return node;
      for (const param of Object.values(node)) if (param instanceof FakeAudioParam) {
        delete (param as Partial<FakeAudioParam>).automationRate;
        Object.defineProperty(param, Symbol.toStringTag, {value: 'AudioParam'});
      }
      if (name === 'createDynamicsCompressor') for (const [id, [minValue, maxValue, value]] of Object.entries(COMPRESSOR)) {
        Object.assign(node[id as keyof typeof COMPRESSOR], {minValue, maxValue, value: Math.fround(value), defaultValue: Math.fround(value)});
      }
      return node;
    });
  }
  return context;
}
