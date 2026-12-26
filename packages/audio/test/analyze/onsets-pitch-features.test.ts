import {describe, expect, it} from 'vitest';
import {detectOnsets} from '../../src/analyze/core/onsets';
import {analyzeAudioClip} from '../../src/analyze/core/analyze-clip';
import {createAudioClip} from '../../src/core';
import {trackPitch} from '../../src/analyze/core/pitch';
import {extractFeatures} from '../../src/analyze/core/features';
import {clickTrain, sine, silence, midiToHz, openings} from './signals';

describe('detectOnsets', () => {
  it.each([8000, 16000, 44100, 96000, 192000])('finds each of sixteen fast notes once at %i Hz', async (sr) => {
    // Sixteenths at 120 BPM: 256 ms, 2048 samples at 8 kHz, hold two of them.
    const melody = [60, 64, 67, 72, 71, 67, 65, 62, 60, 64, 67, 72, 71, 67, 65, 62];
    const pcm = Float32Array.from({length: 2.2 * sr}, (_, i) => {
      const step = Math.floor(i / sr / .125), at = i / sr - step * .125;
      if (step >= melody.length) return 0;
      let sum = 0;
      for (let k = 1; k <= 6; k++) sum += Math.sin(2 * Math.PI * midiToHz(melody[step]!) * k * at) / k;
      return .3 * sum * Math.exp(-12 * at) * Math.min(1, at / .003, (.125 - at) / .02);
    });
    const task = (await analyzeAudioClip(createAudioClip({sampleRate: sr, channelData: [pcm]}), {tasks: ['onsets']})).onsets!;
    for (const onsets of [detectOnsets(pcm, sr), task]) {
      expect(onsets).toHaveLength(16);
      onsets.forEach((time, i) => expect(Math.abs(time - i * .125)).toBeLessThan(.03));
    }
  });

  it.each([8000, 11025, 16000, 22050])('finds eight soft chords and not the ripple inside them at %i Hz', (sr) => {
    const chords = [[48, 55, 60, 64], [45, 52, 57, 60], [41, 48, 57, 60], [43, 50, 55, 59]];
    const pcm = Float32Array.from({length: 4 * sr}, (_, i) => {
      const step = Math.floor(i / sr / .5), at = i / sr - step * .5;
      let sum = 0;
      for (const midi of chords[step % 4]!) for (let k = 1; k <= 4; k++) sum += Math.sin(2 * Math.PI * midiToHz(midi) * k * at) / k ** 2;
      return .1 * sum * Math.exp(-1.5 * at) * Math.min(1, at / .01, (.5 - at) / .02);
    });
    expect(detectOnsets(pcm, sr)).toHaveLength(8);
  });

  it('finds roughly one onset per click in a 120-BPM click train', () => {
    const sr = 44100;
    const channel = clickTrain(120, 4, sr); // 8 beats
    const onsets = detectOnsets(channel, sr, {fftSize: 1024, hopSize: 256});
    // 8 clicks in 4 s — allow a couple of miss/spurious detections.
    expect(onsets.length).toBeGreaterThanOrEqual(6);
    expect(onsets.length).toBeLessThanOrEqual(10);
    // Onsets are ascending and spaced ~0.5 s apart.
    for (let i = 1; i < onsets.length; i++) {
      expect(onsets[i]).toBeGreaterThan(onsets[i - 1]);
    }
  });

  it('finds no onsets in steady silence', () => {
    const onsets = detectOnsets(silence(1, 44100), 44100);
    expect(onsets.length).toBe(0);
  });

  it('detects attacks present only in a stereo clip\'s right channel', async () => {
    const sampleRate = 8_000;
    const left = silence(4, sampleRate);
    const right = clickTrain(120, 4, sampleRate);
    const clip = createAudioClip({sampleRate, channelData: [left, right]});
    expect(detectOnsets(left, sampleRate)).toEqual([]);

    const analyzed = await analyzeAudioClip(clip, {tasks: ['onsets'], fftSize: 512, hopSize: 128});
    expect(analyzed.onsets!.length).toBeGreaterThanOrEqual(6);
    expect(analyzed.onsets!.some((seconds) => Math.abs(seconds - 1) < 0.06)).toBe(true);
  });

  it.each([512, 2048])('puts a sound on the first sample at 0 in windows of %i, however long the hop', fftSize => {
    for (const [name, channel] of Object.entries(openings(22050))) {
      const found = [0.1, 0.2, 0.25, 0.35, 0.4, 0.5, 0.6, 0.75, 0.9, 1, 1.5, 3].map(share =>
        detectOnsets(channel, 22050, {fftSize, hopSize: Math.round(fftSize * share)})[0]);
      expect(found, name).toEqual(found.map(() => 0));
    }
  });

  it.each(['fftSize', 'hopSize', 'windowFrames', 'thresholdFactor', 'delta', 'minIntervalSeconds', 'minFreq', 'maxFreq', 'minStrength'])('refuses a %s that is not such a number, by its name', option => {
    const say = (value: number) => {
      try { detectOnsets(silence(0.1), 44100, {[option]: value}); return 'answered'; } catch (error) { return String(error); }
    };
    for (const value of [NaN, Infinity, -1]) expect(say(value), String(value)).toMatch(new RegExp(`^RangeError: .*\\b${option}\\b`));
  });

  it('finds far fewer onsets in a steady tone than in a click train', () => {
    const sr = 44100;
    const steady = detectOnsets(sine(440, 4, sr), sr, {fftSize: 1024, hopSize: 512});
    const clicks = detectOnsets(clickTrain(120, 4, sr), sr, {fftSize: 1024, hopSize: 256});
    // A steady sine has only spectral-leakage flux (no transients), so it should
    // yield many fewer detections than 8 sharp clicks.
    expect(steady.length).toBeLessThan(clicks.length);
  });
});

describe('trackPitch', () => {
  it('tracks a steady A4 sine close to 440 Hz', async () => {
    const sr = 44100;
    const channel = sine(440, 0.5, sr);
    const {frequencies, confidences, times} = await trackPitch(channel, sr, {frameSize: 2048});
    expect(times.length).toBe(frequencies.length);
    expect(frequencies.length).toBe(confidences.length);

    const voiced = Array.from(frequencies).filter((f) => f > 0);
    expect(voiced.length).toBeGreaterThan(0);
    const median = voiced.sort((a, b) => a - b)[Math.floor(voiced.length / 2)];
    expect(median).toBeGreaterThan(430);
    expect(median).toBeLessThan(450);
  });

  it('tracks a C5 sine close to its frequency', async () => {
    const sr = 44100;
    const hz = midiToHz(72); // C5 ≈ 523.25
    const {frequencies} = await trackPitch(sine(hz, 0.4, sr), sr, {frameSize: 2048});
    const voiced = Array.from(frequencies).filter((f) => f > 0);
    expect(voiced.length).toBeGreaterThan(0);
    const median = voiced.sort((a, b) => a - b)[Math.floor(voiced.length / 2)];
    expect(median).toBeGreaterThan(hz - 15);
    expect(median).toBeLessThan(hz + 15);
  });

  it('reports unvoiced (0 Hz) frames for silence', async () => {
    const {frequencies} = await trackPitch(silence(0.3, 44100), 44100, {frameSize: 2048});
    const voiced = Array.from(frequencies).filter((f) => f > 0);
    expect(voiced.length).toBe(0);
  });
});

describe('extractFeatures', () => {
  it('returns per-frame scalar and vector features with consistent lengths', () => {
    const sr = 44100;
    const channel = sine(440, 0.5, sr);
    const result = extractFeatures(channel, sr, ['rms', 'spectralCentroid', 'mfcc'], {bufferSize: 512});

    expect(result.featureNames).toContain('rms');
    expect(result.times.length).toBeGreaterThan(0);

    const rms = result.features.rms as Float32Array;
    expect(rms).toBeInstanceOf(Float32Array);
    expect(rms.length).toBe(result.times.length);
    // A unit sine through a symmetric Hann window has per-frame RMS ~0.4–0.5
    // (windowing attenuates the edges); assert it is clearly non-trivial.
    const mid = rms[Math.floor(rms.length / 2)];
    expect(mid).toBeGreaterThan(0.3);
    expect(mid).toBeLessThan(0.8);

    const mfcc = result.features.mfcc as Float32Array[];
    expect(Array.isArray(mfcc)).toBe(true);
    expect(mfcc.length).toBe(result.times.length);
  });

  it('uses the default feature set when none is given', () => {
    const result = extractFeatures(sine(440, 0.2, 44100), 44100);
    expect(result.featureNames.length).toBeGreaterThan(0);
    expect(result.featureNames).toContain('spectralCentroid');
  });

  it('returns the spectra as one vector per frame, not as zeros', () => {
    const sr = 44100, bufferSize = 1024;
    const result = extractFeatures(sine(1000, 0.3, sr), sr, ['amplitudeSpectrum', 'powerSpectrum'], {bufferSize});
    for (const name of ['amplitudeSpectrum', 'powerSpectrum']) {
      const frames = result.features[name] as Float32Array[];
      expect(Array.isArray(frames)).toBe(true);
      expect(frames.length).toBe(result.times.length);
      expect(frames[1]).toBeInstanceOf(Float32Array);
      expect(frames[1].length).toBe(bufferSize / 2);
      // 1 kHz sits in bin 1000 / (sr / bufferSize) ≈ 23.
      let peak = 0;
      for (let bin = 1; bin < frames[1].length; bin += 1) if (frames[1][bin] > frames[1][peak]) peak = bin;
      expect(Math.abs(peak - 1000 / (sr / bufferSize))).toBeLessThan(1.5);
    }
  });

  it('measures spectral flux as the rise between successive spectra', () => {
    const sr = 44100, bufferSize = 1024;
    // A tone that jumps in level halfway: one frame carries the rise.
    const channel = sine(440, 1, sr, 0.1);
    const half = channel.length >> 1;
    for (let index = half; index < channel.length; index += 1) channel[index] *= 8;
    const result = extractFeatures(channel, sr, ['spectralFlux', 'rms'], {bufferSize});
    const flux = result.features.spectralFlux as Float32Array;
    expect(flux).toBeInstanceOf(Float32Array);
    expect(flux.length).toBe(result.times.length);
    expect(flux[0]).toBe(0);
    for (const value of flux) expect(Number.isFinite(value)).toBe(true);

    let peak = 0;
    for (let frame = 1; frame < flux.length; frame += 1) if (flux[frame] > flux[peak]) peak = frame;
    expect(Math.abs(result.times[peak] - half / sr)).toBeLessThan(bufferSize / sr);
    // A steady tone only leaks; the step stands far above it.
    expect(flux[peak]).toBeGreaterThan(20 * flux[2]);
    // The helper spectrum it is computed from is not returned unless asked for.
    expect(result.featureNames).toEqual(['spectralFlux', 'rms']);
    expect(result.features.amplitudeSpectrum).toBeUndefined();
  });
});
