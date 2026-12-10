// @vitest-environment jsdom
// Text and media placed in a component's presentation (DEC-102): what a
// project may ask for, what is drawn, and what an exported component carries.
import {afterEach, describe, expect, it} from 'vitest';
import {ModuleAudioEnvironment, parseModuleProject, serializeModuleProject, type ModuleProject, type ProjectAssetReference} from '@webmusic/kernel/module';
import {
  DECORATION_KINDS, componentDecorations, componentModuleSource, decorationPart, styleAssetKind, styleDecorations, withComponentDecoration,
  withComponentDecorations, componentFrame,
} from '../src/component';
import {COMPONENT_FRAME_CONTRACT, isRuleDeclaration, mountComponent, type ComponentHandle} from '../src/component/element';
import {FakeAudioContext} from '../../../test-support/web-audio';

const handles: ComponentHandle[] = [];
afterEach(() => { for (const handle of handles.splice(0)) handle.destroy(); document.body.replaceChildren(); });
const environment = () => new ModuleAudioEnvironment({context: new FakeAudioContext() as unknown as BaseAudioContext});
const BASE = 'https://example.test/app/';
const ASSETS: ProjectAssetReference[] = [
  {id: 'cover', uri: 'art/cover.gif'}, {id: 'loop', uri: 'art/loop.mp4'}, {id: 'clip', uri: 'art/clip.webm', mediaType: 'video/webm'},
  {id: 'take', uri: 'art/take.webm'}, {id: 'piece', uri: 'midi/Arabesque%20No.1.mid'},
];
const TITLE = {id: 'title', kind: 'text' as const, x: 0, y: -40, width: 200, height: 32, text: 'Arabesque No. 1'};
const COVER = {id: 'cover', kind: 'picture' as const, x: 64, y: 0, width: 96, height: 96, asset: 'cover', fit: 'cover' as const, alt: 'A sun over hills'};
const LOOP = {id: 'loop', kind: 'video' as const, x: 176, y: 0, width: 160, height: 90, asset: 'loop'};

/** One dial, with whatever its presentation holds beside it. */
function project(decorations?: unknown, layout: Record<string, unknown> = {}, assets = ASSETS): ModuleProject {
  return parseModuleProject({schema: 'webmusic.module-project', version: 1, id: 'decorated', contexts: [{id: 'root'}], assets,
    modules: [{id: 'cutoff', contextId: 'root', label: 'cutoff', plugin: {id: 'webmusic.number', version: '1.0.0'}, config: {control: 'dial', min: 0, max: 127, value: 64}}],
    connections: [], layout: {modules: [], presentation: [{moduleId: 'cutoff', x: 0, y: 0}], ...(decorations ? {decorations} : {}), ...layout}});
}
async function mount(input: ModuleProject, options: Parameters<typeof mountComponent>[2] = {}) {
  const host = document.createElement('div');
  document.body.append(host);
  const handle = mountComponent(host, input, {audio: environment(), base: BASE, onError: () => {}, ...options});
  handles.push(handle);
  await handle.ready;
  const node = (id: string) => [...host.querySelectorAll<HTMLElement>('.wmc__decor')].find(item => item.dataset.wmcDecoration?.endsWith(`-${id}`));
  const css = () => [...host.querySelectorAll<HTMLStyleElement>('style[data-webmusic-rules]')].map(style => style.textContent ?? '').join('\n');
  return {host, handle, node, css};
}

describe('a decoration as a project keeps it (DEC-102)', () => {
  it('is a text, a picture or a video with an ID, a place and a size of its own', () => {
    expect(DECORATION_KINDS).toEqual(['text', 'picture', 'video']);
    expect(DECORATION_KINDS.map(decorationPart)).toEqual(['component-text', 'component-picture', 'component-video']);
    const read = styleDecorations([
      TITLE, COVER, LOOP, {...TITLE, id: 'title', text: 'again'}, {...TITLE, id: 'Title'}, {...TITLE, id: 'no-size', width: undefined}, {...TITLE, id: 'huge', width: 5000},
      {...TITLE, id: 'empty', text: ' '}, {...COVER, id: 'no-asset', asset: undefined}, {...COVER, id: 'sound', kind: 'audio'}, {...TITLE, id: 'html', kind: 'html', text: '<script>'},
      {...COVER, id: 'stretched', fit: 'fill', onload: 'x', rules: [{part: 'component-picture', declarations: {opacity: '.5'}}]}, null, 'title', [],
    ]);
    expect(read.map(item => item.id)).toEqual(['title', 'cover', 'loop', 'stretched']);
    expect(read[0]).toEqual(TITLE);
    expect(read[3]).toEqual({...COVER, id: 'stretched', fit: 'fill', rules: [{part: 'component-picture', declarations: {opacity: '.5'}}]});
    expect(Object.isFrozen(read[0])).toBe(true);
    // A text has no asset and a picture no text; what a file holds beside is not kept.
    expect(styleDecorations([{...TITLE, asset: 'cover', fit: 'cover', alt: 'x'}])[0]).toEqual(TITLE);
    expect(styleDecorations({})).toEqual([]);
    expect(styleDecorations(Array.from({length: 300}, (_, index) => ({...TITLE, id: `t${index}`})))).toHaveLength(256);
  });

  it('is kept in layout.decorations, written by its ID, and no decorations is no key', () => {
    let next = withComponentDecoration(project(), 'title', TITLE);
    next = withComponentDecoration(next, 'cover', COVER);
    next = withComponentDecoration(next, 'title', {...TITLE, text: 'Deux Arabesques'});
    expect(componentDecorations(next).map(item => [item.id, item.text ?? item.asset])).toEqual([['title', 'Deux Arabesques'], ['cover', 'cover']]);
    expect(parseModuleProject(serializeModuleProject(next))).toEqual(next);
    next = withComponentDecoration(withComponentDecoration(next, 'title', undefined), 'cover', undefined);
    expect(next).toEqual(project());
    expect(withComponentDecorations(project([TITLE]), [])).toEqual(project());
  });

  it('refuses to write one that would not be shown, and says why', () => {
    // An ID a reader leaves out: uppercase letters. Written unchecked, the text was kept and never drawn.
    expect(() => withComponentDecoration(project(), 'cap-aPos', TITLE)).toThrow(/lowercase letters, digits and hyphens.*"cap-aPos"/);
    expect(() => withComponentDecoration(project(), '', TITLE)).toThrow(TypeError);
    expect(() => withComponentDecoration(project(), 'title', {...TITLE, width: 0})).toThrow(/title would not be shown/);
    expect(() => withComponentDecoration(project(), 'title', {...TITLE, text: '  '})).toThrow(/would not be shown/);
    // Taking one out asks nothing of its ID: a file from elsewhere may hold any.
    const odd = project([{...TITLE, id: 'Odd ID'}]);
    expect(withComponentDecoration(odd, 'Odd ID', undefined)).toEqual(project());
  });

  it('is a part of the frame a rule may style, at the size its author gave it', () => {
    const parts = COMPONENT_FRAME_CONTRACT.parts.filter(part => /text|picture|video/.test(part.name));
    expect(parts.map(part => [part.name, part.kind, part.driven])).toEqual([
      ['component-text', 'box', ['width', 'height']], ['component-picture', 'box', ['width', 'height']], ['component-video', 'box', ['width', 'height']]]);
    expect(isRuleDeclaration(parts[0]!, 'text-align', 'center')).toBe(true);
    expect(isRuleDeclaration(parts[0]!, 'width', '10px')).toBe(false);
    expect(isRuleDeclaration(parts[1]!, 'border-radius', '50%')).toBe(true);
  });

  it('shows a video only from an asset that is one', () => {
    expect([styleAssetKind(ASSETS[1]!), styleAssetKind(ASSETS[2]!), styleAssetKind(ASSETS[3]!), styleAssetKind(ASSETS[0]!)]).toEqual(['video', 'video', undefined, 'image']);
    expect(styleAssetKind({uri: 'a.mp4', mediaType: 'audio/mp4'})).toBeUndefined();
  });
});

describe('a mounted component\'s decorations (DEC-102)', () => {
  it('draws each where its author put it: a text, a named picture and a silent, looping video', async () => {
    const {host, node} = await mount(project([TITLE, COVER, LOOP]));
    const title = node('title')!, cover = node('cover') as HTMLImageElement, loop = node('loop') as HTMLVideoElement;
    expect([title.localName, title.textContent, title.getAttribute('part'), title.dataset.kind]).toEqual(['div', 'Arabesque No. 1', 'component-text', 'text']);
    // The stage starts at the item furthest up and left, which is the title: the dial is 40 px below it.
    expect([title.style.left, title.style.top, title.style.width, title.style.height]).toEqual(['0px', '0px', '200px', '32px']);
    expect(host.querySelector<HTMLElement>('.wmc__item')!.style.top).toBe('40px');
    expect([cover.localName, cover.getAttribute('src'), cover.alt, cover.dataset.fit, cover.getAttribute('aria-hidden'), cover.getAttribute('part')])
      .toEqual(['img', 'https://example.test/app/art/cover.gif', 'A sun over hills', 'cover', null, 'component-picture']);
    expect([cover.style.left, cover.style.top]).toEqual(['64px', '40px']);
    expect([loop.localName, loop.getAttribute('src'), loop.muted, loop.loop, loop.controls, loop.getAttribute('aria-hidden'), loop.hasAttribute('muted')])
      .toEqual(['video', 'https://example.test/app/art/loop.mp4', true, true, false, 'true', true]);
    // They play nothing and are no controls: none takes the focus or has a role, and each is after the boxes.
    for (const item of [title, cover, loop]) expect([item.tabIndex, item.getAttribute('role')], item.localName).toEqual([-1, null]);
    expect(loop.getAttribute('tabindex')).toBe('-1');
    expect(host.querySelectorAll('.wmc__item')).toHaveLength(1);
    // The stage is as large as what it holds, decorations included.
    expect(host.querySelector<HTMLElement>('.wmc__extent')!.style.width).toBe('336px');
    expect(host.querySelector<HTMLElement>('.wmc__extent')!.style.height).toBe('136px');
    expect(componentFrame([{x: 0, y: -40, width: 200, height: 32}, {x: 176, y: 0, width: 160, height: 90}]).stage).toMatchObject({x: 0, y: -40, width: 336});
  });

  it('shows nothing a project does not declare as a picture or a video', async () => {
    const {node, host} = await mount(project([
      {...COVER, id: 'undeclared', asset: 'https://elsewhere.test/a.png'}, {...COVER, id: 'score', asset: 'piece'}, {...COVER, id: 'film', asset: 'loop'},
      {...LOOP, id: 'still', asset: 'cover'}, {...LOOP, id: 'sound', asset: 'take'}, {...LOOP, id: 'webm', asset: 'clip'},
    ]));
    for (const id of ['undeclared', 'score', 'film', 'still', 'sound']) expect(node(id)!.hasAttribute('src'), id).toBe(false);
    expect(node('webm')!.getAttribute('src')).toBe('https://example.test/app/art/clip.webm');
    expect(host.innerHTML).not.toContain('elsewhere.test');
  });

  it('takes the theme\'s rules for its part and its own after them, and keeps its content while the component inherits its style', async () => {
    const rules = [{part: 'component-text', declarations: {color: 'crimson', 'font-size': '20px', display: 'grid'}}];
    const own = {...TITLE, rules: [{part: 'component-text', declarations: {'text-align': 'center'}}, {part: 'knob-arc', declarations: {stroke: 'red'}}]};
    const {host, node, css, handle} = await mount(project([own, COVER], {rules}));
    const scope = host.querySelector<HTMLElement>('.wmc')!.dataset.wmc!;
    expect(css().split('\n')).toEqual([
      `:where([data-wmc="${scope}"][part~="component-text"], [data-wmc="${scope}"] [part~="component-text"]) { color: crimson; font-size: 20px; }`,
      `:where([data-wmc-decoration="${scope}-title"][part~="component-text"], [data-wmc-decoration="${scope}-title"] [part~="component-text"]) { text-align: center; }`,
    ]);
    expect(node('title')!.matches(`[data-wmc-decoration="${scope}-title"][part~="component-text"]`)).toBe(true);
    // Inheriting sets the rules aside; the text and the picture are what the component shows, and stay.
    handle.setStyling('inherit');
    expect(css()).toBe('');
    expect([node('title')!.textContent, node('cover')!.getAttribute('src')]).toEqual(['Arabesque No. 1', 'https://example.test/app/art/cover.gif']);
  });

  it('shows another project\'s decorations in place: edited, moved, added and removed', async () => {
    const {handle, node, host} = await mount(project([TITLE, LOOP]));
    const title = node('title')!, loop = node('loop')!;
    handle.restyle(project([{...TITLE, text: 'Deux Arabesques', width: 240}, {...LOOP, x: 200}, COVER]));
    // The same nodes: a text is rewritten and a playing video is not started again.
    expect([node('title'), node('loop')]).toEqual([title, loop]);
    expect([title.textContent, title.style.width, loop.style.left, node('cover')!.localName]).toEqual(['Deux Arabesques', '240px', '200px', 'img']);
    handle.restyle(project([{...COVER, id: 'title'}]));
    expect([node('title')!.localName, node('loop'), node('cover')]).toEqual(['img', undefined, undefined]);
    handle.restyle(project());
    expect(host.querySelectorAll('.wmc__decor')).toHaveLength(0);
    expect(host.querySelector<HTMLElement>('.wmc__extent')!.style.width).toBe('48px');
  });

  it('draws none in a page a host lays out itself, which has text and pictures of its own', async () => {
    const place = document.createElement('div');
    document.body.append(place);
    const {host} = await mount(project([TITLE, COVER]), {place: () => place});
    expect([host.querySelectorAll('.wmc__decor').length, place.querySelectorAll('.wmc__decor').length, place.querySelectorAll('.wmc__placed').length]).toEqual([0, 0, 1]);
  });

  it('is carried by an exported component in its project, with its bytes when the file holds them', async () => {
    const source = componentModuleSource(project([TITLE, COVER]), {tag: 'decorated-synth'});
    expect(source).toContain('"decorations"');
    expect(source).toContain('"text": "Arabesque No. 1"');
    const gif = 'data:image/gif;base64,R0lGODlhAQABAAAAACw=';
    const {node} = await mount(project([COVER, LOOP]), {embedded: {'art/cover.gif': gif, 'art/loop.mp4': 'data:image/png;base64,AAAA'}});
    expect(node('cover')!.getAttribute('src')).toBe(gif);
    // Bytes carried as another kind than the asset's are not shown in its place.
    expect(node('loop')!.hasAttribute('src')).toBe(false);
  });
});
