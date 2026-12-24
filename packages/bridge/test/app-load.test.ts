// @vitest-environment jsdom
// What takes an app's place, and what it leaves (DEC-146): an exported page
// opens a document of another page, and a host gets back what stood in it.
import {afterEach, describe, expect, it} from 'vitest';
import {ModuleAudioEnvironment, PublishedParameter, type JsonValue} from '@webmusic/kernel/module';
import {SessionControl} from '@webmusic/kernel/message';
import {appPageMarkup, mountApp, parseAppPage, type AppHandle} from '../src/app';
import {FakeAudioContext} from '../../../test/web-audio';

const handles: AppHandle[] = [];
afterEach(() => { for (const handle of handles.splice(0)) handle.destroy(); document.body.replaceChildren(); history.replaceState(null, '', '#'); });

const module = (id: string, type: string, config: Record<string, JsonValue> = {}) => ({id, contextId: 'root', plugin: {id: type, version: '1.0.0'}, config});
/** An app of two scenes with one value of its own, whose page is named for `id`. */
function app(id: string, more: {readonly modules?: readonly object[]; readonly connections?: readonly object[]; readonly children?: readonly object[]} = {}) {
  return {schema: 'webmusic.module-project', version: 1, id, contexts: [{id: 'root'}],
    modules: [module('score', PublishedParameter.type, {name: 'score', type: 'integer', min: 0, max: 10}), module('session', SessionControl.type), ...(more.modules ?? [])],
    connections: more.connections ?? [],
    layout: {modules: [], page: {id: 'page', type: 'box', version: 2, scenes: true, children: [
      {id: 'title', type: 'text', as: 'h1', text: `${id} {points}`, fields: [{key: 'points', from: {value: {module: 'score', param: 'score'}}}]},
      {id: 'first', type: 'box', children: []}, {id: 'second', type: 'box', children: []}, ...(more.children ?? []),
    ]}}};
}
const documentOf = (project: unknown) => ({schema: 'webmusic.app-document', version: 1, project});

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
