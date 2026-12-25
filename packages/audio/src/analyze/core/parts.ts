// ============================================================================
// Parts — which parts of a mix are sounding, moment by moment.
//
// A picture of a whole recording often wants to say what plays where: when
// the drums come in, where the bass drops out, whether a passage is held
// chords or a moving line. No single detector answers that, but the ones the
// entry already has do when read together:
//
//   kick, snare, hat  the drum hits of each kind near the moment
//   bass              a voiced pitch in the bass register, while that register
//                     is loud for this recording
//   melodic           new notes in the melody register: a rise in semitone
//                     bands that fold into one or two pitch classes, as one
//                     note's harmonics do, where a struck chord's fold into
//                     more, a drum hit's into most and a held chord rises in none
//   sustained         energy between 120 Hz and 4 kHz that persists through
//                     the moment's window, as held chords and pads do
//
// Each part's activity is a number from 0 (not sounding) to 1, read on a grid
// of frames with a window round each. The cues are heuristics on a mix, not
// separated sources: a part two instruments share reads as one, and a held
// melody note reads as sustained.
// ============================================================================

import {computeBandEnvelopes} from './bands';
import {detectDrumHits, type DrumHit, type DrumHitOptions} from './drums';
import {trackPitch} from './pitch';
import {type AnalysisInput, channelsOf, monoMix, nearestPowerOfTwo} from './signal';
import type {PitchTrackResult} from './types';

/** The parts read, in the order their activities are stored. */
export const PART_NAMES = /* @__PURE__ */ Object.freeze(['kick', 'snare', 'hat', 'bass', 'sustained', 'melodic'] as const);
/** One of `PART_NAMES`: what `trackParts` can hear sounding. */
export type PartName = (typeof PART_NAMES)[number];

/** How often `trackParts` listens, and where it takes the bass and the melody to lie. */
export interface PartOptions {
  /** Seconds between frames. Default 0.1. */
  hopSeconds?: number;
  /** Seconds each frame looks over, centred on it. Default 1. */
  windowSeconds?: number;
  /** The bass register, `[minFreq, maxFreq]` in Hz. Default 30 to 130. */
  bassRegister?: readonly [number, number];
  /** The melody register, `[minFreq, maxFreq]` in Hz. Default 200 to 2000. */
  melodicRegister?: readonly [number, number];
  /** Drum hit detector overrides, when `hits` is not given. */
  drums?: DrumHitOptions;
  /** Drum hits already detected on this signal, so they are not detected again. */
  hits?: readonly DrumHit[];
}

/** Which parts sound over time (see {@link trackParts}). */
export interface PartActivity {
  /** The parts, in the order of {@link PART_NAMES}. */
  parts: readonly PartName[];
  /** Frame centre times in seconds. */
  times: Float32Array;
  /** Row-major activities, 0…1: `activity[frame * parts.length + part]`. */
  activity: Float32Array;
  /** Number of frames. */
  frames: number;
  /** Seconds between frames. */
  hopSeconds: number;
}

/** Below this a band is silent. */
const SILENT_DB = -90;
/** How far under its loudest a register may sound and still count as present. */
const BASS_DEPTH_DB = 24;
const SUSTAINED_DEPTH_DB = 30;
/** Seconds between band-envelope frames. */
const ENVELOPE_HOP = 0.05;
/** The bands whose lasting level is the sustained part's. */
const SUSTAINED_LOW = 120;
const SUSTAINED_HIGH = 4000;
const SUSTAINED_BANDS = 8;
/** Seconds back a semitone band's level is compared with, and the rise in decibels that is a new note. */
const RISE_SECONDS = 0.1;
const RISE_DB = 9;
/** A new note's rising bands fold into at most this many pitch classes: its own and its fifth (the third harmonic). */
const MOST_CLASSES = 2;
/** How far under the frame's loudest semitone band a rising band may be: quieter is noise. */
const NOTE_DEPTH_DB = 40;
/** Seconds after a new note before another counts. */
const NOTE_GAP = 0.08;
/** New notes a second that read as a fully melodic part. */
const FULL_NOTES = 2;
/** The window of the semitone bands' spectrum: about 93 ms, fine enough for a semitone at 200 Hz. */
const NOTE_WINDOW_SECONDS = 0.093;

function check(value: number | undefined, name: string, fallback: number): number {
  const chosen = value ?? fallback;
  if (!(Number.isFinite(chosen) && chosen > 0)) throw new RangeError(`trackParts ${name} must be a positive finite number`);
  return chosen;
}

/** Index of the first value at or after `seconds` in sorted `times`. */
function firstAtOrAfter(times: ArrayLike<number>, seconds: number): number {
  let low = 0;
  let high = times.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (times[middle]! < seconds) low = middle + 1; else high = middle;
  }
  return low;
}

/** The share of a pitch track's frames in `[from, to)` that are voiced. */
function voiced(track: PitchTrackResult, from: number, to: number): number {
  const start = firstAtOrAfter(track.times, from);
  const end = firstAtOrAfter(track.times, to);
  if (end <= start) return 0;
  let count = 0;
  for (let index = start; index < end; index++) if (track.frequencies[index]! > 0) count++;
  return count / (end - start);
}

/**
 * The times new notes start in a register: frames where at least one and at
 * most a few semitone bands rise by RISE_DB over RISE_SECONDS, near the
 * frame's loudest band, NOTE_GAP apart at least.
 */
function newNotes(channels: readonly Float32Array[], sampleRate: number, low: number, high: number): number[] {
  const count = Math.max(1, Math.round(12 * Math.log2(high / low)));
  const bands = Array.from({length: count}, (_, band) => [low * Math.pow(2, band / 12), low * Math.pow(2, (band + 1) / 12)] as const);
  const fftSize = nearestPowerOfTwo(sampleRate * NOTE_WINDOW_SECONDS);
  // Each channel on its own, the louder kept: in a mono mix two detuned copies of a held note beat, and the beat rises like a note.
  const perChannel = channels.map((channel) => computeBandEnvelopes(channel, sampleRate, {bands, hopSeconds: ENVELOPE_HOP / 2, fftSize}));
  const envelopes = perChannel[0]!;
  for (const other of perChannel.slice(1)) {
    for (let index = 0; index < envelopes.levels.length; index++) envelopes.levels[index] = Math.max(envelopes.levels[index]!, other.levels[index]!);
  }
  const back = Math.max(1, Math.round(RISE_SECONDS / envelopes.hopSeconds));
  // The pitch class of the lowest band, counted from C.
  const lowest = ((Math.round(12 * Math.log2(low / 440)) + 9) % 12 + 12) % 12;
  const times: number[] = [];
  let last = -Infinity;
  for (let frame = back; frame < envelopes.frames; frame++) {
    let loudest = -Infinity;
    for (let band = 0; band < count; band++) loudest = Math.max(loudest, envelopes.levels[frame * count + band]!);
    if (!(loudest > SILENT_DB)) continue;
    const classes = new Set<number>();
    for (let band = 0; band < count; band++) {
      const now = envelopes.levels[frame * count + band]!;
      if (now >= loudest - NOTE_DEPTH_DB && now - envelopes.levels[(frame - back) * count + band]! >= RISE_DB) classes.add((lowest + band) % 12);
    }
    const time = envelopes.times[frame]!;
    if (classes.size >= 1 && classes.size <= MOST_CLASSES && time - last >= NOTE_GAP) {
      times.push(time);
      last = time;
    }
  }
  return times;
}

/**
 * Read which parts of a mix are sounding, frame by frame: kick, snare, hat,
 * bass, sustained and melodic, each from 0 to 1. Async because the pitch
 * tracker it reads is.
 *
 * ```ts
 * const parts = await trackParts(clip.channels()!, clip.sampleRate);
 * const bass = parts.parts.indexOf('bass');
 * const bassAt = (frame: number) => parts.activity[frame * parts.parts.length + bass];
 * ```
 */
export async function trackParts(input: AnalysisInput, sampleRate: number, options: PartOptions = {}): Promise<PartActivity> {
  if (!Number.isFinite(sampleRate) || sampleRate <= 0) throw new RangeError('trackParts sampleRate must be a positive finite number');
  const hop = check(options.hopSeconds, 'hopSeconds', 0.1);
  const window = check(options.windowSeconds, 'windowSeconds', 1);
  const [bassLow, bassHigh] = options.bassRegister ?? [30, 130];
  const [melodyLow, melodyHigh] = options.melodicRegister ?? [200, 2000];
  const channels = channelsOf(input);
  const mono = monoMix(input);
  const duration = mono.length / sampleRate;
  const frames = Math.max(1, Math.floor(duration / hop) + 1);
  const parts = PART_NAMES;
  const times = Float32Array.from({length: frames}, (_, frame) => frame * hop);
  const activity = new Float32Array(frames * parts.length);
  const half = window / 2;

  // The drums.
  const hits = options.hits ?? detectDrumHits(channels, sampleRate, options.drums);
  const byKind = {kick: [] as DrumHit[], snare: [] as DrumHit[], hat: [] as DrumHit[]};
  for (const hit of hits) byKind[hit.kind]?.push(hit);
  for (const [part, kind] of [[0, 'kick'], [1, 'snare'], [2, 'hat']] as const) {
    const list = byKind[kind].sort((a, b) => a.seconds - b.seconds);
    const seconds = list.map((hit) => hit.seconds);
    for (let frame = 0; frame < frames; frame++) {
      let strongest = 0;
      for (let index = firstAtOrAfter(seconds, times[frame]! - half); index < list.length && seconds[index]! < times[frame]! + half; index++) {
        strongest = Math.max(strongest, list[index]!.strength);
      }
      activity[frame * parts.length + part] = strongest;
    }
  }

  // The pitched parts and the register levels they are weighed by.
  const bassTrack = await trackPitch(mono, sampleRate, {minFreq: bassLow, maxFreq: bassHigh});
  const noteTimes = newNotes(channels, sampleRate, melodyLow, melodyHigh);
  const ratio = Math.pow(SUSTAINED_HIGH / SUSTAINED_LOW, 1 / SUSTAINED_BANDS);
  const sustainedBands = Array.from({length: SUSTAINED_BANDS}, (_, band) => [SUSTAINED_LOW * Math.pow(ratio, band), SUSTAINED_LOW * Math.pow(ratio, band + 1)] as const);
  const envelopes = computeBandEnvelopes(channels, sampleRate, {bands: [[bassLow, bassHigh], ...sustainedBands], hopSeconds: ENVELOPE_HOP});
  const bandCount = envelopes.bands.length;
  const level = (frame: number, band: number) => envelopes.levels[frame * bandCount + band]!;

  // Per frame: the bass register's mean level in the window, and the highest level a sustained band holds through it.
  const bassLevel = new Float32Array(frames).fill(-Infinity);
  const lasting = new Float32Array(frames).fill(-Infinity);
  for (let frame = 0; frame < frames; frame++) {
    const start = firstAtOrAfter(envelopes.times, times[frame]! - half);
    const end = firstAtOrAfter(envelopes.times, times[frame]! + half);
    if (end <= start) continue;
    let power = 0;
    for (let index = start; index < end; index++) power += Math.pow(10, level(index, 0) / 10);
    bassLevel[frame] = 10 * Math.log10(power / (end - start) + 1e-30);
    for (let band = 1; band < bandCount; band++) {
      let least = Infinity;
      for (let index = start; index < end; index++) least = Math.min(least, level(index, band));
      lasting[frame] = Math.max(lasting[frame]!, least);
    }
  }
  const loudestBass = Math.max(...bassLevel);
  const mostLasting = Math.max(...lasting);
  const within = (value: number, top: number, depth: number) =>
    value > SILENT_DB && top > SILENT_DB ? Math.min(1, Math.max(0, (value - top + depth) / depth)) : 0;

  for (let frame = 0; frame < frames; frame++) {
    const from = times[frame]! - half;
    const to = times[frame]! + half;
    activity[frame * parts.length + 3] = voiced(bassTrack, from, to) * within(bassLevel[frame]!, loudestBass, BASS_DEPTH_DB);
    activity[frame * parts.length + 4] = within(lasting[frame]!, mostLasting, SUSTAINED_DEPTH_DB);
    const notes = firstAtOrAfter(noteTimes, to) - firstAtOrAfter(noteTimes, from);
    activity[frame * parts.length + 5] = Math.min(1, notes / (window * FULL_NOTES));
  }
  return {parts, times, activity, frames, hopSeconds: hop};
}
