// @vitest-environment jsdom
// An app's page, live (DEC-142): text that shows values, nodes pressed and
// keys, interactions that act in order, nodes shown while a value holds,
// scenes, the page's schema read from untrusted data, and an exported page
// adopted by its own script.
import {afterEach, describe, expect, it} from 'vitest';
import {ModuleAudioEnvironment, PublishedParameter, parseModuleProject, type Message, type ModuleProject} from '@webmusic/kernel/module';
import {SessionControl} from '@webmusic/kernel/message';
import {appPageMarkup, appPageSource, formatAppValue, mountApp, onsetsSequence, parseAppPage, passesFilter, scoreTempoMap, tempoFromBeats, type AppHandle} from '../src/app';
import {Duration, PartId, Pitch, Rational, ScoreBuilder, VoiceId} from '@webmusic/score';
import {parseMessage} from '@webmusic/kernel/module';
import {FakeAudioContext} from '../../../test-support/web-audio';

const handles: AppHandle[] = [];
afterEach(() => { for (const handle of handles.splice(0)) handle.destroy(); document.body.replaceChildren(); history.replaceState(null, '', '#'); });
const environment = () => new ModuleAudioEnvironment({context: new FakeAudioContext() as unknown as BaseAudioContext});
const settled = () => new Promise(resolve => setTimeout(resolve, 0));

/** An app with one value of its own, the Session's control, and a page that uses both. */
function app(page: object): ModuleProject {
  return parseModuleProject({schema: 'webmusic.module-project', version: 1, id: 'app', contexts: [{id: 'root'}],
    modules: [
      {id: 'score', contextId: 'root', plugin: {id: PublishedParameter.type, version: '1.0.0'}, config: {name: 'score', type: 'integer', min: 0, max: 10}},
      {id: 'session', contextId: 'root', plugin: {id: SessionControl.type, version: '1.0.0'}, config: {}},
    ],
    layout: {modules: [], page}});
}
const page = {
  id: 'page', type: 'box', version: 2, children: [
    {id: 'title', type: 'text', as: 'h1', text: 'Score {points}', fields: [{key: 'points', from: {value: {module: 'score', param: 'score'}}, format: {unit: 'pts'}}]},
    {id: 'plus', type: 'box', label: 'Add a point', children: [{id: 'plus-text', type: 'text', as: 'p', text: '+1'}]},
    {id: 'win', type: 'text', as: 'p', text: 'Well done', shownWhile: {from: {value: {module: 'score', param: 'score'}}, above: 2}},
  ],
  interactions: [
    {id: 'add', on: {press: 'plus'}, do: [{step: {module: 'score', param: 'score'}, by: 1}]},
    {id: 'reset', on: {key: 'KeyR'}, do: [{set: {module: 'score', param: 'score'}, to: 0}, {step: {module: 'score', param: 'score'}, by: 1}]},
  ],
};
async function mount(project: ModuleProject, options: Parameters<typeof mountApp>[2] = {}) {
  const host = document.createElement('div');
  document.body.append(host);
  const handle = mountApp(host, project, {...options, component: {audio: environment(), ...options.component}});
  handles.push(handle);
  await handle.ready;
  await settled();
  return {host, handle};
}

describe('an app page, live (DEC-142, APPS-A4)', () => {
  it('shows a value in text, takes a press and a key, does each action in order, and hides a node while a value does not hold', async () => {
    const {host, handle} = await mount(app(page));
    const title = host.querySelector('[data-node="title"]')!;
    expect(title.textContent).toBe('Score 0 pts');
    const plus = host.querySelector<HTMLElement>('[data-node="plus"]')!;
    expect([plus.getAttribute('role'), plus.tabIndex, plus.getAttribute('aria-label')]).toEqual(['button', 0, 'Add a point']);
    const win = host.querySelector<HTMLElement>('[data-node="win"]')!;
    expect(win.hidden).toBe(true);
    for (let press = 0; press < 3; press++) plus.dispatchEvent(new PointerEvent('pointerdown', {button: 0, bubbles: true}));
    expect(title.textContent).toBe('Score 3 pts');
    expect(win.hidden).toBe(false);
    plus.dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', bubbles: true}));
    expect(title.textContent).toBe('Score 4 pts');
    // A key: set to 0, then step by 1 — in order.
    document.dispatchEvent(new KeyboardEvent('keydown', {key: 'r', code: 'KeyR', bubbles: true}));
    expect(title.textContent).toBe('Score 1 pts');
    expect(win.hidden).toBe(true);
    // A key pressed while typing is the field's.
    const field = document.createElement('input');
    document.body.append(field);
    field.dispatchEvent(new KeyboardEvent('keydown', {key: 'r', code: 'KeyR', bubbles: true}));
    expect(title.textContent).toBe('Score 1 pts');
    // The step stops at the value's end.
    handle.act({set: {module: 'score', param: 'score'}, to: 99});
    expect(title.textContent).toBe('Score 10 pts');
    expect((await handle.save()).layout.page).toMatchObject({version: 2});
  });

  it('runs an interaction on an event, filtered by its number, and commands the Session', async () => {
    const {handle} = await mount(app({id: 'page', type: 'box', version: 2, children: [],
      interactions: [{id: 'on-two', on: {event: {module: 'session', port: 'beat'}}, when: {compare: {op: '=', value: 2}}, do: [{step: {module: 'score', param: 'score'}, by: 1}]}]}));
    const runtime = handle.component.runtime;
    const beat = runtime.getModule('session')!.ports!().find(port => port.id === 'beat') as unknown as {send(value: unknown): void};
    for (const value of [1, 2, 3, 4, 1, 2]) beat.send(parseMessage(String(value)));
    expect(runtime.getModule('score')!.params!.get('score')!.snapshot.baseValue).toBe(2);
    handle.act({session: 'play'});
    await settled();
    expect(runtime.session!.snapshot.paused).toBe(false);
    handle.act({session: 'toggle'});
    await settled();
    expect(runtime.session!.snapshot.paused).toBe(true);
  });

  it('changes scene with an action, follows the address, and keeps the Session where it is (APPS-A6)', async () => {
    const scenes = {id: 'page', type: 'box', version: 2, scenes: true, children: [
      {id: 'title-scene', type: 'box', name: 'title', children: [{id: 'start', type: 'text', as: 'p', text: 'Start'}]},
      {id: 'play-scene', type: 'box', name: 'play', children: [{id: 'here', type: 'text', as: 'p', text: 'Playing'}]},
    ], interactions: [{id: 'go', on: {press: 'start'}, do: [{session: 'play'}, {scene: 'play'}]}]};
    const {host, handle} = await mount(app(scenes));
    expect(handle.scene).toBe('title');
    expect([host.querySelector<HTMLElement>('[data-node="title-scene"]')!.hidden, host.querySelector<HTMLElement>('[data-node="play-scene"]')!.hidden]).toEqual([false, true]);
    handle.press('start');
    await settled();
    const session = handle.component.runtime.session!;
    expect(handle.scene).toBe('play');
    expect(location.hash).toBe('#scene=play');
    expect([host.querySelector<HTMLElement>('[data-node="title-scene"]')!.hidden, host.querySelector<HTMLElement>('[data-node="play-scene"]')!.hidden]).toEqual([true, false]);
    expect(session.snapshot.paused).toBe(false);
    handle.setScene('title');
    expect(session.snapshot.paused).toBe(false);
    // An address names the scene to start on.
    history.replaceState(null, '', '#scene=play');
    const second = await mount(app(scenes));
    expect(second.handle.scene).toBe('play');
  });
});

describe('scenes, layout and motion (DEC-142, APPS-A6)', () => {
  it('writes a box\'s layout, pin and stage, styles a narrow page, moves a node with a value each frame, and shows a picture kept as an asset', async () => {
    const layout = {id: 'page', type: 'box', version: 2, children: [
      {id: 'grid', type: 'box', layout: 'grid', columns: 3, pin: 'top', children: [{id: 'a', type: 'text', as: 'p', text: 'a', narrow: {'font-size': '12px'}}]},
      {id: 'stage', type: 'box', stage: {width: 800, height: 450}, children: [
        {id: 'pulse', type: 'image', src: '', alt: 'Pulse', asset: 'pic', motion: [{property: 'scale', from: {value: {module: 'score', param: 'score'}}, range: [0, 10], to: [1, 2]}]},
      ]},
    ]};
    const project = parseModuleProject({...app(layout), assets: [{id: 'pic', uri: 'pictures/pulse.png', mediaType: 'image/png'}]});
    const asked: string[] = [];
    const {host, handle} = await mount(project, {component: {resolveAsset: async asset => { asked.push(asset.id); return 'data:image/png;base64,iVBORw0KGgo='; }}});
    const grid = host.querySelector<HTMLElement>('[data-node="grid"]')!;
    expect([grid.dataset.layout, grid.dataset.pin, grid.style.getPropertyValue('--wm-app-columns')]).toEqual(['grid', 'top', '3']);
    const stage = host.querySelector<HTMLElement>('[data-node="stage"]')!;
    expect([stage.hasAttribute('data-stage'), stage.style.getPropertyValue('--wm-app-stage')]).toEqual([true, '800 / 450']);
    expect(host.querySelector('style')!.textContent).toContain('@container (max-width: 640px)');
    expect(host.querySelector('style')!.textContent).toContain('[data-node="a"] { font-size: 12px !important }');
    await settled();
    const picture = host.querySelector<HTMLImageElement>('[data-node="pulse"]')!;
    expect([asked, picture.getAttribute('src'), picture.alt]).toEqual([['pic'], 'data:image/png;base64,iVBORw0KGgo=', 'Pulse']);
    handle.act({set: {module: 'score', param: 'score'}, to: 5});
    await new Promise(resolve => setTimeout(resolve, 60));
    expect(picture.style.scale).toBe('1.5');
    // The markup an export writes names the asset, and gives it no address of its own.
    expect(appPageMarkup(parseAppPage(layout))).toContain('<img alt="Pulse" data-asset="pic" data-node="pulse"');
  });
});

describe('time for interaction on a page (DEC-143)', () => {
  it('gives what a press sends the time of the press, and reads an action\'s grid', async () => {
    const timed = parseModuleProject({...app({id: 'page', type: 'box', version: 2, children: [{id: 'tap', type: 'text', as: 'p', text: 'Tap'}],
      interactions: [{id: 'tap-it', on: {press: 'tap'}, do: [{send: {module: 'grid', port: 'message', text: 'hit'}}]}]}),
    modules: [...app({}).modules, {id: 'grid', contextId: 'root', plugin: {id: 'webmusic.quantize', version: '1.0.0'}, config: {grid: 'bar'}}]});
    const {host, handle} = await mount(timed);
    const heard: Message[] = [];
    (handle.component.runtime.getModule('grid')!.ports!().find(port => port.id === 'message' && (port as {direction?: string}).direction === 'output') as unknown as {subscribe(listener: (value: Message) => void): () => void})
      .subscribe(value => heard.push(value));
    host.querySelector('[data-node="tap"]')!.dispatchEvent(new PointerEvent('pointerdown', {button: 0, bubbles: true}));
    // The Session does not play, so the quantizer passes it at once — with the press's time on the audio clock.
    expect(heard.map(value => value.selector)).toEqual(['hit']);
    expect(typeof heard[0]!.time).toBe('number');
    const page = parseAppPage({id: 'page', type: 'box', version: 2, children: [], interactions: [{id: 'i', on: {key: 'Space'}, do: [{session: 'play', at: 'bar'}, {session: 'stop', at: '1.1.0'}, {send: {module: 'x', port: 'y', text: 'go'}, at: '8n'}]}]});
    expect(page.interactions![0]!.do).toEqual([{session: 'play', at: 'bar'}, {session: 'stop'}, {send: {module: 'x', port: 'y', text: 'go'}, at: '8n'}]);
  });
});

describe('a tempo that follows a score (DEC-143, APPS-A10)', () => {
  it('reads a score\'s tempo and meter, with each change at the score time it is reached', () => {
    const builder = new ScoreBuilder();
    const part = builder.addPart({id: PartId('p'), name: 'P'});
    builder.addTempo({atQuarters: Rational.ZERO, bpm: 120});
    builder.addTempo({atQuarters: new Rational(8, 1), bpm: 60});
    builder.addMeter({atQuarters: Rational.ZERO, timeSignature: {numerator: 4, denominator: 4} as never, measureNumber: 1});
    builder.addMeter({atQuarters: new Rational(12, 1), timeSignature: {numerator: 3, denominator: 4} as never, measureNumber: 4});
    builder.addNote(part, {id: builder.newNoteId(), voice: VoiceId('v'), pitch: Pitch.fromMidi(60), onsetQuarters: Rational.ZERO, duration: Duration.quarter()});
    const map = scoreTempoMap(builder.build());
    expect(map.tempo).toEqual({bpm: 120, beatsPerBar: 4, beatUnit: 4});
    // Eight quarters at 120 are 4 s; four more at 60 bring the meter change to 8 s.
    expect(map.changes).toEqual([{at: 4, bpm: 60}, {at: 8, beatsPerBar: 3, beatUnit: 4}]);
    expect(map.barsBeatsTicksAt(8)).toEqual({bar: 4, beat: 1, tick: 0});
    expect(map.nextLine(8.5, 'bar')).toBe(11);
  });
});

describe('an analysis becomes a tempo and a chart (DEC-144)', () => {
  it('turns beats into the Session\'s tempo from the first downbeat, and onsets into a note track round the lanes', () => {
    const steady = tempoFromBeats({bpm: 100, beats: [0.3, 0.9, 1.5, 2.1, 2.7], downbeats: [0.9]});
    expect([steady.tempo.bpm, steady.anchor, steady.changes]).toEqual([100, 0.9, []]);
    expect(steady.nextLine(1.0, 'beat')).toBeCloseTo(1.5);
    const slowing = tempoFromBeats({bpm: 120, beats: [0, 0.5, 1, 1.5, 2.25, 3]});
    expect(slowing.changes).toEqual([{at: 1.5, bpm: 80}]);
    const chart = onsetsSequence([0.5, 1, 1.25, 2], {pitch: 60, lanes: 4});
    expect(chart.unit).toBe('seconds');
    expect(chart.tracks[0]!.events.map(event => [event.time, (event.value as {pitch: number}).pitch])).toEqual([[0.5, 60], [1, 61], [1.25, 62], [2, 63]]);
  });
});

describe('the page as data (DEC-142, APPS-A5)', () => {
  it('reads a version-1 page unchanged and refuses or cleans what a page may not hold', () => {
    const old = parseAppPage({id: 'page', type: 'box', style: {'flex-direction': 'row'}, children: [{id: 'c1', type: 'component', module: 'obj1'}]});
    expect(old).toEqual({id: 'page', type: 'box', style: {'flex-direction': 'row'}, children: [{id: 'c1', type: 'component', module: 'obj1'}]});
    const cleaned = parseAppPage({id: 'page', type: 'box', version: 2, children: [
      {id: 'a', type: 'text', as: 'h1', text: 'x', style: {background: 'url(https://example.com/a.png)', color: 'red', position: 'fixed'}, narrow: {'font-size': '12px; color: red'}},
      {id: 'b', type: 'image', src: 'javascript:alert(1)', alt: 'x'},
    ]});
    expect(cleaned.children[0]).toEqual({id: 'a', type: 'text', as: 'h1', text: 'x', style: {color: 'red'}});
    expect(cleaned.children[1]).toMatchObject({src: ''});
    expect(() => parseAppPage({id: 'page', type: 'box', children: [{id: 'x', type: 'script'}]})).toThrow(/cannot be of the type script/);
    expect(() => parseAppPage({id: 'page', type: 'box', version: 3, children: []})).toThrow(/version 3/);
    expect(() => parseAppPage({id: 'page', type: 'box', version: 2, children: [], interactions: [{id: 'i', on: {press: 'page'}, do: [{run: 'eval'}]}]})).toThrow(/An action sends/);
    expect(() => parseAppPage({id: 'page', type: 'box', version: 2, children: [{id: 't', type: 'text', as: 'p', text: '', fields: [{key: 'k', from: {session: 'cpu'}}]}]})).toThrow(/reads the Session/);
  });

  it('writes the page as markup that its script adopts, with no node made twice', async () => {
    const project = app(page);
    const source = appPageSource(project, {title: 'Score', moduleUrl: './runtime.js'});
    expect(source).toContain('<div data-wm-app>');
    expect(source).toContain('data-node="plus"');
    expect(source).toContain('import {fileDocumentStore, mountApp} from "./runtime.js";');
    const host = document.createElement('div');
    host.innerHTML = appPageMarkup(parseAppPage(page));
    document.body.append(host);
    const handle = mountApp(host, project, {component: {audio: environment()}});
    handles.push(handle);
    await handle.ready;
    await settled();
    expect(host.querySelectorAll('[data-node="title"]')).toHaveLength(1);
    expect(host.querySelector('[data-node="title"]')!.textContent).toBe('Score 0 pts');
    handle.destroy();
    // Markup it adopted is left as it was found.
    expect(host.querySelectorAll('[data-node="title"]')).toHaveLength(1);
  });

  it('formats values and filters events as a page reads them', () => {
    expect(formatAppValue(3.14159, {decimals: 2, unit: 'Hz'})).toBe('3.14 Hz');
    expect(formatAppValue(125, {as: 'time'})).toBe('2:05');
    expect(formatAppValue(4.6, {as: 'position'})).toBe('3.2');
    expect(formatAppValue(undefined)).toBe('—');
    expect(passesFilter(parseMessage('hit 2 -12'), {word: 'hit'})).toBe(true);
    expect(passesFilter(parseMessage('miss 2'), {word: 'hit'})).toBe(false);
    expect(passesFilter(parseMessage('3'), {compare: {op: '>=', value: 3}})).toBe(true);
    expect(passesFilter(parseMessage('bang'), {compare: {op: '=', value: 1}})).toBe(false);
  });
});
