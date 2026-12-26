import {describe, expect, it} from 'vitest';
import {computeChromagram, detectAudioKey, keyFromChroma} from '../../src/analyze/core/key';
import {analyzeAudioClip} from '../../src/analyze/core/analyze-clip';
import {createAudioClip} from '../../src/core';
import {detectAudioChords} from '../../src/analyze/core/chords';
import {beatFixture} from './beat-fixture';
import {cMajorArpeggio, darkNoise, midiToHz, silence, sine, struckChords, whiteNoise} from './signals';

describe('detectAudioKey', () => {
  it('identifies C major from a C-major arpeggio', () => {
    const sr = 22050;
    const channel = cMajorArpeggio(2, sr);
    const result = detectAudioKey([channel], sr, {fftSize: 4096, hopSize: 2048});
    expect(result.mode).toBe('major');
    expect(result.tonic).toBe('C');
    expect(result.confidence).toBeGreaterThan(0);
  });

  it('keyFromChroma scores a clean C-major chroma as C major', () => {
    // Emphasize C, E, G (the tonic triad) over the rest.
    const chroma = new Float64Array(12);
    chroma[0] = 10; // C
    chroma[4] = 8; // E
    chroma[7] = 9; // G
    chroma[2] = 3; // D
    chroma[5] = 3; // F
    chroma[9] = 3; // A
    chroma[11] = 3; // B
    const result = keyFromChroma(chroma);
    expect(result.tonic).toBe('C');
    expect(result.mode).toBe('major');
    // 24 candidates ranked best-first.
    expect(result.scores?.length).toBe(24);
  });

  it('puts a low partial in its own pitch class, not in the classes around it', () => {
    // A2 = 110 Hz: at this window a bin is 10.8 Hz wide and a semitone 6.5 Hz,
    // so the main lobe of the partial covers G2 to B2.
    const sr = 44100;
    const chroma = computeChromagram([sine(110, 2, sr, 0.5)], sr);
    const total = Array.from(chroma).reduce((sum, value) => sum + value, 0);
    expect(chroma[9] / total).toBeGreaterThan(0.9);
  });

  it('finds the key of a mix with drums, bass and chords, well clear of the runner-up', () => {
    const fixture = beatFixture(); // D major, I–I–IV–V
    const result = detectAudioKey([fixture.left, fixture.right], fixture.sampleRate);
    expect(result).toMatchObject({tonic: 'D', mode: 'major'});
    expect(result.confidence).toBeGreaterThan(0.4);
  });

  it('returns the 24 ranked candidates best-first', () => {
    const sr = 22050;
    const result = detectAudioKey([cMajorArpeggio(1.5, sr)], sr);
    const scores = result.scores ?? [];
    expect(scores.length).toBe(24);
    for (let i = 1; i < scores.length; i++) {
      expect(scores[i - 1].score).toBeGreaterThanOrEqual(scores[i].score);
    }
  });

  const session = {fftSize: 2048, hopSize: 512}; // Shorter than the window of the key.

  it.each<[string, (seconds: number, rate: number, seed: number) => Float32Array]>([
    ['white noise', (seconds, rate, seed) => whiteNoise(seconds, rate, 0.5, seed)],
    ['dark noise', (seconds, rate, seed) => darkNoise(seconds, rate, 0.5, seed)],
    ['near silence', (seconds, rate, seed) => whiteNoise(seconds, rate, 1e-5, seed)],
    ['the last bit of 16', (seconds, rate, seed) => whiteNoise(seconds, rate, 1, seed).map(value => Math.round(value) / 32768)],
  ])('finds no key in %s, however its peaks lean', (_name, noise) => {
    for (const [seconds, rate] of [[0.1, 44100], [2, 48000], [2, 8000]] as const) {
      const [left, right] = [noise(seconds, rate, 1), noise(seconds, rate, 2)];
      for (const options of [{}, session]) {
        const found = [detectAudioKey([left], rate, options), detectAudioKey([left, right], rate, options)];
        expect(found.map(key => key.confidence), `${seconds} s at ${rate} Hz`).toEqual([0, 0]);
      }
    }
  });

  it('finds the key of music under noise that carries more power', () => {
    // A major: I IV V I.
    const music = struckChords([[45, 57, 61, 64], [50, 57, 62, 66], [52, 56, 59, 64], [45, 57, 61, 64]], 3);
    const hiss = whiteNoise(3, 44100, 0.35, 3);
    const power = (pcm: Float32Array) => pcm.reduce((sum, value) => sum + value * value, 0);
    expect(power(hiss)).toBeGreaterThan(power(music));
    for (const options of [{}, session]) {
      for (const pcm of [music, music.map((value, i) => value + hiss[i]!), music.subarray(0, 4410)]) {
        const key = detectAudioKey([pcm], 44100, options);
        expect(key).toMatchObject({tonic: 'A', mode: 'major'});
        expect(key.confidence).toBeGreaterThan(0.2);
      }
    }
  });

  it('takes no side between major and minor for a lone tone', () => {
    for (const hz of [110, 261.63, 440]) {
      const {scores, confidence} = detectAudioKey([sine(hz, 1, 22050, 0.5)], 22050);
      expect(scores![0]!.tonic).toBe(scores![1]!.tonic);
      expect(confidence).toBeLessThan(1e-6);
    }
  });

  it('finds every key when the overtones are strong', () => {
    // I IV V I on a bright sound. Compared with bare notes, the third partial
    // of each root and of each third reads as a note of another key.
    const sr = 11025;
    const bright = (chords: number[][]) => Float32Array.from({length: 4 * sr}, (_, i) => {
      const at = i % sr / sr, chord = chords[Math.floor(i / sr)]!;
      let sum = 0;
      for (const midi of chord) for (let k = 1; k <= 10; k++) sum += k ** -.5 * Math.sin(2 * Math.PI * midiToHz(midi) * k * at);
      return .03 * sum * Math.exp(-3 * at);
    });
    const names = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
    const major = [[48, 60, 64, 67], [53, 60, 65, 69], [43, 59, 62, 67], [48, 60, 64, 67]];
    const minor = [[45, 57, 60, 64], [50, 57, 62, 65], [40, 56, 59, 64], [45, 57, 60, 64]];
    for (let up = 0; up < 12; up += 1) {
      const read = (chords: number[][]) => detectAudioKey([bright(chords.map(chord => chord.map(midi => midi + up)))], sr);
      expect(read(major)).toMatchObject({tonic: names[up], mode: 'major'});
      expect(read(minor)).toMatchObject({tonic: names[(up + 9) % 12], mode: 'minor'});
    }
  });

  it('reads a minor key in minor, whatever the partials of its sound', () => {
    // A minor key shares its notes with a major one, and its chords decide.
    const sr = 11025, length = 5512;
    const names = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
    const partials = {pure: [1], soft: [1, .3, .1], odd: [1, 0, 1 / 3, 0, 1 / 5, 0, 1 / 7], full: [1, .5, .33, .25, .2, .17]};
    const phrases = {
      'i VI VII i': [[45, 57, 60, 64], [41, 57, 60, 65], [43, 55, 59, 62], [45, 57, 60, 64]],
      'i VII VI V i': [[45, 57, 60, 64], [43, 55, 59, 62], [41, 57, 60, 65], [40, 56, 59, 64], [45, 57, 60, 64]],
    };
    for (const [sound, levels] of Object.entries(partials)) {
      for (const [phrase, chords] of Object.entries(phrases)) {
        for (let up = 0; up < 12; up += 5) {
          const pcm = Float32Array.from({length: chords.length * length}, (_, i) => {
            const at = i % length / sr;
            let sum = 0;
            for (const midi of chords[Math.floor(i / length)]!) {
              levels.forEach((level, k) => { sum += level * Math.sin(2 * Math.PI * midiToHz(midi + up) * (k + 1) * at); });
            }
            return .1 * sum * Math.exp(-2 * at);
          });
          const {tonic, mode} = detectAudioKey([pcm], sr);
          expect(`${sound}, ${phrase}: ${tonic} ${mode}`).toBe(`${sound}, ${phrase}: ${names[(up + 9) % 12]} minor`);
        }
      }
    }
  });

  it('reads a low register at 96 kHz as at 48 kHz, also in an analysis of several tasks', async () => {
    // A minor below middle C: 2048 samples at 96 kHz hold 21 ms, in which neighbouring notes are one peak.
    const chords = [[33, 45, 48, 52], [38, 41, 45, 50], [40, 44, 47, 52], [33, 45, 48, 52]];
    for (const rate of [48000, 96000]) {
      const pcm = struckChords(chords, 4, rate);
      const {key} = await analyzeAudioClip(createAudioClip({sampleRate: rate, channelData: [pcm]}), {tasks: ['key']});
      expect(key).toMatchObject({tonic: 'A', mode: 'minor'});
      expect(detectAudioKey([pcm], rate).confidence).toBe(key!.confidence);
    }
  });

  it.each([[44100, 0.3], [96000, 0.5], [192000, -0.1]])('finds no key and no chord in a constant sample at %i Hz', (rate, level) => {
    // Nothing but the rounding of the transform lies outside its first bins.
    const pcm = new Float32Array(rate * 2).fill(level);
    expect(detectAudioKey([pcm], rate).confidence).toBe(0);
    expect(detectAudioChords(pcm, rate)).toEqual([]);
  });

  it('does not crash on silence and returns zero confidence', () => {
    const result = detectAudioKey([silence(0.5, 22050)], 22050);
    expect(result.confidence).toBe(0);
    expect(['major', 'minor']).toContain(result.mode);
  });
});
