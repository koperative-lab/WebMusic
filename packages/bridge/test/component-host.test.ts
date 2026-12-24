// @vitest-environment jsdom
// What a host that places the packages' Components asks of the Bridge
// (DEC-094): the asset roles of a new box, the colours an inheriting box sets
// aside, and the shared roles, which are the UI Kit's own list.
import path from 'node:path';
import {afterEach, describe, expect, it} from 'vitest';
import {ModuleAudioEnvironment, parseModuleProject} from '@webmusic/kernel/module';
import {THEME_TOKENS as KIT_TOKENS} from '@webmusic/ui';
import {COMPONENT_PLUGIN_VERSION, OFFICIAL_COMPONENTS, componentAssetRoles, findComponentManifest, isColorAttribute} from '../src/component';
import {THEME_TOKENS, componentSettings, mountComponent, themeToken, type ComponentHandle, defineManifestElement} from '../src/component/element';
import {FakeAudioContext} from '../../../test/web-audio';
import {fixedFocusOutlines, literalLineWidths, singleSchemeFallbacks} from '../../../test/style-fallbacks';

const handles: ComponentHandle[] = [];
afterEach(() => { for (const handle of handles.splice(0)) handle.destroy(); document.body.replaceChildren(); });
const environment = () => new ModuleAudioEnvironment({context: new FakeAudioContext() as unknown as BaseAudioContext});

describe('the asset roles of a new box (DEC-094)', () => {
  const sources = {score: 'arabesque-midi', clip: 'arabesque-wav'};

  it('names the host\'s asset under the role the manifest plays', () => {
    expect(componentAssetRoles(findComponentManifest('player')!, sources)).toEqual({source: 'arabesque-midi'});
    expect(componentAssetRoles(findComponentManifest('track')!, sources)).toEqual({source: 'arabesque-wav'});
  });

  it('numbers a playlist\'s entries from one, the clip once unless the host lists them', () => {
    const playlist = findComponentManifest('playlist')!;
    expect(componentAssetRoles(playlist, sources)).toEqual({entry1: 'arabesque-wav'});
    expect(componentAssetRoles(playlist, {...sources, entries: ['arabesque-wav', 'arabesque-mp3']})).toEqual({entry1: 'arabesque-wav', entry2: 'arabesque-mp3'});
    expect(componentAssetRoles(playlist, {entries: []})).toBeUndefined();
  });

  it('gives nothing for a component that plays no asset, or whose kind the host has none for', () => {
    expect(componentAssetRoles(findComponentManifest('meter')!, sources)).toBeUndefined();
    expect(componentAssetRoles(findComponentManifest('player')!, {clip: 'arabesque-wav'})).toBeUndefined();
    expect(componentAssetRoles(findComponentManifest('track')!, {})).toBeUndefined();
  });

  it('covers every manifest that plays an asset', () => {
    const playing = OFFICIAL_COMPONENTS.filter(manifest => manifest.asset);
    expect(playing.length).toBeGreaterThan(0);
    for (const manifest of playing) {
      const roles = componentAssetRoles(manifest, sources)!;
      expect(Object.keys(roles).every(role => role.startsWith(manifest.asset!.role)), manifest.name).toBe(true);
      expect(Object.isFrozen(roles)).toBe(true);
    }
  });
});

describe('a colour an attribute gives, under inherit (DEC-094)', () => {
  it('tells a colour from a kind of colouring', () => {
    expect(['color', 'note-color', 'active-note-color', 'wave-color', 'background-color'].every(isColorAttribute)).toBe(true);
    expect(['scheme', 'theme', 'color-map', 'color-mode', 'colormap', 'type', 'height'].some(isColorAttribute)).toBe(false);
  });

  it('sets it aside with the box\'s style and keeps what the box does', () => {
    const roll = findComponentManifest('roll')!;
    defineManifestElement(roll);
    const config = {attributes: {'note-color': '#c00000', 'active-note-color': '#00c000', snap: '1/8'}, style: {'--wm-score-grid-note': 'teal'}};
    expect(componentSettings(roll, config).attributes).toEqual(config.attributes);
    expect(componentSettings(roll, {...config, styling: 'inherit'})).toEqual({attributes: {snap: '1/8'}, style: {}});
  });

  it('takes it off the Element of a component that inherits and gives it back, in place', async () => {
    const roll = findComponentManifest('roll')!;
    const project = parseModuleProject({schema: 'webmusic.module-project', version: 1, id: 'arabesque-roll', contexts: [{id: 'root'}],
      modules: [{id: 'roll', contextId: 'root', label: 'roll', plugin: {id: roll.plugin, version: COMPONENT_PLUGIN_VERSION}, config: {attributes: {'note-color': '#c00000', snap: '1/8'}}}],
      connections: [], layout: {modules: [], presentation: [{moduleId: 'roll', x: 0, y: 0}]}});
    const host = document.createElement('div');
    document.body.append(host);
    const handle = mountComponent(host, project, {audio: environment(), onError: () => {}});
    handles.push(handle);
    await handle.ready;
    const element = host.querySelector('score-grid')!;
    const read = () => [element.getAttribute('note-color'), element.getAttribute('snap')];
    expect(read()).toEqual(['#c00000', '1/8']);
    handle.setStyling('inherit');
    expect(read()).toEqual([null, '1/8']);
    handle.setStyling('own');
    expect(read()).toEqual(['#c00000', '1/8']);
    expect(host.querySelector('score-grid')).toBe(element);
    // Inheriting changes what is shown, not what is saved.
    handle.setStyling('inherit');
    expect((await handle.save()).modules[0]!.config).toEqual({attributes: {'note-color': '#c00000', snap: '1/8'}});
  });
});

describe('the shared roles (DEC-094)', () => {
  it('are the UI Kit\'s own list', () => {
    expect(THEME_TOKENS).toBe(KIT_TOKENS);
    expect(themeToken('--wm-accent')).toBe(KIT_TOKENS.find(token => token.name === '--wm-accent'));
  });

  it('leave no token of the Bridge ending in one grey', () => {
    expect(singleSchemeFallbacks(path.resolve(process.cwd(), 'src'))).toEqual([]);
  });

  it('reach every border the Bridge draws, but the frame of a component, which boxes are placed by, and every outline of the focus', () => {
    expect(literalLineWidths(path.resolve(process.cwd(), 'src'))).toEqual([]);
    expect(fixedFocusOutlines(path.resolve(process.cwd(), 'src'))).toEqual([]);
  });
});
