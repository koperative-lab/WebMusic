import {describe, expect, it} from 'vitest';
import {BeatGrid} from '../../src/core';
import {detectSections} from '../../src/analyze/core/sections';
import {beatFixture} from './beat-fixture';
import {silence, sine, whiteNoise} from './signals';

describe('detectSections', () => {
  const fixture = beatFixture();
  const channels = [fixture.left, fixture.right];
  const beats = Array.from({length: fixture.bars * 4}, (_, index) => fixture.firstDownbeat + index * fixture.beatSeconds);
  const downbeats = beats.filter((_, index) => index % 4 === 0);
  const barAt = (bar: number): number => fixture.firstDownbeat + bar * fixture.barSeconds;

  it('cuts a mix where its instruments enter and leave, bar by bar', () => {
    const grid = new BeatGrid({bpm: fixture.bpm, beats, downbeats});
    const {sections, segmentStarts, novelty} = detectSections(channels, fixture.sampleRate, {grid, minSectionSeconds: 3});
    // Intro, main, break, main again: boundaries on the bar lines 5, 13 and 15.
    expect(sections.map((section) => section.role)).toEqual(['intro', 'main', 'break', 'main']);
    expect(sections[0]!.startSeconds).toBe(0);
    expect(sections[1]!.startSeconds).toBeCloseTo(barAt(4), 6);
    expect(sections[2]!.startSeconds).toBeCloseTo(barAt(12), 6);
    expect(sections[3]!.startSeconds).toBeCloseTo(barAt(14), 6);
    expect(sections[3]!.endSeconds).toBeCloseTo(fixture.left.length / fixture.sampleRate, 6);
    for (let index = 1; index < sections.length; index++) expect(sections[index]!.startSeconds).toBe(sections[index - 1]!.endSeconds);

    // Levels: the main parts are the loudest and alike; the intro is the quietest.
    expect(sections[1]!.energy).toBeGreaterThan(0.9);
    expect(sections[3]!.energy).toBeGreaterThan(0.7);
    expect(sections[0]!.energy).toBe(0);
    expect(Math.max(...sections.map((section) => section.levelDb))).toBe(0);
    expect(sections[0]!.levelDb).toBeLessThan(-3);
    // The second main part sounds like the first; nothing else repeats.
    expect(sections[3]!.repeatOf).toBe(1);
    expect(sections[0]!.repeatOf).toBeUndefined();
    expect(sections[2]!.repeatOf).toBeUndefined();

    // One novelty value per segment, largest at the three boundaries.
    expect(novelty.length).toBe(segmentStarts.length);
    expect(novelty[0]).toBe(0);
    const ranked = Array.from(novelty.keys()).sort((a, b) => novelty[b]! - novelty[a]!).slice(0, 3);
    const boundaryStarts = [barAt(4), barAt(12), barAt(14)];
    for (const index of ranked) expect(boundaryStarts.some((start) => Math.abs(segmentStarts[index]! - start) < 1e-3)).toBe(true);
  });

  it('merges a section shorter than the minimum into its neighbour', () => {
    const grid = new BeatGrid({bpm: fixture.bpm, beats, downbeats});
    // The break lasts 3.5 s and the last main part 3.5 s: at the default 4 s neither stands alone.
    const {sections} = detectSections(channels, fixture.sampleRate, {grid});
    expect(sections.length).toBeLessThan(4);
    expect(sections[0]!.role).toBe('intro');
    expect(sections[1]!.startSeconds).toBeCloseTo(barAt(4), 6);
    for (const section of sections) expect(section.endSeconds - section.startSeconds).toBeGreaterThanOrEqual(4);
  });

  it('works from beats without downbeats and from fixed windows', () => {
    const fromBeats = detectSections(channels, fixture.sampleRate, {grid: new BeatGrid({bpm: fixture.bpm, beats}), minSectionSeconds: 3});
    expect(fromBeats.sections.map((section) => section.role)).toEqual(['intro', 'main', 'break', 'main']);
    const fixed = detectSections(channels, fixture.sampleRate, {segmentSeconds: 1, minSectionSeconds: 3});
    expect(fixed.sections[0]!.role).toBe('intro');
    // Windows do not fall on the bar lines, so a boundary is within a window of the true one.
    expect(fixed.sections.some((section) => Math.abs(section.startSeconds - barAt(4)) <= 1)).toBe(true);
    expect(fixed.sections.some((section) => Math.abs(section.startSeconds - barAt(12)) <= 1)).toBe(true);
    expect(fixed.segmentStarts[1]).toBeCloseTo(1, 6);
  });

  it('reports one section for an even recording and none for silence', () => {
    const sr = 22050;
    const steady = detectSections(sine(220, 20, sr, 0.3), sr);
    expect(steady.sections).toEqual([{startSeconds: 0, endSeconds: 20, levelDb: 0, energy: 1, role: 'main'}]);
    expect(detectSections(silence(10, sr), sr).sections).toEqual([]);
    expect(detectSections(new Float32Array(0), sr).sections).toEqual([]);
  });

  it('names a quiet ending an outro and follows sensitivity', () => {
    const sr = 22050;
    // Ten seconds of noise, then ten at a tenth of the level with a tone under it.
    const channel = new Float32Array(20 * sr);
    channel.set(whiteNoise(10, sr, 0.5, 7));
    const tail = whiteNoise(10, sr, 0.05, 8);
    const tone = sine(110, 10, sr, 0.05);
    for (let index = 0; index < tail.length; index++) channel[10 * sr + index] = tail[index]! + tone[index]!;
    const {sections} = detectSections(channel, sr);
    expect(sections.map((section) => section.role)).toEqual(['main', 'outro']);
    expect(sections[1]!.startSeconds).toBeCloseTo(10, 6);
    expect(sections[1]!.levelDb).toBeLessThan(-10);

    // A 2 dB step is a boundary only to a sensitive reading.
    const step = new Float32Array(20 * sr);
    step.set(whiteNoise(10, sr, 0.4, 3));
    step.set(whiteNoise(10, sr, 0.5, 4), 10 * sr);
    expect(detectSections(step, sr, {sensitivity: 0}).sections.length).toBe(1);
    expect(detectSections(step, sr, {sensitivity: 1}).sections.length).toBe(2);
  });

  it('names the sections between by their level: a part, or a break', () => {
    const sr = 22050;
    // Noise at five levels, ten seconds each: quiet, medium, loud, very quiet, medium.
    const levels = [0.02, 0.1, 0.5, 0.004, 0.1];
    const channel = new Float32Array(levels.length * 10 * sr);
    levels.forEach((level, index) => channel.set(whiteNoise(10, sr, level, 11 + index), index * 10 * sr));
    const {sections} = detectSections(channel, sr);
    expect(sections.map((section) => section.startSeconds)).toEqual([0, 10, 20, 30, 40]);
    // The last is as strong as the second, but a recording ends on an outro, not a part.
    expect(sections.map((section) => section.role)).toEqual(['intro', 'part', 'main', 'break', 'outro']);
    expect(sections[4]!.repeatOf).toBe(1);
    expect(sections[2]!.energy).toBe(1);
    expect(sections[3]!.energy).toBe(0);
  });

  it('rejects options that are not usable', () => {
    expect(() => detectSections(silence(1), 0)).toThrow(RangeError);
    expect(() => detectSections(silence(1), 44100, {segmentSeconds: 0})).toThrow(RangeError);
    expect(() => detectSections(silence(1), 44100, {minSectionSeconds: -1})).toThrow(RangeError);
    expect(() => detectSections(silence(1), 44100, {grid: BeatGrid.fromTempo(120, 1), beatsPerSegment: 0})).toThrow(RangeError);
  });
});
