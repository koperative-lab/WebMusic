// @vitest-environment jsdom
// What takes an app's place, and what it leaves (DEC-146): a document is read
// whole before anything is let go, one that does not become ready gives the
// app back, the newer of two loads stands, an exported page opens a document
// of another page, and a host gets back what stood in it, its own samples
// included, whatever it does when it hears of an error.
import {afterEach, describe, expect, it, vi} from 'vitest';
import {GraphModule, ModuleAudioEnvironment, PublishedParameter, bang, modulePlugin, type GraphModuleOptions, type JsonValue, type ProjectPluginFactory} from '@webmusic/kernel/module';
import {SessionControl} from '@webmusic/kernel/message';
import {serializeWav} from '@webmusic/audio/io';
import {sharedBuffersFor} from '@webmusic/audio/play/headless';
import {AppDocumentError, appPageMarkup, bytesToBase64, mountApp, parseAppPage, type AppDocument, type AppHandle, type MountAppOptions} from '../src/app';
import {mountComponent} from '../src/component/element';
import {FakeAudioContext, fakeAudioBuffer} from '../../../test/web-audio';

const handles: AppHandle[] = [];
afterEach(() => { for (const handle of handles.splice(0)) handle.destroy(); document.body.replaceChildren(); history.replaceState(null, '', '#'); });
const settled = async (times = 3) => { for (let index = 0; index < times; index++) await new Promise(resolve => setTimeout(resolve, 0)); };

const module = (id: string, type: string, config: Record<string, JsonValue> = {}) => ({id, contextId: 'root', plugin: {id: type, version: '1.0.0'}, config});
const cord = (id: string, from: readonly [string, string], to: readonly [string, string]) => ({id, kind: 'message', from: {moduleId: from[0], port: from[1]}, to: {moduleId: to[0], port: to[1]}});
/** An app of two scenes with one value of its own, whose page is named for `id`. */
function app(id: string, more: {readonly modules?: readonly object[]; readonly connections?: readonly object[]; readonly children?: readonly object[]; readonly page?: object} = {}) {
  return {schema: 'webmusic.module-project', version: 1, id, contexts: [{id: 'root'}],
    modules: [module('score', PublishedParameter.type, {name: 'score', type: 'integer', min: 0, max: 10}), module('session', SessionControl.type), ...(more.modules ?? [])],
    connections: more.connections ?? [],
    layout: {modules: [], page: {id: 'page', type: 'box', version: 2, scenes: true, children: [
      {id: 'title', type: 'text', as: 'h1', text: `${id} {points}`, fields: [{key: 'points', from: {value: {module: 'score', param: 'score'}}}]},
      {id: 'first', type: 'box', children: []}, {id: 'second', type: 'box', children: []}, ...(more.children ?? []),
    ], ...more.page}}};
}
const wav = (value: number, frames = 480) => bytesToBase64(serializeWav([new Float32Array(frames).fill(value)], 48_000));
const documentOf = (project: unknown, takes: readonly {readonly name: string; readonly wav: string}[] = []) => ({schema: 'webmusic.app-document', version: 1, project, takes});
const loop = (seconds: number) => module('buffer', 'webmusic.buffer', {name: 'loop', seconds});
const samples = (value: number) => { const made = fakeAudioBuffer(1, 480, 48_000); made.getChannelData(0).fill(value); return made as unknown as AudioBuffer; };

/** Bangs a little after its project has started, without waiting for the browser's turn. */
class Echo extends GraphModule {
  static readonly type = 'test.echo';
  readonly outputs = {bang: this.output('bang', 'bang')};
  constructor(options: GraphModuleOptions = {}) { super(Echo.type, options); }
  protected override onActivate(): void { void (async () => { for (let turn = 0; turn < 50; turn++) await undefined; if (!this.disposed) this.outputs.bang.send(bang()); })(); }
  exportOptions() { return {}; }
}
/** Module types of the tests: `test.silent` never says it is ready, `test.broken` fails to be, and `test.sticky` fails to go. */
const extra: readonly ProjectPluginFactory[] = [
  {id: 'test.silent', version: '1.0.0', create: () => new Promise(() => {})},
  {id: 'test.broken', version: '1.0.0', create: async () => { await settled(1); throw new Error('No sounds were found.'); }},
  {id: 'test.sticky', version: '1.0.0', create: ({record}) => ({module: {id: record.id, kind: 'sticky'}, dispose() { throw new Error('It does not let go.'); }})},
  modulePlugin(Echo.type, options => new Echo(options)),
];
async function mount(project: unknown = app('Study'), options: MountAppOptions = {}) {
  const host = document.createElement('div');
  document.body.append(host);
  const context = new FakeAudioContext(), errors: unknown[] = [];
  const handle = mountApp(host, project, {address: false, onError: error => errors.push(error), ...options, component: {audio: new ModuleAudioEnvironment({context: context.native}), extra, ...options.component}});
  handles.push(handle);
  await handle.ready;
  await settled();
  return {host, handle, errors, store: sharedBuffersFor(context.native), title: () => host.querySelector('[data-node="title"]')?.textContent};
}
const points = {module: 'score', param: 'score'};
/** What a promise came to: what it gave, or what it was refused with. */
const outcome = (promise: Promise<unknown>) => promise.then(value => value, (error: unknown) => error);

describe('a document in place of the app that stands (DEC-146)', () => {
  it('leaves the app as it was when it does not read: its music, its values and its takes', async () => {
    const {handle, host, store, title} = await mount();
    handle.act({set: points, to: 7});
    handle.setScene('second');
    store.set('loop', samples(0.25));
    handle.act({session: 'play'});
    await settled();
    const before = await handle.document(), component = handle.component, heading = host.querySelector('h1');
    const page = app('Other').layout.page;
    for (const [wrong, reason] of [
      [{...app('Other'), contexts: []}, /exactly one root context/],
      [{...app('Other'), layout: {modules: [], page: {...page, version: 9}}}, /version 9/],
      [documentOf({...app('Other'), contexts: []}), /exactly one root context/],
      [documentOf({...app('Other'), layout: {modules: [], page: {...page, children: [{id: 'x', type: 'script'}]}}}), /cannot be of the type script/],
      [documentOf(app('Other'), [{name: 'fine', wav: wav(0.5)}, {name: 'noise', wav: 'AAAA'}]), /recording noise/],
      [documentOf(app('Other'), [{name: 'noise', wav: 'A'}]), /recording noise/],
      [{...documentOf(app('Other')), version: 2}, /version 2/],
      [null, /./], ['text', /./], [undefined, /./],
    ] as const) {
      const refused = await outcome(handle.load(wrong));
      expect([handle.component === component, host.querySelector('h1') === heading, title(), handle.scene, handle.component.runtime.session?.snapshot.paused, store.names()])
        .toEqual([true, true, 'Study 7', 'second', false, ['loop']]);
      expect(refused).toBeInstanceOf(AppDocumentError);
      expect((refused as Error).message).toMatch(reason);
    }
    expect((await handle.document()).takes).toEqual(before.takes);
    expect((await handle.document()).project.modules).toEqual(before.project.modules);
  });

  it('brings the app back as it stood when one that reads does not become ready', async () => {
    const {handle, host, store, title} = await mount();
    host.append(document.createElement('footer'));
    handle.act({set: points, to: 7});
    handle.setScene('second');
    store.set('loop', samples(0.25));
    await handle.component.runtime.session!.seek(12);
    const refused = await outcome(handle.load(documentOf(app('Other', {modules: [module('sounds', 'test.broken')]}), [{name: 'other', wav: wav(0.5)}])));
    expect((refused as Error).message).toBe('No sounds were found.');
    expect([title(), handle.scene, handle.component.runtime.session?.position, store.names(), store.get('loop')?.getChannelData(0)[9]]).toEqual(['Study 7', 'second', 12, ['loop'], 0.25]);
    expect([...host.children].map(element => element.localName)).toEqual(['div', 'footer']);
    // It works on, and another document still opens.
    handle.act({step: points, by: 1});
    expect(title()).toBe('Study 8');
    expect((await handle.document()).takes.map(take => take.name)).toEqual(['loop']);
    await expect(handle.load(app('Third'))).resolves.toEqual({status: 'committed'});
    expect([title(), store.names()]).toEqual(['Third 0', []]);
  });

  it('keeps what was made in an app whose project names no layout', async () => {
    const bare: Record<string, unknown> = {...app('Bare')};
    delete bare.layout;
    const {handle, errors} = await mount(bare);
    handle.act({set: points, to: 7});
    // Shown as a column of its components, it is saved with that column as its page.
    expect((await handle.document()).project.layout.page).toEqual({id: 'page', type: 'box', children: []});
    await outcome(handle.load(app('Other', {modules: [module('sounds', 'test.broken')]})));
    expect([handle.read({value: points}), errors]).toEqual([7, [expect.objectContaining({message: 'No sounds were found.'})]]);
  });

  it('reads a project or a document from its JSON text, as a file holds it', async () => {
    const {handle, title} = await mount(JSON.stringify(app('Study')));
    expect(title()).toBe('Study 0');
    expect((await handle.document()).project.id).toBe('Study');
    for (const [text, shown] of [[documentOf(app('Document')), 'Document 0'], [app('Project'), 'Project 0']] as const) {
      expect(await outcome(handle.load(JSON.stringify(text)))).toEqual({status: 'committed'});
      expect(title()).toBe(shown);
    }
    const refused = await outcome(handle.load('{"schema": '));
    expect([refused instanceof AppDocumentError, (refused as Error).message, title()]).toEqual([true, 'It is not an app document: it does not read as JSON.', 'Project 0']);
  });

  it('gives two loads at once one winner, the newer, with its own takes alone', async () => {
    const {handle, host, errors, store, title} = await mount();
    const a = handle.load(documentOf(app('A'), [{name: 'take-a', wav: wav(0.1)}]));
    const b = handle.load(documentOf(app('B'), [{name: 'take-b', wav: wav(0.2)}]));
    // What is asked of the app meanwhile is answered by the one that stands.
    const saved = handle.document();
    expect(await Promise.all([a, b])).toEqual([{status: 'superseded'}, {status: 'committed'}]);
    expect([title(), store.names(), host.querySelectorAll('[data-node="title"]').length, errors]).toEqual(['B 0', ['take-b'], 1, []]);
    expect([(await saved).project.id, (await saved).takes.map(take => take.name)]).toEqual(['B', ['take-b']]);
    // One that is slow to be ready, and one that never is, are both overtaken.
    for (const type of ['test.broken', 'test.silent']) {
      const slow = handle.load(documentOf(app('Slow', {modules: [module('sounds', type)]}), [{name: 'slow', wav: wav(0.3)}]));
      await settled(1);
      const next = handle.load(app('Next'));
      expect(await Promise.all([slow, next])).toEqual([{status: 'superseded'}, {status: 'committed'}]);
      expect([title(), store.names(), errors]).toEqual(['Next 0', [], []]);
    }
    // One that does not read takes nobody's place.
    const good = handle.load(app('Good')), bad = outcome(handle.load({...app('Bad'), contexts: []}));
    expect(await good).toEqual({status: 'committed'});
    expect(await bad).toBeInstanceOf(AppDocumentError);
    expect(title()).toBe('Good 0');
  });

  it('tells a host once of a project that does not become ready, also one that has another place for its component\'s errors', async () => {
    for (const apart of [false, true]) {
      const host = document.body.appendChild(document.createElement('div')), told: string[] = [];
      const handle = mountApp(host, app('Broken', {modules: [module('sounds', 'test.broken')]}), {address: false, onError: error => told.push(`app: ${(error as Error).message}`),
        component: {audio: new ModuleAudioEnvironment({context: new FakeAudioContext().native}), extra, ...(apart ? {onError: (error: unknown) => { told.push(`component: ${(error as Error).message}`); }} : {})}});
      handles.push(handle);
      await outcome(handle.ready);
      await settled();
      expect(told).toEqual([...(apart ? ['component: No sounds were found.'] : []), 'app: No sounds were found.']);
    }
  });

  it('ends a load when the app is destroyed, and writes nothing afterwards', async () => {
    const {handle, host, errors, store} = await mount();
    store.set('loop', samples(0.25));
    const loading = handle.load(documentOf(app('A', {modules: [module('sounds', 'test.silent')]}), [{name: 'late', wav: wav(0.1)}]));
    const early = outcome(handle.document());
    handle.destroy();
    expect(await loading).toEqual({status: 'superseded'});
    expect(((await early) as Error).message).toBe('The app is destroyed.');
    await settled();
    expect([host.innerHTML, store.names(), errors]).toEqual(['', ['loop'], []]);
    await expect(handle.load(app('B'))).rejects.toThrow('The app is destroyed.');
    // Its own audio goes with it: nothing asks for it again.
    const own = document.body.appendChild(document.createElement('div'));
    vi.stubGlobal('AudioContext', FakeAudioContext);
    try {
      const other = mountApp(own, app('Own'), {onError: error => errors.push(error)});
      await other.ready;
      const work = other.load(documentOf(app('A'), [{name: 'late', wav: wav(0.1)}]));
      other.destroy();
      expect([await work, errors]).toEqual([{status: 'superseded'}, []]);
    } finally { vi.unstubAllGlobals(); }
  });

  it('puts a take into its buffer before anything in the document acts', async () => {
    const {handle, store} = await mount();
    const project = app('Loop', {
      modules: [module('buffer', 'webmusic.buffer', {name: 'loop', seconds: 2}), module('go', 'webmusic.load-bang')],
      connections: [cord('ask', ['go', 'bang'], ['buffer', 'control'])],
      children: [{id: 'length', type: 'text', as: 'p', text: '{seconds}', fields: [{key: 'seconds', from: {event: {module: 'buffer', port: 'info', index: 1}}, format: {decimals: 2}}]}],
    });
    await handle.load(documentOf(project, [{name: 'loop', wav: wav(0.5, 24_000)}]));
    expect([store.get('loop')!.duration, handle.read({event: {module: 'buffer', port: 'info', index: 1}})]).toEqual([0.5, 0.5]);
    expect(document.querySelector('[data-node="length"]')!.textContent).toBe('0.50');
    // Loaded once, it is that document's: written over, it is saved as it is now.
    store.set('loop', samples(0.75));
    expect((await handle.document()).takes).toEqual([{name: 'loop', wav: expect.stringMatching(/^UklGR/)}]);
    expect(store.get('loop')!.getChannelData(0)[9]).toBe(0.75);
  });

  it('gives a host its own samples back when a document that wrote over them, or declared a buffer of their name, goes', async () => {
    const context = new FakeAudioContext(), store = sharedBuffersFor(context.native);
    const drums = () => store.get('drums')?.getChannelData(0)[9] ?? 'nothing';
    store.set('drums', samples(0.1));
    const {handle} = await mount(app('Study'), {component: {audio: new ModuleAudioEnvironment({context: context.native})}});
    const declares = (id: string) => app(id, {modules: [module('buffer', 'webmusic.buffer', {name: 'drums', seconds: 1})]});
    for (const [document, during] of [[documentOf(app('A'), [{name: 'drums', wav: wav(0.5)}]), 0.5], [declares('B'), 0], [documentOf(declares('C'), [{name: 'drums', wav: wav(0.5)}]), 0.5]] as const) {
      await handle.load(document);
      expect(drums()).toBeCloseTo(during, 3);
      await handle.load(app('Between'));
      expect(drums()).toBeCloseTo(0.1, 6);
    }
    // The same when the app goes: what its project declared goes with it, and a take written over a buffer nobody declares stays.
    await handle.load(declares('Last'));
    store.set('take', samples(0.7));
    handle.destroy();
    expect([drums(), store.names()]).toEqual([expect.closeTo(0.1, 6), ['drums', 'take']]);
  });

  it('keeps the takes of a document that is opened while another, which declares their buffer, still loads', async () => {
    const {handle, store} = await mount();
    for (const modules of [[], [loop(1)], [loop(2)]]) {
      // Its buffer is there, and the module after it is still being made.
      const slow = handle.load(app('Slow', {modules: [loop(1), module('sounds', 'test.silent')]}));
      await settled(1);
      expect(store.get('loop')?.duration).toBe(1);
      const next = handle.load(documentOf(app('Next', {modules}), [{name: 'loop', wav: wav(0.5)}]));
      expect(await Promise.all([slow, next])).toEqual([{status: 'superseded'}, {status: 'committed'}]);
      expect([store.get('loop')?.getChannelData(0)[9], (await handle.document()).takes.map(take => take.name)]).toEqual([expect.closeTo(0.5, 3), ['loop']]);
    }
  });

  it('opens a document with its own takes alone, however far the one before it has come', async () => {
    for (const ready of [false, true]) for (const own of [0, 0.25]) for (let turn = 0; turn < 16; turn++) {
      const context = new FakeAudioContext(), store = sharedBuffersFor(context.native);
      const handle = mountApp(document.createElement('div'), app('First'), {address: false, component: {audio: new ModuleAudioEnvironment({context: context.native}), extra}});
      if (ready) await handle.ready;
      const before = handle.load(documentOf(app('Before', {modules: [loop(1), module('sounds', 'test.silent')]}), [{name: 'loop', wav: wav(0.5)}]));
      for (let passed = 0; passed < turn; passed++) await undefined;
      await handle.load(documentOf(app('Next', {modules: [loop(1)]}), own ? [{name: 'loop', wav: wav(own)}] : []));
      expect(await before).toEqual({status: 'superseded'});
      expect([ready, turn, store.get('loop')?.getChannelData(0)[9]]).toEqual([ready, turn, expect.closeTo(own, 3)]);
      handle.destroy();
      expect(store.names()).toEqual([]);
    }
  });

  it.each(['does not become ready', 'is overtaken', 'is closed as it loads'])('gives a host its own samples back when a document that declares a buffer of their name, or has a take of it, %s', async how => {
    for (const [declares, takes] of [[true, []], [true, [{name: 'drums', wav: wav(0.5)}]], [false, [{name: 'drums', wav: wav(0.5)}]]] as const) {
      const context = new FakeAudioContext(), store = sharedBuffersFor(context.native), own = samples(0.1);
      store.set('drums', own);
      const {handle} = await mount(app('Study'), {component: {audio: new ModuleAudioEnvironment({context: context.native})}});
      const buffer = declares ? [module('buffer', 'webmusic.buffer', {name: 'drums', seconds: 1})] : [];
      const loading = outcome(handle.load(documentOf(app('Slow', {modules: [...buffer, module('sounds', how === 'does not become ready' ? 'test.broken' : 'test.silent')]}), takes)));
      if (how !== 'does not become ready') await settled(1);
      if (how === 'is overtaken') await handle.load(app('Next'));
      if (how === 'is closed as it loads') handle.destroy();
      await loading;
      expect([store.names(), store.get('drums') === own]).toEqual([['drums'], true]);
      if (how !== 'is closed as it loads') {
        expect((await handle.document()).takes).toEqual([]);
        // What is written over them now is a take of the document that stands, and goes with it.
        store.set('drums', samples(0.9));
        await handle.load(app('Last'));
      }
      handle.destroy();
      expect([store.names(), store.get('drums') === own]).toEqual([['drums'], true]);
    }
  });

  it('leaves another app or component in its audio environment the buffer that one declares, and the host its own once all have gone', async () => {
    const study = (id: string, seconds?: number) => app(id, {modules: seconds ? [loop(seconds)] : []});
    for (const own of [undefined, samples(0.1)]) for (const seconds of [undefined, 1, 2]) for (const how of ['the app is closed', 'the app opens another document', 'the app is closed beside a component']) {
      const context = new FakeAudioContext(), store = sharedBuffersFor(context.native), audio = new ModuleAudioEnvironment({context: context.native});
      if (own) store.set('loop', own);
      const component = async (length: number) => { const made = mountComponent(document.createElement('div'), study('Component', length), {audio}); await made.ready; return made; };
      let other: {destroy(): void} | undefined = how.endsWith('component') ? await component(1) : undefined;
      const first = other ? undefined : (await mount(study('First', 1), {component: {audio}})).handle;
      const {handle} = await mount(study('App', seconds), {component: {audio}});
      // The other one declares its buffer anew while the app stands.
      if (first) await first.load(study('Longer', 4)); else { other!.destroy(); other = await component(4); }
      if (how === 'the app opens another document') await handle.load(study('Another')); else handle.destroy();
      expect([how, seconds, store.get('loop')?.duration]).toEqual([how, seconds, 4]);
      (first ?? other)!.destroy(); handle.destroy();
      expect(store.get('loop')).toBe(own);
    }
  });

  it('leaves what is recorded in the buffer of another app or component to that one when the app opens a document', async () => {
    const study = (id: string, seconds?: number) => app(id, {modules: seconds ? [loop(seconds)] : []});
    for (const own of [undefined, samples(0.1)]) for (const beside of ['an app', 'a component'] as const) for (const before of [true, false]) {
      const context = new FakeAudioContext(), store = sharedBuffersFor(context.native), audio = new ModuleAudioEnvironment({context: context.native});
      if (own) store.set('loop', own);
      const others = async () => {
        if (beside === 'an app') return (await mount(study('Beside', 1), {component: {audio}})).handle;
        const made = mountComponent(document.createElement('div'), study('Beside', 1), {audio});
        await made.ready;
        return made;
      };
      let other = before ? await others() : undefined;
      const {handle} = await mount(study('App'), {component: {audio}});
      other ??= await others();
      const first = samples(0.5), second = samples(0.25);
      store.set('loop', first);
      await handle.load(study('Another'));
      expect([beside, before, store.get('loop') === first]).toEqual([beside, before, true]);
      // A document that brings a take of that name lends it to the other one, until something is recorded there again.
      store.set('loop', first);
      const saved = await handle.document();
      expect(saved.takes.map(take => take.name)).toEqual(['loop']);
      await handle.load(saved);
      store.set('loop', second);
      await handle.load(study('Last'));
      expect([beside, before, store.get('loop') === second]).toEqual([beside, before, true]);
      other.destroy(); handle.destroy();
      expect(store.get('loop')).toBe(own);
    }
  });

  it('asks for no document what a project sends as it starts, which the one it opened would ask for again', async () => {
    const asking = (action: string, type = 'webmusic.load-bang', more: readonly object[] = []) => app('Study', {modules: [module('go', type), ...more],
      page: {interactions: [{id: 'again', on: {event: {module: 'go', port: 'bang'}}, do: [{step: points, by: 1}, {document: action}]}, {id: 'press', on: {press: 'title'}, do: [{document: action}]}]}});
    for (const action of ['new', 'open', 'save', 'export-audio']) {
      const asked: string[] = [];
      const {handle, errors, title} = await mount(asking(action), {document: name => { asked.push(name); }});
      // Its other actions are done, and a host is told of the one that is not.
      expect([asked, title(), errors.map(String)]).toEqual([[], 'Study 1', [expect.stringMatching(/^Error: The interaction again asks for a document as the project starts/)]]);
      // What it sends later is answered.
      handle.act({send: {module: 'go', port: 'trigger', text: 'bang'}});
      await settled();
      expect([asked, title(), errors.length]).toEqual([[action], 'Study 2', 1]);
      // A person's press is, too, also while the project is being made ready.
      const host = document.body.appendChild(document.createElement('div')), early: string[] = [];
      handles.push(mountApp(host, asking(action, 'webmusic.load-bang', [module('sounds', 'test.silent')]), {address: false, document: name => { early.push(name); },
        component: {audio: new ModuleAudioEnvironment({context: new FakeAudioContext().native}), extra}}));
      host.querySelector('[data-node="title"]')!.dispatchEvent(new PointerEvent('pointerdown', {button: 0, pointerId: 1, bubbles: true}));
      expect(early).toEqual([action]);
    }
  });

  it('answers what was asked of an app before another document took its place by the app it was asked of', async () => {
    const {handle, store} = await mount();
    for (const [next, was, takes] of [['Next', 'Study', ['loop']], ['Last', 'Next', []]] as const) {
      if (takes.length) store.set('loop', samples(0.25));
      const kept = handle.document(), saved = handle.save();
      expect(await handle.load(app(next))).toEqual({status: 'committed'});
      expect([(await kept).project.id, (await kept).takes.map(take => take.name), (await saved).id]).toEqual([was, takes, was]);
    }
  });

  it('does what stands after a document action once that has come about, to the document it opened, and not after one that fails or is cancelled', async () => {
    const list = app('Study', {page: {interactions: [
      {id: 'over', on: {press: 'title'}, do: [{document: 'save'}, {document: 'new'}, {set: points, to: 1}]},
      {id: 'other', on: {press: 'first'}, do: [{document: 'open'}, {scene: 'second'}]},
    ]}});
    let room = false;
    const kept: AppDocument[] = [], choice: {document?: AppDocument} = {};
    const {handle, errors, title} = await mount(list, {store: {open: async () => choice.document, save: async document => {
      await settled(1);
      if (!room) throw new Error('The storage is full.');
      kept.push(document);
    }}});
    const after = async (node: string) => { handle.press(node); await settled(8); return [title(), handle.scene]; };
    handle.act({set: points, to: 7});
    // What was not kept is not let go.
    expect(await after('title')).toEqual(['Study 7', 'first']);
    expect(errors.map(error => (error as Error).message)).toEqual([expect.stringMatching(/cannot be saved.* The storage is full/)]);
    room = true;
    expect(await after('title')).toEqual(['Study 1', 'first']);
    // A choice that is cancelled changes nothing, and what was kept is what stood.
    expect(await after('first')).toEqual(['Study 1', 'first']);
    choice.document = kept[0];
    expect(await after('first')).toEqual(['Study 7', 'second']);
    // What a host mounts while the list waits, the list is not for.
    handle.press('title');
    await handle.load(app('Other'));
    await settled(8);
    expect([title(), kept.length, errors.length]).toEqual(['Other 0', 2, 1]);
  });

  it('waits for what a host that does the documents itself promises, and leaves out what follows one it refuses', async () => {
    const done: string[] = [], project = app('Study', {page: {interactions: [{id: 'over', on: {press: 'title'}, do: [{document: 'save'}, {document: 'export-audio'}, {set: points, to: 3}]}]}});
    let refuses = false;
    const {handle, errors, title} = await mount(project, {document: async name => {
      done.push(`${name} begins`);
      await settled(1);
      if (refuses) throw new Error('Not now.');
      done.push(`${name} ends`);
    }});
    handle.press('title');
    expect([done, title()]).toEqual([['save begins'], 'Study 0']);
    await settled(4);
    expect([done.splice(0), title()]).toEqual([['save begins', 'save ends', 'export-audio begins', 'export-audio ends'], 'Study 3']);
    refuses = true;
    handle.press('title');
    await settled(4);
    expect([done, errors.map(String)]).toEqual([['save begins'], ['Error: Not now.']]);
  });

  it('says nothing more of what a person asked for once the app has ended', async () => {
    let fail!: (reason: Error) => void;
    const {handle, errors} = await mount(app('Study'), {store: {save: async () => {}, open: () => new Promise((_, reject) => { fail = reject; })}});
    handle.act({document: 'open'});
    handle.act({document: 'save'});
    handle.destroy();
    fail(new Error('holiday.jpg cannot be opened.'));
    await settled();
    expect(errors).toEqual([]);
  });

  it('leaves the browser its turn before a document that an event asks for', async () => {
    // Each document it starts anew asks for the next one a moment after it has started.
    const project = app('Study', {modules: [module('go', 'test.echo')], page: {interactions: [{id: 'again', on: {event: {module: 'go', port: 'bang'}}, do: [{document: 'new'}]}]}});
    let started = 0;
    const {handle} = await mount(project, {document: (_, running) => { if (++started < 40) void running.load(project); }});
    const seen = started;
    await settled(1);
    expect([seen < 10, started - seen < 5]).toEqual([true, true]);
    handle.destroy();
  });
});

describe('a host that is told what went wrong', () => {
  const lost = (id: string) => app(id, {page: {css: '.a & { color: red }'}}), unread = (id: string) => app(id, {page: {children: [{id: 'a', type: 'song'}]}});
  const options = (onError: (error: unknown) => void): MountAppOptions => ({address: false, onError, component: {audio: new ModuleAudioEnvironment({context: new FakeAudioContext().native}), extra}});
  const place = () => document.body.appendChild(document.createElement('div'));
  const shown = (host: HTMLElement) => [...host.querySelectorAll('h1')].map(element => element.textContent);

  it('hears what a page lost once it has the app, and may end it there and then', async () => {
    for (const project of [lost('Study'), unread('Study')]) {
      const host = place(), told: string[] = [];
      const handle: AppHandle = mountApp(host, project, options(error => { told.push((error as Error).message); handle.destroy(); }));
      handles.push(handle);
      expect(told).toEqual([]);
      await settled();
      expect([told, host.innerHTML]).toEqual([[expect.stringMatching(/was left out|does not read/)], '']);
      // Of an app that has gone by then nothing is said.
      const quiet: unknown[] = [];
      mountApp(host, project, options(error => quiet.push(error))).destroy();
      await settled();
      expect([quiet, host.innerHTML]).toEqual([[], '']);
    }
  });

  it('may end the app, or open another document, as it hears of one that takes its place', async () => {
    let handle: AppHandle, other: Promise<unknown> | undefined;
    const ended = place();
    handles.push(handle = mountApp(ended, app('Study'), options(() => handle.destroy())));
    await handle.ready;
    expect([await handle.load(lost('Next')), ended.innerHTML]).toEqual([{status: 'superseded'}, '']);
    const replaced = place();
    handles.push(handle = mountApp(replaced, app('Study'), options(() => { other ??= handle.load(app('Fallback')); })));
    await handle.ready;
    expect([await handle.load(lost('Next')), await other, shown(replaced), (await handle.document()).project.id]).toEqual([{status: 'superseded'}, {status: 'committed'}, ['Fallback 0'], 'Fallback']);
    handle.destroy();
    expect(replaced.innerHTML).toBe('');
  });

  it('leaves no page behind, whatever it does in the middle of a change of documents', async () => {
    const ends = (handle: AppHandle) => handle.destroy(), opens = (handle: AppHandle) => { void handle.load(app('Fallback')); };
    // One document fails to let go, before the next stands; the other is made with a module of the host's own.
    for (const [from, to] of [['test.sticky', 'webmusic.toggle'], ['webmusic.toggle', 'test.own']] as const) for (const [act, left] of [[ends, []], [opens, ['Fallback 0']]] as const) {
      const host = place();
      let acted = false;
      const once = () => { if (!acted) { acted = true; act(handle); } };
      const own: ProjectPluginFactory = {id: 'test.own', version: '1.0.0', create: ({record}) => { once(); return {module: {id: record.id, kind: 'own'}, dispose() {}}; }};
      const {component, ...more} = options(() => {});
      const handle: AppHandle = mountApp(host, app('Study', {modules: [module('part', from)]}), {...more, component: {...component, extra: [...extra, own], onError: once}});
      handles.push(handle);
      await handle.ready;
      expect([await handle.load(app('Next', {modules: [module('part', to)]})), acted]).toEqual([{status: 'superseded'}, true]);
      await settled();
      expect([shown(host), host.childElementCount]).toEqual([left, left.length]);
      handle.destroy();
      expect(host.innerHTML).toBe('');
    }
  });
});

describe('an app whose page does not read, or that has none (DEC-092)', () => {
  const column = (project: object, page?: object) => ({...project, layout: {modules: [], ...(page ? {page} : {})}});
  // Names no node of a page could have, or could have twice.
  const ids = ['left.hand', 'left-hand', '1', 'a'.repeat(256)], parts = ids.map(id => module(id, 'webmusic.surface.keys'));

  it('is saved as it is shown, so that what was made in it opens again, and starts anew as it was given', async () => {
    for (const page of [undefined, {id: 'page', type: 'box', version: 2, children: [{id: 'x', type: 'song'}]}]) {
      const {handle, host, errors} = await mount(column(app('Study', {modules: parts}), page));
      const places = () => [...host.querySelectorAll('[data-node="page"] > [data-node^="c-"]')].map(element => [element.getAttribute('data-wm-component'), element.childElementCount > 0]);
      const each = ids.map(id => [id, true]);
      expect([places(), errors.length]).toEqual([each, page ? 1 : 0]);
      handle.act({set: points, to: 7});
      const saved = JSON.stringify(await handle.document());
      handle.act({document: 'new'});
      await settled(5);
      // It is told of the page again, and of nothing else.
      expect([handle.read({value: points}), places(), errors.map(String)]).toEqual([0, each, page ? Array(2).fill(expect.stringMatching(/page does not read/)) : []]);
      expect(await outcome(handle.load(saved))).toEqual({status: 'committed'});
      expect([handle.read({value: points}), places(), errors.length]).toEqual([7, each, page ? 2 : 0]);
      // A project that is opened must read whole all the same.
      if (page) expect(await outcome(handle.load(column(app('Other'), page)))).toBeInstanceOf(AppDocumentError);
      handle.destroy();
    }
  });
});

describe('an export and the app it plays', () => {
  it.each(['another document', 'destroy()'])('keeps what was played until the app went, for %s', async how => {
    const context = new FakeAudioContext(), browser = context as unknown as Record<string, unknown>;
    browser.createScriptProcessor = () => Object.assign(context.createGain(), {onaudioprocess: null});
    browser.createChannelSplitter = browser.createChannelMerger = () => context.createGain();
    const {handle} = await mount(app('Study'), {component: {audio: new ModuleAudioEnvironment({context: context.native})}});
    const exported = outcome(handle.exportAudio({seconds: 60}));
    await vi.waitFor(() => expect(handle.component.runtime.session!.snapshot.paused).toBe(false));
    if (how === 'destroy()') handle.destroy(); else await handle.load(app('Next'));
    expect(new TextDecoder().decode(new Uint8Array(await exported as ArrayBuffer, 0, 4))).toBe('RIFF');
    // The next one is not told that one is under way.
    if (how !== 'destroy()') {
      const next = outcome(handle.exportAudio({seconds: 60}));
      await vi.waitFor(() => expect(handle.component.runtime.session!.snapshot.paused).toBe(false));
      handle.destroy();
      expect(await next).toBeInstanceOf(ArrayBuffer);
    }
  });

  it('is offered under the name of the app it played, when another document ends it', async () => {
    const context = new FakeAudioContext(), browser = context as unknown as Record<string, unknown>, offered: string[] = [];
    browser.createScriptProcessor = () => Object.assign(context.createGain(), {onaudioprocess: null});
    browser.createChannelSplitter = browser.createChannelMerger = () => context.createGain();
    vi.stubGlobal('URL', Object.assign(URL, {createObjectURL: () => 'blob:recording', revokeObjectURL() {}}));
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) { offered.push(this.download); });
    try {
      const {handle, title} = await mount(app('Étude 1/2'), {component: {audio: new ModuleAudioEnvironment({context: context.native})}});
      handle.act({document: 'export-audio'});
      await vi.waitFor(() => expect(handle.component.runtime.session!.snapshot.paused).toBe(false));
      await handle.load(app('Next'));
      await vi.waitFor(() => expect(offered).toEqual(['Étude 1-2.wav']));
      expect(title()).toBe('Next 0');
    } finally { click.mockRestore(); vi.unstubAllGlobals(); }
  });

  it('asks for sound in the press itself, also while an app still loads, and plays the document that stands once it may sound', async () => {
    const context = new FakeAudioContext(), browser = context as unknown as Record<string, unknown>, offered: string[] = [];
    browser.createScriptProcessor = () => Object.assign(context.createGain(), {onaudioprocess: null});
    browser.createChannelSplitter = browser.createChannelMerger = () => context.createGain();
    context.state = 'suspended';
    context.resume.mockImplementation(() => new Promise<void>(() => {}));
    vi.stubGlobal('URL', Object.assign(URL, {createObjectURL: () => 'blob:recording', revokeObjectURL() {}}));
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) { offered.push(this.download); });
    try {
      const handle = mountApp(document.body.appendChild(document.createElement('div')), app('Study'), {address: false, component: {audio: new ModuleAudioEnvironment({context: context.native}), extra}});
      handles.push(handle);
      handle.act({document: 'export-audio'});
      expect([context.resume.mock.calls.length, handle.component.runtime.session]).toEqual([1, undefined]);
      await handle.ready;
      await settled();
      expect(handle.component.runtime.session!.snapshot).toMatchObject({paused: true, waiting: false});
      await handle.load(app('Next'));
      context.state = 'running';
      context.dispatchEvent(new Event('statechange'));
      await vi.waitFor(() => expect(handle.component.runtime.session!.snapshot.paused).toBe(false));
      await handle.load(app('Last'));
      await vi.waitFor(() => expect(offered).toEqual(['Next.wav']));
    } finally { click.mockRestore(); vi.unstubAllGlobals(); }
  });
});

describe('a press on Play while a document loads', () => {
  it('starts the document it was made in, and no other that takes its place', async () => {
    const handle = mountApp(document.body.appendChild(document.createElement('div')), app('Slow', {modules: [module('slow', 'test.silent')]}), {address: false, component: {audio: new ModuleAudioEnvironment({context: new FakeAudioContext().native}), extra}});
    handles.push(handle);
    const playing = () => handle.read({session: 'playing'});
    handle.act({session: 'play'});
    await settled();
    expect([playing(), handle.component.runtime.session]).toEqual([1, undefined]);
    await handle.load(app('Next'));
    await settled();
    expect([playing(), handle.component.runtime.session!.snapshot.paused]).toEqual([0, true]);
    handle.act({session: 'play'});
    await settled();
    expect([playing(), handle.component.runtime.session!.snapshot.paused]).toEqual([1, false]);
  });
});

describe('the host and the markup in it (DEC-142)', () => {
  const written = (project: ReturnType<typeof app>) => `<!-- ours -->\n${appPageMarkup(parseAppPage(project.layout.page))}\n<footer>Ours</footer>`;

  it('is left as it was found by an app that cannot be mounted', async () => {
    const host = document.body.appendChild(document.createElement('div'));
    const broken = {...app('Broken'), contexts: []};
    for (const html of ['', '<p>Loading</p>', written(app('Broken')), written(app('Study'))]) {
      host.innerHTML = html;
      const before = host.innerHTML;
      expect(() => mountApp(host, broken, {component: {audio: new ModuleAudioEnvironment({context: new FakeAudioContext().native})}})).toThrow(/exactly one root context/);
      expect(host.innerHTML).toBe(before);
    }
    // So the next one shows its own page there.
    host.replaceChildren();
    const handle = mountApp(host, app('Study'), {component: {audio: new ModuleAudioEnvironment({context: new FakeAudioContext().native})}});
    handles.push(handle);
    await handle.ready;
    expect([...host.querySelectorAll('h1')].map(element => element.textContent)).toEqual(['Study 0']);
    handle.destroy();
    expect(host.innerHTML).toBe('');
  });

  it('shows the page of a document opened in a page that was exported, not the page it was written with', async () => {
    const first = app('Study', {children: [{id: 'note', type: 'text', as: 'p', text: 'Slowly', style: {'font-size': '40px'}, class: 'big'}, {id: 'only', type: 'text', as: 'p', text: 'Only here'}, {id: 'part', type: 'component', module: 'score'}]});
    const second = app('Other', {children: [{id: 'part', type: 'component', module: 'score', fit: 'fill'}, {id: 'note', type: 'text', as: 'h2', text: 'Quickly', style: {'font-size': '12px'}}]});
    const host = document.body.appendChild(document.createElement('div'));
    host.innerHTML = written(first);
    const found = host.innerHTML, heading = host.querySelector('h1');
    const handle = mountApp(host, first, {component: {audio: new ModuleAudioEnvironment({context: new FakeAudioContext().native})}});
    handles.push(handle);
    await handle.ready;
    // The markup of this very page is adopted where it stands.
    expect([host.querySelector('h1') === heading, heading!.textContent]).toEqual([true, 'Study 0']);
    await handle.load(documentOf(second));
    const root = host.querySelector('[data-wm-app]')!, note = host.querySelector<HTMLElement>('[data-node="note"]')!;
    expect([...root.querySelectorAll('[data-node]')].map(element => element.getAttribute('data-node'))).toEqual(['page', 'title', 'first', 'second', 'part', 'note']);
    expect([host.querySelector('h1')!.textContent, note.localName, note.textContent, note.style.fontSize, note.className, host.querySelector('[data-node="part"]')!.getAttribute('data-fit')])
      .toEqual(['Other 0', 'h2', 'Quickly', '12px', '', 'fill']);
    expect([...host.children].map(element => element.localName)).toEqual(['div', 'footer']);
    // The first page again is made again too, and what the export wrote is there once the app has gone.
    await handle.load(first);
    expect([host.querySelector('h1')!.textContent, host.querySelector('[data-node="only"]')!.textContent]).toEqual(['Study 0', 'Only here']);
    handle.destroy();
    expect(host.innerHTML).toBe(found);
  });

  it('adopts the markup of the page it mounts and of no other', async () => {
    const host = document.body.appendChild(document.createElement('div'));
    host.innerHTML = written(app('Study'));
    const found = host.innerHTML;
    for (const project of [app('Other'), app('Study', {children: [{id: 'more', type: 'text', as: 'p', text: 'More'}]}), {...app('Study'), layout: {modules: []}}]) {
      const handle = mountApp(host, project, {component: {audio: new ModuleAudioEnvironment({context: new FakeAudioContext().native})}});
      handles.push(handle);
      await handle.ready;
      expect(host.querySelectorAll('[data-wm-app]')).toHaveLength(1);
      expect([...host.querySelectorAll('h1')].map(element => element.textContent)).toEqual('page' in project.layout ? [`${project.id} 0`] : []);
      expect(host.lastElementChild!.localName).toBe('footer');
      handle.destroy();
      expect(host.innerHTML).toBe(found);
    }
  });

  it('gives each of two apps in one host a page of its own', async () => {
    const host = document.body.appendChild(document.createElement('div'));
    const [one, two] = ['One', 'Two'].map(id => mountApp(host, app(id), {component: {audio: new ModuleAudioEnvironment({context: new FakeAudioContext().native})}})) as [AppHandle, AppHandle];
    handles.push(one, two);
    await Promise.all([one.ready, two.ready]);
    const titles = () => [...host.querySelectorAll('h1')].map(element => element.textContent);
    expect(titles()).toEqual(['One 0', 'Two 0']);
    // Another document stands where the app before it stood.
    await one.load(app('Three'));
    expect(titles()).toEqual(['Three 0', 'Two 0']);
    two.destroy();
    expect(titles()).toEqual(['Three 0']);
  });
});
