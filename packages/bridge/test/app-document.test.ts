// @vitest-environment jsdom
// An app keeps a document (DEC-146, APPS-A13): what its user made — values,
// and takes recorded into named buffers — is saved, opened in place and
// started anew from the page's own actions through a store, and the app's
// output is exported as WAV bytes of what it played.
import {afterEach, describe, expect, it, vi} from 'vitest';
import {ModuleAudioEnvironment, PublishedParameter, parseModuleProject, type ModuleProject} from '@webmusic/kernel/module';
import {SessionControl} from '@webmusic/kernel/message';
import {parseWav} from '@webmusic/audio/io';
import {sharedBuffersFor} from '@webmusic/audio/play/headless';
import {BROWSER_DOCUMENT_LIMIT, browserDocumentStore, mountApp, parseAppDocument, type AppHandle, AppDocumentError, fileDocumentStore} from '../src/app';
import {mountComponent} from '../src/component/element';
import {FakeAudioContext, fakeAudioBuffer} from '../../../test/web-audio';

const handles: AppHandle[] = [];
afterEach(() => { for (const handle of handles.splice(0)) handle.destroy(); document.body.replaceChildren(); history.replaceState(null, '', '#'); });
const settled = async (times = 3) => { for (let index = 0; index < times; index++) await new Promise(resolve => setTimeout(resolve, 0)); };

/** An app with one value of its own, the Session's control, and keys for the document. */
function app(): ModuleProject {
  return parseModuleProject({schema: 'webmusic.module-project', version: 1, id: 'workstation', contexts: [{id: 'root'}],
    modules: [
      {id: 'score', contextId: 'root', plugin: {id: PublishedParameter.type, version: '1.0.0'}, config: {name: 'score', type: 'integer', min: 0, max: 10}},
      {id: 'session', contextId: 'root', plugin: {id: SessionControl.type, version: '1.0.0'}, config: {}},
    ],
    layout: {modules: [], page: {id: 'page', type: 'box', version: 2, children: [
      {id: 'title', type: 'text', as: 'h1', text: 'Score {points}', fields: [{key: 'points', from: {value: {module: 'score', param: 'score'}}}]},
    ], interactions: [
      {id: 'add', on: {key: 'KeyA'}, do: [{step: {module: 'score', param: 'score'}, by: 1}]},
      {id: 'save', on: {key: 'KeyS'}, do: [{document: 'save'}]},
      {id: 'open', on: {key: 'KeyO'}, do: [{document: 'open'}]},
      {id: 'new', on: {key: 'KeyN'}, do: [{document: 'new'}]},
    ]}}});
}
function memory() {
  const items = new Map<string, string>();
  return {getItem: (key: string) => items.get(key) ?? null, setItem: (key: string, value: string) => { items.set(key, value); }, items};
}
async function mount(options: Parameters<typeof mountApp>[2] = {}) {
  const host = document.createElement('div');
  document.body.append(host);
  const context = new FakeAudioContext();
  const handle = mountApp(host, app(), {...options, component: {audio: new ModuleAudioEnvironment({context: context.native}), ...options.component}});
  handles.push(handle);
  await handle.ready;
  await settled();
  return {host, handle, context};
}
const key = (code: string) => document.dispatchEvent(new KeyboardEvent('keydown', {code, key: code.slice(3).toLowerCase(), bubbles: true}));
const title = (host: HTMLElement) => host.querySelector('[data-node="title"]')!.textContent;

describe('an app\'s document (DEC-146, APPS-A13)', () => {
  it('holds the values its user set and the takes recorded into named buffers, and is mounted again in place', async () => {
    const {host, handle, context} = await mount();
    key('KeyA'); key('KeyA');
    expect(title(host)).toBe('Score 2');
    // A take: a named buffer written after nothing made it.
    const take = fakeAudioBuffer(1, 480, 48_000);
    take.getChannelData(0).fill(0.25);
    sharedBuffersFor(context.native).set('take', take as unknown as AudioBuffer);
    const saved = await handle.document();
    expect(saved.project.modules.find(module => module.id === 'score')!.params).toEqual({score: 2});
    expect(saved.takes.map(item => item.name)).toEqual(['take']);
    // A document read back from its text is the same document.
    expect(parseAppDocument(JSON.stringify(saved))).toEqual(saved);

    // Another visit: the app starts from its project, then the document is opened in place.
    const other = await mount();
    expect(title(other.host)).toBe('Score 0');
    await other.handle.load(saved);
    await settled();
    expect(title(other.host)).toBe('Score 2');
    const restored = sharedBuffersFor(other.context.native).get('take')!;
    expect(restored.length).toBe(480);
    expect(restored.getChannelData(0)[100]).toBeCloseTo(0.25, 3);
    await expect(other.handle.load({schema: 'webmusic.app-document', version: 1, project: {}})).rejects.toThrow();
    expect(title(other.host)).toBe('Score 2');
  });

  it('saves, opens and starts anew from the page\'s own actions through a store', async () => {
    const storage = memory();
    const {host} = await mount({store: browserDocumentStore('workstation', storage)});
    key('KeyA'); key('KeyA'); key('KeyA');
    key('KeyS');
    await settled();
    expect(parseAppDocument(storage.items.get('workstation')!).project.modules.find(module => module.id === 'score')!.params).toEqual({score: 3});
    key('KeyN');
    await settled(5);
    expect(title(host)).toBe('Score 0');
    key('KeyO');
    await settled(5);
    expect(title(host)).toBe('Score 3');
    // A document too large for the browser's storage is refused with what to do instead.
    const big = {...parseAppDocument(storage.items.get('workstation')!), takes: [{name: 'long', wav: 'A'.repeat(BROWSER_DOCUMENT_LIMIT)}]};
    await expect(browserDocumentStore('big', memory()).save(big, 'big')).rejects.toThrow(/keep it as a file/);
    expect(() => parseAppDocument({schema: 'webmusic.app-document', version: 2, project: app()})).toThrow(/version 2/);
    for (const name of ['', ' \n', 7, undefined]) expect(() => parseAppDocument({schema: 'webmusic.app-document', version: 1, project: app(), takes: [{name, wav: ''}]})).toThrow(/buffer name/);
    // A place that holds nothing, which only a list made in code has.
    expect(() => parseAppDocument({schema: 'webmusic.app-document', version: 1, project: app(), takes: new Array(1)})).toThrow(/buffer name/);
  });

  it('opens a document paused, also one saved while the music played', async () => {
    const {handle} = await mount();
    key('KeyA');
    handle.act({session: 'play'});
    await settled();
    expect(handle.component.runtime.session!.snapshot.paused).toBe(false);
    const saved = await handle.document();
    const session = (project: ModuleProject) => project.modules.find(module => module.id === 'session')!;
    // The tempo and the rate are its user's; whether it played is not the document's.
    expect(session(saved.project).params).toEqual({tempo: 120, rate: 1});
    // A document kept by an earlier version names it.
    const older = {...saved, project: {...saved.project, modules: saved.project.modules.map(module => module.id === 'session' ? {...module, params: {...module.params, playing: 1}} : module)}};
    for (const document of [saved, older]) {
      const other = await mount();
      await other.handle.load(document);
      await settled();
      expect([title(other.host), other.handle.component.runtime.session!.snapshot.paused, other.handle.read({session: 'playing'})]).toEqual(['Score 1', true, 0]);
      const placed = mountComponent(globalThis.document.body.appendChild(globalThis.document.createElement('div')), document.project, {audio: new ModuleAudioEnvironment({context: new FakeAudioContext().native})});
      await placed.ready;
      await settled();
      expect(placed.runtime.session!.snapshot.paused).toBe(true);
      placed.destroy();
      other.handle.destroy();
    }
  });

  it('says what is wrong with a document in words for the person who asked for it', async () => {
    const storage = memory();
    for (const [text, reason] of [
      ['not a document', 'It is not an app document: it does not read as JSON.'],
      ['[]', 'It is not an app document: its schema is not webmusic.app-document.'],
      [JSON.stringify(app()), 'It is not an app document: its schema is not webmusic.app-document.'],
      [JSON.stringify({schema: 'webmusic.app-document', version: 7, project: app()}), 'It is an app document of version 7, and version 1 is the one read here.'],
      [JSON.stringify({schema: 'webmusic.app-document', version: 1, project: {...app(), contexts: []}}), 'The document\'s project does not read: A project requires exactly one root context.'],
    ] as const) {
      storage.setItem('kept', text);
      const refused = await browserDocumentStore('kept', storage).open().then(() => undefined, (error: unknown) => error as AppDocumentError);
      expect(refused).toBeInstanceOf(AppDocumentError);
      expect([refused!.name, refused!.code, refused!.message]).toEqual(['AppDocumentError', 'bridge-app-document', `The document kept in this browser cannot be opened. ${reason}`]);
      expect(refused!.cause).toBeInstanceOf(AppDocumentError);
    }
    // A storage with no room left says what to do instead, and keeps the browser's own error.
    const full = new DOMException('The quota has been exceeded.', 'QuotaExceededError');
    const store = browserDocumentStore('kept', {getItem: () => null, setItem: () => { throw full; }});
    await expect(store.save(parseAppDocument({schema: 'webmusic.app-document', version: 1, project: app()}), 'kept')).rejects.toMatchObject({name: 'AppDocumentError', message: expect.stringMatching(/keep it as a file/), cause: full});
  });

  const buffer = (value: number) => { const made = fakeAudioBuffer(1, 480, 48_000); made.getChannelData(0).fill(value); return made as unknown as AudioBuffer; };

  it('keeps a take under any name a buffer may have', async () => {
    const names = ['my take', 'Prélude', '左手', '1', 'a'.repeat(300), '__proto__'];
    const {handle, context} = await mount(), store = sharedBuffersFor(context.native);
    for (const name of names) store.set(name, buffer(0.25));
    const saved = JSON.stringify(await handle.document());
    await handle.load(app());
    expect(store.names()).toEqual([]);
    await handle.load(saved);
    expect(store.names()).toEqual([...names].sort());
    expect(names.map(name => store.get(name)!.getChannelData(0)[9])).toEqual(names.map(() => expect.closeTo(0.25, 3)));
  });

  it('leaves the takes of one document out of the next: a new one starts without them, and one opened holds only its own', async () => {
    // A buffer that was in the context before the app is the host's, not a take of any document mounted here.
    const context = new FakeAudioContext();
    const store = sharedBuffersFor(context.native);
    store.set('host', buffer(0.1));
    const {handle} = await mount({component: {audio: new ModuleAudioEnvironment({context: context.native})}});
    store.set('take', buffer(0.25));
    const first = await handle.document();
    expect(first.takes.map(item => item.name)).toEqual(['take']);
    // Starting anew: the take recorded under the document before is gone, and is not saved with the new one.
    await handle.load(app());
    expect([store.names(), (await handle.document()).takes]).toEqual([['host'], []]);
    // Another document's take, then the first opened again: only its own takes are there.
    store.set('other', buffer(0.5));
    await handle.load(first);
    await settled();
    expect(store.names()).toEqual(['host', 'take']);
    expect(store.get('take')!.getChannelData(0)[100]).toBeCloseTo(0.25, 3);
    expect((await handle.document()).takes.map(item => item.name)).toEqual(['take']);
    // Written over, it is a take of the document as well.
    store.set('host', buffer(0.75));
    expect((await handle.document()).takes.map(item => item.name)).toEqual(['host', 'take']);
  });

  it('exports what the app played, from a position, as WAV bytes of its whole output, each frame where it sounded', async () => {
    const {handle, context} = await mount();
    let tap: {onaudioprocess: ((event: unknown) => void) | null} | undefined;
    const browser = context as unknown as Record<string, unknown>;
    browser.createScriptProcessor = vi.fn(() => {
      const node = context.createGain() as unknown as {onaudioprocess: ((event: unknown) => void) | null};
      node.onaudioprocess = null;
      tap = node;
      return node;
    });
    browser.createChannelSplitter = vi.fn(() => context.createGain());
    browser.createChannelMerger = vi.fn(() => context.createGain());
    const progress: number[] = [];
    const exported = handle.exportAudio({seconds: 0.1, onProgress: seconds => progress.push(seconds)});
    await vi.waitFor(() => expect(handle.component.runtime.session!.snapshot.paused).toBe(false));
    await expect(handle.exportAudio()).rejects.toThrow(/already under way/);
    const rate = 48_000, size = 64;
    const start = handle.component.runtime.session!.clock.timeAt(0);
    // The mark the export gave its tap: a source that sounds from a time the export chose.
    const markAt = context.createConstantSource.mock.results.map(result => result.value.start.mock.calls[0]?.[0] as number | undefined).find(time => time !== undefined)!;
    expect(markAt).toBeGreaterThan(0);
    // What a browser's tap hands over: blocks that follow one another from before the mark, each said to play two
    // blocks after it sounded. The app sounds from the Session's start, a ramp that says which frame each sample is.
    const heardFrom = Math.round(Math.min(start, markAt) * rate) - 2 * size;
    const first = Math.round(start * rate), marked = Math.round(markAt * rate);
    for (let at = heardFrom; at < first + 4800 + size; at += size) {
      const app = Float32Array.from({length: size}, (_, index) => at + index >= first ? (at + index - first + 1) / 10_000 : 0);
      const mark = Float32Array.from({length: size}, (_, index) => at + index >= marked ? 1 : 0);
      tap!.onaudioprocess!({playbackTime: (at + 2 * size) / rate, inputBuffer: {length: size, numberOfChannels: 3, getChannelData: (channel: number) => channel === 2 ? mark : app}});
    }
    context.currentTime = start + 0.3;
    const wav = parseWav(await exported);
    expect(wav.sampleRate).toBe(rate);
    expect(wav.channelData).toHaveLength(2);
    expect(wav.channelData[0]!.length).toBe(4800);
    // Each frame is where it sounded, whatever the tap said of when it plays: the first of the export is the first the app played.
    for (const frame of [0, 1, 63, 64, 2000, 4799]) {
      expect(wav.channelData[0]![frame], `frame ${frame}`).toBeCloseTo((frame + 1) / 10_000, 3);
      expect(wav.channelData[1]![frame], `frame ${frame}`).toBeCloseTo((frame + 1) / 10_000, 3);
    }
    expect(handle.component.runtime.session!.snapshot.paused).toBe(true);
    expect(progress.at(-1)).toBe(0.1);
  });
});

describe('a document kept as a file (DEC-146)', () => {
  const picker = () => document.querySelector<HTMLInputElement>('input[type="file"]');
  /** What the browser does when a person chooses `file` in the open picker. */
  const choose = (name: string, text: () => Promise<string>) => {
    const input = picker()!;
    Object.defineProperty(input, 'files', {value: [{name, text}]});
    input.dispatchEvent(new Event('change'));
  };

  it.each([
    ['练习 第一首', '练习 第一首'], ['Étude № 1 (été)', 'Étude № 1 (été)'], ['Упражнение', 'Упражнение'], ['my-tune.v2', 'my-tune.v2'], ['🎹', '🎹'],
    ['a/b\\c:d*e?"f"<g>|h\n\u0000i', 'a-b-c-d-e-f-g-h-i'], ['..\\..\\etc', '-..-etc'], ['.hidden', 'hidden'], ['  spaced out. . ', 'spaced out'],
    ['CON', 'CON-'], ['nul.tune', 'nul-.tune'], ['com1 .x', 'com1- .x'], ['COM10', 'COM10'], ['console', 'console'], ['half \ud83c', 'half -'],
    ['', 'document'], ['...', 'document'], ['???', 'document'], [' / ', 'document'],
  ])('saves %j as a file named for it, without what a file system refuses', async (name, file) => {
    const offered: string[] = [];
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) { offered.push(this.download); });
    vi.stubGlobal('URL', Object.assign(URL, {createObjectURL: () => 'blob:document', revokeObjectURL() {}}));
    try {
      await fileDocumentStore().save(parseAppDocument({schema: 'webmusic.app-document', version: 1, project: app()}), name);
      expect(offered).toEqual([`${file}.webmusic.json`]);
    } finally { click.mockRestore(); }
  });

  it('opens the file chosen, and refuses one that is not a document with its name and the reason', async () => {
    const store = fileDocumentStore();
    const saved = parseAppDocument({schema: 'webmusic.app-document', version: 1, project: app()});
    const opened = store.open();
    choose('study.webmusic.json', async () => JSON.stringify(saved));
    expect(await opened).toEqual(saved);
    for (const [name, text, reason] of [
      ['holiday.jpg', async () => '\u0089PNG', 'holiday.jpg cannot be opened. It is not an app document: it does not read as JSON.'],
      ['notes.json', async () => '{"notes": []}', 'notes.json cannot be opened. It is not an app document: its schema is not webmusic.app-document.'],
      ['gone.json', async () => { throw new DOMException('The file could not be read.', 'NotReadableError'); }, 'gone.json cannot be opened. The file could not be read.'],
    ] as const) {
      const refused = store.open().then(() => undefined, (error: unknown) => error as AppDocumentError);
      choose(name, text);
      expect(await refused).toBeInstanceOf(AppDocumentError);
      expect([(await refused)!.message, picker()]).toEqual([reason, null]);
    }
  });

  it('has nothing to open when the choice is cancelled, or is still open when the next is asked for', async () => {
    const store = fileDocumentStore();
    const cancelled = store.open();
    picker()!.dispatchEvent(new Event('cancel'));
    expect([await cancelled, picker()]).toEqual([undefined, null]);
    // A browser that never says a choice was cancelled leaves it open: the next one ends it.
    const first = store.open(), second = store.open();
    expect([await first, document.querySelectorAll('input[type="file"]').length]).toEqual([undefined, 1]);
    choose('study.webmusic.json', async () => JSON.stringify({schema: 'webmusic.app-document', version: 1, project: app()}));
    expect((await second)!.project.id).toBe('workstation');
  });

  it('says so when no gesture asks and the browser would open no picker, instead of waiting for a choice', async () => {
    Object.defineProperty(navigator, 'userActivation', {value: {isActive: false}, configurable: true});
    try {
      await expect(fileDocumentStore().open()).rejects.toMatchObject({name: 'AppDocumentError', message: 'The browser opens a file dialog for a press or a key alone.'});
      expect(picker()).toBeNull();
    } finally { delete (navigator as {userActivation?: unknown}).userActivation; }
  });

  it('asks as a finger lifts, when a browser takes it for a gesture, and not for one that scrolls', async () => {
    const activation = {isActive: false};
    Object.defineProperty(navigator, 'userActivation', {value: activation, configurable: true});
    try {
      const project = app(), layout = project.layout.page as {children: object[]; interactions: object[]};
      const asked: string[] = [], step = {step: {module: 'score', param: 'score'}, by: 1};
      const host = document.body.appendChild(document.createElement('div'));
      const handle = mountApp(host, {...project, layout: {...project.layout, page: {...layout, interactions: [{id: 'tap', on: {press: 'title'}, do: [step, {document: 'open'}, step]}]}}},
        {document: action => { asked.push(`${action} ${activation.isActive}`); if (asked.length > 2) throw new Error('No room.'); }, onError: error => asked.push(String(error)), component: {audio: new ModuleAudioEnvironment({context: new FakeAudioContext().native})}});
      handles.push(handle);
      await handle.ready;
      const node = host.querySelector('[data-node="title"]')!;
      const pointer = (type: string, pointerType: string, active: boolean, pointerId = 1) => { activation.isActive = active; node.dispatchEvent(new PointerEvent(type, {button: 0, pointerId, pointerType, bubbles: true})); };
      pointer('pointerdown', 'touch', false);
      // What stands before the document in the list is done at once, and what stands after it, after it.
      expect([asked, title(host)]).toEqual([[], 'Score 1']);
      pointer('pointerup', 'touch', true);
      expect(asked).toEqual(['open true']);
      await settled();
      expect(title(host)).toBe('Score 2');
      // A scroll takes the finger: nothing is opened, then or by the next finger that lifts.
      pointer('pointerdown', 'touch', false); pointer('pointercancel', 'touch', false);
      activation.isActive = true;
      document.dispatchEvent(new PointerEvent('pointerup', {pointerId: 9, pointerType: 'touch'}));
      expect(asked).toEqual(['open true']);
      // A mouse, a key and a script ask at once.
      pointer('pointerdown', 'mouse', true); pointer('pointerup', 'mouse', true);
      expect(asked).toEqual(['open true', 'open true']);
      activation.isActive = false;
      handle.act({document: 'open'});
      await settled();
      expect(asked).toEqual(['open true', 'open true', 'open false', 'Error: No room.']);
    } finally { delete (navigator as {userActivation?: unknown}).userActivation; }
  });

  it('tells the page what a document action could not do, and leaves the app as it was', async () => {
    const errors: unknown[] = [];
    const {host, handle} = await mount({store: fileDocumentStore(), onError: error => errors.push(error)});
    key('KeyA');
    const component = handle.component;
    key('KeyO');
    choose('holiday.jpg', async () => 'JFIF');
    await settled();
    const shown: unknown[] = [handle.component === component, title(host)];
    // A project that reads and cannot run is the person's to know about as well.
    const broken = {...app(), modules: [...app().modules, {id: 'extra', contextId: 'root', plugin: {id: 'test.broken', version: '1.0.0'}, config: {}}]};
    const other = await mount({store: fileDocumentStore(), onError: error => errors.push(error), component: {audio: new ModuleAudioEnvironment({context: new FakeAudioContext().native}),
      extra: [{id: 'test.broken', version: '1.0.0', create: async () => { throw new Error('No sounds were found.'); }}]}});
    handle.destroy();
    key('KeyO');
    choose('study.json', async () => JSON.stringify({schema: 'webmusic.app-document', version: 1, project: broken}));
    await settled(5);
    shown.push(title(other.host));
    other.handle.destroy();
    const none = await mount({onError: error => errors.push(error)});
    key('KeyS');
    await settled();
    const told = errors.filter((error): error is AppDocumentError => error instanceof AppDocumentError).map(error => error.message);
    expect(told).toEqual([
      'holiday.jpg cannot be opened. It is not an app document: it does not read as JSON.',
      'The document cannot be opened. No sounds were found.',
      'The document cannot be saved. The page asks to save a document, and the app was given no store.',
    ]);
    expect([shown, title(none.host)]).toEqual([[true, 'Score 1', 'Score 0'], 'Score 0']);
  });
});
