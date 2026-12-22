import {describe, expect, it} from 'vitest';
import {createAudioClip} from '../../src/core';
import {createAudioAnalysisSession} from '../../src/analyze/headless';
import {createAnalysisWorker} from '../../src/analyze/worker-client';
import {type PitchOptions, type PitchTrackResult} from '../../src/analyze';
import {
  createAnalysisWorkerState, handleAnalyzeRequest, prepareResponseForPost, type AnalyzeWorkerResponse,
} from '../../src/analyze/worker-protocol';
import {sine} from './signals';

const sampleRate = 24000;
const pitch: PitchOptions = {
  engine: 'native', frameSize: 1024, hopSize: 256,
  minFrequency: 180, maxFrequency: 300, clarityThreshold: .9,
};

function twoNotes() {
  const samples = sine(220, 1, sampleRate);
  samples.set(sine(440, .5, sampleRate), sampleRate / 2);
  return createAudioClip({sampleRate, channelData: [samples]});
}

function verifyTrack(track: PitchTrackResult, reversed: boolean) {
  const {times, frequencies, confidences} = track;
  expect(times).toHaveLength(1 + Math.floor((sampleRate - 1024) / 256));
  expect(times[0]).toBeCloseTo(512 / sampleRate);
  for (const i of [10, times.length - 10]) {
    if ((times[i] < .5) !== reversed) {
      expect(frequencies[i]).toBeCloseTo(220, 0);
      expect(confidences[i]).toBeGreaterThan(.9);
    } else expect(frequencies[i]).toBe(0);
  }
}

function receive(response: AnalyzeWorkerResponse | null) {
  if (!response || response.type !== 'analyzed') throw new Error(response?.message ?? 'Missing result');
  const {message, transfer} = prepareResponseForPost(response);
  const received = structuredClone(message, {transfer});
  if (received.type !== 'analyzed') throw new Error(received.message);
  expect(response.result.pitchTrack!.frequencies.byteLength).toBeGreaterThan(0);
  return received.result.pitchTrack!;
}

describe('native pitch in analysis sessions and workers', () => {
  it('retains native bounds through edits and transfer of a cached session result', async () => {
    const state = createAnalysisWorkerState(createAudioAnalysisSession);
    const clip = twoNotes(), clipId = clip.id;
    await handleAnalyzeRequest(state, {type: 'register', clipId, clip: clip.toJSON(), channels: clip.channels()!});
    const result = await handleAnalyzeRequest(state, {
      type: 'analyze', id: 1, clipId, tasks: ['pitch'], options: {pitch},
    });
    verifyTrack(receive(result), false);
    const update = await handleAnalyzeRequest(state, {type: 'update', id: 2, clipId, edits: [{op: 'reverse'}]});
    verifyTrack(receive(update), true);
    await handleAnalyzeRequest(state, {type: 'release', clipId});
    expect(state.clips.size).toBe(0);
  });

  it('applies the same pitch options after edits in the in-process worker fallback', async () => {
    const clip = twoNotes();
    const client = createAnalysisWorker();
    try {
      verifyTrack((await client.analyze(clip, {tasks: ['pitch'], pitch})).pitchTrack!, false);
      verifyTrack((await client.update(clip, [{op: 'reverse'}])).pitchTrack!, true);
    } finally {
      client.dispose();
    }
  });
});
