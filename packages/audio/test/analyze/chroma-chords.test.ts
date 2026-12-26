import {describe, expect, it} from 'vitest';
import {BeatGrid} from '../../src/core';
import {chordFromChroma, detectAudioChords, type ChordQuality} from '../../src/analyze/core/chords';
import {chromaFromSpectrum, computeChromaFrames} from '../../src/analyze/core/chroma';
import {computeChromagram} from '../../src/analyze/core/key';
import {createFftJsBackend} from '../../src/analyze/core/spectrogram';
import {beatFixture} from './beat-fixture';
import {cMajorArpeggio, darkNoise, midiToHz, silence, sine, struckChords, whiteNoise} from './signals';

const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const strongest = (chroma: ArrayLike<number>, offset = 0): number => {
  let best = 0;
  for (let pitchClass = 1; pitchClass < 12; pitchClass++) if (chroma[offset + pitchClass]! > chroma[offset + best]!) best = pitchClass;
  return best;
};

/** Hann-windowed magnitude spectrum, Nyquist bin included (fftSize / 2 + 1 values). */
function spectrumOf(signal: Float32Array, fftSize: number): Float32Array {
  const frame = new Float32Array(fftSize);
  for (let index = 0; index < fftSize; index++) frame[index] = signal[index]! * (0.5 - 0.5 * Math.cos((2 * Math.PI * index) / (fftSize - 1)));
  return Float32Array.from(createFftJsBackend(fftSize).forward(frame));
}

describe('chromaFromSpectrum', () => {
  const sr = 44100;

  it('puts each partial in its own pitch class, also in the low register', () => {
    for (const midi of [45, 50, 57, 62, 69, 76]) { // A2 D3 A3 D4 A4 E5
      const chroma = chromaFromSpectrum(spectrumOf(sine(midiToHz(midi), 0.3, sr, 0.5), 8192), sr);
      const pitchClass = midi % 12;
      expect(strongest(chroma)).toBe(pitchClass);
      // The peak carries the class; its neighbours hold a small share of it.
      const total = Array.from(chroma).reduce((sum, value) => sum + value, 0);
      expect(chroma[pitchClass]! / total).toBeGreaterThan(0.9);
    }
  });

  it('reads a frame in decibels and a frame without its Nyquist bin the same way', () => {
    const spectrum = spectrumOf(sine(midiToHz(64), 0.3, sr, 0.5), 4096); // E4, 2049 values
    const linear = chromaFromSpectrum(spectrum, sr);
    const decibels = Float32Array.from(spectrum, (value) => (value > 0 ? 20 * Math.log10(value) : -Infinity));
    const fromDecibels = chromaFromSpectrum(decibels, sr, {decibels: true});
    expect(strongest(fromDecibels)).toBe(4);
    for (let pitchClass = 0; pitchClass < 12; pitchClass++) expect(fromDecibels[pitchClass]).toBeCloseTo(linear[pitchClass]!, 2);
    // An analyser's frame has fftSize / 2 bins.
    expect(strongest(chromaFromSpectrum(spectrum.subarray(0, 2048), sr))).toBe(4);
  });

  it('honours the frequency range and rejects a bad one', () => {
    const spectrum = spectrumOf(sine(midiToHz(45), 0.3, sr, 0.5), 8192); // A2 = 110 Hz
    const inRange = chromaFromSpectrum(spectrum, sr, {minFreq: 60, maxFreq: 200})[9]!;
    expect(inRange).toBeGreaterThan(0);
    // Out of range only the window's side lobes are left.
    expect(chromaFromSpectrum(spectrum, sr, {minFreq: 200})[9]!).toBeLessThan(1e-3 * inRange);
    expect(Array.from(chromaFromSpectrum(new Float32Array(2), sr))).toEqual(new Array(12).fill(0));
    expect(() => chromaFromSpectrum(spectrum, sr, {minFreq: 500, maxFreq: 100})).toThrow(RangeError);
    expect(() => chromaFromSpectrum(spectrum, 0)).toThrow(RangeError);
  });
});

describe('the range of a chroma', () => {
  const sum = (chroma: ArrayLike<number>): number => Array.from(chroma).reduce((total, value) => total + value, 0);

  it.each([[22050, 2048], [44100, 2048], [44100, 4096], [48000, 2048], [48000, 8192]])(
    'takes in the whole note on either limit and not the next, at %i Hz in windows of %i', (sr, fftSize) => {
      for (const midi of [33, 40, 45, 57, 69, 81]) { // A1 E2 A2 A3 A4 A5
        const tone = sine(midiToHz(midi), 0.5, sr, 0.5), limit = midiToHz(midi);
        const readers: [string, (minFreq: number, maxFreq: number) => ArrayLike<number>][] = [
          ['computeChromagram', (minFreq, maxFreq) => computeChromagram([tone], sr, {fftSize, minFreq, maxFreq})],
          ['computeChromaFrames', (minFreq, maxFreq) => computeChromaFrames(tone, sr, {fftSize, minFreq, maxFreq}).chroma.slice(0, 12)],
          ['chromaFromSpectrum', (minFreq, maxFreq) => chromaFromSpectrum(spectrumOf(tone, fftSize), sr, {minFreq, maxFreq})],
        ];
        for (const [name, read] of readers) {
          const label = `${name}, ${midi}`, whole = sum(read(limit / 2, limit * 2));
          for (const chroma of [read(limit, limit * 4), read(limit / 4, limit)]) {
            expect(sum(chroma), label).toBeGreaterThan(0.95 * whole);
            expect(chroma[midi % 12]! / sum(chroma), label).toBeGreaterThan(0.95);
          }
          for (const chroma of [read(midiToHz(midi + 1), limit * 4), read(limit / 4, midiToHz(midi - 1))]) {
            expect(sum(chroma), label).toBeLessThan(0.05 * whole);
          }
        }
      }
    });

  it('starts at E2 for the notes and chords of a moment, and under the notes of a bass for a key', () => {
    for (const sr of [44100, 48000]) {
      const note = (midi: number) => sine(midiToHz(midi), 1, sr, 0.5);
      const frames = (midi: number) => computeChromaFrames(note(midi), sr).chroma.slice(0, 12);
      expect(frames(40)[4]! / sum(frames(40))).toBeGreaterThan(0.95);
      expect(sum(frames(39))).toBeLessThan(0.05 * sum(frames(40)));
      for (let midi = 24; midi < 40; midi++) { // C1 to D#2, each as strong as the next
        const chroma = computeChromagram([note(midi)], sr);
        expect(chroma[midi % 12]! / sum(chroma), `${midi}`).toBeGreaterThan(0.95);
      }
    }
  });
});

describe('computeChromaFrames', () => {
  it('follows an arpeggio note by note', () => {
    const sr = 44100;
    const {times, chroma, frames} = computeChromaFrames(cMajorArpeggio(4, sr), sr, {fftSize: 4096, hopSize: 2048});
    expect(frames).toBe(times.length);
    expect(chroma.length).toBe(frames * 12);
    const classAt = (seconds: number): number => {
      let frame = 0;
      for (let index = 1; index < frames; index++) if (Math.abs(times[index]! - seconds) < Math.abs(times[frame]! - seconds)) frame = index;
      return strongest(chroma, frame * 12);
    };
    expect([classAt(0.5), classAt(1.5), classAt(2.5), classAt(3.5)].map((pitchClass) => NAMES[pitchClass])).toEqual(['C', 'E', 'G', 'C']);
  });

  it('mixes channels, returns no frame for no signal and one for a short one', () => {
    const sr = 22050;
    const left = sine(midiToHz(57), 1, sr, 0.5);
    const stereo = computeChromaFrames([left, silence(1, sr)], sr);
    expect(strongest(stereo.chroma, 12 * (stereo.frames >> 1))).toBe(9);
    expect(computeChromaFrames(new Float32Array(0), sr).frames).toBe(0);
    expect(computeChromaFrames(sine(440, 0.01, sr), sr).frames).toBe(1);
    expect(() => computeChromaFrames(left, sr, {minFreq: -1})).toThrow(RangeError);
  });
});

describe('chordFromChroma', () => {
  it('names a triad by its notes, not by their overtones, whichever note is loudest', () => {
    for (const [quality, third] of [['major', 4], ['minor', 3]] as const) {
      for (let mix = 0; mix < 27; mix++) {
        const loud = [1 + mix % 3, 1 + Math.floor(mix / 3) % 3, 1 + Math.floor(mix / 9)];
        const chroma = new Float64Array(12);
        [0, third, 7].forEach((note, i) => [0, 12, 19, 24, 28, 31].forEach((above, k) => {
          chroma[(note + above) % 12]! += loud[i]! * .7 ** k;
        }));
        expect(chordFromChroma(chroma), `${quality} ${loud}`).toMatchObject({root: 'C', quality});
      }
    }
  });

  const chromaOf = (root: number, intervals: readonly number[]): Float32Array => {
    const chroma = new Float32Array(12).fill(0.05);
    for (const interval of intervals) chroma[(root + interval) % 12] = 1;
    return chroma;
  };

  it('names every major and minor triad', () => {
    for (let root = 0; root < 12; root++) {
      const major = chordFromChroma(chromaOf(root, [0, 4, 7]))!;
      expect(major).toMatchObject({root: NAMES[root], quality: 'major', name: NAMES[root]});
      const minor = chordFromChroma(chromaOf(root, [0, 3, 7]))!;
      expect(minor).toMatchObject({root: NAMES[root], quality: 'minor', name: `${NAMES[root]}m`});
      expect(major.confidence).toBeGreaterThan(0.2);
      expect(major.scores.length).toBe(24);
      expect(major.scores[0]!.score).toBeGreaterThanOrEqual(major.scores[1]!.score);
    }
  });

  it('chooses among the qualities it is given', () => {
    const cases: [ChordQuality, readonly number[], string][] = [
      ['diminished', [0, 3, 6], 'Ddim'],
      ['sus4', [0, 5, 7], 'Dsus4'],
      ['dominant7', [0, 4, 7, 10], 'D7'],
      ['major7', [0, 4, 7, 11], 'Dmaj7'],
      ['minor7', [0, 3, 7, 10], 'Dm7'],
    ];
    for (const [quality, intervals, name] of cases) {
      const all: ChordQuality[] = ['major', 'minor', 'diminished', 'sus2', 'sus4', 'dominant7', 'major7', 'minor7'];
      expect(chordFromChroma(chromaOf(2, intervals), {qualities: all})).toMatchObject({name, quality});
    }
    // Triads only: a dominant seventh reads as its triad.
    expect(chordFromChroma(chromaOf(2, [0, 4, 7, 10]))!.name).toBe('D');
  });

  it('has no chord for silence or a flat histogram, and validates its input', () => {
    expect(chordFromChroma(new Float32Array(12))).toBeUndefined();
    expect(chordFromChroma(new Float32Array(12).fill(1))).toBeUndefined();
    expect(() => chordFromChroma(new Float32Array(5))).toThrow(RangeError);
    expect(() => chordFromChroma(new Float32Array(12).fill(-1))).toThrow(RangeError);
    expect(() => chordFromChroma(chromaOf(0, [0, 4, 7]), {qualities: []})).toThrow(RangeError);
  });
});

describe('detectAudioChords', () => {
  const fixture = beatFixture();
  const channels = [fixture.left, fixture.right];
  const beats = Array.from({length: fixture.bars * 4 + 1}, (_, index) => fixture.firstDownbeat + index * fixture.beatSeconds);
  const chordAt = (segments: ReturnType<typeof detectAudioChords>, seconds: number): string | undefined =>
    segments.find((segment) => seconds >= segment.startSeconds && seconds < segment.endSeconds)?.root;

  it('follows the chords of a mix beat by beat', () => {
    const segments = detectAudioChords(channels, fixture.sampleRate, {grid: new BeatGrid({bpm: fixture.bpm, beats})});
    for (let index = 0; index < segments.length; index++) {
      expect(segments[index]!.endSeconds).toBeGreaterThan(segments[index]!.startSeconds);
      if (index > 0) expect(segments[index]!.startSeconds).toBeGreaterThanOrEqual(segments[index - 1]!.endSeconds - 1e-9);
      expect(segments[index]!.confidence).toBeGreaterThanOrEqual(0);
      expect(segments[index]!.confidence).toBeLessThanOrEqual(1);
    }
    // The chord in the middle of each bar is the bar's chord, with drums, bass and lead over it.
    let right = 0;
    for (let bar = 0; bar < fixture.bars; bar++) {
      if (chordAt(segments, fixture.firstDownbeat + (bar + 0.5) * fixture.barSeconds) === fixture.chords[bar]) right++;
    }
    expect(right).toBeGreaterThanOrEqual(14);
    // Equal neighbours are merged, and a beat whose melody note leans elsewhere
    // stays with its bar: about one segment per change of chord.
    expect(segments.length).toBeLessThanOrEqual(fixture.bars);
    // Named window by window, the same beats flicker between related chords.
    const loose = detectAudioChords(channels, fixture.sampleRate, {grid: new BeatGrid({bpm: fixture.bpm, beats}), changePenalty: 0});
    expect(loose.length).toBeGreaterThan(segments.length);
  });

  it('reads fixed windows without a grid and whole bars with beatsPerSegment', () => {
    const fixed = detectAudioChords(channels, fixture.sampleRate, {segmentSeconds: fixture.barSeconds / 2});
    let right = 0;
    for (let bar = 0; bar < fixture.bars; bar++) {
      if (chordAt(fixed, fixture.firstDownbeat + (bar + 0.5) * fixture.barSeconds) === fixture.chords[bar]) right++;
    }
    expect(right).toBeGreaterThanOrEqual(12);
    const bars = detectAudioChords(channels, fixture.sampleRate, {grid: new BeatGrid({bpm: fixture.bpm, beats}), beatsPerSegment: 4});
    expect(chordAt(bars, fixture.firstDownbeat + 2.5 * fixture.barSeconds)).toBe('G');
    expect(chordAt(bars, fixture.firstDownbeat + 3.5 * fixture.barSeconds)).toBe('A');
  });

  it('names no chord in noise, and the chords on either side of it', () => {
    for (const noise of [whiteNoise(6, 44100, 0.5), darkNoise(6, 44100, 0.5), darkNoise(4, 96000, 0.5), whiteNoise(6, 44100, 1e-5)]) {
      expect(detectAudioChords(noise, 44100)).toEqual([]);
    }
    const take = new Float32Array(6 * 44100);
    take.set(struckChords([[45, 57, 61, 64]], 2));
    take.set(whiteNoise(2, 44100, 0.3), 2 * 44100);
    take.set(struckChords([[50, 57, 62, 66]], 2), 4 * 44100);
    const chords = detectAudioChords(take, 44100);
    expect(chords.map(chord => chord.name)).toEqual(['A', 'D']);
    // Within the half-second windows a chord is read in.
    expect(Math.abs(chords[0]!.endSeconds - 2)).toBeLessThanOrEqual(0.5);
    expect(Math.abs(chords[1]!.startSeconds - 4)).toBeLessThanOrEqual(0.5);
  });

  it('returns nothing for silence and rejects bad windows', () => {
    expect(detectAudioChords(silence(2), 44100)).toEqual([]);
    expect(detectAudioChords(new Float32Array(0), 44100)).toEqual([]);
    expect(() => detectAudioChords(sine(440, 1), 44100, {segmentSeconds: 0})).toThrow(RangeError);
    expect(() => detectAudioChords(sine(440, 1), 44100, {grid: BeatGrid.fromTempo(120, 1), beatsPerSegment: 0})).toThrow(RangeError);
    expect(() => detectAudioChords(sine(440, 1), 44100, {changePenalty: -1})).toThrow(RangeError);
    // One held tone is no chord: nothing reaches the default score.
    expect(detectAudioChords(sine(440, 2), 44100, {minScore: 0.9})).toEqual([]);
  });
});
