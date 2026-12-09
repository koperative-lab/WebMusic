// @vitest-environment jsdom
//
// `port` on the Audio View tags (DEC-161). On <audio-view> and <audio-clip>
// it names the input module's source port, whose clip is drawn, as a Score
// view's `port` does; on <audio-live> it names the audio output tapped, as an
// Analyze tool's does. <audio-live> also takes `width`.

import {afterEach, beforeAll, describe, expect, it, vi} from 'vitest';
import {AudioOutputPort, SOURCE_SCHEMAS, SourcePublisher, type ModuleHandle} from '@webmusic/kernel/module';
import {createAudioClip, type AudioClip} from '../../src/core';

const mocks = vi.hoisted(() => ({waveform: vi.fn(), mountClip: vi.fn()}));

vi.mock('../../src/view/render/waveform', () => ({renderWaveformVisualizer: mocks.waveform}));
vi.mock('../../src/view/render/audio-clip', async (original) => ({
  ...await original<typeof import('../../src/view/render/audio-clip')>(),
  mountAudioClip: mocks.mountClip,
}));

import {defineAudioViewElement, type AudioViewElement} from '../../src/view/element/audio-view';
import {defineAudioClipElement, type AudioClipElement} from '../../src/view/element/audio-clip';
import {defineAudioLiveElement, type AudioLiveElement} from '../../src/view/element/audio-live';

beforeAll(() => {
  defineAudioViewElement('port-audio-view');
  defineAudioClipElement('port-audio-clip');
  defineAudioLiveElement('port-audio-live');
});

afterEach(() => {
  document.body.replaceChildren();
  mocks.waveform.mockReset();
  mocks.mountClip.mockReset();
  vi.restoreAllMocks();
});

function tone(seconds: number): AudioClip {
  const samples = new Float32Array(seconds * 100);
  for (let index = 0; index < samples.length; index += 1) samples[index] = Math.sin(index / 5);
  return createAudioClip({sampleRate: 100, channelData: [samples]});
}

function fakeVisualizer() {
  return {
    redraw: vi.fn(), setRegions: vi.fn(), setZoom: vi.fn(), setOffset: vi.fn(), dispose: vi.fn(),
    hitTest: () => ({seconds: 0}), viewport: () => ({startSeconds: 0, endSeconds: 1}), onViewportChange: () => () => undefined,
  };
}

/** A module that publishes a clip on its `source` port. */
function clipModule(): {module: ModuleHandle; source: SourcePublisher<AudioClip>} {
  const source = new SourcePublisher<AudioClip>(SOURCE_SCHEMAS.audioClip, {id: 'source'});
  const module: ModuleHandle = {id: 'deck', ports: () => [source], subscribe: () => () => undefined};
  return {module, source};
}

describe('<audio-view port>', () => {
  it('draws the clip the named source port lends, and follows what it publishes', () => {
    mocks.waveform.mockImplementation(() => fakeVisualizer());
    const {module, source} = clipModule();
    const first = tone(2);
    source.ready(first);
    const view = document.createElement('port-audio-view') as AudioViewElement;
    view.setAttribute('port', 'source');
    view.inputModule = module;
    document.body.append(view);
    expect(view.resolvedClip).toBe(first);

    const second = tone(3);
    source.ready(second);
    expect(view.resolvedClip).toBe(second);
    expect(mocks.waveform.mock.calls.at(-1)![2].durationSeconds).toBe(3);

    source.loading();
    expect(view.querySelector('[data-kind="loading"]')).not.toBeNull();
    source.fail(new Error('Decode failed'));
    expect(view.querySelector('[role="alert"]')?.textContent).toBe('Decode failed');
  });

  it('reads loading and failure from the port it follows, which publishes its owner\'s own load (DEC-163)', async () => {
    mocks.waveform.mockImplementation(() => fakeVisualizer());
    const {notifyModuleChange} = await import('@webmusic/kernel/element');
    const {module, source} = clipModule();
    source.ready(tone(2));
    // The owner element's own state is not read on the port path: the port is the one authority.
    const owner = Object.assign(document.createElement('div'), {module, loading: true, loadError: new Error('Stale owner state')});
    document.body.append(owner);
    notifyModuleChange(owner);
    const view = document.createElement('port-audio-view') as AudioViewElement;
    view.setAttribute('port', 'source');
    view.inputModule = module;
    document.body.append(view);
    expect(view.querySelector('[role="alert"]')).toBeNull();
    expect(view.querySelector('[data-kind="loading"]')).toBeNull();
    source.fail(new Error('Not a RIFF file'));
    expect(view.querySelector('[role="alert"]')?.textContent).toBe('Not a RIFF file');
    source.ready(tone(3));
    expect(view.querySelector('[role="alert"]')).toBeNull();
  });

  it('without a port follows the owner element, not a source port', () => {
    mocks.waveform.mockImplementation(() => fakeVisualizer());
    const {module, source} = clipModule();
    source.ready(tone(2));
    const view = document.createElement('port-audio-view') as AudioViewElement;
    view.inputModule = module;
    document.body.append(view);
    // No Element owns this module, so nothing is followed.
    expect(view.resolvedClip).toBeUndefined();
    view.setAttribute('port', 'source');
    expect(view.resolvedClip).toBe(source.snapshot().value);
    view.removeAttribute('port');
    expect(view.resolvedClip).toBeUndefined();
  });
});

describe('<audio-clip port>', () => {
  it('draws the lent clip when it has none of its own', () => {
    mocks.mountClip.mockImplementation(() => ({dispose: vi.fn(), updatePlayback: vi.fn(), configure: vi.fn()}));
    const {module, source} = clipModule();
    const clip = tone(2);
    const view = document.createElement('port-audio-clip') as AudioClipElement;
    view.setAttribute('port', 'source');
    view.inputModule = module;
    document.body.append(view);
    source.ready(clip);
    expect(mocks.mountClip.mock.calls.at(-1)![1]).toEqual({clip});

    // The port's loading and failure replace the lent drawing (DEC-163).
    source.loading();
    expect(view.querySelector('[data-kind="loading"]')).not.toBeNull();
    source.fail(new Error('Not a RIFF file'));
    expect(view.querySelector('[role="alert"]')?.textContent).toBe('Not a RIFF file');
    source.ready(clip);
    expect(mocks.mountClip.mock.calls.at(-1)![1]).toEqual({clip});

    // A clip of its own wins over the lent one.
    const own = tone(1);
    view.clip = own;
    expect(mocks.mountClip.mock.calls.at(-1)![1]).toEqual({clip: own});
  });
});

describe('<audio-live port and width>', () => {
  function audioModule() {
    const analysers: Array<{disconnect: ReturnType<typeof vi.fn>}> = [];
    const context = {
      sampleRate: 48_000,
      createAnalyser() {
        const node = {context, fftSize: 2048, frequencyBinCount: 1024, disconnect: vi.fn()};
        analysers.push(node);
        return node as unknown as AnalyserNode;
      },
    };
    const output = {context, connect: () => undefined, disconnect: () => undefined} as unknown as AudioNode;
    const port = new AudioOutputPort(output);
    const module: ModuleHandle = {id: 'mic', getPort: (name) => name === 'output' ? port : undefined, subscribe: () => () => undefined};
    return {module, analysers};
  }

  it('taps the module output the port names and releases its tap', () => {
    const {module, analysers} = audioModule();
    const live = document.createElement('port-audio-live') as AudioLiveElement;
    live.setAttribute('port', 'output');
    live.inputModule = module;
    document.body.append(live);
    expect(analysers).toHaveLength(1);
    expect(live.analyser).toBe(analysers[0]);
    live.setAttribute('port', 'other');
    expect(analysers[0]!.disconnect).toHaveBeenCalled();
    expect(live.analyser).toBeUndefined();
    live.remove();
  });

  it('sets its width as a default and removes only the width it wrote', () => {
    const live = document.createElement('port-audio-live') as AudioLiveElement;
    live.setAttribute('width', '320');
    document.body.append(live);
    expect(live.style.width).toBe('320px');
    live.removeAttribute('width');
    expect(live.style.width).toBe('');
    live.style.width = '50%';
    live.setAttribute('width', '200');
    live.style.width = '60%';
    live.removeAttribute('width');
    expect(live.style.width).toBe('60%');
  });
});
