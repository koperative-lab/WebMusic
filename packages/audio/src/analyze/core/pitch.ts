// ============================================================================
// trackPitch — per-frame monophonic fundamental-frequency tracking.
//
// Native McLeod pitch tracking over the shared Kernel FFT. The signal is cut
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

import {frameCountOption, numberOption, readable} from '../../core/dsp/analysis-input';
import {
  acceptedPitch, FundamentalTracker, validatePitchInput, validatePitchOptions, type PitchDetectionOptions,
} from '../../core/dsp/fundamental';
import {trackPitchFrames} from '../../core/dsp/pitch';
import {filterTwice, median, nextPowerOfTwo, noteRange} from './signal';
import type {PitchNote, PitchTrackResult} from './types';

/** The former 'pitchy' selector remains a source-compatible alias for native. */
export type PitchEngine = 'native' | 'pitchy' | 'pitchfinder' | 'aubio';

export interface PitchOptions extends PitchDetectionOptions {
  /** Native Kernel FFT analysis by default. */
  engine?: PitchEngine;
  /**
   * Sample count from 2 to 32768. The native default grows from 2048 with
   * the sample rate and the period of the lowest requested frequency.
   */
  frameSize?: number;
  /** Samples between successive frames. Default floor(frameSize / 4), at least 1. */
  hopSize?: number;
  /**
   * Lowest pitch to follow, in hertz, with the whole note nearest to it. The
   * signal is high-passed below it and lower detections read as unvoiced.
   * Default: no lower limit.
   */
  minFreq?: number;
  /**
   * Highest pitch to follow, in hertz, with the whole note nearest to it. The
   * signal is low-passed above it, so the tracker locks to a fundamental in
   * the register, not to what sounds above it; higher detections read as
   * unvoiced, and so does a pitch whose fundamental carries under 15 % of the
   * frame's power — the note a chord above the register only implies.
   * Default: no upper limit.
   */
  maxFreq?: number;
}

function nativeFrameSize(sampleRate: number, minFrequency?: number) {
  // Keep at least the duration of a 48 kHz frame at higher rates. Rounding
  // up uses the full window available at the same Kernel FFT cost.
  const needed = Math.max(2048 * (sampleRate / 48000), minFrequency ? 2 * (sampleRate / minFrequency) : 0);
  let size = 2048;
  while (size < 32768 && size < needed) size *= 2;
  return size;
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
 * `frequencies[f]` is 0 for unvoiced / sub-threshold frames. The frame loop is
 * the package core's, shared with View's pitch drawing (DEC-169).
 */
export async function trackPitch(
  channel: Float32Array,
  sampleRate: number,
  options: PitchOptions = {},
): Promise<PitchTrackResult> {
  validatePitchInput(channel, sampleRate);
  const engine = options.engine ?? 'native';
  const external = engine === 'pitchfinder' || engine === 'aubio';
  const minFreq = options.minFreq;
  const maxFreq = options.maxFreq;
  if (minFreq !== undefined && !(Number.isFinite(minFreq) && minFreq > 0)) {
    throw new RangeError('trackPitch minFreq must be a positive finite number');
  }
  if (maxFreq !== undefined && !(Number.isFinite(maxFreq) && maxFreq > (minFreq ?? 0))) {
    throw new RangeError('trackPitch maxFreq must be a finite number above minFreq');
  }
  // minFreq/maxFreq select and filter a register in a mix. The native
  // minFrequency/maxFrequency options just gate the pitch estimate.
  const [lowest, highest] = noteRange(minFreq ?? 0, maxFreq ?? Infinity);
  const registerSize = minFreq ? nextPowerOfTwo((PERIODS_IN_WINDOW * sampleRate) / minFreq) : 0;
  const defaultFrame = external ? 2048 : nativeFrameSize(sampleRate, options.minFrequency);
  const frameSize = options.frameSize ?? Math.min(32768, Math.max(defaultFrame, registerSize));
  const hopSize = options.hopSize ?? Math.max(1, Math.floor(frameSize / 4));
  const clarityThreshold = options.clarityThreshold ?? 0.6;
  validatePitchOptions(frameSize, options);
  frameCountOption(hopSize, 'Pitch hopSize');

  // A second pass backwards rejects upper harmonics that mask the bass
  // without moving the attacks. Keep the gentler high-pass below the register
  // to remove rumble without attenuating the lowest fundamental.
  const nyquist = sampleRate / 2;
  let signal = readable(channel);
  if (maxFreq !== undefined && maxFreq * 1.25 < nyquist * 0.9) signal = filterTwice(signal, 'lowpass', sampleRate, maxFreq * 1.25, true);
  if (minFreq !== undefined) signal = filterTwice(signal, 'highpass', sampleRate, minFreq * 0.6);

  const advanced = external ? await tryAdvancedEngine(engine, sampleRate, frameSize) : null;
  const detector = advanced ? undefined : new FundamentalTracker(frameSize, options);
  const detect = (frame: Float32Array): readonly [number, number] => {
    let pitch: number, clarity: number;
    if (advanced) {
      const [hz, confidence] = advanced(frame);
      clarity = Number.isFinite(confidence) ? Math.max(0, Math.min(1, confidence)) : 0;
      pitch = acceptedPitch(hz, clarity, options);
    } else {
      // Correlate only observed samples when the whole clip is shorter
      // than one window. Padded silence changes the normalized peak.
      if (signal.length < frame.length) frame = signal;
      ({frequency: pitch, clarity} = detector!.detect(frame, sampleRate));
    }
    let inRegister = pitch >= lowest && pitch <= highest;
    if (inRegister && maxFreq !== undefined && pitch > 0 && clarity >= clarityThreshold) {
      inRegister = toneShare(frame, pitch, sampleRate) >= FUNDAMENTAL_SHARE;
    }
    return [inRegister ? pitch : 0, clarity];
  };
  return trackPitchFrames(signal, sampleRate, {frameSize, hopSize, clarityThreshold, detect});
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
    console.warn(`[WebAudio] pitch engine "${engine}" unavailable, falling back to native pitch detection`, error);
  }
  return null;
}

/** What `segmentPitchNotes` takes to be one note of a pitch track. */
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
  const minNote = Math.max(0, numberOption(options.minNoteSeconds ?? 0.1, 'segmentPitchNotes minNoteSeconds'));
  const maxGap = Math.max(0, numberOption(options.maxGapSeconds ?? 0.2, 'segmentPitchNotes maxGapSeconds'));
  const tolerance = Math.max(1, numberOption(options.toleranceCents ?? 60, 'segmentPitchNotes toleranceCents')) / 100;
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
