// ============================================================================
// detectSections — where a recording changes character, and what each
// stretch between two such places is to the whole.
//
//   1. Cut the recording into segments: bars when a grid with downbeats is
//      given, four beats of a grid without them, two seconds otherwise.
//   2. Describe each segment by its mean level, in decibels, in six
//      log-spaced bands from 40 Hz to 16 kHz, bottoming out 20 dB under the
//      recording's mean band level. An instrument entering or leaving moves
//      several bands by many decibels; a change of chord moves few by little,
//      and a note that reaches into an empty band does not read as an entry.
//   3. Novelty at each segment boundary is the distance between the two
//      segments before it and the two after (RMS over the bands, in dB).
//   4. A boundary is a local peak of novelty that stands above the usual
//      change between segments, at least `minSectionSeconds` from the last.
//   5. Each section gets a level — the mean of its six band levels, so a
//      section is strong when it is full across the spectrum, not when one
//      band is loud — its place between the weakest and strongest section
//      (`energy`), the earlier section it sounds like (`repeatOf`), and a
//      role: the strong sections are `main`, a weaker first one `intro`, a
//      weaker last one `outro`; of the weaker ones between, the weakest are
//      `break` and the rest `part`.
//
// Roles describe energy and place, not form: a verse and a chorus of one level
// are both `main`, and what a genre calls its loud part is the application's
// word. In music that swells and fades without sections, the few loudest
// passages are `main` and most of the piece is `part`.
// ============================================================================

import type {BeatGrid} from '../../core';
import {numberOption} from '../../core/dsp/analysis-input';
import {type AnalysisInput, monoMix, nearestPowerOfTwo, quantile} from './signal';
import {scanSpectrum} from './spectrogram';

/**
 * What a section is to the whole recording, read from its level and place:
 * `main` for the strong ones (energy of 0.7 and up), `intro` and `outro` for a
 * weaker first and last, and for the weaker ones between, `break` under an
 * energy of 0.4 and `part` above it.
 */
export type SectionRole = 'intro' | 'main' | 'part' | 'break' | 'outro';

/** One stretch of a recording between two changes of character. */
export interface AudioSection {
  startSeconds: number;
  endSeconds: number;
  /** Mean level of its six bands, in dB below the strongest section (0 for the strongest). */
  levelDb: number;
  /** Its level between the weakest section (0) and the strongest (1). */
  energy: number;
  role: SectionRole;
  /** Index of the earliest earlier section it sounds like, when there is one. */
  repeatOf?: number;
}

/** The sections of a recording and the change measured at every segment boundary. */
export interface SectionAnalysis {
  sections: AudioSection[];
  /** Start of each analysis segment in seconds. */
  segmentStarts: Float32Array;
  /**
   * Change of the spectrum across the start of each segment: RMS difference,
   * in dB over six bands, between the two segments before it and the two
   * after. 0 for the first.
   */
  novelty: Float32Array;
}

/** How `detectSections` cuts a recording and how small a change it reports. */
export interface SectionOptions {
  /** Cut segments at this grid's downbeats, or every `beatsPerSegment` of its beats when it has none. */
  grid?: BeatGrid;
  /** Beats per segment for a grid without downbeats. Default 4. */
  beatsPerSegment?: number;
  /** Segment length in seconds without a grid. Default 2. */
  segmentSeconds?: number;
  /** Shortest section, in seconds. Default 4. */
  minSectionSeconds?: number;
  /** 0…1: higher reports smaller changes as boundaries. Default 0.5. */
  sensitivity?: number;
}

/** Bands of about an octave and a half: wide enough that a chord moving by a fifth stays mostly inside one. */
const BANDS = 6;
const LOWEST_HZ = 40;
/**
 * Energy added to every band before the logarithm, as a share of the
 * recording's mean band energy: an empty band reads −20 dB, not minus
 * infinity, and a quiet one little more.
 */
const SOFT_FLOOR = 0.01;
/** Segments on each side of a boundary that are compared. */
const CONTEXT = 2;
/** Sections whose band levels differ by less than this (dB RMS) sound alike. */
const REPEAT_DB = 3;
/** Share of the level range above which a section is `main`. */
const MAIN_ENERGY = 0.7;
/** Share of the level range under which an inner section is a `break`. */
const BREAK_ENERGY = 0.4;

function distance(a: Float64Array, b: Float64Array): number {
  let squares = 0;
  for (let band = 0; band < BANDS; band++) squares += (a[band]! - b[band]!) ** 2;
  return Math.sqrt(squares / BANDS);
}

function meanOf(vectors: readonly Float64Array[], from: number, to: number): Float64Array {
  const out = new Float64Array(BANDS);
  const count = Math.max(1, to - from);
  for (let index = from; index < to; index++) for (let band = 0; band < BANDS; band++) out[band] += vectors[index]![band]! / count;
  return out;
}

/** Segment boundaries from a grid or a fixed length, covering `[0, duration]`. */
function segmentBounds(duration: number, options: SectionOptions): number[] {
  const bounds: number[] = [];
  const grid = options.grid;
  if (grid) {
    const perSegment = options.beatsPerSegment ?? 4;
    if (!Number.isInteger(perSegment) || perSegment < 1) throw new RangeError('detectSections beatsPerSegment must be a positive integer');
    const marks = grid.downbeats && grid.downbeats.length > 1
      ? grid.downbeats
      : grid.beats.filter((_, index) => index % perSegment === 0);
    const length = marks.length > 1 ? (marks[marks.length - 1]! - marks[0]!) / (marks.length - 1) : (grid.secondsPerBeat() * perSegment);
    // Carry the spacing back to the start and on to the end of the recording.
    for (let at = (marks[0] ?? 0) - length; at > 1e-6; at -= length) bounds.unshift(at);
    for (const mark of marks) if (mark > 1e-6 && mark < duration - 1e-6) bounds.push(mark);
    for (let at = (marks[marks.length - 1] ?? 0) + length; at < duration - 1e-6; at += length) bounds.push(at);
  } else {
    const length = options.segmentSeconds ?? 2;
    if (!Number.isFinite(length) || length <= 0) throw new RangeError('detectSections segmentSeconds must be a positive finite number');
    for (let at = length; at < duration - 1e-6; at += length) bounds.push(at);
  }
  // A sliver before the first mark or after the last joins its neighbour:
  // a lead-in of a quarter second is not a segment to compare others with.
  if (bounds.length > 1) {
    const typical = (bounds[bounds.length - 1]! - bounds[0]!) / (bounds.length - 1);
    if (bounds[0]! < typical / 2) bounds.shift();
    if (bounds.length > 0 && duration - bounds[bounds.length - 1]! < typical / 2) bounds.pop();
  }
  return [0, ...bounds, duration];
}

/**
 * Find the sections of a recording.
 *
 * ```ts
 * const tempo = await detectTempo(clip.channels()!, clip.sampleRate);
 * const bars = detectDownbeats(clip.channels()!, clip.sampleRate, tempo.grid);
 * const {sections} = detectSections(clip.channels()!, clip.sampleRate, {grid: bars.grid});
 * // [{startSeconds: 0, endSeconds: 14.1, role: 'intro', energy: 0, levelDb: -9.2}, {role: 'main', …}, …]
 * ```
 *
 * Channels are mixed to mono. A silent or empty recording has no sections.
 */
export function detectSections(input: AnalysisInput, sampleRate: number, options: SectionOptions = {}): SectionAnalysis {
  if (!Number.isFinite(sampleRate) || sampleRate <= 0) {
    throw new RangeError('detectSections sampleRate must be a positive finite number');
  }
  const minSection = options.minSectionSeconds ?? 4;
  const sensitivity = Math.min(1, Math.max(0, numberOption(options.sensitivity ?? 0.5, 'detectSections sensitivity')));
  if (!Number.isFinite(minSection) || minSection < 0) throw new RangeError('detectSections minSectionSeconds must be finite and not negative');
  const mono = monoMix(input);
  const duration = mono.length / sampleRate;
  const empty: SectionAnalysis = {sections: [], segmentStarts: new Float32Array(0), novelty: new Float32Array(0)};
  if (mono.length === 0) return empty;

  const bounds = segmentBounds(duration, options);
  const segments = bounds.length - 1;

  // --- Band levels per segment. ---
  const fftSize = nearestPowerOfTwo(0.046 * sampleRate, 256);
  const hopSize = fftSize / 2;
  const bins = fftSize / 2 + 1;
  const binHz = sampleRate / fftSize;
  const top = Math.min(16000, sampleRate * 0.47);
  const bandOfBin = new Int8Array(bins).fill(-1);
  for (let bin = 1; bin < bins; bin++) {
    const hz = bin * binHz;
    if (hz < LOWEST_HZ || hz > top) continue;
    bandOfBin[bin] = Math.min(BANDS - 1, Math.floor((BANDS * Math.log(hz / LOWEST_HZ)) / Math.log(top / LOWEST_HZ)));
  }
  const energy = Array.from({length: segments}, () => new Float64Array(BANDS));
  const frameCount = new Float64Array(segments);
  let segment = 0;
  let total = 0;
  scanSpectrum(mono, sampleRate, {fftSize, hopSize}, (_frame, magnitudes, seconds) => {
    while (segment < segments - 1 && seconds >= bounds[segment + 1]!) segment++;
    frameCount[segment] += 1;
    const into = energy[segment]!;
    for (let bin = 1; bin < bins; bin++) {
      const band = bandOfBin[bin]!;
      if (band < 0) continue;
      const power = magnitudes[bin]! * magnitudes[bin]!;
      into[band] += power;
      total += power;
    }
  });
  if (!(total > 0)) return empty;

  // Decibels against the mean band energy of the whole recording, floored.
  const reference = total / (BANDS * Math.max(1, frameCount.reduce((sum, count) => sum + count, 0)));
  const levels = energy.map((bands, index) => {
    const count = Math.max(1, frameCount[index]!);
    return bands.map((value) => 10 * Math.log10(value / count / reference + SOFT_FLOOR));
  });
  // A segment too short to hold a frame takes its neighbour's description.
  for (let index = 0; index < segments; index++) {
    if (frameCount[index]! === 0) levels[index] = levels[index > 0 ? index - 1 : Math.min(segments - 1, index + 1)]!;
  }
  // A segment's level is the mean of its band levels: full across the
  // spectrum reads strong; one loud band — a bass under a break — does not.
  const segmentLevel = (index: number): number => {
    let sum = 0;
    for (let band = 0; band < BANDS; band++) sum += levels[index]![band]!;
    return sum / BANDS;
  };

  // --- Novelty across every boundary. ---
  const novelty = new Float32Array(segments);
  for (let index = 1; index < segments; index++) {
    const before = meanOf(levels, Math.max(0, index - CONTEXT), index);
    const after = meanOf(levels, index, Math.min(segments, index + CONTEXT));
    novelty[index] = distance(before, after);
  }

  // --- Boundaries: peaks of novelty that stand above the usual change. ---
  // The usual change is the lower quartile: in a short recording most
  // boundaries may be real ones, and a median would hide them all.
  const usual = quantile(Array.from(novelty).slice(1), 0.25);
  const threshold = Math.max(1.5 + 5 * (1 - sensitivity), (Number.isFinite(usual) ? usual : 0) * (4 - 2 * sensitivity));
  const cuts: number[] = [0];
  for (let index = 1; index < segments; index++) {
    const value = novelty[index]!;
    if (value < threshold || value < novelty[index - 1]! || (index + 1 < segments && value < novelty[index + 1]!)) continue;
    const last = cuts[cuts.length - 1]!;
    if (bounds[index]! - bounds[last]! < minSection) {
      // Too close to the last cut: keep whichever of the two is the larger change.
      if (last > 0 && value > novelty[last]!) cuts[cuts.length - 1] = index;
      continue;
    }
    cuts.push(index);
  }
  // A last section shorter than the minimum joins the one before it.
  if (cuts.length > 1 && duration - bounds[cuts[cuts.length - 1]!]! < minSection) cuts.pop();

  // --- Describe each section. ---
  const spans = cuts.map((from, index) => ({from, to: cuts[index + 1] ?? segments}));
  const profiles = spans.map(({from, to}) => meanOf(levels, from, to));
  const sectionLevels = spans.map(({from, to}) => {
    // Mean over the section's segments, weighted by their length.
    let sum = 0;
    let seconds = 0;
    for (let index = from; index < to; index++) {
      const length = bounds[index + 1]! - bounds[index]!;
      sum += segmentLevel(index) * length;
      seconds += length;
    }
    return sum / Math.max(1e-9, seconds);
  });
  const loudest = Math.max(...sectionLevels);
  const quietest = Math.min(...sectionLevels);
  const range = loudest - quietest;
  const sections: AudioSection[] = spans.map(({from, to}, index) => {
    const section: AudioSection = {
      startSeconds: bounds[from]!,
      endSeconds: bounds[to]!,
      levelDb: sectionLevels[index]! - loudest + 0,
      // Sections within 1 dB of each other are one level: all of them full.
      energy: range > 1 ? (sectionLevels[index]! - quietest) / range : 1,
      role: 'main',
    };
    for (let earlier = 0; earlier < index; earlier++) {
      if (distance(profiles[earlier]!, profiles[index]!) < REPEAT_DB) {
        section.repeatOf = earlier;
        break;
      }
    }
    return section;
  });
  sections.forEach((section, index) => {
    if (section.energy >= MAIN_ENERGY) section.role = 'main';
    else if (index === 0) section.role = 'intro';
    else if (index === sections.length - 1) section.role = 'outro';
    else section.role = section.energy < BREAK_ENERGY ? 'break' : 'part';
  });

  return {sections, segmentStarts: Float32Array.from(bounds.slice(0, segments)), novelty};
}
