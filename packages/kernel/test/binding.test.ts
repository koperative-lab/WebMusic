// Parameter bindings (DEC-100, PARAM-A10): a device, a parameter, a message
// output and an expression each drive a parameter, as project data the
// runtime applies.
import {afterEach, describe, expect, it} from 'vitest';
import {
  CONTROL_VALUE, MessageOutputPort, ModuleAudioEnvironment, ModuleProjectRuntime, ParamHandle, ParamSurface, ParameterBindings, ProjectPluginRegistry, bindingValue,
  controlValueParameter, createStructurePlugins, floatMessage, moduleControlOf, numberOf, parseMessage, parseModuleProject, rangePosition, rangeValue,
  type ParamDescriptor, type ProjectBindingRecord, type ProjectEndpoint, type ProjectFactoryRequest, type ProjectModuleInstance, type ProjectParamEndpoint,
} from '../src/module';
import {createMessagePlugins} from '../src/message';
import {FakeContext} from './processor-fakes';

const CUTOFF: ParamDescriptor = {id: 'cutoff', unit: 'Hz', range: {min: 20, max: 20000}, displayRange: {min: 40, max: 18000}, defaultValue: 1000, scale: 'logarithmic'};
const LEVEL: ParamDescriptor = {id: 'level', unit: 'gain', range: {min: 0, max: 2}, displayRange: {min: 0, max: 1}, defaultValue: 0.5};
const WAVE: ParamDescriptor = {id: 'wave', unit: 'choice', range: {min: 0, max: 3}, defaultValue: 0, type: 'enum', choices: ['sine', 'triangle', 'sawtooth', 'square']};

describe('the value a binding gives (DEC-100)', () => {
  it('places a number in a range and back, by ratio when the range is logarithmic', () => {
    expect([rangePosition(5, 0, 10), rangePosition(-1, 0, 10), rangePosition(11, 0, 10), rangePosition(3, 3, 3)]).toEqual([0.5, 0, 1, 0]);
    expect(rangePosition(400, 40, 4000, true)).toBeCloseTo(0.5);
    // A reversed range runs backwards.
    expect([rangePosition(2, 10, 0), rangeValue(0.25, 10, 0)]).toEqual([0.8, 7.5]);
    expect(rangeValue(0.5, 40, 4000, true)).toBeCloseTo(400);
    expect([rangeValue(2, 0, 10), rangeValue(-1, 0, 10)]).toEqual([10, 0]);
  });

  it('writes a number itself when the binding gives no range, inside the legal one', () => {
    expect(bindingValue({}, 900, CUTOFF)).toBe(900);
    expect(bindingValue({}, 5, CUTOFF)).toBe(20);
    expect(bindingValue({}, 1.5, LEVEL)).toBe(1.5);
  });

  it('maps a position onto the target\'s display range, or the ends the binding names', () => {
    expect(bindingValue({}, 0, CUTOFF, {position: true})).toBeCloseTo(40);
    expect(bindingValue({}, 1, CUTOFF, {position: true})).toBeCloseTo(18000);
    expect(bindingValue({}, 0.5, CUTOFF, {position: true})).toBeCloseTo(Math.sqrt(40 * 18000));
    expect(bindingValue({min: 200, max: 800}, 0.5, CUTOFF, {position: true})).toBeCloseTo(400);
    expect(bindingValue({min: 1, max: 0}, 0.25, LEVEL, {position: true})).toBe(0.75);
    // A curve bends the position before it is mapped.
    expect(bindingValue({curve: 2}, 0.5, LEVEL, {position: true})).toBe(0.25);
    expect(bindingValue({curve: 0.5}, 0.25, LEVEL, {position: true})).toBe(0.5);
  });

  it('reads a number in the input range once any end is given: a source parameter\'s display range by default, else 0–1', () => {
    expect(bindingValue({inMin: 0, inMax: 127}, 127, LEVEL)).toBe(1);
    expect(bindingValue({inMax: 127, min: 0, max: 2}, 63.5, LEVEL)).toBe(1);
    expect(bindingValue({min: 0, max: 2}, 0.25, LEVEL)).toBe(0.5);
    // From a logarithmic parameter: its position by ratio.
    expect(bindingValue({min: 0, max: 1}, Math.sqrt(40 * 18000), LEVEL, {descriptor: CUTOFF})).toBeCloseTo(0.5);
    // With no range at all a source parameter's value is the value.
    expect(bindingValue({}, 0.75, LEVEL, {descriptor: LEVEL})).toBe(0.75);
  });
});

describe('ParameterBindings', () => {
  const setup = (bindings: readonly ProjectBindingRecord[]) => {
    const params = new Map<string, ParamHandle>([['a.level', new ParamHandle(LEVEL)], ['b.cutoff', new ParamHandle(CUTOFF)], ['b.level', new ParamHandle(LEVEL)], ['b.wave', new ParamHandle(WAVE)]]);
    const ports = new Map<string, MessageOutputPort>([['dial.value', new MessageOutputPort({id: 'value'})], ['other.value', new MessageOutputPort({id: 'value'})]]);
    const errors: unknown[] = [];
    const registry = new ParameterBindings({
      parameter: (endpoint: ProjectParamEndpoint) => params.get(`${endpoint.moduleId}.${endpoint.param}`),
      output: (endpoint: ProjectEndpoint) => ports.get(`${endpoint.moduleId}.${endpoint.port}`),
      onError: error => errors.push(error),
    }, bindings);
    const value = (key: string) => params.get(key)!.snapshot.baseValue;
    return {registry, params, ports, errors, value};
  };

  it('makes a target follow a source parameter, at once and on every change', () => {
    const {registry, params, value} = setup([{id: 'follow', source: {kind: 'parameter', moduleId: 'a', param: 'level'}, target: {moduleId: 'b', param: 'cutoff'}, min: 200, max: 800}]);
    // Bound, the target takes the source's position: its own value gave way.
    expect(value('b.cutoff')).toBeCloseTo(400);
    params.get('a.level')!.setBaseValue(1);
    expect(value('b.cutoff')).toBeCloseTo(800);
    expect(registry.states()).toEqual([{id: 'follow', status: 'bound'}]);
    registry.dispose();
    params.get('a.level')!.setBaseValue(0);
    expect(value('b.cutoff')).toBeCloseTo(800);
  });

  it('sets a target from each number a message output sends', () => {
    const {ports, value} = setup([
      {id: 'direct', source: {kind: 'message', moduleId: 'dial', port: 'value'}, target: {moduleId: 'b', param: 'cutoff'}},
      {id: 'ranged', source: {kind: 'message', moduleId: 'dial', port: 'value'}, target: {moduleId: 'b', param: 'level'}, inMin: 0, inMax: 2000, max: 2},
      {id: 'choice', source: {kind: 'message', moduleId: 'other', port: 'value'}, target: {moduleId: 'b', param: 'wave'}},
    ]);
    // Nothing is written until a message comes.
    expect([value('b.cutoff'), value('b.level')]).toEqual([1000, 0.5]);
    ports.get('dial.value')!.send(floatMessage(500));
    expect([value('b.cutoff'), value('b.level')]).toEqual([500, 0.5]);
    // A message with no number sets nothing; a typed target takes the nearest whole value.
    ports.get('dial.value')!.send(parseMessage('open'));
    ports.get('other.value')!.send(floatMessage(2.4));
    expect([value('b.cutoff'), value('b.wave')]).toEqual([500, 2]);
  });

  it('applies a device event as a position, and flips on each press of a key', () => {
    const {registry, params, value} = setup([
      {id: 'wheel', source: {kind: 'cc', controller: 1}, target: {moduleId: 'b', param: 'level'}},
      {id: 'key', source: {kind: 'key', key: 'a'}, target: {moduleId: 'b', param: 'wave'}, min: 0, max: 3},
      {id: 'off', source: {kind: 'cc', controller: 1}, target: {moduleId: 'a', param: 'level'}, enabled: false},
    ]);
    expect(registry.control({kind: 'cc', controller: 1, value: 127, channel: 0})).toBe(true);
    expect([value('b.level'), value('a.level')]).toEqual([1, 0.5]);
    expect(registry.control({kind: 'cc', controller: 2, value: 127, channel: 0})).toBe(false);
    registry.control({kind: 'key', key: 'a', down: true});
    expect(value('b.wave')).toBe(3);
    // The release sets nothing; the next press flips it back.
    expect(registry.control({kind: 'key', key: 'a', down: false})).toBe(false);
    registry.control({kind: 'key', key: 'a', down: true});
    expect(value('b.wave')).toBe(0);
    // Moved by something else in between, the parameter is flipped from where it stands, not from the key's last press.
    params.get('b.wave')!.setBaseValue(3);
    registry.control({kind: 'key', key: 'a', down: true});
    expect(value('b.wave')).toBe(0);
    params.get('b.wave')!.setBaseValue(1);
    registry.control({kind: 'key', key: 'a', down: true});
    expect(value('b.wave')).toBe(3);
    expect(registry.states().map(state => state.status)).toEqual(['bound', 'bound', 'disabled']);
  });

  it('computes a value from several sources with an expression', () => {
    const {registry, params, ports, value, errors} = setup([{id: 'sum', target: {moduleId: 'b', param: 'cutoff'},
      source: {kind: 'expression', expression: '200 * pow(2, $f1 * 4) + $f2 + $f3 * 100',
        inputs: [{kind: 'parameter', moduleId: 'a', param: 'level'}, {kind: 'message', moduleId: 'dial', port: 'value'}, {kind: 'cc', controller: 7}]}}]);
    // The parameter is known at once; the inputs that have said nothing read 0.
    expect(value('b.cutoff')).toBeCloseTo(200 * 2 ** 2);
    ports.get('dial.value')!.send(floatMessage(50));
    expect(value('b.cutoff')).toBeCloseTo(850);
    registry.control({kind: 'cc', controller: 7, value: 127, channel: 0});
    expect(value('b.cutoff')).toBeCloseTo(950);
    params.get('a.level')!.setBaseValue(0);
    expect(value('b.cutoff')).toBeCloseTo(350);
    expect(errors).toEqual([]);
  });

  it('writes nothing when an expression\'s result is not a number, and holds a result past the range at its end', () => {
    const {params, ports, value, errors} = setup([
      {id: 'divide', target: {moduleId: 'b', param: 'cutoff'}, source: {kind: 'expression', expression: '1000 / $f1', inputs: [{kind: 'message', moduleId: 'dial', port: 'value'}]}},
      {id: 'root', target: {moduleId: 'b', param: 'level'}, source: {kind: 'expression', expression: 'sqrt($f1 - 2)', inputs: [{kind: 'parameter', moduleId: 'a', param: 'level'}]}},
    ]);
    // The root of a negative left the level where it was, not at its lowest value.
    expect(value('b.level')).toBe(0.5);
    ports.get('dial.value')!.send(floatMessage(2));
    expect(value('b.cutoff')).toBe(500);
    // A division by zero is not a number: the cutoff stays.
    ports.get('dial.value')!.send(floatMessage(0));
    expect(value('b.cutoff')).toBe(500);
    // A result past the legal range is a number: it is held at the range's end.
    ports.get('dial.value')!.send(floatMessage(0.000001));
    expect(value('b.cutoff')).toBe(20000);
    params.get('a.level')!.setBaseValue(2);
    expect(value('b.level')).toBe(0);
    expect(errors).toEqual([]);
  });

  it('makes one lap of a ring of bindings and stops', () => {
    // B is A turned over, and A is B: no value satisfies both, and neither is written without end.
    const {params, value} = setup([
      {id: 'forth', source: {kind: 'parameter', moduleId: 'a', param: 'level'}, target: {moduleId: 'b', param: 'level'}, min: 1, max: 0},
      {id: 'back', source: {kind: 'parameter', moduleId: 'b', param: 'level'}, target: {moduleId: 'a', param: 'level'}},
    ]);
    let writes = 0;
    for (const id of ['a.level', 'b.level']) { let revision = params.get(id)!.snapshot.baseRevision; params.get(id)!.subscribe(snapshot => { if (snapshot.baseRevision !== revision) { revision = snapshot.baseRevision; writes++; } }); }
    params.get('a.level')!.setBaseValue(0.2);
    // The write, B turned over, and A given B's value: then nothing.
    expect([value('a.level'), value('b.level')]).toEqual([0.8, 0.8]);
    expect(writes).toBeLessThanOrEqual(3);
    for (let index = 0; index < 1000; index++) params.get('b.level')!.setBaseValue(index / 1000);
    expect(writes).toBeLessThanOrEqual(3 + 3000);
    expect(value('a.level')).toBe(0.999);
    expect(value('b.level')).toBeCloseTo(0.001);
  });

  it('says why a binding is not applied, and binds it when what it names appears', () => {
    const {registry, params, ports, value} = setup([
      {id: 'late', source: {kind: 'parameter', moduleId: 'c', param: 'level'}, target: {moduleId: 'b', param: 'level'}},
      {id: 'gone', source: {kind: 'message', moduleId: 'none', port: 'value'}, target: {moduleId: 'b', param: 'level'}},
      {id: 'target', source: {kind: 'cc', controller: 1}, target: {moduleId: 'z', param: 'level'}},
      {id: 'self', source: {kind: 'parameter', moduleId: 'b', param: 'level'}, target: {moduleId: 'b', param: 'level'}},
      {id: 'broken', source: {kind: 'expression', expression: '$f1 +', inputs: [{kind: 'cc', controller: 1}]}, target: {moduleId: 'b', param: 'level'}},
    ]);
    expect(registry.states()).toEqual([
      {id: 'late', status: 'unresolved', reason: 'No parameter c.level.'},
      {id: 'gone', status: 'unresolved', reason: 'No message output none.value.'},
      {id: 'target', status: 'unresolved', reason: 'No parameter z.level.'},
      {id: 'self', status: 'unresolved', reason: 'A parameter cannot be bound to itself.'},
      {id: 'broken', status: 'unresolved', reason: expect.stringContaining('expr')},
    ]);
    expect(registry.control({kind: 'cc', controller: 1, value: 64, channel: 0})).toBe(false);
    params.set('c.level', new ParamHandle(LEVEL, {baseValue: 0.25}));
    ports.set('none.value', new MessageOutputPort({id: 'value'}));
    registry.refresh();
    expect(value('b.level')).toBe(0.25);
    expect(registry.states().slice(0, 2).map(state => state.status)).toEqual(['bound', 'bound']);
    // A source that is disposed stops driving, and a new one under its name takes over at the next look.
    params.get('c.level')!.dispose();
    params.set('c.level', new ParamHandle(LEVEL, {baseValue: 0.75}));
    registry.refresh();
    expect(value('b.level')).toBe(0.75);
  });

  it('goes on from where it is when the list or a module is replaced, and applies what says something new', () => {
    const follow: ProjectBindingRecord = {id: 'follow', source: {kind: 'parameter', moduleId: 'a', param: 'level'}, target: {moduleId: 'b', param: 'level'}};
    const wave: ProjectBindingRecord = {id: 'wave', source: {kind: 'parameter', moduleId: 'a', param: 'level'}, target: {moduleId: 'b', param: 'wave'}, min: 0, max: 2};
    const {registry, params, value} = setup([follow]);
    // Moved by hand since the binding set it: nothing below is a reason to move it back.
    params.get('b.level')!.setBaseValue(0.1);
    registry.refresh();
    registry.set([{...follow}, wave]);
    expect([value('b.level'), value('b.wave')]).toEqual([0.1, 1]);
    const again = (key: string, baseValue: number, settled = false) => {
      const [previous, next] = [params.get(key)!, new ParamHandle(key.endsWith('wave') ? WAVE : LEVEL, {baseValue})];
      params.set(key, next);
      registry.refresh(settled ? new Set([next]) : undefined);
      previous.dispose();
    };
    // The source is another one that says the same; then one that says something else.
    again('a.level', 0.5);
    expect([value('b.level'), value('b.wave')]).toEqual([0.1, 1]);
    again('a.level', 1);
    expect([value('b.level'), value('b.wave')]).toEqual([1, 2]);
    // The target is another one: it is set, unless it was given the value it is to have.
    params.get('b.level')!.setBaseValue(0.2);
    again('b.level', 0.2, true);
    expect(value('b.level')).toBe(0.2);
    again('b.level', 0.5);
    expect([value('b.level'), value('b.wave')]).toEqual([1, 2]);
    // The binding holds between the ones that are there, and one that says something else is applied.
    params.get('a.level')!.setBaseValue(0.5);
    expect(value('b.level')).toBe(0.5);
    params.get('b.level')!.setBaseValue(0.1);
    registry.set([{...follow, min: 0, max: 2}, wave]);
    expect(value('b.level')).toBe(1);
  });

  it('lets two parameters follow each other without running away', () => {
    const {params, value} = setup([
      {id: 'ab', source: {kind: 'parameter', moduleId: 'a', param: 'level'}, target: {moduleId: 'b', param: 'level'}},
      {id: 'ba', source: {kind: 'parameter', moduleId: 'b', param: 'level'}, target: {moduleId: 'a', param: 'level'}},
    ]);
    params.get('a.level')!.setBaseValue(0.9);
    expect([value('a.level'), value('b.level')]).toEqual([0.9, 0.9]);
    params.get('b.level')!.setBaseValue(0.1);
    expect([value('a.level'), value('b.level')]).toEqual([0.1, 0.1]);
  });

  it('reports a write the target refuses and keeps the binding', () => {
    const refusing = new ParamHandle(LEVEL, {apply: value => { if (value > 0.6) throw new Error('too loud'); }});
    const errors: unknown[] = [];
    const registry = new ParameterBindings({parameter: () => refusing, output: () => undefined, onError: error => errors.push(error)},
      [{id: 'wheel', source: {kind: 'cc', controller: 1}, target: {moduleId: 'b', param: 'level'}}]);
    expect(registry.control({kind: 'cc', controller: 1, value: 127, channel: 0})).toBe(false);
    expect(errors).toHaveLength(1);
    expect(registry.control({kind: 'cc', controller: 1, value: 0, channel: 0})).toBe(true);
    expect(refusing.snapshot.baseValue).toBe(0);
  });
});

describe('bindings in a project (PARAM-A10)', () => {
  const runtimes: ModuleProjectRuntime[] = [];
  afterEach(() => { for (const runtime of runtimes.splice(0)) runtime.dispose(); });
  const setup = () => {
    const plugins = new ProjectPluginRegistry();
    for (const plugin of createStructurePlugins()) plugins.register(plugin);
    plugins.register({id: 'voice', version: '1', create: (request: ProjectFactoryRequest): ProjectModuleInstance => {
      const params = new ParamSurface([new ParamHandle(CUTOFF), new ParamHandle(LEVEL), new ParamHandle(WAVE)]);
      return {module: {id: request.record.id, params}, dispose: () => { for (const param of params) param.dispose(); }};
    }});
    // A module with one message output, as a dial has.
    plugins.register({id: 'knob', version: '1', create: (request: ProjectFactoryRequest): ProjectModuleInstance => {
      const port = new MessageOutputPort({id: 'value'});
      return {module: {id: request.record.id, ports: () => [port]}, ports: [{id: 'value', kind: 'message', direction: 'output'}], dispose: () => port.dispose()};
    }});
    const runtime = new ModuleProjectRuntime({audio: new ModuleAudioEnvironment({context: new FakeContext() as unknown as BaseAudioContext}), plugins});
    runtimes.push(runtime);
    return runtime;
  };
  const voice = (id: string) => ({id, contextId: 'root', plugin: {id: 'voice', version: '1'}, config: {}});
  const bindings: ProjectBindingRecord[] = [
    {id: 'device', source: {kind: 'cc', controller: 74}, target: {moduleId: 'lead', param: 'cutoff'}, min: 200, max: 3200},
    {id: 'parameter', source: {kind: 'parameter', moduleId: 'lead', param: 'level'}, target: {moduleId: 'pad', param: 'level'}},
    {id: 'message', source: {kind: 'message', moduleId: 'dial', port: 'value'}, target: {moduleId: 'pad', param: 'cutoff'}, inMin: 0, inMax: 127},
    {id: 'expression', source: {kind: 'expression', expression: '$f1 * 3', inputs: [{kind: 'parameter', moduleId: 'lead', param: 'level'}]}, target: {moduleId: 'pad', param: 'wave'}},
  ];
  const project = (extra: Record<string, unknown> = {}) => parseModuleProject({schema: 'webmusic.module-project', version: 1, id: 'bound', contexts: [{id: 'root'}],
    modules: [voice('lead'), voice('pad'), {id: 'dial', contextId: 'root', plugin: {id: 'knob', version: '1'}, config: {}}],
    bindings, ...extra});
  const value = (runtime: ModuleProjectRuntime, moduleId: string, param: string) => runtime.getModule(moduleId)!.params!.get(param)!.snapshot.baseValue;

  it('reads bindings as project data and refuses one that names nothing', () => {
    const parsed = project();
    expect(parsed.bindings).toEqual(bindings);
    expect(parseModuleProject(JSON.parse(JSON.stringify(parsed))).bindings).toEqual(bindings);
    // A project without them has no key, as before.
    expect('bindings' in parseModuleProject({schema: 'webmusic.module-project', version: 1, id: 'none', contexts: [{id: 'root'}], modules: []})).toBe(false);
    const bad = (binding: unknown) => () => project({bindings: [binding]});
    expect(bad({id: 'x', source: {kind: 'cc', controller: 1}, target: {moduleId: 'nobody', param: 'level'}})).toThrow('missing module nobody');
    expect(bad({id: 'x', source: {kind: 'parameter', moduleId: 'nobody', param: 'level'}, target: {moduleId: 'lead', param: 'level'}})).toThrow('missing module nobody');
    expect(bad({id: 'x', source: {kind: 'wind'}, target: {moduleId: 'lead', param: 'level'}})).toThrow('unsupported value');
    expect(bad({id: 'x', source: {kind: 'cc', controller: 1}, target: {moduleId: 'lead', param: 'level'}, curve: 0})).toThrow('above zero');
    expect(bad({id: 'x', source: {kind: 'cc', controller: 1}, target: {moduleId: 'lead', param: 'level'}, depth: 1})).toThrow('not a supported field');
    expect(bad({id: 'x', source: {kind: 'expression', expression: '$f1', inputs: Array.from({length: 10}, () => ({kind: 'cc', controller: 1}))}, target: {moduleId: 'lead', param: 'level'}})).toThrow('nine');
    expect(() => project({bindings: [bindings[0], bindings[0]]})).toThrow('Duplicate binding');
  });

  it('drives a parameter from a device, a parameter, a message output and an expression, with no editor', async () => {
    const runtime = setup();
    await runtime.restore(project());
    expect(runtime.bindingStates()).toEqual(bindings.map(binding => ({id: binding.id, status: 'bound'})));
    // The bindings from a parameter held from the start: the pad follows the lead.
    expect([value(runtime, 'pad', 'level'), value(runtime, 'pad', 'wave')]).toEqual([0.5, 2]);
    runtime.getModule('lead')!.params!.get('level')!.setBaseValue(1);
    expect([value(runtime, 'pad', 'level'), value(runtime, 'pad', 'wave')]).toEqual([1, 3]);
    // A device event is handed to the runtime by whoever has the device.
    expect(runtime.control({kind: 'cc', controller: 74, value: 127, channel: 0})).toBe(true);
    expect(value(runtime, 'lead', 'cutoff')).toBeCloseTo(3200);
    expect(runtime.control({kind: 'cc', controller: 1, value: 127, channel: 0})).toBe(false);
    // The dial's own output, with no cord.
    const dial = runtime.getModule('dial')!.ports!().find(port => port.family === 'message' && port.direction === 'output') as unknown as MessageOutputPort;
    dial.send(floatMessage(127));
    expect(value(runtime, 'pad', 'cutoff')).toBeCloseTo(18000);
    // Saved with the project, and applied again when it is opened.
    const saved = runtime.exportProject();
    expect(saved.bindings).toEqual(bindings);
    const again = setup();
    await again.restore(saved);
    expect(again.bindingStates().every(state => state.status === 'bound')).toBe(true);
    expect(value(again, 'pad', 'wave')).toBe(3);
  });

  it('replaces the bindings without rebuilding, and drops those of a module that is removed', async () => {
    const runtime = setup();
    await runtime.restore(project());
    const lead = runtime.getModule('lead');
    runtime.updateBindings([{id: 'only', source: {kind: 'cc', controller: 1}, target: {moduleId: 'lead', param: 'level'}, min: 0, max: 2}]);
    expect(runtime.getModule('lead')).toBe(lead);
    expect(runtime.bindingStates()).toEqual([{id: 'only', status: 'bound'}]);
    // The old ones are gone: the pad no longer follows.
    runtime.control({kind: 'cc', controller: 1, value: 127, channel: 0});
    expect([value(runtime, 'lead', 'level'), value(runtime, 'pad', 'level')]).toEqual([2, 0.5]);
    expect(runtime.control({kind: 'cc', controller: 74, value: 0, channel: 0})).toBe(false);
    runtime.updateBindings([...bindings]);
    runtime.removeModule('pad');
    expect(runtime.exportProject().bindings).toEqual([bindings[0]]);
    expect(runtime.bindingStates()).toEqual([{id: 'device', status: 'bound'}]);
    runtime.removeModule('lead');
    expect(runtime.exportProject().bindings).toEqual([]);
  });

  it('applies a project\'s mappings to device events as well', async () => {
    const runtime = setup();
    await runtime.restore(project({bindings: [], mappings: [
      {id: 'map1', source: {kind: 'cc', controller: 7}, target: {moduleId: 'lead', param: 'level'}},
      {id: 'map2', source: {kind: 'key', key: 'm'}, target: {moduleId: 'pad', param: 'level'}}]}));
    expect(runtime.control({kind: 'cc', controller: 7, value: 127, channel: 3})).toBe(true);
    expect(value(runtime, 'lead', 'level')).toBe(1);
    runtime.control({kind: 'key', key: 'm', down: true});
    expect(value(runtime, 'pad', 'level')).toBe(1);
    runtime.control({kind: 'key', key: 'm', down: true});
    expect(value(runtime, 'pad', 'level')).toBe(0);
    // Replaced mappings are the ones applied.
    runtime.updateMappings([{id: 'map3', source: {kind: 'cc', controller: 8}, target: {moduleId: 'lead', param: 'level'}}]);
    expect(runtime.control({kind: 'cc', controller: 7, value: 0, channel: 0})).toBe(false);
    expect(runtime.control({kind: 'cc', controller: 8, value: 0, channel: 0})).toBe(true);
    expect(value(runtime, 'lead', 'level')).toBe(0);
  });

  it('maps a device onto the value a control module holds itself, which is no parameter', async () => {
    const plugins = new ProjectPluginRegistry();
    for (const plugin of [...createStructurePlugins(), ...createMessagePlugins()]) plugins.register(plugin);
    const runtime = new ModuleProjectRuntime({audio: new ModuleAudioEnvironment({context: new FakeContext() as unknown as BaseAudioContext}), plugins});
    runtimes.push(runtime);
    const box = (id: string, type: string, config: Record<string, unknown>) => ({id, contextId: 'root', plugin: {id: type, version: '1.0.0'}, config});
    await runtime.restore(parseModuleProject({schema: 'webmusic.module-project', version: 1, id: 'held', contexts: [{id: 'root'}],
      modules: [
        box('dial', 'webmusic.number', {control: 'dial', min: 200, max: 4000, float: true, value: 200}),
        box('steps', 'webmusic.number', {control: 'slider'}),
        box('switch', 'webmusic.toggle', {}),
        box('wave', 'webmusic.choice', {control: 'tab', items: ['sine', 'saw', 'square']}),
        box('comment', 'webmusic.message-box', {text: 'hello'}),
      ],
      mappings: [
        {id: 'map1', source: {kind: 'cc', controller: 21}, target: {moduleId: 'dial', param: CONTROL_VALUE}},
        {id: 'map2', source: {kind: 'cc', controller: 22}, target: {moduleId: 'steps', param: CONTROL_VALUE}},
        {id: 'map3', source: {kind: 'key', key: 's'}, target: {moduleId: 'switch', param: CONTROL_VALUE}},
        {id: 'map4', source: {kind: 'cc', controller: 23}, target: {moduleId: 'wave', param: CONTROL_VALUE}},
        {id: 'map5', source: {kind: 'cc', controller: 24}, target: {moduleId: 'comment', param: CONTROL_VALUE}},
      ]}));
    const shown = (id: string) => moduleControlOf(runtime.getModule(id))!.snapshot() as Record<string, unknown>;
    // The value is sent on, as when a user turns the dial: a cord or a binding from its outlet follows.
    const sent: number[] = [];
    const outlet = runtime.getModule('dial')!.ports!().find(port => port.family === 'message' && port.direction === 'output') as unknown as MessageOutputPort;
    outlet.subscribe(item => { const number = numberOf(item); if (number !== undefined) sent.push(number); });
    expect(runtime.control({kind: 'cc', controller: 21, value: 127, channel: 0})).toBe(true);
    expect([shown('dial').value, sent]).toEqual([4000, [4000]]);
    runtime.control({kind: 'cc', controller: 21, value: 0, channel: 0});
    expect(shown('dial').value).toBe(200);
    // A number with no range of its own runs 0 to 127, whole.
    runtime.control({kind: 'cc', controller: 22, value: 64, channel: 0});
    expect(shown('steps').value).toBe(64);
    // A key flips a toggle; a controller chooses among a menu's or the tabs' items.
    runtime.control({kind: 'key', key: 's', down: true});
    expect(shown('switch').on).toBe(true);
    runtime.control({kind: 'key', key: 's', down: true});
    expect(shown('switch').on).toBe(false);
    runtime.control({kind: 'cc', controller: 23, value: 127, channel: 0});
    expect(shown('wave').index).toBe(2);
    // A control that holds no such value takes none.
    expect(runtime.control({kind: 'cc', controller: 24, value: 127, channel: 0})).toBe(false);
    expect(controlValueParameter(runtime.getModule('comment'))).toBeUndefined();
    expect(controlValueParameter(runtime.getModule('dial'))!.descriptor.range).toEqual({min: 200, max: 4000});
    // Saved as the project had them.
    expect(runtime.exportProject().mappings!.map(mapping => mapping.target.param)).toEqual(Array(5).fill('#value'));
  });
});
