import {describe, expect, it} from 'vitest';
import {createAudioClip} from '../../src/core';
import {createAudioAnalysisSession} from '../../src/analyze/headless';
import {createAnalysisWorker, DEFAULT_FEATURES, type AudioFeatureFrames} from '../../src/analyze';
import {
  createAnalysisWorkerState, handleAnalyzeRequest, prepareResponseForPost, type AnalyzeWorkerResponse,
} from '../../src/analyze/api/worker-protocol';
import {sine} from './signals';

const sampleRate = 16000;
const features = {names: ['rms', 'mfcc', 'amplitudeSpectrum', 'spectralFlux'], bufferSize: 256, hopSize: 96};

function stereoClip() {
  // The first channel moves from bin 8 to bin 24. The second has a louder,
  // unrelated tone so that accidental downmixing would change both peaks.
  const first = sine(500, .064, sampleRate, .5);
  first.set(sine(1500, .032, sampleRate, .5), 512);
  return createAudioClip({sampleRate, channelData: [first, sine(2500, .064, sampleRate)]});
}

function verify(frames: AudioFeatureFrames, reversed: boolean) {
  expect(frames.featureNames).toEqual(features.names);
  expect(frames.times).toEqual(Float32Array.from({length: 9}, (_, i) => (128 + 96 * i) / sampleRate));
  const {rms, mfcc, amplitudeSpectrum, spectralFlux} = frames.features;
  expect(rms).toBeInstanceOf(Float32Array);
  expect(rms).toHaveLength(9);
  expect(rms[0]).toBeGreaterThan(0);
  // Each sequence starts fresh. The window crossing the tone change has
  // new spectral energy in both playback directions.
  expect(spectralFlux[0]).toBe(0);
  expect(spectralFlux[4]).toBeGreaterThan(0);
  for (const vectors of [mfcc, amplitudeSpectrum]) {
    expect(Array.isArray(vectors)).toBe(true);
    expect(vectors).toHaveLength(9);
    expect(vectors[0]).toBeInstanceOf(Float32Array);
  }
  expect((mfcc as Float32Array[]).every(row => row.every(Number.isFinite))).toBe(true);
  const spectrum = amplitudeSpectrum as Float32Array[];
  const peak = (row: Float32Array) => row.indexOf(Math.max(...row));
  expect([peak(spectrum[0]), peak(spectrum[8])]).toEqual(reversed ? [24, 8] : [8, 24]);
}

function receive(response: AnalyzeWorkerResponse | null) {
  if (!response || response.type !== 'analyzed') throw new Error(response?.message ?? 'Missing result');
  const {message, transfer} = prepareResponseForPost(response);
  const posted = structuredClone(message, {transfer});
  if (posted.type !== 'analyzed') throw new Error(posted.message);
  return posted.result.features!;
}

describe('native features in analysis sessions and workers', () => {
  it('keeps frame data in the session cache independent from posted scalar and vector arrays', async () => {
    const clip = stereoClip(), clipId = clip.id;
    const state = createAnalysisWorkerState(createAudioAnalysisSession);
    await handleAnalyzeRequest(state, {type: 'register', clipId, clip: clip.toJSON(), channels: clip.channels()!});
    const first = receive(await handleAnalyzeRequest(state, {
      type: 'analyze', id: 1, clipId, tasks: ['features'], options: {features, hopSize: 64},
    }));
    verify(first, false);
    first.times.fill(0);
    (first.features.rms as Float32Array).fill(0);
    (first.features.amplitudeSpectrum as Float32Array[])[0].fill(0);
    const cached = receive(await handleAnalyzeRequest(state, {type: 'update', id: 2, clipId, edits: []}));
    verify(cached, false);
    const edited = receive(await handleAnalyzeRequest(state, {
      type: 'update', id: 3, clipId, edits: [{op: 'reverse'}],
    }));
    verify(edited, true);
    await handleAnalyzeRequest(state, {type: 'release', clipId});
  });

  it('uses the same first channel and feature-specific frame settings in the worker fallback', async () => {
    const clip = stereoClip();
    const client = createAnalysisWorker();
    try {
      verify((await client.analyze(clip, {tasks: ['features'], features, hopSize: 64})).features!, false);
      verify((await client.update(clip, [{op: 'reverse'}])).features!, true);
    } finally {
      client.dispose();
    }
  });

  it('resolves empty names to defaults and rebuilds the time axis when the sample rate changes', async () => {
    const clip = stereoClip();
    const session = createAudioAnalysisSession(clip, {tasks: ['features'], features: {names: []}});
    const before = (await session.analyze()).features!;
    const changed = createAudioClip({channelData: clip.channels()!, sampleRate: sampleRate * 2});
    const after = (await session.update(changed)).features!;
    expect(before.featureNames).toEqual(DEFAULT_FEATURES);
    expect(after.featureNames).toEqual(DEFAULT_FEATURES);
    expect(after.times).toEqual(before.times.map(t => t / 2));
    // The bins are unchanged, but they now represent twice the frequencies.
    // Stale Mel filters would produce identical coefficients at both rates.
    expect(after.features.mfcc).not.toEqual(before.features.mfcc);
  });
});
