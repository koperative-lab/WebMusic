// @vitest-environment jsdom
// The summary over the real analysis: what a take does not hold is a dash.

import React from 'react';
import {cleanup, render, waitFor} from '@testing-library/react';
import {afterEach, describe, expect, it} from 'vitest';
import {createAudioClip} from '../../src/core';
import type {AudioAnalysisTask} from '../../src/analyze/api';
import {AudioAnalysisSummary} from '../../src/react/analysis';
import {sine, struckChords, whiteNoise} from '../analyze/signals';

const rate = 22050;

async function read(pcm: Float32Array, tasks?: readonly AudioAnalysisTask[]): Promise<Record<string, string>> {
  const {container} = render(<AudioAnalysisSummary clip={createAudioClip({sampleRate: rate, channelData: [pcm]})} tasks={tasks} />);
  await waitFor(() => expect(container.querySelector('dl')!.hasAttribute('aria-busy')).toBe(false), {timeout: 10_000});
  return Object.fromEntries([...container.querySelectorAll('dt')].map(label => [label.textContent!, label.nextElementSibling!.textContent!]));
}

describe('AudioAnalysisSummary over a real take', () => {
  afterEach(cleanup);

  it('shows a dash for each reading a silent take does not have', async () => {
    expect(await read(new Float32Array(4 * rate))).toEqual({Length: '0:04', Tempo: '—', Key: '—', Loudness: '—', Peak: '—'});
  });

  it('shows the peak of a nearly silent take, and no key or loudness', async () => {
    const {Peak, ...others} = await read(whiteNoise(4, rate, 1e-5));
    expect(others).toEqual({Length: '0:04', Tempo: '—', Key: '—', Loudness: '—'});
    expect(Peak).toMatch(/^-(9[4-9]|100)\.\d dBTP$/);
  });

  it('shows no key where two keys are equally likely', async () => {
    expect((await read(sine(440, 4, rate, 0.5))).Key).toBe('—');
  });

  it('shows every reading of a take that has them, and a dash for what its tasks leave out', async () => {
    const music = struckChords([[45, 57, 61, 64], [50, 57, 62, 66], [52, 56, 59, 64], [45, 57, 61, 64]], 6, rate);
    const readings = await read(music);
    expect(readings).toMatchObject({Length: '0:06', Tempo: '120 BPM', Key: 'A major'});
    expect(readings.Loudness).toMatch(/^-\d+\.\d LUFS$/);
    expect(readings.Peak).toMatch(/^-\d+\.\d dBTP$/);
    cleanup();
    // A session measures the loudness with any task, and searches for the true peak only when asked.
    expect(await read(music, ['key'])).toEqual({...readings, Tempo: '—', Peak: '—'});
  });
});
