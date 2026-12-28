import {describe, expect, it} from 'vitest';
import {AudioClip} from '../../src/core/model/AudioClip';
import {createClipEditSession} from '../../src/core/model/ClipEditSession';
import {createRegion} from '../../src/core/model/Region';
import {BeatGrid} from '../../src/core/time/BeatGrid';

const sr = 1000;

function ramp(length: number, value = 1): Float32Array {
  return new Float32Array(length).fill(value);
}

describe('ClipEditSession', () => {
  it('cut removes a range and shortens the clip', () => {
    const clip = new AudioClip({sampleRate: sr, channelData: [ramp(1000)]});
    const out = createClipEditSession(clip).cut(0.2, 0.5).apply();
    expect(out.length).toBe(1000 - 300);
    expect(out).not.toBe(clip);
    expect(clip.length).toBe(1000); // base untouched
  });

  it('gain scales a sub-range', () => {
    const clip = new AudioClip({sampleRate: sr, channelData: [ramp(100, 1)]});
    const out = createClipEditSession(clip).gain(0.5, 0, 0.05).apply();
    const data = out.channelData(0)!;
    expect(data[0]).toBeCloseTo(0.5);
    expect(data[60]).toBeCloseTo(1);
  });

  it('normalize scales peak to target', () => {
    const ch = new Float32Array([0.1, -0.25, 0.2]);
    const clip = new AudioClip({sampleRate: sr, channelData: [ch]});
    const out = createClipEditSession(clip).normalize(1).apply();
    const data = out.channelData(0)!;
    const peak = Math.max(...Array.from(data).map(Math.abs));
    expect(peak).toBeCloseTo(1);
  });

  it('fadeIn ramps from 0 to original', () => {
    const clip = new AudioClip({sampleRate: sr, channelData: [ramp(100, 1)]});
    const out = createClipEditSession(clip).fadeIn(0.05).apply();
    const data = out.channelData(0)!;
    expect(data[0]).toBeCloseTo(0);
    expect(data[99]).toBeCloseTo(1);
  });

  it('reverse mirrors samples', () => {
    const ch = new Float32Array([1, 2, 3, 4]);
    const clip = new AudioClip({sampleRate: sr, channelData: [ch]});
    const out = createClipEditSession(clip).reverse().apply();
    expect(Array.from(out.channelData(0)!)).toEqual([4, 3, 2, 1]);
  });

  it('chains ops and records serializable edits', () => {
    const clip = new AudioClip({sampleRate: sr, channelData: [ramp(1000)]});
    const session = createClipEditSession(clip).cut(0, 0.1).fadeOut(0.05).normalize(0.9);
    expect(session.edits.map((e) => e.op)).toEqual(['cut', 'fade', 'normalize']);
    expect(session.apply().length).toBe(900);
  });

  it('rejects non-finite and backwards edit ranges before applying them', () => {
    const clip = new AudioClip({sampleRate: sr, channelData: [ramp(100)]});
    expect(() => createClipEditSession(clip).cut(0.08, 0.02)).toThrow(/endSeconds/);
    expect(() => createClipEditSession(clip).gain(Number.NaN)).toThrow(/finite/);
    expect(() => createClipEditSession(clip).fadeIn(Number.POSITIVE_INFINITY)).toThrow(/finite/);
    expect(() => createClipEditSession(clip).insertSilence(0, -1)).toThrow(/non-negative/);
  });

  it('updates regions and beat-grid positions for structural edits', () => {
    const clip = new AudioClip({
      sampleRate: 10,
      channelData: [ramp(100)],
      metadata: {title: 'Annotated'},
      regions: [
        createRegion({label: 'before', startSeconds: 1, endSeconds: 2}),
        createRegion({label: 'across', startSeconds: 2, endSeconds: 7}),
        createRegion({label: 'removed', startSeconds: 4}),
        createRegion({label: 'after', startSeconds: 8}),
      ],
      beatGrid: new BeatGrid({bpm: 60, beats: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10], downbeats: [0, 4, 8]}),
    });

    const out = createClipEditSession(clip).cut(3, 6).insertSilence(1, 2).apply();
    expect(out.metadata.title).toBe('Annotated');
    expect(out.duration).toBe(9);
    expect(out.regions.map((region) => region.toJSON())).toMatchObject([
      {label: 'before', startSeconds: 3, endSeconds: 4},
      {label: 'across', startSeconds: 4, endSeconds: 6},
      {label: 'after', startSeconds: 7},
    ]);
    expect(out.beatGrid?.beats).toEqual([0, 3, 4, 5, 6, 7, 8, 9]);
    expect(out.beatGrid?.downbeats).toEqual([0, 7]);
  });

  it('mirrors annotations when reversing a clip', () => {
    const clip = new AudioClip({
      sampleRate: 10,
      channelData: [ramp(100)],
      regions: [createRegion({label: 'span', startSeconds: 2, endSeconds: 4}), createRegion({label: 'cue', startSeconds: 1})],
      beatGrid: new BeatGrid({bpm: 60, beats: [0, 2, 4, 6, 8, 10], downbeats: [0, 4, 8]}),
    });
    const out = createClipEditSession(clip).reverse().apply();
    expect(out.regions.map((region) => region.toJSON())).toMatchObject([
      {label: 'span', startSeconds: 6, endSeconds: 8},
      {label: 'cue', startSeconds: 9},
    ]);
    expect(out.beatGrid?.beats).toEqual([0, 2, 4, 6, 8, 10]);
    expect(out.beatGrid?.downbeats).toEqual([2, 6, 10]);
  });

  it('changes no sample outside the clip, and keeps regions and beats with the samples', () => {
    const samples = Float32Array.from({length: 30}, (_, index) => index + 1);
    const clip = new AudioClip({
      sampleRate: 10,
      channelData: [samples],
      regions: [createRegion({label: 'end', startSeconds: 2, endSeconds: 3})],
      beatGrid: new BeatGrid({bpm: 60, beats: [0, 1, 2]}),
    });
    const edited = (edit: (session: ReturnType<typeof createClipEditSession>) => unknown) => {
      const session = createClipEditSession(clip);
      edit(session);
      const out = session.apply();
      return [Array.from(out.channelData(0)!), out.regions.map(({startSeconds, endSeconds}) => [startSeconds, endSeconds]), out.beatGrid?.beats];
    };
    const same = [Array.from(samples), [[2, 3]], [0, 1, 2]];
    for (const [start, end] of [[5, 6], [4, 4], [3, 9], [-1, -0.5], [-3, 0]]) {
      expect(edited((session) => session.cut(start!, end!))).toEqual(same);
      expect(edited((session) => session.gain(0, start, end))).toEqual(same);
    }
    // Over an end, only what is inside goes.
    expect(edited((session) => session.cut(-1, 1))).toEqual([Array.from(samples.slice(10)), [[1, 2]], [0, 1]]);
    expect(edited((session) => session.cut(2.5, 9))).toEqual([Array.from(samples.slice(0, 25)), [[2, 2.5]], [0, 1, 2]]);
    expect(edited((session) => session.insertSilence(9, 0.2))).toEqual([[...samples, 0, 0], [[2, 3]], [0, 1, 2]]);
  });

  it('ends at the last frame where the clip does, whatever its seconds round to', () => {
    // 15 / 44100 * 44100 is a rounding error under 15.
    const samples = Float32Array.from({length: 15}, (_, index) => index + 1);
    const clip = new AudioClip({sampleRate: 44100, channelData: [samples]}), session = () => createClipEditSession(clip);
    expect(session().cut(0, clip.duration).apply().length).toBe(0);
    expect(session().gain(0, 0, clip.duration).apply().channelData(0)).toEqual(new Float32Array(15));
    expect(session().fadeOut(clip.duration).apply().channelData(0)![0]).toBe(1);
    expect(session().fadeOut(clip.duration).apply().channelData(0)![1]).toBeCloseTo(2 * 14 / 15);
    expect(session().insertSilence(clip.duration, clip.duration).apply().channelData(0)).toEqual(Float32Array.of(...samples, ...new Float32Array(15)));
  });
});
