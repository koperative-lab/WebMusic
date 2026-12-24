import {describe, expect, it} from 'vitest';
import {BEFORE, clicks, GROOVES, judge, listen, playGroove, RATE, type Room, withNoise} from './live-fixture';
import {rng, silence} from './signals';

const join = (...parts: Float32Array[]) => {
  const all = new Float32Array(parts.reduce((sum, p) => sum + p.length, 0));
  let at = 0;
  for (const p of parts) { all.set(p, at); at += p.length; }
  return all;
};

describe('the live tempo of played music', () => {
  it('reads the beat of drums and bands with human timing, and stays on its level', () => {
    const random = rng(5), wrong: string[] = [];
    let changes = 0, count = 0;
    for (const [name, groove] of Object.entries(GROOVES)) {
      for (const base of [76, 104, 132]) {
        const bpm = base + 16 * random(), result = judge(listen(playGroove(groove, bpm, 20, ++count)), bpm, 6);
        changes += result.changes;
        if (result.right <= .5) wrong.push(`${name} at ${bpm.toFixed(0)} BPM: ${(100 * result.right).toFixed(0)}%`);
      }
    }
    expect(wrong.length, wrong.join('\n')).toBeLessThanOrEqual(count * .2);
    expect(changes / count).toBeLessThan(.5);
  }, 30000);

  // Through a microphone no two clicks are quite alike. They vary by some per cent and some milliseconds.
  it.each([[-33, 'white'], [-40, 'white'], [-50, 'pink']] as const)('keeps the beat of a metronome over room noise at %i dB (%s)', (decibels, room) => {
    for (const bpm of [44, 60, 76, 92, 108, 126, 144, 160, 184, 208, 240]) {
      const played = clicks(bpm, 30, {vary: .05, loose: .005, seed: bpm});
      const {right, changes} = judge(listen(withNoise(played, decibels, room)), bpm, 6);
      expect({bpm, changes, right: right > .98}).toEqual({bpm, changes: 0, right: true});
    }
  }, 30000);

  it.each([
    ['an accent on every third click', [1, .5, .5]],
    ['an accent on every fourth click', [1, .5, .5, .5]],
    ['an accent on every fifth click', [1, .5, .5, .5, .5]],
    ['an accent on every seventh click', [1, .5, .5, .5, .5, .5, .5]],
    ['a slight accent', [1, .8, .8, .8]],
  ])('counts every click of a metronome with %s', (_, levels) => {
    for (const noise of [undefined, -40]) {
      for (const bpm of [72, 96, 120, 126, 144, 160, 184, 208]) {
        const played = clicks(bpm, 24, {levels, vary: .03, loose: .001, seed: bpm});
        const {right, changes} = judge(listen(noise ? withNoise(played, noise) : played), bpm, 6);
        expect({bpm, noise, changes, right: right > .95}).toEqual({bpm, noise, changes: 0, right: true});
      }
    }
  }, 30000);

  it.each([.3, .4, .5])('keeps the beat of swung clicks with offbeats at %f of the beat', swing => {
    for (const bpm of [72, 96, 120, 132, 144, 160]) {
      const played = clicks(bpm, 30, {swing, vary: .03, loose: .002, seed: bpm});
      const {right, changes} = judge(listen(withNoise(played, -40)), bpm, 6);
      expect({bpm, changes, right: right > .95}).toEqual({bpm, changes: 0, right: true});
    }
  }, 30000);

  it.each(['white', 'pink', 'fan'] as Room[])('shows no tempo for the noise of a room, before the music and after it (%s)', room => {
    let shown = 0, count = 0;
    for (const decibels of [-70, -50, -30]) {
      // A stream can begin with digital silence, which is no measure of the room.
      for (const pause of [0, .5]) {
        const readings = listen(join(silence(pause, RATE), withNoise(silence(25, RATE), decibels, room)));
        shown += readings.filter(r => r.bpm).length;
        count += readings.length;
      }
    }
    expect(shown / count).toBeLessThan(.05);
    const after = listen(withNoise(join(playGroove(GROOVES.rock, 118, 15, 3), silence(25, RATE)), -55, room));
    expect(judge(after, 118, 8, 15).right).toBeGreaterThan(.9);
    expect(after.filter(r => r.seconds > 22 && r.bpm).length).toBe(0);
    expect(after.at(-1)!.status).toBe('lost');
  }, 30000);

  it.each(Object.keys(BEFORE))('finds the beat within 8 seconds although %s came before the music', kind => {
    const wrong: string[] = [];
    let count = 0;
    for (const [name, bpm] of [['rock', 124], ['house', 128], ['rock band', 88], ['pop band', 112]] as const) {
      for (const seconds of [6, 18]) {
        const music = playGroove(GROOVES[name], bpm, 20, ++count);
        const {right} = judge(listen(withNoise(join(BEFORE[kind](seconds), music), -60)), bpm, seconds + 8);
        if (right < .8) wrong.push(`${name} after ${seconds} s: ${(100 * right).toFixed(0)}%`);
      }
    }
    expect(wrong.length, wrong.join('\n')).toBeLessThanOrEqual(1);
  }, 30000);
});
