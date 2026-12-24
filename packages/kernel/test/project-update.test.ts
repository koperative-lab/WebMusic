// An edited project takes the place of the one that runs (DEC-186): what is
// new is made and loaded beside it, all of it is there at once or none of it,
// and what the project changed itself is not undone by an edit of something
// else.
import {afterEach, describe, expect, it} from 'vitest';
import {
  AudioOutputPort, GraphModule, ManualMessageClock, MessageInputPort, ModuleAudioEnvironment, ModuleProjectRuntime, NoteInputPort, NoteOutputPort, PROJECT_AUTOMATION, ParamHandle, ParamSurface, ProjectPluginRegistry,
  ProjectModuleUnavailableError, RackModule, createConnectionLease, moduleControlOf, modulePlugin, parseMessage, parseModuleProject, routeModuleOutput, serializeModuleProject,
  type ConnectionLease, type Message, type MessageOutputPort, type ModuleAdmission, type ModuleProject, type NoteEvent, type ProjectConnectionRecord, type ProjectModuleRecord, type ProjectRuntimeOptions, type ProjectSignalKind, type RackChannel,
  type RestoredOptions,
} from '../src/module';
import {createKernelPlugins} from './kernel-plugins';
import {FakeContext, FakeNode} from './processor-fakes';

const runtimes: ModuleProjectRuntime[] = [];
afterEach(() => { for (const runtime of runtimes.splice(0)) runtime.dispose(); });

/** What waits for a file, a timer of the page or a Session command has gone on. */
const turn = () => new Promise(resolve => setTimeout(resolve, 0));

interface Voice { readonly id: string; readonly node: FakeNode; readonly sample: unknown; disposed: boolean }
function setup(options: Partial<ProjectRuntimeOptions> = {}) {
  const audio = new FakeContext();
  audio.state = 'running';
  audio.currentTime = 0;
  const clock = new ManualMessageClock(0);
  const printed: string[] = [], errors: unknown[] = [], voices: Voice[] = [];
  const plugins = new ProjectPluginRegistry();
  for (const plugin of createKernelPlugins({clock: () => clock, print: (_name, text) => printed.push(text), onError: error => errors.push(error)})) plugins.register(plugin);
  // A source of sound. A sample named after `slow` is there once `load` says so.
  const loads = new Map<string, (failed?: unknown) => void>();
  plugins.register({id: 'voice', version: '1', create: async ({record, context}) => {
    const {sample} = record.config;
    if (typeof sample === 'string' && sample.startsWith('slow')) await new Promise<void>((resolve, reject) => { loads.set(sample, failed => failed === undefined ? resolve() : reject(failed)); });
    const node = audio.createGain(), native = node as unknown as GainNode;
    const voice: Voice = {id: record.id, node, sample, disposed: false};
    voices.push(voice);
    const out = new AudioOutputPort(native, {id: 'out'});
    const gain = new ParamHandle({id: 'gain', unit: 'ratio', range: {min: 0, max: Number(record.config.most ?? 2)}, defaultValue: 1}, {apply: value => { node.gain.value = value; }});
    const module = {id: record.id, ...(record.config.bare ? {} : {params: new ParamSurface([gain])}), prepare: () => { route = routeModuleOutput(context, module, out); }, getPort: (id: string) => id === 'out' ? out : undefined};
    let route: ConnectionLease | undefined;
    return {module, ports: [{id: 'out', kind: 'audio', direction: 'output'}, {id: 'in', kind: 'audio', direction: 'input'}], getInput: id => id === 'in' ? native : undefined,
      dispose: () => { voice.disposed = true; route?.release(); out.dispose(); gain.dispose(); node.disconnect(); }};
  }});
  const runtime = new ModuleProjectRuntime({audio: new ModuleAudioEnvironment({context: audio as unknown as BaseAudioContext}), plugins, onCleanupError: error => errors.push(error), ...options});
  runtimes.push(runtime);
  const port = (id: string, name: string) => runtime.getModule(id)!.ports!().find(item => item.id === name) as unknown as {receive(value: Message): void};
  const load = async (sample: string, failed?: unknown) => { await turn(); loads.get(sample)!(failed); };
  const voice = (id: string) => voices.filter(item => item.id === id && !item.disposed).at(-1)!;
  return {audio, clock, printed, errors, voices, plugins, runtime, load, voice,
    send: (id: string, name: string, text: string) => port(id, name).receive(parseMessage(text)),
    gain: (id: string) => runtime.getModule(id)!.params!.get('gain')!,
    says: (id: string) => moduleControlOf(runtime.getModule(id))!.snapshot() as Record<string, unknown>,
    position: () => runtime.session!.clock.positionAt(audio.currentTime),
    config: (id: string) => runtime.snapshot().project!.modules.find(item => item.id === id)!.config,
    /** The voices the speakers play: through no gain that is closed. */
    heard: () => {
      const reaches = (node: FakeNode): boolean => node === audio.destination || (node.gain.value !== 0 && node.targets().some(reaches));
      return voices.filter(({node}) => reaches(node)).map(({id}) => id);
    }};
}
const module = (id: string, type: string, config: object = {}, more: object = {}): ProjectModuleRecord =>
  ({id, contextId: 'root', plugin: {id: `webmusic.${type}`, version: '1.0.0'}, config, ...more}) as ProjectModuleRecord;
const voiceOf = (id: string, sample = 'piano.wav', more: object = {}): ProjectModuleRecord => ({id, contextId: 'root', plugin: {id: 'voice', version: '1'}, config: {sample}, ...more});
/** A cord from `a:port` to `b:port`. */
const cord = (id: string, from: string, to: string, kind: ProjectSignalKind = 'message'): ProjectConnectionRecord => {
  const [source, target] = [from.split(':'), to.split(':')];
  return {id, kind, from: {moduleId: source[0]!, port: source[1]!}, to: {moduleId: target[0]!, port: target.slice(1).join(':')}};
};
const project = (modules: readonly object[], connections: readonly object[] = [], more: object = {}): ModuleProject =>
  parseModuleProject({schema: 'webmusic.module-project', version: 1, id: 'p', contexts: [{id: 'root'}], modules, connections, ...more});
/** `document` with options of one module changed and everything else passed on as it is. */
const edited = (document: ModuleProject, id: string, config: object, params?: object): ModuleProject => ({...document,
  modules: document.modules.map(record => record.id === id ? {...record, config: {...record.config, ...config}, ...(params ? {params: {...record.params, ...params}} : {})} as ProjectModuleRecord : record)});
/** A document as another program wrote it down: nothing in it is an object of the one it was made from. */
const copied = (document: ModuleProject): ModuleProject => JSON.parse(serializeModuleProject(document)) as ModuleProject;

describe('an edit that is on its way', () => {
  const before = project([voiceOf('piano'), voiceOf('desk', ''), module('box', 'message-box', {text: 'old'})], [cord('route', 'piano:out', 'desk:in', 'audio')]);
  const after = project([voiceOf('strings', 'slow.wav'), ...before.modules.slice(0, 2), module('box', 'message-box', {text: 'new'})],
    [cord('strings', 'strings:out', 'desk:in', 'audio'), ...before.connections]);

  it('is not there in any part before it is there whole', async () => {
    const h = setup();
    await h.runtime.restore(before);
    await h.runtime.session!.play();
    const {session} = h.runtime, piano = h.runtime.getModule('piano'), desk = h.voice('desk');
    const changing = h.runtime.update(after);
    await turn();
    h.audio.currentTime = 4;
    const position = h.position();
    // What runs is what the project says, and a message finds the box that is there.
    expect(h.runtime.snapshot().modules.map(({record, status}) => [record.id, status])).toEqual([['piano', 'ready'], ['desk', 'ready'], ['box', 'ready']]);
    expect([h.runtime.getModule('strings'), h.runtime.context!.registry.get('strings'), h.says('box').text]).toEqual([undefined, undefined, 'old']);
    expect(h.heard()).toEqual(['piano', 'desk']);

    const told: string[][] = [];
    const stop = h.runtime.subscribe(({modules}) => told.push(modules.map(({record}) => record.id)));
    told.length = 0;
    await h.load('slow.wav');
    const result = await changing;
    expect([result!.made, result!.removed]).toEqual([['strings', 'box'], []]);
    // Once before what is new acts, and once when it has.
    expect(told).toEqual([['strings', 'piano', 'desk', 'box'], ['strings', 'piano', 'desk', 'box']]);
    stop();
    expect([h.heard(), h.says('box').text]).toEqual([['piano', 'desk', 'strings'], 'new']);
    expect(h.runtime.context!.registry.get('strings')).toBeDefined();
    // Nothing else moved: the same Session goes on from where it is, through the same instruments.
    expect([h.runtime.session === session, session!.snapshot.paused, h.position()]).toEqual([true, false, position]);
    expect([h.runtime.getModule('piano'), h.voice('desk')]).toEqual([piano, desk]);
    expect(h.errors).toEqual([]);
  });

  it('leaves what runs, and what was changed meanwhile, as it is when something cannot be loaded', async () => {
    const h = setup(), lost = new Error('404');
    await h.runtime.restore(before);
    await h.runtime.session!.play();
    const {session} = h.runtime, held = ['piano', 'desk', 'box'].map(id => h.runtime.getModule(id));
    const edits: readonly [string, () => Promise<unknown>][] = [
      ['another module', () => h.runtime.update(after)],
      ['another sample for one that plays', () => h.runtime.update(edited(before, 'desk', {sample: 'slow.wav'}))],
      ['a module on its own', () => h.runtime.addModule(voiceOf('strings', 'slow.wav'))],
    ];
    for (const [index, [what, edit]] of edits.entries()) {
      h.audio.currentTime = 10 * index;
      const changing = edit().catch((error: unknown) => error);
      await turn();
      h.gain('piano').setBaseValue(0.5 + index / 4);
      h.send('box', 'trigger', `set typed ${index}`);
      h.audio.currentTime += 4;
      const position = h.position();
      await h.load('slow.wav', lost);
      expect(await changing, what).toBe(lost);
      expect(['piano', 'desk', 'box'].map(id => h.runtime.getModule(id)), what).toEqual(held);
      expect([h.runtime.session === session, session!.snapshot.paused, h.position()], what).toEqual([true, false, position]);
      expect([h.gain('piano').snapshot.baseValue, h.says('box').text, h.heard()], what).toEqual([0.5 + index / 4, `typed ${index}`, ['piano', 'desk']]);
      expect([h.runtime.snapshot().unresolved, h.runtime.snapshot().modules.length, h.errors], what).toEqual([[], 3, []]);
    }
    // What was made for them is let go, and the next edit is taken.
    expect(h.voices.filter(({disposed}) => !disposed).map(({id}) => id)).toEqual(['piano', 'desk']);
    const changing = h.runtime.update(after);
    await h.load('slow.wav');
    expect((await changing)?.made).toEqual(['strings', 'box']);
    expect([h.gain('piano').snapshot.baseValue, h.heard()]).toEqual([1, ['piano', 'desk', 'strings']]);
  });

  it('ends when another project is opened, whether that one opens or not, and when the runtime is disposed', async () => {
    const other = project([voiceOf('organ', 'slow-other.wav')], [], {id: 'other'});
    const h = setup();
    await h.runtime.restore(before);
    const held = ['piano', 'desk', 'box'].map(id => h.runtime.getModule(id));
    const same = () => {
      expect(['piano', 'desk', 'box'].map(id => h.runtime.getModule(id))).toEqual(held);
      expect([h.heard(), h.runtime.snapshot().unresolved, h.says('box').text]).toEqual([['piano', 'desk'], [], 'old']);
    };
    const superseded = {name: 'AbortError', message: 'The project edit was superseded: another project was opened, or the runtime was disposed.'};

    let changing = h.runtime.update(after).catch((error: unknown) => error);
    await turn();
    // A file that is no project opens nothing, so nothing gives way to it.
    await expect(h.runtime.restore({...other, version: 2})).rejects.toThrow('Unsupported');
    let opening = h.runtime.restore(other).catch((error: unknown) => error);
    expect(await changing).toMatchObject(superseded);
    await h.load('slow-other.wav', new Error('404'));
    expect(await opening).toMatchObject({message: '404'});
    same();

    changing = h.runtime.update(after).catch((error: unknown) => error);
    await turn();
    opening = h.runtime.restore(other);
    await turn();
    h.runtime.cancelRestore();
    expect([await changing, await opening]).toMatchObject([superseded, {status: 'cancelled'}]);
    same();
    // A sample that arrives for nobody is let go.
    await h.load('slow.wav');
    await turn();
    expect([h.heard(), h.voices.filter(({disposed}) => !disposed).length]).toEqual([['piano', 'desk'], 2]);

    changing = h.runtime.update(after).catch((error: unknown) => error);
    await turn();
    opening = h.runtime.restore(other);
    await h.load('slow-other.wav');
    expect([await changing, await opening]).toMatchObject([superseded, {status: 'committed'}]);
    expect([h.heard(), h.runtime.exportProject().id]).toEqual([['organ'], 'other']);

    changing = h.runtime.update(project([voiceOf('organ', 'slow.wav')], [], {id: 'other'})).catch((error: unknown) => error);
    await turn();
    h.runtime.dispose();
    expect(await changing).toMatchObject(superseded);
    await h.load('slow.wav');
    await turn();
    expect([h.heard(), h.voices.every(({disposed}) => disposed), h.errors]).toEqual([[], true, []]);
  });
});

describe('the step an edit is there in', () => {
  /** A source, two effects one after the other, and a mixer. */
  const chain = (connections: readonly object[], extra: readonly object[] = []) => project([voiceOf('piano'), voiceOf('left'), voiceOf('right'), voiceOf('mix'), ...extra], connections);
  const straight = [cord('a', 'piano:out', 'left:in', 'audio'), cord('b', 'left:out', 'mix:in', 'audio'), cord('c', 'right:out', 'mix:in', 'audio')];
  const reached = (h: ReturnType<typeof setup>, id: string) => h.voice(id).node.targets().map(target => h.voices.find(({node}) => node === target)?.id ?? 'out').sort();

  it('replaces cords together, whatever order the document lists them in', async () => {
    const h = setup();
    await h.runtime.restore(chain(straight));
    // Through the other effect, and that one through the first: each cord on its own would close a ring with one that is still there.
    const turned = [cord('c', 'right:out', 'left:in', 'audio'), cord('a', 'piano:out', 'right:in', 'audio'), cord('b', 'left:out', 'mix:in', 'audio')];
    expect((await h.runtime.update(chain(turned)))?.made).toEqual([]);
    expect(['piano', 'right', 'left', 'mix'].map(id => reached(h, id))).toEqual([['right'], ['left'], ['mix'], ['out']]);
    expect((await h.runtime.update(chain(straight)))?.made).toEqual([]);
    expect(['piano', 'right', 'left', 'mix'].map(id => reached(h, id))).toEqual([['left'], ['mix'], ['mix'], ['out']]);
    expect(h.errors).toEqual([]);
  });

  it('refuses what ports cannot do before it touches anything', async () => {
    const h = setup();
    h.plugins.register({id: 'one', version: '1', create: ({record}) => {
      const input = new MessageInputPort(() => {}, {id: 'in', multiplicity: 'single'});
      return {module: {id: record.id, ports: () => [input]}, ports: [{id: 'in', kind: 'message', direction: 'input'}], dispose: () => input.dispose()};
    }});
    const one = {id: 'one', contextId: 'root', plugin: {id: 'one', version: '1'}, config: {}};
    const extra = [module('numbers', 'number'), module('texts', 'message-box'), module('log', 'print'), one];
    const opened = chain([...straight, cord('m', 'numbers:value', 'one:in'), cord('p', 'numbers:value', 'log:value')], extra);
    await h.runtime.restore(opened);
    const before = h.runtime.exportProject(), made = h.voices.length;
    const refused = async (what: RegExp, ...cords: ProjectConnectionRecord[]) => {
      await expect(h.runtime.update({...opened, modules: [...opened.modules, voiceOf('new')], connections: [...opened.connections, ...cords]})).rejects.toThrow(what);
      expect(h.runtime.exportProject()).toEqual(before);
      expect(['piano', 'right', 'left', 'mix'].map(id => reached(h, id))).toEqual([['left'], ['mix'], ['mix'], ['out']]);
    };
    await refused(/feedback/, cord('x', 'mix:out', 'piano:in', 'audio'));
    await refused(/replace/, cord('x', 'left:out', 'right:in', 'audio'));
    await refused(/Connection x joins two ports that are connected already\./, cord('x', 'numbers:value', 'log:value'));
    await refused(/Connection x is one more than one\.in accepts\./, cord('x', 'texts:message', 'one:in'));
    // One made for each of those that got that far, and let go.
    expect(h.voices.slice(made).every(({disposed}) => disposed)).toBe(true);
    h.send('numbers', 'value', '3');
    expect([h.printed, h.errors]).toEqual([['3'], []]);
  });

  it('puts every cord back when the new ones cannot be made', async () => {
    const refusal = new Error('No such route.'), asked: string[] = [], released: string[] = [];
    let refuse = false;
    // What the host connects itself: a cord that no two ports make.
    const h = setup({connect: ({connection: {id}}) => {
      asked.push(id);
      if (refuse && id === 'h3') throw refusal;
      return createConnectionLease(() => released.push(id));
    }});
    const texts = [module('numbers', 'number'), module('log', 'print')], host = (id: string) => cord(id, 'piano:data', 'mix:data', 'control');
    const opened = chain([...straight, cord('p', 'numbers:value', 'log:value'), host('h1')], texts);
    await h.runtime.restore(opened);
    const {connections} = h.runtime.snapshot().project!;
    refuse = true;
    const other = chain([cord('a', 'piano:out', 'right:in', 'audio'), cord('b', 'left:out', 'mix:in', 'audio'), cord('c', 'right:out', 'mix:in', 'audio'), host('h2'), host('h3')], texts);
    await expect(h.runtime.update(other)).rejects.toBe(refusal);
    expect([asked, released]).toEqual([['h1', 'h2', 'h3'], ['h2']]);
    expect([h.runtime.snapshot().project!.connections, h.runtime.snapshot().unresolved]).toEqual([connections, []]);

    // A port that refuses in the middle of the step: the cords that had left are there again.
    refuse = false;
    const left = h.voice('left').node, connect = left.connect.bind(left);
    left.connect = target => { if (target === h.voice('right').node) throw refusal; return connect(target); };
    await expect(h.runtime.update(chain([cord('a', 'piano:out', 'mix:in', 'audio'), cord('b', 'left:out', 'right:in', 'audio'), cord('c', 'right:out', 'mix:in', 'audio'), host('h1')], texts))).rejects.toBe(refusal);
    expect(['piano', 'left', 'right', 'mix'].map(id => reached(h, id))).toEqual([['left'], ['mix'], ['mix'], ['out']]);
    h.send('numbers', 'value', '4');
    expect([h.printed, h.runtime.snapshot().project!.connections, released]).toEqual([['4'], connections, ['h2']]);
    expect((await h.runtime.update(other))?.made).toEqual([]);
    expect([reached(h, 'piano'), released]).toEqual([['right'], ['h2', 'h1']]);
  });

  it('is heard as one change: what plays reaches the speakers once, whatever modules do meanwhile', async () => {
    const h = setup(), log: {readonly what: string; readonly level: number}[] = [];
    const reached = (node: FakeNode, seen = new Set<FakeNode>()): Set<FakeNode> => { for (const target of node.targets()) if (!seen.has(target)) reached(target, seen.add(target)); return seen; };
    /** How loud a piano is at the speakers: the one that leaves and the one that comes play the same, and what runs in a circle is silent. */
    const level = (node?: FakeNode): number => node === h.audio.destination ? 1 : node ? reached(node).has(node) ? 0 : node.targets().reduce((sum, target) => sum + target.gain.value * level(target), 0)
      : h.voices.filter(({id}) => id === 'piano').reduce((sum, voice) => sum + level(voice.node), 0);
    const tell = (what: string) => { log.push({what, level: level()}); };
    // An effect that is heard of whenever it does something.
    h.plugins.register({id: 'effect', version: '1', create: ({record, context}) => {
      const node = h.audio.createGain(), native = node as unknown as GainNode, out = new AudioOutputPort(native, {id: 'out'});
      const depth = new ParamHandle({id: 'depth', unit: 'ratio', range: {min: 0, max: 1}, defaultValue: 0}, {apply: () => tell('given a value')});
      const effect = {id: record.id, params: new ParamSurface([depth]), prepare: () => { route = routeModuleOutput(context, effect, out); }, getPort: (id: string) => id === 'out' ? out : undefined};
      let route: ConnectionLease | undefined;
      return {module: effect, ports: [{id: 'out', kind: 'audio', direction: 'output'}, {id: 'in', kind: 'audio', direction: 'input'}], getInput: id => id === 'in' ? native : undefined,
        activate: () => tell('started'), dispose: () => { tell('let go'); route?.release(); out.dispose(); depth.dispose(); node.disconnect(); }};
    }});
    const effect = (id: string, size: number) => ({id, contextId: 'root', plugin: {id: 'effect', version: '1'}, config: {size}, params: {depth: 0.5}});
    const through = (...ids: string[]) => ids.slice(1).map((id, index) => cord(`${ids[index]}-${id}`, `${ids[index]}:out`, `${id}:in`, 'audio'));
    await h.runtime.restore(project([voiceOf('piano'), effect('echo', 1)], through('piano', 'echo')));
    const {connect, disconnect} = FakeNode.prototype;
    FakeNode.prototype.connect = function (this: FakeNode, ...ends: Parameters<typeof connect>) { const made = connect.apply(this, ends); tell('call'); return made; };
    FakeNode.prototype.disconnect = function (this: FakeNode, ...ends: Parameters<typeof disconnect>) { disconnect.apply(this, ends); tell('call'); };
    try {
      const steps: readonly [string, ModuleProject][] = [
        ['an effect made again', project([voiceOf('piano'), effect('echo', 2)], through('piano', 'echo'))],
        ['one put after it', project([voiceOf('piano'), effect('echo', 2), effect('hall', 1)], through('piano', 'echo', 'hall'))],
        ['the first of two made again', project([voiceOf('piano'), effect('echo', 3), effect('hall', 1)], through('piano', 'echo', 'hall'))],
        ['the instrument made again', project([voiceOf('piano', 'grand.wav'), effect('echo', 3), effect('hall', 1)], through('piano', 'echo', 'hall'))],
        ['all of them made again', project([voiceOf('piano', 'old.wav'), effect('echo', 4), effect('hall', 2)], through('piano', 'echo', 'hall'))],
        ['one between them', project([voiceOf('piano', 'old.wav'), effect('echo', 4), effect('chorus', 1), effect('hall', 2)], through('piano', 'echo', 'chorus', 'hall'))],
        ['two that change places', project([voiceOf('piano', 'old.wav'), effect('echo', 4), effect('chorus', 1), effect('hall', 2)], through('piano', 'chorus', 'echo', 'hall'))],
        ['and back, by cords that are listed from the speakers up', project([voiceOf('piano', 'old.wav'), effect('echo', 4), effect('chorus', 1), effect('hall', 2)], through('piano', 'echo', 'chorus', 'hall').reverse())],
        ['the last put first', project([voiceOf('piano', 'old.wav'), effect('echo', 4), effect('chorus', 1), effect('hall', 2)], through('piano', 'hall', 'echo', 'chorus'))],
        ['two taken out', project([voiceOf('piano', 'old.wav'), effect('hall', 2)], through('piano', 'hall'))],
        ['the last taken out', project([voiceOf('piano', 'old.wav')])],
      ];
      for (const [what, next] of steps) {
        log.length = 0;
        await h.runtime.update(next);
        // A new route is made and the one it takes the place of cut, side by side: a browser may render in between, and nothing can be shorter than that.
        expect(log.filter((item, index) => item.level !== 1 && (item.what !== 'call' || log[index + 1]?.what !== 'call' || log[index + 1]!.level !== 1)), what).toEqual([]);
        expect([Math.min(...log.map(item => item.level)), level()], what).toEqual([1, 1]);
      }
      expect(new Set(log.map(({what}) => what))).toEqual(new Set(['call', 'let go']));
      expect(h.errors).toEqual([]);
    } finally { Object.assign(FakeNode.prototype, {connect, disconnect}); }
  });

  it('refuses a module under an ID that something outside the project has registered', async () => {
    const h = setup();
    await h.runtime.restore(project([voiceOf('piano')]));
    const guest = {id: 'strings'}, lease = h.runtime.context!.registry.register(guest);
    await expect(h.runtime.update(project([voiceOf('piano'), voiceOf('strings')]))).rejects.toThrow('Different module is already registered: strings.');
    expect([h.runtime.context!.registry.get('strings'), h.heard(), h.runtime.exportProject().modules.length]).toEqual([guest, ['piano'], 1]);
    lease.release();
    expect((await h.runtime.update(project([voiceOf('piano'), voiceOf('strings')])))?.made).toEqual(['strings']);
    expect(h.heard()).toEqual(['piano', 'strings']);
  });

  it('keeps the module a scope finds by its ID until the new one is there, and tells of it once', async () => {
    const h = setup();
    await h.runtime.restore(project([voiceOf('piano')]));
    const {registry} = h.runtime.context!, old = registry.get('piano'), told: unknown[] = [];
    const stop = registry.subscribe(() => told.push(registry.get('piano')));
    told.length = 0;
    const changing = h.runtime.update(project([voiceOf('piano', 'slow.wav')]));
    await turn();
    expect([registry.get('piano'), told]).toEqual([old, []]);
    await h.load('slow.wav');
    await changing;
    expect(registry.get('piano')).not.toBe(old);
    expect(told.at(-1)).toBe(registry.get('piano'));
    expect(told.filter(module => module === undefined)).toEqual([]);
    stop();
  });
});

describe('other edits while one is on its way', () => {
  const opened = project([voiceOf('piano'), module('box', 'message-box', {text: 'old'}), module('log', 'print')], [cord('say', 'box:message', 'log:value')],
    {session: {positionSeconds: 0, rate: 1, tempo: {bpm: 120, beatsPerBar: 4, beatUnit: 4}}});

  it('refuses a second one of the structure, and the first is there all the same', async () => {
    const h = setup();
    await h.runtime.restore(opened);
    const changing = h.runtime.update({...opened, modules: [...opened.modules, voiceOf('strings', 'slow.wav')]});
    await turn();
    const refused = 'Project edits cannot overlap restore or another edit.';
    await expect(h.runtime.update(opened)).rejects.toThrow(refused);
    await expect(h.runtime.addModule(voiceOf('horn'))).rejects.toThrow(refused);
    await expect(h.runtime.connect(cord('x', 'box:message', 'box:trigger'))).rejects.toThrow(refused);
    await expect(h.runtime.connectModulation({id: 'x', source: {moduleId: 'piano', port: 'cv'}, target: {moduleId: 'piano', param: 'gain'}, depth: 1})).rejects.toThrow(refused);
    expect(() => h.runtime.disconnect('say')).toThrow(refused);
    expect(() => h.runtime.removeModule('box')).toThrow(refused);
    await h.load('slow.wav');
    expect((await changing)?.made).toEqual(['strings']);
    expect(h.runtime.exportProject().modules.map(({id}) => id)).toEqual(['piano', 'box', 'log', 'strings']);
    // Once it is there the next one is taken.
    expect(h.runtime.disconnect('say').project!.connections).toEqual([]);
  });

  it('takes the values the host writes meanwhile, and keeps them with what it adds', async () => {
    const h = setup();
    await h.runtime.restore(opened);
    const changing = h.runtime.update({...opened, modules: [...opened.modules, voiceOf('strings', 'slow.wav')]});
    await turn();
    h.runtime.updateTempo({bpm: 90});
    h.runtime.updateLayout({modules: [{moduleId: 'piano', x: 8, y: 16}]});
    h.runtime.updateModuleLook('box', {look: {tint: 'warm'}});
    h.runtime.updatePresentation({modules: [{id: 'log', label: 'Log'}, {id: 'piano', label: 'Piano'}, {id: 'box'}]});
    h.runtime.updateMappings([{id: 'knob', source: {kind: 'cc', controller: 1}, target: {moduleId: 'piano', param: 'gain'}}]);
    h.runtime.updateBindings([{id: 'key', source: {kind: 'key', key: 'a'}, target: {moduleId: 'piano', param: 'gain'}}]);
    h.runtime.updateAutomation([{id: 'ride', enabled: false, target: {moduleId: 'piano', param: 'gain'}, points: [{type: 'set', value: 0.5, timeSeconds: 1}]}]);
    h.gain('piano').setBaseValue(0.25);
    expect(h.runtime.exportProject().modules).toHaveLength(3);
    await h.load('slow.wav');
    expect((await changing)?.made).toEqual(['strings']);
    const now = h.runtime.exportProject();
    expect(now.modules.map(({id, label}) => [id, label])).toEqual([['log', 'Log'], ['piano', 'Piano'], ['box', undefined], ['strings', undefined]]);
    expect([now.session.tempo!.bpm, now.layout.modules, h.config('box').look, h.gain('piano').snapshot.baseValue]).toEqual([90, [{moduleId: 'piano', x: 8, y: 16}], {tint: 'warm'}, 0.25]);
    expect([now.mappings!.map(({id}) => id), now.bindings!.map(({id}) => id), now.automation.map(({id}) => id)]).toEqual([['knob'], ['key'], ['ride']]);
    expect(h.voices.filter(({id}) => id === 'piano')).toHaveLength(1);
    // A device finds what was mapped while the edit was on its way.
    h.runtime.control({kind: 'cc', controller: 1, value: 127, channel: 0});
    expect(h.gain('piano').snapshot.baseValue).toBe(2);
  });

  it('gives a module that loads the value its parameter was set to meanwhile', async () => {
    const h = setup();
    await h.runtime.restore(opened);
    const changing = h.runtime.update(edited(opened, 'piano', {sample: 'slow.wav'}));
    await turn();
    h.gain('piano').setBaseValue(0.5);
    await h.load('slow.wav');
    expect((await changing)?.made).toEqual(['piano']);
    expect([h.gain('piano').snapshot.baseValue, h.voice('piano').node.gain.value, h.voice('piano').sample]).toEqual([0.5, 0.5, 'slow.wav']);
    // It is the hand's, as if it had been set before the edit: the next one leaves it too.
    expect((await h.runtime.update(edited(opened, 'piano', {sample: 'grand.wav'})))?.made).toEqual(['piano']);
    expect([h.gain('piano').snapshot.baseValue, h.voice('piano').sample]).toEqual([0.5, 'grand.wav']);
    // Also when it is set back to where the document leaves it.
    const back = h.runtime.update(edited(opened, 'piano', {sample: 'slow-too.wav'}));
    await turn();
    h.gain('piano').setBaseValue(1);
    await h.load('slow-too.wav');
    expect((await back)?.made).toEqual(['piano']);
    expect([h.gain('piano').snapshot.baseValue, h.voice('piano').node.gain.value, h.voice('piano').sample]).toEqual([1, 1, 'slow-too.wav']);
  });

  it('keeps how the host has a box look, whenever it says so, and makes nothing again for that', async () => {
    const [cold, warm] = [{look: {tint: 'cold'}, frame: true}, {look: {tint: 'warm'}, frame: undefined}];
    for (const [what, makings, edit, look] of [['a module at rest', 1, {text: 'new'}, {tint: 'warm'}], ['one that goes on changing', 4, {text: 'new'}, {tint: 'warm'}], ['a look the edit changes itself', 1, {look: {tint: 'blue'}}, {tint: 'blue'}]] as const) {
      for (let at = 1; at <= makings; at++) {
        const h = setup();
        let made = 0, asked = 0;
        h.plugins.register({id: 'face', version: '1', create: async ({record}) => {
          // The first is the one that runs: the host speaks while a later one is being made.
          if (made++ === at) h.runtime.updateModuleLook('face', warm);
          return {module: {id: record.id}, exportConfig: () => makings > 1 ? {...record.config, asked: ++asked} : record.config, dispose: () => {}};
        }});
        const document = project([{id: 'face', contextId: 'root', plugin: {id: 'face', version: '1'}, config: cold}]);
        await h.runtime.restore(document);
        expect((await h.runtime.update(edited(document, 'face', edit)))?.made).toEqual(['face']);
        const {look: shown, frame} = h.config('face');
        expect([shown, frame, made - 1], `${what}, while number ${at} is made`).toEqual([look, undefined, makings]);
        // It is kept from here on, as any look is.
        expect((await h.runtime.update(edited(h.runtime.exportProject(), 'face', {text: 'newer'})))?.made).toEqual(['face']);
        expect([h.config('face').look, h.config('face').frame, h.config('face').text]).toEqual([look, undefined, 'newer']);
      }
    }
  });

  it('gives up what a parameter was set to meanwhile where the module that loads has no room for it', async () => {
    for (const [config, gain] of [[{most: 1}, 1], [{bare: true}, undefined]] as const) {
      const h = setup();
      await h.runtime.restore(opened);
      const changing = h.runtime.update(edited(opened, 'piano', {sample: 'slow.wav', ...config}));
      await turn();
      h.gain('piano').setBaseValue(1.5);
      await h.load('slow.wav');
      expect((await changing)?.made).toEqual(['piano']);
      expect([h.runtime.getModule('piano')!.params?.get('gain')?.snapshot.baseValue, h.voice('piano').sample, h.errors]).toEqual([gain, 'slow.wav', []]);
    }
  });
});

describe('what a module sends as it loads', () => {
  it('reaches a project that is whole, and may change it, as when it is opened', async () => {
    const tempo = {bpm: 120, beatsPerBar: 4, beatUnit: 4};
    const box = (text: string) => [module('load', 'load-bang', {tag: text}), module('box', 'message-box', {text})];
    const speed = (text: string) => project([...box(text), module('session', 'session-control')], [cord('a', 'load:bang', 'box:trigger'), cord('b', 'box:message', 'session:command')], {session: {positionSeconds: 0, rate: 1, tempo}});
    const level = (text: string) => project([...box(text), voiceOf('piano')], [cord('a', 'load:bang', 'box:trigger')],
      {bindings: [{id: 'b', source: {kind: 'message', moduleId: 'box', port: 'message'}, target: {moduleId: 'piano', param: 'gain'}, inMin: 0, inMax: 1, min: 0, max: 2}]});
    for (const way of ['opened', 'updated'] as const) {
      const h = setup(), g = setup();
      if (way === 'opened') { await h.runtime.restore(speed('tempo 90')); await g.runtime.restore(level('0.75')); }
      else {
        await h.runtime.restore(project([module('session', 'session-control')], [], {session: {positionSeconds: 0, rate: 1, tempo}}));
        expect((await h.runtime.update(speed('tempo 90')))?.made).toEqual(['load', 'box']);
        await g.runtime.restore(level('0.25'));
        expect(g.gain('piano').snapshot.baseValue).toBe(0.5);
        expect((await g.runtime.update(level('0.75')))?.made).toEqual(['load', 'box']);
      }
      expect([h.runtime.exportProject().session.tempo!.bpm, h.errors], way).toEqual([90, []]);
      expect([g.gain('piano').snapshot.baseValue, g.runtime.bindingStates(), g.errors], way).toEqual([1.5, [{id: 'b', status: 'bound'}], []]);
    }
  });

  it('is heard by whoever follows its outlet from the first they are told of it', async () => {
    const h = setup(), heard: string[] = [], followed = new Set<unknown>();
    h.runtime.subscribe(({modules}) => {
      for (const {record: {id}} of modules) {
        const outlet = h.runtime.getModule(id)?.ports!().find((item): item is MessageOutputPort => item.id === 'bang');
        if (outlet && !followed.has(outlet)) { followed.add(outlet); outlet.subscribe(() => heard.push(id)); }
      }
    });
    await h.runtime.restore(project([module('first', 'load-bang')]));
    expect(heard).toEqual(['first']);
    await h.runtime.addModule(module('second', 'load-bang'));
    expect(heard).toEqual(['first', 'second']);
    await h.runtime.update(edited(h.runtime.exportProject(), 'first', {tag: 'again'}));
    expect(heard).toEqual(['first', 'second', 'first']);
    // Nothing acts in a project a listener has let go of.
    const g = setup();
    g.runtime.subscribe(snapshot => { if (snapshot.project && !snapshot.disposed) g.runtime.dispose(); });
    await g.runtime.restore(project([module('load', 'load-bang'), module('log', 'print')], [cord('a', 'load:bang', 'log:value')]));
    expect([g.runtime.snapshot().disposed, g.printed, g.errors]).toEqual([true, [], []]);
  });
});

describe('what exists only once and is found by a name', () => {
  // Each takes the one name there is, and says who has it whenever something happens to it.
  const holder = (id: string, size: number, more: object = {}) => module(id, 'holder', {size, ...more});
  const withHolders = () => {
    const h = setup(), log: string[] = [];
    let has = 'nobody';
    class Holder extends GraphModule {
      readonly name: string;
      readonly #fails: boolean;
      constructor(readonly config: RestoredOptions<{size: number; fails?: boolean}>) { super('webmusic.holder', config); this.name = `${this.id}${config.size}`; this.#fails = config.fails === true; }
      takeOver() { log.push(`${this.name} takes over from ${has}`); if (this.#fails) throw new Error('It cannot be had.'); has = this.name; }
      exportOptions() { return {size: this.config.size, ...(this.#fails ? {fails: true} : {})}; }
      protected override onActivate() { log.push(`${this.name} acts, ${has} has it`); }
      protected override onDispose() { log.push(`${this.name} goes, ${has} has it`); }
    }
    h.plugins.register(modulePlugin<{size: number; fails?: boolean}>('webmusic.holder', options => new Holder(options)));
    return {...h, log};
  };

  it('goes over while those that had it are there, and before anything of the graph acts', async () => {
    for (const way of ['restore', 'update'] as const) {
      const h = withHolders();
      await h.runtime.restore(project([holder('a', 1), holder('b', 1)]));
      expect(h.log, way).toEqual(['a1 takes over from nobody', 'b1 takes over from a1', 'a1 acts, b1 has it', 'b1 acts, b1 has it']);
      const stop = h.runtime.subscribe(() => h.log.push('told'));
      h.log.length = 0;
      await h.runtime[way](project([holder('a', 2), holder('b', 2)]));
      expect(h.log.filter((what, index) => what !== 'told' || h.log[index - 1] !== 'told').slice(way === 'restore' ? 1 : 0), way).toEqual(['a2 takes over from b1', 'b2 takes over from a2', 'b1 goes, b2 has it', 'a1 goes, b2 has it',
        'told', 'a2 acts, b2 has it', 'b2 acts, b2 has it', 'told']);
      stop();
    }
  });

  it('stays with the module that plays when the new one is made for nothing, and an edit is there also where it cannot be had', async () => {
    const h = withHolders(), before = project([holder('a', 1)]);
    await h.runtime.restore(before);
    for (const change of [() => h.runtime.update(project([holder('a', 2), voiceOf('strings', 'slow.wav')])), () => h.runtime.restore(project([holder('a', 2), voiceOf('strings', 'slow.wav')]))]) {
      h.log.length = 0;
      const changing = change();
      await h.load('slow.wav', new Error('404'));
      await expect(changing).rejects.toThrow('404');
      expect(h.log).toEqual(['a2 goes, a1 has it']);
    }
    h.log.length = 0;
    expect((await h.runtime.update(project([holder('a', 3, {fails: true})]), {from: before}))?.made).toEqual(['a']);
    expect([h.log, h.errors.map(String)]).toEqual([['a3 takes over from a1', 'a1 goes, a1 has it', 'a3 acts, a1 has it'], ['Error: It cannot be had.']]);
  });
});

describe('the order an outlet delivers in after an edit', () => {
  const adders = ['one', 'two', 'three'], add = (id: string, amount: number) => module(id, 'expr', {expression: `$f1 + ${amount}`});
  const boxes = [module('in', 'number', {float: true}), ...adders.map((id, index) => add(id, (index + 1) * 10)), module('log', 'print')];
  const toLog = adders.map(id => cord(`${id}-log`, `${id}:result`, 'log:value'));
  const fan = (...ids: string[]) => ids.map(id => cord(`in-${id}`, 'in:value', `${id}:in0`));
  const opened = project(boxes, [...fan(...adders), ...toLog]);
  const says = (h: ReturnType<typeof setup>, ...numbers: number[]) => { h.printed.length = 0; for (const value of numbers) h.send('in', 'value', String(value)); return h.printed.map(Number); };
  /** What the project it has now says when it is opened. */
  const reopened = async (h: ReturnType<typeof setup>, ...numbers: number[]) => { const fresh = setup(); await fresh.runtime.restore(copied(h.runtime.exportProject())); return says(fresh, ...numbers); };

  it('is the order of the project\'s cords, as when the file is opened', async () => {
    const h = setup();
    await h.runtime.restore(opened);
    expect(says(h, 1)).toEqual([11, 21, 31]);
    const steps: readonly [string, () => Promise<unknown>, readonly number[]][] = [
      ['a module made again', () => h.runtime.update(edited(opened, 'one', {expression: '$f1 + 100'})), [101, 21, 31]],
      ['cords in another order, and nothing else', () => h.runtime.update({...h.runtime.exportProject(), connections: [...fan('three', 'one', 'two'), ...toLog]}), [31, 101, 21]],
      ['a cord between two others', () => h.runtime.update({...h.runtime.exportProject(), modules: [...h.runtime.exportProject().modules, add('four', 40)],
        connections: [...fan('three', 'four', 'one', 'two'), ...toLog, cord('four-log', 'four:result', 'log:value')]}), [31, 41, 101, 21]],
      ['a module taken out and put back by its commands', async () => {
        h.runtime.removeModule('three');
        await h.runtime.addModule(add('three', 30));
        await h.runtime.connect(cord('in-three', 'in:value', 'three:in0'));
        await h.runtime.connect(cord('three-log', 'three:result', 'log:value'));
      }, [41, 101, 21, 31]],
      ['the first cord taken out and put back', async () => { h.runtime.disconnect('in-four'); await h.runtime.connect(cord('in-four', 'in:value', 'four:in0')); }, [101, 21, 31, 41]],
    ];
    for (const [what, step, heard] of steps) {
      await step();
      expect(says(h, 1), what).toEqual(heard);
      expect(await reopened(h, 1), what).toEqual(heard);
    }
    expect(h.errors).toEqual([]);
  });

  it('is kept across a boundary, whose inside and outside are each in their own context', async () => {
    const inside = (id: string, type: string, config: object = {}) => module(id, type, config, {contextId: 'within'});
    const nested = (first: string) => project([
      module('in', 'number', {float: true}), module('shell', 'nested', {inlets: ['message'], outlets: ['message']}), add('after', 1000), module('log', 'print'),
      inside('inlet', 'inlet'), inside('low', 'expr', {expression: first}), inside('high', 'expr', {expression: '$f1 + 200'}), inside('outlet', 'outlet'),
    ], [cord('a', 'in:value', 'shell:in0'), cord('b', 'in:value', 'after:in0'), cord('c', 'shell:out0', 'log:value'), cord('d', 'after:result', 'log:value'),
      cord('e', 'inlet:output', 'low:in0'), cord('f', 'inlet:output', 'high:in0'), cord('g', 'low:result', 'outlet:input'), cord('h', 'high:result', 'outlet:input')],
    {contexts: [{id: 'root'}, {id: 'within', parentId: 'root', ownerModuleId: 'shell'}]});
    const h = setup();
    await h.runtime.restore(nested('$f1 + 100'));
    expect(says(h, 1)).toEqual([101, 201, 1001]);
    expect((await h.runtime.update(nested('$f1 + 150')))?.made).toEqual(['low']);
    expect(says(h, 1)).toEqual([151, 201, 1001]);
    // The boundary itself, made again: its shell stays.
    expect((await h.runtime.update({...nested('$f1 + 150'), modules: nested('$f1 + 150').modules.map(record => record.id === 'inlet' ? {...record, config: {hint: 'Pitch'}} : record)}))?.made).toEqual(['inlet']);
    expect([says(h, 1), await reopened(h, 1)]).toEqual([[151, 201, 1001], [151, 201, 1001]]);
    expect(h.errors).toEqual([]);
  });

  it('holds a note through an edit that leaves its cord alone, and lets go of one whose cord is replaced', async () => {
    const h = setup();
    // What plays, and two that hear it.
    const heard: string[] = [];
    h.plugins.register({id: 'keys', version: '1', create: ({record}) => { const port = new NoteOutputPort({id: 'notes'}); return {module: {id: record.id, ports: () => [port]}, ports: [{id: 'notes', kind: 'note', direction: 'output'}], dispose: () => port.dispose()}; }});
    h.plugins.register({id: 'ear', version: '1', create: ({record}) => {
      const port = new NoteInputPort({accept: ({gate, pitch}: NoteEvent) => heard.push(`${record.id}${String(record.config.name ?? '')} ${gate} ${pitch.midi}`)}, {id: 'notes'});
      return {module: {id: record.id, ports: () => [port]}, ports: [{id: 'notes', kind: 'note', direction: 'input'}], dispose: () => port.dispose()};
    }});
    const box = (id: string, type: string, config: object = {}) => ({id, contextId: 'root', plugin: {id: type, version: '1'}, config});
    const playing = project([box('keys', 'keys'), box('first', 'ear'), box('second', 'ear'), module('text', 'message-box')], [cord('a', 'keys:notes', 'first:notes', 'note'), cord('b', 'keys:notes', 'second:notes', 'note')]);
    await h.runtime.restore(playing);
    const play = (midi: number, gate: 'on' | 'off') => (h.runtime.getModule('keys')!.ports!()[0] as unknown as NoteOutputPort).emit({occurrenceId: `n${midi}`, sourceId: 'keys', pitch: {midi}, velocity: 1, gate, axis: 'performance-seconds', time: 0, epoch: 0});
    play(60, 'on');
    await h.runtime.update(edited(playing, 'text', {text: 'new'}));
    // The cords change places: neither of them is let go for that.
    const turned = {...h.runtime.exportProject(), connections: [...playing.connections].reverse()};
    await h.runtime.update(turned);
    expect(heard.splice(0)).toEqual(['first on 60', 'second on 60']);
    play(62, 'on');
    expect(heard.splice(0)).toEqual(['second on 62', 'first on 62']);
    expect((await h.runtime.update(edited(turned, 'first', {name: '+'})))?.made).toEqual(['first']);
    expect(heard.splice(0)).toEqual(['first cancel 60', 'first cancel 62']);
    play(60, 'off');
    play(64, 'on');
    expect(heard).toEqual(['second off 60', 'second on 64', 'first+ on 64']);
  });
});

describe('what the project changed itself', () => {
  const desk = project([module('steps', 'matrix', {columns: 4, rows: 1}), voiceOf('piano', 'piano.wav', {params: {gain: 0.4}}), module('box', 'message-box', {text: 'first'}), module('calc', 'expr', {expression: '$f1 * 2'})],
    [cord('a', 'steps:cell', 'box:trigger')]);
  /** A step is set, a dial turned and a text typed by hand. */
  const played = (h: ReturnType<typeof setup>) => { h.send('steps', 'cell', '0 0 1'); h.gain('piano').setBaseValue(0.7); h.send('box', 'trigger', 'set typed'); };
  const holds = (h: ReturnType<typeof setup>) => ({cells: h.config('steps').cells, gain: h.gain('piano').snapshot.baseValue, text: h.config('box').text, calc: h.config('calc').expression});
  const byHand = {cells: [1, 0, 0, 0], gain: 0.7, text: 'typed'}, asWritten = {cells: [0, 0, 0, 0], gain: 0.4, text: 'first'};
  const calc = (document: ModuleProject, expression = '$f1 * 3') => edited(document, 'calc', {expression});
  const opened = async () => { const h = setup(); await h.runtime.restore(desk); return h; };

  it('stays through an edit of something else, whichever document that was made from', async () => {
    const ways: Record<string, (h: ReturnType<typeof setup>) => () => readonly [next: ModuleProject, from?: ModuleProject]> = {
      'the last one it was given': () => () => [calc(desk)],
      'that one, written out and read again': () => () => [copied(calc(desk))],
      'one the host takes now': h => () => [calc(h.runtime.exportProject())],
      'that one, written out and read again too': h => () => [copied(calc(h.runtime.exportProject()))],
      'the last one it was given, after a look at the project': h => () => { h.runtime.snapshot(); return [calc(desk)]; },
      'the host\'s own, beside an export for something else': h => () => { h.runtime.exportProject(); return [calc(desk), desk]; },
      'one that was exported before': h => { const document = h.runtime.exportProject(); return () => { h.runtime.exportProject(); return [copied(calc(document)), copied(document)]; }; },
      'one a snapshot showed': h => { const document = h.runtime.snapshot().project!; return () => [calc(document), document]; },
    };
    for (const [way, take] of Object.entries(ways)) {
      const h = await opened(), make = take(h);
      played(h);
      const kept = ['steps', 'piano', 'box'].map(id => h.runtime.getModule(id)), [next, from] = make();
      const result = await h.runtime.update(next, {from});
      expect(result?.made, way).toEqual(['calc']);
      expect(holds(h), way).toEqual({...byHand, calc: '$f1 * 3'});
      expect(['steps', 'piano', 'box'].map(id => h.runtime.getModule(id)), way).toEqual(kept);
      // And through the next one, with more done by hand between them.
      h.send('steps', 'cell', '3 0 1');
      expect((await h.runtime.update(calc(next, '$f1 * 4'), {from: next}))?.made, way).toEqual(['calc']);
      expect(holds(h), way).toEqual({...byHand, cells: [1, 0, 0, 1], calc: '$f1 * 4'});
    }
  });

  it('gives way to an edit of the same value, whenever it was changed', async () => {
    const h = await opened();
    played(h);
    // The dial goes back to where the document had it: the host edits what it is shown, and says so.
    let shown = h.runtime.snapshot().project!;
    expect((await h.runtime.update(edited(shown, 'piano', {}, {gain: 0.4}), {from: shown}))?.made).toEqual(['piano']);
    expect(holds(h)).toEqual({...byHand, gain: 0.4, calc: '$f1 * 2'});
    shown = h.runtime.snapshot().project!;
    const changing = h.runtime.update(edited(edited(shown, 'piano', {sample: 'slow.wav'}), 'box', {text: 'edited'}), {from: shown});
    await turn();
    h.send('steps', 'cell', '3 0 1');
    h.send('box', 'trigger', 'set meanwhile');
    h.gain('piano').setBaseValue(0.2);
    await h.load('slow.wav');
    expect((await changing)?.made).toEqual(['piano', 'box']);
    expect(holds(h)).toEqual({cells: [1, 0, 0, 1], gain: 0.2, text: 'edited', calc: '$f1 * 2'});
    // An author who writes what the project has by itself says it all the same.
    expect((await h.runtime.update(edited(desk, 'steps', {cells: [0, 0, 0, 0]}), {from: desk}))?.made).toEqual(['steps']);
    expect(holds(h)).toEqual({cells: [0, 0, 0, 0], gain: 0.2, text: 'edited', calc: '$f1 * 2'});
  });

  it('is told from the edit by the document that is named, and else by the last whole one', async () => {
    // One exports as it saves, and edits its own document: what that leaves out of the export is the edit's, unless it names its own.
    for (const [from, gain, text] of [[desk, 0.7, 'typed'], [undefined, 0.4, 'first']] as const) {
      const h = await opened();
      played(h);
      h.runtime.exportProject();
      h.send('steps', 'cell', '3 0 1');
      expect((await h.runtime.update(calc(desk), {from}))?.made).toEqual(from ? ['calc'] : ['steps', 'piano', 'box', 'calc']);
      expect(holds(h)).toEqual({cells: from ? [1, 0, 0, 1] : [0, 0, 0, 0], gain, text, calc: '$f1 * 3'});
    }
    // One that is exported while an edit loads is later than that, and one whose edit fails is none.
    const h = await opened(), slow = edited(desk, 'piano', {sample: 'slow.wav'}, {gain: 0.9});
    const failing = h.runtime.update(slow);
    await h.load('slow.wav', new Error('404'));
    await expect(failing).rejects.toThrow('404');
    h.gain('piano').setBaseValue(0.7);
    expect(await h.runtime.update(desk)).toMatchObject({made: [], removed: []});
    const changing = h.runtime.update(slow);
    await turn();
    const taken = h.runtime.exportProject();
    await h.load('slow.wav');
    await changing;
    expect((await h.runtime.update(calc(taken)))?.made).toEqual(['calc']);
    expect([holds(h).gain, h.voice('piano').sample]).toEqual([0.9, 'slow.wav']);
    await expect(h.runtime.update(desk, {from: {} as ModuleProject})).rejects.toThrow('Unsupported module project schema/version.');
  });

  it('stays through the edit of an older document, with what later ones changed', async () => {
    const asset = (uri: string) => [{id: 'tune', uri}], first = {...desk, assets: asset('one.wav'), modules: desk.modules.map(record => record.id === 'piano' ? {...record, assets: {source: 'tune'}} : record)};
    const h = setup();
    await h.runtime.restore(first);
    const changed = edited(edited(first, 'piano', {}, {gain: 0.9}), 'box', {text: 'second'});
    const second = {...changed, assets: asset('two.wav'), modules: [...changed.modules.map(record => record.id === 'steps' ? {...record, label: 'Steps'} : record), module('more', 'message-box', {hint: 'More'})],
      connections: [cord('b', 'steps:cell', 'more:trigger'), ...changed.connections], layout: {...changed.layout, stage: {width: 9, height: 9}}};
    expect((await h.runtime.update(second))?.made).toEqual(['piano', 'box', 'more']);
    h.send('more', 'trigger', 'set typed');
    expect((await h.runtime.update(calc(first), {from: first}))?.made).toEqual(['calc']);
    const {modules, assets, connections, layout} = h.runtime.snapshot().project!;
    expect([holds(h), h.config('more').text, modules[0]!.label]).toEqual([{cells: [0, 0, 0, 0], gain: 0.9, text: 'second', calc: '$f1 * 3'}, 'typed', 'Steps']);
    expect([assets[0]!.uri, connections.map(({id}) => id), layout.stage]).toEqual(['two.wav', ['a', 'b'], {width: 9, height: 9}]);
  });

  it('stays in a module that is made again for something else, and gives way to what the edit says of it', async () => {
    const h = await opened();
    played(h);
    let document = edited(edited(edited(desk, 'steps', {rows: 2}), 'piano', {sample: 'grand.wav'}), 'box', {hint: 'Title'});
    expect((await h.runtime.update(document))?.made).toEqual(['steps', 'piano', 'box']);
    expect(holds(h)).toEqual({...byHand, cells: [1, 0, 0, 0, 0, 0, 0, 0], calc: '$f1 * 2'});
    expect([h.voice('piano').sample, h.voice('piano').node.gain.value]).toEqual(['grand.wav', 0.7]);
    // Still the hand's in the next edit of the same modules.
    document = edited(edited(document, 'steps', {rows: 1}), 'piano', {sample: 'piano.wav'});
    expect((await h.runtime.update(document))?.made).toEqual(['steps', 'piano']);
    expect(holds(h)).toEqual({...byHand, calc: '$f1 * 2'});
    document = edited(edited(document, 'steps', {cells: [0, 0, 1, 0]}), 'piano', {}, {gain: 0.2});
    expect((await h.runtime.update(document))?.made).toEqual(['steps', 'piano']);
    expect(holds(h)).toEqual({...byHand, cells: [0, 0, 1, 0], gain: 0.2, calc: '$f1 * 2'});
  });

  // Which of the things it has is picked; it refuses one more than it has. They are counted in its config or in its file.
  const picker = (id: string, size: number | undefined, more: object = {}) =>
    ({id, contextId: 'root', plugin: {id: 'picker', version: '1'}, config: {...(size === undefined ? {} : {size}), ...more}, ...(size === undefined ? {assets: {list: 'list'}} : {})}) as ProjectModuleRecord;
  const withPickers = (read = async (uri: string): Promise<unknown> => uri.length) => {
    const h = setup({resolveAsset: ({uri}) => read(uri)});
    h.plugins.register({id: 'picker', version: '1', create: async ({record, resolveAsset}) => {
      const {size: written, picked: chosen = 0, soft} = record.config;
      const refuse = (error: Error) => soft ? new ProjectModuleUnavailableError(error.message, {cause: error}) : error;
      const size = record.assets ? Number(await resolveAsset('list').catch(error => { throw refuse(error); })) : Number(written);
      let picked = Number(chosen);
      if (picked >= size) throw refuse(new RangeError('Nothing there to pick.'));
      return {module: {id: record.id, pick: (index: number) => { picked = index; }}, exportConfig: () => ({...record.config, picked}), dispose: () => {}};
    }});
    // `getModule` lends a view, so the hand goes to the module itself.
    return {...h, pick: (id: string, index: number) => (h.runtime.context!.registry.get(id) as unknown as {pick(index: number): void}).pick(index)};
  };

  it('is given up where the edited module has no room for it', async () => {
    const h = withPickers();
    const document = project([picker('picker', 4), voiceOf('piano'), voiceOf('organ')]);
    await h.runtime.restore(document);
    h.pick('picker', 3);
    h.gain('piano').setBaseValue(1.5);
    h.gain('organ').setBaseValue(1.5);
    const smaller = {...document, modules: [picker('picker', 2), voiceOf('piano', 'piano.wav', {config: {sample: 'piano.wav', most: 1}}), voiceOf('organ', 'piano.wav', {config: {sample: 'piano.wav', bare: true}})]} as unknown as ModuleProject;
    expect((await h.runtime.update(smaller))?.made).toEqual(['picker', 'piano', 'organ']);
    expect([h.config('picker'), h.gain('piano').snapshot.baseValue, h.runtime.getModule('organ')!.params]).toEqual([{size: 2, picked: 0}, 1, undefined]);
    // It is said why, once that is so.
    expect(h.errors.map(String)).toEqual(['Error: Module picker starts as the document says, without what was changed in it since: Nothing there to pick.']);
    expect((h.errors[0] as {cause?: unknown}).cause).toBeInstanceOf(RangeError);
    h.errors.length = 0;
    // What the author writes himself is not adjusted: it is refused, and nothing changes.
    for (const [what, wrong] of [[/Nothing there to pick/, {...smaller, modules: [picker('picker', 1, {picked: 1}), ...smaller.modules.slice(1)]}],
      [/Unknown saved parameter organ\.gain/, edited(smaller, 'organ', {}, {gain: 1})], [/outside|range/i, edited(smaller, 'piano', {}, {gain: 1.5})]] as const) {
      const before = h.runtime.exportProject();
      await expect(h.runtime.update(wrong), String(what)).rejects.toThrow(what);
      expect(h.runtime.exportProject()).toEqual(before);
    }
    expect(h.errors).toEqual([]);
  });

  it('is not given up for a file that cannot be read, which is asked for once', async () => {
    const asked: string[] = [];
    let fails = 0;
    const h = withPickers(async uri => { asked.push(uri); if (fails-- > 0) throw new Error(`${uri} is not there, answer ${asked.length}.`); return uri === 'empty' ? 0 : uri.length; });
    const files = (uri: string) => ({assets: [{id: 'list', uri}]});
    const document = project([picker('hard', undefined), voiceOf('piano')], [], files('four')), soft = project([picker('soft', undefined, {soft: true})], [], files('four'));
    await h.runtime.restore(document);
    h.pick('hard', 3);
    asked.length = 0; fails = 1;
    await expect(h.runtime.update({...document, ...files('eleven')})).rejects.toThrow('eleven is not there, answer 1.');
    expect([asked, h.config('hard').picked, h.errors]).toEqual([['eleven'], 3, []]);
    expect((await h.runtime.update({...document, ...files('eleven')}))?.made).toEqual(['hard']);
    expect([asked, h.config('hard').picked, h.errors]).toEqual([['eleven', 'eleven'], 3, []]);
    // Nor by a module that is unresolved without its file: it has what was picked when it is found again.
    await h.runtime.restore(soft);
    h.pick('soft', 2);
    asked.length = 0; fails = 1;
    expect((await h.runtime.update({...soft, ...files('eleven')}))?.snapshot.unresolved).toEqual([{kind: 'module', id: 'soft', reason: 'eleven is not there, answer 1.'}]);
    expect([asked, h.config('soft').picked, h.errors]).toEqual([['eleven'], 2, []]);
    await h.runtime.retryMissing();
    expect([h.runtime.snapshot().unresolved, h.config('soft').picked]).toEqual([[], 2]);
    // Nor for nothing, by one that cannot be made without it either.
    expect((await h.runtime.update({...soft, ...files('empty')}))?.snapshot.unresolved).toEqual([{kind: 'module', id: 'soft', reason: 'Nothing there to pick.'}]);
    expect([h.config('soft').picked, h.errors]).toEqual([2, []]);
  });

  it('stays in a module that is made again for the file it names, as far as that has room for it', async () => {
    const h = withPickers(), files = (uri: string) => ({assets: [{id: 'list', uri}]});
    const document = project([picker('first', undefined), picker('second', undefined)], [], files('four'));
    await h.runtime.restore(document);
    // One the project has beside the document names the same file.
    await h.runtime.addModule(picker('added', undefined));
    h.pick('first', 1); h.pick('second', 3); h.pick('added', 1);
    expect((await h.runtime.update({...document, ...files('two')}))?.made).toEqual(['first', 'second', 'added']);
    expect(['first', 'second', 'added'].map(id => h.config(id).picked)).toEqual([1, 0, 1]);
    // A module that would then have nothing it can be made with fails the edit.
    h.pick('added', 2);
    await expect(h.runtime.update({...document, ...files('to')})).rejects.toThrow('Nothing there to pick.');
    expect([h.runtime.snapshot().project!.assets[0]!.uri, ['first', 'second', 'added'].map(id => h.config(id).picked)]).toEqual(['two', [1, 0, 2]]);
  });

  it('is what the document goes on from: a default nobody chose is not written into it', async () => {
    const h = await opened();
    // The project spells `cells` out, and the document does not: eight columns start with eight steps, not with four.
    expect(h.runtime.exportProject().modules[0]!.config).toEqual({columns: 4, rows: 1, cells: [0, 0, 0, 0]});
    await h.runtime.update(edited(desk, 'steps', {columns: 2}));
    expect(h.config('steps').cells).toEqual([0, 0]);
    // Unchanged and spelled out as the runtime exports it, it is the same document.
    const session = h.runtime.exportProject().session;
    expect('loop' in session && session.loop === null).toBe(true);
    for (const same of [h.runtime.exportProject(), copied(h.runtime.exportProject()), {...edited(desk, 'steps', {columns: 2}), session}, h.runtime.snapshot().project!]) {
      expect(await h.runtime.update(same)).toMatchObject({made: [], removed: []});
    }
  });

  it('goes back with a document that is given back, and only as far as that says', async () => {
    // A host whose history is the documents it gave: the edit goes back, and what was done by hand stays.
    const h = await opened();
    await h.runtime.update(calc(desk));
    played(h);
    expect((await h.runtime.update(desk))?.made).toEqual(['calc']);
    expect(holds(h)).toEqual({...byHand, calc: '$f1 * 2'});
    expect(await h.runtime.update(desk)).toMatchObject({made: [], removed: []});

    // One whose history is what it exported after each change: what was done by hand is in it.
    const g = await opened(), history = [g.runtime.exportProject()];
    played(g); history.push(g.runtime.exportProject());
    g.send('steps', 'cell', '3 0 1'); history.push(g.runtime.exportProject());
    expect((await g.runtime.update(history[1]))?.made).toEqual(['steps']);
    expect(holds(g)).toEqual({...byHand, calc: '$f1 * 2'});
    expect((await g.runtime.update(copied(history[0]!)))?.made).toEqual(['steps', 'piano', 'box']);
    expect(holds(g)).toEqual({...asWritten, calc: '$f1 * 2'});
    expect((await g.runtime.update(history[2]))?.made).toEqual(['steps', 'piano', 'box']);
    expect(holds(g)).toEqual({...byHand, cells: [1, 0, 0, 1], calc: '$f1 * 2'});

    // One that edits by commands keeps its document beside them, and names it: the one from before takes them back.
    const s = await opened();
    await s.runtime.addModule(voiceOf('horn'));
    await s.runtime.connect(cord('b', 'calc:result', 'box:trigger'));
    s.runtime.disconnect('a');
    s.runtime.removeModule('piano');
    const mine = {...desk, modules: [...desk.modules.filter(({id}) => id !== 'piano'), voiceOf('horn')], connections: [cord('b', 'calc:result', 'box:trigger')]};
    s.send('box', 'trigger', 'set typed');
    expect(await s.runtime.update(desk, {from: mine})).toMatchObject({made: ['piano'], removed: ['horn']});
    expect([s.runtime.snapshot().project!.connections.map(({id}) => id), holds(s)]).toEqual([['a'], {...asWritten, text: 'typed', calc: '$f1 * 2'}]);
  });

  it('is asked for once before an edit loads, once after, and once for the step', async () => {
    const h = setup(), asked = {steady: 0};
    h.plugins.register({id: 'steady', version: '1', create: ({record}) => ({module: {id: record.id}, exportConfig: () => { asked.steady++; return {}; }, dispose: () => {}})});
    const steady = {id: 'steady', contextId: 'root', plugin: {id: 'steady', version: '1'}, config: {}};
    const document = project([steady, voiceOf('piano')]), counts: Record<string, number> = {};
    await h.runtime.restore(document);
    for (const [what, edit] of [
      ['update', () => h.runtime.update(edited(document, 'piano', {sample: 'grand.wav'}))],
      ['addModule', () => h.runtime.addModule(voiceOf('organ'))],
      ['removeModule', () => h.runtime.removeModule('organ')],
    ] as const) { asked.steady = 0; await edit(); counts[what] = asked.steady; }
    // A module that goes needs nothing loaded.
    expect(counts).toEqual({update: 3, addModule: 3, removeModule: 1});
  });

  it('is refused with the edit that does not go with it, before anything is made', async () => {
    const h = setup(), voices = ['piano', 'left', 'right'].map(id => voiceOf(id)), document = project(voices);
    await h.runtime.restore(document);
    await h.runtime.connect(cord('mine', 'piano:out', 'left:in', 'audio'));
    const before = h.runtime.snapshot().project, made = h.voices.length;
    // The same output would have two main routes.
    const other = project([...voices, voiceOf('new')], [cord('other', 'piano:out', 'right:in', 'audio')]);
    await expect(h.runtime.update(other)).rejects.toThrow('An audio output can have only one replacement connection.');
    expect([h.runtime.snapshot().project, h.voices.length, h.errors]).toEqual([before, made, []]);
    h.runtime.disconnect('mine');
    expect((await h.runtime.update(other))?.made).toEqual(['new']);
    expect(Object.isFrozen(h.runtime.snapshot().modules[3]!.record.config)).toBe(true);
  });

  it('is not in a project of another ID, which is taken as it is written', async () => {
    const h = await opened();
    played(h);
    const other = {...desk, id: 'other', modules: desk.modules.map(({params: _params, ...record}) => record)};
    expect((await h.runtime.update(other))?.made).toEqual(['steps', 'piano', 'box']);
    expect(holds(h)).toEqual({cells: [0, 0, 0, 0], gain: 1, text: 'first', calc: '$f1 * 2'});
    // Saved under another name, the project is an edit of the one it was.
    played(h);
    expect(await h.runtime.update({...other, id: 'renamed'}, {from: other})).toMatchObject({made: [], removed: []});
    expect([h.runtime.exportProject().id, holds(h)]).toEqual(['renamed', {...byHand, calc: '$f1 * 2'}]);
  });

  it('is not undone by a name, by a file that was saved while it played, or by modules that are found later', async () => {
    const h = setup();
    const file = {...desk, modules: [...desk.modules, module('session', 'session-control', {}, {params: {tempo: 120, playing: 1, rate: 1}}), {id: 'late', contextId: 'root', plugin: {id: 'late', version: '1'}, config: {}}]} as ModuleProject;
    await h.runtime.restore(file);
    played(h);
    const named = {...file, modules: file.modules.map(record => ({...record, label: record.id.toUpperCase()}))} as ModuleProject;
    expect(await h.runtime.update(named)).toMatchObject({made: [], removed: []});
    expect([h.runtime.snapshot().project!.modules.map(({label}) => label), h.runtime.session!.snapshot.paused]).toEqual([['STEPS', 'PIANO', 'BOX', 'CALC', 'SESSION', 'LATE'], true]);
    h.plugins.register({id: 'late', version: '1', create: ({record}) => ({module: {id: record.id}, exportConfig: () => ({...record.config, found: true}), dispose: () => {}})});
    await h.runtime.retryMissing();
    expect([h.runtime.snapshot().unresolved, holds(h)]).toEqual([[], {...byHand, calc: '$f1 * 2'}]);
    expect((await h.runtime.update(calc(named)))?.made).toEqual(['calc']);
    expect(holds(h)).toEqual({...byHand, calc: '$f1 * 3'});
  });
});

describe('what else follows an edit', () => {
  it('keeps what a hand did against a binding, through an edit of either end and of neither', async () => {
    const h = setup();
    const bound = project([voiceOf('lead'), voiceOf('pad'), module('box', 'message-box', {text: 'old'})], [],
      {bindings: [{id: 'b', source: {kind: 'parameter', moduleId: 'lead', param: 'gain'}, target: {moduleId: 'pad', param: 'gain'}}],
        mappings: [{id: 'key', source: {kind: 'key', key: 'm'}, target: {moduleId: 'lead', param: 'gain'}}]});
    await h.runtime.restore(bound);
    expect(h.gain('pad').snapshot.baseValue).toBe(1);
    h.gain('pad').setBaseValue(0.3);
    let document = bound;
    for (const [id, config] of [['box', {text: 'new'}], ['lead', {sample: 'grand.wav'}], ['pad', {sample: 'strings.wav'}]] as const) {
      expect((await h.runtime.update(document = edited(document, id, config)))?.made).toEqual([id]);
      expect([h.gain('lead').snapshot.baseValue, h.gain('pad').snapshot.baseValue], id).toEqual([1, 0.3]);
    }
    // The binding is still there, between the modules that are there now.
    h.gain('lead').setBaseValue(0.5);
    expect([h.gain('pad').snapshot.baseValue, h.runtime.bindingStates()]).toEqual([0.5, [{id: 'b', status: 'bound'}]]);
    // A binding that says something else is applied at once, and a key flips on from the end it is at.
    const press = () => { h.runtime.control({kind: 'key', key: 'm', down: true}); return h.gain('lead').snapshot.baseValue; };
    expect(press()).toBe(2);
    await h.runtime.update(document = {...document, bindings: [{...bound.bindings![0]!, min: 0, max: 1}]});
    expect(h.gain('pad').snapshot.baseValue).toBe(1);
    expect([press(), press()]).toEqual([0, 2]);
    // The value the edit gives a module reaches what is bound to it.
    await h.runtime.update(edited(document, 'lead', {}, {gain: 1}));
    expect([h.gain('lead').snapshot.baseValue, h.gain('pad').snapshot.baseValue, h.errors]).toEqual([1, 0.5, []]);
  });

  /** A desk whose context admits the modules in it, as its Rack does or in a way of the host's around that. */
  const desk = (h: ReturnType<typeof setup>, racks = new Map<string, RackModule>(), admission = (rack: RackModule): ModuleAdmission => rack.context.admit!) => {
    h.plugins.register({id: 'rack', version: '1', create: ({record, context}) => {
      const rack = new RackModule(context, {id: record.id});
      racks.set(record.id, rack);
      return {module: rack, getInput: () => rack.input, ports: [{id: 'in', kind: 'audio', direction: 'input'}],
        childContext: child => child.derive({id: child.id, target: rack, admit: admission(rack)}), dispose: () => rack.dispose()};
    }});
    const inside = (id: string, sample: string, contextId = 'within') => voiceOf(id, sample, {contextId});
    const owned = (contextId: string, ownerModuleId: string) => ({context: {id: contextId, parentId: 'root', ownerModuleId}, record: {id: ownerModuleId, contextId: 'root', plugin: {id: 'rack', version: '1'}, config: {}}});
    /** Whether a channel is said to be that of the voice there is now. */
    const holds = (channel?: RackChannel) => channel?.module.getPort!('out')!.node === h.voice(channel!.id).node as unknown;
    const {context, record} = owned('within', 'desk');
    return {inside, owned, holds, contexts: [{id: 'root'}, context], record};
  };

  it('keeps the channel of a module inside a Rack as it is, which hears the new one from the moment it is there', async () => {
    const h = setup(), racks = new Map<string, RackModule>(), {inside, holds, contexts, record} = desk(h, racks), heard: number[] = [];
    // A cord listens at the output of the first channel.
    const parts = (sample: string, more: readonly object[] = []) => project([record, inside('first', sample), inside('second', 'bass.wav'), voiceOf('ear'), ...more], [{...cord('tap', 'desk:out', 'ear:in', 'audio'), from: {moduleId: 'desk', port: 'channel:first'}, mode: 'tap'}], {contexts});
    await h.runtime.restore(parts('piano.wav'));
    const rack = racks.get('desk')!, channels = () => rack.list().map(({id, volume, solo}) => [id, volume, solo]);
    const output = rack.getPort('channel:first')!, inserts = rack.channelInserts('first')!, listens = () => (output.node as unknown as FakeNode).targets().includes(h.voice('ear').node);
    rack.setVolume('first', 0.5); rack.solo('first', true);
    const mix = [['first', 0.5, true], ['second', 1, false]];
    expect([channels(), h.heard(), listens()]).toEqual([mix, ['ear', 'first'], true]);
    /** How loud the second channel is, which the solo of the first keeps silent. */
    const second = (node = h.voice('second').node): number => node === h.audio.destination ? 1 : node.targets().reduce((sum, target) => sum + target.gain.value * second(target), 0);
    const {connect, disconnect} = FakeNode.prototype;
    FakeNode.prototype.connect = function (this: FakeNode, ...ends: Parameters<typeof connect>) { const made = connect.apply(this, ends); heard.push(second()); return made; };
    FakeNode.prototype.disconnect = function (this: FakeNode, ...ends: Parameters<typeof disconnect>) { disconnect.apply(this, ends); heard.push(second()); };
    try {
      const changing = h.runtime.update(parts('slow.wav', [inside('third', 'slow-too.wav')]));
      await h.load('slow.wav');
      await turn();
      expect([channels(), h.heard(), h.voices.length]).toEqual([mix, ['ear', 'first'], 4]);
      await h.load('slow-too.wav');
      expect((await changing)?.made).toEqual(['first', 'third']);
      const now = [...mix, ['third', 1, false]];
      expect([racks.get('desk') === rack, channels(), h.voice('first').sample, holds(rack.channel('first'))]).toEqual([true, now, 'slow.wav', true]);
      expect([rack.getPort('channel:first') === output, rack.channelInserts('first') === inserts, listens(), h.runtime.snapshot().unresolved]).toEqual([true, true, true, []]);
      // One that fails leaves the desk as it is.
      const failing = h.runtime.update(parts('slow-again.wav', [inside('third', 'slow-too.wav')]));
      await h.load('slow-again.wav', new Error('404'));
      await expect(failing).rejects.toThrow('404');
      expect([channels(), h.heard(), listens()]).toEqual([now, ['ear', 'first'], true]);
      expect([heard.length > 0, heard.every(level => level === 0)]).toEqual([true, true]);
    } finally { Object.assign(FakeNode.prototype, {connect, disconnect}); }
    // Its channel goes with the module, and comes with it: the cord is at its output, or unresolved, as when the file is opened.
    const document = edited(h.runtime.exportProject(), 'first', {sample: 'piano.wav'}), unresolved = () => h.runtime.snapshot().unresolved.map(({kind, id}) => [kind, id]);
    const edits: readonly [string, () => Promise<unknown> | unknown, boolean][] = [
      ['taken out', () => h.runtime.update({...document, modules: document.modules.filter(({id}) => id !== 'first')}), false], ['put back', () => h.runtime.update(document), true],
      ['removed', () => h.runtime.removeModule('first'), false], ['added', () => h.runtime.addModule(inside('first', 'piano.wav') as never), true],
    ];
    for (const [what, edit, there] of edits) {
      await edit();
      const at = rack.getPort('channel:first')?.node as unknown as FakeNode | undefined;
      expect([at?.targets().includes(h.voice('ear').node) ?? false, unresolved()], what).toEqual([there, there ? [] : [['connection', 'tap']]]);
    }
    expect(h.errors).toEqual([]);
  });

  it('refuses a loop through a channel that comes only with the edit, as opening the file does, and makes any other cord from it', async () => {
    const h = setup(), racks = new Map<string, RackModule>(), {inside, contexts, record} = desk(h, racks);
    const parts = (more: readonly object[], to: string) => project([record, inside('first', 'piano.wav'), voiceOf('ear'), ...more],
      more.length ? [{...cord('tap', 'desk:out', `${to}:in`, 'audio'), from: {moduleId: 'desk', port: 'channel:second'}, mode: 'tap'}] : [], {contexts});
    const second = [inside('second', 'bass.wav')];
    await expect(h.runtime.restore(parts(second, 'first'))).rejects.toThrow('feedback');
    await h.runtime.restore(parts([], 'first'));
    const document = h.runtime.exportProject();
    await expect(h.runtime.update(parts(second, 'first'))).rejects.toThrow('feedback');
    expect([h.runtime.exportProject(), h.heard(), racks.get('desk')!.list().map(({id}) => id)]).toEqual([document, ['ear', 'first'], ['first']]);
    // A cord from a channel that is not there is no loop, and does not stand in the way of another edit.
    const typo = {...cord('typo', 'desk:out', 'first:in', 'audio'), from: {moduleId: 'desk', port: 'channel:nobody'}, mode: 'tap' as const};
    await h.runtime.connect(typo);
    expect((await h.runtime.update(edited(h.runtime.exportProject(), 'first', {sample: 'grand.wav'})))?.made).toEqual(['first']);
    expect(h.runtime.snapshot().unresolved.map(({id}) => id)).toEqual(['typo']);
    h.runtime.disconnect('typo');
    await h.runtime.update(parts(second, 'ear'));
    expect([h.voice('second').node.targets().length, h.runtime.snapshot().unresolved, h.errors]).toEqual([1, [], []]);
    const {node} = racks.get('desk')!.getPort('channel:second')!;
    expect((node as unknown as FakeNode).targets()).toContain(h.voice('ear').node);
  });

  it('gives a module that goes to another context a channel of the Rack there, and none stays behind', async () => {
    const h = setup(), racks = new Map<string, RackModule>(), {inside, owned, holds, contexts, record} = desk(h, racks), other = owned('beside', 'other');
    const parts = (contextId: string) => project([record, other.record, inside('first', 'piano.wav', contextId)], [], {contexts: [...contexts, other.context]});
    const channels = () => [...racks].map(([id, rack]) => [id, rack.list().map(channel => [channel.id, channel.volume, holds(channel)])]);
    await h.runtime.restore(parts('within'));
    racks.get('desk')!.setVolume('first', 0.5);
    expect((await h.runtime.update(parts('beside')))?.made).toEqual(['first']);
    expect([channels(), h.heard(), h.errors]).toEqual([[['desk', []], ['other', [['first', 1, true]]]], ['first'], []]);
  });

  it('lets a scope of a host admit a module that is made again once the former one has left it, one at a time', async () => {
    // It keeps books of its own about who is there, around a Rack that would hand the channel over.
    const h = setup(), racks = new Map<string, RackModule>(), admitted = new Map<string, AudioOutputPort>(), said: string[][] = [];
    const {inside, holds, contexts, record} = desk(h, racks, rack => (module, port) => {
      if (admitted.has(module.id)) throw new Error(`${module.id} is here already.`);
      const lease = rack.admit(module, port);
      admitted.set(module.id, port); said.push([...admitted.keys()]);
      return createConnectionLease(() => { admitted.delete(module.id); lease.release(); });
    });
    const parts = (...samples: string[]) => project([record, inside('first', samples[0]!), inside('second', samples[1]!)], [], {contexts});
    await h.runtime.restore(parts('piano.wav', 'bass.wav'));
    said.length = 0;
    expect((await h.runtime.update(parts('grand.wav', 'low.wav')))?.made).toEqual(['first', 'second']);
    expect([said, h.heard(), [...admitted].map(([id, port]) => port.node === h.voice(id).node as unknown)]).toEqual([[['second', 'first'], ['first', 'second']], ['first', 'second'], [true, true]]);
    expect([racks.get('desk')!.list().map(channel => [channel.id, holds(channel)]), h.errors]).toEqual([[['first', true], ['second', true]], []]);
  });

  it('keeps what a module of the project added to it, and tells those who draw its automation', async () => {
    const h = setup();
    h.plugins.register({id: 'arranger', version: '1', create: ({record, context}) => {
      const port = new MessageInputPort(() => context.capabilities.get(PROJECT_AUTOMATION)!.update([{id: 'drawn', enabled: false, target: {moduleId: 'piano', param: 'gain'}, points: [{type: 'set', value: 0.5, timeSeconds: 2}]}]), {id: 'draw'});
      const stop = context.capabilities.get(PROJECT_AUTOMATION)!.subscribe(() => told.push(context.capabilities.get(PROJECT_AUTOMATION)!.records().map(({id}) => id)));
      return {module: {id: record.id, ports: () => [port]}, ports: [{id: 'draw', kind: 'message', direction: 'input'}], dispose: () => { stop(); port.dispose(); }};
    }});
    const told: string[][] = [];
    const document = project([{id: 'lanes', contextId: 'root', plugin: {id: 'arranger', version: '1'}, config: {}}, voiceOf('piano'), voiceOf('organ'), module('box', 'message-box', {text: 'old'})]);
    await h.runtime.restore(document);
    h.send('lanes', 'draw', 'bang');
    expect(told.splice(0)).toEqual([['drawn']]);
    const next = edited(document, 'box', {text: 'new'});
    expect((await h.runtime.update(next))?.made).toEqual(['box']);
    const lanes = () => h.runtime.snapshot().project!.automation.map(({id}) => id);
    expect([lanes(), told]).toEqual([['drawn'], []]);
    const organ = {id: 'organ', enabled: false, target: {moduleId: 'organ', param: 'gain'}, points: [{type: 'set' as const, value: 1, timeSeconds: 0}]};
    await h.runtime.update({...next, automation: [organ]});
    expect([lanes(), told.splice(0)]).toEqual([['organ', 'drawn'], [['organ', 'drawn']]]);
    // It goes with the module it moves.
    await h.runtime.update({...next, modules: next.modules.filter(({id}) => id !== 'piano'), automation: [organ]});
    expect([lanes(), told, h.errors]).toEqual([['organ'], [['organ']], []]);
  });

  it('listens on to an output through the module that is made again', async () => {
    const h = setup();
    (h.audio as unknown as {createAnalyser(): FakeNode}).createAnalyser = () => h.audio.createGain();
    await h.runtime.restore(project([voiceOf('piano')]));
    const probe = h.runtime.probeSignal({moduleId: 'piano', port: 'out'}), hears = () => h.voice('piano').node.targets().includes(probe.analyser as unknown as FakeNode);
    expect(hears()).toBe(true);
    const changing = h.runtime.update(project([voiceOf('piano', 'slow.wav')]));
    await turn();
    expect([probe.connected, hears()]).toEqual([true, true]);
    await h.load('slow.wav');
    await changing;
    expect([probe.connected, hears(), h.voice('piano').sample]).toEqual([true, true, 'slow.wav']);
  });
});
