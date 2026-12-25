// @vitest-environment jsdom
// The official components DEC-108 adds to a graph: the microphone, the
// metronome and the Audio panel. Rendering a score is Score's API, not a box.
// And the microphone module of a project, which a press opens.
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {AudioOutputPort, ModuleAudioEnvironment, parseModuleProject} from '@webmusic/kernel/module';
import {Duration, Pitch, Rational, ScoreBuilder, VoiceId} from '@webmusic/score';
import {createAudioClip} from '@webmusic/audio';
import type {MicrophoneInput} from '@webmusic/audio/play/headless';
import {OFFICIAL_COMPONENTS, findComponentManifest} from '../src/component';
import {mountComponent, type ComponentHandle, type MountComponentOptions} from '../src/component/element';
import {mountApp} from '../src/app';
import {FakeAudioContext} from '../../../test/web-audio';

/** A context that can take a microphone: the shared fake with a stream source. */
class MicrophoneContext extends FakeAudioContext {
  readonly createMediaStreamSource = vi.fn(() => (this as unknown as {createGain(): AudioNode}).createGain());
}

const handles: ComponentHandle[] = [];
let getUserMedia = vi.fn<(constraints: MediaStreamConstraints) => Promise<MediaStream>>();

beforeEach(() => {
  getUserMedia = vi.fn(async () => ({getTracks: () => [{stop: vi.fn()}]}) as unknown as MediaStream);
  vi.stubGlobal('navigator', {mediaDevices: {getUserMedia}});
});
afterEach(() => {
  for (const handle of handles.splice(0)) handle.destroy();
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const tune = () => {
  const builder = new ScoreBuilder();
  const part = builder.newPartId();
  builder.addPart({id: part, name: 'Piano'});
  ['C4', 'E4', 'G4'].forEach((pitch, index) => builder.addNote(part, {id: builder.newNoteId(), pitch: Pitch.parse(pitch),
    onsetQuarters: new Rational(index), duration: Duration.quarter(), voice: VoiceId('v')}));
  return builder.build();
};
const placed = (name: string, id = name, config: Record<string, unknown> = {}) => {
  const manifest = findComponentManifest(name)!;
  const assets = manifest.asset ? {[manifest.asset.role]: 'music'} : undefined;
  return {id, contextId: 'root', label: name, plugin: {id: manifest.plugin, version: '1.0.0'}, config, ...(assets ? {assets} : {})};
};
const cord = (id: string, kind: string, from: [string, string], to: [string, string]) =>
  ({id, kind, from: {moduleId: from[0], port: from[1]}, to: {moduleId: to[0], port: to[1]}});
const mount = async (modules: unknown[], connections: unknown[] = [], resolved: unknown = tune()) => {
  const host = document.createElement('div');
  document.body.append(host);
  const audio = new MicrophoneContext() as unknown as BaseAudioContext;
  const project = parseModuleProject({schema: 'webmusic.module-project', version: 1, id: 'sources', contexts: [{id: 'root'}],
    assets: [{id: 'music', uri: 'midi/Arabesque%20No.1.mid', mediaType: 'audio/midi'}], modules, connections,
    layout: {modules: (modules as {id: string}[]).map((module, index) => ({moduleId: module.id, x: 0, y: index * 200}))}});
  const errors: unknown[] = [];
  const handle = mountComponent(host, project, {audio: new ModuleAudioEnvironment({context: audio}), resolveAsset: () => resolved, onError: error => errors.push(error)});
  handles.push(handle);
  await handle.ready;
  await new Promise(resolve => setTimeout(resolve, 0));
  return {host, handle, errors, audio};
};

describe('the microphone in a graph (DEC-108)', () => {
  it('is a box whose audio output reaches only what it is cabled to', async () => {
    const manifest = findComponentManifest('mic')!;
    expect([manifest.tag, manifest.plugin, manifest.ports, manifest.scope]).toEqual(['audio-microphone', 'webmusic.component.audio-microphone',
      [{id: 'output', family: 'audio', direction: 'output', bind: 'source'}], true]);
    const {host, handle, errors, audio} = await mount([placed('mic'), placed('scope')], [cord('c', 'audio', ['mic', 'output'], ['scope', 'input'])]);
    expect(errors).toEqual([]);
    expect(handle.runtime.snapshot().unresolved).toEqual([]);
    const output = handle.runtime.getModule('mic')!.getPort!('output')!;
    // The box's output plays nowhere by default, and the cord to the scope takes it.
    expect(output.defaultDestination).toBeUndefined();
    const microphone = host.querySelector('audio-microphone') as HTMLElement & {start(): Promise<void>; stop(): void; module?: {getPort(id: string): {context: BaseAudioContext}}};
    // Nothing is asked of the user until the button is pressed.
    expect(getUserMedia).not.toHaveBeenCalled();
    const sent = vi.spyOn(AudioOutputPort.prototype, 'send');
    await microphone.start();
    // It opens in the graph's AudioContext, and its port is sent into the box's bus.
    expect(microphone.module!.getPort('output').context).toBe(audio);
    const bus = (output as unknown as {node: AudioNode}).node;
    await vi.waitFor(() => expect(sent.mock.calls.some(([node]) => node === bus)).toBe(true));
    const lease = sent.mock.results[sent.mock.calls.findIndex(([node]) => node === bus)]!.value as {active: boolean};
    // Closed, the send is let go: the bus is silent rather than tied to a closed microphone.
    microphone.stop();
    expect(lease.active).toBe(false);
  });

  it('is listed with the other official components', () => {
    expect(OFFICIAL_COMPONENTS.map(manifest => manifest.name)).toContain('mic');
  });
});

describe('the Audio panel in a graph (DEC-108)', () => {
  it('shows the parameters of the track cabled to it and of the insert on that track', async () => {
    const manifest = findComponentManifest('audio-panel')!;
    expect([manifest.tag, manifest.ports]).toEqual(['audio-panel', [{id: 'target', family: 'source', direction: 'input', bind: 'moduleTarget'}]]);
    const clip = createAudioClip({sampleRate: 48000, channelData: [new Float32Array(4800)]});
    const {host, errors} = await mount([placed('track'), {...placed('audio-effect', 'filter'), config: {type: 'filter'}}, placed('audio-panel'), placed('audio-panel', 'loose')], [
      cord('a', 'source', ['track', 'source'], ['filter', 'target']),
      cord('b', 'source', ['track', 'source'], ['audio-panel', 'target'])], clip);
    expect(errors).toEqual([]);
    const [panel, loose] = [...host.querySelectorAll('audio-panel')] as (HTMLElement & {target?: unknown; groups: {label: string; parameters: string[]}[]})[];
    const track = host.querySelector('audio-player') as HTMLElement & {module?: unknown};
    expect(panel!.target).toBe(track.module);
    await vi.waitFor(() => expect(panel!.groups.map((group) => group.label)).toContain('filter'));
    // Without a cord it shows nothing: it is bound to no module rather than to one it found.
    expect([loose!.target, loose!.groups]).toEqual([undefined, []]);
  });
});

describe('the metronome in a graph (DEC-108)', () => {
  it('follows the graph\'s Session and makes a tempo tapped into it the graph\'s, which the project saves', async () => {
    const manifest = findComponentManifest('metronome')!;
    expect([manifest.tag, manifest.ports.map((port) => [port.id, port.family, port.direction])]).toEqual(['score-metronome', [['output', 'audio', 'output']]]);
    const {host, handle, errors} = await mount([placed('metronome')]);
    expect(errors).toEqual([]);
    const metronome = host.querySelector('score-metronome') as HTMLElement & {followsSession: boolean; bpm: number; beats: number; tap(at: number): void};
    expect([metronome.followsSession, metronome.bpm, metronome.beats]).toEqual([true, 120, 4]);
    metronome.tap(1);
    metronome.tap(1.6);
    expect(handle.runtime.exportProject().session.tempo).toEqual({bpm: 100, beatsPerBar: 4, beatUnit: 4});
    // A tempo set on the graph shows on it.
    handle.runtime.updateTempo({bpm: 72, beatsPerBar: 3});
    expect([metronome.bpm, metronome.beats]).toEqual([72, 3]);
    // Its clicks play into its box's output, which reaches the graph like a player's.
    expect(handle.runtime.getModule('metronome')!.getPort!('output')).toBeDefined();
  });
});

describe('rendering a score in a graph', () => {
  it('is no box: a render is a one-shot computation, which Score offers as renderScoreToBuffer', () => {
    expect(findComponentManifest('render')).toBeUndefined();
    expect(OFFICIAL_COMPONENTS.some((manifest) => manifest.tag === 'score-render')).toBe(false);
  });
});

describe('the microphone module of a project', () => {
  const module = (id: string, plugin: string, contextId = 'root', config: Record<string, unknown> = {}) =>
    ({id, contextId, plugin: {id: plugin, version: '1.0.0'}, config});
  /** A microphone at the top, one inside a nested component, and a box that is shown. */
  const listening = (layout: Record<string, unknown> = {}, assets: unknown[] = []) => parseModuleProject({
    schema: 'webmusic.module-project', version: 1, id: 'listening', assets,
    contexts: [{id: 'root'}, {id: 'inside', parentId: 'root', ownerModuleId: 'nest'}],
    modules: [module('mic', 'webmusic.microphone'), module('nest', 'webmusic.nested'), module('inner', 'webmusic.microphone', 'inside'), module('light', 'webmusic.toggle')],
    connections: [], layout: {modules: [], presentation: [{moduleId: 'light', x: 0, y: 0}], ...layout},
  });
  const show = (options: MountComponentOptions = {}, project = listening()) => {
    const host = document.createElement('div');
    document.body.append(host);
    const errors: string[] = [];
    const audio = new MicrophoneContext();
    const handle = mountComponent(host, project, {audio: new ModuleAudioEnvironment({context: audio as unknown as BaseAudioContext}),
      onError: error => errors.push(error instanceof Error ? error.message : String(error)), ...options});
    handles.push(handle);
    return {host, handle, errors, audio, box: () => host.querySelector('.wmc__item button, .wmc__item [role]')!};
  };
  const press = (target: Element, type: string, detail: Record<string, unknown> = {}) =>
    target.dispatchEvent(Object.assign(new Event(type, {bubbles: true, composed: true}), detail));
  const settled = () => new Promise(resolve => setTimeout(resolve, 0));

  it('is not asked for by mounting it, and opens with the first press in the component', async () => {
    const {host, handle, errors, audio, box} = show();
    await handle.ready;
    await settled();
    expect(getUserMedia).not.toHaveBeenCalled();
    expect([handle.runtime.snapshot().unresolved, errors]).toEqual([[], []]);
    // The page round the component is not the component.
    press(document.body, 'pointerdown', {pointerType: 'mouse'});
    press(host.parentElement!, 'keydown', {key: 'a'});
    expect(getUserMedia).not.toHaveBeenCalled();
    press(box(), 'pointerdown', {pointerType: 'mouse'});
    await settled();
    // One stream for the context, at the output of each of its microphones, and asked for once.
    expect([getUserMedia.mock.calls.length, audio.createMediaStreamSource.mock.calls.length]).toEqual([1, 2]);
    press(box(), 'pointerdown', {pointerType: 'mouse'});
    press(box(), 'keydown', {key: 'a'});
    await settled();
    expect([getUserMedia.mock.calls.length, errors]).toEqual([1, []]);
  });

  it('opens when the project is ready for a press that came before', async () => {
    const loads: ((score: unknown) => void)[] = [];
    const project = listening({}, [{id: 'music', uri: 'midi/Arabesque%20No.1.mid', mediaType: 'audio/midi'}]);
    const loading = parseModuleProject({...project, modules: [placed('player'), ...project.modules]});
    const options = {resolveAsset: () => new Promise(resolve => { loads.push(resolve); })};
    const acted = show(options, loading), untouched = show(options, loading);
    press(acted.host.querySelector('.wmc')!, 'pointerdown', {pointerType: 'mouse'});
    await vi.waitFor(() => expect(loads.length).toBe(2));
    for (const load of loads) load(tune());
    await Promise.all([acted.handle.ready, untouched.handle.ready]);
    await settled();
    expect([acted, untouched].map(({audio}) => audio.createMediaStreamSource.mock.calls.length)).toEqual([2, 0]);
  });

  it('takes a key, a tap and a click for a press, and no key that passes through, no scroll and no script', async () => {
    const opened = async (...events: [string, Record<string, unknown>?][]) => {
      getUserMedia.mockClear();
      const {handle, box} = show();
      await handle.ready;
      for (const [type, detail] of events) press(box(), type, detail);
      await settled();
      return getUserMedia.mock.calls.length;
    };
    expect(await opened(['keydown', {key: 'Enter'}])).toBe(1);
    expect(await opened(['pointerdown', {pointerType: 'touch'}], ['pointerup', {pointerType: 'touch'}])).toBe(1);
    // What assistive technology sends has no pointer.
    expect(await opened(['click'])).toBe(1);
    for (const key of ['Tab', 'Escape', 'Shift', 'Meta']) expect(await opened(['keydown', {key}])).toBe(0);
    expect(await opened(['keydown', {key: 'c', metaKey: true}])).toBe(0);
    expect(await opened(['pointerdown', {pointerType: 'touch'}], ['pointercancel', {pointerType: 'touch'}])).toBe(0);
    // The button went down somewhere else.
    expect(await opened(['pointerup', {pointerType: 'mouse'}])).toBe(0);
    vi.stubGlobal('navigator', {mediaDevices: {getUserMedia}, userActivation: {isActive: false, hasBeenActive: false}});
    expect(await opened(['pointerdown', {pointerType: 'mouse'}], ['click'])).toBe(0);
  });

  it('hears a press a box keeps to itself, and one in a place outside the host', async () => {
    const elsewhere = document.createElement('section');
    document.body.append(elsewhere);
    const {handle} = show({place: () => elsewhere});
    await handle.ready;
    const button = elsewhere.querySelector('.wmc__placed > *')!;
    button.addEventListener('pointerdown', event => event.stopPropagation());
    press(elsewhere, 'pointerdown', {pointerType: 'mouse'});
    await settled();
    expect(getUserMedia).not.toHaveBeenCalled();
    press(button, 'pointerdown', {pointerType: 'mouse'});
    await settled();
    expect(getUserMedia).toHaveBeenCalledTimes(1);
  });

  it('opens with a press anywhere in the page of an app', async () => {
    const host = document.createElement('div');
    document.body.append(host);
    const project = listening({page: {id: 'page', type: 'box', children: [{id: 'title', type: 'text', as: 'h1', text: 'Sing'}, {id: 'c', type: 'component', module: 'light'}]}});
    const app = mountApp(host, project, {component: {audio: new ModuleAudioEnvironment({context: new MicrophoneContext() as unknown as BaseAudioContext})}});
    await app.ready;
    await settled();
    expect(getUserMedia).not.toHaveBeenCalled();
    press(host.querySelector('h1')!, 'pointerdown', {pointerType: 'mouse'});
    await settled();
    expect(getUserMedia).toHaveBeenCalledTimes(1);
    app.destroy();
  });

  it('opens with a key the page of an app answers, pressed with no focus in the app, and with no other', async () => {
    const host = document.createElement('div');
    document.body.append(host);
    const project = listening({page: {id: 'page', type: 'box', version: 2, children: [], interactions: [{id: 'rec', on: {key: 'Shift'}, do: [{session: 'pause'}]}]}});
    const app = mountApp(host, project, {component: {audio: new ModuleAudioEnvironment({context: new MicrophoneContext() as unknown as BaseAudioContext})}});
    await app.ready;
    press(document.body, 'keydown', {key: 'a'});
    await settled();
    expect(getUserMedia).not.toHaveBeenCalled();
    vi.stubGlobal('navigator', {mediaDevices: {getUserMedia}, userActivation: {isActive: false, hasBeenActive: false}});
    press(document.body, 'keydown', {key: 'Shift'});
    await settled();
    expect(getUserMedia).not.toHaveBeenCalled();
    vi.stubGlobal('navigator', {mediaDevices: {getUserMedia}});
    press(document.body, 'keydown', {key: 'Shift'});
    press(document.body, 'keydown', {key: 'Shift'});
    await settled();
    expect(getUserMedia).toHaveBeenCalledTimes(1);
    app.destroy();
  });

  it('stays closed for a key of the page that plays a lane, which starts the audio', async () => {
    const project = listening();
    const {handle, audio} = show({}, parseModuleProject({...project, modules: [...project.modules, module('keys', 'webmusic.key')]}));
    await handle.ready;
    Object.assign(audio, {state: 'suspended'});
    const resume = vi.spyOn(audio, 'resume');
    press(document.body, 'keydown', {key: 'd', code: 'KeyD', metaKey: true});
    expect(resume).not.toHaveBeenCalled();
    press(document.body, 'keydown', {key: 'd', code: 'KeyD'});
    await settled();
    expect([resume.mock.calls.length, getUserMedia.mock.calls.length]).toEqual([1, 0]);
    handle.destroy();
    press(document.body, 'keydown', {key: 'd', code: 'KeyD'});
    expect(resume).toHaveBeenCalledTimes(1);
  });

  it('tells the host of a refusal and for which module, asks no more, and leaves the rest running', async () => {
    getUserMedia.mockImplementation(async () => { throw new Error('Permission denied'); });
    const told: [string, string][] = [];
    const {handle, errors, box} = show({modules: {onError: (error, id) => told.push([(error as Error).message, id])}});
    await handle.ready;
    press(box(), 'pointerdown', {pointerType: 'mouse'});
    await settled();
    expect(told).toEqual([['The microphone is unavailable: Permission denied', 'mic'], ['The microphone is unavailable: Permission denied', 'inner']]);
    press(box(), 'pointerdown', {pointerType: 'mouse'});
    await settled();
    expect([getUserMedia.mock.calls.length, told.length, errors, handle.runtime.snapshot().unresolved]).toEqual([1, 2, [], []]);
    // Without a sink for its modules, the host's own is told.
    const plain = show();
    await plain.handle.ready;
    press(plain.box(), 'pointerdown', {pointerType: 'mouse'});
    await settled();
    expect(plain.errors).toEqual(['The microphone is unavailable: Permission denied', 'The microphone is unavailable: Permission denied']);
  });

  it('is let go when the component is destroyed, also while the browser still asks', async () => {
    const stop = vi.fn();
    let give = () => {};
    getUserMedia.mockImplementation(() => new Promise(resolve => { give = () => resolve({getTracks: () => [{stop}]} as unknown as MediaStream); }));
    const {handle, errors, box} = show();
    await handle.ready;
    press(box(), 'pointerdown', {pointerType: 'mouse'});
    handle.destroy();
    give();
    await vi.waitFor(() => expect(stop).toHaveBeenCalledTimes(1));
    expect(errors).toEqual([]);
  });

  it('is the host\'s to open when it says so', async () => {
    const given: MicrophoneInput[] = [];
    const {handle, box} = show({microphone: input => { given.push(input); }});
    await handle.ready;
    press(box(), 'pointerdown', {pointerType: 'mouse'});
    await settled();
    expect([given.map(input => input.id).sort(), getUserMedia.mock.calls.length]).toEqual([['inner', 'mic'], 0]);
    await given[0]!.connect();
    expect([given[0]!.open, getUserMedia.mock.calls.length]).toEqual([true, 1]);
    // Asked for as the project is restored, as an installation nobody touches wants it.
    const {handle: installation} = show({microphone: input => input.connect()});
    await installation.ready;
    expect(getUserMedia).toHaveBeenCalledTimes(2);
  });
});
