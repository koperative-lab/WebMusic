import {describe, expect, it} from 'vitest';
import {createAudioClip} from '../../src/core';
import {acquireAudioAnalysis, acquireAudioTimeline, createAudioFrameReader} from '../../src/analyze/headless';

const sampleRate = 16_000;
const sine = (hz = 440) => Float32Array.from({length: sampleRate}, (_, i) => 0.5 * Math.sin(2 * Math.PI * hz * i / sampleRate));
const recording = (left = sine(), right = left) => createAudioClip({sampleRate, channelData: [left, right]});

describe('shared audio readings', () => {
  it('shares one timeline, supports independent release, seek and structured clone, and drops the last reference', async () => {
    const clip = recording();
    const a = acquireAudioTimeline(clip);
    const b = acquireAudioTimeline(clip, {fps: 20, bands: 24});
    const [first, second] = await Promise.all([a.ready, b.ready]);
    expect(first).toBe(second);
    a.release(); a.release();
    expect(second.data.frames).toBe(20);
    const midway = second.at(.5);
    expect(midway.db1).toBeCloseTo(-6.021, 1);
    expect(midway.midi1).toBe(69);
    expect(midway.pitch).toBeCloseTo(440, -1);
    expect(midway.stereo).toBeCloseTo(1);
    expect(midway.rms).toBeCloseTo(.3536, 2);
    expect(midway.peak).toBeCloseTo(.5);
    expect(midway.chroma9).toBeCloseTo(1, 2);
    expect(midway.band23).toBeGreaterThanOrEqual(0);
    expect(second.range(.45, .55)).toEqual([second.at(.45), midway]);
    expect(second.at(999)).toEqual(second.at(.95));
    expect(second.at(-1)).toEqual(second.at(0));
    expect(second.range(-10, 20)).toHaveLength(20);
    // Not -0, which a strict comparison and a formatted number tell from 0.
    for (const start of [0, -0, -5]) expect(second.range(start, .06)[0]!.seconds).toBe(0);
    expect(second.range(.5, .5)).toEqual([]);
    expect(() => second.at(NaN)).toThrow();
    const copy = structuredClone(second.data);
    copy.columns.db1[10] = 3;
    expect(second.at(.5)).toEqual(midway);
    b.release();
    const later = acquireAudioTimeline(clip);
    expect(await later.ready).not.toBe(first);
    later.release();
  });

  it('matches the live reader for custom bands and preserves opposite-phase energy', async () => {
    const left = sine(), right = left.map(value => -value);
    const options = {fftSize: 1024, bands: 12, ranges: [[300, 500], [700, 1800]] as const};
    const handle = acquireAudioTimeline(recording(left, right), options);
    const result = await handle.ready;
    const frame = result.at(.5);
    const live = createAudioFrameReader(sampleRate, options);
    const read = live.read([left.slice(7488, 8512), right.slice(7488, 8512)]);
    expect(frame.stereo).toBeCloseTo(-1);
    expect(frame.energy0).toBeCloseTo(read.energy0);
    expect(frame.db0).toBeCloseTo(-6.021, 1);
    expect(frame.energy0).toBeGreaterThan(frame.energy1 + .7);
    expect(frame.energy2).toBeUndefined();
    expect(frame.band12).toBeUndefined();
    handle.release();
  });

  it('cancels just one caller, cancels work on last release, and rejects undecoded clips and invalid sizes', async () => {
    const clip = recording(), stop = new AbortController();
    const gone = acquireAudioTimeline(clip, {signal: stop.signal}), keep = acquireAudioTimeline(clip);
    stop.abort();
    await expect(gone.ready).rejects.toMatchObject({name: 'AbortError'});
    expect((await keep.ready).data.frames).toBe(20);
    keep.release();
    const pending = acquireAudioTimeline(clip);
    pending.release();
    await expect(pending.ready).rejects.toMatchObject({name: 'AbortError'});
    const stream = createAudioClip({sampleRate, numberOfChannels: 2, length: 120, sourceUrl: 'memory'});
    await expect(acquireAudioTimeline(stream).ready).rejects.toThrow(/decoded/);
    for (const options of [{fps: 0}, {fftSize: 123}, {bands: 513}, {ranges: [[90, 20] as const]}, {smoothing: 1.5}]) {
      expect(() => acquireAudioTimeline(clip, options)).toThrow(RangeError);
    }
  });

  it('coalesces concurrent analysis tasks and isolates later clip revisions', async () => {
    const clip = recording();
    const a = acquireAudioAnalysis(clip, ['stereo', 'bands']);
    const b = acquireAudioAnalysis(clip, ['onsets']);
    const [mix, onsets] = await Promise.all([a.ready, b.ready]);
    expect(mix).toBe(onsets);
    expect(mix.stereo).toBeDefined();
    expect(mix.bands).toBeDefined();
    expect(mix.onsets).toBeDefined();
    const again = acquireAudioAnalysis(clip, ['bands']);
    expect(await again.ready).toBe(mix);
    const changed = acquireAudioAnalysis(recording(sine(330)), ['bands']);
    expect(await changed.ready).not.toBe(mix);
    for (const handle of [a, b, again, changed]) handle.release();
  });
});
