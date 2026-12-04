import {afterEach, describe, expect, it, vi} from 'vitest';
import {MODULATION_MATRIX_MOST_SOURCES, MODULATION_ROUTES, MODULE_CONTROL, ModulationMatrix, ModuleAudioEnvironment, ModuleCapabilities, ModuleContext, ModuleProjectRuntime,
  ParamHandle, ParamSurface, ProjectPluginRegistry, checkModuleConformance, controlValueParameter, createStructurePlugins, floatAtom, intAtom, message, moduleControlOf,
  parseMessage, parseModuleProject, type ControlSignal, type ModuleHandle, type ModulationRoutes, type ProjectModuleInstance} from '../src/module';

class Parameter { value = 0; automationRate: AutomationRate = 'a-rate'; readonly minValue = -3.4e38; readonly maxValue = 3.4e38;
  cancelScheduledValues() {} setValueAtTime(value: number) { this.value = value; } linearRampToValueAtTime() {} exponentialRampToValueAtTime() {} }
class Node { readonly gain = new Parameter(); readonly offset = new Parameter(); readonly edges = new Set<unknown>();
  constructor(readonly context: Context) {} connect(target: unknown) { this.edges.add(target); return target; } disconnect() { this.edges.clear(); } start() {} stop() {} }
class Context { currentTime = 0; state = 'running'; sampleRate = 48000; readonly nodes: Node[] = []; readonly destination = new Node(this);
  createGain() { const node = new Node(this); this.nodes.push(node); return node; }
  createConstantSource() { const node = new Node(this); this.nodes.push(node); return node; }
  get native() { return this as unknown as AudioContext; } }
const signal = (context: Context): ControlSignal => ({output: context.createGain() as unknown as AudioNode, rate: 'a-rate', range: {min: -1, max: 1}});

const parameters = () => [
  new ParamHandle({id: 'cutoff', label: 'Cutoff', unit: 'hertz', range: {min: 0, max: 10000}, displayRange: {min: 0, max: 4000}, defaultValue: 1000, modulation: 'audio-rate'}),
  new ParamHandle({id: 'pos', label: 'Position', unit: 'ratio', range: {min: 0, max: 1}, defaultValue: 0.5, modulation: 'audio-rate'}),
  // A parameter that takes no modulation: a column that cannot be set.
  new ParamHandle({id: 'voices', unit: 'count', range: {min: 1, max: 8}, defaultValue: 4}),
];

function scope(routes?: (context: Context, params: readonly ParamHandle[]) => ModulationRoutes) {
  const audio = new Context();
  const [cutoff, pos, voices] = parameters() as [ParamHandle, ParamHandle, ParamHandle];
  const lent = routes?.(audio, [cutoff, pos, voices]);
  const context = new ModuleContext({id: 'root', audio: new ModuleAudioEnvironment({context: audio.native}),
    ...(lent ? {capabilities: new ModuleCapabilities().with(MODULATION_ROUTES, lent)} : {})});
  const leases = [
    context.registry.register({id: 'synth', params: new ParamSurface([cutoff, pos, voices])}),
    context.registry.register({id: 'lfo1'}),
    context.registry.register({id: 'lfo2'}),
  ];
  return {audio, context, cutoff, pos, voices, leases};
}
const grid = {sources: [{module: 'lfo1', label: 'LFO 1'}, 'lfo2'], targets: [{module: 'synth', parameter: 'cutoff'}, {module: 'synth', parameter: 'pos', label: 'Pos', span: 0.5}]} as const;
const state = (matrix: ModulationMatrix) => matrix.capabilities.get(MODULE_CONTROL)!.snapshot() as {rows: Record<string, unknown>[]; columns: Record<string, unknown>[]; depths: number[][]; disabled: boolean};
const cell = (column: number, row: number, depth: number, time?: number) => message('list', [intAtom(column), intAtom(row), floatAtom(depth)], time);

describe('a grid of how far several signals carry several parameters (DEC-106)', () => {
  it('meets the module contract', async () => {
    const report = await checkModuleConformance(() => {
      const {context} = scope();
      const module = new ModulationMatrix({id: 'grid', ...grid, context});
      return {module, dispose: () => module.dispose()};
    }, {expectedId: 'grid'});
    expect(report.failures).toEqual([]);
  });

  it('shows each depth where its source meets its parameter, writes it, and follows a write made elsewhere', () => {
    const {audio, context, cutoff, pos} = scope();
    const sweep = cutoff.connectModulation(signal(audio), {depth: 300, id: 'm1', source: 'lfo1'});
    const matrix = new ModulationMatrix({...grid, context});
    const sent = vi.fn(), changed = vi.fn();
    matrix.outputs.cell.subscribe(sent);
    matrix.capabilities.get(MODULE_CONTROL)!.subscribe(changed);
    expect(matrix.kind).toBe('modmatrix');
    // A row for each source, a column for each parameter with what a control of it shows, and a depth where a signal is connected.
    expect(state(matrix)).toEqual({
      rows: [{label: 'LFO 1', module: 'lfo1', disabled: false}, {label: 'lfo2', module: 'lfo2', disabled: false}],
      columns: [{label: 'Cutoff', module: 'synth', parameter: 'cutoff', unit: 'hertz', span: 4000, disabled: false},
        {label: 'Pos', module: 'synth', parameter: 'pos', unit: 'ratio', span: 0.5, disabled: false}],
      depths: [[300, 0], [0, 0]], disabled: false});
    expect([matrix.depth(0, 0), matrix.depth(1, 0), matrix.depth(0, 1), matrix.depth(9, 9)]).toEqual([300, undefined, undefined, undefined]);

    // A write goes to the mapping and is sent as column, row and depth.
    expect(matrix.set(0, 0, -800)).toBe(true);
    expect([sweep.depth, cutoff.snapshot.modulationRange]).toEqual([-800, {min: 200, max: 1800}]);
    expect(sent).toHaveBeenLastCalledWith(cell(0, 0, -800));
    expect(changed).toHaveBeenCalled();
    // Past its column's span it stops at the end.
    matrix.set(0, 0, 99999);
    expect(sweep.depth).toBe(4000);
    // `set` writes without sending; a bang sends every connected cell and no other.
    sent.mockClear();
    matrix.inputs.cell.receive(parseMessage('set 0 0 120'));
    expect([sweep.depth, sent.mock.calls.length]).toEqual([120, 0]);
    matrix.inputs.cell.receive(parseMessage('bang'));
    expect(sent.mock.calls).toEqual([[cell(0, 0, 120)]]);
    matrix.inputs.cell.receive(parseMessage('0 0 640.5'));
    expect(sweep.depth).toBe(640.5);

    // A depth set anywhere else — a dial of the same depth, an editor — is shown and sent on.
    sent.mockClear();
    sweep.setDepth(77);
    expect(state(matrix).depths).toEqual([[77, 0], [0, 0]]);
    expect(sent).toHaveBeenLastCalledWith(cell(0, 0, 77));
    // One set past the span widens what the column shows, so the cell is never drawn past its end.
    sweep.setDepth(-6000);
    expect(state(matrix).columns[0]).toMatchObject({span: 6000});
    // A signal connected elsewhere from a source of the grid appears in its cell; one from nowhere the grid knows does not.
    const wobble = pos.connectModulation(signal(audio), {depth: 0.1, id: 'm2', source: 'lfo2'});
    const other = pos.connectModulation(signal(audio), {depth: 0.3, id: 'm3', source: 'envelope'});
    expect(state(matrix).depths).toEqual([[-6000, 0], [0, 0.1]]);
    expect(sent).toHaveBeenLastCalledWith(cell(1, 1, 0.1));

    // Cleared, every connected cell stands at zero and stays connected.
    matrix.inputs.cell.receive(parseMessage('clear'));
    expect([sweep.depth, wobble.depth, other.depth, sweep.active, wobble.active]).toEqual([0, 0, 0.3, true, true]);
    // Released, the cell is empty again; the parameter and the other signal are untouched.
    wobble.release();
    expect([matrix.depth(1, 1), pos.modulations.map(mapping => mapping.id)]).toEqual([undefined, ['m3']]);
    matrix.dispose();
    expect([cutoff.snapshot.disposed, sweep.active]).toEqual([false, true]);
    sweep.release();
    other.release();
  });

  it('connects a cell nothing is connected in, where the context lends the making of modulations', () => {
    const asked: unknown[] = [];
    const {context, cutoff, pos} = scope((audio, params) => ({connect: route => {
      asked.push(route);
      if (route.source.moduleId === 'lfo2') return undefined;
      const handle = params.find(param => param.descriptor.id === route.target.param)!;
      return handle.connectModulation(signal(audio), {depth: route.depth, id: `made${asked.length}`, source: route.source.moduleId});
    }}));
    const matrix = new ModulationMatrix({sources: [{module: 'lfo1', port: 'cv'}, 'lfo2', 'gone'],
      targets: [{module: 'synth', parameter: 'cutoff'}, {module: 'synth', parameter: 'pos'}, {module: 'synth', parameter: 'voices'}, {module: 'synth', parameter: 'none'}], context});
    const sent = vi.fn();
    matrix.outputs.cell.subscribe(sent);
    expect(state(matrix).rows.map(row => row.disabled)).toEqual([false, false, true]);
    expect(state(matrix).columns.map(column => [column.label, column.disabled])).toEqual([['Cutoff', false], ['Position', false], ['voices', true], ['none', true]]);
    // Zero where nothing is connected asks for nothing.
    expect([matrix.set(0, 0, 0), asked.length]).toEqual([true, 0]);
    // Another depth connects the source's outlet to the parameter at that depth, moved into the span.
    expect(matrix.set(0, 0, 9000)).toBe(true);
    expect(asked).toEqual([{source: {moduleId: 'lfo1', port: 'cv'}, target: {moduleId: 'synth', param: 'cutoff'}, depth: 4000}]);
    expect([cutoff.modulations.map(mapping => [mapping.id, mapping.source, mapping.depth]), matrix.depth(0, 0)]).toEqual([[['made1', 'lfo1', 4000]], 4000]);
    expect(sent.mock.calls).toEqual([[cell(0, 0, 4000)]]);
    // The next write is the mapping's: nothing more is connected.
    matrix.set(0, 0, -250);
    expect([asked.length, cutoff.modulations.length, matrix.depth(0, 0)]).toEqual([1, 1, -250]);
    // A source with no such signal, one that is not there, a parameter that takes no modulation and one that is not there: nothing is set.
    expect([matrix.set(1, 1, 0.2), matrix.set(1, 2, 0.2), matrix.set(2, 0, 1), matrix.set(3, 0, 1), matrix.set(0, 0, Number.NaN)]).toEqual([false, false, false, false, false]);
    expect([asked.length, pos.modulations.length]).toEqual([2, 0]);
    // A lender that refuses is a fault of the module, not an exception in whoever drags.
    const failing = scope(() => ({connect: () => { throw new Error('Project edits cannot overlap restore or another edit.'); }}));
    const faults: unknown[] = [];
    const refused = new ModulationMatrix({...grid, context: failing.context, onError: error => faults.push(error)});
    expect([refused.set(0, 0, 100), faults.map(String)]).toEqual([false, ['Error: Project edits cannot overlap restore or another edit.']]);
    refused.dispose();
    matrix.dispose();
  });

  it('leaves an empty cell alone without a lender, follows its modules as they come and go, and saves only its rows and columns', () => {
    const {audio, context, cutoff, leases} = scope();
    const matrix = new ModulationMatrix({...grid, sources: ['lfo1', 'later'], context});
    expect([matrix.set(0, 0, 100), cutoff.modulations.length]).toEqual([false, 0]);
    expect(state(matrix).rows.map(row => row.disabled)).toEqual([false, true]);
    const later = context.registry.register({id: 'later'});
    expect(state(matrix).rows.map(row => row.disabled)).toEqual([false, false]);
    later.release();
    expect(state(matrix).rows.map(row => row.disabled)).toEqual([false, true]);
    // The synth gone, its columns are disabled and their cells empty; back, they are found again.
    const mapping = cutoff.connectModulation(signal(audio), {depth: 40, source: 'lfo1'});
    expect(matrix.depth(0, 0)).toBe(40);
    leases[0]!.release();
    expect([state(matrix).columns.map(column => column.disabled), state(matrix).depths]).toEqual([[true, true], [[0, 0], [0, 0]]]);
    const again = context.registry.register({id: 'synth', params: new ParamSurface([cutoff])});
    expect([state(matrix).columns.map(column => column.disabled), matrix.depth(0, 0)]).toEqual([[false, true], 40]);
    // The depths are the modulations' own: the options are the grid.
    expect(matrix.exportOptions()).toEqual({sources: [{module: 'lfo1'}, {module: 'later'}], targets: [{module: 'synth', parameter: 'cutoff'}, {module: 'synth', parameter: 'pos', label: 'Pos', span: 0.5}]});
    expect(new ModulationMatrix({sources: [{module: 'a', port: 'cv', label: 'A'}], context}).exportOptions()).toEqual({sources: [{module: 'a', port: 'cv', label: 'A'}], targets: []});
    // It holds no value for a device or a preset to write.
    expect([controlValueParameter(matrix), state(new ModulationMatrix()).disabled]).toEqual([undefined, true]);
    expect(() => new ModulationMatrix({sources: Array.from({length: MODULATION_MATRIX_MOST_SOURCES + 1}, (_, index) => `s${index}`)})).toThrow('at most 8 sources');
    expect(() => new ModulationMatrix({sources: ['']})).toThrow('source is an ID');
    expect(() => new ModulationMatrix({targets: [{module: 'synth'} as never]})).toThrow('parameter is an ID');
    expect(() => new ModulationMatrix({targets: [{module: 'synth', parameter: 'cutoff', span: 0}]})).toThrow('above zero');
    expect(() => new ModulationMatrix({targets: 'synth' as never})).toThrow('are a list');
    matrix.dispose();
    mapping.release();
    again.release();
  });
});

describe('a project that lends its modules the making of modulations (DEC-106)', () => {
  const runtimes: ModuleProjectRuntime[] = [];
  afterEach(() => { for (const runtime of runtimes.splice(0)) runtime.dispose(); });

  function project() {
    const audio = new Context(), plugins = new ProjectPluginRegistry();
    for (const plugin of createStructurePlugins()) plugins.register(plugin);
    // A module with two parameters, and a control outlet where it is made as a source.
    plugins.register({id: 'part', version: '1', create: (request): ProjectModuleInstance => {
      const [cutoff, pos] = parameters() as [ParamHandle, ParamHandle];
      const module: ModuleHandle = {id: request.record.id, params: new ParamSurface([cutoff, pos])};
      const lease = request.context.registry.register(module);
      const control = request.record.config.source === true ? signal(audio) : undefined;
      return {module, ports: control ? [{id: 'output', kind: 'control', direction: 'output'}] : [], getControl: name => name === 'output' ? control : undefined,
        dispose: () => { lease.release(); cutoff.dispose(); pos.dispose(); }};
    }});
    const runtime = new ModuleProjectRuntime({audio: new ModuleAudioEnvironment({context: audio.native}), plugins});
    runtimes.push(runtime);
    const document = parseModuleProject({schema: 'webmusic.module-project', version: 1, id: 'project', contexts: [{id: 'root'}], modules: [
      {id: 'synth', contextId: 'root', plugin: {id: 'part', version: '1'}, config: {}},
      {id: 'lfo1', contextId: 'root', plugin: {id: 'part', version: '1'}, config: {source: true}},
      {id: 'lfo2', contextId: 'root', plugin: {id: 'part', version: '1'}, config: {source: true}},
      {id: 'grid', contextId: 'root', plugin: {id: ModulationMatrix.type, version: '1.0.0'},
        config: {sources: ['lfo1', {module: 'lfo2', label: 'LFO 2'}, 'synth'], targets: [{module: 'synth', parameter: 'cutoff'}, {module: 'synth', parameter: 'pos'}]}},
    ], connections: [{id: 'm1', kind: 'message', from: {moduleId: 'grid', port: 'cell'}, to: {moduleId: 'grid', port: 'cell'}}],
    modulations: [{id: 'm2', source: {moduleId: 'lfo1', port: 'output'}, target: {moduleId: 'synth', param: 'cutoff'}, depth: 500}]});
    return {runtime, document};
  }

  it('keeps what a matrix connects as one more modulation of the project, and the depths it sets', async () => {
    const {runtime, document} = project();
    await runtime.restore({...document, connections: []});
    const control = moduleControlOf(runtime.getModule('grid'))!;
    const depths = () => (control.snapshot() as {depths: number[][]}).depths;
    const cutoff = runtime.getModule('synth')!.params!.get('cutoff')!, pos = runtime.getModule('synth')!.params!.get('pos')!;
    // The modulation the project came with is in its cell.
    expect(depths()).toEqual([[500, 0], [0, 0], [0, 0]]);
    const changed = vi.fn(), stop = runtime.subscribe(changed);
    // A depth in an empty cell: the project has one more modulation, under an ID nothing has, connected and saved.
    control.interact(cell(1, 1, 0.25));
    expect(depths()).toEqual([[500, 0], [0, 0.25], [0, 0]]);
    expect(pos.modulations.map(mapping => [mapping.id, mapping.source, mapping.depth])).toEqual([['m1', 'lfo2', 0.25]]);
    expect(runtime.exportProject().modulations).toEqual([
      {id: 'm2', source: {moduleId: 'lfo1', port: 'output'}, target: {moduleId: 'synth', param: 'cutoff'}, depth: 500},
      {id: 'm1', source: {moduleId: 'lfo2', port: 'output'}, target: {moduleId: 'synth', param: 'pos'}, depth: 0.25}]);
    expect(changed).toHaveBeenCalled();
    // The next depths are set where they are; the project keeps them and nothing more is connected.
    control.interact(cell(1, 1, -0.5));
    control.interact(cell(0, 0, 1200));
    control.interact(cell(0, 1, -300));
    expect(runtime.exportProject().modulations.map(record => [record.id, record.depth])).toEqual([['m2', 1200], ['m1', -0.5], ['m3', -300]]);
    expect(cutoff.modulations.map(mapping => mapping.depth)).toEqual([1200, -300]);
    // A row whose module has no control outlet connects nothing, and the document is left as it was.
    control.interact(cell(0, 2, 100));
    expect([runtime.exportProject().modulations.length, runtime.snapshot().unresolved]).toEqual([3, []]);
    // Zero leaves the modulation connected at no depth: a cord that was drawn is not taken away by a drag through zero.
    control.interact(cell(1, 1, 0));
    expect([runtime.exportProject().modulations.find(record => record.id === 'm1')!.depth, pos.modulations.length]).toEqual([0, 1]);
    stop();
    // Restored from what was saved, the grid shows the same depths.
    const saved = runtime.exportProject();
    await runtime.restore(saved);
    expect((moduleControlOf(runtime.getModule('grid'))!.snapshot() as {depths: number[][]}).depths).toEqual([[1200, 0], [-300, 0], [0, 0]]);
  });

  it('takes an ID no connection has either', async () => {
    const {runtime, document} = project();
    await runtime.restore(document);
    moduleControlOf(runtime.getModule('grid'))!.interact(cell(1, 0, 0.1));
    expect(runtime.exportProject().modulations.map(record => record.id)).toEqual(['m2', 'm3']);
  });
});
