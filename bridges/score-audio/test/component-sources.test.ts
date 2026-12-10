// @vitest-environment jsdom
// The official components DEC-108 adds to a graph: the microphone, the
// metronome and the Audio panel. Rendering a score is Score's API, not a box.
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {AudioOutputPort, ModuleAudioEnvironment, parseModuleProject} from '@webmusic/kernel/module';
import {Duration, Pitch, Rational, ScoreBuilder, VoiceId} from '@webmusic/score';
import {createAudioClip} from '@webmusic/audio';
import {OFFICIAL_COMPONENTS, findComponentManifest} from '../src/component';
import {mountComponent, type ComponentHandle} from '../src/component/element';
import {FakeAudioContext} from '../../../test-support/web-audio';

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
