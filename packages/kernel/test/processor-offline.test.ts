import {afterEach, describe, expect, it, vi} from 'vitest';
import {ModuleContext, createOfflineModuleEnvironment} from '../src/module';
import {createProcessorInstrument, createProcessorModule, prepareProcessor, type ProcessorDefinition, type ProcessorNodeFactory} from '../src/processor';
import {defineProcessor, type ProcessorImplementation, type ProcessorWorkletScope} from '../src/processor-worklet';
import {SessionTransport} from '../src/session';
import {FakeContext, FakeWorkletNode} from './processor-fakes';

const QUANTUM = 128, RATE = 12800;
type Port = {onmessage: ((event: {data: unknown}) => void) | null; postMessage(message: unknown): void};
type Processor = {readonly port: Port; process(inputs: Float32Array[][], outputs: Float32Array[][], parameters: Record<string, Float32Array>): boolean};
type Seen = {type: string};

/**
 * An offline render whose processors run on another thread: a message takes until the page's next turn, either way,
 * and the render waits for none. It stands still at each step until it is resumed.
 */
function offline(definition: ProcessorDefinition, implementation: ProcessorImplementation<unknown>, options: {seconds?: number; tickSeconds?: number; onStep?: (at: number) => void} = {}) {
  const seconds = options.seconds ?? 0.5;
  const scope = {currentFrame: 0, sampleRate: RATE, constructors: new Map<string, new () => Processor>(),
    registerProcessor(name: string, constructor: unknown) { this.constructors.set(name, constructor as new () => Processor); },
    AudioWorkletProcessor: class { readonly port: Port = {onmessage: null, postMessage: () => {}}; }};
  defineProcessor(definition, implementation, scope as ProcessorWorkletScope);
  const processors: Processor[] = [], nodes: FakeWorkletNode[] = [], seen: Seen[] = [], steps: {at: number; reached: () => void}[] = [];
  let goOn: (() => void) | undefined;
  const audio = Object.assign(new FakeContext(), {sampleRate: RATE, currentTime: 0, length: seconds * RATE,
    suspend: (at: number) => new Promise<void>(reached => { steps.push({at, reached}); }),
    resume: () => { goOn?.(); return Promise.resolve(); },
    startRendering: vi.fn(async () => {
      for (let frame = 0; frame < seconds * RATE; frame += QUANTUM) {
        scope.currentFrame = frame;
        audio.currentTime = frame / RATE;
        const step = steps.find(({at}) => Math.round(at * RATE) === frame);
        if (step) { const resumed = new Promise<void>(resolve => { goOn = resolve; }); step.reached(); await resumed; }
        for (const processor of processors) processor.process([], [[new Float32Array(QUANTUM)]], {});
      }
      return {} as AudioBuffer;
    })});
  const createNode: ProcessorNodeFactory = (context, name, nodeOptions) => {
    const node = new FakeWorkletNode(context as unknown as FakeContext, name, nodeOptions, []);
    const processor = new (scope.constructors.get(name)!)();
    processors.push(processor); nodes.push(node);
    node.port.postMessage = message => { node.posted.push(message); setTimeout(() => { seen.push(message as Seen); processor.port.onmessage?.({data: message}); }, 1); };
    processor.port.postMessage = report => { setTimeout(() => node.receive(report), 1); };
    return node as unknown as AudioWorkletNode;
  };
  const made = createOfflineModuleEnvironment({sampleRate: RATE, durationSeconds: seconds, tickSeconds: options.tickSeconds ?? 0.1, onStep: options.onStep, create: () => audio as never});
  return {...made, audio, scope, nodes, processors, seen, createNode,
    prepare: () => prepareProcessor(made.context, definition, {module: '/synth.js'})};
}

const synth: ProcessorDefinition = {id: 'test.synth', version: '1.0.0', noteInput: true};
/** Notes where they begin. */
function marks() {
  const heard: number[] = [];
  const implementation = (scope: () => {currentFrame: number}): ProcessorImplementation<unknown> => ({create: () => null, process() {},
    note(_state, event) { if (event.gate === 'on') heard.push(scope().currentFrame + event.frameOffset); }});
  return {heard, implementation};
}

afterEach(() => { vi.useRealTimers(); });

describe('a processor in an offline render', () => {
  it('has the notes sent before the start on their frames, the first ones too', async () => {
    const {heard, implementation} = marks();
    const made = offline(synth, implementation(() => made.scope));
    await made.prepare();
    const late = vi.fn(), instrument = createProcessorInstrument(made.context, synth, {createNode: made.createNode, onLateNotes: late});
    for (const time of [0.005, 0.05, 0.4]) instrument.start(60, 1, time);
    await made.render();
    expect(heard).toEqual([64, 640, 5120]);
    expect(late).not.toHaveBeenCalled();
    instrument.dispose();
  });

  it('has those of a scheduler and of a step on their frames, though they are sent just ahead', async () => {
    const {heard, implementation} = marks();
    const made = offline(synth, implementation(() => made.scope), {onStep: at => { if (at > 0) instrument.start(72, 1, at + 0.01); }});
    await made.prepare();
    const instrument = createProcessorInstrument(made.context, synth, {createNode: made.createNode});
    const scheduler = made.environment.createTickSource!(25);
    scheduler.start(() => instrument.start(60, 1, made.audio.currentTime + 0.005));
    await made.render();
    const at = (time: number) => Math.round(time * RATE);
    // Each step ticks twice when something is done in it: once before, once for what it asked for.
    expect([...new Set(heard)]).toEqual([0, 0.1, 0.2, 0.3, 0.4].flatMap(step => step ? [at(step + 0.005), at(step + 0.01)] : [at(0.005)]));
    scheduler.dispose(); instrument.dispose();
  });

  it('knows the place in the Session from the first block, and what was configured', async () => {
    const places: [boolean, number][] = [], configured: unknown[] = [];
    const definition: ProcessorDefinition = {id: 'test.follower', version: '1.0.0', transport: true};
    const made = offline(definition, {create: () => null, message(_state, data) { configured.push([data, places.length]); },
      process(_state, block) { places.push([block.transport!.playing, block.transport!.position]); }});
    await made.prepare();
    const session = new SessionTransport(() => made.audio.currentTime, {leadInSeconds: 0, driftCheckIntervalMs: 0, tick: {createWorker: () => null}});
    const module = createProcessorModule(new ModuleContext({id: 'offline', audio: made.environment, session}), definition, {id: 'follower', createNode: made.createNode, route: 'none'});
    module.configure({curve: 'soft'});
    await session.seek(3);
    await session.play();
    await made.render();
    expect(places[0]).toEqual([true, 3]);
    expect(places.at(-1)![1]).toBeCloseTo(3.49, 6);
    expect(configured).toEqual([[{curve: 'soft'}, 0]]);
    module.dispose(); session.dispose();
  });

  it('asks a processor once for all that is sent in a turn, and never one that sounds live', async () => {
    const {implementation} = marks(), made = offline(synth, implementation(() => made.scope));
    await made.prepare();
    const instrument = createProcessorInstrument(made.context, synth, {createNode: made.createNode});
    const first = instrument.start(60, 1, 0.1);
    instrument.release(first, 0.2);
    await made.render();
    expect(made.nodes[0].posted.map(message => (message as Seen).type)).toEqual(['note', 'note', 'sync']);
    instrument.dispose();

    const live = new FakeContext() as unknown as BaseAudioContext;
    await prepareProcessor(live, synth, {module: '/synth.js'});
    const player = createProcessorInstrument(live, synth, {createNode: made.createNode});
    player.start(60, 1, 2);
    await Promise.resolve();
    expect(made.nodes[1].posted.map(message => (message as Seen).type)).toEqual(['note']);
    player.dispose();
  });

  it.each(['fails', 'is disposed'] as const)('does not wait for one that %s before it has answered', async (how) => {
    const {implementation} = marks();
    const made = offline(synth, {...implementation(() => made.scope), message() { throw new Error('no such curve'); }});
    await made.prepare();
    const module = createProcessorModule(new ModuleContext({id: 'offline', audio: made.environment}), synth, {id: 'synth', createNode: made.createNode, route: 'none'});
    module.configure('a curve');
    const rendered = made.render();
    if (how === 'is disposed') module.dispose();
    await rendered;
    expect(module.state).toBe(how === 'fails' ? 'error' : 'detached');
    module.dispose();
  });

  it('gives a worklet file of an older kit, which does not answer, two seconds once', async () => {
    vi.useFakeTimers();
    const {heard, implementation} = marks();
    const made = offline(synth, implementation(() => made.scope), {onStep: at => { if (at > 0) instrument.start(60, 1, at + 0.05); }});
    await made.prepare();
    const instrument = createProcessorInstrument(made.context, synth, {createNode: made.createNode});
    const {port} = made.processors[0], kit = port.onmessage!;
    port.onmessage = event => { if ((event.data as Seen).type !== 'sync') kit(event); };
    instrument.start(60, 1, 0.005);
    const rendered = made.render();
    await vi.advanceTimersByTimeAsync(1900);
    expect(made.audio.startRendering).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(200);
    await rendered;
    expect(heard[0]).toBe(64);
    instrument.dispose();
  });
});
