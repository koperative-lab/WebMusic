import {describe, expect, it, vi} from 'vitest';
import {BEFORE, clicks, GROOVES, judge, listen, playGroove, RATE, type Room, withNoise} from './live-fixture';
import {rng, silence} from './signals';

// These read minutes of sound, on a machine shared with other tests.
vi.setConfig({testTimeout: 120_000});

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
  });

  it.each([[96, 120], [120, 96]])('follows drums and bands that go from %i to %i BPM within eight bars', (from, to) => {
    let right = 0, count = 0;
    for (const groove of Object.values(GROOVES)) {
      const tempo = (beat: number) => from + (to - from) * Math.max(0, Math.min(1, (beat - 28) / 32));
      right += judge(listen(playGroove(groove, tempo, 45, 60 + ++count)), tempo, 15).right;
    }
    expect(right / count).toBeGreaterThan(.85);
  });

  // Through a microphone no two clicks are quite alike. They vary by some per cent and some milliseconds.
  it.each([[-33, 'white'], [-40, 'white'], [-50, 'pink']] as const)('keeps the beat of a metronome over room noise at %i dB (%s)', (decibels, room) => {
    for (const bpm of [44, 60, 76, 92, 108, 126, 144, 160, 184, 208, 240]) {
      const played = clicks(bpm, 30, {vary: .05, loose: .005, seed: bpm});
      const {right, changes} = judge(listen(withNoise(played, decibels, room)), bpm, 6);
      expect({bpm, changes, right: right > .98}).toEqual({bpm, changes: 0, right: true});
    }
  });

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
  });

  it.each([.3, .4, .5])('keeps the beat of swung clicks with offbeats at %f of the beat', swing => {
    for (const bpm of [72, 96, 120, 132, 144, 160]) {
      const played = clicks(bpm, 30, {swing, vary: .03, loose: .002, seed: bpm});
      const {right, changes} = judge(listen(withNoise(played, -40)), bpm, 6);
      expect({bpm, changes, right: right > .95}).toEqual({bpm, changes: 0, right: true});
    }
  });

  // In some of these seeds a dozen peaks come evenly by chance, in others the strongest four do.
  it.each([
    ['white', [7]], ['air', [58, 67, 128]], ['pink', [7, 54, 150]], ['fan', [7, 16, 28]], ['rumble', [1, 3, 55]],
  ] as [Room, number[]][])('shows no tempo for the noise of a room, before the music and after it (%s)', (room, seeds) => {
    const readings = seeds.flatMap((seed, i) => {
      const noise = withNoise(silence(25, RATE), [-50, -70, -30][i], room, seed);
      // A stream can begin with digital silence, which is no measure of the room.
      return [listen(noise), listen(join(silence(.5, RATE), noise))].flat();
    });
    expect(readings.filter(r => r.bpm).length / readings.length).toBeLessThan(.01);
    const after = listen(withNoise(join(playGroove(GROOVES.rock, 118, 15, 3), silence(25, RATE)), -55, room));
    expect(judge(after, 118, 8, 15).right).toBeGreaterThan(.9);
    expect(after.filter(r => r.seconds > 22 && r.bpm).length).toBe(0);
    expect(after.at(-1)!.status).toBe('lost');
  });

  it.each([['A', [220, 277.2, 329.6]], ['C', [261.6, 329.6, 392]], ['D', [293.7, 370, 440]]])('shows no tempo while the chord of %s is held', (_, tones) => {
    const chord = silence(25, RATE).map((_, i) => tones.reduce((sum, hz) => sum + .1 * Math.sin(2 * Math.PI * hz * i / RATE), 0));
    for (const played of [chord, withNoise(chord, -60)]) expect(listen(played).filter(r => r.bpm).length).toBe(0);
  });

  it('finds the beat of the next song within 8 seconds when it follows without a pause', () => {
    const names = Object.keys(GROOVES), wrong: string[] = [];
    let count = 0;
    for (const [from, to] of [[82, 104], [118, 92], [128, 100], [96, 134], [120, 90]] as const) {
      for (let i = 0; i < 5; i++) {
        const [first, second] = [names[(count * 3) % names.length], names[(count * 7 + i) % names.length]], seconds = 9 + 3 * i;
        const played = join(playGroove(GROOVES[first], from, seconds, ++count), playGroove(GROOVES[second], to, 15, 100 + count));
        const {right} = judge(listen(withNoise(played, -55, 'pink')), to, seconds + 8);
        if (right < .8) wrong.push(`${second} at ${to} BPM after ${first} at ${from} BPM: ${(100 * right).toFixed(0)}%`);
      }
    }
    expect(wrong.length, wrong.join('\n')).toBeLessThanOrEqual(2);
  });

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
  });
});
