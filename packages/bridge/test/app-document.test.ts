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
import {BROWSER_DOCUMENT_LIMIT, browserDocumentStore, mountApp, parseAppDocument, type AppHandle} from '../src/app';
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
    expect(() => parseAppDocument({schema: 'webmusic.app-document', version: 1, project: app(), takes: [{name: 'a b', wav: ''}]})).toThrow(/buffer name/);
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

  it('leaves the takes of one document out of the next: a new one starts without them, and one opened holds only its own', async () => {
    // A buffer that was in the context before the app is the host's, not a take of any document mounted here.
    const context = new FakeAudioContext();
    const buffer = (value: number) => { const made = fakeAudioBuffer(1, 480, 48_000); made.getChannelData(0).fill(value); return made as unknown as AudioBuffer; };
    const store = sharedBuffersFor(context.native);
    store.set('host', buffer(0.1));
    const {handle} = await mount({component: {audio: new ModuleAudioEnvironment({context: context.native})}});
    store.set('take', buffer(0.25));
    const first = await handle.document();
    expect(first.takes.map(item => item.name)).toEqual(['host', 'take']);
    // Starting anew: the take recorded under the document before is gone, and is not saved with the new one.
    await handle.load(app());
    expect([store.names(), (await handle.document()).takes.map(item => item.name)]).toEqual([['host'], ['host']]);
    // Another document's take, then the first opened again: only its own takes are there.
    store.set('other', buffer(0.5));
    await handle.load(first);
    await settled();
    expect(store.names()).toEqual(['host', 'take']);
    expect(store.get('take')!.getChannelData(0)[100]).toBeCloseTo(0.25, 3);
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
