// @vitest-environment jsdom
// Projects saved by the published 0.4.0.
//
// It wrote the files under `fixtures/` itself: its browser build mounted three projects in Chromium, on a page with
// one MIDI input and one MIDI output, moved a few parameters and gave what `save()` returns, kept here one entry a
// line. `everything` holds each module type and each official component it offered, with settings, colours, sizes,
// cords, mappings, macros and automation away from their defaults; `listening` and `playing` are two ordinary ones.
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {ModuleAudioEnvironment, ModuleProjectRuntime, ProjectPluginRegistry, parseModuleProject, type ModuleProject, type ProjectJsonObject, type ProjectModuleLayout, type ProjectModuleRecord} from '@webmusic/kernel/module';
import {createAudioClip} from '@webmusic/audio';
import {Duration, Pitch, Rational, ScoreBuilder, VoiceId} from '@webmusic/score';
import {COMPONENT_PLUGIN_VERSION, ComponentSurfaces, OFFICIAL_COMPONENTS, componentContents, componentModuleSource, componentResources, createComponentPlugins, findComponentManifest, migrateBufferViews, readComponentProject} from '../src/component';
import {defineComponentElement, defineComponentElements, mountComponent, type ComponentHandle} from '../src/component/element';
import {mountApp} from '../src/app';
import {Arrangement} from '../src/arrangement';
import {FakeAudioContext, FakeAudioNode} from '../../../test/web-audio';
import everything from './fixtures/saved-by-0.4.0-everything.json';
import listening from './fixtures/saved-by-0.4.0-listening.json';
import playing from './fixtures/saved-by-0.4.0-playing.json';

class Context extends FakeAudioContext {
  readonly createChannelSplitter = vi.fn(() => new FakeAudioNode(this));
  readonly createChannelMerger = vi.fn(() => new FakeAudioNode(this));
  readonly createMediaStreamSource = vi.fn(() => new FakeAudioNode(this));
}
const files = {everything, listening, playing} as unknown as Record<string, ModuleProject>;

const handles: {destroy(): void}[] = [];
beforeEach(() => {
  const port = (id: string, name: string) => ({id, name, manufacturer: 'test', onmidimessage: null, send() {}, addEventListener() {}, removeEventListener() {}});
  vi.stubGlobal('navigator', Object.assign(Object.create(navigator) as object, {
    mediaDevices: {getUserMedia: async () => { throw new Error('nothing was pressed'); }},
    requestMIDIAccess: async () => ({inputs: new Map([['in', port('in', 'Keys')]]), outputs: new Map([['out', port('out', 'Synth')]]), addEventListener() {}, removeEventListener() {}}),
  }));
  vi.stubGlobal('WebSocket', class { send() {} close() {} addEventListener() {} removeEventListener() {} });
});
afterEach(() => { for (const handle of handles.splice(0)) handle.destroy(); document.body.replaceChildren(); vi.unstubAllGlobals(); });

// Small deterministic material, for tests only: what the assets of the files are loaded as.
const score = () => {
  const builder = new ScoreBuilder(), part = builder.newPartId();
  builder.addPart({id: part, name: 'Piano'});
  builder.addNote(part, {id: builder.newNoteId(), pitch: Pitch.parse('A4')!, onsetQuarters: new Rational(0), duration: Duration.quarter(), voice: VoiceId('v')});
  return builder.build();
};
const resolveAsset = async ({mediaType}: {readonly mediaType?: string}) => mediaType === 'audio/midi' ? score() : createAudioClip({sampleRate: 48_000, channelData: [new Float32Array(4800)]});
const modules = {createScriptWorker: () => ({onmessage: null, onerror: null, postMessage() {}, terminate() {}})};

async function open(project: unknown) {
  const host = document.createElement('div'), errors: unknown[] = [];
  document.body.append(host);
  const handle: ComponentHandle = mountComponent(host, project, {audio: new ModuleAudioEnvironment({context: new Context().native}), resolveAsset, modules, keepPosition: true, onError: error => errors.push(error)});
  handles.push(handle);
  await handle.ready;
  const cell = (id: string) => host.querySelector<HTMLElement>(`[data-wmc-module="${id}"]`);
  return {host, handle, errors, cell, element: (id: string) => cell(id)!.firstElementChild as HTMLElement};
}

/** One box as 0.4.0 saved it, and what this release reads: its record, its place on the canvas and the theme. */
const saved = (plugin: string, config: ProjectJsonObject = {}, style: Record<string, string> = {}, place: Partial<ProjectModuleLayout> = {}) => ({
  schema: 'webmusic.module-project', version: 1, id: 'box', contexts: [{id: 'root'}], assets: [], connections: [],
  modules: [{id: 'box', contextId: 'root', plugin: {id: plugin, version: '1.0.0'}, label: 'meter', config}],
  layout: {modules: [{moduleId: 'box', x: 0, y: 0, ...place}], style},
});
const read = (...box: Parameters<typeof saved>) => {
  const project = readComponentProject(saved(...box)), record = project.modules[0]!;
  return {...record, name: OFFICIAL_COMPONENTS.find(item => item.plugin === record.plugin.id)?.name, style: record.config.style as Record<string, string> | undefined, theme: project.layout.style ?? {}, at: project.layout.modules[0]!};
};

describe('a project saved by 0.4.0', () => {
  it.each(Object.entries(files))('opens with every module, box and cord, each as it was set, and is the same when it is saved and opened again (%s)', async (_, file) => {
    const {handle, errors, cell} = await open(file);
    expect(handle.runtime.snapshot().unresolved).toEqual([]);
    expect(errors).toEqual([]);
    const now = await handle.save();
    for (const key of ['contexts', 'assets', 'connections', 'modulations', 'macros', 'automation', 'session', 'mappings'] as const) expect(now[key], key).toEqual(file[key]);
    // The meter's spectrum in bars has a word of its own; everything else a box said, it says.
    const settings = (id: string, config: ProjectJsonObject) => id === 'meter-bars' ? {...config, attributes: {type: 'rta', bars: '24', scale: 'mel'}} : config;
    for (const record of file.modules) {
      expect(now.modules.find(item => item.id === record.id), record.id).toMatchObject({
        contextId: record.contextId, config: settings(record.id, record.config), params: record.params ?? {}, ...(record.assets ? {assets: record.assets} : {}),
      });
    }
    const placed = file.layout.presentation!;
    expect(placed.filter(place => !cell(place.moduleId)?.childElementCount)).toEqual([]);
    const given = placed.filter(place => place.width !== undefined);
    expect(given.map(place => [place.moduleId, cell(place.moduleId)!.style.width, cell(place.moduleId)!.style.height])).toEqual(given.map(place => [place.moduleId, `${place.width}px`, `${place.height}px`]));
    const again = await open(now);
    expect(again.handle.runtime.snapshot().unresolved).toEqual([]);
    expect(await again.handle.save()).toEqual(now);
  }, 30_000);

  it('gives each box the values, the colours, the range and the size it had', async () => {
    const {handle, cell, element} = await open(everything), {cell: heard} = await open(listening), {cell: played, element: note} = await open(playing);
    // A setting that is a parameter now starts where the file set it.
    const {modules: now} = await handle.save();
    const value = (id: string, param: string) => now.find(record => record.id === id)!.params?.[param];
    expect([value('keys', 'velocity'), value('scope', 'triggerLevel'), value('player', 'volume'), value('player', 'pan'), value('track', 'volume'), value('track', 'pan'), value('mixer', 'masterVolume')]).toEqual([64, 0.2, 0.6, -0.2, 0.5, 0.3, 0.7]);
    const colour = (box: HTMLElement, token: string) => box.style.getPropertyValue(token);
    // Its own colours…
    expect(colour(element('meter'), '--wm-audio-meter-foreground')).toBe('#c2388a');
    expect(colour(element('meter'), '--wm-audio-meter-background')).toBe('#fff7fb');
    expect(colour(element('level'), '--wm-audio-level-foreground')).toBe('#cc3311');
    expect(colour(element('transients'), '--wm-audio-transient-muted')).toBe('#99aabb');
    expect(colour(element('live'), '--wm-audio-live-surface-background')).toBe('#101418');
    expect(colour(element('intervals'), '--wm-score-interval-background')).toBe('#f6f3ea');
    // …and its component's, which one that sets its own aside takes as well.
    const theme = (box: HTMLElement) => box.closest<HTMLElement>('.wmc')!;
    expect(colour(theme(cell('meter-plain')!), '--wm-audio-meter-line')).toBe('var(--wm-meter-track)');
    expect(colour(theme(cell('meter-plain')!), '--wm-audio-meter-foreground')).toBe('var(--wm-accent)');
    expect(colour(element('meter-plain'), '--wm-audio-meter-foreground')).toBe('');
    expect(colour(theme(heard('transients')!), '--wm-audio-transient-foreground')).toBe('var(--wm-transient-analyzer-hit)');
    // The notes the keys play, and no clock beside a player that showed none.
    expect([element('keys').getAttribute('start'), element('keys').getAttribute('end')]).toEqual(['36', '84']);
    expect([note('keys').getAttribute('start'), note('keys').getAttribute('end')]).toEqual(['48', '72']);
    expect(note('player').getAttribute('time-control')).toBe('off');
    // Room for a box that says no size: what 0.4.0 drew it in.
    const room = (box: HTMLElement | null) => [box!.style.width, box!.style.height];
    expect([heard('spectrum'), heard('scope'), heard('level'), heard('transients')].map(room)).toEqual([['288px', '261px'], ['288px', '325px'], ['288px', '259px'], ['288px', '225px']]);
    expect([played('chords'), played('intervals'), played('rhythm'), played('degrees')].map(room)).toEqual([['320px', '185px'], ['320px', '210px'], ['320px', '283px'], ['320px', '162px']]);
  });

  it('is written in this form once, wherever it is read, and a file of this form is left as it is', () => {
    for (const file of Object.values(files)) {
      const project = readComponentProject(file);
      expect(project.modules.filter(record => OFFICIAL_COMPONENTS.some(item => item.plugin === record.plugin.id)).every(record => record.plugin.version === COMPONENT_PLUGIN_VERSION)).toBe(true);
      expect(readComponentProject(project)).toEqual(project);
      expect(readComponentProject(JSON.stringify(project))).toEqual(project);
    }
    // The reader has the name it had when it only moved a buffer's waveform out of its box.
    expect(migrateBufferViews).toBe(readComponentProject);
    // What an export carries and what a level shows are this form's.
    expect(componentModuleSource(listening, {tag: 'arabesque-listening'})).not.toContain('audio-live-view');
    expect(componentResources(listening).plugins).toEqual([]);
    expect(componentContents(listening).map(item => item.record.id)).toEqual(['track', 'clip', 'live', 'meter', 'spectrum', 'scope', 'level', 'transients']);
  });

  it('keeps its boxes in a runtime of a host\'s own that restores it unread', async () => {
    const plugins = new ProjectPluginRegistry(), surfaces = new ComponentSurfaces();
    for (const plugin of createComponentPlugins({surfaces, modules})) plugins.register(plugin);
    const runtime = new ModuleProjectRuntime({audio: new ModuleAudioEnvironment({context: new Context().native}), plugins, connect: surfaces.connect, resolveAsset});
    await runtime.restore(parseModuleProject(listening));
    expect(runtime.snapshot().unresolved).toEqual([]);
    await runtime.dispose();
  });

  it('shows every component of an app that has no page', async () => {
    const host = document.createElement('div');
    document.body.append(host);
    const app = mountApp(host, listening, {component: {audio: new ModuleAudioEnvironment({context: new Context().native}), resolveAsset}});
    handles.push(app);
    await app.ready;
    expect(host.querySelectorAll('[data-type="component"] > *, [data-node^="c-"] > *').length).toBe(8);
    expect(host.querySelector('[data-wm-unplaced]')?.childElementCount).toBe(0);
  });

  it('opens as large as a project may be, where nothing can be written down for its boxes', () => {
    const count = (value: unknown): number => value && typeof value === 'object' ? Object.values(value).reduce<number>((sum, item) => sum + count(item), 1) : 1;
    /** A saved file of `nodes` values: a box with a colour, and a module that holds the rest of them in rows. */
    const file = (nodes: number) => {
      const box = parseModuleProject(saved('webmusic.surface.scope', {style: {'--wm-oscilloscope-foreground': 'red'}})), rows: number[][] = [[], [], [], [], []];
      const project = {...box, modules: [...box.modules, {id: 'rows', contextId: 'root', plugin: {id: 'webmusic.toggle', version: '1.0.0'}, config: {rows}}]};
      for (let left = nodes - count(project), row = 0; left > 0; left--, row++) rows[row % 5]!.push(0);
      return project;
    };
    expect(() => parseModuleProject(file(50_001))).toThrow('exceeds structural limits');
    expect(count(parseModuleProject(file(50_000)))).toBe(50_000);
    const project = readComponentProject(file(50_000));
    expect(project.modules[0]).toMatchObject({plugin: {id: 'webmusic.surface.scope', version: COMPONENT_PLUGIN_VERSION}, config: {style: {'--wm-oscilloscope-foreground': 'red'}}});
    expect(readComponentProject(project)).toEqual(project);
  });

  it('takes a style given to it while it is shown, in either form', async () => {
    const {handle, element} = await open(listening);
    handle.restyle({...listening, layout: {...listening.layout, style: {'--wm-meter-warning': '#aa7700'}}});
    expect(element('meter').closest<HTMLElement>('.wmc')!.style.getPropertyValue('--wm-audio-meter-warning')).toBe('var(--wm-meter-warning)');
  });
});

// The builds between 0.4.0 and this form wrote its version too, over boxes that were today's already.
describe('a file of the version of 0.4.0 whose boxes are today\'s', () => {
  type Edit = (project: ModuleProject) => ModuleProject;
  const official = (id: string) => OFFICIAL_COMPONENTS.some(item => item.plugin === id);
  const at = (version: string, project: ModuleProject): ModuleProject => ({...project, modules: project.modules.map(record => official(record.plugin.id) ? {...record, plugin: {...record.plugin, version}} : record)});
  const layout = (more: Partial<ModuleProject['layout']>): Edit => project => ({...project, layout: {...project.layout, ...more}});
  const tempo = (more: object): Edit => project => ({...project, session: {...project.session, tempo: {bpm: 90, beatsPerBar: 4, beatUnit: 4, ...more}}});
  const module = (id: string, config: ProjectJsonObject = {}): Edit => project => ({...project, modules: [...project.modules, {id: 'more', contextId: project.contexts[0]!.id, plugin: {id, version: '1.0.0'}, config}]});
  const binding: Edit = project => ({...project, bindings: [{id: 'wheel', source: {kind: 'cc', controller: 1}, target: {moduleId: project.modules[0]!.id, param: 'volume'}}]});
  /** What 0.4.0 refuses to open, or had not. */
  const SINCE: Record<string, Edit> = {
    'a binding': binding, 'a stage': layout({stage: {width: 640, height: 480}}), 'a style rule': layout({rules: [{part: 'component-root', declarations: {color: 'red'}}]}),
    'a skin': layout({skins: {knob: {kind: 'dial'}}}), 'a font': layout({fonts: [{family: 'Plate', asset: 'plate'}]}), 'a decoration': layout({decorations: [{id: 'title', type: 'text'}]}),
    'a page of an app': layout({page: {id: 'page', type: 'box', version: 2, children: []}}),
    'a downbeat': tempo({anchor: 0.5}), 'a change of tempo': tempo({changes: [{at: 8, bpm: 60}]}), 'a tempo that follows': tempo({follows: 'the recording'}),
    'a parameter it publishes': module('webmusic.parameter'), 'a canvas': module('webmusic.canvas'), 'a component 0.4.0 had not': module('webmusic.component.lanes'),
  };
  /** A box that has no parameters says nothing of which it is. */
  const silent = () => parseModuleProject(saved('webmusic.surface.spectrum', {}, {'--wm-surface-muted': 'gray'}));

  it('only says so, when its boxes saved their parameters', async () => {
    const boxes = ['webmusic.surface.keys', 'webmusic.component.score-player', 'webmusic.surface.scope', 'webmusic.surface.meter', 'webmusic.component.audio-clip'];
    const {handle} = await open({...silent(), modules: boxes.map((id, index) => ({id: `box${index || ''}`, contextId: 'root', plugin: {id, version: COMPONENT_PLUGIN_VERSION}, config: {}})),
      layout: {modules: boxes.map((_, index) => ({moduleId: `box${index || ''}`, x: 0, y: 400 * index})), style: {'--wm-accent': 'red', '--wm-surface-muted': 'gray'}}});
    const now = await handle.save();
    // A keyboard of 24 keys, a clock, an analyser as high as it draws itself and a meter in its own ink stay that.
    expect(readComponentProject(at('1.0.0', now))).toEqual(now);
    // One that a build since 0.4.0 could not open is still one of 0.4.0.
    const kept = readComponentProject(module('webmusic.component.audio-live-view')(at('1.0.0', now)));
    expect(kept.modules.map(record => [record.plugin.id, record.plugin.version])).toEqual([...boxes, 'webmusic.component.audio-live'].map(id => [id, COMPONENT_PLUGIN_VERSION]));
    expect(kept.modules.slice(0, -1)).toEqual(now.modules);
  });

  it.each(Object.entries(SINCE))('only says so where no box tells, when it holds %s', (_, add) => {
    expect(readComponentProject(add(silent()))).toEqual(parseModuleProject(at(COMPONENT_PLUGIN_VERSION, add(silent()))));
  });

  it('is known by a module of any type 0.4.0 had not, whether a runtime or its host registers that', () => {
    // The file that holds each type of 0.4.0 says which those are, so a type that is added later is not forgotten.
    const had = new Set(files.everything!.modules.map(({plugin}) => plugin.id)), types = [...createComponentPlugins({microphone() {}}).map(({id}) => id), Arrangement.type];
    expect(types.filter(id => !had.has(id))).toEqual(expect.arrayContaining(['webmusic.processor', 'webmusic.arrangement', 'webmusic.span']));
    for (const id of types) expect(readComponentProject(module(id)(silent())).layout.modules[0]!.height, id).toBe(had.has(id) ? 261 : undefined);
  });

  it('is one of 0.4.0 beside boxes of today, whatever the component they stand in holds', () => {
    const old = saved('webmusic.surface.meter', {style: {'--wm-meter-fill': 'red'}}), alone = readComponentProject(old).modules[0]!.config;
    const place = (add: Edit) => add(parseModuleProject({...old, modules: [...old.modules, {id: 'today', contextId: 'root', plugin: {id: 'webmusic.surface.meter', version: COMPONENT_PLUGIN_VERSION}, config: {}}],
      layout: {modules: [...old.layout.modules, {moduleId: 'today', x: 0, y: 400}], style: {'--wm-accent': 'blue'}}}));
    for (const [name, add] of Object.entries(SINCE).filter(([name]) => name !== 'a component 0.4.0 had not')) {
      const read = readComponentProject(place(add));
      expect(read.modules[0]!.config, name).toEqual(alone);
      // The theme is of the component they were placed in: its own boxes look as they did.
      expect([read.modules[1], read.layout.style], name).toEqual([place(add).modules[1], {'--wm-accent': 'blue'}]);
    }
  });

  it('is one of 0.4.0 where nothing tells, and where its author has added to one', () => {
    const translated = readComponentProject(silent());
    expect([translated.layout.modules[0]!.height, translated.layout.style!['--wm-audio-spectrum-background']]).toEqual([261, 'var(--wm-surface-muted)']);
    // 0.4.0 kept a page of its host's as it was, and one of the form before today's.
    for (const page of [{title: 'Mine', version: 1}, {id: 'page', type: 'box', children: []}] as ProjectJsonObject[]) expect(readComponentProject(layout({page})(silent()))).toEqual(layout({page})(translated));
    // A player or a scope that saved no parameter was saved by 0.4.0, so what is not of its time was written into its file.
    for (const [name, add] of Object.entries(SINCE).filter(([name]) => name !== 'a component 0.4.0 had not')) expect(readComponentProject(add(listening as unknown as ModuleProject)), name).toEqual(parseModuleProject(add(readComponentProject(listening))));
  });

  it('stays what it was taken for while it is shown, whatever is added to its style', async () => {
    const file = parseModuleProject(saved('webmusic.surface.meter', {style: {'--wm-meter-fill': '#c2388a'}})), ruled = SINCE['a style rule']!(file);
    const {handle, element} = await open(file), colour = (box: HTMLElement) => box.style.getPropertyValue('--wm-audio-meter-foreground');
    expect(colour(element('box'))).toBe('#c2388a');
    handle.restyle(ruled);
    expect(colour(element('box'))).toBe('#c2388a');
    defineComponentElement('saved-by-040', file, {audio: new ModuleAudioEnvironment({context: new Context().native}), resolveAsset});
    const tag = document.createElement('saved-by-040') as HTMLElement & {component: ComponentHandle};
    document.body.append(tag);
    await tag.component.ready;
    tag.component.restyle(ruled);
    expect(colour(tag.shadowRoot!.querySelector<HTMLElement>('[data-wmc-module="box"]')!.firstElementChild as HTMLElement)).toBe('#c2388a');
    tag.remove();
  });
});

describe('a box of a file by 0.4.0', () => {
  it('has the identifier of its component today, and one that is not an official component\'s stays as it is', () => {
    expect(read('webmusic.component.audio-clip-view', {buffer: 'take'})).toMatchObject({plugin: {id: 'webmusic.component.audio-clip', version: COMPONENT_PLUGIN_VERSION}, label: 'meter', config: {buffer: 'take'}});
    expect(read('webmusic.component.audio-live-view').name).toBe('live');
    for (const id of ['webmusic.pro.knob', 'webmusic.lfo', 'constructor']) expect(read(id, {style: {'--wm-meter-fill': 'red'}})).toMatchObject({plugin: {id, version: '1.0.0'}, config: {style: {'--wm-meter-fill': 'red'}}});
    // A form nobody has written: it stays unresolved, as an identifier nobody knows does.
    const later = saved('webmusic.surface.meter');
    later.modules[0]!.plugin.version = '9.0.0';
    expect(readComponentProject(later)).toEqual(parseModuleProject(later));
  });

  it('keeps what 0.4.0 did where it said nothing', async () => {
    // Its keyboard ended on the C above its two octaves.
    const {element} = await open(saved('webmusic.surface.keys'));
    expect([element('box').getAttribute('start'), element('box').getAttribute('end')]).toEqual(['48', '72']);
    expect(read('webmusic.surface.keys').config).toEqual({high: 72});
    expect(read('webmusic.surface.keys', {low: 60, high: 64}).config).toEqual({low: 60, high: 64});
    // A clock was shown only for a word that asked for one.
    const clock = (config: ProjectJsonObject, player = 'webmusic.component.score-player') => (read(player, config).config.attributes as Record<string, string>)['time-control'];
    expect(([{}, {attributes: {loop: 'true'}}, {attributes: {'time-control': 'none'}}, {attributes: {'time-control': 'simple'}}, {attributes: {'time-control': 'full'}}] as ProjectJsonObject[]).map(config => clock(config))).toEqual(['off', 'off', 'off', 'simple', 'full']);
    expect(read('webmusic.component.score-player', {attributes: {loop: 'true'}}).config).toEqual({attributes: {loop: 'true', 'time-control': 'off'}});
    // One without a score of its own showed it unless a word said otherwise, whichever word that was.
    expect(read('webmusic.component.score-player-conduct').config).toEqual({});
    expect(['simple', 'full', 'off', 'none', 'Full', ''].map(word => clock({attributes: {'time-control': word}}, 'webmusic.component.score-player-conduct'))).toEqual(['simple', 'full', 'off', 'off', 'off', 'off']);
    // The clock of a recording's player is as it was.
    for (const config of [{}, {attributes: {'time-control': 'none'}}] as ProjectJsonObject[]) expect(read('webmusic.component.audio-player', config).config).toEqual(config);
  });

  /**
   * Each box, with every name of 0.4.0 that coloured or measured it and is not
   * read for that today, by the role its colour or measure has now.
   */
  const sides = (...prefixes: string[]) => Object.fromEntries(prefixes.flatMap(prefix => ['background', 'border', 'padding', 'radius'].map(side => [`--wm-${prefix}-${side}`, side])));
  const analyser = (tag: string) => ({...sides(`${tag}-surface`, 'analysis-surface', 'analysis'), [`--wm-${tag}-surface-foreground`]: 'foreground', '--wm-analysis-foreground': 'foreground', '--wm-component-foreground': 'foreground',
    '--wm-surface-muted': 'background', '--wm-control-border': 'line'});
  const {'--wm-harmony-radius': _harmony, '--wm-analysis-radius': _analysis, ...framed} = sides('workbench-surface', 'harmony', 'analysis');
  const HARMONY = {...framed, '--wm-harmony-foreground': 'foreground', '--wm-analysis-foreground': 'foreground', '--wm-harmony-muted': 'muted', '--wm-analysis-muted': 'muted', '--wm-harmony-rule': 'line', '--wm-analysis-rule': 'line', '--wm-control-border': 'line',
    '--wm-harmony-accent': 'active', '--wm-analysis-accent': 'active', '--wm-harmony-flow-now': 'playhead', '--wm-accent': 'playhead', '--wm-harmony-track': 'raised', '--wm-analysis-track': 'raised',
    '--wm-harmony-warning': 'warning', '--wm-harmony-danger': 'danger', '--wm-analysis-error': 'danger', '--wm-error': 'danger'};
  const NAMES: [plugin: string, names: Record<string, string>][] = [
    ['webmusic.surface.meter', {...sides('audio-meter-surface', 'meter-surface'), '--wm-meter-background': 'background', '--wm-meter-fill': 'foreground', '--wm-accent': 'foreground', '--wm-meter-muted': 'muted', '--wm-meter-track': 'line', '--wm-surface-muted': 'line',
      '--wm-meter-warning': 'warning', '--wm-meter-peak': 'danger', '--wm-meter-height': 'height', '--wm-meter-min-height': 'min-height'}],
    ['webmusic.surface.scope', {...analyser('audio-oscilloscope'), '--wm-oscilloscope-plot-background': 'background', '--wm-oscilloscope-foreground': 'foreground', '--wm-oscilloscope-muted': 'muted', '--wm-oscilloscope-border': 'line'}],
    ['webmusic.surface.spectrum', {...analyser('audio-spectrum-analyzer'), '--wm-spectrum-plot-background': 'background', '--wm-spectrum-foreground': 'foreground', '--wm-spectrum-muted': 'muted', '--wm-spectrum-border': 'line'}],
    ['webmusic.component.audio-level-analyzer', {...analyser('audio-level-analyzer'), '--wm-level-analyzer-peak': 'foreground', '--wm-level-analyzer-rms': 'muted', '--wm-level-analyzer-threshold': 'muted', '--wm-muted': 'muted', '--wm-level-analyzer-border': 'line'}],
    ['webmusic.component.audio-transient-analyzer', {...analyser('audio-transient-analyzer'), '--wm-transient-analyzer-hit': 'foreground', '--wm-transient-analyzer-strength': 'muted', '--wm-transient-analyzer-threshold': 'muted', '--wm-muted': 'muted', '--wm-transient-analyzer-border': 'line'}],
    ['webmusic.component.audio-live-view', Object.fromEntries(['background', 'border', 'padding', 'radius', 'foreground'].map(side => [`--wm-audio-live-view-surface-${side}`, `surface-${side}`]))],
    ...['chord', 'interval', 'rhythm', 'scale'].map((name): [string, Record<string, string>] => [`webmusic.component.score-${name}-analysis`, HARMONY]),
  ];
  it.each(NAMES)('says its look in today\'s names, its own and its theme\'s (%s)', (plugin, names) => {
    defineComponentElements();
    const {tag} = findComponentManifest(read(plugin).name!)!;
    const declared = (customElements.get(tag) as unknown as {styleContract: {tokens: {name: string}[]}}).styleContract.tokens.map(token => token.name);
    for (const [former, role] of Object.entries(names)) {
      const token = `--wm-${tag}-${role}`, value = `var(--mine, ${role.length}px)`;
      expect(declared, former).toContain(token);
      // The file keeps its word, and says it again in the one that is read.
      const own = read(plugin, {style: {[former]: value}});
      expect(own.style, former).toMatchObject({[former]: value, [token]: value});
      expect(Object.keys(own.style!).every(name => name === former || declared.includes(name)), former).toBe(true);
      // A theme says it of every box of the kind, by the name it has there.
      const themed = read(plugin, {styling: 'inherit'}, {[former]: value});
      expect(themed.theme, former).toMatchObject({[former]: value, [token]: `var(${former})`});
      expect(themed.config, former).toEqual({styling: 'inherit'});
    }
  });

  it('is coloured by the name 0.4.0 read first, wherever each is said', () => {
    const scope = (own: Record<string, string>, theme: Record<string, string> = {}) => { const {style = {}, theme: said} = read('webmusic.surface.scope', {style: own}, theme); return [style['--wm-audio-oscilloscope-background'], said['--wm-audio-oscilloscope-background']]; };
    expect(scope({'--wm-analysis-background': 'red', '--wm-oscilloscope-plot-background': 'blue'})).toEqual(['blue', undefined]);
    // Said in the theme, a nearer name wins over one the box says itself…
    expect(scope({'--wm-analysis-background': 'red'}, {'--wm-oscilloscope-plot-background': 'blue'})).toEqual([undefined, 'var(--wm-oscilloscope-plot-background)']);
    // …and loses to a nearer one of the box's own.
    expect(scope({'--wm-oscilloscope-plot-background': 'red'}, {'--wm-analysis-background': 'blue'})).toEqual(['red', 'var(--wm-analysis-background)']);
    // A name every component reads needs no other word, unless the theme has come to say one that is nearer.
    expect(scope({'--wm-component-background': 'red'})).toEqual([undefined, undefined]);
    expect(scope({'--wm-component-background': 'red'}, {'--wm-analysis-background': 'blue'})).toEqual(['red', 'var(--wm-analysis-background)']);
    expect(scope({}, {'--wm-component-background': 'red', '--wm-analysis-background': 'blue'})).toEqual([undefined, undefined]);
    // It drew in a plot of its own ground, where nothing named the frame's: the frame is that plot now.
    expect(scope({}, {'--wm-surface-muted': 'gray', '--wm-surface': 'white'})).toEqual([undefined, 'var(--wm-surface-muted)']);
    expect(scope({}, {'--wm-surface-muted': 'gray', '--wm-component-background': 'red'})).toEqual([undefined, undefined]);
    // A value that may not be written colours nothing, as before.
    expect(scope({'--wm-oscilloscope-plot-background': 'url(x)', '--wm-analysis-background': 'red'})).toEqual(['red', undefined]);
    // What is said in today's name already is what is meant.
    expect(scope({'--wm-audio-oscilloscope-background': 'green', '--wm-oscilloscope-plot-background': 'red'})).toEqual(['green', undefined]);
  });

  it('says its colours itself where its theme has no room for another variable', () => {
    const full = {'--wm-meter-fill': 'red', ...Object.fromEntries(Array.from({length: 255}, (_, index) => [`--mine-${index}`, 'blue']))};
    expect(Object.keys(parseModuleProject(saved('webmusic.surface.meter', {}, full)).layout.style!)).toHaveLength(256);
    const {style, theme} = read('webmusic.surface.meter', {style: {'--wm-meter-track': 'gray'}}, full);
    expect(style).toEqual({'--wm-meter-track': 'gray', '--wm-audio-meter-line': 'gray', '--wm-audio-meter-raised': 'gray', '--wm-audio-meter-foreground': 'var(--wm-meter-fill)'});
    expect(theme).toEqual(full);
  });

  it('is light or dark on any page where its scheme said so', () => {
    const dark = read('webmusic.component.score-chord-analysis', {attributes: {scheme: 'dark'}, style: {'--wm-harmony-muted': '#888'}});
    expect(dark.style).toMatchObject({'--wm-score-chord-background': 'var(--wm-surface, #111)', '--wm-score-chord-foreground': 'var(--wm-foreground, #eee)', '--wm-score-chord-muted': '#888'});
    expect(read('webmusic.component.score-chord-analysis', {attributes: {scheme: 'light'}}, {'--wm-harmony-background': '#ffe'}).style).not.toHaveProperty('--wm-score-chord-background');
    expect(read('webmusic.component.score-chord-analysis', {attributes: {scheme: 'auto'}}).style).toBeUndefined();
  });

  it('is the box that has its display, for a meter\'s that are no meter\'s any more', () => {
    const meter = (attributes: Record<string, string>, more: ProjectJsonObject = {}) => { const {name, label, config, at} = read('webmusic.surface.meter', {attributes, ...more}); return [name, label, config, [at.width, at.height]]; };
    expect(meter({type: 'waveform'})).toEqual(['live', 'live waveform', {type: 'waveform', attributes: {type: 'waveform', 'window-seconds': '4'}}, [224, 56]]);
    expect(meter({type: 'spectrogram', theme: 'color', 'window-seconds': '9'})).toEqual(['live', 'live spectrogram', {type: 'spectrogram', attributes: {type: 'spectrogram', theme: 'color', 'window-seconds': '9'}}, [224, 86]]);
    expect(meter({type: 'spectrogram'})[2]).toMatchObject({attributes: {'color-map': 'gray'}});
    expect(meter({type: 'oscilloscope'})).toEqual(['scope', 'scope 20', {timebaseMs: 20, attributes: {type: 'oscilloscope'}}, [224, 56]]);
    expect(meter({type: 'oscilloscope', 'timebase-ms': '90', trigger: 'off'})[2]).toMatchObject({timebaseMs: 40, attributes: {'trigger-edge': 'off'}});
    expect(meter({type: 'spectrum', height: '100'})).toEqual(['spectrum', 'spectrum', {attributes: {type: 'spectrum', height: '100'}}, [224, 100]]);
    expect(meter({mode: 'spectrum', size: 'sm'})).toEqual(['spectrum', 'spectrum', {attributes: {mode: 'spectrum', size: 'sm'}}, [224, 72]]);
    // In bars it is a meter still, and the dial and the loudness are what they were.
    expect(meter({type: 'spectrum', bars: '24'})).toEqual(['meter', 'meter', {attributes: {type: 'rta', bars: '24'}}, [224, 86]]);
    expect(meter({type: 'stereometer'})).toEqual(['meter', 'meter', {attributes: {type: 'stereometer'}}, [224, 140]]);
    expect(meter({type: 'loudness', mode: 'spectrum'})).toEqual(['meter', 'meter', {attributes: {type: 'loudness', mode: 'spectrum'}}, [undefined, undefined]]);
    expect(meter({type: 'dial'})).toEqual(['meter', 'meter', {attributes: {type: 'dial'}}, [undefined, undefined]]);
    // As high as it was for its width, which may be less than its box's.
    expect([meter({type: 'spectrum', width: '200'})[3], meter({type: 'stereometer', width: '120px'})[3], meter({type: 'waveform', width: '500'})[3], meter({type: 'waveform', width: '100%'})[3]]).toEqual([[224, 77], [224, 75], [224, 56], [224, 56]]);
    // It was 3rem high at least. A height this cannot measure is left to the box.
    expect([meter({type: 'waveform', height: '20'})[3], meter({type: 'waveform', height: '20vh'})[3]]).toEqual([[224, 48], [undefined, undefined]]);
    expect(read('webmusic.surface.meter', {attributes: {type: 'waveform', height: '20'}}, {'--wm-meter-min-height': '30px'}).at.height).toBe(30);
    expect([meter({type: 'loudness', height: '1rem'})[2], meter({height: '64'})[2]]).toEqual([{attributes: {type: 'loudness', height: '48'}}, {attributes: {height: '64'}}]);
    // It keeps the colours it had as a meter, its component's among them.
    const trace = read('webmusic.surface.meter', {attributes: {type: 'oscilloscope'}, style: {'--wm-meter-track': '#ddd'}}, {'--wm-meter-fill': '#c33', '--wm-meter-height': '5rem'});
    expect(trace.style).toEqual({'--wm-meter-track': '#ddd', '--wm-audio-oscilloscope-line': '#ddd', '--wm-audio-oscilloscope-raised': '#ddd', '--wm-audio-oscilloscope-foreground': 'var(--wm-meter-fill)', '--wm-audio-oscilloscope-height': 'var(--wm-meter-height)'});
    expect([trace.at.width, trace.at.height]).toEqual([224, 80]);
    expect(read('webmusic.surface.meter', {attributes: {type: 'waveform'}, style: {'--wm-meter-fill': '#c33'}}).style).toMatchObject({'--wm-audio-live-surface-foreground': '#c33'});
  });

  it('and one that always had its display take each its own colours from one theme', () => {
    const project = saved('webmusic.surface.meter', {attributes: {type: 'oscilloscope'}}, {'--wm-oscilloscope-plot-background': '#eef', '--wm-meter-fill': '#c33'});
    const both = readComponentProject({...project, modules: [...project.modules, {id: 'scope', contextId: 'root', plugin: {id: 'webmusic.surface.scope', version: '1.0.0'}, config: {}}]});
    expect(both.modules.map(record => record.config.style)).toEqual([{'--wm-audio-oscilloscope-background': 'initial', '--wm-audio-oscilloscope-foreground': 'var(--wm-meter-fill)'}, undefined]);
    expect(both.layout.style).toMatchObject({'--wm-audio-oscilloscope-background': 'var(--wm-oscilloscope-plot-background)'});
  });

  describe('in the room it had', () => {
    const room = (plugin: string, config: ProjectJsonObject = {}, style: Record<string, string> = {}, place: Partial<ProjectModuleLayout> = {}) => { const {at} = read(plugin, config, style, place); return [at.width, at.height]; };
    type Box = readonly [plugin: string, x: number, y: number, config?: ProjectJsonObject, more?: Partial<ProjectModuleRecord> & {readonly place?: Partial<ProjectModuleLayout>}];
    /** The heights the first of `boxes` is given among the others, on their canvas and in their presentation. `fed` has a cord from a player to it. */
    const heights = (boxes: readonly Box[], fed = false, contexts: readonly {id: string; parentId: string; ownerModuleId: string}[] = []) => {
      const all: readonly Box[] = [...boxes, ['webmusic.component.score-player', 9000, 0, {}, {id: 'song'}]], id = (index: number) => all[index]![4]?.id ?? `box${index}`;
      const places = all.map(([, x, y, , {place} = {}], index) => ({moduleId: id(index), x, y, ...place}));
      const {layout} = readComponentProject({
        ...saved('webmusic.surface.keys'), contexts: [{id: 'root'}, ...contexts], assets: [{id: 'wav', uri: '/wav/Arabesque%20No.1.wav', mediaType: 'audio/wav'}],
        modules: all.map(([plugin, , , config = {}, {place: _place, ...record} = {}], index) => ({id: id(index), contextId: 'root', plugin: {id: plugin, version: '1.0.0'}, config, ...record})),
        connections: fed ? [{id: 'cord', kind: 'source', from: {moduleId: 'song', port: 'source'}, to: {moduleId: id(0), port: 'source'}}] : [],
        layout: {modules: places, presentation: places},
      });
      return [layout.modules[0]!.height, layout.presentation![0]!.height] as const;
    };
    /** That height, which is the same in both. */
    const height = (...given: Parameters<typeof heights>) => { const [canvas, presentation] = heights(...given); expect(presentation).toBe(canvas); return canvas; };
    /** The same with one other box, at `x`, `y`. */
    const above = (plugin: string, config: ProjectJsonObject, x: number, y: number, other = 'webmusic.toggle', assets?: Record<string, string>) => height([[plugin, 0, 0, config, assets ? {assets} : {}], [other, x, y]]);

    it('is an analysis component that would draw itself less high now, unless it was given a size', () => {
      expect(room('webmusic.surface.scope')).toEqual([288, 293]);
      expect(room('webmusic.surface.scope', {style: {'--wm-oscilloscope-height': '150px'}})).toEqual([288, 267]);
      expect(room('webmusic.surface.scope', {styling: 'inherit', style: {'--wm-oscilloscope-height': '150px'}}, {'--wm-oscilloscope-height': '5rem'})).toEqual([288, 229]);
      expect(room('webmusic.surface.spectrum')).toEqual([288, 261]);
      expect(room('webmusic.surface.scope', {}, {}, {width: 200, height: 100})).toEqual([200, 100]);
      // 0.4.0 drew a box as it draws itself unless both were said.
      expect(room('webmusic.surface.scope', {}, {}, {width: 200})).toEqual([288, 293]);
      // No place is higher than 100 000 pixels or lower than one: such a file opens, and its box draws itself as it does.
      expect([room('webmusic.surface.scope', {style: {'--wm-oscilloscope-height': '9999rem'}}), room('webmusic.surface.meter', {attributes: {type: 'waveform', height: '0'}, style: {'--wm-meter-min-height': '0'}})]).toEqual([[undefined, undefined], [undefined, undefined]]);
      expect(room('webmusic.surface.keys')).toEqual([undefined, undefined]);
      // The controls of a scope took a row more where another analyser was drawn after it.
      expect([above('webmusic.surface.scope', {}, 400, 0, 'webmusic.surface.spectrum'), above('webmusic.surface.scope', {}, 400, 0, 'webmusic.surface.scope')]).toEqual([325, 293]);
    });

    it('is, for an analysis of a score, what it took at rest with one or with nothing connected', () => {
      const compact = {attributes: {density: 'compact'}};
      const each = (fed: boolean) => (['chord', 'interval', 'rhythm', 'scale'] as const).map(name => [{}, compact].map(config => height([[`webmusic.component.score-${name}-analysis`, 0, 0, config]], fed)));
      expect(each(true)).toEqual([[185, 157], [210, 178], [283, 227], [142, 123]]);
      expect(each(false)).toEqual([[142, 123], [142, 123], [142, 123], [142, 123]]);
      const scale = (config: ProjectJsonObject, fed: boolean) => height([['webmusic.component.score-scale-analysis', 0, 0, {tonic: 'E', ...config}]], fed);
      expect([scale({}, true), scale(compact, true), scale({}, false)]).toEqual([162, 142, 142]);
    });

    it('is no more than what there is above another box, for an analysis: it covers nothing, and is a drawing still', () => {
      expect([above('webmusic.surface.scope', {}, 40, 293), above('webmusic.surface.scope', {}, 40, 140), above('webmusic.surface.scope', {}, 40, 12), above('webmusic.surface.scope', {}, 300, 140)]).toEqual([293, 140, 96, 293]);
      // It grew with what it found, so one above another box may have been less high than most.
      const intervals = (y: number, fed: boolean) => height([['webmusic.component.score-interval-analysis', 0, 0], ['webmusic.toggle', 40, y]], fed);
      expect([intervals(150, false), intervals(150, true), intervals(210, true)]).toEqual([142, 150, 210]);
    });

    it('is one that draws itself higher now, where another box begins in what it would take', () => {
      const staff = (x: number, y: number, other?: string) => above('webmusic.component.score-pitch-view', {type: 'staff'}, x, y, other);
      expect([staff(0, 100), staff(0, 146), staff(0, 196), staff(0, 197), staff(320, 150)]).toEqual([146, 146, 146, undefined, undefined]);
      // The other reaches into it from the left as far as it is wide.
      expect([staff(-100, 150, 'webmusic.surface.meter'), staff(-224, 150, 'webmusic.surface.meter')]).toEqual([146, undefined]);
      expect(above('webmusic.component.score-pitch-view', {}, 0, 150)).toBeUndefined();
      const panel = (y: number, effects: string, sections?: string) => above('webmusic.component.score-synth-panel-eq', {effects, ...(sections ? {attributes: {sections}} : {})}, 0, y);
      expect([panel(329, 'delay'), panel(340, 'delay'), panel(389, 'delay'), panel(392, 'delay')]).toEqual([330, 330, 330, undefined]);
      expect([panel(400, 'gain,filter'), panel(420, 'gain,filter'), panel(340, 'gain'), panel(300, 'gain'), panel(300, '')]).toEqual([330, undefined, undefined, undefined, undefined]);
      expect([panel(700, 'gain, filter, delay, reverb, compressor'), panel(450, 'delay,nothing,compressor')]).toEqual([657, 439]);
      expect([panel(150, 'delay', 'effects'), panel(220, 'delay', 'effects'), panel(220, 'delay', 'eq')]).toEqual([121, undefined, undefined]);
      const list = (y: number, entries: number) => above('webmusic.component.audio-playlist', {}, 0, y, undefined, Object.fromEntries(Array.from({length: entries}, (_, index) => [`entry${index + 1}`, 'wav'])));
      expect([list(1, 0), list(60, 2), list(66, 2), list(300, 10)]).toEqual([undefined, 60, undefined, 290]);
    });

    describe('measured to every box 0.4.0 drew there', () => {
      const staff: Box = ['webmusic.component.score-pitch-view', 0, 0, {type: 'staff'}];
      /** A nested component at `x`, `y`, and a bus: what stands in the context `inside` is theirs. */
      const nested = (x: number, y: number, embed = true): Box => ['webmusic.nested', x, y, {inlets: [], outlets: [], embed}, {id: 'owner'}], bus: Box = ['webmusic.audio-bus', 9000, 0, {}, {id: 'owner'}];
      const inside = {contextId: 'inside'}, within = [{id: 'inside', parentId: 'root', ownerModuleId: 'owner'}];

      it.each<[plugin: string, width: number, config?: ProjectJsonObject, place?: Partial<ProjectModuleLayout>]>([
        ['webmusic.number', 48, {control: 'dial'}], ['webmusic.number', 128, {control: 'slider'}], ['webmusic.choice', 82, {control: 'tab', items: ['one', 'two']}],
        // One that says half of a size has none.
        ['webmusic.number', 128, {control: 'slider'}, {width: 20}], ['webmusic.number', 20, {control: 'slider'}, {width: 20, height: 20}],
        // A display that left the meter is as wide as the meter was.
        ['webmusic.surface.meter', 224, {attributes: {type: 'waveform'}}],
      ])('as wide as it drew it (%s, %i px)', (plugin, width, config = {}, place = {}) => {
        const from = (x: number) => height([staff, [plugin, x, 150, config, {place}]]);
        expect([from(1 - width), from(-width)]).toEqual([146, undefined]);
      });

      it('and to one that draws nothing on its author\'s canvas alone, where it has a box all the same', () => {
        // How wide that is a file does not say of an object, so it is there where it begins.
        for (const [plugin, width] of [['webmusic.gain', 1], ['webmusic.component.score-effect', 160], ['webmusic.component.audio-effect', 160]] as const) {
          expect([1 - width, -width].map(x => heights([staff, [plugin, x, 150]])), plugin).toEqual([[146, undefined], [undefined, undefined]]);
        }
      });

      it('as wide as what it shows, for a nested component', () => {
        // From the box furthest left to the end of a slider of 128 pixels.
        const from = (x: number, embed?: boolean) => heights([staff, nested(x, 150, embed), ['webmusic.number', 30, 0, {control: 'dial'}, inside], ['webmusic.number', 60, 0, {control: 'slider'}, inside]], false, within);
        expect([from(-157), from(-158)]).toEqual([[146, 146], [undefined, undefined]]);
        // One that does not show it draws nothing.
        expect([from(0, false), from(-1, false)]).toEqual([[146, undefined], [undefined, undefined]]);
      });

      it('on the same page: a bus has none of its own, and a nested component has', () => {
        const beside = (owner: Box) => height([staff, owner, ['webmusic.toggle', 0, 150, {}, inside]], false, within);
        expect([beside(bus), beside(nested(9000, 0))]).toEqual([146, undefined]);
        // A nested component is as large as what it holds, whatever stands under it: what it holds is as high as it was.
        const held = (owner: Box) => height([[...staff.slice(0, 4), inside] as unknown as Box, owner], false, within);
        expect([held(bus), held(nested(0, 0))]).toEqual([undefined, 146]);
      });

      it('and, for an analysis in a nested component, to what begins beneath that on the levels outside', () => {
        // The analysis stands 60 pixels down in a nested component at 300, 40; a slider at `x`, `y` on the component's own level.
        const chords: Box = ['webmusic.component.score-chord-analysis', 10, 60, {}, inside], top: Box = ['webmusic.toggle', 10, 0, {}, inside];
        const over = (x: number, y: number, place: Partial<ProjectModuleLayout> = {}) => height([chords, top, [...nested(300, 40).slice(0, 4), {id: 'owner', place}] as unknown as Box, ['webmusic.number', x, y, {control: 'slider'}]], false, within);
        expect([over(300, 242), over(300, 220), over(300, 110), over(300, 90)]).toEqual([142, 120, 96, 142]);
        // It reaches from 300 to 620.
        expect([over(619, 220), over(620, 220), over(173, 220), over(172, 220)]).toEqual([120, 142, 120, 142]);
        // One with a size of its own does not grow with what it holds.
        expect([over(300, 220, {width: 400, height: 300}), over(300, 220, {width: 400})]).toEqual([142, 120]);
        // A nested component in another: 40 pixels down, 25 more, and the analysis 60 below that.
        const deep = (y: number) => height([['webmusic.component.score-chord-analysis', 0, 60, {}, {contextId: 'deeper'}], ['webmusic.toggle', 0, 0, {}, {contextId: 'deeper'}], ['webmusic.nested', 0, 25, {inlets: [], outlets: [], embed: true}, {id: 'inner', contextId: 'inside'}], ['webmusic.toggle', 200, 0, {}, inside], nested(300, 40), ['webmusic.toggle', 300, y]],
          false, [...within, {id: 'deeper', parentId: 'inside', ownerModuleId: 'inner'}]);
        expect([deep(267), deep(245)]).toEqual([142, 120]);
      });
    });
  });
});
