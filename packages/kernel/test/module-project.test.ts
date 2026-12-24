import {afterEach, describe, expect, it, vi, type Mock} from 'vitest';
import {
  AudioOutputPort, ModuleAudioEnvironment, ModuleProjectRuntime, ParamHandle, ParamSurface,
  ProjectModuleUnavailableError, ProjectPluginRegistry, createConnectionLease, isProjectModuleUnavailable,
  parseModuleProject, serializeModuleProject,
  type ConnectionLease, type ModuleProject, type ModuleRegistry, type ProjectFactoryRequest, type ProjectJsonObject, type ProjectModuleInstance, type ProjectStyleRule,
  PROJECT_AUTOMATION,
} from '../src/module';

function document(overrides: Partial<ModuleProject> = {}): ModuleProject {
  return parseModuleProject({schema: 'webmusic.module-project', version: 1, id: 'project',
    contexts: [{id: 'root'}], modules: [
      {id: 'voice', contextId: 'root', plugin: {id: 'gain', version: '1'}, config: {}, params: {gain: 0.4}},
      {id: 'output', contextId: 'root', plugin: {id: 'gain', version: '1'}, config: {}},
    ], connections: [{id: 'route', kind: 'audio', from: {moduleId: 'voice', port: 'out'}, to: {moduleId: 'output', port: 'in'}, mode: 'replace'}],
    ...overrides});
}
class Parameter {
  value = 1;
  automationRate = 'a-rate';
  readonly events: unknown[][] = [];
  onSet?: (value: number) => void;
  setValueAtTime(value: number, time: number) { this.onSet?.(value); this.value = value; this.events.push(['set', value, time]); return this; }
  cancelScheduledValues(time: number) { this.events.push(['cancel', time]); return this; }
  linearRampToValueAtTime(value: number, time: number) { this.events.push(['linear', value, time]); return this; }
  exponentialRampToValueAtTime(value: number, time: number) { this.events.push(['exponential', value, time]); return this; }
}
class Node {
  readonly gain = new Parameter();
  readonly offset = new Parameter();
  readonly frequency = new Parameter();
  readonly edges = new Set<unknown>();
  readonly disconnect = vi.fn((target?: unknown) => { if (target) this.edges.delete(target); else this.edges.clear(); });
  readonly start = vi.fn();
  readonly stop = vi.fn();
  constructor(readonly context: Context) {}
  connect(target: unknown) { this.edges.add(target); return target; }
}
class Context {
  currentTime = 10;
  state = 'running';
  sampleRate = 48000;
  readonly nodes: Node[] = [];
  readonly destination = new Node(this);
  readonly close = vi.fn();
  readonly createGain = vi.fn(() => this.node());
  readonly createConstantSource = vi.fn(() => this.node());
  readonly createOscillator = vi.fn(() => this.node());
  private node(): Node { const node = new Node(this); this.nodes.push(node); return node; }
  get native(): BaseAudioContext { return this as unknown as BaseAudioContext; }
}
interface Instance extends ProjectModuleInstance { readonly node: Node; readonly dispose: Mock<() => void>; readonly request: ProjectFactoryRequest }
function setup() {
  const context = new Context(), plugins = new ProjectPluginRegistry();
  const created: Instance[] = [];
  const create = vi.fn((request: ProjectFactoryRequest): Instance => {
    const node = context.createGain();
    const output = new AudioOutputPort(node as unknown as AudioNode);
    const gain = new ParamHandle({id: 'gain', unit: 'ratio', range: {min: 0, max: 2}, defaultValue: 1, modulation: 'audio-rate', updateTiming: 'scheduled'}, {apply: value => { node.gain.value = value; }});
    const instance: Instance = {
      node, request,
      module: {id: request.record.id, params: new ParamSurface([gain]),
        prepare: () => { output.setDefault(request.context.destination?.()); },
        getPort: id => id === 'out' ? output : undefined},
      ports: [{id: 'out', kind: 'audio', direction: 'output'}, {id: 'in', kind: 'audio', direction: 'input'}],
      getInput: id => id === 'in' ? node as unknown as AudioNode : undefined,
      getControl: id => id === 'cv' ? {output: node as unknown as AudioNode, rate: 'a-rate', range: {min: -1, max: 1}} : undefined,
      childContext: scope => scope,
      dispose: vi.fn(() => { output.dispose(); gain.dispose(); node.disconnect(); }),
    };
    created.push(instance); return instance;
  });
  plugins.register({id: 'gain', version: '1', create});
  const audio = new ModuleAudioEnvironment({context: context.native});
  const runtime = new ModuleProjectRuntime({audio, plugins});
  return {context, plugins, created, create, audio, runtime};
}
const runtimes: ModuleProjectRuntime[] = [];
afterEach(() => { for (const runtime of runtimes.splice(0)) runtime.dispose(); });
function fixture() { const result = setup(); runtimes.push(result.runtime); return result; }

describe('versioned module project data', () => {
  it('round-trips exact stable IDs, source references and unavailable plugin configuration', () => {
    const project = document({assets: [{id: 'midi', uri: 'app:lead.mid', mediaType: 'audio/midi'}], modules: [
      {id: 'voice', contextId: 'root', plugin: {id: 'not-installed', version: '2.4'}, label: 'Lead', config: {envelope: [0.1, 0.2, 0.5, 0.3]}, assets: {source: 'midi'}, params: {cutoff: 1200}},
      {id: 'output', contextId: 'root', plugin: {id: 'gain', version: '1'}, config: {}},
    ], layout: {modules: [{moduleId: 'voice', x: 100, y: 50}]}});
    expect(parseModuleProject(serializeModuleProject(project))).toEqual(project);
    expect(Object.isFrozen(project.modules[0].config)).toBe(true);
    expect(project.modules[0].plugin.version).toBe('2.4');
  });

  it('keeps the presentation\'s custom properties and refuses what is not one (DEC-088)', () => {
    const themed = document({layout: {modules: [], style: {'--wm-foreground': '#204060', '--wm-control-radius': '4px'}}});
    expect(themed.layout.style).toEqual({'--wm-foreground': '#204060', '--wm-control-radius': '4px'});
    expect(parseModuleProject(serializeModuleProject(themed))).toEqual(themed);
    // No style is no key, so a project without one is the project it was.
    expect('style' in document({layout: {modules: [], style: {}}}).layout).toBe(false);
    expect(() => document({layout: {modules: [], style: {color: 'red'}}})).toThrow(/custom properties/);
    expect(() => document({layout: {modules: [], style: {'--WM-x': 'red'}}})).toThrow(/custom properties/);
    expect(() => document({layout: {modules: [], style: {'--wm-foreground': 3} as never}})).toThrow(/nonempty string/);
    expect(() => document({layout: {modules: [], style: {'--wm-foreground': ' '}}})).toThrow(/nonempty string/);
    expect(() => document({layout: {modules: [], style: {'--wm-foreground': 'x'.repeat(257)}}})).toThrow(/256 characters/);
    expect(() => document({layout: {modules: [], style: ['--wm-foreground'] as never}})).toThrow();
  });

  it('keeps the presentation\'s skins and fonts as plain data (DEC-101)', () => {
    const skins = {dial: {width: 64, height: 80, layers: [{kind: 'rotate', asset: 'cap', from: -135, to: 135}]}, 'no-such-control': {anything: [1, 'two', null]}};
    const fonts = [{family: 'Plate Mono', asset: 'face'}, {family: 'Plate Mono', asset: 'face-bold', weight: '700', style: 'italic'}];
    const styled = document({layout: {modules: [], skins, fonts}});
    expect(styled.layout.skins).toEqual(skins);
    expect(styled.layout.fonts).toEqual(fonts);
    expect(parseModuleProject(serializeModuleProject(styled))).toEqual(styled);
    expect(Object.isFrozen(styled.layout.skins!.dial!.layers)).toBe(true);
    // What a skin holds, and whether a font's asset exists and is a font, is the host's to decide.
    expect(document({layout: {modules: [], fonts: [{family: 'A', asset: 'undeclared'}]}}).layout.fonts).toHaveLength(1);
    // None is no key, so a project without them is the project it was.
    expect(Object.keys(document({layout: {modules: [], skins: {}, fonts: []}}).layout)).toEqual(['modules']);
    expect(() => document({layout: {modules: [], skins: [] as never}})).toThrow();
    expect(() => document({layout: {modules: [], skins: {Dial: {}}}})).toThrow(/lowercase/);
    expect(() => document({layout: {modules: [], skins: {dial: 'cap.png'} as never}})).toThrow(/object/);
    expect(() => document({layout: {modules: [], skins: Object.fromEntries(Array.from({length: 65}, (_, index) => [`k${index}`, {}]))}})).toThrow(/64 skins/);
    expect(() => document({layout: {modules: [], fonts: {} as never}})).toThrow();
    expect(() => document({layout: {modules: [], fonts: [{family: 'A'} as never]}})).toThrow(/asset/);
    expect(() => document({layout: {modules: [], fonts: [{family: ' A', asset: 'face'}]}})).toThrow(/trimmed/);
    expect(() => document({layout: {modules: [], fonts: [{family: 'A', asset: 'face', src: 'url(x)'} as never]}})).toThrow(/supported field/);
    expect(() => document({layout: {modules: [], fonts: Array.from({length: 65}, () => ({family: 'A', asset: 'face'}))}})).toThrow(/64 fonts/);
  });

  it('keeps a stage its author sized (DEC-103)', () => {
    const sized = document({layout: {modules: [], stage: {width: 1008, height: 704}}});
    expect(sized.layout.stage).toEqual({width: 1008, height: 704});
    expect(parseModuleProject(serializeModuleProject(sized))).toEqual(sized);
    expect('stage' in document({layout: {modules: []}}).layout).toBe(false);
    expect(() => document({layout: {modules: [], stage: {width: 0, height: 100}}})).toThrow(/layout\.stage\.width/);
    expect(() => document({layout: {modules: [], stage: {width: 100, height: 20000}}})).toThrow(/layout\.stage\.height/);
    expect(() => document({layout: {modules: [], stage: {width: 100, height: 100, x: 0} as never}})).toThrow(/supported field/);
    expect(() => document({layout: {modules: [], stage: [100, 100] as never}})).toThrow();
  });

  it('keeps the presentation\'s text and media as plain data (DEC-102)', () => {
    const decorations = [{id: 'title', kind: 'text', x: 0, y: 0, width: 200, height: 32, text: 'Arabesque No. 1'}, {id: 'art', kind: 'picture', asset: 'cover', anything: [1, null]}];
    const decorated = document({layout: {modules: [], decorations: decorations as never}});
    expect(decorated.layout.decorations).toEqual(decorations);
    expect(parseModuleProject(serializeModuleProject(decorated))).toEqual(decorated);
    expect(Object.isFrozen(decorated.layout.decorations![0])).toBe(true);
    // None is no key; what is not a list of objects is refused, and so is a list past the limit.
    expect('decorations' in document({layout: {modules: [], decorations: []}}).layout).toBe(false);
    expect(() => document({layout: {modules: [], decorations: {} as never}})).toThrow();
    expect(() => document({layout: {modules: [], decorations: ['title'] as never}})).toThrow(/object/);
    expect(() => document({layout: {modules: [], decorations: Array.from({length: 257}, () => ({}))}})).toThrow(/256 items/);
  });

  it('keeps the presentation\'s style rules as plain data and refuses what is not one (DEC-101)', () => {
    const rules: ProjectStyleRule[] = [
      {part: 'knob-arc', state: 'hover', declarations: {stroke: '#e8b100', 'stroke-width': '4'}},
      {part: 'mixer-strip', declarations: {'--wm-fader-fill': 'crimson', 'box-shadow': '0 1px 2px rgb(0 0 0 / 40%)'}},
    ];
    const ruled = document({layout: {modules: [], rules}});
    expect(ruled.layout.rules).toEqual(rules);
    expect(parseModuleProject(serializeModuleProject(ruled))).toEqual(ruled);
    expect(Object.isFrozen(ruled.layout.rules![0]!.declarations)).toBe(true);
    // Which parts, states and properties exist is the host's to decide: Kernel keeps any well-formed name.
    expect(document({layout: {modules: [], rules: [{part: 'no-such-part', declarations: {display: 'none'}}]}}).layout.rules).toHaveLength(1);
    // No rules is no key, so a project without them is the project it was.
    expect('rules' in document({layout: {modules: [], rules: []}}).layout).toBe(false);
    expect(() => document({layout: {modules: [], rules: {} as never}})).toThrow();
    expect(() => document({layout: {modules: [], rules: [{part: 'Knob', declarations: {}}]}})).toThrow(/lowercase/);
    expect(() => document({layout: {modules: [], rules: [{part: 'knob-arc', state: ':hover', declarations: {}}]}})).toThrow(/lowercase/);
    expect(() => document({layout: {modules: [], rules: [{part: 'knob-arc', selector: '*', declarations: {}} as never]}})).toThrow();
    expect(() => document({layout: {modules: [], rules: [{part: 'knob-arc'} as never]}})).toThrow();
    expect(() => document({layout: {modules: [], rules: [{part: 'knob-arc', declarations: {'Stroke': 'red'}}]}})).toThrow(/CSS properties/);
    expect(() => document({layout: {modules: [], rules: [{part: 'knob-arc', declarations: {stroke: 3} as never}]}})).toThrow(/nonempty string/);
    expect(() => document({layout: {modules: [], rules: [{part: 'knob-arc', declarations: {stroke: 'x'.repeat(257)}}]}})).toThrow(/256 characters/);
    expect(() => document({layout: {modules: [], rules: Array.from({length: 1025}, () => ({part: 'knob-arc', declarations: {stroke: 'red'}}))}})).toThrow(/1024 rules/);
    expect(() => document({layout: {modules: [], rules: [{part: 'knob-arc', declarations: Object.fromEntries(Array.from({length: 65}, (_, index) => [`p${index}`, 'x']))}]}})).toThrow(/64 properties/);
  });

  it('keeps a host\'s page with the layout as plain data (DEC-092)', () => {
    const page = {id: 'page', type: 'box', children: [{id: 'title', type: 'text', text: 'Arabesque'}, {id: 'c1', type: 'component', module: 'voice'}]};
    const paged = document({layout: {modules: [], page: page as never}});
    expect(paged.layout.page).toEqual(page);
    expect(parseModuleProject(serializeModuleProject(paged))).toEqual(paged);
    expect('page' in document({layout: {modules: []}}).layout).toBe(false);
    // A page is an object; what is in it is the host's to read, and the project's limits still bound it.
    expect(() => document({layout: {modules: [], page: ['box'] as never}})).toThrow();
    expect(() => document({layout: {modules: [], page: {text: 'x'.repeat(70000)}}})).toThrow(/limits/);
  });

  it('rejects accessors without invoking them and rejects native/prototype data', () => {
    const read = vi.fn(() => 'value');
    const data = {...document(), config: {}};
    Object.defineProperty(data, 'id', {get: read, enumerable: true});
    expect(() => parseModuleProject(data)).toThrow('accessors');
    expect(read).not.toHaveBeenCalled();
    expect(() => parseModuleProject('{"schema":"webmusic.module-project","version":1,"__proto__":{"polluted":true}}')).toThrow('unsafe');
    expect(() => parseModuleProject({...document(), modules: [{...document().modules[0], config: {node: new Date()}}]})).toThrow('plain prototypes');
    expect(({} as {polluted?: boolean}).polluted).toBeUndefined();
  });

  it('rejects cycles, sparse arrays, oversized structures, nonfinite numbers and unsupported versions', () => {
    const cyclic: Record<string, unknown> = {}; cyclic.self = cyclic;
    expect(() => parseModuleProject(cyclic)).toThrow('cycles');
    expect(() => parseModuleProject({...document(), assets: Array(2)})).toThrow('holes');
    expect(() => parseModuleProject({...document(), id: 'a'.repeat(300)})).toThrow('256');
    expect(() => parseModuleProject({...document(), session: {positionSeconds: Infinity, rate: 1}})).toThrow('finite');
    expect(() => parseModuleProject({...document(), version: 2})).toThrow('schema/version');
  });

  it('rejects encoded JSON that escapes beyond the parser text limit', () => {
    const initial = document();
    const config = Object.fromEntries(Array.from({length: 6}, (_, index) => [`text${index}`, '\u0001'.repeat(60000)]));
    const accepted = document({modules: [{...initial.modules[0], config}, initial.modules[1]]});
    expect(() => serializeModuleProject(accepted)).toThrow('Project JSON text exceeds size limit.');
    expect(() => parseModuleProject(JSON.stringify(accepted))).toThrow('Project JSON text exceeds size limit.');
    const smaller = document({modules: [{...initial.modules[0], config: {text: '\u0001'.repeat(60000)}}, initial.modules[1]]});
    expect(parseModuleProject(serializeModuleProject(smaller))).toEqual(smaller);
  });

  it('checks indentation against the same text limit without rejecting compact output', () => {
    let config: ProjectJsonObject = Object.fromEntries(Array.from({length: 4}, (_, index) => [`values${index}`, Array<number>(10000).fill(0)]));
    for (let depth = 0; depth < 24; depth++) config = {nested: config};
    const initial = document();
    const accepted = document({modules: [{...initial.modules[0], config}, initial.modules[1]]});
    expect(parseModuleProject(serializeModuleProject(accepted))).toEqual(accepted);
    expect(() => serializeModuleProject(accepted, 2)).toThrow('Project JSON text exceeds size limit.');
  });

  it('rejects identity collisions, dangling references, context cycles and owner dependency cycles', () => {
    const project = document();
    expect(() => document({modules: [project.modules[0], project.modules[0]]})).toThrow('duplicate ID');
    expect(() => document({contexts: [{id: 'root'}, {id: 'child', parentId: 'missing'}]})).toThrow('Missing parent');
    expect(() => document({contexts: [{id: 'root'}, {id: 'a', parentId: 'b'}, {id: 'b', parentId: 'a'}]})).toThrow('cycle');
    expect(() => document({contexts: [{id: 'root'}, {id: 'child', parentId: 'root', ownerModuleId: 'voice'}], modules: [{...project.modules[0], contextId: 'child'}, project.modules[1]]})).toThrow('direct parent');
    expect(() => document({modules: [{...project.modules[0], assets: {source: 'missing'}}, project.modules[1]]})).toThrow('missing asset');
  });

  it('rejects duplicate replacement routes, audio feedback, duplicate automation and unordered timelines', () => {
    const project = document();
    expect(() => document({connections: [...project.connections, {...project.connections[0], id: 'duplicate'}]})).toThrow('one replacement');
    expect(() => document({connections: [...project.connections, {id: 'back', kind: 'audio', from: {moduleId: 'output', port: 'out'}, to: {moduleId: 'voice', port: 'in'}}]})).toThrow('feedback');
    const track = {id: 'lane', target: {moduleId: 'voice', param: 'gain'}, points: [{type: 'set' as const, timeSeconds: 0, value: 0.5}]};
    expect(() => document({automation: [track, {...track, id: 'second'}]})).toThrow('one project automation');
    expect(() => document({automation: [{...track, points: [{type: 'set', timeSeconds: 1, value: 0.5}, {type: 'linear', timeSeconds: 0, value: 1}]}]})).toThrow('ordered');
  });
});

describe('owned project restoration', () => {
  it('prepares one graph, captures live parameters/macros, and keeps storage and audio ownership external', async () => {
    const {runtime, context, created} = fixture();
    await expect(runtime.restore(document({macros: [{id: 'level', value: 0.4, targets: [{moduleId: 'voice', param: 'gain', min: 0, max: 1}]}], session: {positionSeconds: 2, rate: 1.5, loop: {startSeconds: 1, endSeconds: 4}}}))).resolves.toMatchObject({status: 'committed'});
    expect(runtime.session?.snapshot).toMatchObject({paused: true, position: 2, rate: 1.5});
    expect(created).toHaveLength(2);
    expect(created[0].node.edges.has(created[1].node)).toBe(true);
    expect(created[0].module.params?.get('gain')?.snapshot.baseValue).toBe(0.4);
    runtime.getMacro('level')!.setValue(0.7);
    const saved = runtime.exportProject();
    expect(saved.modules[0].params?.gain).toBe(0.7);
    expect(saved.macros[0].value).toBe(0.7);
    runtime.dispose(); runtime.dispose();
    expect(created.every(instance => instance.dispose.mock.calls.length === 1)).toBe(true);
    expect(context.close).not.toHaveBeenCalled();
  });

  it('renames, reorders and moves modules without rebuilding or changing IDs/connections', async () => {
    const {runtime, create, created} = fixture();
    await runtime.restore(document());
    const session = runtime.session, original = runtime.getModule('voice');
    runtime.updatePresentation({modules: [{id: 'output', label: 'New output'}, {id: 'voice', label: 'Renamed lead'}]});
    runtime.updateLayout({modules: [{moduleId: 'voice', x: -20, y: 40}]});
    expect(runtime.getModule('voice')).toBe(original);
    expect(runtime.session).toBe(session);
    expect(create).toHaveBeenCalledTimes(2);
    expect(created.every(instance => instance.dispose.mock.calls.length === 0)).toBe(true);
    expect(runtime.exportProject().modules.map(module => module.id)).toEqual(['output', 'voice']);
    expect(runtime.exportProject().connections[0].from.moduleId).toBe('voice');
    expect(runtime.exportProject().layout.modules[0]).toEqual({moduleId: 'voice', x: -20, y: 40});
  });

  it('changes how a module\'s box looks in its saved config without rebuilding (DEC-103)', async () => {
    const {runtime, create, created} = fixture();
    await runtime.restore(document());
    const session = runtime.session, original = runtime.getModule('voice');
    const changed = vi.fn();
    runtime.subscribe(changed);
    changed.mockClear();
    runtime.updateModuleLook('voice', {rules: [{part: 'knob-arc', declarations: {stroke: 'gold'}}], skin: {width: 48, height: 64, layers: []}});
    runtime.updateModuleLook('voice', {skin: undefined, style: {'--wm-accent': 'teal'}});
    expect(changed).toHaveBeenCalledTimes(2);
    // Nothing was made again: the same instance, Session and one factory call for each module.
    expect(runtime.getModule('voice')).toBe(original);
    expect(runtime.session).toBe(session);
    expect(create).toHaveBeenCalledTimes(2);
    const look = {rules: [{part: 'knob-arc', declarations: {stroke: 'gold'}}], style: {'--wm-accent': 'teal'}};
    expect(runtime.exportProject().modules.find(module => module.id === 'voice')!.config).toEqual(look);
    // An instance that exports its own config keeps what it exports, with the look written over it.
    (created.find(instance => instance.request.record.id === 'voice') as {exportConfig?: () => unknown}).exportConfig = () => ({mode: 'lead', rules: 'stale'});
    expect(runtime.exportProject().modules.find(module => module.id === 'voice')!.config).toEqual({mode: 'lead', ...look});
    expect(runtime.exportProject().modules.find(module => module.id === 'output')!.config).toEqual({});
    // A value a project cannot hold changes nothing, and neither does an unknown module.
    expect(() => runtime.updateModuleLook('voice', {rules: (() => {}) as never})).toThrow();
    expect(() => runtime.updateModuleLook('nobody', {rules: []})).toThrow('Unknown module nobody');
    expect(runtime.exportProject().modules.find(module => module.id === 'voice')!.config).toEqual({mode: 'lead', ...look});
    // The look is in the project a later load starts from.
    await runtime.restore(runtime.exportProject());
    expect(runtime.exportProject().modules.find(module => module.id === 'voice')!.config).toEqual({mode: 'lead', ...look});
  });

  it('retains missing exact plugin versions and incident routes, then retries after registration', async () => {
    const {runtime, plugins, create} = fixture();
    const initial = document();
    const missing = document({modules: [initial.modules[0], {...initial.modules[1], plugin: {id: 'gain', version: '2'}}]});
    await runtime.restore(missing);
    expect(runtime.snapshot().modules[1].status).toBe('unresolved');
    expect(runtime.snapshot().unresolved.map(item => item.kind)).toContain('connection');
    expect(runtime.exportProject().modules[1].plugin.version).toBe('2');
    expect(runtime.exportProject().connections).toEqual(missing.connections);
    plugins.register({id: 'gain', version: '2', create});
    await runtime.retryMissing();
    expect(runtime.snapshot().unresolved).toEqual([]);
    expect(runtime.snapshot().modules.every(module => module.status === 'ready')).toBe(true);
  });

  it('keeps a module unresolved when its factory reports it unavailable, then recovers on retry', async () => {
    const {runtime, plugins} = fixture();
    let available = false;
    const fallback = vi.fn((request: ProjectFactoryRequest) => {
      if (!available) throw new ProjectModuleUnavailableError('Needs a capability this context lacks.');
      return plugins.get('gain', '1')!.create(request);
    });
    plugins.register({id: 'gain', version: '3', create: fallback});
    const initial = document();
    const project = document({modules: [initial.modules[0], {...initial.modules[1], plugin: {id: 'gain', version: '3'}, params: {gain: 0.7}}]});
    expect((await runtime.restore(project)).status).toBe('committed');
    expect(runtime.snapshot().modules.map(module => [module.status, module.diagnostic])).toEqual([
      ['ready', undefined], ['unresolved', 'Needs a capability this context lacks.'],
    ]);
    // The record, its saved parameters and its routes survive export untouched.
    expect(runtime.exportProject().modules[1]).toEqual(project.modules[1]);
    expect(runtime.exportProject().connections).toEqual(project.connections);
    available = true;
    await runtime.retryMissing();
    expect(runtime.snapshot().unresolved).toEqual([]);
    expect(runtime.exportProject().modules[1].params).toEqual({gain: 0.7});
  });

  it('still fails a restore for any other factory error, and recognizes the error across copies', async () => {
    const {runtime, plugins} = fixture();
    plugins.register({id: 'gain', version: '4', create: () => { throw new Error('broken factory'); }});
    const initial = document();
    await expect(runtime.restore(document({modules: [initial.modules[0], {...initial.modules[1], plugin: {id: 'gain', version: '4'}}]})))
      .rejects.toThrow('broken factory');
    const copy = Object.assign(new Error('from another package copy'), {name: 'ProjectModuleUnavailableError'});
    expect(isProjectModuleUnavailable(copy)).toBe(true);
    expect(isProjectModuleUnavailable(new Error('other'))).toBe(false);
    expect(new ProjectModuleUnavailableError('x', {cause: 1}).cause).toBe(1);
  });

  it('retains unsupported domain signals without silently connecting them', async () => {
    const {runtime} = fixture();
    await runtime.restore(document({connections: [{id: 'notes', kind: 'note', from: {moduleId: 'voice', port: 'notes'}, to: {moduleId: 'output', port: 'notes'}}]}));
    expect(runtime.snapshot().unresolved).toEqual([{kind: 'connection', id: 'notes', reason: 'Signal endpoints or a matching connector are unavailable.'}]);
    expect(runtime.exportProject().connections[0].kind).toBe('note');
  });

  it('builds nested scopes after owners and leaves descendants unresolved when the owner is absent', async () => {
    const {runtime, created} = fixture();
    const project = document({contexts: [{id: 'root'}, {id: 'nested', parentId: 'root', ownerModuleId: 'output'}], modules: [
      {id: 'voice', contextId: 'nested', plugin: {id: 'gain', version: '1'}, config: {}},
      {id: 'output', contextId: 'root', plugin: {id: 'gain', version: '1'}, config: {}},
    ]});
    await runtime.restore(project);
    expect(created.map(instance => instance.module.id)).toEqual(['output', 'voice']);
    expect(created[1].request.context.registry).not.toBe(created[0].request.context.registry);
    expect(created[1].request.context.session).toBe(created[0].request.context.session);
    await runtime.restore({...project, modules: project.modules.map(module => module.id === 'output' ? {...module, plugin: {id: 'absent', version: '1'}} : module)});
    expect(runtime.getModule('voice')).toBeUndefined();
    expect(runtime.snapshot().unresolved.some(item => item.kind === 'context' && item.id === 'nested')).toBe(true);
  });

  it('keeps the old running graph intact when candidate construction or parameter application fails', async () => {
    const {runtime, plugins, created, context} = fixture();
    await runtime.restore(document());
    await runtime.session!.play();
    const original = runtime.getModule('voice'), oldSession = runtime.session;
    const oldGate = context.nodes[0];
    plugins.register({id: 'bad', version: '1', create: () => { throw new Error('factory failed'); }});
    await expect(runtime.restore({...document(), modules: [{...document().modules[0], plugin: {id: 'bad', version: '1'}}, document().modules[1]]})).rejects.toThrow('factory failed');
    expect(runtime.getModule('voice')).toBe(original);
    expect(runtime.session).toBe(oldSession);
    expect(oldSession!.snapshot.paused).toBe(false);
    expect(oldGate.gain.value).toBe(1);
    expect(created.slice(0, 2).every(instance => instance.dispose.mock.calls.length === 0)).toBe(true);
    await expect(runtime.restore({...document(), modules: [{...document().modules[0], params: {gain: 3}}, document().modules[1]]})).rejects.toThrow();
    expect(runtime.getModule('voice')).toBe(original);
    expect(created.at(-1)!.dispose).toHaveBeenCalledOnce();
  });

  it.each(['throwing exporter', 'unsafe exported config', 'throwing ports'] as const)('rejects a %s before replacing the running graph', async failure => {
    const {runtime, plugins, create, created, context} = fixture();
    await runtime.restore(document());
    await runtime.session!.play();
    const original = runtime.getModule('voice'), oldSession = runtime.session, oldGate = context.nodes[0];
    plugins.register({id: 'bad-snapshot', version: '1', create: request => {
      const instance = create(request);
      return {...instance,
        get ports() { if (failure === 'throwing ports') throw new Error('Port descriptor failure.'); return instance.ports; },
        exportConfig: (): ProjectJsonObject => {
          if (failure === 'throwing exporter') throw new Error('Export failure.');
          return failure === 'unsafe exported config' ? {constructor: 'forbidden'} : {};
        },
      };
    }});
    const initial = document();
    await expect(runtime.restore({...initial, modules: [{...initial.modules[0], plugin: {id: 'bad-snapshot', version: '1'}}, initial.modules[1]]})).rejects.toThrow(/Export failure|unsafe|Port descriptor failure/);
    expect(runtime.getModule('voice')).toBe(original);
    expect(runtime.session).toBe(oldSession);
    expect(oldSession!.snapshot.paused).toBe(false);
    expect(oldGate.gain.value).toBe(1);
    expect(created.slice(0, 2).every(instance => instance.dispose.mock.calls.length === 0)).toBe(true);
    expect(created.slice(2).every(instance => instance.dispose.mock.calls.length === 1)).toBe(true);
  });

  it('returns and publishes the prevalidated committed snapshot without reading exporters again', async () => {
    const {runtime, plugins, create} = fixture();
    await runtime.restore(document());
    const listener = vi.fn();
    runtime.subscribe(listener);
    let reads = 0;
    plugins.register({id: 'one-snapshot', version: '1', create: request => ({...create(request), exportConfig: () => {
      if (++reads > 1) throw new Error('Exporter read after commit.');
      return {captured: true};
    }})});
    const initial = document();
    const result = await runtime.restore({...initial, modules: [{...initial.modules[0], plugin: {id: 'one-snapshot', version: '1'}}, initial.modules[1]]});
    expect(result.status).toBe('committed');
    expect(result.snapshot.project!.modules[0].config).toEqual({captured: true});
    expect(result.snapshot).toMatchObject({restoring: false, disposed: false});
    expect(listener.mock.calls.at(-1)![0]).toBe(result.snapshot);
    expect(reads).toBe(1);
  });

  it('honors cancellation re-entry while capturing a candidate snapshot', async () => {
    const {runtime, plugins, create, created} = fixture();
    await runtime.restore(document());
    const original = runtime.getModule('voice');
    plugins.register({id: 'cancel-export', version: '1', create: request => ({...create(request), exportConfig: () => {
      runtime.cancelRestore(); return {};
    }})});
    const initial = document();
    await expect(runtime.restore({...initial, modules: [{...initial.modules[0], plugin: {id: 'cancel-export', version: '1'}}, initial.modules[1]]})).resolves.toMatchObject({status: 'cancelled'});
    expect(runtime.getModule('voice')).toBe(original);
    expect(created.slice(2).every(instance => instance.dispose.mock.calls.length === 1)).toBe(true);
  });

  it('keeps the old output active if candidate activation fails and retires the candidate', async () => {
    const {runtime, context, created} = fixture();
    await runtime.restore(document());
    const original = runtime.getModule('voice'), oldGate = context.nodes[0];
    const createGain = context.createGain.getMockImplementation()!;
    let first = true;
    context.createGain.mockImplementation(() => {
      const node = createGain();
      if (first) { first = false; node.gain.onSet = value => { if (value === 1) throw new Error('activation failed'); }; }
      return node;
    });
    await expect(runtime.restore(document())).rejects.toThrow('activation failed');
    expect(runtime.getModule('voice')).toBe(original);
    expect(oldGate.gain.value).toBe(1);
    expect(created.slice(2).every(instance => instance.dispose.mock.calls.length === 1)).toBe(true);
  });

  it('cancels pending factories promptly and disposes their late owned result exactly once', async () => {
    const {runtime, plugins, create, created} = fixture();
    await runtime.restore(document());
    let resolve!: (instance: ProjectModuleInstance) => void;
    let request!: ProjectFactoryRequest;
    plugins.register({id: 'slow', version: '1', create: value => { request = value; return new Promise(result => { resolve = result; }); }});
    const original = runtime.getModule('voice');
    const pending = runtime.restore({...document(), modules: [{...document().modules[0], plugin: {id: 'slow', version: '1'}}, document().modules[1]]});
    await vi.waitFor(() => expect(request).toBeDefined());
    runtime.cancelRestore();
    await expect(pending).resolves.toMatchObject({status: 'cancelled'});
    expect(runtime.getModule('voice')).toBe(original);
    resolve(create(request));
    await vi.waitFor(() => expect(created.at(-1)!.dispose).toHaveBeenCalledOnce());
    expect(request.signal.aborted).toBe(true);
  });

  it('uses an explicit asset resolver and preserves the graph on rejected asset resolution', async () => {
    const {audio, plugins, create} = fixture();
    const resolver = vi.fn(async () => { throw new Error('asset denied'); });
    const runtime = new ModuleProjectRuntime({audio, plugins, resolveAsset: resolver}); runtimes.push(runtime);
    await runtime.restore(document());
    const original = runtime.getModule('voice');
    plugins.register({id: 'asset', version: '1', create: async request => { await request.resolveAsset('source'); return create(request); }});
    const initial = document();
    await expect(runtime.restore({...initial, assets: [{id: 'source', uri: 'app:private'}], modules: [{...initial.modules[0], plugin: {id: 'asset', version: '1'}, assets: {source: 'source'}}, initial.modules[1]]})).rejects.toThrow('asset denied');
    expect(runtime.getModule('voice')).toBe(original);
    expect(resolver).toHaveBeenCalledWith({id: 'source', uri: 'app:private'}, expect.any(AbortSignal));
  });

  it('changes an explicit connection without recreating playing modules', async () => {
    const {runtime, create, created} = fixture();
    await runtime.restore(document({connections: []}));
    await runtime.session!.play();
    const session = runtime.session, original = runtime.getModule('voice');
    await runtime.connect(document().connections[0]);
    expect(created[0].node.edges.has(created[1].node)).toBe(true);
    runtime.disconnect('route');
    expect(created[0].node.edges.has(created[1].node)).toBe(false);
    expect(created[0].node.edges.has(created[0].request.context.destination!())).toBe(true);
    expect(runtime.getModule('voice')).toBe(original);
    expect(runtime.session).toBe(session);
    expect(session!.snapshot.paused).toBe(false);
    expect(create).toHaveBeenCalledTimes(2);
  });

  it('suppresses an unresolved explicit replacement and restores its default only on explicit disconnect', async () => {
    const {runtime, created} = fixture();
    const initial = document();
    await runtime.restore({...initial, modules: [initial.modules[0], {...initial.modules[1], plugin: {id: 'missing', version: '1'}}]});
    const source = created[0], normal = source.request.context.destination!();
    expect(source.node.edges.has(normal)).toBe(false);
    expect(source.module.getPort!('out')!.replaced).toBe(true);
    expect(runtime.snapshot().unresolved.some(item => item.kind === 'connection')).toBe(true);
    runtime.disconnect('route');
    expect(source.node.edges).toEqual(new Set([normal]));
    expect(source.module.getPort!('out')!.replaced).toBe(false);
  });

  it('adds and removes CV mappings surgically while preserving the same base and instances', async () => {
    const {runtime, create} = fixture();
    await runtime.restore(document());
    const original = runtime.getModule('voice');
    await runtime.connectModulation({id: 'cv', source: {moduleId: 'output', port: 'cv'}, target: {moduleId: 'voice', param: 'gain'}, depth: 0.2});
    expect(original!.params!.get('gain')!.snapshot.modulationRange).toEqual({min: 0.2, max: 0.6000000000000001});
    expect(runtime.exportProject().modulations).toHaveLength(1);
    // The mapping is named for its record, and its depth is changed where it is, with nothing rebuilt (DEC-104).
    expect(original!.params!.get('gain')!.modulations.map(mapping => [mapping.id, mapping.depth])).toEqual([['cv', 0.2]]);
    const changed = vi.fn(), stop = runtime.subscribe(changed);
    runtime.updateModulationDepth('cv', 0.1);
    expect(original!.params!.get('gain')!.snapshot.modulationRange).toEqual({min: 0.30000000000000004, max: 0.5});
    expect(runtime.exportProject().modulations[0]).toMatchObject({id: 'cv', depth: 0.1});
    expect(changed).toHaveBeenCalled();
    expect(() => runtime.updateModulationDepth('none', 0.1)).toThrow('Unknown project modulation');
    expect(() => runtime.updateModulationDepth('cv', Number.NaN)).toThrow('finite');
    expect(runtime.exportProject().modulations[0]!.depth).toBe(0.1);
    stop();
    runtime.updateModulationDepth('cv', 0.2);
    runtime.disconnectModulation('cv');
    expect(original!.params!.get('gain')!.snapshot.modulationRange).toEqual({min: 0.4, max: 0.4});
    expect(runtime.exportProject().modulations).toEqual([]);
    expect(runtime.getModule('voice')).toBe(original);
    expect(create).toHaveBeenCalledTimes(2);
  });

  it.each((['connect', 'disconnect', 'connectModulation', 'disconnectModulation'] as const).flatMap(operation =>
    (['exporter', 'ports'] as const).map(failure => ({operation, failure}))))('rolls back $operation when its $failure snapshot read fails', async ({operation, failure}) => {
    const {runtime, plugins, create, context, created} = fixture();
    let failSnapshot = false;
    plugins.register({id: 'exporting', version: '1', create: request => {
      const instance = create(request);
      return {...instance,
        get ports() { if (failSnapshot && failure === 'ports') throw new Error('Snapshot read failed.'); return instance.ports; },
        exportConfig: () => {
          if (failSnapshot && failure === 'exporter') throw new Error('Snapshot read failed.');
          return {};
        },
      };
    }});
    const connection = document().connections[0];
    const modulation = {id: 'cv', source: {moduleId: 'output', port: 'cv'}, target: {moduleId: 'voice', param: 'gain'}, depth: 0.2};
    const initial = document({connections: operation === 'disconnect' ? [connection] : [],
      modulations: operation === 'disconnectModulation' ? [modulation] : []});
    await runtime.restore({...initial, modules: [{...initial.modules[0], plugin: {id: 'exporting', version: '1'}}, initial.modules[1]]});
    const original = runtime.getModule('voice');
    const parameter = original!.params!.get('gain')!;
    failSnapshot = true;
    const edit = () => operation === 'connect' ? runtime.connect(connection)
      : operation === 'disconnect' ? runtime.disconnect(connection.id)
      : operation === 'connectModulation' ? runtime.connectModulation(modulation)
      : runtime.disconnectModulation(modulation.id);
    await expect(Promise.resolve().then(edit)).rejects.toThrow('Snapshot read failed.');
    failSnapshot = false;
    expect(runtime.exportProject().connections).toEqual(initial.connections);
    expect(runtime.exportProject().modulations).toEqual(initial.modulations);
    expect(created[0].node.edges.has(created[1].node)).toBe(operation === 'disconnect');
    expect(original!.getPort!('out')!.replaced).toBe(operation === 'disconnect');
    expect(parameter.audio(context.native).mappings).toHaveLength(operation === 'disconnectModulation' ? 1 : 0);
    expect(runtime.getModule('voice')).toBe(original);
  });

  it.each(['connect', 'disconnect', 'connectModulation', 'disconnectModulation'] as const)('returns and publishes one prepared snapshot for %s', async operation => {
    const {runtime, plugins, create} = fixture();
    let countReads = false, reads = 0;
    plugins.register({id: 'exporting', version: '1', create: request => ({...create(request), exportConfig: () => {
      if (countReads && ++reads > 1) throw new Error('Exporter read after edit commit.');
      return {};
    }})});
    const connection = document().connections[0];
    const modulation = {id: 'cv', source: {moduleId: 'output', port: 'cv'}, target: {moduleId: 'voice', param: 'gain'}, depth: 0.2};
    const initial = document({connections: operation === 'disconnect' ? [connection] : [],
      modulations: operation === 'disconnectModulation' ? [modulation] : []});
    await runtime.restore({...initial, modules: [{...initial.modules[0], plugin: {id: 'exporting', version: '1'}}, initial.modules[1]]});
    const listener = vi.fn();
    runtime.subscribe(listener);
    listener.mockClear();
    countReads = true;
    const snapshot = await (operation === 'connect' ? runtime.connect(connection)
      : operation === 'disconnect' ? runtime.disconnect(connection.id)
      : operation === 'connectModulation' ? runtime.connectModulation(modulation)
      : runtime.disconnectModulation(modulation.id));
    expect(reads).toBe(1);
    expect(listener).toHaveBeenCalledExactlyOnceWith(snapshot);
    expect(snapshot.project!.connections).toEqual(operation === 'connect' ? [connection] : []);
    expect(snapshot.project!.modulations).toEqual(operation === 'connectModulation' ? [modulation] : []);
  });

  it('publishes parameter changes from connector retirement after the validated edit snapshot', async () => {
    const {audio, plugins} = fixture();
    const runtime = new ModuleProjectRuntime({audio, plugins, connect: ({to}) => createConnectionLease(() => {
      to.module.params!.get('gain')!.setBaseValue(0.2);
    })}); runtimes.push(runtime);
    await runtime.restore(document({connections: [{id: 'notes', kind: 'note', from: {moduleId: 'voice', port: 'notes'}, to: {moduleId: 'output', port: 'notes'}}]}));
    const listener = vi.fn();
    runtime.subscribe(listener);
    listener.mockClear();
    const committed = runtime.disconnect('notes');
    expect(listener).toHaveBeenCalledTimes(2);
    expect(listener.mock.calls[0][0]).toBe(committed);
    const updated = listener.mock.calls[1][0];
    expect(updated.revision).toBeGreaterThan(committed.revision);
    expect(updated.project.connections).toEqual([]);
    expect(updated.project.modules.find((module: {id: string}) => module.id === 'output').params.gain).toBe(0.2);
    expect(runtime.exportProject().modules[1].params!.gain).toBe(0.2);
  });

  it.each([false, true])('publishes ownership changes after the committed edit snapshot when retirement overrides automation (throws: %s)', async throws => {
    const {audio, plugins} = fixture();
    const errors = vi.fn();
    const runtime = new ModuleProjectRuntime({audio, plugins, onCleanupError: errors, connect: ({to}) => createConnectionLease(() => {
      to.module.params!.get('gain')!.setBaseValue(0.2);
      if (throws) throw new Error('Retirement failed after its override.');
    })}); runtimes.push(runtime);
    await runtime.restore(document({connections: [{id: 'notes', kind: 'note', from: {moduleId: 'voice', port: 'notes'}, to: {moduleId: 'output', port: 'notes'}}],
      automation: [{id: 'fade', target: {moduleId: 'output', param: 'gain'}, points: [{type: 'set', value: 1, timeSeconds: 0}]}]}));
    const listener = vi.fn();
    runtime.subscribe(listener);
    listener.mockClear();
    const committed = runtime.disconnect('notes');
    expect(listener).toHaveBeenCalledTimes(2);
    expect(listener.mock.calls[0][0]).toBe(committed);
    expect(committed.project!.automation[0].enabled).toBe(true);
    const final = listener.mock.calls[1][0];
    expect(final.revision).toBeGreaterThan(committed.revision);
    expect(final.project.automation[0].enabled).toBe(false);
    expect(final.project.modules[1].params.gain).toBe(0.2);
    expect(final.project).toEqual(runtime.exportProject());
    expect(errors).toHaveBeenCalledTimes(throws ? 1 : 0);
  });

  it('publishes immediate automation base changes made during connector retirement', async () => {
    const {audio, plugins, context} = fixture();
    const runtime = new ModuleProjectRuntime({audio, plugins, connect: ({to}) => createConnectionLease(() => {
      to.module.params!.get('gain')!.scheduleAutomation(context.native, [{type: 'set', time: context.currentTime, value: 0.2}]);
    })}); runtimes.push(runtime);
    await runtime.restore(document({connections: [{id: 'notes', kind: 'note', from: {moduleId: 'voice', port: 'notes'}, to: {moduleId: 'output', port: 'notes'}}]}));
    const parameter = runtime.getModule('output')!.params!.get('gain')!;
    const baseRevision = parameter.snapshot.baseRevision;
    const listener = vi.fn();
    runtime.subscribe(listener);
    listener.mockClear();
    const committed = runtime.disconnect('notes');
    expect(parameter.snapshot.baseRevision).toBe(baseRevision);
    expect(parameter.snapshot.baseValue).toBe(0.2);
    expect(listener).toHaveBeenCalledTimes(2);
    expect(listener.mock.calls[0][0]).toBe(committed);
    const updated = listener.mock.calls[1][0];
    expect(updated.revision).toBeGreaterThan(committed.revision);
    expect(updated.project.connections).toEqual([]);
    expect(updated.project.modules.find((module: {id: string}) => module.id === 'output').params.gain).toBe(0.2);
    expect(runtime.exportProject().modules[1].params!.gain).toBe(0.2);
  });

  it('opens a project with a modulation its parameter refuses, and says which: the rest of it plays', async () => {
    const {runtime, plugins, create} = fixture();
    // A level the module writes itself and takes no signal, where the project was made with one that did.
    plugins.register({id: 'plain', version: '1', create: async request => {
      const instance = await create(request), level = new ParamHandle({id: 'gain', unit: 'ratio', range: {min: 0, max: 2}, defaultValue: 1});
      return {...instance, module: {...instance.module, params: new ParamSurface([level])}, dispose: () => { instance.dispose(); level.dispose(); }};
    }});
    const modulation = {id: 'cv', source: {moduleId: 'output', port: 'cv'}, target: {moduleId: 'voice', param: 'gain'}, depth: 0.2};
    const project = document({modulations: [modulation, {...modulation, id: 'other', target: {moduleId: 'output', param: 'gain'}}]});
    const plain = parseModuleProject({...project, modules: project.modules.map(record => record.id === 'voice' ? {...record, plugin: {id: 'plain', version: '1'}} : record)});
    expect((await runtime.restore(plain)).status).toBe('committed');
    expect(runtime.snapshot().unresolved).toEqual([{kind: 'modulation', id: 'cv', reason: 'Modulation cannot be connected: Parameter does not support native modulation.'}]);
    expect(runtime.getModule('output')!.params!.get('gain')!.modulations.map(mapping => mapping.id)).toEqual(['other']);
    // The project keeps it, and one asked for by hand is still refused.
    expect(runtime.exportProject().modulations.map(record => record.id)).toEqual(['cv', 'other']);
    await expect(runtime.connectModulation({...modulation, id: 'again'})).rejects.toThrow('Parameter does not support native modulation.');
    expect(runtime.exportProject().modulations.map(record => record.id)).toEqual(['cv', 'other']);
  });

  it('publishes existing modulation depth changes made during connector retirement', async () => {
    const {audio, plugins, context} = fixture();
    const runtime = new ModuleProjectRuntime({audio, plugins, connect: ({to}) => createConnectionLease(() => {
      to.module.params!.get('gain')!.audio(context.native).mappings[0].setDepth(0.7);
    })}); runtimes.push(runtime);
    await runtime.restore(document({connections: [{id: 'notes', kind: 'note', from: {moduleId: 'output', port: 'notes'}, to: {moduleId: 'voice', port: 'notes'}}],
      modulations: [{id: 'cv', source: {moduleId: 'output', port: 'cv'}, target: {moduleId: 'voice', param: 'gain'}, depth: 0.2}]}));
    const listener = vi.fn();
    runtime.subscribe(listener);
    listener.mockClear();
    const committed = runtime.disconnect('notes');
    expect(listener).toHaveBeenCalledTimes(2);
    expect(listener.mock.calls[0][0]).toBe(committed);
    expect(listener.mock.calls[1][0].project.modulations[0].depth).toBe(0.7);
  });

  it('reports a failed retirement notification without rejecting the committed disconnect', async () => {
    const {audio, plugins, create} = fixture();
    let failExport = false;
    plugins.register({id: 'exporting', version: '1', create: request => ({...create(request), exportConfig: () => {
      if (failExport) throw new Error('Post-commit export failed.');
      return {};
    }})});
    const errors = vi.fn();
    const runtime = new ModuleProjectRuntime({audio, plugins, onCleanupError: errors, connect: ({to}) => createConnectionLease(() => {
      to.module.params!.get('gain')!.setBaseValue(0.2);
      failExport = true;
    })}); runtimes.push(runtime);
    const initial = document();
    await runtime.restore({...initial, modules: [initial.modules[0], {...initial.modules[1], plugin: {id: 'exporting', version: '1'}}],
      connections: [{id: 'notes', kind: 'note', from: {moduleId: 'voice', port: 'notes'}, to: {moduleId: 'output', port: 'notes'}}]});
    const listener = vi.fn();
    runtime.subscribe(listener);
    listener.mockClear();
    const committed = runtime.disconnect('notes');
    expect(committed.project!.connections).toEqual([]);
    expect(listener).toHaveBeenCalledExactlyOnceWith(committed);
    expect(errors).toHaveBeenCalledOnce();
    expect(errors.mock.calls[0][0]).toEqual(new Error('Post-commit export failed.'));
    failExport = false;
    expect(runtime.exportProject().connections).toEqual([]);
    expect(runtime.exportProject().modules[1].params!.gain).toBe(0.2);
  });

  it.each(['connect', 'disconnect'] as const)('guards %s topology callbacks before another edit can alter its document', async operation => {
    const {runtime, plugins, create} = fixture();
    let reenter = false, nestedFailure: unknown;
    plugins.register({id: 'reentrant-input', version: '1', create: request => {
      const instance = create(request);
      return {...instance, getInput: port => {
        if (reenter) {
          reenter = false;
          try { runtime.disconnect('route'); } catch (error) { nestedFailure = error; }
        }
        return instance.getInput!(port);
      }};
    }});
    const route = document().connections[0], send = {...route, id: 'send', mode: 'send' as const};
    const initial = document({connections: operation === 'connect' ? [route] : [route, send]});
    await runtime.restore({...initial, modules: [initial.modules[0], {...initial.modules[1], plugin: {id: 'reentrant-input', version: '1'}}]});
    reenter = true;
    if (operation === 'connect') await runtime.connect(send);
    else runtime.disconnect(send.id);
    expect(nestedFailure).toBeInstanceOf(Error);
    expect(String(nestedFailure)).toContain('cannot overlap');
    expect(runtime.exportProject().connections).toEqual(operation === 'connect' ? [route, send] : [route]);
    expect(runtime.getModule('voice')!.getPort!('out')!.replaced).toBe(true);
    runtime.disconnect(route.id);
    expect(runtime.getModule('voice')!.getPort!('out')!.replaced).toBe(false);
  });

  it('releases the edit guard after document and topology validation failures', async () => {
    const {runtime} = fixture();
    await runtime.restore(document());
    await expect(runtime.connect(document().connections[0])).rejects.toThrow('duplicate ID');
    expect(() => runtime.disconnect('missing')).toThrow('Unknown project connection');
    await expect(runtime.connect({id: 'feedback', kind: 'audio', from: {moduleId: 'output', port: 'out'}, to: {moduleId: 'voice', port: 'in'}})).rejects.toThrow('feedback');
    await expect(runtime.connectModulation({id: 'bad', source: {moduleId: 'missing', port: 'cv'}, target: {moduleId: 'voice', param: 'gain'}, depth: 0.2})).rejects.toThrow('missing module');
    expect(() => runtime.disconnectModulation('missing')).toThrow('Unknown project modulation');
    runtime.disconnect('route');
    expect(runtime.exportProject().connections).toEqual([]);
  });

  it('restores Session-relative automation baseline and preserves manual override on export/reload', async () => {
    const {runtime} = fixture();
    await runtime.restore(document({session: {positionSeconds: 2, rate: 1}, automation: [{
      id: 'fade', target: {moduleId: 'voice', param: 'gain'}, points: [
        {type: 'set', value: 0.2, timeSeconds: 0}, {type: 'linear', value: 1, timeSeconds: 4},
      ], initialValue: 0.4,
    }]}));
    expect(runtime.snapshot().unresolved).toEqual([]);
    expect(runtime.getModule('voice')!.params!.get('gain')!.snapshot.baseValue).toBeCloseTo(0.6);
    const saved = runtime.exportProject();
    expect(saved.automation[0]).toMatchObject({enabled: true, initialValue: 0.4});
    await runtime.restore(saved);
    expect(runtime.getModule('voice')!.params!.get('gain')!.snapshot.baseValue).toBeCloseTo(0.6);
    runtime.getModule('voice')!.params!.get('gain')!.setBaseValue(0.8);
    const manual = runtime.exportProject();
    expect(manual.automation[0]).toMatchObject({enabled: false, initialValue: 0.4});
    await runtime.restore(manual);
    expect(runtime.getModule('voice')!.params!.get('gain')!.snapshot.baseValue).toBe(0.8);
    expect(runtime.exportProject().automation[0].points).toEqual(saved.automation[0].points);
  });

  it('lends its automation to its modules, which replace it while it runs (DEC-145)', async () => {
    const {runtime} = fixture();
    await runtime.restore(document({session: {positionSeconds: 2, rate: 1}}));
    const access = runtime.context!.capabilities.get(PROJECT_AUTOMATION)!;
    expect(access.records()).toEqual([]);
    expect(access.parameters().find(item => item.moduleId === 'voice' && item.param === 'gain')).toMatchObject({min: 0, max: 2, baseValue: 0.4});
    let told = 0;
    const stop = access.subscribe(() => { told++; });
    access.update([{id: 'fade', target: {moduleId: 'voice', param: 'gain'}, points: [{type: 'set', value: 0.2, timeSeconds: 0}, {type: 'linear', value: 1, timeSeconds: 4}]}]);
    // The new track follows the Session at once: at 2 s the gain is halfway along the lane.
    expect(runtime.getModule('voice')!.params!.get('gain')!.snapshot.baseValue).toBeCloseTo(0.6);
    expect(runtime.exportProject().automation).toHaveLength(1);
    expect(told).toBe(1);
    // A record that does not read changes nothing.
    expect(() => access.update([{id: 'bad', target: {moduleId: 'voice', param: 'gain'}, points: [{type: 'set', value: 1, timeSeconds: 3}, {type: 'set', value: 1, timeSeconds: 1}]}])).toThrow('ordered');
    expect(access.records().map(record => record.id)).toEqual(['fade']);
    access.update([]);
    expect(runtime.exportProject().automation).toEqual([]);
    stop();
  });

  it.each([false, true])('publishes the disabled automation track after a manual base override (playing: %s)', async playing => {
    const {runtime} = fixture();
    await runtime.restore(document({automation: [{id: 'fade', target: {moduleId: 'voice', param: 'gain'},
      points: [{type: 'set', value: 1, timeSeconds: 0}, {type: 'linear', value: 2, timeSeconds: 1}]}]}));
    if (playing) await runtime.session!.play();
    const delivered: ModuleProject[] = [];
    const unsubscribe = runtime.subscribe(snapshot => { if (snapshot.project) delivered.push(snapshot.project); });
    runtime.getModule('voice')!.params!.get('gain')!.setBaseValue(0.3);
    const saved = delivered.at(-1)!;
    unsubscribe();
    expect(saved.automation[0].enabled).toBe(false);
    expect(saved).toEqual(runtime.exportProject());
    await runtime.restore(saved);
    expect(runtime.getModule('voice')!.params!.get('gain')!.snapshot.baseValue).toBe(0.3);
    expect(runtime.exportProject().automation[0].enabled).toBe(false);
  });

  it('publishes final ownership even when a module observer forwards the base write before the ownership watcher', async () => {
    const {runtime, plugins, create} = fixture();
    plugins.register({id: 'forwarding', version: '1', create: request => {
      const instance = create(request), listeners = new Set<() => void>();
      const unsubscribe = instance.module.params!.get('gain')!.subscribe(() => { for (const listener of listeners) listener(); });
      return {...instance, module: {...instance.module, subscribe: listener => { listeners.add(listener); return () => { listeners.delete(listener); }; }},
        dispose: () => { unsubscribe(); instance.dispose(); }};
    }});
    const initial = document({automation: [{id: 'fade', target: {moduleId: 'voice', param: 'gain'}, points: [{type: 'set', value: 1, timeSeconds: 0}]}]});
    await runtime.restore({...initial, modules: [{...initial.modules[0], plugin: {id: 'forwarding', version: '1'}}, initial.modules[1]]});
    const listener = vi.fn();
    runtime.subscribe(listener);
    listener.mockClear();
    runtime.getModule('voice')!.params!.get('gain')!.setBaseValue(0.3);
    const final = listener.mock.calls.at(-1)![0].project;
    expect(final.automation[0].enabled).toBe(false);
    expect(final).toEqual(runtime.exportProject());
    await runtime.restore(final);
    expect(runtime.getModule('voice')!.params!.get('gain')!.snapshot.baseValue).toBe(0.3);
  });

  it('allows a final ownership observer to dispose the graph without reviving or double-disposing it', async () => {
    const {runtime, created} = fixture();
    await runtime.restore(document({automation: [{id: 'fade', target: {moduleId: 'voice', param: 'gain'}, points: [{type: 'set', value: 1, timeSeconds: 0}]}]}));
    let disabledNotifications = 0;
    runtime.subscribe(snapshot => {
      if (snapshot.project?.automation[0].enabled === false) { disabledNotifications++; runtime.dispose(); }
    });
    expect(() => runtime.getModule('voice')!.params!.get('gain')!.setBaseValue(0.3)).not.toThrow();
    expect(disabledNotifications).toBe(1);
    expect(runtime.snapshot().disposed).toBe(true);
    expect(created.every(instance => instance.dispose.mock.calls.length === 1)).toBe(true);
  });

  it('preserves unwrapped loop progress and once-only automation across save/reload', async () => {
    const {runtime} = fixture();
    await runtime.restore(document({session: {positionSeconds: 10.5, rate: 1, loop: {startSeconds: 0, endSeconds: 4}}, automation: [{
      id: 'once', target: {moduleId: 'voice', param: 'gain'}, loop: 'once', initialValue: 0.4,
      points: [{type: 'set', value: 0.2, timeSeconds: 0}, {type: 'linear', value: 1, timeSeconds: 12}],
    }]}));
    expect(runtime.session!.snapshot.position).toBe(2.5);
    const saved = runtime.exportProject();
    expect(saved.session.positionSeconds).toBe(10.5);
    expect(runtime.getModule('voice')!.params!.get('gain')!.snapshot.baseValue).toBeCloseTo(0.9);
    await runtime.restore(serializeModuleProject(saved));
    expect(runtime.session!.snapshot.position).toBe(2.5);
    expect(runtime.exportProject().session.positionSeconds).toBe(10.5);
    expect(runtime.getModule('voice')!.params!.get('gain')!.snapshot.baseValue).toBeCloseTo(0.9);
  });

  it('rejects a new feedback edge through a nested default before altering the playing graph', async () => {
    const {runtime, plugins, create, created} = fixture();
    plugins.register({id: 'container', version: '1', create: request => {
      const instance = create(request);
      return {...instance, childContext: child => child.derive({id: child.id, admit: null, destination: () => instance.node as unknown as AudioNode})};
    }});
    const initial = document();
    await runtime.restore({...initial, contexts: [{id: 'root'}, {id: 'nested', parentId: 'root', ownerModuleId: 'output'}],
      modules: [{...initial.modules[0], contextId: 'nested'}, {...initial.modules[1], plugin: {id: 'container', version: '1'}}], connections: []});
    await expect(runtime.connect({id: 'back', kind: 'audio', from: {moduleId: 'output', port: 'out'}, to: {moduleId: 'voice', port: 'in'}, mode: 'send'})).rejects.toThrow('feedback');
    expect(runtime.exportProject().connections).toEqual([]);
    expect(created.every(instance => instance.dispose.mock.calls.length === 0)).toBe(true);
  });

  it('rejects unpatch when restoring a nested default would introduce feedback', async () => {
    const {runtime, plugins, create} = fixture();
    plugins.register({id: 'container', version: '1', create: request => {
      const instance = create(request);
      return {...instance, childContext: child => child.derive({id: child.id, admit: null, destination: () => instance.node as unknown as AudioNode})};
    }});
    const initial = document();
    await runtime.restore({...initial, contexts: [{id: 'root'}, {id: 'nested', parentId: 'root', ownerModuleId: 'output'}],
      modules: [{...initial.modules[0], contextId: 'nested'}, {...initial.modules[1], plugin: {id: 'container', version: '1'}}, {...initial.modules[1], id: 'sink'}],
      connections: [
        {id: 'feed', kind: 'audio', from: {moduleId: 'output', port: 'out'}, to: {moduleId: 'voice', port: 'in'}, mode: 'send'},
        {id: 'escape', kind: 'audio', from: {moduleId: 'voice', port: 'out'}, to: {moduleId: 'sink', port: 'in'}, mode: 'replace'},
      ]});
    expect(() => runtime.disconnect('escape')).toThrow('feedback');
    expect(runtime.exportProject().connections.map(connection => connection.id)).toEqual(['feed', 'escape']);
    expect(runtime.getModule('voice')!.getPort!('out')!.replaced).toBe(true);
  });

  it('does not borrow the outer context when an explicit owner lacks a child-context capability', async () => {
    const {runtime, plugins, create} = fixture();
    plugins.register({id: 'non-container', version: '1', create: request => ({...create(request), childContext: undefined})});
    const initial = document();
    await runtime.restore({...initial, contexts: [{id: 'root'}, {id: 'nested', parentId: 'root', ownerModuleId: 'output'}],
      modules: [{...initial.modules[0], contextId: 'nested'}, {...initial.modules[1], plugin: {id: 'non-container', version: '1'}}]});
    expect(runtime.getModule('output')).toBeDefined();
    expect(runtime.getModule('voice')).toBeUndefined();
    expect(runtime.snapshot().unresolved.some(item => item.kind === 'context' && item.id === 'nested')).toBe(true);
  });

  it.each(['throws', 'invalid scope'] as const)('disposes a fresh child registry when its owner %s before adoption', async failure => {
    const {runtime, plugins, create, created} = fixture();
    await runtime.restore(document());
    const original = runtime.getModule('voice');
    const fresh: {registry?: ModuleRegistry; registration?: ConnectionLease} = {};
    plugins.register({id: 'failed-container', version: '1', create: request => ({...create(request), childContext: child => {
      fresh.registry = child.registry;
      fresh.registration = child.registry.register({id: 'plugin-observer'});
      if (failure === 'throws') throw new Error('Child scope failure.');
      return child.derive({id: 'wrong-id'});
    }})});
    const initial = document();
    await expect(runtime.restore({...initial, contexts: [{id: 'root'}, {id: 'nested', parentId: 'root', ownerModuleId: 'output'}],
      modules: [{...initial.modules[0], contextId: 'nested'}, {...initial.modules[1], plugin: {id: 'failed-container', version: '1'}}]})).rejects.toThrow(failure === 'throws' ? 'Child scope failure' : 'preserve its ID');
    expect(fresh.registry?.disposed).toBe(true);
    expect(fresh.registration?.active).toBe(false);
    expect(runtime.getModule('voice')).toBe(original);
    expect(created[0].dispose).not.toHaveBeenCalled();
    expect(created.at(-1)!.dispose).toHaveBeenCalledOnce();
  });

  it('rejects an already released custom connector lease without replacing the current graph', async () => {
    const {audio, plugins} = fixture();
    const release = vi.fn();
    const runtime = new ModuleProjectRuntime({audio, plugins, connect: () => ({active: false, release})}); runtimes.push(runtime);
    await runtime.restore(document());
    const original = runtime.getModule('voice');
    await expect(runtime.restore(document({connections: [{id: 'notes', kind: 'note', from: {moduleId: 'voice', port: 'notes'}, to: {moduleId: 'output', port: 'notes'}}]}))).rejects.toThrow('active connection lease');
    expect(runtime.getModule('voice')).toBe(original);
    expect(release).toHaveBeenCalledOnce();
  });

  it('cleans a synchronously returned candidate if its factory cancels restoration reentrantly', async () => {
    const {runtime, plugins, create, created} = fixture();
    await runtime.restore(document());
    const original = runtime.getModule('voice');
    plugins.register({id: 'cancel', version: '1', create: request => { runtime.cancelRestore(); return create(request); }});
    const initial = document();
    await expect(runtime.restore({...initial, modules: [{...initial.modules[0], plugin: {id: 'cancel', version: '1'}}, initial.modules[1]]})).resolves.toMatchObject({status: 'cancelled'});
    await vi.waitFor(() => expect(created.at(-1)!.dispose).toHaveBeenCalledOnce());
    expect(runtime.getModule('voice')).toBe(original);
  });

  it('rejects a reused active factory instance without disposing the running owner', async () => {
    const {runtime, plugins, created} = fixture();
    await runtime.restore(document());
    const original = runtime.getModule('voice');
    plugins.register({id: 'reuse', version: '1', create: () => created[0]});
    const initial = document();
    await expect(runtime.restore({...initial, modules: [{...initial.modules[0], plugin: {id: 'reuse', version: '1'}}, initial.modules[1]]})).rejects.toThrow('fresh owned');
    expect(runtime.getModule('voice')).toBe(original);
    expect(created[0].dispose).not.toHaveBeenCalled();
  });

  it('accepts a self-registered identical module and rejects a conflicting owner', async () => {
    const {runtime, plugins, create, created} = fixture();
    plugins.register({id: 'registered', version: '1', create: request => {
      const instance = create(request);
      const lease = request.context.registry.register(instance.module);
      const dispose = instance.dispose;
      return {...instance, dispose: vi.fn(() => { lease.release(); dispose(); })};
    }});
    const initial = document();
    await runtime.restore({...initial, modules: initial.modules.map(module => ({...module, plugin: {id: 'registered', version: '1'}}))});
    expect(runtime.context!.registry.snapshot()).toHaveLength(2);
    runtime.dispose();
    expect(created.every(instance => instance.dispose.mock.calls.length === 1)).toBe(true);
  });

  it('lets a reentrant restore observer supersede stale work before any stale factory executes', async () => {
    const {runtime, create} = fixture();
    let replaced = false;
    let newest!: Promise<unknown>;
    runtime.subscribe(snapshot => {
      if (snapshot.restoring && !replaced) {
        replaced = true;
        newest = runtime.restore({...document(), id: 'newer'});
      }
    });
    await expect(runtime.restore(document())).resolves.toMatchObject({status: 'cancelled'});
    await newest;
    expect(runtime.exportProject().id).toBe('newer');
    expect(create).toHaveBeenCalledTimes(2);
  });

  it('continues all owned cleanup after throwing hooks and leaves the borrowed context open', async () => {
    const {audio, plugins, create, context, created} = fixture();
    const errors = vi.fn();
    plugins.register({id: 'throwing', version: '1', create: request => {
      const instance = create(request);
      return {...instance, dispose: () => { instance.dispose(); throw new Error('cleanup failed'); }};
    }});
    const runtime = new ModuleProjectRuntime({audio, plugins, onCleanupError: errors}); runtimes.push(runtime);
    await runtime.restore({...document(), modules: document().modules.map(module => ({...module, plugin: {id: 'throwing', version: '1'}}))});
    runtime.dispose();
    expect(created.every(instance => instance.dispose.mock.calls.length === 1)).toBe(true);
    expect(errors).toHaveBeenCalledTimes(2);
    expect(context.close).not.toHaveBeenCalled();
  });

  it('does not expose factory disposal through borrowed current resources', async () => {
    const {runtime, plugins, create} = fixture();
    plugins.register({id: 'extra', version: '1', create: request => {
      const instance = create(request);
      Object.assign(instance.module, {dispose: vi.fn()});
      return instance;
    }});
    const initial = document();
    await runtime.restore({...initial, modules: initial.modules.map(module => ({...module, plugin: {id: 'extra', version: '1'}}))});
    expect(runtime.resources?.module('voice')).toBe(runtime.getModule('voice'));
    expect('dispose' in runtime.getModule('voice')!).toBe(false);
  });

  it('keeps exact registry versions and precise removal leases independent', () => {
    const registry = new ProjectPluginRegistry();
    const factory = {id: 'plugin', version: '1', create: vi.fn()};
    const lease = registry.register(factory);
    registry.register({...factory, version: '2'});
    expect(() => registry.register(factory)).toThrow('already registered');
    lease.release(); lease.release();
    expect(registry.get('plugin', '1')).toBeUndefined();
    expect(registry.get('plugin', '2')).toBeDefined();
    const changed = {id: 'mutable', version: '1', create: vi.fn()};
    const stable = registry.register(changed);
    changed.id = 'changed'; changed.version = '2';
    expect(registry.get('mutable', '1')).toMatchObject({id: 'mutable', version: '1'});
    stable.release();
    expect(registry.get('mutable', '1')).toBeUndefined();
  });
});

describe('native note connections (DEC-068)', () => {
  it('connects note ports between project modules and cancels delivered notes on disconnect', async () => {
    const {NoteInputPort, NoteOutputPort} = await import('../src/module/note-port');
    const context = new Context(), plugins = new ProjectPluginRegistry();
    const accepted: string[] = [];
    let output: InstanceType<typeof NoteOutputPort> | undefined;
    plugins.register({id: 'keys', version: '1', create: (request) => {
      const notes = new NoteOutputPort({id: 'notes'});
      output = notes;
      return {module: {id: request.record.id, ports: () => [notes]}, ports: [{id: 'notes', kind: 'note', direction: 'output'}],
        dispose: () => notes.dispose()};
    }});
    plugins.register({id: 'synth', version: '1', create: (request) => {
      const notes = new NoteInputPort({accept: (event) => accepted.push(`${event.occurrenceId}:${event.gate}`)}, {id: 'notes'});
      return {module: {id: request.record.id, ports: () => [notes]}, ports: [{id: 'notes', kind: 'note', direction: 'input'}],
        dispose: () => notes.dispose()};
    }});
    const runtime = new ModuleProjectRuntime({audio: new ModuleAudioEnvironment({context: context.native}), plugins}); runtimes.push(runtime);
    await runtime.restore(parseModuleProject({schema: 'webmusic.module-project', version: 1, id: 'notes', contexts: [{id: 'root'}],
      modules: [{id: 'keys', contextId: 'root', plugin: {id: 'keys', version: '1'}, config: {}},
        {id: 'synth', contextId: 'root', plugin: {id: 'synth', version: '1'}, config: {}}],
      connections: [{id: 'play', kind: 'note', from: {moduleId: 'keys', port: 'notes'}, to: {moduleId: 'synth', port: 'notes'}}]}));
    output!.emit({occurrenceId: 'a', sourceId: 'keys', pitch: {midi: 60}, velocity: 1, gate: 'on', axis: 'performance-seconds', time: 0, epoch: 0});
    expect(accepted).toEqual(['a:on']);
    expect(runtime.exportProject().connections.map((connection) => connection.id)).toEqual(['play']);
    runtime.disconnect('play');
    expect(accepted).toEqual(['a:on', 'a:cancel']);
  });
});

describe('adding and removing one module (DEC-094)', () => {
  const extra = {id: 'extra', contextId: 'root', plugin: {id: 'gain', version: '1'}, config: {}, params: {gain: 0.25}};

  it('adds a module beside a playing graph, creating nothing else', async () => {
    const {runtime, create, created} = fixture();
    await runtime.restore(document());
    await runtime.session!.play();
    const session = runtime.session, voice = runtime.getModule('voice');
    const revisions: number[] = [];
    runtime.subscribe(snapshot => { revisions.push(snapshot.revision); });
    const snapshot = await runtime.addModule(extra, {layout: {modules: [{moduleId: 'extra', x: 8, y: 16}]}});
    expect(create).toHaveBeenCalledTimes(3);
    expect(runtime.getModule('voice')).toBe(voice);
    expect(runtime.session).toBe(session);
    expect(session!.snapshot.paused).toBe(false);
    // The new module is prepared with its saved parameters and plays into the graph's output.
    expect(created[2].node.gain.value).toBe(0.25);
    expect(created[2].node.edges.has(created[2].request.context.destination!())).toBe(true);
    expect(snapshot.project!.modules.map(record => record.id)).toEqual(['voice', 'output', 'extra']);
    expect(snapshot.project!.layout.modules).toEqual([{moduleId: 'extra', x: 8, y: 16}]);
    expect(runtime.exportProject().modules[2]!.params).toEqual({gain: 0.25});
    expect(revisions.at(-1)).toBe(snapshot.revision);
    // It is cabled like any other, and a later parameter write is published.
    await runtime.connect({id: 'late', kind: 'audio', from: {moduleId: 'extra', port: 'out'}, to: {moduleId: 'output', port: 'in'}, mode: 'replace'});
    expect(created[2].node.edges.has(created[1].node)).toBe(true);
    runtime.getModule('extra')!.params!.get('gain')!.setBaseValue(0.5);
    expect(runtime.exportProject().modules[2]!.params).toEqual({gain: 0.5});
  });

  it('activates only the module it committed', async () => {
    const {runtime, plugins} = fixture();
    const activate = vi.fn();
    plugins.register({id: 'timer', version: '1', create: request => ({module: {id: request.record.id}, activate, dispose: vi.fn()})});
    await runtime.restore(document());
    await runtime.addModule({id: 'tick', contextId: 'root', plugin: {id: 'timer', version: '1'}, config: {}});
    expect(activate).toHaveBeenCalledOnce();
  });

  it('keeps a record whose plugin is missing unresolved, as a restore does', async () => {
    const {runtime, create} = fixture();
    await runtime.restore(document());
    const snapshot = await runtime.addModule({id: 'ghost', contextId: 'root', plugin: {id: 'absent', version: '1'}, config: {}});
    expect(create).toHaveBeenCalledTimes(2);
    expect(snapshot.unresolved).toEqual([{kind: 'module', id: 'ghost', reason: 'Missing plugin absent@1.'}]);
    expect(runtime.getModule('ghost')).toBeUndefined();
    // Removing it clears its diagnostic.
    expect(runtime.removeModule('ghost').unresolved).toEqual([]);
  });

  it('leaves the graph as it was when the new module fails, and stays editable', async () => {
    const {runtime, created} = fixture();
    await runtime.restore(document());
    const before = runtime.exportProject();
    await expect(runtime.addModule({...extra, params: {missing: 1}})).rejects.toThrow(/Unknown saved parameter/);
    expect(created[2].dispose).toHaveBeenCalledOnce();
    expect(runtime.getModule('extra')).toBeUndefined();
    expect(runtime.exportProject()).toEqual(before);
    await expect(runtime.addModule({...extra, id: 'voice'})).rejects.toThrow();
    await expect(runtime.addModule({...extra, contextId: 'nowhere'})).rejects.toThrow(/missing context/);
    expect(created).toHaveLength(3);
    await runtime.addModule(extra);
    expect(runtime.getModule('extra')).toBeDefined();
  });

  it('removes a module with everything that touches it, and nothing else', async () => {
    const {runtime, create, created} = fixture();
    await runtime.restore(document({
      modulations: [{id: 'wobble', source: {moduleId: 'output', port: 'cv'}, target: {moduleId: 'voice', param: 'gain'}, depth: 0.5}],
      automation: [{id: 'ride', target: {moduleId: 'output', param: 'gain'}, points: [{type: 'set', value: 1, timeSeconds: 0}]}],
      mappings: [{id: 'knob', source: {kind: 'cc', controller: 1}, target: {moduleId: 'output', param: 'gain'}}, {id: 'key', source: {kind: 'key', key: 'a'}, target: {moduleId: 'voice', param: 'gain'}}],
      layout: {modules: [{moduleId: 'voice', x: 0, y: 0}, {moduleId: 'output', x: 80, y: 0}], presentation: [{moduleId: 'output', x: 0, y: 0}],
        groups: [{id: 'pair', moduleIds: ['voice', 'output']}]},
    }));
    await runtime.session!.play();
    const session = runtime.session, voice = runtime.getModule('voice');
    const normal = created[0].request.context.destination!();
    expect(created[0].node.edges.has(created[1].node)).toBe(true);
    const snapshot = runtime.removeModule('output');
    expect(created[1].dispose).toHaveBeenCalledOnce();
    expect(created[0].dispose).not.toHaveBeenCalled();
    expect(create).toHaveBeenCalledTimes(2);
    expect(runtime.getModule('output')).toBeUndefined();
    expect(runtime.getModule('voice')).toBe(voice);
    expect(runtime.session).toBe(session);
    expect(session!.snapshot.paused).toBe(false);
    // The cord is gone, so the source plays into its default again.
    expect(created[0].node.edges.has(normal)).toBe(true);
    const project = snapshot.project!;
    expect([project.modules.map(record => record.id), project.connections, project.modulations, project.automation]).toEqual([['voice'], [], [], []]);
    expect(project.mappings).toEqual([{id: 'key', source: {kind: 'key', key: 'a'}, target: {moduleId: 'voice', param: 'gain'}}]);
    expect(project.layout).toEqual({modules: [{moduleId: 'voice', x: 0, y: 0}], presentation: [], groups: []});
    // The module that stays still publishes its parameter, once.
    runtime.getModule('voice')!.params!.get('gain')!.setBaseValue(0.9);
    expect(runtime.exportProject().modules[0]!.params).toEqual({gain: 0.9});
    runtime.dispose();
    expect(created[1].dispose).toHaveBeenCalledOnce();
    expect(created[0].dispose).toHaveBeenCalledOnce();
  });

  it('refuses a module that owns a context or that a macro targets, and an unknown one', async () => {
    const {runtime, created} = fixture();
    await runtime.restore(document({contexts: [{id: 'root'}, {id: 'inside', parentId: 'root', ownerModuleId: 'output'}],
      macros: [{id: 'macro', value: 0.5, targets: [{moduleId: 'voice', param: 'gain', min: 0, max: 1}]}]}));
    expect(() => runtime.removeModule('output')).toThrow(/owns a context/);
    expect(() => runtime.removeModule('voice')).toThrow(/macro targets/);
    expect(() => runtime.removeModule('nobody')).toThrow(/Unknown project module/);
    expect(created.every(instance => instance.dispose.mock.calls.length === 0)).toBe(true);
    expect(runtime.exportProject().modules).toHaveLength(2);
  });

  it('follows a signal probe to a module added later, and lets go of one removed', async () => {
    const {runtime, context} = fixture();
    (context as unknown as {createAnalyser: () => unknown}).createAnalyser = () => context.createGain();
    await runtime.restore(document());
    const probe = runtime.probeSignal({moduleId: 'extra', port: 'out'});
    expect(probe.connected).toBe(false);
    await runtime.addModule(extra);
    expect(probe.connected).toBe(true);
    runtime.removeModule('extra');
    expect(probe.connected).toBe(false);
    probe.release();
  });
});

describe('updating a project in place (DEC-186)', () => {
  const extra = {id: 'extra', contextId: 'root', plugin: {id: 'gain', version: '1'}, config: {}, params: {gain: 0.25}};
  it('makes again only the module that changed, with its cords, and keeps every other and the Session', async () => {
    const {runtime, create, created} = fixture();
    await runtime.restore(document());
    await runtime.session!.play();
    const session = runtime.session, voice = runtime.getModule('voice'), output = runtime.getModule('output');
    const now = runtime.exportProject();
    const result = await runtime.update({...now, modules: now.modules.map(record => record.id === 'output' ? {...record, config: {...record.config, marked: 1}} : record)});
    expect([result!.made, result!.removed]).toEqual([['output'], []]);
    expect(create).toHaveBeenCalledTimes(3);
    expect(created[1].dispose).toHaveBeenCalledOnce();
    expect(runtime.getModule('voice')).toBe(voice);
    expect(runtime.getModule('output')).not.toBe(output);
    expect(runtime.session).toBe(session);
    expect(session!.snapshot.paused).toBe(false);
    // Its cord reaches the new one, and no longer the old.
    expect(created[0].node.edges.has(created[2].node)).toBe(true);
    expect(created[0].node.edges.has(created[1].node)).toBe(false);
    expect(runtime.snapshot().unresolved).toEqual([]);
    // The graph is an ordinary one afterwards.
    runtime.disconnect(runtime.exportProject().connections[0]!.id);
    expect(created[0].node.edges.has(created[2].node)).toBe(false);
  });

  it('adds and removes modules in one step, and changes nothing for a project that reads the same', async () => {
    const {runtime, create} = fixture();
    await runtime.restore(document());
    const voice = runtime.getModule('voice'), now = runtime.exportProject();
    expect(await runtime.update(now)).toMatchObject({made: [], removed: []});
    expect(create).toHaveBeenCalledTimes(2);
    const result = await runtime.update({...now, modules: [...now.modules.filter(record => record.id !== 'output'), extra], connections: [],
      modulations: [], automation: [], layout: {modules: []}});
    expect([result!.made, result!.removed]).toEqual([['extra'], ['output']]);
    expect(runtime.getModule('voice')).toBe(voice);
    expect(runtime.exportProject().modules.map(record => record.id)).toEqual(['voice', 'extra']);
  });

  it('leaves an edit that reaches further to a restore, and the graph as it runs when a module fails', async () => {
    const {runtime, created} = fixture();
    await runtime.restore(document({contexts: [{id: 'root'}, {id: 'inside', parentId: 'root', ownerModuleId: 'output'}],
      macros: [{id: 'macro', value: 0.5, targets: [{moduleId: 'voice', param: 'gain', min: 0, max: 1}]}]}));
    const now = runtime.exportProject(), voice = runtime.getModule('voice');
    const marked = (id: string) => now.modules.map(record => record.id === id ? {...record, config: {marked: 1}} : record);
    const further: Record<string, object> = {
      'its rate': {session: {...now.session, rate: 0.5}}, 'its loop': {session: {...now.session, loop: {startSeconds: 0, endSeconds: 2}}}, 'its tempo': {session: {...now.session, tempo: {bpm: 90, beatsPerBar: 4, beatUnit: 4}}},
      'a context': {contexts: [...now.contexts, {id: 'more', parentId: 'root', ownerModuleId: 'output'}]}, 'a macro': {macros: [{...now.macros[0]!, value: 0.7}]},
      'a module that owns a context': {modules: marked('output')}, 'a module that a macro turns': {modules: marked('voice')},
    };
    for (const [what, edit] of Object.entries(further)) expect(await runtime.update({...now, ...edit}), what).toBeUndefined();
    expect(created).toHaveLength(2);
    await expect(runtime.update({...now, modules: [...now.modules, {...extra, params: {missing: 1}}]})).rejects.toThrow(/Unknown saved parameter/);
    expect(runtime.exportProject()).toEqual(now);
    expect([runtime.getModule('voice'), created.map(({dispose}) => dispose.mock.calls.length)]).toEqual([voice, [0, 0, 1]]);
    runtime.getModule('voice')!.params!.get('gain')!.setBaseValue(0.5);
    expect(runtime.exportProject().modules[0]!.params).toMatchObject({gain: 0.5});
  });

  it('keeps the modulations and tracks it leaves alone with what was done to them, and connects the others in the document\'s order', async () => {
    const {runtime} = fixture();
    const lfo = (id: string, moduleId: string) => ({id, source: {moduleId, port: 'cv'}, target: {moduleId: 'voice', param: 'gain'}, depth: 0.5});
    const track = (id: string, moduleId: string) => ({id, target: {moduleId, param: 'gain'}, points: [{type: 'set' as const, value: 1, timeSeconds: 0}]});
    const opened = document({modules: [...document().modules, extra], modulations: [lfo('first', 'output'), lfo('second', 'extra')], automation: [track('ride', 'output'), track('fade', 'extra')]});
    await runtime.restore(opened);
    const gain = (id: string) => runtime.getModule(id)!.params!.get('gain')!;
    const state = () => [gain('voice').modulations.map(({id, depth}) => [id, depth]), runtime.snapshot().project!.automation.map(({id, enabled}) => [id, enabled])];
    // A dial of how far the second one goes, and a hand on the parameter a track moves.
    gain('voice').modulations[1]!.setDepth(0.8);
    gain('output').setBaseValue(0.3);
    const done = [[['first', 0.5], ['second', 0.8]], [['ride', false], ['fade', true]]];
    expect(state()).toEqual(done);
    let edited = opened;
    // Either source is made again. The first modulation is still the first: a depth dial that names none is of that one.
    for (const [index, id] of ['extra', 'output', 'voice'].entries()) {
      edited = {...edited, modules: edited.modules.map(record => record.id === id ? {...record, config: {marked: index}} : record)};
      expect((await runtime.update(edited))?.made).toEqual([id]);
      expect(state(), id).toEqual(done);
      expect([gain('output').snapshot.baseValue, runtime.snapshot().unresolved], id).toEqual([0.3, []]);
    }
    // The document's own order and depth hold where it says otherwise.
    edited = {...edited, modulations: [lfo('second', 'extra'), {...lfo('first', 'output'), depth: 0.2}]};
    expect((await runtime.update(edited))?.made).toEqual([]);
    expect(state()[0]).toEqual([['second', 0.8], ['first', 0.2]]);
  });

  it('gives a module that is made again what its parameters follow before it is heard, and leaves none that stays without', async () => {
    const {runtime, created} = fixture(), seen: unknown[] = [];
    const opened = document({modules: [...document().modules, extra]}), gain = (id: string) => runtime.getModule(id)!.params!.get('gain')!;
    const marked = (project: ModuleProject, id: string, index: number) => ({...project, modules: project.modules.map(record => record.id === id ? {...record, config: {marked: index}} : record)});
    await runtime.restore(opened);
    const output = created.find(({request}) => request.record.id === 'output')!.node, connect = vi.spyOn(Node.prototype, 'connect').mockImplementation(function (this: Node, target) {
      const voice = created.at(-1)!.module.params!.get('gain')!;
      if (target === output) seen.push([this === created.at(-1)!.node, voice.snapshot.baseValue, voice.modulations.map(({id}) => id)]);
      this.edges.add(target);
      return target;
    });
    try {
      const edited = {...marked(opened, 'voice', 1), modulations: [{id: 'sway', source: {moduleId: 'extra', port: 'cv'}, target: {moduleId: 'voice', param: 'gain'}, depth: 0.5}],
        automation: [{id: 'fade', target: {moduleId: 'voice', param: 'gain'}, points: [{type: 'set' as const, value: 0.25, timeSeconds: 0}]}]};
      expect((await runtime.update(edited))?.made).toEqual(['voice']);
      expect([seen.splice(0), runtime.snapshot().unresolved]).toEqual([[[true, 0.25, ['sway']]], []]);
      // What moves it is made again: the new modulation is there before the former one goes.
      gain('voice').subscribe(() => seen.push(gain('voice').modulations.length));
      expect((await runtime.update(marked(edited, 'extra', 2)))?.made).toEqual(['extra']);
      expect([seen.length > 0, seen.includes(0), gain('voice').modulations.map(({id}) => id)]).toEqual([true, false, ['sway']]);
    } finally { connect.mockRestore(); }
  });
});
