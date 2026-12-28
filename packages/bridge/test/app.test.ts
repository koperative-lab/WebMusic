// @vitest-environment jsdom
// An app's page, live (DEC-142): text that shows values, nodes pressed and
// keys, interactions that act in order, nodes shown while a value holds,
// scenes, the page's schema read from untrusted data, and an exported page
// adopted by its own script.
import {afterEach, describe, expect, it, vi} from 'vitest';
import {ModuleAudioEnvironment, PublishedParameter, messageClockFor, parseModuleProject, type Message, type MessageInputPort, type MessageOutputPort, type ModuleProject, MUSICAL_TIME} from '@webmusic/kernel/module';
import {MessageBox, SessionControl} from '@webmusic/kernel/message';
import {TempoMap, createMusicalTempo} from '@webmusic/kernel/transport';
import {APP_PAGE_CSS, appPageMarkup, appPageSource, formatAppValue, mountApp, onsetsSequence, pageCssProblem, pageStyleSheet, parseAppPage, passesFilter, readSource, scoreTempoMap, tempoFromBeats, type AppGrid, type AppHandle} from '../src/app';
import {Duration, PartId, Pitch, Rational, ScoreBuilder, VoiceId} from '@webmusic/score';
import {parseMessage} from '@webmusic/kernel/module';
import {FakeAudioContext} from '../../../test/web-audio';
import {findComponentManifest} from '../src/component';

const handles: AppHandle[] = [];
afterEach(() => { for (const handle of handles.splice(0)) handle.destroy(); document.body.replaceChildren(); history.replaceState(null, '', '#'); });
const environment = () => new ModuleAudioEnvironment({context: new FakeAudioContext() as unknown as BaseAudioContext});
const settled = () => new Promise(resolve => setTimeout(resolve, 0));
const beatOutlet = (handle: AppHandle) => handle.component.runtime.getModule('session')!.ports!().find(port => port.id === 'beat') as MessageOutputPort;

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
  it('leaves a focused control the keys that work it, on the page or in a component: Space to a button, the arrows to a slider', async () => {
    const by = (step: number) => [{step: {module: 'score', param: 'score'}, by: step}];
    const {handle} = await mount(app({...page, interactions: [{id: 'go', on: {key: 'Space'}, do: by(1)}, {id: 'next', on: {key: 'ArrowRight'}, do: by(3)}]}));
    const player = document.createElement('practice-player');
    player.attachShadow({mode: 'open'}).innerHTML = '<button>Play</button><div role="slider" tabindex="0"></div><div tabindex="0"></div>';
    document.body.append(player);
    const pressed = (selector: string) => {
      const from = handle.read({value: {module: 'score', param: 'score'}}) as number;
      for (const [key, code] of [[' ', 'Space'], ['ArrowRight', 'ArrowRight']]) player.shadowRoot!.querySelector(selector)!.dispatchEvent(new KeyboardEvent('keydown', {key, code, bubbles: true, composed: true}));
      return (handle.read({value: {module: 'score', param: 'score'}}) as number) - from;
    };
    expect([pressed('button'), pressed('[role]'), pressed('div:last-child')]).toEqual([3, 1, 4]);
  });

  it('toggles a gain between control endpoints while explicit values keep their native units', async () => {
    const project = app(page);
    const {handle} = await mount(parseModuleProject({...project, modules: [...project.modules,
      {id: 'fx', contextId: 'root', plugin: {id: 'webmusic.effect', version: '1.0.0'}, config: {type: 'gain', options: {gain: 0.5}}},
    ]}));
    const target = {module: 'fx', param: 'gain'};
    const read = () => handle.read({value: target});
    handle.act({toggle: target});
    expect.soft(read()).toBe(0);
    handle.act({toggle: target});
    expect(read()).toBe(2);
    handle.act({set: target, to: 3});
    expect(read()).toBe(3);
  });

  it('accepts a component face press, keeps inner controls independent and releases once', async () => {
    const {host, handle} = await mount(app({...page, children: [
      {type: 'component', module: 'score', id: 'plus', label: 'Play'},
    ], interactions: [...page.interactions, {id: 'up', on: {release: 'plus'}, do: [{step: {module: 'score', param: 'score'}, by: 2}]}]}));
    const face = host.querySelector<HTMLElement>('[data-node="plus"]')!;
    const value = () => handle.read({value: {module: 'score', param: 'score'}});
    const button = document.createElement('button');
    const canvas = document.createElement('canvas');
    face.append(button, canvas);
    const tap = (target: HTMLElement) => {
      for (const type of ['pointerdown', 'pointerup']) target.dispatchEvent(new PointerEvent(type, {button: 0, pointerId: 7, bubbles: true}));
    };
    expect([face.getAttribute('role'), face.tabIndex]).toEqual(['button', 0]);
    tap(button);
    expect(value()).toBe(0);
    tap(canvas);
    expect(value()).toBe(3);
    face.dispatchEvent(new KeyboardEvent('keydown', {key: ' ', code: 'Space', bubbles: true, cancelable: true}));
    face.dispatchEvent(new KeyboardEvent('keyup', {key: ' ', bubbles: true}));
    expect(value()).toBe(6);
    face.dispatchEvent(new KeyboardEvent('keydown', {key: 'r', code: 'KeyR', bubbles: true}));
    expect(value()).toBe(1);
  });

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
    // So is one typed into a field of a component, which the page sees as a key on the component.
    const metronome = document.createElement('practice-metronome'), inside = metronome.attachShadow({mode: 'open'});
    document.body.append(metronome);
    inside.innerHTML = '<input type="text"><input type="range"><button><span>Start</span></button>';
    const typed = (selector: string, init: KeyboardEventInit) => inside.querySelector(selector)!.dispatchEvent(new KeyboardEvent('keydown', {bubbles: true, composed: true, ...init}));
    handle.act({step: {module: 'score', param: 'score'}, by: 5});
    typed('[type="text"]', {key: 'r', code: 'KeyR'});
    expect(title.textContent).toBe('Score 6 pts');
    // A slider takes no letters: the key is the page's.
    typed('[type="range"]', {key: 'r', code: 'KeyR'});
    expect(title.textContent).toBe('Score 1 pts');
    // The step stops at the value's end.
    handle.act({set: {module: 'score', param: 'score'}, to: 99});
    expect(title.textContent).toBe('Score 10 pts');
    // What the page reads, read by its handle: an editor or a test checks a page with it.
    expect([handle.read({value: {module: 'score', param: 'score'}}), handle.read({value: {module: 'score', param: 'none'}}), handle.read({session: 'playing'})]).toEqual([10, undefined, 0]);
    expect((await handle.save()).layout.page).toMatchObject({version: 2});
  });

  it('runs an interaction on an event, filtered by its number, and commands the Session', async () => {
    const {handle} = await mount(app({id: 'page', type: 'box', version: 2, children: [],
      interactions: [{id: 'on-two', on: {event: {module: 'session', port: 'beat'}}, when: {compare: {op: '=', value: 2}}, do: [{step: {module: 'score', param: 'score'}, by: 1}]}]}));
    const runtime = handle.component.runtime;
    const beat = beatOutlet(handle);
    for (const value of [1, 2, 3, 4, 1, 2]) beat.send(parseMessage(String(value)));
    expect(runtime.getModule('score')!.params!.get('score')!.snapshot.baseValue).toBe(2);
    handle.act({session: 'play'});
    await settled();
    expect(runtime.session!.snapshot.paused).toBe(false);
    handle.act({session: 'toggle'});
    await settled();
    expect(runtime.session!.snapshot.paused).toBe(true);
  });

  it.each([['pause', 8], ['stop', 0]] as const)('gives up a start for a %s that comes before the project is there', async (command, position) => {
    const host = document.body.appendChild(document.createElement('div'));
    const handle = mountApp(host, {...app({id: 'page', type: 'box', version: 2, children: []}), session: {positionSeconds: 8, rate: 1}}, {component: {audio: environment(), keepPosition: true}});
    handles.push(handle);
    handle.act({session: 'play'});
    handle.act({session: command});
    await handle.ready;
    await settled();
    const session = handle.component.runtime.session!;
    expect([session.snapshot.paused, session.position]).toEqual([true, position]);
  });

  it('ends components that follow each other without end, says so once and lets the next message begin', async () => {
    const box = (id: string) => ({id, contextId: 'root', plugin: {id: MessageBox.type, version: '1.0.0'}, config: {text: '1'}});
    for (const [limit, ...links] of [['depth', 'ab', 'ba'], ['deliveries', 'ab', 'ac', 'ba', 'ca']]) {
      const project = app({id: 'page', type: 'box', version: 2, children: [],
        interactions: links.map(link => ({id: link, on: {event: {module: link[0], port: 'message'}}, do: [{send: {module: link[1], port: 'trigger', text: 'bang'}}]}))});
      const told: unknown[] = [], onError = (error: unknown) => { told.push((error as {limit?: string}).limit ?? String(error)); };
      const {handle} = await mount(parseModuleProject({...project, modules: [...project.modules, ...['a', 'b', 'c'].map(box)]}), {onError, component: {onError}});
      const first = handle.component.runtime.getModule('a')!.ports!().find(port => port.id === 'trigger') as MessageInputPort;
      first.receive(parseMessage('bang'));
      expect(told).toEqual([limit]);
      first.receive(parseMessage('bang'));
      expect(told).toEqual([limit, limit]);
    }
  });

  it('ends a Session that its start stops and its stop starts, says so once and does the next command', async () => {
    const told: unknown[] = [], onError = (error: unknown) => { told.push((error as {limit?: string}).limit ?? String(error)); };
    // A command waits for the time of its event, and a start is told ahead of itself. A value is set at once, so nothing gives the page a turn.
    const on = (port: string, to: number) => ({id: port, on: {event: {module: 'session', port}}, do: [{set: {module: 'session', param: 'playing'}, to}]});
    const {handle} = await mount(app({id: 'page', type: 'box', version: 2, children: [], interactions: [on('start', 0), on('stop', 1)]}), {onError, component: {onError}});
    const session = handle.component.runtime.session!;
    let given = 0;
    session.subscribe(event => { if (event.type === 'invalidate') given++; });
    handle.act({session: 'play'});
    await settled();
    await settled();
    expect(given).toBeGreaterThan(100);
    expect(given).toBeLessThan(250);
    expect(told).toEqual(['deliveries']);
    const before = given;
    handle.act({session: 'toggle'});
    await settled();
    expect(given).toBeGreaterThan(before);
  });

  it('shows a start that still waits as playing and gives it up with a toggle, unless the browser waits for that press', async () => {
    const context = new FakeAudioContext();
    const {handle} = await mount(app({id: 'page', type: 'box', version: 2, children: []}), {component: {audio: new ModuleAudioEnvironment({context: context as unknown as BaseAudioContext})}});
    const session = handle.component.runtime.session!, playing = () => handle.read({session: 'playing'});
    const loading = session.holdPendingSource();
    handle.act({session: 'toggle'});
    await settled();
    expect([playing(), session.snapshot.waiting]).toEqual([1, true]);
    handle.act({session: 'toggle'});
    await settled();
    expect([playing(), session.snapshot.waiting]).toEqual([0, false]);
    // Refused at first, the context is asked for again inside the next press.
    context.state = 'suspended';
    context.resume.mockImplementation(() => new Promise<void>(() => {}));
    handle.act({session: 'toggle'});
    await settled();
    context.resume.mockReset().mockImplementation(async () => { context.state = 'running'; });
    handle.act({session: 'toggle'});
    expect(context.resume).toHaveBeenCalled();
    loading.release();
    await settled();
    expect([playing(), session.snapshot.paused]).toEqual([1, false]);
    // After its end it begins anew inside the press as well.
    const seek = vi.spyOn(session, 'seek');
    handle.act({session: 'pause'});
    await settled();
    handle.act({session: 'play'});
    expect(session.snapshot).toMatchObject({waiting: true});
    expect(seek).not.toHaveBeenCalled();
  });

  it('takes a press on Play while the app still loads: it starts when it can, and the next press gives it up', async () => {
    const load = () => {
      const context = new FakeAudioContext(), host = document.createElement('div');
      context.state = 'suspended';
      context.resume.mockImplementation(async () => { context.state = 'running'; });
      document.body.append(host);
      const handle = mountApp(host, app({id: 'page', type: 'box', version: 2, children: []}), {component: {audio: new ModuleAudioEnvironment({context: context as unknown as BaseAudioContext})}});
      handles.push(handle);
      return {context, handle, playing: () => handle.read({session: 'playing'}), paused: () => handle.component.runtime.session?.snapshot.paused};
    };
    const first = load(), second = load();
    expect([first.playing(), first.paused()]).toEqual([undefined, undefined]);
    for (const {handle} of [first, second]) handle.act({session: 'toggle'});
    expect([first.context.resume.mock.calls.length, first.playing()]).toEqual([1, 1]);
    second.handle.act({session: 'toggle'});
    for (const {handle} of [first, second]) await handle.ready;
    await settled();
    expect([first.playing(), first.paused(), second.playing(), second.paused()]).toEqual([1, false, 0, true]);
  });

  it('starts by itself for a bang that its project sends as it starts', async () => {
    const project = app({id: 'page', type: 'box', version: 2, children: [], interactions: [{id: 'go', on: {event: {module: 'open', port: 'bang'}}, do: [{session: 'toggle'}]}]});
    const {handle} = await mount(parseModuleProject({...project, modules: [...project.modules, {id: 'open', contextId: 'root', plugin: {id: 'webmusic.load-bang', version: '1.0.0'}, config: {}}]}));
    expect([handle.read({session: 'playing'}), handle.component.runtime.session!.snapshot.paused]).toEqual([1, false]);
    handle.act({session: 'toggle'});
    await settled();
    expect([handle.read({session: 'playing'}), handle.component.runtime.session!.snapshot.paused]).toEqual([0, true]);
  });

  it('delivers each indexed level even when that outlet also changes a parameter', async () => {
    const event = {module: 'session', port: 'beat'};
    const project = app({id: 'page', type: 'box', version: 2, children: [
      {id: 'rms', type: 'text', as: 'p', text: '{rms}', fields: [{key: 'rms', from: {event: {...event, index: 0}}}]},
      {id: 'peak', type: 'text', as: 'p', text: '{peak}', fields: [{key: 'peak', from: {event: {...event, index: 1}}}]},
    ]});
    const {host, handle} = await mount(parseModuleProject({...project, bindings: [
      {id: 'follows', source: {kind: 'message', moduleId: 'session', port: 'beat'},
        target: {moduleId: 'score', param: 'score'}, inMin: -60, inMax: 0, min: 0, max: 10},
    ]}));
    const outlet = beatOutlet(handle);
    for (const level of [-36, -30, -12, -12, -60]) {
      outlet.send(parseMessage(`level ${level} ${level + 6}`));
      expect(handle.read({value: {module: 'score', param: 'score'}})).toBe((60 + level) / 6);
      expect(host.querySelector('[data-node="rms"]')!.textContent).toBe(String(level));
      expect(host.querySelector('[data-node="peak"]')!.textContent).toBe(String(level + 6));
    }
  });

  it('turns off active motion and keeps text live when the motion preference changes', async () => {
    const media = Object.assign(new EventTarget(), {matches: false});
    const remove = vi.spyOn(media, 'removeEventListener');
    vi.stubGlobal('matchMedia', () => media);
    try {
      const from = {event: {module: 'session', port: 'beat'}};
      const {host, handle} = await mount(app({id: 'page', type: 'box', version: 2, children: [
        {id: 'band', type: 'text', as: 'p', text: '{n}', fields: [{key: 'n', from}], style: {width: '24px'},
          motion: [{property: 'width', from, to: [24, 240]}, {property: 'scale', from: {session: 'tempo'}, range: [60, 120], to: [1, 2]}]},
      ]}));
      const element = host.querySelector<HTMLElement>('[data-node="band"]')!;
      const beat = beatOutlet(handle);
      beat.send(parseMessage('1'));
      expect([element.style.width, element.style.scale]).toEqual(['240px', '2']);
      media.matches = true;
      media.dispatchEvent(new Event('change'));
      expect([element.style.width, element.style.scale]).toEqual(['24px', '']);
      beat.send(parseMessage('0'));
      beat.send(parseMessage('1'));
      expect([element.textContent, element.style.width]).toEqual(['1', '24px']);
      media.matches = false;
      media.dispatchEvent(new Event('change'));
      expect(element.style.width).toBe('240px');
      handle.destroy();
      expect(remove).toHaveBeenCalledWith('change', expect.any(Function));
    } finally {
      vi.unstubAllGlobals();
      remove.mockRestore();
    }
  });

  it('writes each field of a text into its own place, whatever another one says', async () => {
    const event = {module: 'session', port: 'beat'};
    const {host, handle} = await mount(app({id: 'page', type: 'box', version: 2, children: [
      {id: 'line', type: 'text', as: 'p', text: '{said} by {who}, {said}{none}{{who}', fields: [
        {key: 'said', from: {event}, format: {as: 'word'}}, {key: 'who', from: {event: {...event, index: 0}}, format: {as: 'word'}}, {key: 'who', from: {session: 'tempo'}},
      ]},
    ]}));
    beatOutlet(handle).send(parseMessage('{who} $&'));
    expect(host.querySelector('[data-node="line"]')!.textContent).toBe('{who} $& by $&, {who} $&{none}{$&');
  });

  it('reads individual event atoms while whole-message text and first-number filters keep their meaning', async () => {
    const event = {module: 'session', port: 'beat'};
    const at = (index: number) => ({event: {...event, index}});
    const {host, handle} = await mount(app({id: 'page', type: 'box', version: 2, children: [
      {id: 'readout', type: 'text', as: 'p', text: '{all} / {first} / {name} / {peak}', fields: [
        {key: 'all', from: {event}, format: {as: 'word'}}, {key: 'first', from: {event}},
        {key: 'name', from: at(0), format: {as: 'word'}}, {key: 'peak', from: at(2), format: {decimals: 1, unit: 'dB'}},
      ]},
      {id: 'strong', type: 'text', as: 'p', text: 'Peak', shownWhile: {from: at(2), above: -6}},
      {id: 'left', type: 'text', as: 'p', text: 'L', shownWhile: {from: at(0), is: 'left'}},
    ], interactions: [{id: 'quiet', on: {event}, when: {compare: {op: '<', value: -10}}, do: [{step: {module: 'score', param: 'score'}, by: 1}]}]}));
    const beat = beatOutlet(handle);
    const text = host.querySelector('[data-node="readout"]')!;
    const strong = host.querySelector<HTMLElement>('[data-node="strong"]')!;
    const left = host.querySelector<HTMLElement>('[data-node="left"]')!;
    expect(handle.read(at(2))).toBeUndefined();
    beat.send(parseMessage('level left -18 -3.5'));
    expect(text.textContent).toBe('level left -18 -3.5 / -18 / left / -3.5 dB');
    expect([handle.read(at(0)), handle.read(at(1)), handle.read(at(2)), handle.read({event})]).toEqual(['left', -18, -3.5, -18]);
    expect([strong.hidden, left.hidden, handle.read({value: {module: 'score', param: 'score'}})]).toEqual([false, false, 1]);
    beat.send(parseMessage('level right 0'));
    expect(text.textContent).toBe('level right 0 / 0 / right / —');
    expect([strong.hidden, left.hidden, handle.read(at(2))]).toEqual([true, true, undefined]);
    beat.send({selector: 'data', atoms: [{type: 'array', value: [1]}, {type: 'dict', value: {peak: 4}}]});
    expect([handle.read(at(0)), handle.read(at(1))]).toEqual([undefined, undefined]);
    expect(() => handle.read(at(-1))).toThrow(/index/);
  });

  it('releases an indexed motion when the next message has no number there and still maps zero', async () => {
    const from = {event: {module: 'session', port: 'beat', index: 2}};
    const {host, handle} = await mount(app({id: 'page', type: 'box', version: 2, children: [
      {id: 'band', type: 'box', children: [], style: {opacity: '0.3', translate: '2px 3px'}, motion: [
        {property: 'opacity', from, to: [0.1, 0.9]}, {property: 'translate-x', from, to: [10, 110]},
        {property: '--wm-high', from, to: [0, 100]}, {property: 'scale', from, to: [1, 2]},
      ]},
      {id: 'point', type: 'box', children: [], motion: [
        {property: 'translate-x', from, to: [0, 10]}, {property: 'translate-y', from: {event: {...from.event, index: 0}}, to: [0, 20]},
      ]},
    ]}));
    const beat = beatOutlet(handle);
    const style = host.querySelector<HTMLElement>('[data-node="band"]')!.style;
    const point = host.querySelector<HTMLElement>('[data-node="point"]')!;
    const values = () => [style.opacity, style.translate, style.getPropertyValue('--wm-high'), style.scale];
    const original = ['0.3', '2px 3px', '', ''];
    expect(values()).toEqual(original);
    beat.send(parseMessage('bands 1 0 0.5'));
    expect(values()).toEqual(['0.5', '60px 0px', '50', '1.5']);
    expect(point.style.translate).toBe('5px 20px');
    beat.send(parseMessage('bands 1 0'));
    expect(values()).toEqual(original);
    expect(point.style.translate).toBe('0px 20px');
    beat.send(parseMessage('bands 1 0 0'));
    expect(values()).toEqual(['0.1', '10px 0px', '0', '1']);
    beat.send(parseMessage('bands 1 0 unknown'));
    expect(values()).toEqual(original);
  });

  it('keeps zero-based event atom indices and rejects invalid selections in a source or a page', () => {
    const at = (index: unknown) => ({event: {module: 'level', port: 'level', index}});
    expect(readSource(at(0))).toEqual(at(0));
    for (const index of [-1, 1.5, '2', null, false, Infinity, NaN, Number.MAX_SAFE_INTEGER + 1]) {
      expect(() => readSource(at(index))).toThrow(/index/);
    }
    const field = (index: unknown) => ({id: 'page', type: 'box', version: 2, children: [
      {id: 'peak', type: 'text', as: 'p', text: '{peak}', fields: [{key: 'peak', from: at(index)}]},
    ]});
    expect(parseAppPage(field(1))).toMatchObject(field(1));
    expect(() => parseAppPage(field(-1))).toThrow(/Field peak.*index/);
  });

  it('selects dictionary members and array entries, applies a scale, gate and inversion, and releases missing fields', async () => {
    const outlet = {module: 'session', port: 'beat'};
    const selected = {event: {...outlet, field: 'bands', item: 1}};
    const scaled = {event: {...selected.event, range: [-80, 0] as const, invert: true, to: [10, 90] as const}};
    const gate = {event: {...selected.event, threshold: -30}};
    const {host, handle} = await mount(app({id: 'page', type: 'box', version: 2, children: [
      {id: 'label', type: 'text', text: '{v}', as: 'p', fields: [{key: 'v', from: scaled}], shownWhile: {from: gate}},
      {id: 'visual', type: 'box', children: [], style: {width: '42px'}, motion: [
        ...['width', 'height', 'blur', 'stroke-width', 'clip-inset', 'hue', 'background-hue'].map(property => ({property, from: scaled, range: [10, 90], to: [0, 40]})),
      ]},
    ]}));
    const send = (bands: number[]) => beatOutlet(handle).send({selector: 'report', atoms: [{type: 'dict', value: {bands}}]});
    const label = host.querySelector<HTMLElement>('[data-node="label"]')!;
    const style = host.querySelector<HTMLElement>('[data-node="visual"]')!.style;
    send([-20, -20]);
    expect([handle.read(selected), handle.read(scaled), handle.read(gate)]).toEqual([-20, 30, 1]);
    expect([label.textContent, label.hidden]).toEqual(['30', false]);
    expect([style.width, style.height, style.filter, style.strokeWidth, style.clipPath]).toEqual(['10px', '10px', 'blur(10px)', '10px', 'inset(10%)']);
    expect(style.color).not.toBe('');
    expect(style.backgroundColor).not.toBe('');
    send([-20, -120]);
    expect([handle.read(scaled), label.hidden]).toEqual([90, true]);
    send([]);
    expect(handle.read(scaled)).toBeUndefined();
    expect([style.width, style.height, style.filter, style.color, style.clipPath]).toEqual(['42px', '', '', '', '']);
    beatOutlet(handle).send({selector: 'report', atoms: [{type: 'array', value: ['first', 'last']}]});
    expect(handle.read({event: {...outlet, item: 1}})).toBe('last');
    expect(handle.read({event: {...outlet, field: 'length'}})).toBeUndefined();
  });

  it('smooths by elapsed milliseconds independently of read frequency and starts fresh after an absent value', async () => {
    const from = {event: {module: 'session', port: 'beat', index: 0, smoothMs: 200}};
    const {handle} = await mount(app({id: 'page', type: 'box', version: 2, children: [
      {id: 'label', type: 'text', text: '{v}', as: 'p', fields: [{key: 'v', from}]},
    ]}));
    let now = 0;
    const spy = vi.spyOn(performance, 'now').mockImplementation(() => now);
    try {
      const beat = beatOutlet(handle);
      beat.send(parseMessage('level 0'));
      now = 10;
      beat.send(parseMessage('level 1'));
      now = 110;
      expect([handle.read(from), handle.read(from)]).toEqual([.5, .5]);
      beat.send(parseMessage('level 0'));
      now = 210;
      expect(handle.read(from)).toBe(.25);
      beat.send(parseMessage('bang'));
      expect(handle.read(from)).toBeUndefined();
      beat.send(parseMessage('level 1'));
      expect(handle.read(from)).toBe(1);
    } finally { spy.mockRestore(); }
  });

  it('rejects malformed event paths and nonfinite transforms', () => {
    for (const bad of [{field: ''}, {field: 0}, {item: -.5}, {range: [1, 1]}, {to: [1]}, {threshold: Infinity}, {smoothMs: -1}, {invert: 1}]) {
      expect(() => readSource({event: {module: 'session', port: 'beat', ...bad}})).toThrow();
    }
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
    // An address that does not read names none: the page starts on its first scene.
    history.replaceState(null, '', '#scene=%E0%A4%A');
    const third = await mount(app(scenes));
    expect(third.handle.scene).toBe('title');
    // It is the page's own address that names it, also on a site whose links are read from another.
    history.replaceState(null, '', '/study?level=2#top');
    const base = document.head.appendChild(document.createElement('base'));
    try {
      for (const href of ['/site/', 'https://elsewhere.example/a/']) {
        base.href = href;
        for (const name of ['play', 'title']) {
          third.handle.setScene(name);
          expect(location.href).toBe(`${location.origin}/study?level=2#scene=${name}`);
        }
      }
    } finally { base.remove(); history.replaceState(null, '', '/'); }
    // Where the browser takes no address, as Firefox does in a frame given as text, the scene changes all the same.
    const refuse = vi.spyOn(history, 'replaceState').mockImplementation(() => { throw new DOMException('The operation is insecure.', 'SecurityError'); });
    try { third.handle.setScene('play'); } finally { refuse.mockRestore(); }
    expect(third.handle.scene).toBe('play');
  });

  it('lets Tab leave a node that was pressed on its text, as Safari does not by itself', async () => {
    const {host} = await mount(app({id: 'page', type: 'box', version: 2, children: [{id: 'pad', type: 'box', label: 'Pad', children: [{id: 'pad-text', type: 'text', as: 'p', text: 'Hold'}]}],
      interactions: [{id: 'down', on: {press: 'pad'}, do: [{step: {module: 'score', param: 'score'}, by: 1}]}]}));
    const node = host.querySelector<HTMLElement>('[data-node="pad"]')!, text = host.querySelector<HTMLElement>('[data-node="pad-text"]')!;
    text.dispatchEvent(new PointerEvent('pointerdown', {button: 0, pointerId: 1, bubbles: true}));
    text.dispatchEvent(new PointerEvent('pointerup', {button: 0, pointerId: 1, bubbles: true}));
    node.focus();
    // It takes the focus anew, which is where Safari looks for the next stop from, once.
    const focus = vi.spyOn(node, 'focus');
    const tab = () => node.dispatchEvent(new KeyboardEvent('keydown', {key: 'Tab', shiftKey: true, bubbles: true}));
    tab(); tab();
    expect(focus).toHaveBeenCalledTimes(1);
    expect(node.getRootNode()).toHaveProperty('activeElement', node);
  });

  it('gives every press its release, off the node and when the browser takes the pointer or the focus, and leaves a shortcut to the browser', async () => {
    const pad = {id: 'page', type: 'box', version: 2, children: [{id: 'pad', type: 'box', label: 'Pad', children: [{id: 'pad-text', type: 'text', as: 'p', text: 'Hold'}]}],
      interactions: [
        {id: 'down', on: {press: 'pad'}, do: [{step: {module: 'score', param: 'score'}, by: 1}]},
        {id: 'up', on: {release: 'pad'}, do: [{step: {module: 'score', param: 'score'}, by: -1}]},
        {id: 'key', on: {key: 'KeyR'}, do: [{set: {module: 'score', param: 'score'}, to: 9}]},
      ]};
    const {host, handle} = await mount(app(pad));
    const node = host.querySelector<HTMLElement>('[data-node="pad"]')!;
    const held = () => handle.read({value: {module: 'score', param: 'score'}});
    const pointer = (target: EventTarget, type: string, pointerId: number) => target.dispatchEvent(new PointerEvent(type, {button: 0, pointerId, bubbles: true}));
    // Let go off the node: the release still runs, once.
    pointer(node, 'pointerdown', 3);
    expect(held()).toBe(1);
    pointer(document.body, 'pointerup', 3);
    expect(held()).toBe(0);
    pointer(document.body, 'pointerup', 3);
    expect(held()).toBe(0);
    // Let go on the node: once, though the event reaches the document too.
    pointer(node, 'pointerdown', 3); pointer(node, 'pointerup', 3);
    expect(held()).toBe(0);
    // The browser takes the pointer for a scroll.
    pointer(node, 'pointerdown', 4); pointer(node, 'pointercancel', 4);
    expect(held()).toBe(0);
    // Another pointer coming up elsewhere releases nothing.
    pointer(node, 'pointerdown', 5); pointer(document.body, 'pointerup', 6);
    expect(held()).toBe(1);
    pointer(document.body, 'pointerup', 5);
    // The focus leaves with the key down.
    node.dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', bubbles: true}));
    expect(held()).toBe(1);
    node.dispatchEvent(new FocusEvent('blur'));
    expect(held()).toBe(0);
    node.dispatchEvent(new FocusEvent('blur'));
    expect(held()).toBe(0);
    // A key held with Command, Control or Alt is the browser's: the page does nothing and cancels nothing.
    for (const modifier of [{metaKey: true}, {ctrlKey: true}, {altKey: true}]) {
      const shortcut = new KeyboardEvent('keydown', {key: 'r', code: 'KeyR', bubbles: true, cancelable: true, ...modifier});
      document.dispatchEvent(shortcut);
      expect([held(), shortcut.defaultPrevented]).toEqual([0, false]);
    }
    const plain = new KeyboardEvent('keydown', {key: 'r', code: 'KeyR', bubbles: true, cancelable: true});
    document.dispatchEvent(plain);
    expect([held(), plain.defaultPrevented]).toEqual([9, true]);
  });

  /** A box to hold, whose press counts up and whose release counts up by ten, and a picture beside it. */
  const pads = {id: 'page', type: 'box', version: 2, children: [
    {id: 'pad', type: 'box', children: [{id: 'pad-text', type: 'text', as: 'p', text: 'Hold {n}', fields: [{key: 'n', from: {value: {module: 'score', param: 'score'}}}]}]},
    {id: 'picture', type: 'image', src: 'pad.png', alt: 'Drum'}, {id: 'face', type: 'component', module: 'score', label: 'Face'},
  ], interactions: ['pad', 'picture', 'face'].flatMap(id => [
    {id: `${id}-down`, on: {press: id}, do: [{step: {module: 'score', param: 'score'}, by: 1}]},
    {id: `${id}-up`, on: {release: id}, do: [{step: {module: 'score', param: 'score'}, by: 4}]},
  ])};
  const value = (handle: AppHandle) => handle.read({value: {module: 'score', param: 'score'}});

  it('keeps every repeat of a held key it answers from scrolling the page, and does its action once', async () => {
    const {host, handle} = await mount(app({...pads, interactions: [...pads.interactions, {id: 'space', on: {key: 'Space'}, do: [{set: {module: 'score', param: 'score'}, to: 7}]}]}));
    const key = (target: EventTarget, init: KeyboardEventInit) => {
      const event = new KeyboardEvent('keydown', {key: ' ', code: 'Space', bubbles: true, cancelable: true, ...init});
      target.dispatchEvent(event);
      return event.defaultPrevented;
    };
    const pad = host.querySelector('[data-node="pad"]')!;
    expect([key(pad, {}), key(pad, {repeat: true}), key(pad, {repeat: true}), value(handle)]).toEqual([true, true, true, 1]);
    expect([key(document.body, {}), value(handle)]).toEqual([true, 7]);
    handle.act({set: {module: 'score', param: 'score'}, to: 2});
    expect([key(document.body, {repeat: true}), value(handle)]).toEqual([true, 2]);
    // A key the page does not name scrolls as ever.
    expect(key(document.body, {key: 'PageDown', code: 'PageDown', repeat: true})).toBe(false);
  });

  it('takes a click no pointer made, as a screen reader makes one, for a press and its release', async () => {
    const {host, handle} = await mount(app(pads));
    const pad = host.querySelector<HTMLElement>('[data-node="pad"]')!;
    pad.click();
    expect(value(handle)).toBe(5);
    // On the text in it, where a reader that explores by touch lands.
    host.querySelector<HTMLElement>('[data-node="pad-text"]')!.click();
    expect(value(handle)).toBe(10);
    // The click a pointer leaves behind was heard as that pointer's press.
    handle.act({set: {module: 'score', param: 'score'}, to: 0});
    pad.dispatchEvent(new PointerEvent('pointerdown', {button: 0, pointerId: 1, bubbles: true}));
    pad.dispatchEvent(new PointerEvent('pointerup', {button: 0, pointerId: 1, bubbles: true}));
    pad.dispatchEvent(new MouseEvent('click', {detail: 1, bubbles: true}));
    expect(value(handle)).toBe(5);
    // A component's own button is the component's.
    const button = document.createElement('button');
    host.querySelector('[data-node="face"]')!.append(button);
    button.click();
    expect(value(handle)).toBe(5);
  });

  it('does not let a press on a picture become a drag, and ends the press for a drag a component offers', async () => {
    const {host, handle} = await mount(app(pads));
    const pointer = (target: EventTarget, type: string) => target.dispatchEvent(new PointerEvent(type, {button: 0, pointerId: 2, bubbles: true}));
    const drag = (target: EventTarget) => { const event = new Event('dragstart', {bubbles: true, cancelable: true, composed: true}); target.dispatchEvent(event); return event.defaultPrevented; };
    const picture = host.querySelector('[data-node="picture"]')!, face = host.querySelector('[data-node="face"]')!;
    // Nobody holds it: a picture may be dragged out of a page.
    expect(drag(picture)).toBe(false);
    pointer(picture, 'pointerdown');
    expect([drag(picture), value(handle)]).toEqual([true, 1]);
    pointer(document.body, 'pointerup');
    expect(value(handle)).toBe(5);
    handle.act({set: {module: 'score', param: 'score'}, to: 0});
    const clip = document.createElement('div');
    clip.setAttribute('draggable', 'true');
    face.append(clip);
    pointer(clip, 'pointerdown');
    expect([drag(clip), value(handle)]).toEqual([false, 5]);
    pointer(clip, 'pointercancel');
    expect(value(handle)).toBe(5);
  });

  it('keeps a pointer that pressed a node of the page until it comes up, and leaves those on a component\'s face to it', async () => {
    const {host} = await mount(app(pads));
    const captured: string[] = [];
    for (const element of host.querySelectorAll<HTMLElement>('[data-node], [data-node] *')) element.setPointerCapture = id => { captured.push(`${element.dataset.node ?? element.localName} ${id}`); };
    const down = (selector: string, pointerId: number) => host.querySelector(selector)!.dispatchEvent(new PointerEvent('pointerdown', {button: 0, pointerId, bubbles: true}));
    down('[data-node="pad-text"]', 4); down('[data-node="picture"]', 5); down('[data-node="face"]', 6);
    expect(captured).toEqual(['pad-text 4', 'picture 5']);
  });

  it('is called by what it shows, its values included, and by a written name only where there is one or nothing to read', async () => {
    const {host} = await mount(app({...pads, children: [...pads.children, {id: 'dot', type: 'box', name: 'dot', children: []}],
      interactions: ['pad', 'picture', 'face', 'dot'].map(id => ({id, on: {press: id}, do: [{session: 'play'}]}))}));
    const named = (id: string) => host.querySelector(`[data-node="${id}"]`)!.getAttribute('aria-label');
    expect(['pad', 'picture', 'face', 'dot'].map(named)).toEqual([null, null, 'Face', 'dot']);
    expect(host.querySelector('[data-node="pad"]')!.textContent).toBe('Hold 0');
  });

  it('leaves a press on a choice, a tab or a link of a component to the component', async () => {
    const {host, handle} = await mount(app(pads));
    const face = host.querySelector('[data-node="face"]')!;
    for (const role of ['option', 'tab', 'radio', 'menuitem', 'link']) {
      const control = document.createElement('div');
      control.setAttribute('role', role);
      face.append(control);
      control.dispatchEvent(new PointerEvent('pointerdown', {button: 0, pointerId: 1, bubbles: true}));
    }
    expect(value(handle)).toBe(0);
  });

  it('starts the audio with a page key as the first press, wherever the focus is', async () => {
    const context = Object.assign(new FakeAudioContext(), {state: 'suspended'});
    const resume = vi.spyOn(context, 'resume');
    const {handle} = await mount(app({...pads, interactions: [{id: 'hit', on: {key: 'KeyR'}, do: [{step: {module: 'score', param: 'score'}, by: 1}]}]}),
      {component: {audio: new ModuleAudioEnvironment({context: context as unknown as BaseAudioContext})}});
    document.body.dispatchEvent(new KeyboardEvent('keydown', {key: 'x', code: 'KeyX', bubbles: true}));
    expect(resume).not.toHaveBeenCalled();
    document.body.dispatchEvent(new KeyboardEvent('keydown', {key: 'r', code: 'KeyR', bubbles: true}));
    expect([resume.mock.calls.length > 0, value(handle)]).toEqual([true, 1]);
  });
});

describe('scenes, layout and motion (DEC-142, APPS-A6)', () => {
  it('goes to the scene its address comes to name, and keeps what else the site has in the fragment', async () => {
    const scenes = {id: 'page', type: 'box', version: 2, scenes: true, children: ['a', 'b'].map(id => ({id, type: 'box', children: []}))};
    history.replaceState(null, '', '#x=1&scene=b&y=2');
    const {handle} = await mount(app(scenes)), {handle: apart} = await mount(app(scenes), {address: false});
    expect([handle.scene, apart.scene]).toEqual(['b', 'a']);
    handle.setScene('a');
    expect(location.hash).toBe('#x=1&y=2&scene=a');
    const goes = async (hash: string) => { const changed = new Promise(resolve => addEventListener('hashchange', resolve, {once: true})); location.hash = hash; await changed; return handle.scene; };
    expect([await goes('#scene=b'), await goes('#scene=none'), await goes('#top'), await goes('#scene=a')]).toEqual(['b', 'b', 'b', 'a']);
    expect(apart.scene).toBe('a');
    handle.destroy();
    await goes('#scene=b');
    expect(handle.scene).toBe('a');
  });

  it('shows a scene with a condition of its own while it is the scene and the condition holds', async () => {
    const {host, handle} = await mount(app({id: 'page', type: 'box', version: 2, scenes: true, children: [{id: 'a', type: 'box', children: []},
      {id: 'b', type: 'box', shownWhile: {from: {value: {module: 'score', param: 'score'}}, above: 5}, children: []}]}));
    const shown = () => ['a', 'b'].filter(id => !host.querySelector<HTMLElement>(`[data-node="${id}"]`)!.hidden);
    const score = (to: number) => handle.act({set: {module: 'score', param: 'score'}, to});
    expect(shown()).toEqual(['a']);
    score(9);
    expect(shown()).toEqual(['a']);
    handle.setScene('b');
    expect(shown()).toEqual(['b']);
    score(1);
    expect(shown()).toEqual([]);
    handle.setScene('a');
    expect(shown()).toEqual(['a']);
  });

  it('draws no hidden node, whatever display its style, its style for a narrow page or the style sheet gives it', async () => {
    const child = (id: string, more: object) => ({id, type: 'box', class: 'one two three', children: [], ...more});
    const {host} = await mount(app({id: 'page', type: 'box', version: 2, scenes: true, css: '.one.two.three { display: grid !important }',
      children: [child('a', {}), child('b', {style: {display: 'grid !important'}, narrow: {display: 'grid'}}), child('c', {style: {display: 'grid !/**/important/* a */'}})]}));
    const node = host.querySelector<HTMLElement>('[data-node="b"]')!;
    expect([node.hidden, node.style.display, node.style.getPropertyPriority('display')]).toEqual([true, 'grid', '']);
    const commented = host.querySelector<HTMLElement>('[data-node="c"]')!;
    expect([commented.hidden, commented.style.getPropertyPriority('display')]).toEqual([true, '']);
    // jsdom reads no container query: the weight of the rule is what tells, an ID's against any number of classes.
    expect(APP_PAGE_CSS).toContain('[data-wm-app] [hidden]:not(#wm-shown) { display: none !important; }');
  });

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

  it('names an asset, a parameter, a port and a scene by any name a project or a box may have', async () => {
    const id = '7 cover.art 封面', long = `p${'x'.repeat(255)}`, name = `The ${'long '.repeat(14)}one`;
    const layout = {id: 'page', type: 'box', version: 2, scenes: true, children: [
      {id: 'cover', type: 'box', name, children: [{id: 'picture', type: 'image', src: '', alt: 'Cover', asset: id},
        {id: 'there', type: 'text', as: 'p', text: 'There', shownWhile: {from: {scene: true}, is: name}}]},
    ], interactions: [{id: 'show', on: {event: {module: 'score', port: long}}, do: [{scene: name}, {set: {module: 'score', param: long}, to: 1}]}]};
    const page = parseAppPage(layout);
    expect(page.children[0]).toMatchObject({name, children: [{asset: id}, {shownWhile: {is: name}}]});
    expect(page.interactions).toEqual(layout.interactions);
    const project = parseModuleProject({...app(layout), assets: [{id, uri: 'pictures/cover.png', mediaType: 'image/png'}]});
    const {host} = await mount(project, {component: {resolveAsset: async () => 'data:image/png;base64,iVBORw0KGgo='}});
    await settled();
    expect(host.querySelector('[data-node="picture"]')!.getAttribute('src')).toBe('data:image/png;base64,iVBORw0KGgo=');
    // One that no project could declare is still left out.
    for (const asset of ['', 'x'.repeat(257), 7]) expect(parseAppPage({id: 'page', type: 'box', children: [{id: 'i', type: 'image', src: '', alt: '', asset}]}).children[0]).not.toHaveProperty('asset');
  });

  it('puts a node a value moved back where it was when the value comes back to its start', async () => {
    const {host, handle} = await mount(app({id: 'page', type: 'box', version: 2, children: [
      {id: 'slide', type: 'text', as: 'p', text: 'Slide', motion: [{property: 'translate-x', from: {value: {module: 'score', param: 'score'}}, range: [0, 10], to: [0, 100]}]},
      {id: 'still', type: 'text', as: 'p', text: 'Still', motion: [{property: 'opacity', from: {value: {module: 'score', param: 'score'}}, range: [0, 10], to: [1, 0]}]},
    ]}));
    const slide = host.querySelector<HTMLElement>('[data-node="slide"]')!;
    handle.act({set: {module: 'score', param: 'score'}, to: 5});
    expect(slide.style.translate).toBe('50px 0px');
    handle.act({set: {module: 'score', param: 'score'}, to: 0});
    expect(slide.style.translate).toBe('0px 0px');
    // A node no value moves is given no translation.
    expect(host.querySelector<HTMLElement>('[data-node="still"]')!.style.translate).toBe('');
  });
});

describe('a page laid out and styled as a web page (DEC-155)', () => {
  const css = `@keyframes rise { from { opacity: 0 } to { opacity: 1 } }
.caption { color: #f3c35b; animation: rise 2s ease-out; }
@media (max-width: 600px) { .caption { font-size: 14px; } }
@font-face { font-family: Hand; src: local("Chalkboard SE"); }`;

  it('reads classes, a filled component, the new properties and a style sheet that stays inside the app and loads nothing', () => {
    const read = parseAppPage({id: 'page', type: 'box', version: 2, class: 'night  night bad.name meadow', css, children: [
      {id: 'field', type: 'component', module: 'field', fit: 'fill', style: {position: 'absolute', inset: '0', 'z-index': '0', filter: 'url(#glow)'}},
      {id: 'caption', type: 'text', as: 'p', text: 'good things', class: 'caption', style: {position: 'absolute', top: '8%', transform: 'translateX(-50%)', 'text-shadow': '0 0 8px gold', animation: 'rise 2s'}},
    ]});
    expect(read.class).toBe('night meadow');
    expect(read.children[0]).toMatchObject({fit: 'fill', style: {position: 'absolute', inset: '0', 'z-index': '0'}});
    // A value that fetches is left out, as before.
    expect((read.children[0] as {style: Record<string, string>}).style.filter).toBeUndefined();
    expect((read.children[1] as {style: Record<string, string>}).style).toEqual({position: 'absolute', top: '8%', transform: 'translateX(-50%)', 'text-shadow': '0 0 8px gold', animation: 'rise 2s'});
    expect(read.css).toBe(css);
    // Keyframes and font faces stand at the top; the rules, media queries included, inside the app.
    const sheet = pageStyleSheet(read);
    expect(sheet.startsWith('@keyframes rise')).toBe(true);
    expect(sheet).toContain('@font-face { font-family: Hand; src: local("Chalkboard SE"); }');
    expect(sheet).toMatch(/\[data-wm-app\] \{\n\.caption \{ color: #f3c35b; animation: rise 2s ease-out; \}\n@media \(max-width: 600px\) \{ \.caption \{ font-size: 14px; \} \}\n\}$/);
    expect(pageStyleSheet({css: '.a { color: red }'}, '[data-app="one"]')).toBe('[data-app="one"] {\n.a { color: red }\n}');
    // A sheet that would load, escape, break out or reach outside is refused, and left out of a page.
    for (const [bad, problem] of [
      ['.a { background: url(https://x.test/a.png) }', /url\(/], ['.a { background: image-set("a.png" 1x) }', /image-set\(/], ['@import "x.css";', /@import/],
      ['.a { content: "\\75 rl(" }', /escape/], ['.a { color: red } </style><script>', /</], ['.a { color: red', /not closed/], ['.a { color: red } }', /closes nothing/],
      ['.a { content: "open }', /does not end/], ['@page { margin: 0 }', /@page/], ['/* open', /comment/],
    ] as const) expect(pageCssProblem(bad)).toMatch(problem);
    expect(pageCssProblem(css)).toBeUndefined();
    expect(parseAppPage({id: 'page', type: 'box', css: '.a { background: url(x.png) }', children: []}).css).toBeUndefined();
    // An escape that spells a function is left out of a node's style as the function is.
    expect(parseAppPage({id: 'page', type: 'box', style: {background: 'u\\72l(https://x.test/a.png)', color: 'red'}, children: []}).style).toEqual({color: 'red'});
  });

  it('sets its text in the project\'s own fonts, under the names they have on the page, in markup it makes and markup it adopts', async () => {
    const faces = new Set<{family: string}>();
    vi.stubGlobal('FontFace', class { constructor(readonly family: string) {} load() { return Promise.resolve(this); } });
    Object.defineProperty(document, 'fonts', {value: faces, configurable: true});
    try {
      const layout = {id: 'page', type: 'box', version: 2, css: '.caption { font: 12px "Plate Mono"; }', children: [
        {id: 'title', type: 'text', as: 'h1', text: 'Plate Mono', style: {'font-family': 'Plate Mono, serif'}, narrow: {'font-family': '"Plate Mono"'}},
        {id: 'caption', type: 'text', as: 'p', text: 'plain', class: 'caption', style: {color: 'black'}},
      ]};
      const made = parseModuleProject({...app(layout), assets: [{id: 'face', uri: 'https://example.test/plate.woff2'}], layout: {modules: [], page: layout, fonts: [{family: 'Plate Mono', asset: 'face'}]}});
      for (const written of [false, true]) {
        const host = document.createElement('div');
        document.body.append(host);
        if (written) host.innerHTML = appPageMarkup(parseAppPage(layout));
        const handle = mountApp(host, made, {component: {audio: environment()}});
        handles.push(handle);
        await handle.ready;
        const name = [...faces].at(-1)!.family, sheet = host.querySelector('style')!.textContent!, title = host.querySelector<HTMLElement>('[data-node="title"]')!;
        expect(name).toMatch(/^wm-font-/);
        expect(title.getAttribute('style')).toBe(`font-family: ${name}, serif`);
        expect(title.textContent).toBe('Plate Mono');
        expect(host.querySelector('[data-node="caption"]')!.getAttribute('style')).toBe('color: black');
        expect(sheet).toContain(`.caption { font: 12px ${name}; }`);
        expect(sheet).toContain(`font-family: ${name} !important`);
        expect(sheet).not.toContain('Plate Mono');
        // The page the app gives, and the project it saves, are the author's.
        expect(handle.page).toEqual(parseAppPage(layout));
        expect((await handle.save()).layout.page).toEqual(layout);
      }
    } finally { delete (document as {fonts?: unknown}).fonts; vi.unstubAllGlobals(); }
  });

  it('sets the text of markup it adopts in the project\'s fonts each time one is mounted on it, and leaves the author\'s words there', async () => {
    const faces = new Set<{family: string}>();
    vi.stubGlobal('FontFace', class { constructor(readonly family: string) {} load() { return Promise.resolve(this); } });
    Object.defineProperty(document, 'fonts', {value: faces, configurable: true});
    try {
      const layout = {id: 'page', type: 'box', version: 2, children: [{id: 'title', type: 'text', as: 'h1', text: 'Practice', style: {'font-family': 'Plate Mono, serif'}}]};
      const made = parseModuleProject({...app(layout), assets: [{id: 'face', uri: 'https://example.test/plate.woff2'}], layout: {modules: [], page: layout, fonts: [{family: 'Plate Mono', asset: 'face'}]}});
      const host = document.createElement('div'), text = () => host.querySelector('[data-node="title"]')!.getAttribute('style');
      document.body.append(host);
      host.innerHTML = appPageMarkup(parseAppPage(layout));
      const written = text(), named = () => `font-family: ${[...faces].map(face => face.family).join()}, serif`;
      expect(written).toBe('font-family: Plate Mono, serif');
      // One after the other: each document's fonts have names of their own, and only those of the one shown are on the page.
      const handle = mountApp(host, made, {component: {audio: environment()}});
      handles.push(handle);
      const names = [named()];
      expect(text()).toBe(names[0]);
      for (let time = 0; time < 2; time++) {
        await handle.load(made);
        expect(faces.size).toBe(1);
        expect(text()).toBe(named());
        names.push(named());
      }
      expect(new Set(names).size).toBe(3);
      handle.destroy();
      expect(text()).toBe(written);
      const next = mountApp(host, made, {component: {audio: environment()}});
      handles.push(next);
      expect(text()).toBe(named());
      next.destroy();
      expect(text()).toBe(written);
    } finally { delete (document as {fonts?: unknown}).fonts; vi.unstubAllGlobals(); }
  });

  it('keeps a style sheet inside the app: no rule of it can name the app itself, its siblings or what holds it', () => {
    // The sheet is nested in the app's root, and each of these would take a rule out of it.
    for (const [bad, problem] of [
      ['& ~ * { display: none }', /&/], ['html:has(&) body > * { display: none }', /&/], ['div:not(&) { display: none }', /&/], ['.a { &:hover { color: red } }', /&/],
      ['~ * { display: none }', /begin with/], ['.a, + .b { color: red }', /begin with/], ['@media (min-width: 1px) { /* out */ ~ * { color: red } }', /begin with/],
      ['@scope (html) { body { display: none } }', /@scope/],
      // What acts on the whole document: a registered property replaces every fallback of that name, a layer takes a place in the host's order.
      ['@property --wm-foreground { syntax: "*"; inherits: true; initial-value: red; }', /@property/], ['.a { color: red } @property --x { syntax: "*"; inherits: false }', /@property/],
      ['@layer base, top;', /@layer/], ['@layer base { .a { color: red } }', /@layer/], ['@media (min-width: 1px) { @layer top { .a { color: red } } }', /@layer/],
      ['position: fixed; inset: 0; z-index: 99999;', /inside a rule/], ['.a { color: red } z-index: 9', /ends outside a rule/],
    ] as const) {
      expect(pageCssProblem(bad)).toMatch(problem);
      expect(pageStyleSheet({css: bad})).toBe('');
      expect(parseAppPage({id: 'page', type: 'box', css: bad, children: []}).css).toBeUndefined();
    }
    // What stays inside is a page's to write: siblings and parents of its own nodes, an ampersand in a string, a list of layers.
    for (const good of [
      '.a ~ .b { color: red }', '.a:has(+ .b) > .c { color: red }', '[class~="a"] { color: red }', '[data-node="x"]::after { content: "a & b; ~ c {" }',
      '.a { color: red };', '> .a { color: red }', '@keyframes flower-rise { from { opacity: 0 } }\n.a { animation: flower-rise 1s }',
      '@font-face { font-family: Flower Hand; src: local("Chalkboard SE"); }', '@supports (display: grid) { @container (min-width: 20em) { .a { display: grid } } }',
    ]) expect(pageCssProblem(good)).toBeUndefined();
  });

  it('writes classes and its style sheet into the page, and a filled place stretches a component\'s face, its boxes in proportion', async () => {
    const plot = (id: string, values: number[]) => ({id, contextId: 'inside', label: 'plot bars', plugin: {id: 'webmusic.plot', version: '1.0.0'}, config: {mode: 'bars', values}});
    const layout = {id: 'page', type: 'box', version: 2, class: 'night', css, style: {position: 'relative', height: '400px'}, children: [
      {id: 'back', type: 'component', module: 'field', fit: 'fill', style: {position: 'absolute', inset: '0'}},
      {id: 'caption', type: 'text', as: 'p', text: 'good things', class: 'caption', style: {position: 'absolute', top: '8%', 'z-index': '2'}},
    ]};
    const project = parseModuleProject({schema: 'webmusic.module-project', version: 1, id: 'app', contexts: [{id: 'root'}, {id: 'inside', parentId: 'root', ownerModuleId: 'field'}],
      modules: [
        {id: 'field', contextId: 'root', label: 'component field', plugin: {id: 'webmusic.nested', version: '1.0.0'}, config: {embed: true}},
        plot('wide', [0.2, 0.8]), plot('corner', [0.5]),
      ],
      layout: {modules: [], page: layout, presentation: [{moduleId: 'wide', x: 0, y: 0, width: 200, height: 100}, {moduleId: 'corner', x: 100, y: 60, width: 100, height: 40}]}});
    const {host} = await mount(project);
    const root = host.querySelector<HTMLElement>('[data-node="page"]')!;
    const caption = host.querySelector<HTMLElement>('[data-node="caption"]')!;
    expect([root.className, caption.className, caption.style.position, caption.style.zIndex]).toEqual(['night', 'caption', 'absolute', '2']);
    const sheet = host.querySelector('style')!.textContent!;
    expect(sheet).toContain('@keyframes rise');
    expect(sheet).toMatch(/\[data-wm-app="[^"]+"\] \{\n\.caption/);
    const back = host.querySelector<HTMLElement>('[data-node="back"]')!;
    expect(back.dataset.fit).toBe('fill');
    const face = back.querySelector<HTMLElement>(':scope > .wmc__placed')!;
    expect(face.hasAttribute('data-fill')).toBe(true);
    const cells = [...face.querySelectorAll<HTMLElement>(':scope > .wmc__item')].map(cell => [cell.style.left, cell.style.top, cell.style.width, cell.style.height]);
    expect(cells).toEqual([['0%', '0%', '100%', '100%'], ['50%', '60%', '50%', '40%']]);
    // An export writes the classes, and the style sheet in the page's head.
    expect(appPageMarkup(parseAppPage(layout))).toContain('<p data-node="caption" class="caption"');
    expect(appPageSource(project, {title: 'Night'})).toMatch(/<style>[\s\S]*@keyframes rise[\s\S]*<\/style>/);
  });
});

describe('every component of an app runs on its Session (DEC-155)', () => {
  it('mounts a component the page does not show, unseen, so it plays and computes all the same', async () => {
    const meter = findComponentManifest('meter')!;
    const project = parseModuleProject({schema: 'webmusic.module-project', version: 1, id: 'app', contexts: [{id: 'root'}],
      modules: [{id: 'level', contextId: 'root', label: 'meter', plugin: {id: meter.plugin, version: '1.0.0'}, config: {}}],
      layout: {modules: [], page: {id: 'page', type: 'box', version: 2, children: [{id: 'title', type: 'text', as: 'h1', text: 'Nothing shown'}]}}});
    const {host, handle} = await mount(project);
    const holder = host.querySelector<HTMLElement>('[data-wm-unplaced]')!;
    expect(holder.hidden).toBe(true);
    const element = holder.querySelector(meter.tag)!;
    expect(element.isConnected).toBe(true);
    handle.destroy();
    expect(host.querySelector('[data-wm-unplaced]')).toBeNull();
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

  it('delivers a timed message in the lookahead, and pauses for the bar line a hair before it', async () => {
    const context = new FakeAudioContext() as unknown as BaseAudioContext & {currentTime: number};
    const clock = messageClockFor(context);
    const project = app({id: 'page', type: 'box', version: 2, children: []});
    const timed = parseModuleProject({...project, modules: [...project.modules,
      {id: 'count', contextId: 'root', plugin: {id: 'webmusic.counter', version: '1.0.0'}, config: {}},
    ]});
    const {handle} = await mount(timed, {component: {audio: new ModuleAudioEnvironment({context})}});
    const {runtime} = handle.component;
    const session = runtime.session!;
    const outlet = runtime.getModule('count')!.ports!().find(port => port.id === 'count') as MessageOutputPort;
    const received: Message[] = [];
    const off = outlet.subscribe(value => received.push(value));
    handle.act({session: 'play', at: 'bar'});
    await settled();
    expect(session.snapshot.paused).toBe(false);
    context.currentTime = .15;
    handle.act({send: {module: 'count', port: 'trigger', text: 'bang'}, at: 'bar'});
    handle.act({session: 'pause', at: 'bar'});
    // Start-up can place the first downbeat ahead of the play request.
    const bar = context.currentTime + (2 - session.position);
    context.currentTime = bar - 1.5 * clock.lookahead;
    clock.tick();
    expect(received).toHaveLength(0);
    context.currentTime = bar - .9 * clock.lookahead;
    clock.tick();
    await settled();
    expect(received).toHaveLength(1);
    expect(received[0]!.time).toBeCloseTo(bar, 6);
    expect(session.snapshot.paused).toBe(false);
    // Before anything that begins with the bar can sound, and at the place of the bar all the same.
    context.currentTime = bar - .4 * clock.lookahead;
    clock.tick();
    await settled();
    expect(session.snapshot.paused).toBe(true);
    expect(session.position).toBeCloseTo(2, 9);
    off();
  });

  it('lets go of an action landed on the grid once it has run: taking the app away calls off only what still waits', async () => {
    const context = new FakeAudioContext() as unknown as BaseAudioContext & {currentTime: number};
    const clock = messageClockFor(context);
    const schedule = clock.schedule.bind(clock);
    // The cancel function of each action the page schedules, and of nothing a module schedules for itself.
    const cancels: ReturnType<typeof vi.fn>[] = [];
    let acting = false;
    const spy = vi.spyOn(clock, 'schedule').mockImplementation((time, callback) => {
      const cancel = schedule(time, callback);
      if (!acting) return cancel;
      const watched = vi.fn(cancel);
      cancels.push(watched);
      return watched;
    });
    try {
      const {handle} = await mount(app({id: 'page', type: 'box', version: 2, children: []}), {component: {audio: new ModuleAudioEnvironment({context})}});
      handle.act({session: 'play'});
      await settled();
      const onTheBeat = () => { acting = true; try { handle.act({session: 'play', at: 'beat'}); } finally { acting = false; } };
      for (let count = 0; count < 3; count++) onTheBeat();
      expect(cancels.length).toBe(3);
      // The clock passes them: each runs, and the page forgets it.
      context.currentTime += 4;
      await new Promise(resolve => setTimeout(resolve, 60));
      onTheBeat();
      handle.destroy();
      expect(cancels.map(cancel => cancel.mock.calls.length)).toEqual([0, 0, 0, 1]);
    } finally { spy.mockRestore(); }
  });
});

describe('what an app\'s action waits for (DEC-143)', () => {
  /** An app playing from 0 at 120, four beats a bar, with interactions of its own, on a context whose time the test moves. */
  async function playing(interactions: readonly object[] = []) {
    const context = new FakeAudioContext() as unknown as BaseAudioContext & {currentTime: number}, clock = messageClockFor(context);
    const project = app({id: 'page', type: 'box', version: 2, children: [], interactions});
    const {handle} = await mount(parseModuleProject({...project, modules: [...project.modules,
      {id: 'count', contextId: 'root', plugin: {id: 'webmusic.counter', version: '1.0.0'}, config: {}},
    ]}), {component: {audio: new ModuleAudioEnvironment({context})}});
    const {runtime} = handle.component, session = runtime.session!;
    /** Let time go on by so many seconds, 5 ms at a time. */
    const run = async (seconds: number) => {
      for (let steps = Math.round(seconds / 0.005); steps > 0; steps--) { context.currentTime += 0.005; clock.tick(); for (let turn = 0; turn < 4; turn++) await Promise.resolve(); }
    };
    /** Let time go on until the Session has played `seconds` more, or stands. */
    const until = async (position: number) => { for (let steps = 0; steps < 4000 && !session.snapshot.paused && session.position < position; steps++) await run(0.005); };
    const sent: number[] = [];
    (runtime.getModule('count')!.ports!().find(port => port.id === 'count') as MessageOutputPort).subscribe(value => sent.push(Math.round((session.scheduling.positionAt(value.time!)) * 1000) / 1000));
    /** Press Play, and wait for playback to begin. */
    const play = async () => { handle.act({session: 'play'}); await settled(); await run(0.06); };
    await play();
    const bang = (at: AppGrid) => handle.act({send: {module: 'count', port: 'trigger', text: 'bang'}, at});
    return {handle, runtime, session, context, clock, run, until, play, sent, bang};
  }

  it('waits for the line, not for a time: a seek, another tempo and another rate put it on the next line from there', async () => {
    const seek = await playing();
    await seek.until(0.3);
    seek.handle.act({session: 'pause', at: 'bar'});
    seek.bang('bar');
    await seek.session.seek(10.4);
    await seek.until(20);
    expect([seek.session.snapshot.paused, seek.session.position, seek.sent]).toEqual([true, expect.closeTo(12, 9), [12]]);

    const tempo = await playing();
    await tempo.until(0.3);
    tempo.handle.act({session: 'pause', at: 'bar'});
    tempo.runtime.context!.capabilities.get(MUSICAL_TIME)!.setTempo!({bpm: 60});
    await tempo.until(20);
    expect(tempo.session.position).toBeCloseTo(4, 9);

    const rate = await playing();
    await rate.until(0.3);
    rate.handle.act({session: 'pause', at: 'bar'});
    await rate.session.setRate(0.5);
    await rate.until(20);
    expect(rate.session.position).toBeCloseTo(2, 9);
  });

  it('is held by a pause and dropped by a stop', async () => {
    const it = await playing();
    await it.until(0.3);
    it.handle.act({session: 'pause', at: 'bar'});
    it.bang('beat');
    await it.session.pause();
    await it.run(3);
    expect(it.sent).toEqual([]);
    await it.play();
    await it.until(20);
    expect([it.session.position, it.sent]).toEqual([expect.closeTo(2, 9), [0.5]]);

    await it.play();
    it.handle.act({session: 'pause', at: 'bar'});
    it.handle.act({session: 'stop'});
    await settled();
    expect([it.session.snapshot.paused, it.session.position]).toEqual([true, 0]);
    await it.play();
    await it.until(3);
    expect([it.session.snapshot.paused, it.session.position > 2.9]).toEqual([false, true]);
  });

  it('takes a loop\'s end for the line the loop begins on, in any pass, and acts at once where the loop has none', async () => {
    const it = await playing();
    await it.session.setLoop({startSeconds: 0, endSeconds: 2});
    // In the third pass.
    await it.run(5);
    it.handle.act({session: 'pause', at: 'bar'});
    it.bang('bar');
    await it.run(3);
    expect([it.session.snapshot.paused, it.session.position, it.sent]).toEqual([true, expect.closeTo(0, 9), [0]]);

    await it.session.setLoop({startSeconds: 0.5, endSeconds: 1.5});
    await it.play();
    await it.run(0.3);
    expect(it.session.snapshot.paused).toBe(false);
    it.handle.act({session: 'pause', at: 'bar'});
    expect(it.session.snapshot.paused).toBe(true);
  });

  it('starts over on the next bar, for a stop and a start that wait for it together, also where a seek brings that bar nearer', async () => {
    const it = await playing();
    await it.until(0.4);
    for (const session of ['stop', 'play'] as const) it.handle.act({session, at: 'bar'});
    // A second before the bar at 12 s, and no longer 1.6 s before the one at 2 s.
    await it.session.seek(11);
    await it.until(11.9);
    expect(it.session.position).toBeCloseTo(11.9, 1);
    await it.run(0.3);
    expect([it.session.snapshot.paused, it.session.position < 0.3]).toEqual([false, true]);
  });

  it('stands on the very bar that paused it, and plays on past it', async () => {
    const it = await playing([{id: 'halt', on: {event: {module: 'session', port: 'bar'}}, when: {compare: {op: '=', value: 3}}, do: [{session: 'pause'}]}]);
    await it.until(20);
    expect([it.session.snapshot.paused, it.session.position]).toEqual([true, expect.closeTo(4, 9)]);
    await it.play();
    await it.until(6.5);
    expect([it.session.snapshot.paused, it.session.position > 6.4]).toEqual([false, true]);
    // A seek back puts the bar ahead again.
    await it.session.seek(3.5);
    await it.until(20);
    expect(it.session.position).toBeCloseTo(4, 9);
  });

  it('plays on where a bar, or an action that waits for one, says `play` and it plays already', async () => {
    const it = await playing([{id: 'go', on: {event: {module: 'session', port: 'bar'}}, when: {compare: {op: '=', value: 2}}, do: [{session: 'play'}]}]);
    const began = it.context.currentTime - it.session.position;
    await it.until(2.3);
    expect(it.context.currentTime - it.session.position).toBeCloseTo(began, 9);
    it.handle.act({session: 'play', at: 'bar'});
    await it.until(4.3);
    expect(it.context.currentTime - it.session.position).toBeCloseTo(began, 9);
  });

  it('stops on the bar that stops it, and toggles and starts at the time of the message', async () => {
    const stop = await playing([{id: 'end', on: {event: {module: 'session', port: 'bar'}}, when: {compare: {op: '=', value: 2}}, do: [{session: 'stop'}]}]);
    await stop.until(1.95);
    // The bar has been sent, ahead of its time, and the Session plays on until a hair before it.
    expect(stop.session.snapshot.paused).toBe(false);
    await stop.run(0.05);
    expect([stop.session.snapshot.paused, stop.session.position]).toEqual([true, 0]);

    const toggle = await playing([{id: 'halt', on: {event: {module: 'session', port: 'beat'}}, when: {compare: {op: '=', value: 4}}, do: [{session: 'toggle'}]}]);
    await toggle.until(20);
    expect(toggle.session.position).toBeCloseTo(1.5, 9);

    // A message for a quarter of a second from now starts it then, neither sooner nor a start's lead later.
    const start = await playing([{id: 'go', on: {event: {module: 'count', port: 'count'}}, do: [{session: 'play'}]}]);
    await start.session.pause();
    const time = start.context.currentTime + 0.25;
    (start.runtime.getModule('count')!.ports!().find(port => port.id === 'trigger') as unknown as {receive(value: Message): void}).receive({...parseMessage('bang'), time});
    await start.run(0.3);
    expect(start.session.scheduling.snapshot.originTime).toBeCloseTo(time, 9);
  });

  it('gives up a start that still waits at the time of the message that toggles it', async () => {
    const it = await playing([{id: 'halt', on: {event: {module: 'count', port: 'count'}}, do: [{session: 'toggle'}]}]);
    await it.session.pause();
    const loading = it.session.holdPendingSource();
    it.handle.act({session: 'play'});
    await settled();
    expect(it.session.snapshot).toMatchObject({paused: true, waiting: true});
    (it.runtime.getModule('count')!.ports!().find(port => port.id === 'trigger') as unknown as {receive(value: Message): void}).receive({...parseMessage('bang'), time: it.context.currentTime + 0.25});
    await it.run(0.15);
    expect(it.session.snapshot.waiting).toBe(true);
    await it.run(0.15);
    expect(it.session.snapshot).toMatchObject({paused: true, waiting: false});
    loading.release();
    await settled();
    expect(it.session.snapshot.paused).toBe(true);
  });

  it('is held while the Session stands still for a stream, and comes on its line once the music goes on', async () => {
    const it = await playing(), {session, context} = it;
    /** A stream that has data up to 1 s, and says that it waits there. */
    const stream = {data: 1, from: 0, since: undefined as number | undefined,
      play() { this.since ??= context.currentTime; }, pause() { this.from = this.position; this.since = undefined; }, stop() { this.pause(); }, seek(place: number) { this.from = place; if (this.since !== undefined) this.since = context.currentTime; }, setRate() {},
      get position() { return Math.min(this.data, this.from + (this.since === undefined ? 0 : context.currentTime - this.since)); },
      get running() { return this.since !== undefined; }, get waiting() { return this.running && this.position >= this.data; }};
    const lease = session.register(stream, {axis: 'clip-seconds', identity: stream, prepare: () => {}, durationSeconds: () => 60});
    const watched = async (seconds: number) => { for (let steps = Math.round(seconds / 0.05); steps > 0; steps--) { await it.run(0.05); lease.refresh(); } };
    await lease.ready;
    await watched(0.4);
    it.handle.act({session: 'pause', at: 'bar'});
    it.bang('bar');
    await watched(4);
    expect([session.snapshot.waiting, it.sent, it.handle.read({session: 'playing'})]).toEqual([true, [], 1]);
    expect(session.position).toBeCloseTo(1, 1);
    // The server sends on.
    stream.seek(stream.position);
    stream.data = Infinity;
    await watched(0.5);
    expect([session.snapshot.paused, it.sent]).toEqual([false, []]);
    await watched(3);
    expect([session.snapshot.paused, session.snapshot.waiting, session.position, it.sent, it.handle.read({session: 'playing'})]).toEqual([true, false, expect.closeTo(2, 9), [2], 0]);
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

  it('begins bar 1 behind the pickup, at the tempo in force there, and again behind a bar of another length', () => {
    const builder = new ScoreBuilder();
    // A pickup of one quarter, then bars of four, of two and of four.
    for (const [index, [onset, length]] of [[0, 1], [1, 4], [5, 2], [7, 4]].entries()) builder.addMeasure({
      id: builder.newMeasureId(), number: index, onsetQuarters: new Rational(onset), durationQuarters: new Rational(length),
      ...(index ? {} : {timeSignature: {numerator: 4, denominator: 4}, tempo: {bpm: 60}}), ...(index === 1 ? {tempo: {bpm: 120}} : {}),
    });
    const map = scoreTempoMap(builder.build());
    expect([map.tempo.bpm, map.anchor, map.changes]).toEqual([120, 1, [{at: 4, beatsPerBar: 4, beatUnit: 4}]]);
    expect([1, 3, 4].map(at => map.barsBeatsTicksAt(at))).toEqual([1, 2, 3].map(bar => ({bar, beat: 1, tick: 0})));
    expect(map.nextLine(0, 'bar')).toBe(1);
    expect(map.nextLine(3.1, 'bar')).toBe(4);
  });
});

describe('an analysis becomes a tempo and a chart (DEC-144)', () => {
  it('turns beats into the Session\'s tempo from the first downbeat, and onsets into a note track round the lanes', () => {
    const steady = tempoFromBeats({bpm: 100, beats: [0.3, 0.9, 1.5, 2.1, 2.7], downbeats: [0.9]});
    expect([steady.tempo.bpm, steady.anchor, steady.changes]).toEqual([100, 0.9, []]);
    expect(steady.nextLine(1.0, 'beat')).toBeCloseTo(1.5);
    const slowing = tempoFromBeats({bpm: 120, beats: [0, 0.5, 1, 1.5, 2.25, 3]});
    expect(slowing.changes).toEqual([{at: 1.5, bpm: 80}]);
    // Beats that are off the analysis's tempo from the downbeat on: the map begins at their tempo, so its beats are theirs.
    const off = tempoFromBeats({bpm: 120, beats: [0.3, 0.9, 1.5, 2.1, 2.7], downbeats: [0.9]});
    expect([off.tempo.bpm, off.anchor, off.changes]).toEqual([100, 0.9, []]);
    expect(off.nextLine(1.0, 'beat')).toBeCloseTo(1.5);
    const chart = onsetsSequence([0.5, 1, 1.25, 2], {pitch: 60, lanes: 4});
    expect(chart.unit).toBe('seconds');
    expect(chart.tracks[0]!.events.map(event => [event.time, (event.value as {pitch: number}).pitch])).toEqual([[0.5, 60], [1, 61], [1.25, 62], [2, 63]]);
  });
});

describe('the page as data (DEC-142, APPS-A5)', () => {
  it('says by its name what an interaction lacks', () => {
    const read = (interaction: object) => () => parseAppPage({id: 'page', type: 'box', version: 2, children: [], interactions: [interaction]});
    expect(read({id: 'go', trigger: 'press', node: 'page', action: 'play'})).toThrow(/go needs an "on".*"press"/);
    expect(read({id: 'go', on: {click: 'page'}, do: []})).toThrow(/"on" of interaction go has a press/);
    expect(read({id: 'go', on: {press: 'page'}, action: 'play'})).toThrow(/go needs a "do"/);
    expect(read({id: 'go', on: {press: 'page'}, do: Array(17).fill({session: 'play'})})).toThrow(RangeError);
  });

  it('reads a version-1 page unchanged and refuses or cleans what a page may not hold', () => {
    const old = parseAppPage({id: 'page', type: 'box', style: {'flex-direction': 'row'}, children: [{id: 'c1', type: 'component', module: 'obj1'}]});
    expect(old).toEqual({id: 'page', type: 'box', style: {'flex-direction': 'row'}, children: [{id: 'c1', type: 'component', module: 'obj1'}]});
    const cleaned = parseAppPage({id: 'page', type: 'box', version: 2, children: [
      {id: 'a', type: 'text', as: 'h1', text: 'x', style: {background: 'url(https://example.com/a.png)', color: 'red', position: 'fixed', content: '"x"'}, narrow: {'font-size': '12px; color: red'}},
      {id: 'b', type: 'image', src: 'javascript:alert(1)', alt: 'x'},
    ]});
    // A fixed node is kept (DEC-155): the app contains it. A property off the lists is not.
    expect(cleaned.children[0]).toEqual({id: 'a', type: 'text', as: 'h1', text: 'x', style: {color: 'red', position: 'fixed'}});
    expect(cleaned.children[1]).toMatchObject({src: ''});
    expect(() => parseAppPage({id: 'page', type: 'box', children: [{id: 'x', type: 'script'}]})).toThrow(/cannot be of the type script/);
    expect(() => parseAppPage({id: 'page', type: 'box', version: 3, children: []})).toThrow(/version 3/);
    expect(() => parseAppPage({id: 'page', type: 'box', version: 2, children: [], interactions: [{id: 'i', on: {press: 'page'}, do: [{run: 'eval'}]}]})).toThrow(/An action sends/);
    expect(() => parseAppPage({id: 'page', type: 'box', version: 2, children: [{id: 't', type: 'text', as: 'p', text: '', fields: [{key: 'k', from: {session: 'cpu'}}]}]})).toThrow(/reads the Session/);
  });

  it('shows and answers what the project sends while it loads, and a host that follows the runtime hears it too', async () => {
    const project = app({...page, children: [...page.children, {id: 'tempo', type: 'text', as: 'p', text: '{bpm} bpm', fields: [{key: 'bpm', from: {event: {module: 'box', port: 'message', index: 0}}}]}],
      interactions: [{id: 'told', on: {event: {module: 'box', port: 'message'}}, do: [{step: {module: 'score', param: 'score'}, by: 1}]}]});
    const loading = parseModuleProject({...project,
      modules: [...project.modules, {id: 'go', contextId: 'root', plugin: {id: 'webmusic.load-bang', version: '1.0.0'}, config: {}}, {id: 'box', contextId: 'root', plugin: {id: 'webmusic.message-box', version: '1.0.0'}, config: {text: 'tempo 97'}}],
      connections: [{id: 'a', kind: 'message', from: {moduleId: 'go', port: 'bang'}, to: {moduleId: 'box', port: 'trigger'}}, {id: 'b', kind: 'message', from: {moduleId: 'box', port: 'message'}, to: {moduleId: 'session', port: 'command'}}]});
    const host = document.createElement('div');
    document.body.append(host);
    const handle = mountApp(host, loading, {component: {audio: environment()}});
    handles.push(handle);
    const {runtime} = handle.component, heard: string[] = [];
    let box: unknown;
    runtime.subscribe(() => {
      const outlet = runtime.getModule('box')?.ports!().find(port => port.id === 'message') as MessageOutputPort | undefined;
      if (outlet && outlet !== box) { box = outlet; outlet.subscribe(message => { heard.push(message.selector); }); }
    });
    await handle.ready;
    expect([host.querySelector('[data-node="tempo"]')!.textContent, host.querySelector('[data-node="title"]')!.textContent, handle.read({session: 'tempo'}), heard]).toEqual(['97 bpm', 'Score 1 pts', 97, ['tempo']]);
  });

  it('writes the page as markup that its script adopts, with no node made twice', async () => {
    const project = app(page);
    const source = appPageSource(project, {title: 'Score', moduleUrl: './runtime.js'});
    expect(source).toContain('<div data-wm-app>');
    expect(source).toContain('data-node="plus"');
    expect(source).toContain('import {AppDocumentError, fileDocumentStore, mountApp} from "./runtime.js";');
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

  it('counts bars and beats through the Session\'s tempo map, as the Session bar does', async () => {
    // Two beats a bar at 120 up to 2 s, then 60: bar 3 is at 2 s and bar 4 at 4 s, so 4.5 s is half way through bar 4's first beat.
    const project = parseModuleProject({schema: 'webmusic.module-project', version: 1, id: 'map', contexts: [{id: 'root'}],
      session: {positionSeconds: 0, rate: 1, tempo: {bpm: 120, beatsPerBar: 2, beatUnit: 4, changes: [{at: 2, bpm: 60}]}},
      modules: [{id: 'session', contextId: 'root', plugin: {id: SessionControl.type, version: '1.0.0'}, config: {}}],
      layout: {modules: [], page: {id: 'page', type: 'box', version: 2, children: [
        {id: 'where', type: 'text', as: 'p', text: '{at} {bar}:{beat} {phase} {tempo}', fields: [
          {key: 'at', from: {session: 'position'}, format: {as: 'position'}},
          {key: 'bar', from: {session: 'bar'}}, {key: 'beat', from: {session: 'beat'}},
          {key: 'phase', from: {session: 'beat-phase'}, format: {decimals: 2}}, {key: 'tempo', from: {session: 'tempo'}},
        ]},
      ]}}});
    const {host, handle} = await mount(project);
    await handle.component.runtime.session!.seek(4.5);
    await new Promise(resolve => requestAnimationFrame(() => resolve(undefined)));
    await new Promise(resolve => requestAnimationFrame(() => resolve(undefined)));
    expect(host.querySelector('[data-node="where"]')!.textContent).toBe('4.1 4:1 0.50 60');
    expect([handle.read({session: 'position'}), handle.read({session: 'bar'}), handle.read({session: 'beat'}), handle.read({session: 'tempo'})]).toEqual([4.5, 4, 1, 60]);
  });

  it('formats values and filters events as a page reads them', () => {
    expect(formatAppValue(3.14159, {decimals: 2, unit: 'Hz'})).toBe('3.14 Hz');
    expect(formatAppValue(125, {as: 'time'})).toBe('2:05');
    expect(formatAppValue(4.6, {as: 'position'})).toBe('3.2');
    // Through a tempo map, the bars its changes make.
    expect(formatAppValue(4.5, {as: 'position'}, new TempoMap(createMusicalTempo({bpm: 120, beatsPerBar: 2}), {changes: [{at: 2, bpm: 60}]}))).toBe('4.1');
    expect(formatAppValue(undefined)).toBe('—');
    expect(passesFilter(parseMessage('hit 2 -12'), {word: 'hit'})).toBe(true);
    expect(passesFilter(parseMessage('miss 2'), {word: 'hit'})).toBe(false);
    expect(passesFilter(parseMessage('3'), {compare: {op: '>=', value: 3}})).toBe(true);
    expect(passesFilter(parseMessage('bang'), {compare: {op: '=', value: 1}})).toBe(false);
  });
});
