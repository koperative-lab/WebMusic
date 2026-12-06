// @vitest-environment jsdom
// An app keeps a document (DEC-146, APPS-A13): what its user made — values,
// and takes recorded into named buffers — is saved, opened in place and
// started anew from the page's own actions through a store, and the app's
// output is exported as WAV bytes of what it played.
import {afterEach, describe, expect, it, vi} from 'vitest';
import {ModuleAudioEnvironment, PublishedParameter, parseModuleProject, type ModuleProject} from '@webmusic/kernel/module';
import {SessionControl} from '@webmusic/kernel/message';
import {parseWav} from '@webmusic/audio/play';
import {sharedBuffersFor} from '@webmusic/audio/play/headless';
import {BROWSER_DOCUMENT_LIMIT, browserDocumentStore, mountApp, parseAppDocument, type AppHandle} from '../src/app';
import {FakeAudioContext, fakeAudioBuffer} from '../../../test-support/web-audio';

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

  it('exports what the app played, from a position, as WAV bytes of its whole output', async () => {
    const {handle, context} = await mount();
    let tap: {onaudioprocess: ((event: unknown) => void) | null} | undefined;
    (context as unknown as {createScriptProcessor: unknown}).createScriptProcessor = vi.fn(() => {
      const node = context.createGain() as unknown as {onaudioprocess: ((event: unknown) => void) | null};
      node.onaudioprocess = null;
      tap = node;
      return node;
    });
    const progress: number[] = [];
    const exported = handle.exportAudio({seconds: 0.1, onProgress: seconds => progress.push(seconds)});
    await vi.waitFor(() => expect(handle.component.runtime.session!.snapshot.paused).toBe(false));
    const start = handle.component.runtime.session!.clock.timeAt(0);
    // One block, played from the Session's start: the first 64 frames at half scale.
    const block = new Float32Array(64).fill(0.5);
    tap!.onaudioprocess!({playbackTime: start, inputBuffer: {length: 64, numberOfChannels: 1, getChannelData: () => block}});
    await expect(handle.exportAudio()).rejects.toThrow(/already under way/);
    context.currentTime = start + 0.3;
    const wav = parseWav(await exported);
    expect(wav.sampleRate).toBe(48_000);
    expect(wav.channelData).toHaveLength(2);
    expect(wav.channelData[0]!.length).toBe(4800);
    expect(wav.channelData[0]![10]).toBeCloseTo(0.5, 3);
    expect(wav.channelData[1]![10]).toBeCloseTo(0.5, 3);
    expect(wav.channelData[0]![100]).toBe(0);
    expect(handle.component.runtime.session!.snapshot.paused).toBe(true);
    expect(progress.at(-1)).toBe(0.1);
  });
});
