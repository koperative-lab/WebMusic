// A processor runs on the audio thread, and the page and it send each other
// messages without waiting: neither may fill the other's queue for good. The
// two sides here are the real ones, on the two ports of a channel.
import {afterEach, describe, expect, it, vi} from 'vitest';
import {MessageOutputPort, MessageStackOverflowError, ModuleAudioEnvironment, ModuleContext, ModuleProjectRuntime, ProjectPluginRegistry, formatMessage, message, parseMessage, parseModuleProject, symbolAtom, type MessageInputPort} from '../src/module';
import {
  createProcessorInstrument, createProcessorModule, prepareProcessor, processorPlugin, PROCESSOR_PROTOCOL_VERSION,
  type ProcessorDefinition, type ProcessorNodeFactory, type ProcessorNodeOptions,
} from '../src/processor';
import {defineProcessor, type ProcessorImplementation, type ProcessorSetup, type ProcessorWorkletScope} from '../src/processor-worklet';
import {FakeContext, FakeWorkletNode} from './processor-fakes';

vi.setConfig({testTimeout: 40_000});
/** What would go on for good is stopped by the test itself after so many: it then fails by what it counts, and does not hang. */
const FUSE = 300_000;
const limits = (errors: readonly unknown[]) => errors.map(error => error instanceof MessageStackOverflowError ? error.limit : String(error));
const next = () => new Promise(resolve => setTimeout(resolve, 2));
const until = async (done: () => unknown, limit = 10_000) => { for (const end = performance.now() + limit; !done() && performance.now() < end;) await next(); };

const talking: ProcessorDefinition = {id: 'test.talking', version: '1.0.0', messageInput: true, messageOutput: true};
/** Reports every message it takes. */
const echo: ProcessorImplementation<ProcessorSetup> = {create: setup => setup, process() {}, message(setup, data) { setup.report(data); }};

const made: {dispose(): void}[] = [];
afterEach(() => { for (const each of made.splice(0)) each.dispose(); });

/** An audio context whose nodes run `implementation` on the other side of a channel. */
async function thread(implementation: ProcessorImplementation<never>, definition = talking) {
  const audio = new FakeContext(), native = audio as unknown as BaseAudioContext;
  audio.state = 'running';
  let port: MessagePort | undefined;
  type Registered = new (options: {processorOptions: ProcessorNodeOptions}) => {process(inputs: Float32Array[][], outputs: Float32Array[][], params: Record<string, Float32Array>): boolean};
  let Processor: Registered | undefined;
  const running: InstanceType<Registered>[] = [];
  defineProcessor(definition, implementation, {
    currentFrame: 0, sampleRate: 48_000, registerProcessor: (_name: string, processor: unknown) => { Processor = processor as Registered; },
    AudioWorkletProcessor: class { readonly port = port; },
  } as unknown as ProcessorWorkletScope);
  await prepareProcessor(native, definition, {register: () => {}});
  const createNode: ProcessorNodeFactory = (received, name, options) => {
    const channel = new MessageChannel();
    port = channel.port2;
    const node = new FakeWorkletNode(received as unknown as FakeContext, name, options, []);
    Object.assign(node, {port: channel.port1});
    running.push(new Processor!({processorOptions: options.processorOptions as ProcessorNodeOptions}));
    return node as unknown as AudioWorkletNode;
  };
  /** One block of audio. */
  const block = () => running.map(processor => processor.process([], [[new Float32Array(128)]], {}));
  return {native, createNode, block, context: new ModuleContext({id: 'root', audio: new ModuleAudioEnvironment({context: native})})};
}

describe('a graph and a processor of the audio thread', () => {
  it('ends a loop of two cords through the processor, says so once and takes the next message', async () => {
    const {context, createNode} = await thread(echo as never), errors: unknown[] = [], heard: string[] = [];
    const module = createProcessorModule(context, talking, {id: 'echo', createNode, onCleanupError: error => errors.push(error)});
    made.push(module);
    let sent = 0;
    for (const id of ['one', 'two']) {
      const cord = new MessageOutputPort({id});
      module.messages!.connect(cord);
      module.reports!.subscribe(value => { if (value.selector === 'round' && sent < FUSE) { sent++; cord.send(value); } });
    }
    module.reports!.subscribe(value => { if (value.selector !== 'round') heard.push(formatMessage(value)); });
    module.messages!.receive(parseMessage('round 1'));
    await until(() => errors.length || sent === FUSE);
    // Sent as soon as the failure is known, with the processor still at what came before.
    module.messages!.receive(parseMessage('after 6'));
    await until(() => heard.length);
    expect(limits(errors)).toEqual(['waiting']);
    expect(heard).toEqual(['after 6']);
    // Nothing is left of the loop.
    const over = sent;
    await new Promise(resolve => setTimeout(resolve, 100));
    expect([sent - over, module.state]).toEqual([0, 'ready']);
  });

  it('cuts a processor that reports without end, and takes its next report', async () => {
    let blocks = 0;
    const {context, createNode, block} = await thread({create: (setup: ProcessorSetup) => setup, message() {},
      process(setup: ProcessorSetup) { if (blocks++) setup.report({selector: 'after', values: [blocks]}); else for (let index = 0; index < FUSE; index++) setup.report({selector: 'again', values: [index]}); }} as never);
    const errors: unknown[] = [];
    let reported = 0, last: unknown;
    const module = createProcessorModule(context, talking, {id: 'flood', createNode, onCleanupError: error => errors.push(error), onReport: data => { reported++; last = data; }});
    made.push(module);
    block();
    await until(() => errors.length || reported === FUSE);
    await until(() => { block(); return (last as {selector: string}).selector === 'after'; });
    expect(limits(errors)).toEqual(['waiting']);
    expect(reported).toBeLessThanOrEqual(100_010);
    expect(last).toMatchObject({selector: 'after'});
  });

  it('tells a project which processor the graph fed back into', async () => {
    const {native, createNode} = await thread(echo as never), errors: [string, string][] = [];
    const plugins = new ProjectPluginRegistry();
    plugins.register(processorPlugin(talking, {createNode, onError: (error, id) => errors.push([error.name, id])}));
    const runtime = new ModuleProjectRuntime({audio: new ModuleAudioEnvironment({context: native}), plugins});
    made.push(runtime);
    const talker = (id: string) => ({id, contextId: 'root', plugin: {id: talking.id, version: talking.version}, config: {}});
    const cord = (from: string, to: string) => ({id: `${from}-${to}`, kind: 'message', from: {moduleId: from, port: 'reports'}, to: {moduleId: to, port: 'messages'}});
    await runtime.restore(parseModuleProject({schema: 'webmusic.module-project', version: 1, id: 'loop', contexts: [{id: 'root'}], assets: [],
      modules: ['left', 'right'].map(talker), connections: [cord('left', 'left'), cord('left', 'right'), cord('right', 'left'), cord('right', 'right')]}));
    expect(runtime.snapshot().unresolved).toEqual([]);
    const [messages] = runtime.getModule('left')!.ports!().filter(port => port.id === 'messages') as MessageInputPort[];
    messages!.receive(parseMessage('round 1'));
    await until(() => errors.length, 5000);
    expect(errors[0]).toEqual(['MessageStackOverflowError', expect.stringMatching(/^(left|right)$/)]);
  });

  it('keeps the order of what waits for the processor', async () => {
    const taken: unknown[] = [];
    const {context, createNode} = await thread({create: () => undefined, process() {}, message(_state: undefined, data: unknown) { taken.push(data); }} as never);
    const module = createProcessorModule(context, talking, {id: 'order', createNode});
    made.push(module);
    for (let index = 0; index < 3000; index++) module.messages!.receive(parseMessage(String(index)));
    module.configure('last');
    await until(() => taken.length === 3001);
    expect(taken.length).toBe(3001);
    expect(taken.slice(0, 3000).every((data, index) => (data as {values: number[]}).values[0] === index)).toBe(true);
    expect(taken.at(-1)).toBe('last');
  });

  it('hands a worklet file built with an earlier kit everything at once, for that never says what it has come to', async () => {
    const {native, context} = await thread(echo as never), taken: {type: string; data: {values: number[]}}[] = [], errors: unknown[] = [];
    const createNode: ProcessorNodeFactory = (received, name, options) => {
      const {port1, port2} = new MessageChannel(), node = new FakeWorkletNode(received as unknown as FakeContext, name, options, []);
      port2.onmessage = event => { taken.push(event.data); };
      made.push({dispose: () => port2.close()});
      return Object.assign(node, {port: port1}) as unknown as AudioWorkletNode;
    };
    const module = createProcessorModule(context, talking, {id: 'earlier', createNode, onCleanupError: error => errors.push(error)});
    made.push(module);
    // More than may wait for one that does say it.
    for (let index = 0; index < 120_000; index++) module.messages!.receive(parseMessage(String(index)));
    module.configure('last');
    await until(() => taken.length === 120_001);
    expect(taken).toHaveLength(120_001);
    expect(taken.slice(0, -1).every(({data}, index) => data.values[0] === index)).toBe(true);
    expect(taken.at(-1)).toEqual({type: 'config', data: 'last'});
    expect(errors).toEqual([]);
    expect(native.state).toBe('running');
  });

  it('counts a long text for what it holds, on the way there and back', async () => {
    const errors: unknown[] = [], long = 'x'.repeat(100_000);
    // It takes a message when the test lets it, as a thread does that has much to do.
    const {context, createNode} = await thread(echo as never);
    const module = createProcessorModule(context, talking, {id: 'long', createNode, onCleanupError: error => errors.push(error)});
    made.push(module);
    // By now the page has heard that it counts.
    await next();
    let sent = 0;
    while (!errors.length && sent < 3000) { module.messages!.receive(message('symbol', [symbolAtom(long)])); sent++; }
    expect(sent).toBeLessThan(1500);
    expect(limits(errors)).toEqual(['waiting']);
  });

  it('counts nothing for a page that does not say how much may wait', () => {
    const posted: unknown[] = [];
    let Processor: (new (options: {processorOptions: ProcessorNodeOptions}) => {readonly port: {onmessage(event: {data: unknown}): void}}) | undefined, setup: ProcessorSetup | undefined;
    defineProcessor(talking, {create: given => { setup = given; }, process() {}}, {
      currentFrame: 0, sampleRate: 48_000, registerProcessor: (_name: string, processor: unknown) => { Processor = processor as typeof Processor; },
      AudioWorkletProcessor: class { readonly port = {onmessage: null, postMessage: (message: unknown) => { posted.push(message); }}; },
    } as unknown as ProcessorWorkletScope);
    const start = (waiting?: number) => { posted.length = 0; return new Processor!({processorOptions: {protocol: PROCESSOR_PROTOCOL_VERSION, name: 'test.talking@1.0.0', waiting}}); };
    start();
    for (const data of [1, 2, 3]) setup!.report(data);
    expect(posted).toEqual([1, 2, 3].map(data => ({type: 'data', data})));
    // One that does is told first that this kit does too. No more than that many wait, until it has taken some or says to begin again.
    const counted = start(2);
    expect(posted.shift()).toEqual({type: 'handled', amount: 0});
    for (const data of [1, 2, 3, 4]) setup!.report(data);
    expect(posted).toEqual([{type: 'data', data: 1, cost: 1}, {type: 'data', data: 2, cost: 1}, {type: 'full'}]);
    counted.port.onmessage({data: {type: 'drain'}});
    setup!.report(5);
    counted.port.onmessage({data: {type: 'taken', amount: 1}});
    for (const data of [6, 7]) setup!.report(data);
    expect(posted.slice(3)).toEqual([{type: 'drained'}, {type: 'data', data: 5, cost: 1}, {type: 'data', data: 6, cost: 1}, {type: 'data', data: 7, cost: 1}]);
    // What is long counts for more, in whatever form it comes.
    start(1000);
    posted.shift();
    for (const data of [{selector: 'list', values: Array.from({length: 256}, () => 0)}, {selector: 'symbol', values: ['x'.repeat(4096)]}, 'x'.repeat(2048), new Float32Array(1024), {frame: new Float32Array(1024), level: 1}]) setup!.report(data);
    expect(posted.map(report => (report as {cost?: number}).cost)).toEqual([3, 5, 3, 5, 5]);
    // A value that leads back to itself is no reason for the processor to end.
    const ring: Record<string, unknown> = {level: 1};
    ring.self = [ring, ring];
    setup!.report(ring);
    expect(posted).toHaveLength(6);
  });

  it('bounds the reports of an instrument too', async () => {
    const noted: ProcessorDefinition = {id: 'test.noted', version: '1.0.0', noteInput: true};
    const {native, createNode, block} = await thread({create: (setup: ProcessorSetup) => setup, note() {}, process(setup: ProcessorSetup) { for (let index = 0; index < FUSE; index++) setup.report(index); }} as never, noted);
    let reported = 0;
    const instrument = createProcessorInstrument(native, noted, {createNode, onReport: () => { reported++; }});
    made.push(instrument);
    block();
    for (let before = -1; before !== reported;) { before = reported; await new Promise(resolve => setTimeout(resolve, 100)); }
    expect(reported).toBeGreaterThan(0);
    expect(reported).toBeLessThanOrEqual(100_000);
    expect(instrument.state).toBe('ready');
  });
});
