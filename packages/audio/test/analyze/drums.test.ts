import {describe, expect, it, vi} from 'vitest';
import {detectDrumHits, type DrumHit} from '../../src/analyze/core/drums';
import {detectOnsetEvents, detectOnsets} from '../../src/analyze/core/onsets';
import {beatFixture, matchTimes} from './beat-fixture';
import {clickTrain, midiToHz, silence, sine} from './signals';

// Whole recordings are analysed here, which takes seconds on a busy machine.
vi.setConfig({testTimeout: 40_000});

const times = (hits: readonly DrumHit[], kind: DrumHit['kind']): number[] =>
  hits.filter((hit) => hit.kind === kind).map((hit) => hit.seconds);

describe('detectOnsetEvents', () => {
  it('returns the times of detectOnsets with a strength for each', () => {
    const sr = 44100;
    const channel = clickTrain(120, 4, sr);
    // Every other click at a third of the level.
    const beat = Math.round(0.5 * sr);
    for (let start = beat; start < channel.length; start += 2 * beat) {
      for (let index = 0; index < 400 && start + index < channel.length; index++) channel[start + index] *= 0.33;
    }
    const options = {fftSize: 1024, hopSize: 256};
    const events = detectOnsetEvents(channel, sr, options);
    expect(events.map((event) => event.seconds)).toEqual(detectOnsets(channel, sr, options));
    expect(events.length).toBeGreaterThanOrEqual(6);
    for (const event of events) {
      expect(event.strength).toBeGreaterThan(0);
      expect(event.strength).toBeLessThanOrEqual(1);
    }
    expect(Math.max(...events.map((event) => event.strength))).toBe(1);
    // Loud clicks fall on whole seconds, quiet ones half a second later.
    const loud = events.filter((event) => Math.abs(event.seconds - Math.round(event.seconds)) < 0.05);
    const quiet = events.filter((event) => Math.abs(event.seconds - Math.round(event.seconds)) > 0.4);
    expect(loud.length).toBeGreaterThan(0);
    expect(quiet.length).toBeGreaterThan(0);
    const mean = (list: typeof events): number => list.reduce((sum, event) => sum + event.strength, 0) / list.length;
    expect(mean(quiet)).toBeLessThan(0.6 * mean(loud));
  });

  it('confines the flux to a band', () => {
    const sr = 44100;
    // A 100 Hz tone that starts at 1 s under a 5 kHz tone that starts at 2 s.
    const channel = new Float32Array(3 * sr);
    const low = sine(100, 2, sr, 0.5);
    const high = sine(5000, 1, sr, 0.5);
    channel.set(low, sr);
    for (let index = 0; index < high.length; index++) channel[2 * sr + index] += high[index]!;
    const options = {fftSize: 2048, hopSize: 256};
    const lowOnsets = detectOnsets(channel, sr, {...options, maxFreq: 300});
    const highOnsets = detectOnsets(channel, sr, {...options, minFreq: 3000});
    expect(lowOnsets.some((seconds) => Math.abs(seconds - 1) < 0.05)).toBe(true);
    expect(lowOnsets.some((seconds) => Math.abs(seconds - 2) < 0.05)).toBe(false);
    expect(highOnsets.some((seconds) => Math.abs(seconds - 2) < 0.05)).toBe(true);
    expect(highOnsets.some((seconds) => Math.abs(seconds - 1) < 0.05)).toBe(false);
  });

  it('reports an onset on the first sample, and none there for an excerpt', () => {
    const sr = 44100;
    // A click on sample 0, then one every half second.
    const channel = clickTrain(120, 4, sr);
    const options = {fftSize: 1024, hopSize: 256};
    const played = detectOnsetEvents(channel, sr, options);
    const excerpt = detectOnsetEvents(channel, sr, {...options, fromSilence: false});
    expect(played[0]!.seconds).toBeLessThan(0.01);
    expect(played[0]!.seconds).toBeGreaterThanOrEqual(0);
    expect(played[0]!.strength).toBeGreaterThan(0.5);
    expect(played[0]!.strength).toBeLessThanOrEqual(1);
    expect(excerpt[0]!.seconds).toBeGreaterThan(0.4);
    // Every later onset is the same either way, time and strength.
    expect(played.slice(1)).toEqual(excerpt);
  });

  it('reads a channel that begins with a window of silence the same either way', () => {
    const sr = 44100;
    const channel = new Float32Array(4 * sr + 2048);
    channel.set(clickTrain(120, 4, sr), 2048);
    const options = {fftSize: 1024, hopSize: 256};
    const played = detectOnsetEvents(channel, sr, options);
    expect(played.length).toBeGreaterThanOrEqual(7);
    expect(played).toEqual(detectOnsetEvents(channel, sr, {...options, fromSilence: false}));
    // Defaults too, where the hop is half the window.
    expect(detectOnsetEvents(channel, sr)).toEqual(detectOnsetEvents(channel, sr, {fromSilence: false}));
  });

  it('reports the only hit of a recording that is one click on its first sample', () => {
    const sr = 44100;
    const shot = clickTrain(120, 0.4, sr);
    expect(detectOnsetEvents(shot, sr, {fromSilence: false})).toEqual([]);
    const events = detectOnsetEvents(shot, sr);
    expect(events).toHaveLength(1);
    expect(events[0]!.seconds).toBeLessThan(0.01);
    expect(events[0]!.strength).toBe(1);
    // Shorter than one window: the same.
    expect(detectOnsets(shot.subarray(0, 600), sr)).toHaveLength(1);
    expect(detectOnsets(new Float32Array(0), sr)).toEqual([]);
  });

  it('leaves out onsets weaker than a share of the largest', () => {
    const sr = 44100;
    const channel = clickTrain(120, 4, sr);
    // Every other click at a third of the level.
    const beat = Math.round(0.5 * sr);
    for (let start = beat; start < channel.length; start += 2 * beat) {
      for (let index = 0; index < 400 && start + index < channel.length; index++) channel[start + index] *= 0.33;
    }
    const options = {fftSize: 1024, hopSize: 256};
    const all = detectOnsetEvents(channel, sr, options);
    const strong = detectOnsetEvents(channel, sr, {...options, minStrength: 0.6});
    expect(strong.length).toBeGreaterThanOrEqual(3);
    expect(strong.length).toBeLessThan(all.length);
    expect(strong).toEqual(all.filter((event) => event.strength >= 0.6));
    // The loud clicks fall on whole seconds.
    for (const event of strong) expect(Math.abs(event.seconds - Math.round(event.seconds))).toBeLessThan(0.05);
    expect(detectOnsets(channel, sr, {...options, minStrength: 0.6})).toEqual(strong.map((event) => event.seconds));
    expect(detectOnsetEvents(channel, sr, {...options, minStrength: 0})).toEqual(all);
    expect(() => detectOnsets(channel, sr, {minStrength: 1.5})).toThrow(RangeError);
    expect(() => detectOnsets(channel, sr, {minStrength: -0.1})).toThrow(RangeError);
  });

  it('does not let a weak onset that is left out hold back the strong one after it', () => {
    const sr = 44100;
    // A quiet click 12 ms before each loud one: inside the 30 ms gap two onsets may not share.
    const channel = new Float32Array(3 * sr);
    const click = (start: number, level: number): void => {
      for (let index = 0; index < 220; index++) channel[start + index] += level * Math.exp(-index / 55) * (1 - index / 110);
    };
    for (const second of [0.5, 1.5, 2.5]) {
      click(Math.round((second - 0.012) * sr), 0.2);
      click(Math.round(second * sr), 1);
    }
    const options = {fftSize: 256, hopSize: 64};
    const all = detectOnsetEvents(channel, sr, options);
    const strong = detectOnsetEvents(channel, sr, {...options, minStrength: 0.5});
    // Without the floor the quiet click is the onset and the loud one falls inside its gap.
    expect(all.some((event) => event.strength < 0.5)).toBe(true);
    expect(strong).toHaveLength(3);
    for (const [index, second] of [0.5, 1.5, 2.5].entries()) {
      expect(Math.abs(strong[index]!.seconds - second)).toBeLessThan(0.006);
      expect(strong[index]!.strength).toBeGreaterThan(0.8);
    }
  });

  it('rejects a band no bin falls in', () => {
    expect(() => detectOnsets(clickTrain(120, 1), 44100, {fftSize: 256, minFreq: 10, maxFreq: 20})).toThrow(RangeError);
    expect(() => detectOnsets(clickTrain(120, 1), 44100, {minFreq: 500, maxFreq: 100})).toThrow(RangeError);
  });
});

/**
 * Eight bars at 120 BPM that begin on their first sample, as a loop cut on its
 * downbeat does: kick on steps 0, 6, 8 and 11, snare on 4 and 12, hat on 0, 2,
 * 6, 8, 10 and 14, over a bass line (D1 D1 G1 A1) that sounds from the first
 * sample. The kick on step 11 is 125 ms before a snare, so its tail still
 * beats against the bass when the snare's shell sounds.
 */
function downbeatLoop(): {channels: Float32Array[]; sampleRate: number; kicks: number[]; snares: number[]; hats: number[]} {
  const sampleRate = 44100;
  const step = 60 / 120 / 4;
  const bar = 16 * step;
  const length = Math.round(8 * bar * sampleRate);
  const left = new Float32Array(length);
  const right = new Float32Array(length);
  let seed = 12345;
  const random = (): number => {
    seed = (Math.imul(seed, 1664525) + 1013904223) | 0;
    return (seed >>> 0) / 4294967296;
  };
  const mix = (sound: Float32Array, seconds: number, pan: number, gain: number): void => {
    const angle = ((pan + 1) * Math.PI) / 4;
    const start = Math.round(seconds * sampleRate);
    for (let index = 0; index < sound.length && start + index < length; index++) {
      left[start + index] += sound[index]! * Math.cos(angle) * gain;
      right[start + index] += sound[index]! * Math.sin(angle) * gain;
    }
  };
  const kick = (): Float32Array => {
    const sound = new Float32Array(Math.round(0.3 * sampleRate));
    let phase = 0;
    for (let index = 0; index < sound.length; index++) {
      const t = index / sampleRate;
      phase += (2 * Math.PI * (45 + 105 * Math.exp(-t / 0.03))) / sampleRate;
      sound[index] = Math.sin(phase) * Math.exp(-t / 0.11);
    }
    return sound;
  };
  const snare = (): Float32Array => {
    const sound = new Float32Array(Math.round(0.25 * sampleRate));
    for (let index = 0; index < sound.length; index++) {
      const t = index / sampleRate;
      sound[index] = (random() * 2 - 1) * Math.exp(-t / 0.055) * 0.8 + Math.sin(2 * Math.PI * 190 * t) * Math.exp(-t / 0.04) * 0.5;
    }
    return sound;
  };
  const hat = (): Float32Array => {
    const count = Math.round(0.08 * sampleRate);
    const noise = new Float32Array(count);
    const sound = new Float32Array(count);
    for (let index = 0; index < count; index++) noise[index] = (random() * 2 - 1) * Math.exp(-(index / sampleRate) / 0.014);
    // Twice differenced: what is left sits near the top of the spectrum.
    for (let index = 2; index < count; index++) sound[index] = (noise[index]! - 2 * noise[index - 1]! + noise[index - 2]!) / 4;
    return sound;
  };
  const bass = (seconds: number, frequency: number): Float32Array => {
    const sound = new Float32Array(Math.round(seconds * sampleRate));
    for (let index = 0; index < sound.length; index++) {
      const t = index / sampleRate;
      sound[index] = (Math.sin(2 * Math.PI * frequency * t) + 0.15 * Math.sin(4 * Math.PI * frequency * t))
        * Math.min(1, t / 0.005) * Math.min(1, (seconds - t) / 0.03);
    }
    return sound;
  };
  const kicks: number[] = [];
  const snares: number[] = [];
  const hats: number[] = [];
  for (let index = 0; index < 8; index++) {
    const start = index * bar;
    mix(bass(bar * 0.97, [36.71, 36.71, 49, 55][index % 4]!), start, 0, 0.5);
    for (const at of [0, 6, 8, 11]) {
      mix(kick(), start + at * step, 0, 0.85 * (at === 0 ? 1 : 0.6));
      kicks.push(start + at * step);
    }
    for (const at of [4, 12]) {
      mix(snare(), start + at * step, -0.1, 0.45);
      snares.push(start + at * step);
    }
    for (const at of [0, 2, 6, 8, 10, 14]) {
      mix(hat(), start + at * step, -0.5, 0.5);
      hats.push(start + at * step);
    }
  }
  return {channels: [left, right], sampleRate, kicks, snares, hats};
}

describe('detectDrumHits', () => {
  const fixture = beatFixture();
  const hits = detectDrumHits([fixture.left, fixture.right], fixture.sampleRate);

  it('finds every kick, snare and hat of a mix and nothing else', () => {
    const kicks = matchTimes(times(hits, 'kick'), fixture.kicks.map((hit) => hit.seconds));
    const snares = matchTimes(times(hits, 'snare'), fixture.snares.map((hit) => hit.seconds));
    const hats = matchTimes(times(hits, 'hat'), fixture.hats.map((hit) => hit.seconds));
    expect(kicks).toMatchObject({misses: 0, extras: 0});
    expect(snares).toMatchObject({misses: 0, extras: 0});
    expect(hats).toMatchObject({misses: 0, extras: 0});
    // Times are those of the hits, not half a window late.
    for (const match of [kicks, snares, hats]) expect(Math.abs(match.meanOffset)).toBeLessThan(0.008);
  });

  it('returns hits in time order with a strength that follows the velocity', () => {
    for (let index = 1; index < hits.length; index++) expect(hits[index]!.seconds).toBeGreaterThanOrEqual(hits[index - 1]!.seconds);
    for (const hit of hits) {
      expect(hit.strength).toBeGreaterThan(0);
      expect(hit.strength).toBeLessThanOrEqual(1);
    }
    const strengthOf = (seconds: number): number =>
      hits.find((hit) => hit.kind === 'kick' && Math.abs(hit.seconds - seconds) < 0.035)!.strength;
    const accented = fixture.kicks.filter((kick) => kick.velocity === 1).map((kick) => strengthOf(kick.seconds));
    const others = fixture.kicks.filter((kick) => kick.velocity < 1).map((kick) => strengthOf(kick.seconds));
    const mean = (list: number[]): number => list.reduce((sum, value) => sum + value, 0) / list.length;
    expect(mean(others)).toBeLessThan(0.8 * mean(accented));
  });

  it('does not report the swell of a kick tail against the bass as another kick', () => {
    // The tail of each kick beats against the sustained bass about 110 ms on.
    const kicks = times(hits, 'kick');
    for (const kick of fixture.kicks) {
      expect(kicks.some((seconds) => seconds > kick.seconds + 0.06 && seconds < kick.seconds + 0.2
        && !fixture.kicks.some((other) => Math.abs(other.seconds - seconds) < 0.035))).toBe(false);
    }
  });

  it('returns only the kinds asked for', () => {
    const kicksOnly = detectDrumHits([fixture.left, fixture.right], fixture.sampleRate, {kinds: ['kick']});
    expect(kicksOnly.every((hit) => hit.kind === 'kick')).toBe(true);
    expect(kicksOnly.map((hit) => hit.seconds)).toEqual(times(hits, 'kick'));
  });

  it('accepts one channel and another sample rate', () => {
    const other = beatFixture({sampleRate: 48000});
    const mono = new Float32Array(other.left.length);
    for (let index = 0; index < mono.length; index++) mono[index] = (other.left[index]! + other.right[index]!) / 2;
    const found = detectDrumHits(mono, other.sampleRate);
    expect(matchTimes(times(found, 'kick'), other.kicks.map((hit) => hit.seconds))).toMatchObject({misses: 0, extras: 0});
    expect(matchTimes(times(found, 'snare'), other.snares.map((hit) => hit.seconds))).toMatchObject({misses: 0, extras: 0});
    expect(matchTimes(times(found, 'hat'), other.hats.map((hit) => hit.seconds))).toMatchObject({misses: 0, extras: 0});
  });

  it('reports a hit on the first sample of a recording, as a loop cut on its downbeat has', () => {
    // The main part alone, cut exactly on its first kick and hat.
    const start = Math.round((fixture.firstDownbeat + 4 * fixture.barSeconds) * fixture.sampleRate);
    const end = Math.round((fixture.firstDownbeat + 8 * fixture.barSeconds) * fixture.sampleRate);
    const loop = detectDrumHits([fixture.left.subarray(start, end), fixture.right.subarray(start, end)], fixture.sampleRate);
    // The cut is rounded to a sample, so the first hits sit within one of 0.
    const within = (hits: typeof fixture.kicks): number[] =>
      hits.map((hit) => Math.max(0, hit.seconds - start / fixture.sampleRate))
        .filter((seconds, index) => hits[index]!.seconds - start / fixture.sampleRate > -1 / fixture.sampleRate
          && seconds < (end - start) / fixture.sampleRate - 0.05);
    const kicks = within(fixture.kicks);
    const hats = within(fixture.hats);
    // The cut loop does begin on a kick and a hat.
    expect(kicks[0]).toBeLessThan(1e-4);
    expect(hats[0]).toBeLessThan(1e-4);
    expect(matchTimes(times(loop, 'kick'), kicks)).toMatchObject({misses: 0, extras: 0});
    expect(matchTimes(times(loop, 'snare'), within(fixture.snares))).toMatchObject({misses: 0, extras: 0});
    expect(matchTimes(times(loop, 'hat'), hats)).toMatchObject({misses: 0, extras: 0});
    expect(times(loop, 'kick')[0]!).toBeLessThan(0.02);
    expect(times(loop, 'hat')[0]!).toBeLessThan(0.02);
    for (const hit of loop) expect(hit.seconds).toBeGreaterThanOrEqual(0);
  });

  it('reads a whole loop that begins on its downbeat, first hits included', () => {
    const loop = downbeatLoop();
    const found = detectDrumHits(loop.channels, loop.sampleRate);
    expect(matchTimes(times(found, 'kick'), loop.kicks)).toMatchObject({misses: 0, extras: 0});
    expect(matchTimes(times(found, 'snare'), loop.snares)).toMatchObject({misses: 0, extras: 0});
    expect(matchTimes(times(found, 'hat'), loop.hats)).toMatchObject({misses: 0, extras: 0});
    expect(found[0]).toMatchObject({seconds: 0, kind: 'kick'});
    expect(times(found, 'hat')[0]!).toBeLessThan(0.01);
  });

  it('does not read a snare as a kick where the low end swells under it', () => {
    const loop = downbeatLoop();
    const kicks = times(detectDrumHits(loop.channels, loop.sampleRate), 'kick');
    // In the last bar the tail of the kick on step 11 beats against the bass
    // and the band below 100 Hz more than doubles as the snare sounds.
    const lastSnare = loop.snares[loop.snares.length - 1]!;
    expect(kicks.some((seconds) => Math.abs(seconds - lastSnare) < 0.035)).toBe(false);
    for (const snare of loop.snares) expect(kicks.some((seconds) => Math.abs(seconds - snare) < 0.035)).toBe(false);
  });

  it('does not read the cut of a recording that begins inside a sound as a hit', () => {
    const sr = 44100;
    // A held chord cut in mid-cycle: the first sample is a step, nothing is struck.
    const chord = new Float32Array(3 * sr);
    for (const midi of [50, 54, 57, 62]) {
      const partial = sine(midiToHz(midi), 3, sr, 0.2);
      for (let index = 0; index < chord.length; index++) chord[index] += partial[index]!;
    }
    expect(Math.abs(chord[1234]!)).toBeGreaterThan(0.05);
    expect(detectDrumHits(chord.subarray(1234), sr)).toEqual([]);

    // The mix cut inside sustained sound, away from any hit: the same hits as the whole mix has after the cut.
    for (const at of [3.1, 5.37, 14.2]) {
      const from = Math.round(at * fixture.sampleRate);
      const cut = detectDrumHits([fixture.left.subarray(from), fixture.right.subarray(from)], fixture.sampleRate);
      for (const kind of ['kick', 'snare', 'hat'] as const) {
        const expected = times(hits, kind).filter((seconds) => seconds >= at).map((seconds) => seconds - at);
        expect(matchTimes(times(cut, kind), expected)).toMatchObject({misses: 0, extras: 0});
      }
    }
  });

  it('reads an excerpt without its first frames when told it does not begin in silence', () => {
    const start = Math.round((fixture.firstDownbeat + 4 * fixture.barSeconds) * fixture.sampleRate);
    const end = Math.round((fixture.firstDownbeat + 8 * fixture.barSeconds) * fixture.sampleRate);
    const loop = [fixture.left.subarray(start, end), fixture.right.subarray(start, end)];
    const played = detectDrumHits(loop, fixture.sampleRate);
    const excerpt = detectDrumHits(loop, fixture.sampleRate, {fromSilence: false});
    // The kick and the hat on the first sample are the only hits it leaves out.
    expect(excerpt.every((hit) => hit.seconds > 0.05)).toBe(true);
    for (const kind of ['kick', 'snare', 'hat'] as const) {
      const later = times(played, kind).filter((seconds) => seconds > 0.05);
      expect(matchTimes(times(excerpt, kind), later)).toMatchObject({misses: 0, extras: 0});
    }
    expect(played.length - excerpt.length).toBe(2);
  });

  it('reports no hits for silence, for a held chord and for a melody', () => {
    const sr = 44100;
    expect(detectDrumHits(silence(2, sr), sr)).toEqual([]);
    expect(detectDrumHits(new Float32Array(100), sr)).toEqual([]);

    const chord = new Float32Array(3 * sr);
    for (const midi of [50, 54, 57, 62]) {
      const partial = sine(midiToHz(midi), 3, sr, 0.2);
      for (let index = 0; index < chord.length; index++) chord[index] += partial[index]!;
    }
    expect(detectDrumHits(chord, sr)).toEqual([]);

    // Eight held notes with five harmonics each: onsets, but not drum hits.
    const melody = new Float32Array(4 * sr);
    [62, 66, 69, 66, 67, 71, 74, 71].forEach((midi, note) => {
      const start = Math.round(note * 0.5 * sr);
      for (let index = 0; index < 0.45 * sr; index++) {
        const t = index / sr;
        const envelope = Math.min(1, t / 0.01) * Math.min(1, (0.45 - t) / 0.05);
        let value = 0;
        for (let harmonic = 1; harmonic <= 5; harmonic++) value += Math.sin(2 * Math.PI * midiToHz(midi) * harmonic * t) / harmonic;
        melody[start + index] += 0.25 * value * envelope;
      }
    });
    expect(detectDrumHits(melody, sr)).toEqual([]);
  });

  it('rejects a sample rate that is not one', () => {
    expect(() => detectDrumHits(silence(1), 0)).toThrow(RangeError);
  });
});
