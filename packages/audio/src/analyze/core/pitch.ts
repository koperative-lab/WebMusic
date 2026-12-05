// ============================================================================
// trackPitch — per-frame monophonic fundamental-frequency tracking.
//
// Default engine: `pitchy` (McLeod Pitch Method, pure TS). The signal is cut
// into overlapping windows; each window yields one (frequency, clarity) pair.
// Optional engines ('pitchfinder' / 'aubio') dynamically import their peer,
// guarded so the build/typecheck pass without them (graceful fallback to the
// default engine on a missing peer).
//
// `minFreq` / `maxFreq` name the register to follow — a bass line, a lead —
// inside a mix: the signal is band-limited to it first, the window grows to
// hold the lowest pitch, and a detection outside it reads as unvoiced.
// `segmentPitchNotes` turns the resulting track into notes.
// ============================================================================

import {PitchDetector} from 'pitchy';
import {filterTwice, median, nextPowerOfTwo} from './signal';
import type {PitchNote, PitchTrackResult} from './types';

export type PitchEngine = 'pitchy' | 'pitchfinder' | 'aubio';

export interface PitchOptions {
  engine?: PitchEngine;
  /**
   * Analysis window length in samples (power of two). Default 2048, or the
   * smallest power of two that holds two and a half periods of `minFreq` when
   * that is larger.
   */
  frameSize?: number;
  /** Samples between successive frames. Default `frameSize / 4`. */
  hopSize?: number;
  /** Discard detections below this clarity (0..1). Default 0.6. */
  clarityThreshold?: number;
  /**
   * Lowest pitch to follow, in hertz. The signal is high-passed below it and
   * lower detections read as unvoiced. Default: no lower limit.
   */
  minFreq?: number;
  /**
   * Highest pitch to follow, in hertz. The signal is low-passed above it, so
   * the tracker locks to a fundamental in the register, not to what sounds
   * above it; higher detections read as unvoiced, and so does a pitch whose
   * fundamental carries under 15 % of the frame's power — the note a chord
   * above the register only implies. Default: no upper limit.
   */
  maxFreq?: number;
}

/** Periods of the lowest pitch the default window holds. */
const PERIODS_IN_WINDOW = 2.5;
/** Least share of a frame's power its fundamental must carry to count as sounding in the register. */
const FUNDAMENTAL_SHARE = 0.15;

/**
 * Share of a frame's power at one frequency (Goertzel): 1 for a pure tone at
 * it, 0 where nothing sounds there. A chord's partials repeat at the period
 * of a note far below them, and a period tracker reports that note; this is
 * how a register tells a fundamental that sounds from one that is implied.
 */
function toneShare(frame: Float32Array, frequency: number, sampleRate: number): number {
  const coefficient = 2 * Math.cos((2 * Math.PI * frequency) / sampleRate);
  let previous = 0;
  let beforePrevious = 0;
  let energy = 0;
  for (let index = 0; index < frame.length; index++) {
    const sample = frame[index]!;
    const current = sample + coefficient * previous - beforePrevious;
    beforePrevious = previous;
    previous = current;
    energy += sample * sample;
  }
  if (!(energy > 0)) return 0;
  const power = previous * previous + beforePrevious * beforePrevious - coefficient * previous * beforePrevious;
  return power / ((frame.length / 2) * energy);
}

/**
 * Track the monophonic pitch of a single channel over time.
 *
 * ```ts
 * const {times, frequencies, confidences} = await trackPitch(clip.channelData(0)!, clip.sampleRate);
 * ```
 *
 * `frequencies[f]` is 0 for unvoiced / sub-threshold frames.
 */
export async function trackPitch(
  channel: Float32Array,
  sampleRate: number,
  options: PitchOptions = {},
): Promise<PitchTrackResult> {
  const engine = options.engine ?? 'pitchy';
  const minFreq = options.minFreq;
  const maxFreq = options.maxFreq;
  if (minFreq !== undefined && !(Number.isFinite(minFreq) && minFreq > 0)) {
    throw new RangeError('trackPitch minFreq must be a positive finite number');
  }
  if (maxFreq !== undefined && !(Number.isFinite(maxFreq) && maxFreq > (minFreq ?? 0))) {
    throw new RangeError('trackPitch maxFreq must be a finite number above minFreq');
  }
  const defaultFrame = minFreq === undefined
    ? 2048
    : Math.max(2048, nextPowerOfTwo((PERIODS_IN_WINDOW * sampleRate) / minFreq));
  const frameSize = Math.max(2, Math.floor(options.frameSize ?? defaultFrame));
  const hopSize = Math.max(1, Math.floor(options.hopSize ?? frameSize / 4));
  const clarityThreshold = options.clarityThreshold ?? 0.6;

  // Band-limit to the register. A fourth-order slope a quarter above the top
  // leaves the fundamental and takes the harmonics and everything else in the
  // mix; a gentler one well below the bottom takes rumble without touching it.
  const nyquist = sampleRate / 2;
  let signal = channel;
  if (maxFreq !== undefined && maxFreq * 1.25 < nyquist * 0.9) signal = filterTwice(signal, 'lowpass', sampleRate, maxFreq * 1.25);
  if (minFreq !== undefined) signal = filterTwice(signal, 'highpass', sampleRate, minFreq * 0.6);

  const frameCount =
    signal.length >= frameSize ? 1 + Math.floor((signal.length - frameSize) / hopSize) : 1;
  const times = new Float32Array(frameCount);
  const frequencies = new Float32Array(frameCount);
  const confidences = new Float32Array(frameCount);

  // Optional engines fall back to pitchy if their peer is not installed.
  let perFrame: ((frame: Float32Array) => [number, number]) | null = null;
  if (engine !== 'pitchy') {
    perFrame = await tryAdvancedEngine(engine, sampleRate, frameSize);
  }

  const detector = perFrame ? null : PitchDetector.forFloat32Array(frameSize);
  const frame = new Float32Array(frameSize);

  for (let f = 0; f < frameCount; f++) {
    const start = f * hopSize;
    for (let i = 0; i < frameSize; i++) {
      const idx = start + i;
      frame[i] = idx < signal.length ? signal[idx] : 0;
    }
    times[f] = (start + frameSize / 2) / sampleRate;

    let pitch = 0;
    let clarity = 0;
    if (perFrame) {
      [pitch, clarity] = perFrame(frame);
    } else if (detector) {
      [pitch, clarity] = detector.findPitch(frame, sampleRate);
    }
    let inRegister = (minFreq === undefined || pitch >= minFreq) && (maxFreq === undefined || pitch <= maxFreq);
    // With a top to the register, the fundamental itself has to sound in it.
    if (inRegister && maxFreq !== undefined && pitch > 0 && clarity >= clarityThreshold) {
      inRegister = toneShare(frame, pitch, sampleRate) >= FUNDAMENTAL_SHARE;
    }
    if (clarity >= clarityThreshold && pitch > 0 && inRegister) {
      frequencies[f] = pitch;
      confidences[f] = clarity;
    } else {
      frequencies[f] = 0;
      confidences[f] = clarity;
    }
  }

  return {times, frequencies, confidences};
}

/**
 * Per-frame pitch function from an optional peer, or null when unavailable.
 * Loosely typed (`any`) so the build never needs the peer's types.
 */
async function tryAdvancedEngine(
  engine: PitchEngine,
  sampleRate: number,
  frameSize: number,
): Promise<((frame: Float32Array) => [number, number]) | null> {
  try {
    if (engine === 'pitchfinder') {
      const mod: any = await import('pitchfinder' as string);
      const factory = mod.YIN ?? mod.default?.YIN ?? mod.default;
      const detect = factory({sampleRate});
      return (frame: Float32Array) => {
        const hz = detect(frame);
        return [hz ?? 0, hz ? 1 : 0];
      };
    }
    if (engine === 'aubio') {
      const mod: any = await import('aubiojs' as string);
      const aubio = await (mod.default ?? mod)();
      const pitch = new aubio.Pitch('default', frameSize, frameSize, sampleRate);
      return (frame: Float32Array) => {
        const hz = pitch.do(frame);
        const conf = pitch.getConfidence ? pitch.getConfidence() : hz ? 1 : 0;
        return [hz ?? 0, conf];
      };
    }
  } catch (error) {
    console.warn(`[WebAudio] pitch engine "${engine}" unavailable, falling back to pitchy`, error);
  }
  return null;
}

export interface PitchNoteOptions {
  /**
   * Shortest note kept, in seconds of voiced frames. Default 0.1. The dropouts
   * a note bridges do not count: three stray frames spread over a fifth of a
   * second by the gaps between them are not a note.
   */
  minNoteSeconds?: number;
  /**
   * Longest interruption a note may bridge, in seconds: unvoiced frames, or a
   * run too short to be a note. Default 0.2, which carries a bass note
   * through the kick drums that mask it.
   */
  maxGapSeconds?: number;
  /** How far a frame may sit from the note's running pitch and still belong to it, in cents. Default 60. */
  toleranceCents?: number;
}

/** Equal-tempered pitch number (A4 = 440 Hz = 69), fractional. */
function pitchOf(frequency: number): number {
  return 69 + 12 * Math.log2(frequency / 440);
}

/**
 * Turn a pitch track into notes: runs of voiced frames that stay within
 * `toleranceCents` of the run's own pitch.
 *
 * ```ts
 * const track = await trackPitch(mono, clip.sampleRate, {minFreq: 30, maxFreq: 130}); // the bass line
 * const notes = segmentPitchNotes(track); // [{startSeconds, endSeconds, midi, frequency, cents, confidence}]
 * ```
 *
 * A glide between two notes drifts out of the first note's tolerance and is
 * too short to stand as a note of its own, so it is dropped and the two notes
 * keep their own pitches. A note runs from half a hop before its first frame
 * to half a hop after its last. Two runs of one pitch no further apart than
 * `maxGapSeconds` are one note, so a repeated note needs a longer rest than
 * that to be read as two. Frames of 0 Hz are unvoiced.
 */
export function segmentPitchNotes(track: PitchTrackResult, options: PitchNoteOptions = {}): PitchNote[] {
  const minNote = Math.max(0, options.minNoteSeconds ?? 0.1);
  const maxGap = Math.max(0, options.maxGapSeconds ?? 0.2);
  const tolerance = Math.max(1, options.toleranceCents ?? 60) / 100;
  const {times, frequencies, confidences} = track;
  const frames = Math.min(times.length, frequencies.length);
  if (frames === 0) return [];
  const hop = frames > 1 ? times[1]! - times[0]! : 0;

  interface Run {
    first: number;
    last: number;
    pitches: number[];
    clarity: number;
  }
  const runs: Run[] = [];
  let run: Run | undefined;
  let center = 0;
  for (let frame = 0; frame < frames; frame++) {
    const frequency = frequencies[frame]!;
    if (!(frequency > 0)) continue;
    const pitch = pitchOf(frequency);
    // A run continues over unvoiced frames, but not over a silence longer than the gap.
    if (run && times[frame]! - times[run.last]! > maxGap + hop) run = undefined;
    if (run && Math.abs(pitch - center) <= tolerance) {
      run.last = frame;
      run.pitches.push(pitch);
      run.clarity += confidences[frame] ?? 0;
      // Running mean: the run may settle, but one frame cannot pull it away.
      center += (pitch - center) / run.pitches.length;
    } else {
      run = {first: frame, last: frame, pitches: [pitch], clarity: confidences[frame] ?? 0};
      runs.push(run);
      center = pitch;
    }
  }

  const notes: PitchNote[] = [];
  for (const candidate of runs) {
    const startSeconds = Math.max(0, times[candidate.first]! - hop / 2);
    const endSeconds = times[candidate.last]! + hop / 2;
    // The frames that carry the note, not the span they are spread over: a
    // drum that pulls the pitch aside for a few frames with dropouts between
    // them would otherwise be written as a note of its own.
    const voicedSeconds = frames > 1 ? candidate.pitches.length * hop : endSeconds - startSeconds;
    if (voicedSeconds < minNote - 1e-6) continue;
    const pitch = median(candidate.pitches);
    const midi = Math.round(pitch);
    const previous = notes[notes.length - 1];
    if (previous && previous.midi === midi && startSeconds - previous.endSeconds <= maxGap) {
      // The same pitch across a short dropout is one note.
      previous.endSeconds = endSeconds;
      continue;
    }
    notes.push({
      startSeconds,
      endSeconds,
      midi,
      frequency: 440 * 2 ** ((pitch - 69) / 12),
      cents: Math.round((pitch - midi) * 100) + 0, // + 0: never −0
      confidence: candidate.clarity / candidate.pitches.length,
    });
  }
  return notes;
}
