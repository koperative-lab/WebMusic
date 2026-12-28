// @vitest-environment jsdom
// Audio's React entry in Score's shape (DEC-173): a provider owning one
// AudioPlayer per clip, hooks reading the clip, the player and its position,
// three views and player controls, analysis, recording, loading, Kernel's
// module hooks and presets.

import React from 'react';
import {act, cleanup, fireEvent, render, renderHook, screen} from '@testing-library/react';
import type {AudioClip} from '../../src/core';
import {afterEach, describe, expect, it, vi} from 'vitest';
import * as kernelReact from '@webmusic/kernel/react';

interface Deferred<T> {
  promise: Promise<T>;
  resolve(value: T): void;
  reject(reason: unknown): void;
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((onResolve, onReject) => {
    resolve = onResolve;
    reject = onReject;
  });
  return {promise, resolve, reject};
}

const mocks = vi.hoisted(() => ({
  loadRequests: [] as Array<{src: string; signal?: AbortSignal; context?: BaseAudioContext; request: Deferred<unknown>}>,
  players: [] as Array<any>,
  recorders: [] as Array<any>,
  analysisRequests: [] as Array<{clip: unknown; options: unknown; request: Deferred<unknown>}>,
  pitchRequests: [] as Array<{signal?: AbortSignal; request: Deferred<unknown>}>,
  renderWaveform: vi.fn(),
  renderSpectrogram: vi.fn(),
  renderPitch: vi.fn(),
  bindWaveform: vi.fn(),
  computePeaks: vi.fn(() => ({levels: []})),
  computeSpectrogram: vi.fn(() => ({frames: 1})),
}));

vi.mock('../../src/io', () => ({
  loadClipFromUrl: vi.fn((src: string, options?: {signal?: AbortSignal; context?: BaseAudioContext}) => {
    const request = deferred<unknown>();
    mocks.loadRequests.push({src, signal: options?.signal, context: options?.context, request});
    return request.promise;
  }),
}));

vi.mock('../../src/play/headless', () => {
  class Emitter {
    readonly listeners = new Map<string, Set<(value: any) => void>>();
    on(event: string, listener: (value: any) => void): () => void {
      const listeners = this.listeners.get(event) ?? new Set();
      listeners.add(listener);
      this.listeners.set(event, listeners);
      return () => listeners.delete(listener);
    }
    emit(event: string, value: unknown): void {
      for (const listener of this.listeners.get(event) ?? []) listener(value);
    }
  }
  class AudioPlayer extends Emitter {
    readonly dispose = vi.fn();
    readonly pause = vi.fn(() => { this.playing = false; });
    readonly stop = vi.fn(() => { this.playing = false; this.seconds = 0; });
    readonly seek = vi.fn((seconds: number) => { this.seconds = seconds; });
    readonly seekFraction = vi.fn((fraction: number) => { this.seconds = fraction * this.duration; });
    readonly setRate = vi.fn();
    readonly setVolume = vi.fn();
    readonly duration: number;
    seconds = 0;
    playing = false;
    playRequest: Deferred<void> | undefined;
    constructor(readonly clip: AudioClip, readonly options: unknown) {
      super();
      this.duration = clip.duration;
      mocks.players.push(this);
    }
    async play(): Promise<void> {
      if (this.playRequest) await this.playRequest.promise;
      this.playing = true;
    }
  }
  class AudioRecorder extends Emitter {
    readonly dispose = vi.fn();
    startRequest: Deferred<void> | undefined;
    stopRequest: Deferred<AudioClip> | undefined;
    isRecording = false;
    constructor() {
      super();
      mocks.recorders.push(this);
    }
    async start(): Promise<void> {
      if (this.startRequest) await this.startRequest.promise;
      this.isRecording = true;
    }
    async stop(): Promise<AudioClip> {
      if (!this.stopRequest) throw new Error('No stop result configured');
      this.isRecording = false;
      return this.stopRequest.promise;
    }
  }
  return {createAudioPlayer: (clip: AudioClip, options: unknown) => new AudioPlayer(clip, options), AudioRecorder};
});

vi.mock('../../src/analyze/api', () => ({
  computePeaks: mocks.computePeaks,
  computeSpectrogram: mocks.computeSpectrogram,
}));

vi.mock('../../src/analyze/headless', () => ({
  createAudioAnalysisSession: vi.fn((clip: unknown, options: unknown) => ({
    analyze: () => {
      const request = deferred<unknown>();
      mocks.analysisRequests.push({clip, options, request});
      return request.promise;
    },
  })),
}));

vi.mock('../../src/view/api', () => ({
  computePitchContour: vi.fn((_clip: unknown, options?: {signal?: AbortSignal}) => {
    const request = deferred<unknown>();
    mocks.pitchRequests.push({signal: options?.signal, request});
    return request.promise;
  }),
}));

vi.mock('../../src/view/render', () => ({
  renderWaveformVisualizer: mocks.renderWaveform,
  renderSpectrogramVisualizer: mocks.renderSpectrogram,
  renderPitchVisualizer: mocks.renderPitch,
  bindPlayerToWaveform: mocks.bindWaveform,
}));

import {
  AudioAnalysisSummary,
  AudioPlayerControls,
  AudioProvider,
  PitchView,
  SimpleAudioWorkspace,
  SpectrogramView,
  WaveformView,
  useAudioAnalysis,
  useAudioClip,
  useAudioCursor,
  useAudioPlayer,
  useAudioRecorder,
  useClipFromUrl,
  useModulePorts,
  useSessionSnapshot,
} from '../../src/react/index';

afterEach(() => {
  cleanup();
  mocks.loadRequests.length = 0;
  mocks.players.length = 0;
  mocks.recorders.length = 0;
  mocks.analysisRequests.length = 0;
  mocks.pitchRequests.length = 0;
  for (const mock of [mocks.renderWaveform, mocks.renderSpectrogram, mocks.renderPitch, mocks.bindWaveform]) mock.mockReset();
  mocks.computePeaks.mockClear();
  mocks.computeSpectrogram.mockClear();
});

function clip(id: string, duration: number): AudioClip {
  return {
    id,
    duration,
    sampleRate: 100,
    channels: () => [new Float32Array(Math.max(1, duration * 100))],
    channelData: () => new Float32Array(Math.max(1, duration * 100)),
  } as unknown as AudioClip;
}

describe('useClipFromUrl', () => {
  it('publishes only the latest URL result and clears state for a null source', async () => {
    const first = clip('first', 1);
    const second = clip('second', 2);
    const {result, rerender} = renderHook(({src}) => useClipFromUrl(src), {
      initialProps: {src: '/wav/Arabesque%20No.1.wav' as string | null},
    });

    rerender({src: '/mp3/Arabesque%20No.1.mp3'});
    expect(mocks.loadRequests[0].signal?.aborted).toBe(true);
    await act(async () => mocks.loadRequests[0].request.resolve(first));
    expect(result.current).toEqual({clip: null, loading: true, error: null});

    await act(async () => mocks.loadRequests[1].request.resolve(second));
    expect(result.current).toEqual({clip: second, loading: false, error: null});

    rerender({src: '/broken.wav'});
    const failure = new Error('decode failed');
    await act(async () => mocks.loadRequests[2].request.reject(failure));
    expect(result.current).toEqual({clip: null, loading: false, error: failure});

    rerender({src: null});
    expect(result.current).toEqual({clip: null, loading: false, error: null});
  });
});

describe('useClipFromUrl in a browser', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('decodes with the browser unless it is given a context', async () => {
    const decoded = {} as AudioBuffer, decodeAudioData = vi.fn(async () => decoded);
    vi.stubGlobal('OfflineAudioContext', class { decodeAudioData = decodeAudioData; });
    const given = {decodeAudioData: vi.fn()} as unknown as BaseAudioContext;
    renderHook(() => useClipFromUrl('/mp3/Arabesque%20No.1.mp3', {format: 'mp3'}));
    renderHook(() => useClipFromUrl('/mp3/Arabesque%20No.1.mp3', {context: given}));
    expect(await mocks.loadRequests[0].context?.decodeAudioData(new ArrayBuffer(8))).toBe(decoded);
    expect(mocks.loadRequests[1].context).toBe(given);
  });
});

describe('AudioProvider', () => {
  function Readout() {
    const provided = useAudioClip();
    const player = useAudioPlayer();
    const cursor = useAudioCursor();
    return <output data-testid="readout">{`${(provided as unknown as {id: string}).id} ${player.duration} ${cursor.seconds}`}</output>;
  }

  it('owns one player per clip, provides its position and disposes a replaced player', () => {
    const first = clip('first', 4);
    const {rerender, unmount} = render(<AudioProvider clip={first} playerOptions={{volume: 0.5}}><Readout /></AudioProvider>);
    expect(mocks.players).toHaveLength(1);
    expect(mocks.players[0].options).toEqual({volume: 0.5});
    expect(screen.getByTestId('readout').textContent).toBe('first 4 0');
    act(() => mocks.players[0].emit('timeupdate', {seconds: 1.5, duration: 4, progress: 0.375}));
    expect(screen.getByTestId('readout').textContent).toBe('first 4 1.5');

    rerender(<AudioProvider clip={clip('second', 8)}><Readout /></AudioProvider>);
    expect(mocks.players[0].dispose).toHaveBeenCalledOnce();
    expect(screen.getByTestId('readout').textContent).toBe('second 8 0');
    unmount();
    expect(mocks.players[1].stop).toHaveBeenCalled();
    expect(mocks.players[1].dispose).toHaveBeenCalledOnce();
  });

  it('refuses its hooks outside a provider', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(() => renderHook(() => useAudioPlayer())).toThrow(/inside AudioProvider/);
    expect(() => renderHook(() => useAudioClip())).toThrow(/inside AudioProvider/);
    vi.restoreAllMocks();
  });
});

describe('AudioPlayerControls', () => {
  it('makes a play toggle and a seek slider of the UI Kit and drops back on a rejected play', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const {container} = render(<AudioProvider clip={clip('controls', 10)}><AudioPlayerControls /></AudioProvider>);
    const player = mocks.players[0];
    const toggle = container.querySelector('.webaudio-react-controls__play [role="switch"], .webaudio-react-controls__play button') as HTMLElement;
    expect(toggle).not.toBeNull();
    expect(container.querySelector('.webaudio-react-controls__seek [role="slider"]')).not.toBeNull();

    player.playRequest = deferred<void>();
    fireEvent.click(toggle);
    const failure = new Error('autoplay blocked');
    await act(async () => {
      player.playRequest.reject(failure);
      await Promise.resolve();
    });
    expect(player.playing).toBe(false);
    vi.restoreAllMocks();
  });

  it('has nothing to seek in until the length is known', async () => {
    const {container} = render(<AudioProvider clip={clip('live', 0)}><AudioPlayerControls /></AudioProvider>);
    const player = mocks.players[0], slider = () => container.querySelector('.webaudio-react-controls__seek [role="slider"]')!;
    await act(async () => { player.emit('timeupdate', {seconds: 7, duration: 0, progress: 0}); });
    expect([slider().getAttribute('aria-disabled'), Number(slider().getAttribute('aria-valuenow'))]).toEqual(['true', 0]);
    await act(async () => { player.emit('timeupdate', {seconds: 7, duration: 28, progress: 0.25}); });
    expect([slider().getAttribute('aria-disabled'), Number(slider().getAttribute('aria-valuenow'))]).toEqual(['false', 0.25]);
  });
});

describe('useAudioAnalysis', () => {
  it('reads the provided clip, keeps the latest result while a newer clip is pending and ignores a stale request', async () => {
    const wrapper = ({children, current}: {children: React.ReactNode; current: AudioClip}) => <AudioProvider clip={current}>{children}</AudioProvider>;
    const first = clip('first', 1);
    const {result, rerender} = renderHook(() => useAudioAnalysis({tasks: ['tempo']}), {
      wrapper: ({children}) => wrapper({children, current: first}),
    });
    expect(result.current).toEqual({result: null, pending: true, error: null});
    expect(mocks.analysisRequests[0].clip).toBe(first);
    expect(mocks.analysisRequests[0].options).toEqual({tasks: ['tempo']});
    const analysis = {loudness: {integratedLufs: -14, truePeakDb: -1}};
    await act(async () => mocks.analysisRequests[0].request.resolve(analysis));
    expect(result.current).toEqual({result: analysis, pending: false, error: null});
    rerender();
    expect(result.current.result).toBe(analysis);
  });

  it('keeps the latest completed result while a replacement is pending and after it fails', async () => {
    const {result, rerender} = renderHook(({current}) => useAudioAnalysis({}, current), {
      initialProps: {current: clip('first', 1)},
    });
    const analysis = {tempo: {bpm: 120, confidence: .6}};
    await act(async () => mocks.analysisRequests[0].request.resolve(analysis));
    rerender({current: clip('second', 2)});
    expect(result.current).toEqual({result: analysis, pending: true, error: null});
    const failure = new Error('analysis failed');
    await act(async () => mocks.analysisRequests[1].request.reject(failure));
    expect(result.current).toEqual({result: analysis, pending: false, error: failure});
  });

  it('analyzes a given clip outside a provider, and none for null', async () => {
    const {result, rerender} = renderHook(({current}) => useAudioAnalysis({}, current), {
      initialProps: {current: clip('first', 1) as AudioClip | null},
    });
    rerender({current: null});
    expect(result.current).toEqual({result: null, pending: false, error: null});
    await act(async () => mocks.analysisRequests[0].request.reject(new Error('stale failure')));
    expect(result.current).toEqual({result: null, pending: false, error: null});
    rerender({current: clip('second', 2)});
    const failure = new Error('analysis failed');
    await act(async () => mocks.analysisRequests[1].request.reject(failure));
    expect(result.current).toEqual({result: null, pending: false, error: failure});
  });
});

describe('AudioAnalysisSummary', () => {
  it.each([[0, '—'], [.25, '—'], [.6, '120 BPM']] as const)('uses confidence %s to tell a detected tempo from a sound without a beat', async (confidence, expected) => {
    render(<AudioAnalysisSummary clip={clip('summary', 2)} />);
    await act(async () => mocks.analysisRequests[0].request.resolve({
      tempo: {bpm: 120, confidence}, loudness: {integratedLufs: -18, truePeakDb: -1},
    }));
    expect(screen.getByText('Tempo').nextElementSibling?.textContent).toBe(expected);
  });

  it('never pairs a replacement length with stale readings, even on the first commit or a failed request', async () => {
    const commits: string[][] = [];
    function Summary({current}: {current: AudioClip}) {
      React.useLayoutEffect(() => {
        commits.push(Array.from(document.querySelectorAll('dd'), node => node.textContent ?? ''));
      }, [current]);
      return <AudioAnalysisSummary clip={current} />;
    }
    const {rerender} = render(<Summary current={clip('same-id', 1)} />);
    await act(async () => mocks.analysisRequests[0].request.resolve({
      tempo: {bpm: 120, confidence: .8}, key: {tonic: 'E', mode: 'major', confidence: .4},
      loudness: {integratedLufs: -18, truePeakDb: -1},
    }));
    expect(screen.getByText('120 BPM')).toBeTruthy();
    rerender(<Summary current={clip('same-id', 2)} />);
    expect(commits.at(-1)).toEqual(['0:02', '…', '…', '…', '…']);
    expect(screen.getAllByText('…')).toHaveLength(4);
    expect(screen.getByText('Length').closest('dl')?.getAttribute('aria-busy')).toBe('true');
    await act(async () => mocks.analysisRequests[1].request.reject(new Error('analysis failed')));
    expect(screen.getAllByText('—')).toHaveLength(4);
    expect(screen.getByText('Length').closest('dl')?.hasAttribute('aria-busy')).toBe(false);
  });

  it('reads length, tempo, key, loudness and peak', async () => {
    render(<AudioAnalysisSummary key="row" clip={clip('summary', 125)} keyOptions={{channelMode: 'energy'}} />);
    expect(mocks.analysisRequests[0].options).toMatchObject({key: {channelMode: 'energy'}});
    expect(screen.getByText('2:05')).toBeTruthy();
    expect(screen.getAllByText('…')).toHaveLength(4);
    await act(async () => mocks.analysisRequests[0].request.resolve({
      tempo: {bpm: 96.4, confidence: .8}, key: {tonic: 'E', mode: 'major', confidence: .4}, loudness: {integratedLufs: -18.25, truePeakDb: -0.5},
    }));
    expect(screen.getByText('96 BPM')).toBeTruthy();
    expect(screen.getByText('E major')).toBeTruthy();
    expect(screen.getByText('-18.3 LUFS')).toBeTruthy();
    expect(screen.getByText('-0.5 dBTP')).toBeTruthy();
  });
});

describe('useAudioRecorder', () => {
  it('disposes the recorder on unmount and ignores a pending start completion', async () => {
    const {result, unmount} = renderHook(() => useAudioRecorder());
    const recorder = mocks.recorders[0];
    recorder.startRequest = deferred<void>();
    let request!: Promise<void>;
    act(() => {
      request = result.current.start();
    });
    unmount();
    expect(recorder.dispose).toHaveBeenCalledOnce();
    recorder.startRequest.resolve();
    await request;
  });
});

describe('Audio views', () => {
  it('draws a given clip, binds a given player and seeks with the keyboard', () => {
    const visualizer = {dispose: vi.fn()};
    const unsubscribe = vi.fn();
    mocks.renderWaveform.mockReturnValue(visualizer);
    mocks.bindWaveform.mockReturnValue({unsubscribe});
    const player = {duration: 100, seconds: 25, seek: vi.fn(), on: vi.fn(() => vi.fn())} as any;

    const {container, unmount} = render(<WaveformView clip={clip('wave', 100)} player={player} seekOnClick />);
    const surface = container.firstElementChild as HTMLDivElement;
    const renderSurface = surface.firstElementChild as HTMLDivElement;
    expect(surface.style.padding).toContain('--wm-component-padding');
    expect(mocks.bindWaveform).toHaveBeenCalledWith(player, visualizer, expect.objectContaining({surface: renderSurface, seekOnClick: true}));
    expect(surface.getAttribute('role')).toBe('slider');
    fireEvent.keyDown(surface, {key: 'ArrowRight'});
    expect(player.seek).toHaveBeenCalledWith(26);
    unmount();
    expect(unsubscribe).toHaveBeenCalledOnce();
    expect(visualizer.dispose).toHaveBeenCalledOnce();
  });

  it('says where the player is as it plays, not where it was when the view was drawn', () => {
    mocks.renderWaveform.mockReturnValue({dispose: vi.fn()});
    mocks.bindWaveform.mockReturnValue({unsubscribe: vi.fn()});
    const heard = new Set<() => void>();
    const player = {duration: 100, seconds: 0, seek: vi.fn((seconds: number) => { player.seconds = seconds; }),
      on: vi.fn((event: string, listener: () => void) => { if (event === 'timeupdate') heard.add(listener); return () => { heard.delete(listener); }; })} as any;
    const {container, unmount} = render(<WaveformView clip={clip('wave', 100)} player={player} />);
    const surface = container.firstElementChild as HTMLDivElement;
    const told = () => ['aria-valuenow', 'aria-valuemax', 'aria-valuetext'].map((name) => surface.getAttribute(name));
    expect(told()).toEqual(['0', '100', '0:00 of 1:40']);
    // The player moves on. The view is not drawn again, and its slider still says where the player is.
    player.seconds = 90;
    act(() => { for (const listener of [...heard]) listener(); });
    expect(told()).toEqual(['90', '100', '1:30 of 1:40']);
    // A seek from the keyboard is said at once.
    fireEvent.keyDown(surface, {key: 'Home'});
    expect(told()).toEqual(['0', '100', '0:00 of 1:40']);
    expect(mocks.renderWaveform).toHaveBeenCalledOnce();
    unmount();
    expect(heard.size).toBe(0);
  });

  it('follows the provided player inside a provider, and none with player={null}', () => {
    mocks.renderWaveform.mockReturnValue({dispose: vi.fn()});
    mocks.bindWaveform.mockReturnValue({unsubscribe: vi.fn()});
    render(<AudioProvider clip={clip('provided', 3)}><WaveformView /><WaveformView player={null} /></AudioProvider>);
    expect(mocks.renderWaveform).toHaveBeenCalledTimes(2);
    expect(mocks.bindWaveform).toHaveBeenCalledOnce();
    expect(mocks.bindWaveform.mock.calls[0][0]).toBe(mocks.players[0]);
  });

  it('analyses the first channel for a spectrogram, bounded in frames, unless one is given', () => {
    mocks.renderSpectrogram.mockReturnValue({dispose: vi.fn()});
    render(<SpectrogramView clip={clip('spectrum', 2)} player={null} />);
    expect(mocks.computeSpectrogram).toHaveBeenCalledWith(expect.any(Float32Array), 100, {maxFrames: 2048});
    const given = {frames: 7} as any;
    render(<SpectrogramView clip={clip('given', 2)} player={null} spectrogram={given} />);
    expect(mocks.computeSpectrogram).toHaveBeenCalledOnce();
    expect(mocks.renderSpectrogram).toHaveBeenLastCalledWith(expect.any(HTMLDivElement), given, undefined);
  });

  it('tracks pitch once per clip and abandons it on unmount', async () => {
    const visualizer = {dispose: vi.fn()};
    mocks.renderPitch.mockReturnValue(visualizer);
    const first = render(<PitchView clip={clip('voice', 2)} player={null} />);
    const contour = {times: [], frequencies: []};
    await act(async () => mocks.pitchRequests[0].request.resolve(contour));
    expect(mocks.renderPitch).toHaveBeenCalledWith(expect.any(HTMLDivElement), contour, undefined);
    first.unmount();
    expect(visualizer.dispose).toHaveBeenCalledOnce();

    const second = render(<PitchView clip={clip('later', 2)} player={null} />);
    second.unmount();
    expect(mocks.pitchRequests[1].signal?.aborted).toBe(true);
    await act(async () => mocks.pitchRequests[1].request.resolve(contour));
    expect(mocks.renderPitch).toHaveBeenCalledOnce();
  });

  it('composes controls, a summary and the chosen views over one player in the workspace preset', () => {
    mocks.renderWaveform.mockReturnValue({dispose: vi.fn()});
    mocks.renderSpectrogram.mockReturnValue({dispose: vi.fn()});
    mocks.bindWaveform.mockReturnValue({unsubscribe: vi.fn()});
    const {container} = render(<SimpleAudioWorkspace clip={clip('workspace', 4)} spectrogram={{}} analysis />);
    expect(mocks.players).toHaveLength(1);
    expect(container.querySelector('.webaudio-react-controls')).not.toBeNull();
    expect(container.querySelector('dl')).not.toBeNull();
    expect(mocks.renderWaveform).toHaveBeenCalledOnce();
    expect(mocks.renderSpectrogram).toHaveBeenCalledOnce();
    expect(mocks.bindWaveform).toHaveBeenCalledTimes(2);
  });
});

describe('Kernel readings', () => {
  it('carries Kernel\'s module and Session hooks, as Score\'s React entry does', () => {
    expect(useModulePorts).toBe(kernelReact.useModulePorts);
    expect(useSessionSnapshot).toBe(kernelReact.useSessionSnapshot);
  });
});
