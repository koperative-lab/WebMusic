// @vitest-environment jsdom
// The arrangement as a component (DEC-145, APPS-A12): a box of clip tracks
// along the graph's Session, which saves its sequence, gives it back when the
// box is made again, and plays each track from an output of its own when it
// is asked to.
import {readFileSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {AudioOutputPort, ModuleAudioEnvironment, parseModuleProject} from '@webmusic/kernel/module';
import {createSequence, CLIP_TRACK} from '@webmusic/kernel/sequence';
import {sharedBuffersFor} from '@webmusic/audio/play/headless';
import {createAudioClip} from '@webmusic/audio';
import {Duration, Pitch, Rational, ScoreBuilder, VoiceId} from '@webmusic/score';
import {componentPorts, findComponentManifest} from '../src/component';
import {defineArrangementViewElement, mountComponent, type ComponentHandle} from '../src/component/element';
import type {Arrangement} from '../src/arrangement';
import {FakeAudioContext, fakeAudioBuffer} from '../../../test/web-audio';
import {elementContractChecks, type ElementContractSuite} from '../../../test/element-contract';

const ROOT = `${path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')}/`;
const handles: ComponentHandle[] = [];
afterEach(() => {
  for (const handle of handles.splice(0)) handle.destroy();
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

type ArrangementView = HTMLElement & {arrangement?: Arrangement; module?: Arrangement};

async function mount(config: Record<string, unknown> = {}, more: unknown[] = []) {
  const host = document.createElement('div');
  document.body.append(host);
  const audio = new FakeAudioContext();
  sharedBuffersFor(audio.native).set('take', fakeAudioBuffer(1, 48_000 * 2, 48_000) as unknown as AudioBuffer);
  const manifest = findComponentManifest('arrange')!;
  const project = parseModuleProject({schema: 'webmusic.module-project', version: 1, id: 'arrangement', contexts: [{id: 'root'}],
    modules: [{id: 'arrange', contextId: 'root', label: 'arrange', plugin: {id: manifest.plugin, version: '1.0.0'}, config}, ...more],
    layout: {modules: [{moduleId: 'arrange', x: 0, y: 0}, ...(more as {id: string}[]).map((module, index) => ({moduleId: module.id, x: 0, y: 400 + index * 200}))]}});
  const errors: unknown[] = [];
  const handle = mountComponent(host, project, {audio: new ModuleAudioEnvironment({context: audio.native}), onError: error => errors.push(error)});
  handles.push(handle);
  await handle.ready;
  await new Promise(resolve => setTimeout(resolve, 0));
  const view = host.querySelector('arrangement-view') as ArrangementView;
  return {host, handle, errors, view, audio};
}

const saved = () => createSequence({unit: 'seconds', tracks: [{id: 'track1', kind: CLIP_TRACK, label: 'Track 1',
  events: [{id: 'e1', time: 1, duration: 2, value: {source: {buffer: 'take'}}}]}]});

describe('the arrange component (DEC-145, APPS-A12)', () => {
  it('has one mix output, or one output for each track that reaches only its cords', () => {
    const ports = (config: Record<string, unknown>) => componentPorts({plugin: {id: findComponentManifest('arrange')!.plugin}, config})!.map(port => port.id);
    expect(ports({})).toEqual(['output']);
    expect(ports({outputs: 3})).toEqual(['track1', 'track2', 'track3']);
  });

  it('starts from the sequence its box saved, and saves each edit with the box', async () => {
    const {handle, errors, view} = await mount({sequence: saved()});
    expect(errors).toEqual([]);
    expect(view.arrangement!.sequence).toEqual(saved());
    // The Element's lanes show its regions on the Session's bars.
    expect(view.shadowRoot!.querySelectorAll('[part~="arrangement-track"]')).toHaveLength(1);
    const added = view.arrangement!.place('track1', {source: {buffer: 'take'}, start: 4});
    const config = handle.runtime.exportProject().modules.find(module => module.id === 'arrange')!.config as {sequence: {tracks: {events: {id: string; time: number}[]}[]}};
    expect(config.sequence.tracks[0]!.events.map(event => [event.id, event.time])).toEqual([['e1', 1], [added, 4]]);
    // Undo is the Element's: the box saves what it holds now.
    view.arrangement!.undo();
    const after = handle.runtime.exportProject().modules.find(module => module.id === 'arrange')!.config as {sequence: {tracks: {events: unknown[]}[]}};
    expect(after.sequence.tracks[0]!.events).toHaveLength(1);
  });

  it('sends each track\'s output into its box\'s bus when it has outputs of its own', async () => {
    const sent = vi.spyOn(AudioOutputPort.prototype, 'send');
    const {handle, view} = await mount({outputs: 2});
    const bus = (handle.runtime.getModule('arrange')!.getPort!('track1') as unknown as {node: AudioNode}).node;
    await vi.waitFor(() => expect(sent.mock.calls.some(([node]) => node === bus)).toBe(true));
    expect(view.module!.getPort('track1')).toBeDefined();
    expect(view.module!.getPort('output')).toBeUndefined();
  });

  it('places a named buffer from its card at the Session\'s position on the selected track', async () => {
    const {view} = await mount();
    const root = view.shadowRoot!;
    (root.querySelector('[aria-label="Place a recording or a score"]') as HTMLButtonElement).click();
    const choice = [...root.querySelectorAll<HTMLButtonElement>('[role="option"]')].find(item => item.textContent === 'take')!;
    const card = root.querySelector('[role="dialog"]')!;
    // The card ends where the arrangement does, whatever cuts the page there, and scrolls when it is longer.
    expect([getComputedStyle(card).maxHeight, getComputedStyle(card).overflow]).toEqual([expect.stringMatching(/^calc\(100% - /), 'auto']);
    // No scrollbar shows, in an engine that has only a pseudo-element for one either.
    const css = [...root.querySelectorAll('style')].map(style => style.textContent).join('\n');
    expect([/:where\(\.card\) \{[^}]*scrollbar-width: none;/.test(css), css.includes(':where(.card)::-webkit-scrollbar { display: none; }')]).toEqual([true, true]);
    choice.click();
    expect(root.querySelector('[role="dialog"]')).toBeNull();
    const [region] = view.arrangement!.sequence.tracks[0]!.events;
    expect(region).toMatchObject({time: 0, duration: 2, value: {source: {buffer: 'take'}}});
  });

  it('adds a lane of the project\'s automation for a parameter chosen from its card, and removes it', async () => {
    // A gain insert's level is a parameter on the audio clock, which the Session's automation can follow.
    const {handle, view} = await mount({}, [{id: 'gain', contextId: 'root', label: 'gain', plugin: {id: 'webmusic.effect', version: '1.0.0'}, config: {type: 'gain', options: {gain: 0.5}}}]);
    const root = view.shadowRoot!;
    const failures: string[] = [];
    view.addEventListener('webmusic:error', event => failures.push(String((event as CustomEvent).detail?.stack ?? (event as CustomEvent).detail)));
    const automate = root.querySelector('[aria-label="Automate a parameter"]') as HTMLButtonElement;
    expect(automate.hidden).toBe(false);
    automate.click();
    const choice = [...root.querySelectorAll<HTMLButtonElement>('[role="option"]')].find(item => /^gain /.test(item.textContent ?? ''))!;
    choice.click();
    const [record] = handle.runtime.exportProject().automation;
    expect(record).toMatchObject({id: 'lane1', target: {moduleId: 'gain'}});
    expect(handle.runtime.snapshot().unresolved.filter(item => item.kind === 'automation')).toEqual([]);
    expect(failures).toEqual([]);
    expect(root.querySelectorAll('[part~="arrangement-automation"] [part~="curve-plot"]')).toHaveLength(1);
    // In line with the tracks over it.
    expect(root.querySelector<HTMLElement>('[part~="arrangement-automation"] [part~="curve-plot"]')!.dataset.flush).toBe('true');
    (root.querySelector('[aria-label^="Remove the automation of"]') as HTMLButtonElement).click();
    expect(handle.runtime.exportProject().automation).toEqual([]);
    expect(root.querySelectorAll('[part~="arrangement-automation"] [part~="curve-plot"]')).toHaveLength(0);
  });

  it.each([
    ['gain', 'gain', 0.5, 0, 2],
    ['filter', 'frequency', 440, 20, 12_000],
    ['filter', 'Q', 3, 0.1, 20],
    ['filter', 'gain', -6, -24, 24],
  ] as const)('edits %s %s over its display range and starts at its current value', async (type, param, value, min, max) => {
    const {handle, view} = await mount({}, [{id: 'fx', contextId: 'root', plugin: {id: 'webmusic.effect', version: '1.0.0'},
      config: {type, options: {[param]: value}}}]);
    const root = view.shadowRoot!;
    root.querySelector<HTMLButtonElement>('[aria-label="Automate a parameter"]')!.click();
    const choice = [...root.querySelectorAll<HTMLButtonElement>('[role="option"]')].find(item => item.textContent === `fx ${param}`)!;
    choice.click();
    const values = () => handle.runtime.exportProject().automation[0]!.points.map(point => point.value);
    expect.soft(values()).toEqual([value]);
    const dots = root.querySelectorAll<HTMLElement>('[part~="curve-point"]');
    const move = (index: number, key: string) => dots[index]!.dispatchEvent(new KeyboardEvent('keydown', {key, shiftKey: true}));
    for (let i = 0; i < 11; i++) {
      move(0, 'ArrowDown');
      move(1, 'ArrowUp');
    }
    expect(values()).toEqual([min, max]);
    expect(handle.runtime.snapshot().unresolved).toEqual([]);
  });

  /** A gain effect whose level, from 0 to 2, follows `points`, in the arrangement's lane. */
  async function automated(points: readonly {type: 'set' | 'linear' | 'exponential'; value: number; timeSeconds: number}[]) {
    const it = await mount({sequence: saved()}, [{id: 'fx', contextId: 'root', plugin: {id: 'webmusic.effect', version: '1.0.0'}, config: {type: 'gain', options: {gain: 0.5}}}]);
    it.handle.runtime.updateAutomation([{id: 'level', target: {moduleId: 'fx', param: 'gain'}, points}]);
    const failures: unknown[] = [];
    it.view.addEventListener('webmusic:error', event => failures.push((event as CustomEvent).detail));
    const root = it.view.shadowRoot!, dots = () => [...root.querySelectorAll<HTMLElement>('[part~="curve-point"]')];
    return {...it, root, dots, failures, left: (index: number) => Number.parseFloat(dots()[index]!.style.left),
      points: () => it.handle.runtime.exportProject().automation[0]!.points,
      key: (index: number, key: string, init: KeyboardEventInit = {}) => { const event = new KeyboardEvent('keydown', {key, bubbles: true, cancelable: true, composed: true, ...init}); dots()[index]!.focus(); dots()[index]!.dispatchEvent(event); return event; }};
  }

  it('changes the one point of a lane that is moved, and writes the others back as they were', async () => {
    const held = [{type: 'set', value: 0.2, timeSeconds: 0}, {type: 'exponential', value: 1, timeSeconds: 10.0004}, {type: 'set', value: 0.5, timeSeconds: 30},
      // Past what a dial sweeps, and past the regions.
      {type: 'linear', value: 3, timeSeconds: 60}] as const;
    const it = await automated(held);
    // Every point has a place of its own, and the last one has room to be moved.
    expect([0, 1, 2, 3, 4].map(index => Math.round(it.left(index) * 100) / 100)).toEqual([0, 16.13, 48.39, 96.77, 100]);
    it.key(1, 'ArrowUp');
    expect(it.points()).toEqual([held[0], {type: 'exponential', value: 1.02, timeSeconds: 10.0004}, held[2], held[3]]);
    // Along, it keeps the value a lane cannot show, and may come no nearer than the ones beside it.
    it.key(3, 'ArrowLeft', {shiftKey: true});
    expect(it.points()[3]).toEqual({type: 'linear', value: 3, timeSeconds: 53.8});
    for (let press = 0; press < 12; press++) it.key(3, 'ArrowLeft', {shiftKey: true});
    expect(it.points()[3]).toEqual({type: 'linear', value: 3, timeSeconds: 30});
    expect(it.points()[2]).toEqual(held[2]);
    // The dot that bends a segment has nothing to change in a record.
    const before = it.handle.runtime.exportProject().automation;
    it.root.querySelector<HTMLElement>('[part~="curve-bend"]')!.dispatchEvent(new KeyboardEvent('keydown', {key: 'ArrowUp', bubbles: true}));
    expect(it.handle.runtime.exportProject().automation).toEqual(before);
    expect(it.failures).toEqual([]);
  });

  it('keeps every point of a lane that has more than a hand could draw', async () => {
    const many = Array.from({length: 90}, (_, index) => ({type: index ? 'linear' as const : 'set' as const, value: (index % 7) / 3, timeSeconds: index * 1.37}));
    const it = await automated(many);
    it.key(40, 'ArrowDown');
    it.key(40, 'Delete');
    expect(it.points()).toEqual(many.filter((_, index) => index !== 40));
  });

  it('starts its line anew, and ramps straight, where the point before is taken out', async () => {
    const it = await automated([{type: 'set', value: 0, timeSeconds: 2}, {type: 'linear', value: 0.5, timeSeconds: 4}, {type: 'exponential', value: 1, timeSeconds: 6}, {type: 'linear', value: 2, timeSeconds: 8}]);
    // Down to the bottom it stays above zero, from where the exponential after it starts.
    for (let press = 0; press < 9; press++) it.key(2, 'ArrowDown', {shiftKey: true});
    expect(it.points().map(point => [point.type, point.value])).toEqual([['set', 0], ['linear', 0.002], ['exponential', 1], ['linear', 2]]);
    it.key(2, 'Delete');
    expect(it.points().map(point => [point.type, point.value])).toEqual([['set', 0], ['linear', 1], ['linear', 2]]);
    it.key(1, 'Delete');
    expect(it.points()).toEqual([{type: 'set', value: 1, timeSeconds: 6}, {type: 'linear', value: 2, timeSeconds: 8}]);
    expect([it.handle.runtime.snapshot().unresolved, it.failures]).toEqual([[], []]);
  });

  it('keeps its length under a pointer that drags its last point, and is longer when that is let go', async () => {
    const it = await automated([{type: 'set', value: 1, timeSeconds: 0}, {type: 'linear', value: 1, timeSeconds: 12}]);
    const area = it.root.querySelector<HTMLElement>('[part~="curve-area"]')!;
    area.getBoundingClientRect = () => new DOMRect(0, 0, 160, 100);
    const pointer = (type: string, clientX: number, clientY = 50) => it.dots()[1]!.dispatchEvent(Object.assign(new MouseEvent(type, {clientX, clientY, bubbles: true, cancelable: true, composed: true}), {pointerId: 1, pointerType: 'mouse'}));
    pointer('pointerdown', 120);
    const dot = it.dots()[1]!;
    for (const x of [140, 160, 160, 170, 160]) pointer('pointermove', x);
    // To the edge it was drawn with, and there it stays.
    expect([it.points()[1]!.timeSeconds, it.dots()[1] === dot]).toEqual([16, true]);
    pointer('pointermove', 80);
    expect([it.points()[1]!.timeSeconds, it.left(1)]).toEqual([8, 50]);
    pointer('pointermove', 400);
    pointer('pointerup', 400);
    // The next bar is there now: the point can be moved on, or back, or out.
    expect(it.left(1)).toBeCloseTo(100 * 16 / 18);
    it.key(1, 'ArrowLeft');
    expect(it.points()[1]!.timeSeconds).toBeCloseTo(15.82);
    // The end of the line, moved, is a point there, and has the focus still.
    it.key(2, 'ArrowDown');
    expect(it.points().map(point => point.timeSeconds)).toEqual([0, 15.82, 18]);
    expect([it.dots().length, it.root.activeElement === it.dots()[2]]).toEqual([4, true]);
    pointer('pointerdown', 120);
    it.view.remove();
    expect(it.failures).toEqual([]);
  });

  it('leaves the keys of a lane\'s point and of an open card to them, and the selected region where it is', async () => {
    const it = await automated([{type: 'set', value: 1, timeSeconds: 0}, {type: 'linear', value: 0.5, timeSeconds: 4}]);
    const regions = () => it.view.arrangement!.sequence.tracks[0]!.events.length;
    const added = it.view.arrangement!.place('track1', {source: {buffer: 'take'}, start: 6});
    await new Promise(resolve => setTimeout(resolve, 50));
    it.root.querySelector<HTMLElement>(`[data-region-id="${added}"]`)!.click();
    expect(it.view.arrangement && (it.view as unknown as {selected: unknown}).selected).toEqual({track: 'track1', region: added});
    expect(it.key(1, 'Delete').defaultPrevented).toBe(true);
    expect([it.points().length, regions()]).toEqual([1, 2]);
    // An end that cannot be taken out, a bend, and what the lane does not undo.
    for (const [name, init] of [['Delete'], ['Backspace'], ['z', {ctrlKey: true}], ['z', {metaKey: true, shiftKey: true}]] as [string, KeyboardEventInit?][]) expect(it.key(0, name, init).defaultPrevented, name).toBe(false);
    expect(regions()).toBe(2);
    it.root.querySelector<HTMLButtonElement>('[aria-label="Place a recording or a score"]')!.click();
    const press = (target: Element, key: string, init: KeyboardEventInit = {}) => target.dispatchEvent(new KeyboardEvent('keydown', {key, bubbles: true, cancelable: true, ...init}));
    press(it.root.querySelector('[role="option"]')!, 'Backspace');
    press(it.root.querySelector('[role="option"]')!, 'z', {ctrlKey: true});
    expect([regions(), it.root.querySelector('[role="dialog"]') !== null]).toEqual([2, true]);
    press(it.root.querySelector('[role="option"]')!, 'Escape');
    // The tempo is the project's as well: its lane undoes nothing of the tracks.
    press(it.root.querySelector('[part~="arrangement-tempo"] button')!, 'z', {ctrlKey: true});
    expect(regions()).toBe(2);
    // From a track or the toolbar they act on the regions, as ever.
    const track = it.root.querySelector('[part~="arrangement-track"] [part~="arrangement-button"]')!;
    press(track, 'Delete');
    expect(regions()).toBe(1);
    press(track, 'z', {ctrlKey: true});
    expect(regions()).toBe(2);
  });

  it('draws a tempo change that lies past the regions', async () => {
    const {handle, view} = await mount({sequence: saved()});
    handle.runtime.updateTempo({bpm: 120, changes: [{at: 40, bpm: 90}]});
    await new Promise(resolve => setTimeout(resolve, 50));
    expect([...view.shadowRoot!.querySelectorAll('[part~="arrangement-tempo"] [part~="timeline-region"]')].map(item => item.textContent)).toEqual(['120', '90']);
  });

  it('keeps old full-float lane values out of playback, including the saved parameter at the playhead', async () => {
    const {handle} = await mount({}, [{id: 'fx', contextId: 'root', plugin: {id: 'webmusic.effect', version: '1.0.0'},
      config: {type: 'gain', options: {gain: 0.5}}}]);
    const {runtime} = handle;
    const project = runtime.exportProject();
    const gain = () => runtime.getModule('fx')!.params!.get('gain')!.snapshot.baseValue;
    const target = {moduleId: 'fx', param: 'gain'};
    const points = [{type: 'set' as const, value: 3, timeSeconds: 0}];
    runtime.updateAutomation([{id: 'manual', target, points}]);
    expect(gain()).toBe(3);
    for (const record of [
      {points: [...points, {type: 'linear' as const, value: -1.2e37, timeSeconds: 1}]},
      {points, initialValue: 1e36},
    ]) {
      await runtime.restore({...project, automation: [{id: 'legacy', target, ...record}]});
      expect(runtime.snapshot().unresolved).toMatchObject([{id: 'legacy', kind: 'automation'}]);
      expect(gain()).toBe(0.5);
    }
    await expect(runtime.restore({...project, modules: project.modules.map(module =>
      module.id === 'fx' ? {...module, params: {gain: 3.4e38}} : module)})).rejects.toThrow(/gain/);
    expect(gain()).toBe(0.5);
  });

  it('sets the tempo, and adds a change at the playhead, from its tempo lane', async () => {
    const {handle, view} = await mount();
    const root = view.shadowRoot!;
    const lane = root.querySelector('[part~="arrangement-tempo"]') as HTMLElement;
    expect(lane.hidden).toBe(false);
    const choose = (bpm: string) => {
      (root.querySelector('[aria-label="Change the tempo at the playhead"]') as HTMLButtonElement).click();
      [...root.querySelectorAll<HTMLButtonElement>('[role="option"]')].find(item => item.textContent === bpm)!.click();
    };
    choose('90');
    expect(handle.runtime.exportProject().session.tempo).toMatchObject({bpm: 90});
    await handle.runtime.session!.seek(4);
    choose('140');
    expect(handle.runtime.exportProject().session.tempo).toMatchObject({bpm: 90, changes: [{at: 4, bpm: 140}]});
    // The lane marks the tempo at the start and the change, once it has drawn.
    await new Promise(resolve => setTimeout(resolve, 50));
    expect([...lane.querySelectorAll('[part~="timeline-region"]')].map(item => item.textContent)).toEqual(['90', '140']);
  });

  it('selects a tempo change of its lane and removes it, and keeps a meter that changes there', async () => {
    const {handle, view} = await mount();
    const changes = () => handle.runtime.exportProject().session.tempo!.changes;
    const lane = view.shadowRoot!.querySelector('[part~="arrangement-tempo"]')!, button = (name: string) => view.shadowRoot!.querySelector<HTMLButtonElement>(`[aria-label="${name}"]`);
    const drawn = () => new Promise(resolve => setTimeout(resolve, 50));
    const regions = () => [...lane.querySelectorAll<HTMLButtonElement>('[part~="timeline-region"]')];
    const press = async (tempo: string) => { await drawn(); regions().find(region => region.textContent === tempo)!.click(); await drawn(); };
    handle.runtime.updateTempo({bpm: 120, changes: [{at: 4, bpm: 90}, {at: 8, bpm: 140, beatsPerBar: 3, beatUnit: 4}, {at: 12, bpm: 60}]});
    // The tempo at the start is always there, and a change is not split.
    await press('120');
    expect([button('Remove the tempo change')!.disabled, button('Split at the playhead')!.disabled]).toEqual([true, true]);
    await press('90');
    expect([button('Remove the tempo change')!.disabled, button('Split at the playhead')!.disabled]).toEqual([false, true]);
    // What is selected stays selected when it is moved past another.
    regions().find(region => region.textContent === '90')!.dispatchEvent(new KeyboardEvent('keydown', {key: 'ArrowRight', altKey: true, bubbles: true}));
    for (let step = 0; step < 40 && changes()![0]!.bpm === 90; step++) {
      await drawn();
      regions().find(region => region.textContent === '90')!.dispatchEvent(new KeyboardEvent('keydown', {key: 'ArrowRight', altKey: true, bubbles: true}));
    }
    expect(changes()!.map(change => change.bpm)).toEqual([140, 90, 60]);
    button('Remove the tempo change')!.click();
    expect(changes()!.map(change => change.bpm)).toEqual([140, 60]);
    expect(button('Remove the region')!.disabled).toBe(true);
    await press('140');
    lane.dispatchEvent(new KeyboardEvent('keydown', {key: 'Delete', bubbles: true}));
    expect(changes()).toEqual([{at: 8, beatsPerBar: 3, beatUnit: 4}, {at: 12, bpm: 60}]);
    // A recording placed while a tempo is selected goes to the first track.
    await press('60');
    button('Place a recording or a score')!.click();
    [...view.shadowRoot!.querySelectorAll<HTMLButtonElement>('[role="option"]')].find(item => item.textContent === 'take')!.click();
    expect(view.arrangement!.sequence.tracks[0]!.events).toHaveLength(1);
  });

  it.each([
    ['of a later form', {schema: 'webmusic.sequence', version: 2, unit: 'seconds', tracks: []}, /version 2 is not supported/],
    ['that is none', {}, /schema must be/],
    ['in ticks', {schema: 'webmusic.sequence', version: 1, unit: 'ticks', tracks: []}, /in seconds/],
  ])('stays unresolved with a saved sequence %s, keeps it, and stops nothing else', async (_, sequence, reason) => {
    const made = vi.fn();
    vi.stubGlobal('AudioContext', class extends FakeAudioContext { constructor() { super(); made(); } });
    const {handle, errors, view} = await mount({sequence}, [{id: 'gain', contextId: 'root', label: 'gain', plugin: {id: 'webmusic.effect', version: '1.0.0'}, config: {type: 'gain'}}]);
    expect(handle.runtime.snapshot().unresolved).toMatchObject([{kind: 'module', id: 'arrange', reason: expect.stringMatching(reason)}]);
    expect(handle.runtime.getModule('gain')).toBeDefined();
    expect(errors).toEqual([]);
    expect((await handle.save()).modules.find(module => module.id === 'arrange')!.config).toEqual({sequence});
    // It is shown empty: it neither plays nor takes edits in a Session of its own, which nothing would save.
    expect([view.arrangement, view.shadowRoot!.querySelector<HTMLButtonElement>('[aria-label="Add a track"]')!.disabled, made.mock.calls.length]).toEqual([undefined, true, 0]);
    vi.unstubAllGlobals();
    // A sequence that can be read, given to the running component, is what the box starts from; from there on its edits are its own.
    const {runtime} = handle, project = runtime.exportProject();
    const given = (value: unknown) => runtime.restore({...project, modules: project.modules.map(module => module.id === 'arrange' ? {...module, config: {sequence: value}} : module)} as never);
    const kept = async () => (await handle.save()).modules.find(module => module.id === 'arrange')!.config;
    await given(saved());
    await new Promise(resolve => setTimeout(resolve, 0));
    expect([runtime.snapshot().unresolved, await kept(), view.arrangement?.sequence]).toEqual([[], {sequence: saved()}, saved()]);
    view.arrangement!.place('track1', {source: {buffer: 'take'}, start: 4});
    const edited = view.arrangement!.sequence;
    await given(saved());
    expect(await kept()).toEqual({sequence: edited});
  });

  it('waits for the Session of its graph and makes no audio context of its own', async () => {
    const made = vi.fn();
    vi.stubGlobal('AudioContext', class extends FakeAudioContext { constructor() { super(); made(); } });
    const {view, audio} = await mount({sequence: saved()});
    expect(view.arrangement!.context.audio.prepare()).toBe(audio.native);
    expect(view.arrangement!.sequence).toEqual(saved());
    expect(made).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it('places the recordings and scores its box holds, named by their files', async () => {
    vi.stubGlobal('AudioContext', FakeAudioContext);
    defineArrangementViewElement();
    const view = document.createElement('arrangement-view') as ArrangementView & {media?: unknown};
    document.body.append(view);
    await new Promise(resolve => setTimeout(resolve, 0));
    const builder = new ScoreBuilder();
    const part = builder.newPartId();
    builder.addPart({id: part, name: 'Piano'});
    builder.addNote(part, {id: builder.newNoteId(), pitch: Pitch.parse('C4'), onsetQuarters: new Rational(0), duration: Duration.whole(), voice: VoiceId('v')});
    view.media = [{id: 'media1', label: 'take.wav', clip: createAudioClip({sampleRate: 48000, channelData: [new Float32Array(48000 * 3)]})},
      {id: 'media2', label: 'tune.mid', score: builder.build()}];
    const root = view.shadowRoot!;
    (root.querySelector('[aria-label="Place a recording or a score"]') as HTMLButtonElement).click();
    expect([...root.querySelectorAll('[role="option"]')].map(item => item.textContent)).toEqual(['take.wav', 'tune.mid']);
    (root.querySelector('[role="option"]') as HTMLButtonElement).click();
    // A recording's region is as long as the recording, and is named by its file on its track.
    expect(view.arrangement!.sequence.tracks[0]!.events[0]).toMatchObject({time: 0, duration: 3, value: {source: {asset: 'media1'}}});
    await new Promise(resolve => setTimeout(resolve, 50));
    expect([...root.querySelectorAll('[part~="timeline-region"]')].map(item => item.textContent)).toContain('take.wav');
    view.remove();
    vi.unstubAllGlobals();
  });

  it('shows no automation button when it stands alone, outside a project', async () => {
    vi.stubGlobal('AudioContext', FakeAudioContext);
    defineArrangementViewElement();
    const view = document.createElement('arrangement-view') as ArrangementView;
    document.body.append(view);
    await new Promise(resolve => setTimeout(resolve, 0));
    expect((view.shadowRoot!.querySelector('[aria-label="Automate a parameter"]') as HTMLButtonElement).hidden).toBe(true);
    expect(view.arrangement).toBeDefined();
    view.remove();
    vi.unstubAllGlobals();
  });
});

const suite: ElementContractSuite = {
  define: () => defineArrangementViewElement(),
  sources: {'arrangement-view': ['packages/bridge/src/component/arrangement-view.ts']},
  read: file => readFileSync(ROOT + file, 'utf8'),
};

describe('<arrangement-view>\'s style contract (DEC-101)', () => {
  const checks = elementContractChecks('arrangement-view', suite);
  it('is well formed', () => checks.wellFormed());
  it('holds for what it renders, bare and with its card', () => checks.held());
  it('declares every token and part its source names', () => checks.declared());
});
