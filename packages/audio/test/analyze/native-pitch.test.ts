import {describe, expect, it} from 'vitest';
import {detectPitch, trackPitch} from '../../src/analyze';
import {sine, whiteNoise} from './signals';

function cents(actual: number, expected: number) {
  return Math.abs(1200 * Math.log2(actual / expected));
}

function bass(sr: number, hz: number, length: number) {
  return Float32Array.from({length}, (_, i) => {
    const phase = 2 * Math.PI * hz * i / sr;
    return .2 * Math.sin(phase) + .5 * Math.sin(2 * phase) + .1 * Math.sin(3 * phase);
  });
}

describe('single-frame pitch detection', () => {
  it.each([
    [48000, 4096, 55],
    [44100, 2048, 146.83],
    [16000, 1024, 329.63],
    [96000, 4096, 442.7],
    [48000, 2048, 1760],
    [16000, 2048, 3729.31],
  ])('measures fractional periods at %i Hz in %i samples for a %f Hz tone', (sr, length, hz) => {
    const frame = sine(hz, length / sr, sr);
    const copy = frame.slice();
    const {frequency, clarity} = detectPitch(frame, sr);
    expect(cents(frequency, hz)).toBeLessThan(5);
    expect(clarity).toBeGreaterThan(.95);
    expect(clarity).toBeLessThanOrEqual(1);
    expect(frame).toEqual(copy);
  });

  it.each([0, .08])('finds a weak or missing fundamental under stronger harmonics (amplitude %f)', level => {
    const sr = 24000, hz = 193.7;
    const frame = Float32Array.from({length: 2048}, (_, i) => {
      const phase = 2 * Math.PI * hz * i / sr;
      return level * Math.sin(phase) + .55 * Math.cos(2 * phase) + .23 * Math.sin(3 * phase)
        + .11 * Math.cos(4 * phase + .8);
    });
    const result = detectPitch(frame, sr);
    expect(cents(result.frequency, hz)).toBeLessThan(5);
    expect(result.clarity).toBeGreaterThan(.9);
  });

  it.each([[48000, 880, 20], [16000, 523.25, 8]])(
    'resolves a band-limited saw at %i Hz sample rate, %f Hz and %i partials',
    (sr, hz, partials) => {
      // All harmonics fit below Nyquist. A multiple of the fundamental period
      // lands closer to a whole number of samples, but is still the wrong note.
      const input = Float32Array.from({length: 2048}, (_, i) => {
        const phase = 2 * Math.PI * hz * i / sr;
        let x = 0;
        for (let n = 1; n <= partials; n++) x += Math.sin(n * phase) / n;
        return .35 * x;
      });
      expect(cents(detectPitch(input, sr).frequency, hz)).toBeLessThan(10);
    },
  );

  it('keeps a square wave at its original pitch', () => {
    const sr = 44100, hz = 220;
    const input = Float32Array.from({length: 2048}, (_, i) => (i * hz / sr) % 1 < .5 ? 1 : -1);
    expect(cents(detectPitch(input, sr).frequency, hz)).toBeLessThan(10);
  });

  it.each([[44100, 41.2], [48000, 27.5], [48000, 41.2], [96000, 55]])(
    'recovers a %i Hz recording of a %f Hz bass with a stronger second harmonic in under two periods',
    async (sr, hz) => {
      const size = 2048, input = bass(sr, hz, size * 5);
      const options = {frameSize: size, minFrequency: hz - 1};
      const {times, frequencies} = await trackPitch(input, sr, options);
      expect(times).toHaveLength(17);
      for (const f of frequencies) expect(cents(f, hz)).toBeLessThan(5);
      const frame = input.subarray(0, size);
      expect(cents(detectPitch(frame, sr).frequency, hz)).toBeLessThan(5);
      expect(detectPitch(frame, sr, {minFrequency: 1.5 * hz}).frequency).toBe(0);
    },
  );

  it('does not turn a short central sound with silent edges into a long bass period', () => {
    const frame = new Float32Array(2048);
    frame.set(whiteNoise(128 / 48000, 48000).map(value => value + .15), 960);
    expect(detectPitch(frame, 48000).frequency).toBe(0);
    expect(detectPitch(sine(20, 2048 / 48000, 48000), 48000).frequency).toBe(0);
  });

  it('isolates a quiet AC component under a large DC bias', () => {
    const input = sine(221.5, .08, 24000, .002).map(x => x + .65);
    const {frequency, clarity} = detectPitch(input, 24000);
    expect(cents(frequency, 221.5)).toBeLessThan(5);
    expect(clarity).toBeGreaterThan(.9);
  });

  it('rejects silence, DC, noise and insufficient input without emitting invalid values', () => {
    const frames = [new Float32Array(), Float32Array.of(.5), new Float32Array(2048),
      new Float32Array(2048).fill(-.3), whiteNoise(.25, 16000)];
    for (const frame of frames) {
      const {frequency, clarity} = detectPitch(frame, 16000);
      expect(frequency).toBe(0);
      expect(clarity).toBeGreaterThanOrEqual(0);
      expect(clarity).toBeLessThan(.6);
    }
  });

  it('reads the loudest and the quietest PCM, and past a corrupted sample', async () => {
    const sr = 48000;
    for (const gain of [2 ** 31, 2 ** -23]) { // Unscaled 32-bit samples, and the last bit of 24.
      const samples = sine(440, 6144 / sr, sr, gain);
      samples[2048] = NaN;
      const {frequencies} = await trackPitch(samples, sr, {hopSize: 2048});
      expect(frequencies).toHaveLength(3);
      for (const frequency of frequencies) expect(cents(frequency, 440)).toBeLessThan(5);
    }
  });

  it('rejects out-of-range notes without manufacturing an in-range subharmonic', async () => {
    const sr = 48000, frame = sine(440, 2048 / sr, sr);
    const bounds = {minFrequency: 180, maxFrequency: 260};
    expect(detectPitch(frame, sr, bounds).frequency).toBe(0);
    expect(detectPitch(frame, sr, {minFrequency: 500}).frequency).toBe(0);
    expect(cents(detectPitch(frame, sr, {minFrequency: 438, maxFrequency: 442}).frequency, 440)).toBeLessThan(5);
    const track = await trackPitch(sine(440, .2, sr), sr, bounds);
    expect(track.frequencies.every(f => f === 0)).toBe(true);
  });

  it('keeps an inclusive limit despite sub-cent interpolation error and excludes nearby pitches', async () => {
    const sr = 48000, hz = 55, bounds = {minFrequency: hz, maxFrequency: hz};
    const tone = (cents: number) => sine(hz * 2 ** (cents / 1200), 2048 / sr, sr);
    expect(detectPitch(tone(0), sr, bounds).frequency).toBe(hz);
    for (const offset of [-.5, .5]) expect(detectPitch(tone(offset), sr, bounds).frequency).toBe(0);
    const result = await trackPitch(sine(hz, .2, sr), sr, bounds);
    expect(result.frequencies.every(f => f === hz)).toBe(true);
  });

  it.each([22050, 44100, 48000, 96000])('keeps a steady tone on an inclusive limit over the whole register at %i Hz', sr => {
    for (let hz = 98; hz < 2000; hz *= 2 ** (5 / 12)) {
      const tone = (cents: number, partials: number[]) => partials.map((level, i) => sine((i + 1) * hz * 2 ** (cents / 1200), 2048 / sr, sr, level))
        .reduce((sum, partial) => sum.map((value, i) => value + partial[i]!));
      for (const partials of [[.8], [.4, .2, .1]]) {
        for (const bounds of [{minFrequency: hz}, {maxFrequency: hz}, {minFrequency: hz, maxFrequency: hz}]) {
          expect(detectPitch(tone(0, partials), sr, bounds).frequency, `${hz} ${Object.keys(bounds)}`).toSatisfy((read: number) => cents(read, hz) < 1);
        }
        for (const offset of [-4, 4]) expect(detectPitch(tone(offset, partials), sr, {minFrequency: hz, maxFrequency: hz}).frequency, `${hz} ${offset}`).toBe(0);
      }
    }
  });

  it('keeps the measured clarity when a stricter threshold suppresses the frequency', async () => {
    const sr = 24000;
    const noise = whiteNoise(2048 / sr, sr, .2);
    const frame = sine(315, 2048 / sr, sr, .4).map((x, i) => x + noise[i]);
    const normal = detectPitch(frame, sr);
    expect(cents(normal.frequency, 315)).toBeLessThan(15);
    expect(normal.clarity).toBeGreaterThan(.6);
    expect(normal.clarity).toBeLessThan(.99);
    const strict = {clarityThreshold: .99};
    expect(detectPitch(frame, sr, strict)).toEqual({frequency: 0, clarity: normal.clarity});
    const track = await trackPitch(frame, sr, {...strict, frameSize: 2048});
    expect(track.frequencies[0]).toBe(0);
    expect(track.confidences[0]).toBeCloseTo(normal.clarity, 5);
  });
});

describe('offline fundamental tracking', () => {
  it.each([[48000, 2048], [96000, 4096], [192000, 8192]])(
    'uses %i Hz audio with a default %i-sample window for a low E',
    async (sr, size) => {
      const input = bass(sr, 41.2, 2 * size);
      const {times, frequencies} = await trackPitch(input, sr);
      expect(times).toHaveLength(5);
      expect(times[0]).toBeCloseTo(size / (2 * sr), 7);
      for (const f of frequencies) expect(cents(f, 41.2)).toBeLessThan(5);
    },
  );

  it('covers two cycles at a requested low frequency and caps automatic windows at the Kernel limit', async () => {
    const sr = 96000, input = bass(sr, 20, 32768);
    const result = await trackPitch(input, sr, {minFrequency: 19, hopSize: 1024});
    expect(result.times).toHaveLength(17);
    expect(result.times[0]).toBeCloseTo(8192 / sr, 7);
    for (const f of result.frequencies) expect(cents(f, 20)).toBeLessThan(5);
    const capped = await trackPitch(input, sr, {minFrequency: 1});
    expect(capped.times).toEqual(Float32Array.of(16384 / sr));
    expect(cents(capped.frequencies[0], 20)).toBeLessThan(5);
  });

  it('tracks a low string in a long window without mistaking its DC bias for a period', async () => {
    const sr = 96000, frameSize = 32768, hz = 41.2;
    const input = sine(hz, .5, sr, .08).map(x => x + .5);
    const result = await trackPitch(input, sr, {frameSize, minFrequency: 30, maxFrequency: 90});
    expect(result.frequencies).toHaveLength(2);
    for (const found of result.frequencies) expect(cents(found, hz)).toBeLessThan(5);
  });

  it('follows a linear glide in frame-centre time with no octave jumps', async () => {
    const sr = 24000, frameSize = 1024, hopSize = 197;
    // Integrate the expected instantaneous frequency to get oscillator phase.
    const hz = (seconds: number) => 180 + 240 * seconds;
    const input = Float32Array.from({length: sr}, (_, i) => {
      const t = i / sr;
      return Math.sin(2 * Math.PI * (180 * t + 120 * t * t));
    });
    const {times, frequencies, confidences} = await trackPitch(input, sr, {frameSize, hopSize});
    const count = 1 + Math.floor((input.length - frameSize) / hopSize);
    for (const values of [times, frequencies, confidences]) {
      expect(values).toBeInstanceOf(Float32Array);
      expect(values).toHaveLength(count);
    }
    for (let i = 0; i < count; i++) {
      const centre = (i * hopSize + frameSize / 2) / sr;
      expect(times[i]).toBeCloseTo(centre, 6);
      expect(cents(frequencies[i], hz(centre))).toBeLessThan(30);
      expect(confidences[i]).toBeGreaterThanOrEqual(.6);
      expect(confidences[i]).toBeLessThanOrEqual(1);
    }
  });

  it('uses history to resolve an ambiguous octave until a rest clears the previous pitch', async () => {
    const sr = 48000, size = 2048;
    const high = sine(440, size / sr, sr);
    const ambiguous = sine(220, size / sr, sr, .05).map((x, i) => x + high[i]);
    const channel = new Float32Array(4 * size);
    channel.set(high);
    channel.set(ambiguous, size);
    channel.set(ambiguous, 3 * size);
    const {frequencies} = await trackPitch(channel, sr, {frameSize: size, hopSize: size});
    expect(Array.from(frequencies, Math.round)).toEqual([440, 440, 0, 220]);
    expect(detectPitch(ambiguous, sr).frequency).toBeCloseTo(220, 0);
  });

  it('releases into rests and reacquires repeated notes and deliberate octaves', async () => {
    const sr = 16000, frameSize = 1024, segment = 4096;
    const notes = [196, 0, 196, 392, 196];
    const input = new Float32Array(segment * notes.length);
    for (const [index, hz] of notes.entries()) input.set(sine(hz, segment / sr, sr), index * segment);
    const {frequencies, confidences} = await trackPitch(input, sr, {frameSize, hopSize: frameSize});
    expect(frequencies).toHaveLength(notes.length * 4);
    // Sample the interior of each note, away from any transition.
    for (const [index, hz] of notes.entries()) {
      const i = 4 * index + 2;
      if (hz) expect(cents(frequencies[i], hz)).toBeLessThan(5);
      else {
        expect(frequencies[i]).toBe(0);
        expect(confidences[i]).toBe(0);
      }
    }
  });

  it('preserves the short-input frame, default hop and legacy engine selector', async () => {
    const sr = 16000;
    const empty = await trackPitch(new Float32Array(), sr);
    expect(empty.frequencies).toEqual(Float32Array.of(0));
    expect(empty.confidences).toEqual(Float32Array.of(0));
    expect(empty.times).toEqual(Float32Array.of(512 / sr));
    const brief = sine(220, 200 / sr, sr);
    const shortTrack = await trackPitch(brief, sr);
    expect(shortTrack.frequencies[0]).toBeCloseTo(detectPitch(brief, sr).frequency, 2);
    expect(shortTrack.confidences[0]).toBeCloseTo(1, 3);
    const samples = sine(237.6, 1536 / sr, sr);
    const normal = await trackPitch(samples, sr);
    expect(normal.times).toEqual(Float32Array.of(512 / sr, 768 / sr, 1024 / sr));
    expect(await trackPitch(samples, sr, {engine: 'native'})).toEqual(normal);
    expect(await trackPitch(samples, sr, {engine: 'pitchy'})).toEqual(normal);
  });

  it('follows a fast melody at 8 kHz as at 48 kHz', async () => {
    const melody = [440, 523.25, 587.33, 659.26, 783.99, 659.26, 587.33, 523.25];
    for (const sr of [8000, 48000]) {
      let phase = 0;
      const line = Float32Array.from({length: .8 * sr}, (_, i) => .5 * Math.sin(phase += 2 * Math.PI * melody[Math.min(7, Math.floor(i / sr / .1))]! / sr));
      const {times, frequencies} = await trackPitch(line, sr);
      melody.forEach((hz, note) => {
        const middle = times.findIndex(time => time >= note * .1 + .04);
        expect(cents(frequencies[middle], hz), `${sr} Hz, note ${note}`).toBeLessThan(10);
      });
    }
  });

  it('rejects invalid sample rates, frame dimensions and detection bounds', async () => {
    const frame = new Float32Array(2048);
    for (const sampleRate of [0, -1, NaN, Infinity]) {
      expect(() => detectPitch(frame, sampleRate)).toThrow(RangeError);
      await expect(trackPitch(frame, sampleRate)).rejects.toThrow(RangeError);
    }
    for (const options of [
      {minFrequency: 0}, {maxFrequency: Infinity}, {minFrequency: 400, maxFrequency: 200},
      {clarityThreshold: -.1}, {clarityThreshold: 1.01}, {clarityThreshold: NaN},
    ]) {
      expect(() => detectPitch(frame, 24000, options)).toThrow(RangeError);
      await expect(trackPitch(frame, 24000, options)).rejects.toThrow(RangeError);
    }
    expect(() => detectPitch(frame, 24000, {minFrequency: 400, maxFrequency: 200})).toThrow('Pitch minFrequency must not be above maxFrequency.');
    expect(() => detectPitch(new Float32Array(32769), 24000)).toThrow(RangeError);
    for (const options of [{frameSize: 1}, {frameSize: 32769}, {frameSize: 2.25}, {hopSize: 0}, {hopSize: NaN}]) {
      await expect(trackPitch(frame, 24000, options)).rejects.toThrow(RangeError);
    }
  });
});
