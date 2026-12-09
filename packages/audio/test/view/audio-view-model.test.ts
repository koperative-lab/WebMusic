// createAudioView (DEC-164): the code-only view behind <audio-view>, as
// createScoreView is behind <score-view> — its type, its clip, the data each
// type draws and a timeline over the clip's duration.

import {describe, expect, it} from 'vitest';
import {createAudioClip} from '../../src/core';
import {createAudioView, type AudioViewState} from '../../src/view/headless';

const RATE = 44_100;

function sine(hz: number, seconds: number): Float32Array {
  const samples = new Float32Array(Math.round(seconds * RATE));
  for (let index = 0; index < samples.length; index += 1) samples[index] = 0.5 * Math.sin((2 * Math.PI * hz * index) / RATE);
  return samples;
}

const settled = (view: ReturnType<typeof createAudioView>): Promise<AudioViewState> => new Promise((resolve) => {
  const stop = view.subscribe((state) => { if (state.pitch.status !== 'tracking') { stop(); resolve(state); } });
});

describe('createAudioView', () => {
  it('holds a type, a clip and a timeline over the clip\'s duration', () => {
    const clip = createAudioClip({sampleRate: RATE, channelData: [sine(220, 1)]});
    const view = createAudioView(clip, {pixelsPerSecond: 50, viewportWidth: 100});
    expect(view.state).toMatchObject({type: 'waveform', clip, duration: 1, pitch: {status: 'none'}});
    expect(view.timeline.snapshot.durationSeconds).toBe(1);
    const longer = createAudioClip({sampleRate: RATE, channelData: [sine(220, 2)]});
    view.setClip(longer);
    expect([view.state.duration, view.timeline.snapshot.durationSeconds]).toEqual([2, 2]);
    expect(() => view.setType('meter' as never)).toThrow(RangeError);
    view.dispose();
    expect(() => view.setType('pitch')).toThrow('disposed');
  });

  it('computes the clip\'s peaks once per clip, unless peaks are given', () => {
    const clip = createAudioClip({sampleRate: RATE, channelData: [sine(220, 1)]});
    const view = createAudioView(clip);
    const peaks = view.peaks();
    expect(peaks?.sampleRate).toBe(RATE);
    expect(view.peaks()).toBe(peaks);
    view.setClip(createAudioClip({sampleRate: RATE, channelData: [sine(440, 1)]}));
    expect(view.peaks()).not.toBe(peaks);
    view.setPeaks(peaks);
    expect(view.peaks()).toBe(peaks);
    view.dispose();
  });

  it('tracks the clip\'s pitch once its type is pitch, and tells its listeners when the contour is ready', async () => {
    const clip = createAudioClip({sampleRate: RATE, channelData: [sine(220, 0.5)]});
    const view = createAudioView(clip);
    expect(view.state.pitch.status).toBe('none');
    view.setType('pitch');
    expect(view.state.pitch.status).toBe('tracking');
    const state = await settled(view);
    expect(state.pitch.status).toBe('ready');
    expect(state.pitch.data!.times.length).toBeGreaterThan(0);
    expect(state.pitch.range!.minPitch).toBeLessThan(57);
    // A contour given replaces tracking; taking it away tracks again only for a new clip.
    const given = {times: [0, 0.1], frequencies: [440, 440]};
    view.setPitch(given);
    expect(view.state.pitch).toMatchObject({status: 'ready', data: given});
    view.dispose();
  });

  it('aborts tracking when the clip changes or the view is disposed', async () => {
    const first = createAudioClip({sampleRate: RATE, channelData: [sine(220, 2)]});
    const view = createAudioView(first, {type: 'pitch'});
    expect(view.state.pitch.status).toBe('tracking');
    view.setClip(undefined);
    expect(view.state.pitch.status).toBe('none');
    view.setClip(createAudioClip({sampleRate: RATE, channelData: [sine(330, 0.3)]}));
    expect(view.state.pitch.status).toBe('tracking');
    view.dispose();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(view.state.pitch.status).toBe('tracking');
  });
});
