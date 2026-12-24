// @vitest-environment jsdom
// Skins, fonts and the assets a style loads (DEC-101): what a project may ask
// for, what is resolved, and what a mounted and an exported component shows.
// Acceptance STYLE-A5, A8, A9 and A10 of .agents/design/STYLING.md.
import {afterEach, describe, expect, it, vi} from 'vitest';
import {ModuleAudioEnvironment, parseModuleProject, serializeModuleProject, type ModuleProject, type ProjectAssetReference} from '@webmusic/kernel/module';
import {
  COMPONENT_PLUGIN_VERSION, STYLE_ASSET_MEDIA_TYPES, componentAssetDataUri, componentAssetMediaType, componentFonts, componentStandaloneModuleSource,
  createStyleAssets, findComponentManifest, styleAssetAddress, styleAssetIds, styleAssetKind, styleAssetUrl, styleFonts, withComponentFonts,
  withStyleAssets, CONTROL_KINDS, controlCaption, controlSize,
} from '../src/component';
import {
  SKINNED_CONTROL_KINDS, SKIN_LAYER_KINDS, compileStyleRules, componentSkins, componentStyleContracts, controlSkin, defineComponentElements,
  isRuleDeclaration, loadStyleFonts, mountComponent, ownSkin, skinAssetIds, skinStyleContract, styleRules, styleSkin, withComponentSkin, withOwnSkin,
  type ComponentHandle,
} from '../src/component/element';
import {FakeAudioContext} from '../../../test/web-audio';

const handles: ComponentHandle[] = [];
afterEach(() => { for (const handle of handles.splice(0)) handle.destroy(); document.body.replaceChildren(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
const environment = () => new ModuleAudioEnvironment({context: new FakeAudioContext() as unknown as BaseAudioContext});
const BASE = 'https://example.test/app/';

/** What the author added: pictures, a font, and the piece the component plays. */
const ASSETS: ProjectAssetReference[] = [
  {id: 'cap', uri: 'skins/cap.png'},
  {id: 'film', uri: 'skins/strip', mediaType: 'image/webp'},
  {id: 'plate', uri: 'skins/plate.svg'},
  {id: 'face', uri: 'fonts/plate.woff2'},
  {id: 'piece', uri: 'midi/Arabesque%20No.1.mid'},
];
const DIAL = {width: 64, height: 80, layers: [
  {kind: 'image', name: 'plate', asset: 'plate'},
  {kind: 'rotate', name: 'cap', asset: 'cap', x: 8, y: 4, width: 48, height: 48, from: -135, to: 135},
  {kind: 'text', name: 'value', y: 58, height: 18, size: 12},
]};
const SWITCH = {width: 40, height: 24, layers: [{kind: 'strip', name: 'film', asset: 'film', frames: 2}, {kind: 'shape', name: 'lamp', path: 'M4 4h8v8h-8z', fill: 'red', show: 'on'}]};
const PLAIN = {width: 30, height: 30, layers: [{kind: 'shape', name: 'dot', path: 'M0 0h30v30h-30z'}]};

/** A component of two dials, a toggle, a slider, a number box and a meter. Its layout is read as a file's is: unchecked until parsed. */
function project(layout: Record<string, unknown> = {}, configs: Record<string, Record<string, unknown>> = {}, assets = ASSETS): ModuleProject {
  const meter = findComponentManifest('meter')!;
  const module = (id: string, plugin: string, config: Record<string, unknown>) =>
    ({id, contextId: 'root', label: id, plugin: {id: plugin, version: plugin.startsWith('webmusic.component') ? COMPONENT_PLUGIN_VERSION : '1.0.0'}, config: {...config, ...configs[id]}});
  return parseModuleProject({schema: 'webmusic.module-project', version: 1, id: 'skinned', contexts: [{id: 'root'}], assets,
    modules: [
      module('cutoff', 'webmusic.number', {control: 'dial', min: 0, max: 127, value: 64}),
      module('resonance', 'webmusic.number', {control: 'dial', min: 0, max: 127, value: 20}),
      module('bypass', 'webmusic.toggle', {}),
      module('level', 'webmusic.number', {control: 'slider', min: 0, max: 127, value: 100}),
      module('tempo', 'webmusic.number', {min: 20, max: 300, value: 120}),
      module('meter', meter.plugin, {}),
    ],
    connections: [],
    layout: {modules: [], presentation: [
      {moduleId: 'cutoff', x: 0, y: 0}, {moduleId: 'resonance', x: 80, y: 0, width: 96, height: 60}, {moduleId: 'bypass', x: 200, y: 0},
      {moduleId: 'level', x: 0, y: 100}, {moduleId: 'tempo', x: 140, y: 100}, {moduleId: 'meter', x: 0, y: 160},
    ], ...layout}});
}

async function mount(input: ModuleProject, options: Parameters<typeof mountComponent>[2] = {}) {
  const host = document.createElement('div');
  document.body.append(host);
  const errors: unknown[] = [];
  const handle = mountComponent(host, input, {audio: environment(), base: BASE, onError: error => errors.push(error), ...options});
  handles.push(handle);
  await handle.ready;
  const boxes = [...host.querySelectorAll<HTMLElement>('.wmc__item')];
  const box = (id: string) => boxes[['cutoff', 'resonance', 'bypass', 'level', 'tempo', 'meter'].indexOf(id)]!;
  const css = () => [...host.querySelectorAll<HTMLStyleElement>('style[data-webmusic-rules]')].map(style => style.textContent ?? '').join('\n');
  const hrefs = (id: string) => [...box(id).querySelectorAll('image')].map(node => node.getAttribute('href'));
  return {host, handle, box, css, hrefs, errors};
}
const skinOf = (box: Element) => box.querySelector('[part~="skin-root"]');
const layer = (box: Element, name: string) => box.querySelector(`[part~="skin-layer-${name}"]`);

describe('the assets a style may load (DEC-101, STYLE-A8)', () => {
  it('are images and fonts, by media type or else by file name', () => {
    expect(Object.keys(STYLE_ASSET_MEDIA_TYPES)).toEqual(['png', 'jpg', 'jpeg', 'webp', 'avif', 'gif', 'svg', 'woff2', 'woff', 'ttf', 'otf', 'mp4', 'm4v']);
    expect(Object.isFrozen(STYLE_ASSET_MEDIA_TYPES)).toBe(true);
    for (const [extension, type] of Object.entries(STYLE_ASSET_MEDIA_TYPES)) {
      const kind = type.startsWith('image/') ? 'image' : type.startsWith('video/') ? 'video' : 'font';
      expect(styleAssetKind({uri: `a/file.${extension}`}), extension).toBe(kind);
      expect(styleAssetKind({uri: `a/file.${extension.toUpperCase()}?v=2#top`}), extension).toBe(kind);
      expect(styleAssetKind({uri: 'a/file', mediaType: type}), type).toBe(kind);
      // An exported file embeds it under that type.
      expect(componentAssetMediaType(`a/file.${extension}`)).toBe(type);
    }
    // The media type decides where there is one; a score, a recording, a page or a script is none of them.
    expect(styleAssetKind({uri: 'cap.png', mediaType: 'audio/wav'})).toBeUndefined();
    expect(styleAssetKind({uri: 'cap.png', mediaType: 'text/html'})).toBeUndefined();
    for (const uri of ['midi/Arabesque%20No.1.mid', 'wav/Arabesque%20No.1.wav', 'page.html', 'script.js', 'style.css', 'png', 'a.png/readme', '']) {
      expect(styleAssetKind({uri}), uri).toBeUndefined();
    }
    expect(styleAssetKind({uri: 'data:image/png;base64,AAAA'})).toBe('image');
    expect(styleAssetKind({uri: 'data:text/html,<p>'})).toBeUndefined();
    expect(styleAssetKind({uri: 'data:,plain'})).toBeUndefined();
  });

  it('are read from the page, or from the bytes an exported file carries under the same kind', () => {
    const [cap, , , face, piece] = ASSETS as [ProjectAssetReference, ProjectAssetReference, ProjectAssetReference, ProjectAssetReference, ProjectAssetReference];
    expect(styleAssetAddress(cap, BASE)).toBe('https://example.test/app/skins/cap.png');
    expect(styleAssetAddress(face, new URL(BASE))).toBe('https://example.test/app/fonts/plate.woff2');
    expect(styleAssetAddress(piece, BASE)).toBeUndefined();
    const png = componentAssetDataUri(cap.uri, new Uint8Array([137, 80, 78, 71]));
    expect(png.startsWith('data:image/png;base64,')).toBe(true);
    expect(styleAssetAddress(cap, BASE, {[cap.uri]: png})).toBe(png);
    // Bytes carried as something else are not shown in its place: not a page, not a font for a picture.
    expect(styleAssetAddress(cap, BASE, {[cap.uri]: 'data:text/html,<script>1</script>'})).toBeUndefined();
    expect(styleAssetAddress(cap, BASE, {[cap.uri]: 'data:font/woff2;base64,AAAA'})).toBeUndefined();
    expect(styleAssetAddress(cap, BASE, {[cap.uri]: 'https://elsewhere.test/cap.png'})).toBeUndefined();
    expect(styleAssetAddress({id: 'x', uri: 'toString.png'}, BASE, {})).toBe('https://example.test/app/toString.png');
    expect(styleAssetAddress({id: 'x', uri: 'http://[bad/cap.png'}, BASE)).toBeUndefined();
  });

  it('are written as a quoted address', () => {
    expect(styleAssetUrl('https://example.test/a b.png')).toBe('url("https://example.test/a b.png")');
    expect(styleAssetUrl('a"b\\c\nd')).toBe('url("a\\22 b\\5c c\\a d")');
  });

  it('are named in a value with asset(), which is replaced whole or not at all', () => {
    expect(styleAssetIds('asset(cap) center / cover, asset( "wood grain" ), asset(\'x\')')).toEqual(['cap', 'wood grain', 'x']);
    expect(styleAssetIds('red')).toEqual([]);
    const to = (id: string) => id === 'cap' ? 'URL' : undefined;
    expect(withStyleAssets('asset(cap) center / cover', to)).toBe('URL center / cover');
    expect(withStyleAssets('linear-gradient(red, blue), asset(cap)', to)).toBe('linear-gradient(red, blue), URL');
    expect(withStyleAssets('asset(cap), asset(undeclared)', to)).toBeUndefined();
    expect(withStyleAssets('asset()', to)).toBeUndefined();
    expect(withStyleAssets('asset(cap', to)).toBeUndefined();
    expect(withStyleAssets('asset(cap) asset(a(b))', to)).toBeUndefined();
    expect(withStyleAssets('red', to)).toBeUndefined();
  });

  // A project file may come from anyone. Each value is read short first, where a reader that goes back over what it has
  // read already takes a second or more, and then at a length no project can hold.
  it('are read from a value in time that grows with its length alone, whatever it holds', () => {
    const took = (read: () => unknown) => { const start = performance.now(); read(); return performance.now() - start; };
    const values: Record<string, (length: number) => string> = {
      'spaces and no end': length => `asset(${' '.repeat(length)}`,
      'spaces before the ID': length => `asset(${' \n\t'.repeat(length / 3)}cap`,
      'spaces after the ID': length => `asset(cap${' '.repeat(length)}x(`,
      'spaces after a quoted ID': length => `asset("cap"${' '.repeat(length)}"`,
      'a quote without an end': length => `asset("${'a '.repeat(length / 2)}`,
      'one start after another': length => 'asset( '.repeat(length / 7),
      'quoted starts': length => `asset("asset('`.repeat(length / 14),
      'spaces before the bracket': length => `asset${' '.repeat(length)}`,
    };
    for (const [name, of] of Object.entries(values)) for (const length of [2_000, 100_000]) {
      const value = of(length);
      expect(took(() => [styleAssetIds(value), withStyleAssets(value, () => 'none')]), `${name}, ${length} characters`).toBeLessThan(300);
    }
    // The ID is what stands between the brackets, less the spaces around it, however many there are.
    expect(styleAssetIds(`asset(${' '.repeat(50_000)}wood  grain${' '.repeat(50_000)}) center`)).toEqual(['wood  grain']);
    // So is the file name an asset without a media type is known by.
    for (const length of [8_000, 100_000]) {
      const uri = `${'?'.repeat(length)}\ncap.png`;
      let kind: unknown;
      expect(took(() => { for (let time = 0; time < 20; time++) kind = styleAssetKind({uri}); }), `a file name after ${length} question marks`).toBeLessThan(300);
      expect(kind).toBeUndefined();
    }
  });

  it('resolve only for a declared ID of the kind asked for', () => {
    const assets = createStyleAssets({assets: ASSETS, base: BASE});
    expect(assets.address('cap', 'image')).toBe('https://example.test/app/skins/cap.png');
    expect(assets.address('film', 'image')).toBe('https://example.test/app/skins/strip');
    expect(assets.address('face', 'font')).toBe('https://example.test/app/fonts/plate.woff2');
    for (const [id, kind] of [['undeclared', 'image'], ['https://elsewhere.test/a.png', 'image'], ['cap', 'font'], ['face', 'image'], ['piece', 'image'], ['piece', 'font'], ['toString', 'image']] as const) {
      expect(assets.address(id, kind), `${id} as ${kind}`).toBeUndefined();
    }
    // Another list of assets: what left resolves to nothing, what changed is read anew.
    assets.declare([{id: 'cap', uri: 'skins/other.png'}]);
    expect(assets.address('cap', 'image')).toBe('https://example.test/app/skins/other.png');
    expect(assets.address('face', 'font')).toBeUndefined();
    assets.release();
    expect(assets.address('cap', 'image')).toBeUndefined();
  });

  it('come from the host\'s loader when it has one, later, and are let go with the component', async () => {
    const made: string[] = [], revoked: string[] = [];
    vi.stubGlobal('URL', Object.assign(URL, {createObjectURL: () => { made.push(`blob:made-${made.length}`); return made.at(-1)!; }, revokeObjectURL: (url: string) => { revoked.push(url); }}));
    const asked: string[] = [], errors: unknown[] = [];
    let changes = 0;
    const assets = createStyleAssets({
      assets: ASSETS, onChange: () => { changes += 1; }, onError: error => errors.push(error),
      resolve: asset => {
        asked.push(asset.id);
        if (asset.id === 'cap') return new Blob(['png'], {type: 'image/png'});
        if (asset.id === 'film') return new Uint8Array([1, 2, 3]);
        if (asset.id === 'plate') return 'https://cdn.example.test/plate.svg';
        return {score: true};
      },
    });
    // Nothing is read until something names it; the address arrives after.
    expect(asked).toEqual([]);
    expect([assets.address('cap', 'image'), assets.address('film', 'image'), assets.address('plate', 'image'), assets.address('face', 'font')]).toEqual([undefined, undefined, undefined, undefined]);
    expect(assets.address('piece', 'image')).toBeUndefined();
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(asked).toEqual(['cap', 'film', 'plate', 'face']);
    expect([assets.address('cap', 'image'), assets.address('film', 'image'), assets.address('plate', 'image')]).toEqual(['blob:made-0', 'blob:made-1', 'https://cdn.example.test/plate.svg']);
    expect(changes).toBe(3);
    // What is nothing a style can show is reported, and asked for once.
    expect(assets.address('face', 'font')).toBeUndefined();
    expect(errors).toHaveLength(1);
    expect(String(errors[0])).toMatch(/face/);
    expect(asked).toHaveLength(4);
    assets.release();
    expect(revoked).toEqual(['blob:made-0', 'blob:made-1']);
  });

  it('drop an address that arrives after its component is gone', async () => {
    const revoked: string[] = [];
    vi.stubGlobal('URL', Object.assign(URL, {createObjectURL: () => 'blob:late', revokeObjectURL: (url: string) => { revoked.push(url); }}));
    let changes = 0;
    const assets = createStyleAssets({assets: ASSETS, onChange: () => { changes += 1; }, resolve: () => new Blob(['png'])});
    assets.address('cap', 'image');
    assets.release();
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(changes).toBe(0);
    expect(revoked).toEqual(['blob:late']);
  });
});

describe('a rule that shows a project asset (DEC-101, STYLE-A8)', () => {
  const contracts = () => { defineComponentElements(); return componentStyleContracts(); };
  const part = (name: string) => contracts().flatMap(contract => contract.parts).find(item => item.name === name)!;
  const image = (id: string) => createStyleAssets({assets: ASSETS, base: BASE}).address(id, 'image');

  it('may name one in a background or a token, and nowhere else', () => {
    const box = part('component-box'), arc = part('knob-arc');
    expect(isRuleDeclaration(box, 'background-image', 'asset(cap)')).toBe(true);
    expect(isRuleDeclaration(box, 'background', 'asset(cap) center / cover no-repeat, linear-gradient(#000, #333)')).toBe(true);
    expect(isRuleDeclaration(box, '--wm-fader-track', 'asset("cap")')).toBe(true);
    expect(isRuleDeclaration(box, 'color', 'asset(cap)')).toBe(false);
    expect(isRuleDeclaration(box, 'box-shadow', 'asset(cap)')).toBe(false);
    expect(isRuleDeclaration(arc, 'stroke', 'asset(cap)')).toBe(false);
    expect(isRuleDeclaration(arc, 'background-image', 'asset(cap)')).toBe(false);           // not a property of a shape
    // What stands beside the asset is judged as any value is.
    for (const value of ['asset(cap), url(https://elsewhere.test/a.png)', 'asset(cap) !important', 'asset(cap', 'asset()', 'asset(cap); color: red', 'ASSET (cap)']) {
      expect(isRuleDeclaration(box, 'background-image', value), value).toBe(false);
    }
    expect(isRuleDeclaration(box, '--wm-accent', 'red !important')).toBe(false);
  });

  it('is written with the address of a declared image, and left out without one', () => {
    const rules = [
      {part: 'component-box', declarations: {'background-image': 'asset(cap)', 'border-radius': '4px'}},
      {part: 'component-root', declarations: {background: 'asset(undeclared) center'}},
      {part: 'component-stage', declarations: {'background-image': 'asset(piece)', '--wm-fader-track': 'asset(face)'}},
      {part: 'fader-root', declarations: {'--wm-fader-track': 'asset(film) 0 0 / 100% 100%'}},
    ];
    // Each is a rule that may be kept: which assets there are is found when it is compiled.
    expect(styleRules(rules, contracts())).toHaveLength(4);
    expect(compileStyleRules(rules, contracts(), '', image).split('\n')).toEqual([
      ':where([part~="component-box"]) { background-image: url("https://example.test/app/skins/cap.png"); border-radius: 4px; }',
      ':where([part~="fader-root"]) { --wm-fader-track: url("https://example.test/app/skins/strip") 0 0 / 100% 100%; }',
    ]);
    // With nothing to resolve them, no declaration that names an asset is written.
    expect(compileStyleRules(rules, contracts())).toBe(':where([part~="component-box"]) { border-radius: 4px; }');
  });
});

describe('the fonts of a theme (DEC-101, STYLE-A8)', () => {
  it('are a family and a declared font asset, with a weight and a style that are one', () => {
    const fonts = [
      {family: 'Plate Mono', asset: 'face'}, {family: 'Plate Mono', asset: 'face', weight: '700', style: 'italic'}, {family: 'Var_1-x', asset: 'face', weight: '100 900'},
      {family: 'Plate", serif; }', asset: 'face'}, {family: 'A', asset: 'cap'}, {family: 'A', asset: 'piece'}, {family: 'A', asset: 'undeclared'},
      {family: 'A', asset: 'face', weight: '400; src: url(x)'}, {family: 'A', asset: 'face', style: 'oblique 10deg'}, {family: '', asset: 'face'}, {family: 'x'.repeat(65), asset: 'face'},
      null, 'Plate Mono', {asset: 'face'},
    ];
    expect(styleFonts(fonts, ASSETS)).toEqual(fonts.slice(0, 3));
    // Without the assets only the shape is judged.
    expect(styleFonts(fonts)).toHaveLength(6);
    expect(styleFonts({family: 'A', asset: 'face'}, ASSETS)).toEqual([]);
  });

  it('are kept in layout.fonts, and no fonts is no key (STYLE-A10)', () => {
    const fonts = [{family: 'Plate Mono', asset: 'face'}];
    const with1 = withComponentFonts(project(), fonts);
    expect(componentFonts(with1)).toEqual(fonts);
    expect(parseModuleProject(serializeModuleProject(with1))).toEqual(with1);
    expect('fonts' in withComponentFonts(with1, []).layout).toBe(false);
    expect(componentFonts(project())).toEqual([]);
  });

  /** A page whose font faces are kept, and nothing drawn. */
  function pageWithFaces() {
    const faces = new Set<{family: string; source: string; descriptors: Record<string, string>}>(), loaded: unknown[] = [];
    class Face { constructor(readonly family: string, readonly source: string, readonly descriptors: Record<string, string>) {} load() { loaded.push(this); return Promise.resolve(this); } }
    const page = document.implementation.createHTMLDocument('fonts');
    Object.defineProperty(page, 'defaultView', {value: {FontFace: Face}});
    Object.defineProperty(page, 'fonts', {value: faces});
    return {page, faces, loaded};
  }

  it('are added to the document under names of the component\'s own, and taken back with it', async () => {
    const {page, faces, loaded} = pageWithFaces();
    const address = (id: string) => id === 'face' ? 'https://example.test/app/fonts/plate.woff2' : undefined;
    const fonts = [{family: 'Plate Mono', asset: 'face'}, {family: 'plate mono', asset: 'face', weight: '700'}, {family: 'Missing', asset: 'undeclared'}, {family: 'Second', asset: 'face'}];
    const one = loadStyleFonts(page), two = loadStyleFonts(page);
    one.update(fonts, address);
    expect([...faces]).toEqual([
      {family: 'wm-font-1-1', source: 'url("https://example.test/app/fonts/plate.woff2")', descriptors: {weight: 'normal', style: 'normal'}},
      // A browser compares families without regard to case, so the bold one is the same family's.
      {family: 'wm-font-1-1', source: 'url("https://example.test/app/fonts/plate.woff2")', descriptors: {weight: '700', style: 'normal'}},
      {family: 'wm-font-1-2', source: 'url("https://example.test/app/fonts/plate.woff2")', descriptors: {weight: 'normal', style: 'normal'}},
    ]);
    expect(loaded).toHaveLength(3);
    // The same file and the same family in another component is that one's own, and stays when the first goes.
    two.update(fonts.slice(0, 1), address);
    one.update(fonts, address);
    expect(loaded).toHaveLength(4);
    expect([...faces].map(face => face.family)).toEqual(['wm-font-1-1', 'wm-font-1-1', 'wm-font-1-2', 'wm-font-2-1']);
    // A second copy of this package in the page goes on counting, so its names are none of these.
    vi.resetModules();
    const copy = (await import('../src/component/presentation')).loadStyleFonts(page);
    copy.update(fonts.slice(0, 1), address);
    expect([...faces].at(-1)!.family).toBe('wm-font-3-1');
    copy.release();
    one.update(fonts.slice(0, 1), address);
    expect([...faces].map(face => face.family)).toEqual(['wm-font-1-1', 'wm-font-2-1']);
    one.release();
    one.release();
    expect([...faces].map(face => face.family)).toEqual(['wm-font-2-1']);
    two.release();
    expect([...faces]).toHaveLength(0);
    // Where a document has no faces to add to, nothing is done, and a project keeps its names.
    const none = loadStyleFonts(document.implementation.createHTMLDocument('none')), plain = project({fonts: fonts.slice(0, 1)});
    expect(() => { none.update(fonts, address); none.release(); }).not.toThrow();
    expect([none.named(plain) === plain, none.css('font-family: "Plate Mono"')]).toEqual([true, 'font-family: "Plate Mono"']);
  });

  it('are named so wherever the project\'s styles name one, and nowhere else', () => {
    const {page} = pageWithFaces(), loader = loadStyleFonts(page), fonts = [{family: 'Plate Mono', asset: 'face'}, {family: 'Black', asset: 'face', weight: '700'}];
    const layout = {
      fonts,
      style: {
        '--wm-font-mono': '"Plate Mono", ui-monospace, monospace', '--wm-font-family': 'plate  mono,sans-serif', '--wm-foreground': 'black', '--wm-meter-fill': 'color-mix(in srgb, Black, white)',
        // Read by a font token through another, so both carry a family; the last is read by nothing.
        '--wm-tooltip-font': 'var(--wm-title, "Plate Mono")', '--wm-title': 'var( --wm-display )', '--wm-display': "'Black', serif", '--wm-unread': 'Black',
      },
      rules: [{part: 'component-root', declarations: {'font-family': 'Black, "Plate Mono"', color: 'black', font: 'italic 700 12px/1.2 Plate Mono, serif'}},
        {part: 'component-root', declarations: {font: '700 small Black', 'font-weight': '700', 'font-family': 'var(--wm-own, Black)', '--wm-own': 'Plate Mono'}}],
      skins: {dial: {width: 10, height: 10, layers: [{kind: 'text', name: 'value', font: 'Plate Mono', color: 'black'}, {kind: 'shape', name: 'cap', path: 'M0 0h1', fill: 'black'}]}},
      decorations: [{id: 'title', kind: 'text', x: 0, y: 0, width: 10, height: 10, text: 'Black "Plate Mono"', rules: [{part: 'component-text', declarations: {'font-family': 'Black'}}]}],
      page: {id: 'page', type: 'box', version: 2, style: {'font-family': 'Black'}, css: '.a, .Black { font: 12px "Plate Mono"; color: black /* Black */ }', children: [
        {id: 'text', type: 'text', as: 'p', text: 'Black', style: {'font-family': 'Plate Mono', color: 'Black'}, narrow: {'font-family': 'Black'}}]},
    };
    const written = project(layout, {
      cutoff: {style: {'--wm-font-mono': 'Black'}, rules: [{part: 'knob-root', declarations: {'font-family': 'Black !important'}}], skin: {width: 4, height: 4, layers: [{kind: 'text', name: 'value', font: 'Black'}]}, label: 'Black'},
    }), before = JSON.stringify(written);
    const drawn = loader.named(written), look = drawn.layout as unknown as typeof layout, mono = 'wm-font-1-1', black = 'wm-font-1-2';
    expect(look.fonts).toEqual(fonts);
    expect(look.style).toEqual({
      '--wm-font-mono': `${mono}, ui-monospace, monospace`, '--wm-font-family': `${mono},sans-serif`, '--wm-foreground': 'black', '--wm-meter-fill': 'color-mix(in srgb, Black, white)',
      '--wm-tooltip-font': `var(--wm-title, ${mono})`, '--wm-title': 'var( --wm-display )', '--wm-display': `${black}, serif`, '--wm-unread': 'Black',
    });
    expect(look.rules.map(rule => rule.declarations)).toEqual([
      {'font-family': `${black}, ${mono}`, color: 'black', font: `italic 700 12px/1.2 ${mono}, serif`},
      {font: `700 small ${black}`, 'font-weight': '700', 'font-family': `var(--wm-own, ${black})`, '--wm-own': mono},
    ]);
    expect(look.skins.dial.layers).toEqual([{kind: 'text', name: 'value', font: mono, color: 'black'}, {kind: 'shape', name: 'cap', path: 'M0 0h1', fill: 'black'}]);
    expect(look.decorations[0]).toEqual({...layout.decorations[0], rules: [{part: 'component-text', declarations: {'font-family': black}}]});
    expect(look.page).toEqual({...layout.page, style: {'font-family': black}, css: `.a, .Black { font: 12px ${mono}; color: black   }`, children: [
      {...layout.page.children[0], style: {'font-family': mono, color: 'Black'}, narrow: {'font-family': black}}]});
    expect(drawn.modules[0]!.config).toMatchObject({style: {'--wm-font-mono': black}, rules: [{part: 'knob-root', declarations: {'font-family': `${black} !important`}}], skin: {layers: [{kind: 'text', name: 'value', font: black}]}, label: 'Black'});
    // What is drawn is a copy; what is saved says the author's names.
    expect(JSON.stringify(written)).toBe(before);
    expect(parseModuleProject(serializeModuleProject(drawn))).toEqual(drawn);
    // And the text of a page that shows it can be set in one as well.
    expect(loader.css('h1 { font-family: Black, serif } h1::before { content: "Black"; color: Black }')).toBe(`h1 { font-family: ${black}, serif } h1::before { content: "Black"; color: Black }`);
    expect(loader.css('color: black; font: 1em "Plate Mono"')).toBe(`color: black; font: 1em ${mono}`);
  });

  it('are named so in a sheet as a browser reads it: any name a property of its own has, and nothing in a string, a comment or an address', () => {
    const {page} = pageWithFaces(), loader = loadStyleFonts(page), fonts = [{family: 'Plate Mono', asset: 'face'}], mono = 'wm-font-1-1';
    const named = (css: string) => css.replaceAll('"Plate Mono"', mono);
    // A property of an author's own is told from another by the case of its letters, which may be any language's.
    const own = ['--titleFont', '--TITLE', '--schriftgröße-titel', '--标题字体', '--_'].map(name => `.t { ${name}: "Plate Mono"; } .t p { font-family: var(${name}), Georgia; }`);
    for (const css of [
      ...own, '.t { --a: "Plate Mono"; --B: var( --a ,serif); FONT: 12px VAR(--B) }',
      // A quotation mark that is escaped ends no string, an address holds no comment, and a string that is not closed ends with its line.
      '.t::before { content: "\\""; } .t { font-family: "Plate Mono"; } .t::after { content: "\\""; }', ".t::before { content: '\\''; } .t { font-family: \"Plate Mono\"; } .t::after { content: '\\''; }",
      '.t { background: url(https://example.test/*.png); font-family: "Plate Mono"; }', '.t { background: URL( data:image/png;base64,/*AA ); font-family: "Plate Mono"; }',
      '.t { content: "open;\n} .u { font-family: "Plate Mono"; }', '.md\\:t\\{\\} { font-family: "Plate Mono"; }', '.t { font-family: "Plate Mono"',
    ]) {
      // As the page's own sheet, which its project holds, and as one a host asks the names for.
      const drawn = loader.named(project({fonts, page: {id: 'page', type: 'box', version: 2, css, children: []}}));
      expect((drawn.layout.page as {css: string}).css).toBe(named(css));
      loader.named(project({fonts}));
      expect(loader.css(css)).toBe(named(css));
    }
    for (const css of ['.t { --titlefont: "Plate Mono"; font-family: var(--titleFont) }', '.t { content: "font-family: Plate Mono;"; background: url(x;font-family:Plate Mono) }', '.t { --title: "Plate Mono"; content: var(--title) }']) {
      expect(loader.css(css)).toBe(css);
    }
  });

  it('leave a project without any as it is, and every name that is not theirs', () => {
    const {page} = pageWithFaces(), loader = loadStyleFonts(page), plain = project({style: {'--wm-font-mono': '"Plate Mono"'}});
    expect(loader.named(plain)).toBe(plain);
    // A family named as a generic one is only itself in quotation marks; a part of a name is no name.
    const drawn = loader.named(project({fonts: [{family: 'serif', asset: 'face'}, {family: 'Plate', asset: 'face'}, {family: 'inherit', asset: 'face'}],
      style: {'--wm-font-mono': 'serif, "serif", Plate Mono, "Plate Mono", Plate, inherit'}}));
    expect((drawn.layout.style as Record<string, string>)['--wm-font-mono']).toBe('serif, wm-font-1-1, Plate Mono, "Plate Mono", wm-font-1-2, inherit');
  });

  it('are found in time that grows with the text alone, whatever it holds', () => {
    const {page} = pageWithFaces(), loader = loadStyleFonts(page), many = 100_000;
    loader.named(project({fonts: [{family: 'Plate Mono', asset: 'face'}]}));
    const hostile = [' '.repeat(many), '('.repeat(many), '"'.repeat(many), '/*'.repeat(many), 'a{'.repeat(many), 'font:'.repeat(many), `font:${' '.repeat(many)}x`, `font: ${'a '.repeat(many)}`,
      `font: ${'1 '.repeat(many)}`, `font:${','.repeat(many)}`, `font:${'var(--a,'.repeat(many)}`, `font: ${'!'.repeat(many)}`, `${'-'.repeat(many)}:x`, `font:"${'\\"'.repeat(many)}`,
      `font:${'"\\'.repeat(many)}`, '\\'.repeat(many), 'url('.repeat(many), `url(${'\\)'.repeat(many)}`, `${'"\n'.repeat(many)}`, `${'a'.repeat(many)} x`, `font:${'var(--'.repeat(many)}`,
      Array.from({length: many / 10}, (_, index) => `--a${index}:var(--a${index + 1});`).join('') + 'font:var(--a0)'];
    for (const text of hostile) {
      const start = performance.now();
      loader.css(text);
      expect(performance.now() - start, `${text.slice(0, 8)}, ${text.length} characters`).toBeLessThan(1000);
    }
  });
});

describe('a skin as a project keeps it (DEC-101)', () => {
  it('draws the controls whose contract names a skin kind', () => {
    expect(SKINNED_CONTROL_KINDS).toEqual(['button', 'toggle', 'slider', 'dial', 'message']);
    expect(SKINNED_CONTROL_KINDS.every(kind => CONTROL_KINDS.includes(kind))).toBe(true);
    expect(SKIN_LAYER_KINDS).toContain('strip');
  });

  it('is the kit\'s reading of it, less every paint that would load or outrank', () => {
    const skin = styleSkin({width: 10, height: 10, onload: 'x', layers: [
      {kind: 'shape', name: 'a', path: 'M0 0h1', fill: 'url(https://elsewhere.test/p.svg#paint)', stroke: 'red'},
      {kind: 'shape', name: 'b', path: 'M0 0h1', fill: 'red !important', stroke: 'u\\72l(x)'},
      {kind: 'text', name: 'c', color: 'image-set("x.png" 1x)', font: 'Plate Mono; } * { display: none'},
      {kind: 'fill', name: 'd', color: 'url(x)'},
      {kind: 'fill', name: 'e', asset: 'cap', direction: 'right'},
      {kind: 'image', asset: 'https://elsewhere.test/a.png'},
      {kind: 'script', src: 'x.js'},
    ]})!;
    expect(skin.layers).toEqual([
      {kind: 'shape', name: 'a', path: 'M0 0h1', stroke: 'red'},
      {kind: 'shape', name: 'b', path: 'M0 0h1'},
      {kind: 'text', name: 'c'},
      {kind: 'fill', name: 'e', asset: 'cap', direction: 'right'},
      // An asset is a name: this one is declared by no project, so it will draw nothing.
      {kind: 'image', asset: 'https://elsewhere.test/a.png'},
    ]);
    expect(Object.isFrozen(skin) && Object.isFrozen(skin.layers) && Object.isFrozen(skin.layers[0])).toBe(true);
    expect(skinAssetIds(skin)).toEqual(['cap', 'https://elsewhere.test/a.png']);
    expect(skinAssetIds(styleSkin(DIAL)!)).toEqual(['plate', 'cap']);
    for (const value of [undefined, null, 'dial.png', [], {}, {width: 10, height: 10}]) expect(styleSkin(value)).toBeUndefined();
  });

  it('is kept by control kind in layout.skins and for one box in its config (STYLE-A10)', () => {
    const themed = withComponentSkin(withComponentSkin(project(), 'dial', DIAL), 'toggle', SWITCH);
    expect(themed.layout.skins).toEqual({dial: DIAL, toggle: SWITCH});
    expect(Object.keys(componentSkins(themed))).toEqual(['dial', 'toggle']);
    expect(componentSkins(themed).dial).toEqual(styleSkin(DIAL));
    expect(parseModuleProject(serializeModuleProject(themed))).toEqual(themed);
    // Removing the last drops the key, so a project without skins is the project it was.
    expect(withComponentSkin(withComponentSkin(themed, 'dial', undefined), 'toggle', undefined)).toEqual(project());
    expect(() => withComponentSkin(project(), 'number', DIAL)).toThrow(/takes no skin/);
    expect(() => withComponentSkin(project(), 'knob', DIAL)).toThrow(/takes no skin/);
    // What a file holds under another name, or what is no skin, is not drawn.
    const odd = project({skins: {dial: {width: 'wide'}, number: DIAL, mixer: DIAL, slider: PLAIN} as never});
    expect(Object.keys(componentSkins(odd))).toEqual(['slider']);

    const config = withOwnSkin({control: 'dial'}, PLAIN);
    expect(config).toEqual({control: 'dial', skin: PLAIN});
    expect(ownSkin(config)).toEqual(styleSkin(PLAIN));
    expect(withOwnSkin(config, undefined)).toEqual({control: 'dial'});
    expect(ownSkin({skin: 'dial.png'})).toBeUndefined();
  });

  it('is the box\'s own, else the theme\'s for its kind, and set aside while the box inherits (STYLE-A5)', () => {
    const theme = componentSkins(withComponentSkin(project(), 'dial', DIAL));
    expect(controlSkin('dial', {}, theme)).toEqual(styleSkin(DIAL));
    expect(controlSkin('dial', {skin: PLAIN}, theme)).toEqual(styleSkin(PLAIN));
    // A box that inherits takes its component's theme, and keeps its own in its record.
    expect(controlSkin('dial', {skin: PLAIN, styling: 'inherit'}, theme)).toEqual(styleSkin(DIAL));
    expect(controlSkin('toggle', {}, theme)).toBeUndefined();
    expect(controlSkin('number', {skin: PLAIN}, {number: styleSkin(PLAIN)!})).toBeUndefined();
  });

  it('gives a control its design size as its natural one', () => {
    expect(controlSize('dial', {})).toEqual({width: 48, height: 64});
    expect(controlSize('dial', {}, styleSkin(DIAL))).toEqual({width: 64, height: 80});
    expect(controlSize('dial', {}, {width: 0, height: 80})).toEqual({width: 48, height: 64});
  });

  it('makes a dial with a name under it taller by the name\'s line, with a skin or without (DEC-103)', async () => {
    expect(controlCaption({caption: ' Cutoff '})).toBe('Cutoff');
    for (const none of [{}, {caption: ''}, {caption: '  '}, {caption: 7}, {caption: 'x'.repeat(65)}]) expect(controlCaption(none)).toBeUndefined();
    expect(controlSize('dial', {caption: 'Cutoff'})).toEqual({width: 48, height: 78});
    expect(controlSize('dial', {caption: 'Cutoff'}, styleSkin(DIAL))).toEqual({width: 64, height: 94});
    // Only a dial has one.
    expect(controlSize('slider', {caption: 'Cutoff'})).toEqual(controlSize('slider', {}));
    const named = parseModuleProject({schema: 'webmusic.module-project', version: 1, id: 'named', contexts: [{id: 'root'}],
      modules: [
        {id: 'cutoff', contextId: 'root', label: 'cutoff', plugin: {id: 'webmusic.number', version: '1.0.0'}, config: {control: 'dial', min: 0, max: 127, value: 64, caption: 'Cutoff'}},
        {id: 'drive', contextId: 'root', label: 'drive', plugin: {id: 'webmusic.number', version: '1.0.0'}, config: {control: 'dial', min: 0, max: 127, value: 64}},
      ],
      connections: [], layout: {modules: [], presentation: [{moduleId: 'cutoff', x: 0, y: 0}, {moduleId: 'drive', x: 48, y: 0}]}});
    const host = document.createElement('div');
    document.body.append(host);
    const handle = mountComponent(host, named, {audio: new ModuleAudioEnvironment({context: new FakeAudioContext() as unknown as BaseAudioContext}), onError: () => {}});
    handles.push(handle);
    await handle.ready;
    const [cutoff, drive] = [...host.querySelectorAll<HTMLElement>('.wmc__item')];
    expect([cutoff!.style.height, drive!.style.height]).toEqual(['78px', '64px']);
    expect(cutoff!.querySelector('[part~="dial-caption"]')!.textContent).toBe('Cutoff');
    expect(drive!.querySelector('[part~="dial-caption"]')).toBeNull();
  });

  it('declares its named layers as parts, in the states of its root', () => {
    const contract = skinStyleContract([styleSkin(DIAL)!, styleSkin(SWITCH)!, styleSkin({width: 4, height: 4, layers: [{kind: 'shape', name: 'cap', path: 'M0 0h1'}]})!]);
    expect(contract.name).toBe('skin');
    expect(contract.parts.map(item => item.name)).toEqual(['skin-root', 'skin-layer', 'skin-layer-plate', 'skin-layer-cap', 'skin-layer-value', 'skin-layer-film', 'skin-layer-lamp']);
    const named = (name: string) => contract.parts.find(item => item.name === `skin-layer-${name}`)!;
    expect(named('value').kind).toBe('text');
    expect(named('lamp')).toMatchObject({kind: 'shape', states: ['on', 'disabled']});
    // A layer the value turns keeps its transform, under whichever skin shares the name.
    expect(named('cap').driven).toEqual(['transform']);
    expect(skinStyleContract([styleSkin({width: 4, height: 4, layers: [{kind: 'shape', name: 'cap', path: 'M0 0h1'}]})!, styleSkin(DIAL)!]).parts.find(item => item.name === 'skin-layer-cap')!.driven).toEqual(['transform']);
    expect(isRuleDeclaration(named('cap'), 'transform', 'scale(2)')).toBe(false);
    expect(isRuleDeclaration(named('cap'), 'opacity', '.5')).toBe(true);
    expect(isRuleDeclaration(named('value'), 'font-family', '"Plate Mono", monospace')).toBe(true);
    // An arc is drawn to the value by its dash, which a rule therefore cannot set; its paint a rule can (DEC-103).
    const ring = skinStyleContract([styleSkin({width: 48, height: 48, layers: [{kind: 'arc', name: 'ring', radius: 20, from: -135, to: 135, stroke: 'teal'}]})!]).parts.find(item => item.name === 'skin-layer-ring')!;
    expect([ring.kind, ring.driven]).toEqual(['shape', ['stroke-dasharray']]);
    expect(isRuleDeclaration(ring, 'stroke-dasharray', '1 2')).toBe(false);
    expect(isRuleDeclaration(ring, 'stroke', 'gold')).toBe(true);
    expect(skinStyleContract().parts.map(item => item.name)).toEqual(['skin-root', 'skin-layer']);
    expect(Object.isFrozen(contract)).toBe(true);
  });
});

describe('a mounted component\'s skins (DEC-101)', () => {
  it('draws every control of a kind with the theme\'s skin and keeps what the control is', async () => {
    const {box, hrefs} = await mount(project({skins: {dial: DIAL, toggle: SWITCH}}));
    for (const id of ['cutoff', 'resonance']) {
      const knob = box(id).querySelector<HTMLElement>('[part~="knob-root"]')!;
      expect(knob.getAttribute('role')).toBe('slider');
      expect(knob.getAttribute('aria-label')).toBe(id);
      expect(knob.dataset.skinned).toBe('true');
      expect(box(id).querySelector('[part~="knob-arc"]')).toBeNull();
      expect(skinOf(box(id))!.getAttribute('viewBox')).toBe('0 0 64 80');
      // Each picture is the declared asset's address, resolved from the page.
      expect(hrefs(id)).toEqual(['https://example.test/app/skins/plate.svg', 'https://example.test/app/skins/cap.png']);
    }
    expect(box('cutoff').querySelector('[part~="knob-root"]')!.getAttribute('aria-valuenow')).toBe('0.503937');
    expect(layer(box('cutoff'), 'value')!.textContent).toBe('64');
    expect(layer(box('resonance'), 'value')!.textContent).toBe('20');
    const toggle = box('bypass').querySelector('button')!;
    expect(toggle.getAttribute('aria-pressed')).toBe('false');
    expect(hrefs('bypass')).toEqual(['https://example.test/app/skins/strip']);
    // A kind with no skin, a kind no skin draws, and a component keep their own drawing.
    expect(skinOf(box('level'))).toBeNull();
    expect(box('level').querySelector('[part~="fader-thumb"]')).not.toBeNull();
    expect(skinOf(box('tempo'))).toBeNull();
    expect(skinOf(box('meter'))).toBeNull();
  });

  it('gives a box its author did not size the skin\'s size, and leaves a sized one alone', async () => {
    const {box} = await mount(project({skins: {dial: DIAL}}));
    expect([box('cutoff').style.width, box('cutoff').style.height]).toEqual(['64px', '80px']);
    expect([box('resonance').style.width, box('resonance').style.height]).toEqual(['96px', '60px']);
    expect([box('bypass').style.width, box('bypass').style.height]).toEqual(['32px', '32px']);
  });

  it('draws one box with its own skin over the theme\'s, and with the theme\'s while that box inherits (STYLE-A5)', async () => {
    const own = await mount(project({skins: {dial: DIAL}}, {cutoff: {skin: PLAIN}}));
    expect(layer(own.box('cutoff'), 'dot')).not.toBeNull();
    expect(layer(own.box('cutoff'), 'cap')).toBeNull();
    expect(layer(own.box('resonance'), 'cap')).not.toBeNull();
    const inheriting = await mount(project({skins: {dial: DIAL}}, {cutoff: {skin: PLAIN, styling: 'inherit'}}));
    expect(layer(inheriting.box('cutoff'), 'dot')).toBeNull();
    expect(layer(inheriting.box('cutoff'), 'cap')).not.toBeNull();
  });

  it('shows nothing a project does not declare as an image (STYLE-A8)', async () => {
    const skin = {width: 20, height: 20, layers: [
      {kind: 'image', name: 'undeclared', asset: 'https://elsewhere.test/a.png'}, {kind: 'image', name: 'font', asset: 'face'}, {kind: 'image', name: 'piece', asset: 'piece'},
      {kind: 'strip', name: 'missing', asset: 'nothing', frames: 4}, {kind: 'image', name: 'known', asset: 'cap'},
      {kind: 'shape', name: 'paint', path: 'M0 0h1', fill: 'url(https://elsewhere.test/p.svg#g)'},
    ]};
    const {box, hrefs, host} = await mount(project({skins: {dial: skin}}));
    expect(hrefs('cutoff')).toEqual(['https://example.test/app/skins/cap.png']);
    expect([...box('cutoff').querySelectorAll('[part~="skin-layer"]')].map(node => node.getAttribute('part'))).toEqual(['skin-layer skin-layer-known', 'skin-layer skin-layer-paint']);
    expect(layer(box('cutoff'), 'paint')!.getAttribute('fill')).toBe('currentColor');
    expect(host.innerHTML).not.toContain('elsewhere.test');
  });

  it('writes none for a component that inherits its style, and brings them back in place (STYLE-A5)', async () => {
    const {handle, box} = await mount(project({skins: {dial: DIAL}}, {bypass: {skin: SWITCH}}), {styling: 'inherit'});
    expect(skinOf(box('cutoff'))).toBeNull();
    expect(box('cutoff').querySelector('[part~="knob-arc"]')).not.toBeNull();
    expect(skinOf(box('bypass'))).toBeNull();
    expect([box('cutoff').style.width, box('cutoff').style.height]).toEqual(['48px', '64px']);
    handle.setStyling('own');
    expect(layer(box('cutoff'), 'cap')).not.toBeNull();
    expect(layer(box('bypass'), 'film')).not.toBeNull();
    expect([box('cutoff').style.width, box('cutoff').style.height]).toEqual(['64px', '80px']);
    // The value is the module's: the control mounted again shows it.
    expect(layer(box('cutoff'), 'value')!.textContent).toBe('64');
    handle.setStyling('inherit');
    expect(skinOf(box('cutoff'))).toBeNull();
    expect(box('cutoff').querySelector('[part~="knob-root"]')!.getAttribute('aria-valuenow')).toBe('0.503937');
    expect([box('cutoff').style.width, box('cutoff').style.height]).toEqual(['48px', '64px']);
  });

  it('shows another project\'s skins in place, and mounts again only the controls whose skin changed', async () => {
    const first = project({skins: {dial: DIAL}});
    const {handle, box, hrefs} = await mount(first);
    const before = {cutoff: box('cutoff').querySelector('[part~="knob-root"]'), resonance: box('resonance').querySelector('[part~="knob-root"]'), bypass: box('bypass').querySelector('button')};
    // One box gains its own skin; the toggle gains the theme's; the other dial keeps what it had.
    handle.restyle(project({skins: {dial: DIAL, toggle: SWITCH}}, {cutoff: {skin: PLAIN}}));
    expect(layer(box('cutoff'), 'dot')).not.toBeNull();
    expect(box('cutoff').querySelector('[part~="knob-root"]')).not.toBe(before.cutoff);
    expect(box('resonance').querySelector('[part~="knob-root"]')).toBe(before.resonance);
    expect(box('bypass').querySelector('button')).not.toBe(before.bypass);
    expect([box('cutoff').style.width, box('cutoff').style.height]).toEqual(['30px', '30px']);
    // The same picture under another address is another drawing.
    handle.restyle(project({skins: {dial: DIAL}}, {}, ASSETS.map(asset => asset.id === 'cap' ? {...asset, uri: 'skins/cap-2.png'} : asset)));
    expect(hrefs('resonance')).toEqual(['https://example.test/app/skins/plate.svg', 'https://example.test/app/skins/cap-2.png']);
    expect(skinOf(box('bypass'))).toBeNull();
    expect(box('bypass').querySelector('button')!.getAttribute('aria-pressed')).toBe('false');
    // No skins at all: every control draws itself again.
    handle.restyle(project());
    expect(skinOf(box('cutoff'))).toBeNull();
    expect(box('cutoff').querySelector('[part~="knob-arc"]')).not.toBeNull();
    expect([box('cutoff').style.width, box('cutoff').style.height]).toEqual(['48px', '64px']);
  });

  it('lets a rule name a skin\'s layers: the theme those of every skin shown, a box its own', async () => {
    const rules = [
      // A text layer is text: its colour is `color`, which its fill follows unless the skin gave it one.
      {part: 'skin-layer-value', declarations: {color: 'crimson', fill: 'red', 'font-family': '"Plate Mono", monospace'}},
      {part: 'skin-layer-lamp', state: 'on', declarations: {fill: 'lime'}},
      {part: 'skin-layer-cap', declarations: {transform: 'scale(2)', opacity: '.9'}},
      {part: 'skin-layer-nowhere', declarations: {fill: 'red'}},
      {part: 'skin-root', state: 'disabled', declarations: {opacity: '.4'}},
    ];
    const {host, css, box} = await mount(project({skins: {dial: DIAL}, rules}, {bypass: {skin: SWITCH, rules: [{part: 'skin-layer-film', declarations: {opacity: '.5'}}, {part: 'skin-layer-cap', declarations: {opacity: '.1'}}]}}));
    const scope = host.querySelector<HTMLElement>('.wmc')!.dataset.wmc!, bypass = box('bypass').dataset.wmcBox!;
    const within = (selector: string) => `:where([data-wmc="${scope}"]${selector}, [data-wmc="${scope}"] ${selector})`;
    expect(css().split('\n')).toEqual([
      `${within('[part~="skin-layer-value"]')} { color: crimson; font-family: "Plate Mono", monospace; }`,
      `${within('[part~="skin-layer-cap"]')} { opacity: .9; }`,
      `${within('[part~="skin-root"][data-on="true"] [part~="skin-layer-lamp"]')} { fill: lime; }`,
      `${within('[part~="skin-root"][data-disabled="true"]')} { opacity: .4; }`,
      `:where([data-wmc-box="${bypass}"][part~="skin-layer-film"], [data-wmc-box="${bypass}"] [part~="skin-layer-film"]) { opacity: .5; }`,
    ]);
    expect(layer(box('cutoff'), 'value')!.matches(`[data-wmc="${scope}"] [part~="skin-layer-value"]`)).toBe(true);
  });

  it('writes a rule\'s picture as the declared asset\'s address', async () => {
    const rules = [{part: 'component-box', declarations: {'background-image': 'asset(plate)', 'background-size': 'cover'}}, {part: 'component-root', declarations: {background: 'asset(piece)'}}];
    const {css, handle} = await mount(project({rules}));
    expect(css()).toContain('background-image: url("https://example.test/app/skins/plate.svg"); background-size: cover;');
    expect(css()).not.toContain('component-root');
    // Another project's assets: the same rule shows the picture that one declares, or none.
    handle.restyle(project({rules}, {}, [{id: 'plate', uri: 'skins/brass.png'}]));
    expect(css()).toContain('url("https://example.test/app/skins/brass.png")');
    handle.restyle(project({rules}, {}, []));
    expect(css()).not.toContain('url(');
  });

  it('loads the theme\'s fonts while it shows its own style, under names no text of the page has, and takes them back when it goes', async () => {
    const faces = new Set<{family: string; source: string}>();
    class Face { constructor(readonly family: string, readonly source: string) {} load() { return Promise.resolve(this); } }
    vi.stubGlobal('FontFace', Face);
    Object.defineProperty(document, 'fonts', {value: faces, configurable: true});
    try {
      const fonts = [{family: 'Plate Mono', asset: 'face'}, {family: 'Not A Font', asset: 'cap'}, {family: 'Gone', asset: 'undeclared'}];
      const styled = {fonts, style: {'--wm-font-mono': '"Plate Mono", monospace'}, rules: [{part: 'component-root', declarations: {'font-family': 'Plate Mono'}}],
        skins: {dial: {width: 20, height: 20, layers: [{kind: 'text', name: 'value', font: 'Plate Mono'}]}}};
      const {handle, host, box} = await mount(project(styled, {tempo: {style: {'--wm-font-mono': 'Plate Mono'}}}));
      expect([...faces].map(face => face.source)).toEqual(['url("https://example.test/app/fonts/plate.woff2")']);
      const name = [...faces][0]!.family, sheets = () => [...host.querySelectorAll('style')].map(style => style.textContent).join('\n');
      expect(name).toMatch(/^wm-font-\d+-1$/);
      // The theme, a box, a rule and a skin's text are drawn with it.
      const token = (element: Element | null) => (element as HTMLElement).style.getPropertyValue('--wm-font-mono');
      expect(token(host.querySelector('[data-wmc]'))).toBe(`${name}, monospace`);
      expect(token(host.querySelector('[data-wmc-module="tempo"]'))).toBe(name);
      expect(sheets()).toContain(`font-family: ${name};`);
      expect(layer(box('cutoff'), 'value')!.getAttribute('style') ?? layer(box('cutoff'), 'value')!.outerHTML).toContain(name);
      expect(handle.withFonts('p { font: 12px "Plate Mono" }')).toBe(`p { font: 12px ${name} }`);
      // The project keeps the author's names, and nothing of the component says them.
      const saved = handle.runtime.exportProject();
      expect([saved.layout.fonts, saved.layout.style, saved.layout.rules, saved.layout.skins]).toEqual([styled.fonts, styled.style, styled.rules, styled.skins]);
      expect(host.innerHTML).not.toContain('Plate Mono');
      handle.setStyling('inherit');
      expect(faces.size).toBe(0);
      handle.setStyling('own');
      expect([...faces].map(face => face.family)).toEqual([name]);
      handle.restyle(project());
      expect(faces.size).toBe(0);
      expect(handle.withFonts('p { font: 12px "Plate Mono" }')).toBe('p { font: 12px "Plate Mono" }');
      handle.restyle(project({fonts, style: {'--wm-font-mono': 'Plate Mono'}}));
      expect([[...faces].map(face => face.family), token(host.querySelector('[data-wmc]'))]).toEqual([[name], name]);
      // Another component with the same font has it under a name of its own, and keeps it.
      const other = await mount(project({fonts}));
      expect(new Set([...faces].map(face => face.family)).size).toBe(2);
      handle.destroy();
      expect([...faces].map(face => face.family)).not.toContain(name);
      expect(faces.size).toBe(1);
      other.handle.destroy();
      expect(faces.size).toBe(0);
    } finally { delete (document as unknown as {fonts?: unknown}).fonts; }
  });

  it('draws a picture a host loads when it arrives', async () => {
    vi.stubGlobal('URL', Object.assign(URL, {createObjectURL: () => 'blob:cap', revokeObjectURL: () => {}}));
    const asked: string[] = [];
    const {box, hrefs, errors} = await mount(project({skins: {dial: {width: 20, height: 20, layers: [{kind: 'image', name: 'cap', asset: 'cap'}]}}}), {
      resolveAsset: asset => { asked.push(asset.id); return new Blob(['png'], {type: 'image/png'}); },
    });
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(asked).toEqual(['cap']);
    expect(hrefs('cutoff')).toEqual(['blob:cap']);
    expect(hrefs('resonance')).toEqual(['blob:cap']);
    expect(box('cutoff').querySelector('[part~="knob-root"]')!.getAttribute('aria-valuenow')).toBe('0.503937');
    expect(errors).toEqual([]);
  });
});

describe('an exported component\'s skins (DEC-101, STYLE-A9)', () => {
  it('carries its skins, fonts and rules in its project and its pictures as bytes, and shows them', async () => {
    const png = componentAssetDataUri('skins/cap.png', new Uint8Array([137, 80, 78, 71]));
    const svg = componentAssetDataUri('skins/plate.svg', new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>'));
    const woff = componentAssetDataUri('fonts/plate.woff2', new Uint8Array([119, 79, 70, 50]));
    expect([png, svg, woff].map(uri => uri.slice(0, uri.indexOf(';')))).toEqual(['data:image/png', 'data:image/svg+xml', 'data:font/woff2']);
    const source = project({skins: {dial: DIAL}, fonts: [{family: 'Plate Mono', asset: 'face'}], rules: [{part: 'component-box', declarations: {'background-image': 'asset(plate)'}}]}, {bypass: {skin: SWITCH}});
    const embedded = {'skins/cap.png': png, 'skins/plate.svg': svg, 'fonts/plate.woff2': woff};
    const file = componentStandaloneModuleSource(source, {tag: 'skinned-synth', runtime: 'var WebMusicComponent = {};', assets: embedded});
    expect(file).toContain('"skins"');
    expect(file).toContain('"fonts"');
    expect(file).toContain('"asset": "cap"');
    expect(file).toContain(png);
    expect(file).toContain(woff);
    // What the file does not hold is still said in it.
    expect(file).toContain('//   skins/strip');
    expect(file).not.toContain('//   skins/cap.png');

    // The element it defines is given the bytes as `embedded`: the pictures are read from them, not from an address.
    const {hrefs, css} = await mount(source, {embedded});
    expect(hrefs('cutoff')).toEqual([svg, png]);
    expect(css()).toContain(`background-image: url("${svg}");`);
    // An asset left out of the file is read from its address, as a score left out is.
    expect(hrefs('bypass')).toEqual(['https://example.test/app/skins/strip']);
  });
});
