// A processor runs on the audio thread, and the page and it send each other
// messages without waiting: neither may fill the other's queue for good. The
// two sides here are the real ones, on the two ports of a channel.
import {afterEach, describe, expect, it, vi} from 'vitest';
import {MessageOutputPort, MessageStackOverflowError, ModuleAudioEnvironment, ModuleContext, ModuleProjectRuntime, ProjectPluginRegistry, floatAtom, formatMessage, message, parseMessage, parseModuleProject, symbolAtom, type MessageInputPort, type NoteEvent} from '../src/module';
import {
  createProcessorInstrument, createProcessorModule, prepareProcessor, processorPlugin, PROCESSOR_PROTOCOL_VERSION,
  type ProcessorDefinition, type ProcessorNodeFactory, type ProcessorNodeOptions,
} from '../src/processor';
import {defineProcessor, type ProcessorImplementation, type ProcessorSetup, type ProcessorWorkletScope} from '../src/processor-worklet';
import {SessionTransport} from '../src/session';
import {FakeContext, FakeWorkletNode} from './processor-fakes';

vi.setConfig({testTimeout: 40_000});
/** What would go on for good is stopped by the test itself after so many: it then fails by what it counts, and does not hang. */
const FUSE = 300_000;
const limits = (errors: readonly unknown[]) => errors.map(error => error instanceof MessageStackOverflowError ? error.limit : String(error));
const next = () => new Promise(resolve => setTimeout(resolve, 2));
const until = async (done: () => unknown, limit = 30_000) => { for (const end = performance.now() + limit; !done() && performance.now() < end;) await next(); };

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
    await until(() => errors.length, 30_000);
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

  describe('that has not come to what it was sent', () => {
    const voice: ProcessorDefinition = {id: 'test.voice', version: '1.0.0', noteInput: true, messageInput: true, messageOutput: true, transport: true};
    type Posted = {type: string; data?: {values: number[]}; gate?: string};
    /** A module whose thread says that it counts, and then takes nothing until the test says so for it. */
    async function waiting(audio = new FakeContext(), ownNode = (node: FakeWorkletNode) => node) {
      const native = audio as unknown as BaseAudioContext, errors: unknown[] = [], nodes: FakeWorkletNode[] = [];
      await prepareProcessor(native, voice, {register: () => {}});
      const session = new SessionTransport(() => audio.currentTime, {leadInSeconds: 0, driftCheckIntervalMs: 0, tick: {createWorker: () => null}});
      const context = new ModuleContext({id: 'root', audio: new ModuleAudioEnvironment({context: native}), session});
      const module = createProcessorModule(context, voice, {id: 'voice', onCleanupError: error => errors.push(error),
        createNode: (_, name, options) => { const node = ownNode(new FakeWorkletNode(audio, name, options, [])); nodes.push(node); return node as unknown as AudioWorkletNode; }});
      made.push(module, session);
      const [node] = nodes, posted = node!.posted as Posted[], set = (from: number, to: number) => { for (let index = from; index < to; index++) module.messages!.receive(parseMessage(`set ${index} 0.5`)); };
      node!.receive({type: 'handled', amount: 0});
      posted.length = 0;
      /** What it was handed: a run of the messages by their first value, and the rest by its name. */
      const handed = () => {
        const runs: (string | [number, number])[] = [];
        for (const {type, data, gate} of posted) {
          const run = runs.at(-1), index = data?.values[0];
          if (type !== 'config') runs.push(gate ?? type); else if (Array.isArray(run) && run[1] + 1 === index) run[1] = index; else runs.push([index!, index!]);
        }
        return runs;
      };
      const note = (gate: NoteEvent['gate'], id = 'a'): NoteEvent => ({gate, sourceId: 'keys', occurrenceId: id, pitch: {midi: 60}, velocity: 0.8, axis: 'performance-seconds', time: 0, epoch: 0});
      return {module, node: node!, posted, handed, set, session, errors, note, native};
    }

    it('is handed at once all that the graph sends, and a note only after the table it plays', async () => {
      const {module, posted, handed, set, note, session, errors} = await waiting();
      set(0, 4096);
      module.notes!.accept(note('on'));
      await session.seek(3);
      set(4096, 6000);
      module.notes!.accept(note('off'));
      expect(handed()).toEqual([[0, 4095], 'on', 'flush', 'transport', 'transport', [4096, 5999], 'off']);
      // Tables of a megabyte each, which count for a thousand.
      posted.length = 0;
      const table = message('table', Array.from({length: 64 * 2048}, (_, index) => floatAtom(index)));
      for (let index = 0; index < 4; index++) module.messages!.receive(table);
      expect(posted.map(({type}) => type)).toEqual(Array(4).fill('config'));
      expect(errors).toEqual([]);
    });

    it('is handed little ahead of what comes of a thread, as every loop does, and that in order too', async () => {
      const {module, node, posted, handed, set, note} = await waiting();
      let first = true;
      module.reports!.subscribe(() => { if (!first) return; first = false; set(0, 3000); module.notes!.accept(note('on')); set(3000, 3500); });
      node.receive({type: 'data', data: {selector: 'ready', values: []}, cost: 1});
      expect(handed()).toEqual([[0, 999]]);
      // What the graph sends of itself does not pass it either.
      set(3500, 3600);
      module.notes!.accept(note('off'));
      expect(posted).toHaveLength(1000);
      for (let round = 0; round < 20; round++) node.receive({type: 'handled', amount: 250});
      expect(handed()).toEqual([[0, 2999], 'on', [3000, 3599], 'off']);
    });

    it.each([['the browser makes', undefined], ['a host makes, which names no context', (node: FakeWorkletNode) => Object.assign(node, {context: undefined})]] as const)(
      'is handed what comes of a thread at once too where it renders, for that does not wait: a node that %s', async (_, ownNode) => {
        const answer = {type: 'data', data: {selector: 'ready', values: []}, cost: 1};
        const rendered = await waiting(Object.assign(new FakeContext(), {startRendering: () => Promise.resolve()}), ownNode);
        rendered.module.reports!.subscribe(() => rendered.set(0, 3000));
        rendered.node.receive(answer);
        expect(rendered.handed()).toEqual([[0, 2999]]);
        const live = await waiting(new FakeContext(), ownNode);
        live.module.reports!.subscribe(() => live.set(0, 3000));
        live.node.receive(answer);
        expect(live.handed()).toEqual([[0, 999]]);
      });

    it('takes the next message after a hundred thousand that it was handed, and counts anew', async () => {
      const {node, posted, handed, set, errors} = await waiting();
      set(0, 100_001);
      expect(limits(errors)).toEqual(['waiting']);
      expect(handed()).toEqual([[0, 99_999], 'drain']);
      await next();
      posted.length = 0;
      set(7, 8);
      expect(handed()).toEqual([[7, 7]]);
      // What it says of the messages before the cut is not taken for these.
      node.receive({type: 'handled', amount: 99_000});
      node.receive({type: 'drained'});
      set(8, 100_006);
      expect(errors).toHaveLength(1);
      node.receive({type: 'handled', amount: 50_000});
      set(100_006, 150_006);
      expect(errors).toHaveLength(1);
      set(150_006, 150_009);
      expect(limits(errors)).toEqual(['waiting', 'waiting']);
    });

    it('plays a note on time also while it rests from floods, with what it was sent before', async () => {
      const {module, node, posted, handed, set, note} = await waiting();
      const drains = () => posted.filter(({type}) => type === 'drain').length;
      node.receive({type: 'full'});
      node.receive({type: 'drained'});
      node.receive({type: 'full'});
      expect(drains()).toBe(1);
      await next();
      posted.length = 0;
      set(1, 3);
      expect(handed()).toEqual([]);
      module.notes!.accept(note('on'));
      expect(handed()).toEqual([[1, 2], 'on']);
      set(3, 4);
      await until(drains);
      expect(handed()).toEqual([[1, 2], 'on', 'drain', [3, 3]]);
    });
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
    // A recording of any length finds room, and what is said after it.
    start(100_000);
    posted.shift();
    for (const data of [{take: new ArrayBuffer(3e8)}, 'done']) setup!.report(data);
    expect(posted.map(report => (report as {type: string}).type)).toEqual(['data', 'data']);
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
