// ============================================================================
// Note onsets: when the notes of a pitched recording begin — a piano, a
// guitar, a voice — and which note most likely begins at each.
//
// `detectOnsetEvents` sums the rise of every linear magnitude bin and sets a
// peak against a window's mean and a floor fixed by the loudest rise: it
// suits drums and clicks, and misses most notes of a pedalled piano. In a
// fast arpeggio each rise sits inside its neighbours' mean; a soft note falls
// under the floor; a new note adds little to what still sounds. Here the
// spectrum is folded into semitone bands and compressed by a logarithm, so a
// soft note rises as much as a loud one does; a band's rise is measured
// against the frame before last and the bands beside it, so a note held or
// bending does not rise again (the "SuperFlux" onset function); and a peak
// must be the highest around it and stand above the mean around it.
//
// The note beginning at an onset is the pitch whose first six harmonics rose
// most in the frames that follow it (harmonic summation, on square-rooted
// band energies). It is one note: of a chord it is often the loudest,
// sometimes an octave or a fifth away. On Arabesque No. 1's recording,
// aligned to its MIDI, it finds 69% of the onsets with 68% of what it reports
// on a note (the bin-wise detector: 45% and 70%), and the note it reads is
// one beginning there half the time, within half an octave of one 78%.
//
// Pure: samples in, events out. Frames are folded into bands as they are
// made, so a long recording does not hold its spectrogram.
// ============================================================================

import {nonNegativeOption, positiveOption, readable, windowOption} from '../../core/dsp/analysis-input';
import {createFftJsBackend, scanSpectrum} from './spectrogram';
import type {OnsetEvent} from './onsets';

/** One onset of a note (see {@link detectNoteOnsets}). */
export interface NoteOnset extends OnsetEvent {
  /** The note most likely beginning, as a MIDI number (A4 = 69). */
  midi: number;
}

/** How `detectNoteOnsets` finds the notes a recording strikes. */
export interface NoteOnsetOptions {
  /** FFT window size, a power of two of at least 256. Default: the one nearest 43 ms, 2048 at 44.1 and 48 kHz. */
  fftSize?: number;
  /** Seconds between frames. Default 0.01. */
  hopSeconds?: number;
  /** How far above the mean around it a peak must stand, as a share of the largest. Default 0.02. */
  delta?: number;
  /** Minimum gap between onsets in seconds. Default 0.03. */
  minIntervalSeconds?: number;
  /** Lowest and highest note a pitch may be read as. Default 28 (E1) and 100 (E7). */
  minMidi?: number;
  maxMidi?: number;
  /**
   * Read the channel as preceded by silence, as it is when it is played, so
   * sound on its first sample is an onset. Default true.
   */
  fromSilence?: boolean;
}

/** MIDI number of the lowest band: A0, 27.5 Hz. */
const LOWEST = 21;
const HIGHEST_HZ = 16_000;
/** Semitones above a note of its second to sixth harmonics. */
const HARMONICS = [0, 12, 19, 24, 28, 31];
/**
 * The least rise, summed over the bands of log-compressed energy, that can be
 * a note: a note's partials rise by about 1 or more, a decaying or beating
 * sound by hundredths. Without it a recording that only settles would have its
 * wobbles measured against each other.
 */
const SETTLING = 0.3;

/**
 * Detect the onsets of the notes of a pitched recording, in ascending time
 * order, each with its strength (its rise against the largest, in (0, 1]) and
 * the note most likely beginning there.
 *
 * ```ts
 * const notes = detectNoteOnsets(mono, clip.sampleRate);
 * // [{seconds: 0.51, strength: 0.42, midi: 64}, …]
 * ```
 */
export function detectNoteOnsets(channel: Float32Array, sampleRate: number, options: NoteOnsetOptions = {}): NoteOnset[] {
  const steps = noteOnsetSteps(channel, sampleRate, options);
  let step = steps.next();
  while (!step.done) step = steps.next();
  return step.value;
}

/** Frames folded in one step of {@link noteOnsetSteps}: six seconds at a 10 ms hop, a few tens of milliseconds of work. */
export const NOTE_ONSET_FRAMES_PER_STEP = 600;

/**
 * @internal {@link detectNoteOnsets} a slice at a time: each step folds about
 * `framesPerStep` frames of the spectrum, and the last returns the notes. A
 * caller on a page's thread waits between steps, so a long recording does not
 * stop the page from drawing; the result is the same as at one go.
 */
export function* noteOnsetSteps(channel: Float32Array, sampleRate: number, options: NoteOnsetOptions = {},
  framesPerStep = NOTE_ONSET_FRAMES_PER_STEP): Generator<void, NoteOnset[], void> {
  positiveOption(sampleRate, 'detectNoteOnsets sampleRate');
  // About 43 ms whatever the rate: 2048 samples at 44.1 and 48 kHz.
  const fftSize = windowOption(options.fftSize ?? Math.max(256, 2 ** Math.round(Math.log2(0.0427 * sampleRate))), 'detectNoteOnsets fftSize', 256);
  const hopSize = Math.max(1, Math.round(positiveOption(options.hopSeconds ?? 0.01, 'detectNoteOnsets hopSeconds') * sampleRate));
  const delta = nonNegativeOption(options.delta ?? 0.02, 'detectNoteOnsets delta');
  const minInterval = nonNegativeOption(options.minIntervalSeconds ?? 0.03, 'detectNoteOnsets minIntervalSeconds');
  const {minMidi: lowest = 28, maxMidi: highest = 100} = options;
  if (!Number.isFinite(lowest) || !Number.isFinite(highest) || highest < Math.max(lowest, LOWEST)) {
    throw new RangeError(`detectNoteOnsets minMidi and maxMidi must be finite, with minMidi <= maxMidi and maxMidi at least ${LOWEST}`);
  }
  const minMidi = Math.max(LOWEST, Math.round(lowest)), maxMidi = Math.round(highest);
  if (channel.length === 0) return [];

  // The silence before the channel is read in steps of a quarter window at
  // most. A band's rise is taken over two frames, so a longer step would put
  // that of a sound on the first sample after it, and later the longer it is.
  const leadHop = Math.min(hopSize, fftSize / 4);
  const leadFrames = (options.fromSilence ?? true) ? Math.ceil(fftSize / leadHop) : 0;
  const lead = leadFrames * leadHop;
  const pcm = readable(channel);
  let signal = pcm;
  if (lead > 0) {
    signal = new Float32Array(lead + Math.max(pcm.length, fftSize));
    signal.set(pcm, lead);
  }

  // Each bin into its semitone band, from A0 to 16 kHz or the Nyquist frequency.
  const binHz = sampleRate / fftSize;
  const bins = fftSize / 2 + 1;
  const bandOf = new Int16Array(bins).fill(-1);
  let bands = 0;
  for (let bin = 1; bin < bins; bin++) {
    const hz = bin * binHz;
    if (hz < 27.5 * 2 ** (-0.5 / 12) || hz > Math.min(HIGHEST_HZ, sampleRate / 2)) continue;
    const band = Math.round(12 * Math.log2(hz / 27.5));
    bandOf[bin] = band;
    bands = Math.max(bands, band + 1);
  }
  if (bands === 0) return [];

  // Fold each frame into its bands as it is made, a slice of frames a step; keep the loudest bin to scale by.
  const frames = leadFrames + 1 + Math.floor(Math.max(0, pcm.length - fftSize) / hopSize);
  const energy = new Float32Array(frames * bands);
  const backend = createFftJsBackend(fftSize);
  const slice = Math.max(1, Math.floor(framesPerStep));
  let loudest = 0;
  // The samples of frames first to last - 1: whole windows, as one scan of the signal reads them.
  const fold = (first: number, last: number, start: number, step: number) =>
    scanSpectrum(signal.subarray(start, start + (last - 1 - first) * step + fftSize), sampleRate, {fftSize, hopSize: step, backend}, (frame, magnitudes) => {
      const row = (first + frame) * bands;
      for (let bin = 1; bin < bins; bin++) {
        const band = bandOf[bin]!;
        if (band < 0) continue;
        const value = magnitudes[bin]!;
        energy[row + band]! += value;
        if (value > loudest) loudest = value;
      }
    });
  if (leadFrames) fold(0, leadFrames, 0, leadHop);
  for (let first = leadFrames; first < frames; first += slice) {
    const last = Math.min(frames, first + slice);
    fold(first, last, lead + (first - leadFrames) * hopSize, hopSize);
    if (last < frames) yield;
  }
  if (frames < 3 || loudest <= 0) return [];

  // A logarithm finds onsets, so a soft note rises as a loud one does. A
  // square root reads their notes: under a logarithm a band that holds next
  // to nothing rises as much from a little leakage as a note's partial does.
  const level = energy.subarray(0, frames * bands);
  const root = new Float32Array(level.length);
  for (let index = 0; index < level.length; index++) {
    const share = level[index]! / loudest;
    root[index] = Math.sqrt(share);
    level[index] = Math.log1p(1000 * share);
  }

  // The rise of each band against the frame before last and the bands beside it.
  const riseIn = (values: Float32Array, frame: number, before: number, band: number): number => {
    const previous = before * bands;
    let base = values[previous + band]!;
    if (band > 0) base = Math.max(base, values[previous + band - 1]!);
    if (band + 1 < bands) base = Math.max(base, values[previous + band + 1]!);
    return values[frame * bands + band]! - base;
  };
  const riseFrom = (frame: number, before: number, band: number) => riseIn(level, frame, before, band);
  const onset = new Float32Array(frames);
  let largest = 0;
  for (let frame = 2; frame < frames; frame++) {
    let sum = 0;
    for (let band = 0; band < bands; band++) { const rise = riseFrom(frame, frame - 2, band); if (rise > 0) sum += rise; }
    onset[frame] = sum;
    if (onset[frame]! > largest) largest = onset[frame]!;
  }
  // Less than this across every band is a sound settling, not a note beginning.
  if (largest < SETTLING) return [];

  // A peak is the highest within 30 ms and stands above the mean of the 100 ms before and 70 ms after.
  const span = (seconds: number) => Math.max(1, Math.round(seconds * sampleRate / hopSize));
  const nearBefore = span(0.03), nearAfter = span(0.03), meanBefore = span(0.1), meanAfter = span(0.07);
  const secondsAt = (frame: number) => Math.max(0, Math.fround(((frame - leadFrames) * (frame < leadFrames ? leadHop : hopSize) + fftSize / 2) / sampleRate));
  const notes: NoteOnset[] = [];
  let last = -Infinity;
  const rise = new Float32Array(bands);
  for (let frame = 2; frame < frames; frame++) {
    const value = onset[frame]!;
    if (value < SETTLING) continue;
    let highest = true;
    for (let other = Math.max(2, frame - nearBefore); other <= Math.min(frames - 1, frame + nearAfter); other++) {
      if (onset[other]! > value || (onset[other] === value && other < frame)) { highest = false; break; }
    }
    if (!highest) continue;
    let mean = 0, count = 0;
    for (let other = Math.max(2, frame - meanBefore); other <= Math.min(frames - 1, frame + meanAfter); other++) { mean += onset[other]!; count++; }
    if (value < mean / Math.max(1, count) + delta * largest) continue;
    const seconds = secondsAt(frame);
    if (seconds - last < minInterval) continue;
    last = seconds;

    // The note: the pitch whose harmonics rose most over the three frames that follow.
    for (let band = 0; band < bands; band++) {
      let most = 0;
      for (let ahead = frame; ahead <= Math.min(frames - 1, frame + 3); ahead++) most = Math.max(most, riseIn(root, ahead, frame - 2, band));
      rise[band] = most;
    }
    let midi = minMidi, salience = -1;
    for (let candidate = minMidi; candidate <= maxMidi && candidate - LOWEST < bands; candidate++) {
      let sum = 0;
      HARMONICS.forEach((above, index) => { const band = candidate - LOWEST + above; if (band >= 0 && band < bands) sum += rise[band]! / (index + 1); });
      if (sum > salience) { salience = sum; midi = candidate; }
    }
    notes.push({seconds, strength: value / largest, midi});
  }
  return notes;
}
