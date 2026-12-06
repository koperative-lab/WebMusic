import {describe, expect, it} from 'vitest';
import {PART_NAMES, trackParts, type PartActivity, type PartName} from '../../src/analyze/core/parts';
import {beatFixture} from './beat-fixture';
import {silence} from './signals';

/** The mean activity of each part between two times. */
function means(parts: PartActivity, from: number, to: number): Record<PartName, number> {
  const sums = new Float64Array(parts.parts.length);
  let count = 0;
  for (let frame = 0; frame < parts.frames; frame++) {
    if (parts.times[frame]! < from || parts.times[frame]! > to) continue;
    count++;
    for (let part = 0; part < parts.parts.length; part++) sums[part] += parts.activity[frame * parts.parts.length + part]!;
  }
  return Object.fromEntries(parts.parts.map((part, index) => [part, sums[index]! / Math.max(1, count)])) as Record<PartName, number>;
}

describe('trackParts', () => {
  // Intro: pad, a quiet lead and hats. Main: everything. Break: pad and bass only.
  const fixture = beatFixture();
  const result = trackParts([fixture.left, fixture.right], fixture.sampleRate);
  const end = fixture.firstDownbeat + fixture.bars * fixture.barSeconds;
  const section = (index: number) => {
    const start = fixture.sections[index]!.startSeconds;
    const stop = fixture.sections[index + 1]?.startSeconds ?? end;
    // Half a window in from each edge, so a frame reads one section only.
    return [start + 0.6, stop - 0.6] as const;
  };

  it('reads every part on a grid of frames, each from 0 to 1', async () => {
    const parts = await result;
    expect(parts.parts).toEqual(['kick', 'snare', 'hat', 'bass', 'sustained', 'melodic']);
    expect(PART_NAMES).toEqual(parts.parts);
    expect(parts.hopSeconds).toBe(0.1);
    expect(parts.frames).toBe(Math.floor(fixture.left.length / fixture.sampleRate / 0.1) + 1);
    expect(parts.activity.length).toBe(parts.frames * 6);
    expect(parts.times[1]).toBeCloseTo(0.1, 6);
    expect(Math.min(...parts.activity)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...parts.activity)).toBeLessThanOrEqual(1);
  }, 60_000);

  it('hears the drums only where they play', async () => {
    const parts = await result;
    expect(fixture.sections.map((part) => part.name)).toEqual(['intro', 'main', 'break', 'main']);
    const intro = means(parts, ...section(0));
    const main = means(parts, ...section(1));
    const pause = means(parts, ...section(2));
    expect(intro.kick).toBeLessThan(0.1);
    expect(intro.snare).toBeLessThan(0.1);
    expect(intro.hat).toBeGreaterThan(0.5);
    expect(main.kick).toBeGreaterThan(0.6);
    expect(main.snare).toBeGreaterThan(0.6);
    expect(main.hat).toBeGreaterThan(0.6);
    expect(pause.kick + pause.snare + pause.hat).toBeLessThan(0.1);
  }, 60_000);

  it('hears the bass where it plays, the held pad throughout and the lead where it moves', async () => {
    const parts = await result;
    const intro = means(parts, ...section(0));
    const main = means(parts, ...section(1));
    const pause = means(parts, ...section(2));
    expect(intro.bass).toBeLessThan(0.1);
    expect(main.bass).toBeGreaterThan(0.5);
    expect(pause.bass).toBeGreaterThan(0.5);
    for (const part of [intro, main, pause]) expect(part.sustained).toBeGreaterThan(0.5);
    // The lead plays a note a beat in the intro and the main part, and rests in the break, where only the pad is struck.
    expect(intro.melodic).toBeGreaterThan(0.3);
    expect(main.melodic).toBeGreaterThan(0.6);
    expect(pause.melodic).toBeLessThan(0.3);
    expect(main.melodic).toBeGreaterThan(pause.melodic + 0.4);
  }, 60_000);

  it('reads silence as nothing sounding, takes hits already detected and refuses a bad grid', async () => {
    const quiet = await trackParts(silence(2, 22050), 22050);
    expect(Math.max(...quiet.activity)).toBe(0);
    const noDrums = await trackParts([fixture.left, fixture.right], fixture.sampleRate, {hits: []});
    expect(means(noDrums, ...section(1)).kick).toBe(0);
    await expect(trackParts(silence(1, 22050), 0)).rejects.toThrow(RangeError);
    await expect(trackParts(silence(1, 22050), 22050, {hopSeconds: 0})).rejects.toThrow(RangeError);
    await expect(trackParts(silence(1, 22050), 22050, {windowSeconds: Number.NaN})).rejects.toThrow(RangeError);
  }, 60_000);
});
