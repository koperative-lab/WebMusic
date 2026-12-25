// ============================================================================
// AudioMeterDisplay — the DOM-free half of `<audio-meter type="…">`.
//
// Eight display types read the same borrowed or owned analyser and reduce
// its windows into one small snapshot per animation frame: a VU reading with
// ballistics, a quasi-peak programme reading, per-channel sample peaks with
// hold and clip, a windowed loudness estimate, a loudness history with gated
// integrated loudness and range, band levels in octaves or thirds of an
// octave, a goniometer point cloud with correlation, balance and width, or a
// tuner's note and cents: each a meter read by a standard. What a probe, a
// freeze or a trigger is for belongs to the Analyze tools — `<audio-spectrum>`,
// `<audio-oscilloscope>`, `<audio-level>`, `<audio-transient>` — and a
// scrolling waveform or spectrogram to `<audio-live>`; the meter keeps
// no display of theirs (DEC-165, DEC-167). A painter
// decides what the snapshot looks like; this class never schedules a frame,
// creates DOM or touches the audio graph.
//
// Measurement honesty: everything here is derived from AnalyserNode windows
// polled from the main thread. Windows overlap or skip according to frame
// cadence, so the VU, loudness and peak values are meter-grade readings, not
// gapless, sample-accurate or certified measurements.
// ============================================================================

import {isSample} from '../../core/dsp/analysis-input';
import {FundamentalTracker} from '../../core/dsp/fundamental';
import {kWeightingBinWeights} from '../../core';
import {LiveScrollBuffer} from '../../core/live-scroll';
import {
  DEFAULT_MAX_HZ, OCTAVE_CENTERS, THIRD_OCTAVE_CENTERS, AUDIO_METER_DISPLAY_TYPES, bandLevels, clamp, decibelsFromLinear, describeFrequency, fractionOf, kWeightingRatio, ppmDeflection, spectralCentroid, stereoCorrelation, stereoField, vuDeflection, vuFromRms, windowLevel, type AudioMeterBandResolution, type AudioMeterDisplayType, type AudioMeterLoudnessMode,
} from '../core/meter-math';

export type {AudioMeterBandResolution, AudioMeterDisplayType, AudioMeterFrequencyScale, AudioMeterLoudnessMode, AudioMeterTrigger} from '../core/meter-math';
import {longWindowSize, type AudioMeterFrequencyInfo, type AudioMeterStereoFrame} from './meter';

export interface AudioMeterDisplayOptions {
  /** Which reduction to run. Default `vu`. */
  type?: AudioMeterDisplayType;
  /** History kept by `history` and the `stereometer`'s correlation, in seconds. Default 4, minimum 0.5. */
  windowSeconds?: number;
  /** Expected capture rate used to size the history ring. Default 60. */
  columnsPerSecond?: number;
  /** `loudness` integration. Default `momentary` (K-weighted, 400 ms). */
  loudnessMode?: AudioMeterLoudnessMode;
  /** Sine level, in dBFS peak, that reads 0 VU and PPM mark 4. Default -18. */
  referenceDbfs?: number;
  /** `rta` bands: `third` (thirds of an octave, 25 Hz to 20 kHz) or `octave` (31.5 Hz to 16 kHz). Default `third`. */
  bands?: AudioMeterBandResolution;
  /** Visual gain applied to `stereometer` points. Default 1.8. */
  gain?: number;
  /** Absolute per-capture decrement of held markers, in normalized scale units. Default 0.012. */
  peakDecay?: number;
}

/** What a display reads from; `AudioMeterController` satisfies this structurally. */
export interface AudioMeterDisplaySource {
  readonly frequencyInfo: AudioMeterFrequencyInfo | undefined;
  readTimeDomain(): Float32Array;
  readFrequency(): Float32Array;
  readFrequencyDecibels(): Float32Array;
  readStereo(): AudioMeterStereoFrame | undefined;
  /**
   * At least the last 80 ms of the signal, in which the `tuner` hears low
   * notes. Without it the tuner reads `readTimeDomain()`, and only the notes
   * that window can hold.
   */
  readLongWindow?(): Float32Array | undefined;
}

interface SnapshotBase {
  /** Capture timestamp in milliseconds, as supplied by the caller. */
  time: number;
  /** Whether the read window carried no signal above the silence floor. */
  silent: boolean;
}

export interface AudioMeterVuSnapshot extends SnapshotBase {
  type: 'vu';
  /** Smoothed reading in VU; `-Infinity` for silence. */
  vu: number;
  /** Needle deflection, 0 at rest to 1 at +3 VU. */
  deflection: number;
  /** Held maximum deflection, decayed per capture. */
  hold: number;
  referenceDbfs: number;
  /** Window sample peak in dBFS; `-Infinity` for silence. */
  peakDbfs: number;
  peakLit: boolean;
  clipLit: boolean;
}

/** One channel of a `peak` display. */
export interface AudioMeterPeakChannel {
  /** `L` and `R` from the stereo branch, or `M` for one summed channel. */
  readonly label: 'L' | 'R' | 'M';
  /** Displayed sample peak in dBFS: instant attack, then a release of 20 dB in 1.7 s. `-Infinity` for silence. */
  readonly peakDbfs: number;
  /** Highest peak of the last 1.5 s, then following the release; `-Infinity` for silence. */
  readonly holdDbfs: number;
  /** Whether a sample reached full scale in the last 2 s. */
  readonly clip: boolean;
}

/** What the peak meter shows now. */
export interface AudioMeterPeakSnapshot extends SnapshotBase {
  type: 'peak';
  /** `L` and `R` with the stereo branch, otherwise one `M` channel. */
  channels: readonly AudioMeterPeakChannel[];
  stereo: boolean;
}

/** What the meter’s loudness history shows now. */
export interface AudioMeterHistorySnapshot extends SnapshotBase {
  type: 'history';
  /** Rows `[momentary, shortTerm]` in LUFS per capture, oldest first; a silent reading is `-Infinity`. */
  history: LiveScrollBuffer;
  /** K-weighted 400 ms loudness now, LUFS. */
  momentary: number;
  /** K-weighted 3 s loudness now, LUFS. */
  shortTerm: number;
  /** Gated programme loudness since the display was cleared (ITU-R BS.1770-4), LUFS; `-Infinity` until a block passes the gates. */
  integrated: number;
  /** Loudness range since the display was cleared (EBU Tech 3342), LU; 0 until two short-term readings pass the gates. */
  range: number;
  stereo: boolean;
}

/** What the tuner shows now. */
export interface AudioMeterTunerSnapshot extends SnapshotBase {
  type: 'tuner';
  /** Fundamental in Hz, held 400 ms after the voice stops; `undefined` while nothing is held. */
  hz: number | undefined;
  /** Nearest equal-tempered note (`A4`); empty while nothing is held. */
  note: string;
  /** That note's MIDI number; `NaN` while nothing is held. */
  midi: number;
  /** Deviation from the note in cents, -50..50, smoothed for the needle. */
  cents: number;
  /** McLeod clarity of the last detection, 0..1. */
  clarity: number;
  /** Whether the reading comes from the latest window rather than the hold. */
  live: boolean;
}

export interface AudioMeterLoudnessSnapshot extends SnapshotBase {
  type: 'loudness';
  mode: AudioMeterLoudnessMode;
  /** Windowed reading: LUFS for K-weighted modes, dBFS RMS otherwise. `-Infinity` for silence. */
  value: number;
  unit: 'LUFS' | 'dB';
  /** Window sample peak in dBFS; `-Infinity` for silence. */
  peakDbfs: number;
  /** Held sample peak in dBFS, decayed per capture; `-Infinity` for silence. */
  peakHoldDbfs: number;
  /** Whether left and right were summed separately (stereo branch attached). */
  stereo: boolean;
}

/** One channel of a `ppm` display. */
export interface AudioMeterPpmChannel {
  readonly label: 'L' | 'R' | 'M';
  /** Quasi-peak reading in dBFS: a 10 ms burst reads within 2 dB, then 24 dB return in 2.8 s. `-Infinity` for silence. */
  readonly dbfs: number;
  /** Needle deflection, 0 at rest to 1 at mark 7. */
  readonly deflection: number;
}

/** What the peak programme meter shows now. */
export interface AudioMeterPpmSnapshot extends SnapshotBase {
  type: 'ppm';
  /** `L` and `R` from the stereo branch, otherwise one `M` channel. */
  channels: readonly AudioMeterPpmChannel[];
  /** The level, in dBFS peak, that reads mark 4. */
  referenceDbfs: number;
  stereo: boolean;
}

/** What the real-time analyser shows now, band by band. */
export interface AudioMeterRtaSnapshot extends SnapshotBase {
  type: 'rta';
  resolution: AudioMeterBandResolution;
  /** Nominal centre frequencies, low to high, up to the analyser's Nyquist. */
  centers: readonly number[];
  /** Each band's level in dB re the analyser's scale, averaged over 125 ms; `-Infinity` for silence. */
  levels: Float32Array;
  /** Each band's highest level of the last 1.5 s, then falling 12 dB/s. */
  holds: Float32Array;
  /** The levels the bars' top and bottom stand for. */
  ceilingDb: number;
  floorDb: number;
}

export interface AudioMeterStereometerSnapshot extends SnapshotBase {
  type: 'stereometer';
  /** Left and right windows, valid until the next capture. Equal for a mono-only source. */
  left: Float32Array;
  right: Float32Array;
  /** Whether the stereo branch supplied separate channels. */
  stereo: boolean;
  /** Smoothed Pearson correlation of the two channels, -1..1; 0 for silence. */
  correlation: number;
  gain: number;
  /** Log-frequency position of the window's spectral centroid in 0..1. */
  hue: number;
  /** Level balance from the channels' RMS, -1 all left … 0 centred … +1 all right; 0 for silence. Smoothed. */
  balance?: number;
  /** Side energy over mid plus side: 0 mono, about 0.5 uncorrelated, 1 out of phase; 0 for silence. Smoothed. */
  width?: number;
  /** Rows `[correlation, balance]` per capture over `windowSeconds`, oldest first. */
  history?: LiveScrollBuffer;
}

export type AudioMeterDisplaySnapshot =
  | AudioMeterVuSnapshot
  | AudioMeterPeakSnapshot
  | AudioMeterLoudnessSnapshot
  | AudioMeterHistorySnapshot
  | AudioMeterPpmSnapshot
  | AudioMeterRtaSnapshot
  | AudioMeterStereometerSnapshot
  | AudioMeterTunerSnapshot;

/** Lowest sample magnitude treated as signal. */
const SILENCE_FLOOR = 1e-5;
/** First-order VU integration: 99 % of a tone burst after ~300 ms. */
const VU_TIME_CONSTANT_MS = 65;
const PEAK_INDICATOR_DBFS = -6;
const CLIP_INDICATOR_LINEAR = 0.9999;
const PEAK_INDICATOR_HOLD_MS = 250;
const CLIP_INDICATOR_HOLD_MS = 1_000;
const CORRELATION_TIME_CONSTANT_MS = 250;
/** Digital peak meter release (IEC 60268-18): 20 dB in 1.7 s. */
const PEAK_RELEASE_DB_PER_SECOND = 20 / 1.7;
const PEAK_HOLD_MS = 1_500;
const PEAK_CLIP_HOLD_MS = 2_000;
/** BS.1770 gating blocks advance every 100 ms; EBU Tech 3342 samples short-term loudness as often. */
const LOUDNESS_BLOCK_STEP_MS = 100;
const ABSOLUTE_GATE_LUFS = -70;
const TUNER_CLARITY = 0.85;
const TUNER_HOLD_MS = 400;
const TUNER_TIME_CONSTANT_MS = 60;
/** A0 to C8, each as flat and as sharp as it can be. */
const TUNER_MIN_HZ = 27.5 * 2 ** (-0.5 / 12);
const TUNER_MAX_HZ = 4_186 * 2 ** (0.5 / 12);
/** Fewer periods than this in the last 40 ms are too few to be sure of a note. */
const TUNER_PERIODS = 3;
/** PPM (EBU/BBC Type IIa): an attack that brings a 10 ms burst within 2 dB, and a return of 24 dB in 2.8 s. */
const PPM_ATTACK_SECONDS = 0.0025;
const PPM_RETURN_DB_PER_SECOND = 24 / 2.8;
const RTA_TIME_CONSTANT_MS = 125;
const RTA_HOLD_MS = 1_500;
const RTA_FALL_DB_PER_SECOND = 12;
const RTA_RANGE_DB = 60;
/** Loudness windows in milliseconds per mode. */
const LOUDNESS_WINDOW_MS: Record<AudioMeterLoudnessMode, number> = {
  momentary: 400,
  'short-term': 3_000,
  'rms-fast': 300,
  'rms-slow': 1_000,
};

function finiteOr(value: number | undefined, fallback: number): number {
  return value === undefined || !Number.isFinite(value) ? fallback : value;
}

/** Windowed mean-square history that answers "the loudness over the last N ms". */
export class LoudnessEstimator {
  #times: number[] = [];
  #weighted: number[] = [];
  #plain: number[] = [];
  readonly #maxWindowMs: number;

  constructor(maxWindowMs = 3_000) {
    this.#maxWindowMs = Math.max(1, maxWindowMs);
  }

  /** Record one window's summed channel energies at `nowMs`. */
  push(nowMs: number, kWeightedMeanSquare: number, meanSquare: number): void {
    this.#times.push(nowMs);
    this.#weighted.push(Math.max(0, kWeightedMeanSquare));
    this.#plain.push(Math.max(0, meanSquare));
    const cutoff = nowMs - this.#maxWindowMs;
    let drop = 0;
    while (drop < this.#times.length && this.#times[drop]! < cutoff) drop += 1;
    if (drop > 0) {
      this.#times.splice(0, drop);
      this.#weighted.splice(0, drop);
      this.#plain.splice(0, drop);
    }
  }

  /**
   * LUFS (`weighting: 'k'`, -0.691 + 10·log10 of the mean K-weighted energy)
   * or dBFS RMS of the windows inside the last `windowMs`. `-Infinity` when
   * nothing was recorded or the window is silent.
   */
  read(nowMs: number, windowMs: number, weighting: 'k' | 'none'): number {
    const cutoff = nowMs - Math.max(1, windowMs);
    const series = weighting === 'k' ? this.#weighted : this.#plain;
    let sum = 0;
    let count = 0;
    for (let index = this.#times.length - 1; index >= 0; index -= 1) {
      if (this.#times[index]! < cutoff) break;
      sum += series[index]!;
      count += 1;
    }
    if (count === 0) return -Infinity;
    const mean = sum / count;
    if (mean <= 0) return -Infinity;
    return weighting === 'k' ? -0.691 + 10 * Math.log10(mean) : 10 * Math.log10(mean);
  }

  get length(): number {
    return this.#times.length;
  }

  clear(): void {
    this.#times = [];
    this.#weighted = [];
    this.#plain = [];
  }
}

/** Decayed hold of a normalized marker. */
class HeldMarker {
  #value = 0;
  update(value: number, decay: number): number {
    this.#value = Math.max(value, this.#value - Math.max(0, decay));
    return this.#value;
  }
  clear(): void {
    this.#value = 0;
  }
}

/** Indicator that stays lit for a hold time after its condition last held. */
class HeldIndicator {
  #until = -Infinity;
  update(lit: boolean, nowMs: number, holdMs: number): boolean {
    if (lit) this.#until = nowMs + holdMs;
    return nowMs < this.#until;
  }
  clear(): void {
    this.#until = -Infinity;
  }
}

/**
 * Loudness values on a 0.1 LU grid from -70 to +10 LUFS: enough to gate a
 * programme of any length and read its percentiles without keeping every
 * block (ITU-R BS.1770-4, EBU Tech 3342).
 */
export class LoudnessHistogram {
  static readonly STEP = 0.1;
  readonly #counts = new Float64Array(Math.round((10 - ABSOLUTE_GATE_LUFS) / LoudnessHistogram.STEP) + 1);
  #total = 0;

  /** Record one reading; one below the -70 LUFS absolute gate, or not finite, is not recorded. */
  add(lufs: number): void {
    if (!(lufs >= ABSOLUTE_GATE_LUFS)) return;
    const index = Math.min(this.#counts.length - 1, Math.round((lufs - ABSOLUTE_GATE_LUFS) / LoudnessHistogram.STEP));
    this.#counts[index]! += 1;
    this.#total += 1;
  }

  get count(): number {
    return this.#total;
  }

  #valueAt(index: number): number {
    return ABSOLUTE_GATE_LUFS + index * LoudnessHistogram.STEP;
  }

  #first(gate: number): number {
    return Math.max(0, Math.ceil((gate - ABSOLUTE_GATE_LUFS) / LoudnessHistogram.STEP - 1e-9));
  }

  /** Energy mean of the readings at or above `gate`, as loudness; `-Infinity` when none are. */
  meanAbove(gate: number): number {
    let energy = 0;
    let count = 0;
    for (let index = this.#first(gate); index < this.#counts.length; index += 1) {
      const n = this.#counts[index]!;
      if (n === 0) continue;
      energy += n * Math.pow(10, (this.#valueAt(index) + 0.691) / 10);
      count += n;
    }
    return count > 0 ? -0.691 + 10 * Math.log10(energy / count) : -Infinity;
  }

  /** The reading at `fraction` (0..1) of those at or above `gate`; `NaN` when none are. */
  percentileAbove(gate: number, fraction: number): number {
    const start = this.#first(gate);
    let count = 0;
    for (let index = start; index < this.#counts.length; index += 1) count += this.#counts[index]!;
    if (count === 0) return Number.NaN;
    const rank = clamp(fraction, 0, 1) * (count - 1);
    let seen = 0;
    for (let index = start; index < this.#counts.length; index += 1) {
      seen += this.#counts[index]!;
      if (seen > rank) return this.#valueAt(index);
    }
    return this.#valueAt(this.#counts.length - 1);
  }

  /** BS.1770 integrated loudness: absolute gate, then a relative gate 10 LU under the absolute-gated mean. */
  integrated(): number {
    const ungated = this.meanAbove(ABSOLUTE_GATE_LUFS);
    return Number.isFinite(ungated) ? this.meanAbove(ungated - 10) : -Infinity;
  }

  /** EBU Tech 3342 loudness range: the 10th to 95th percentile above a gate 20 LU under the absolute-gated mean. */
  range(): number {
    const ungated = this.meanAbove(ABSOLUTE_GATE_LUFS);
    if (!Number.isFinite(ungated)) return 0;
    const gate = ungated - 20;
    const low = this.percentileAbove(gate, 0.1);
    const high = this.percentileAbove(gate, 0.95);
    return Number.isFinite(low) && Number.isFinite(high) ? Math.max(0, high - low) : 0;
  }

  clear(): void {
    this.#counts.fill(0);
    this.#total = 0;
  }
}

/** One channel's peak ballistics. */
class PeakChannelState {
  level = -Infinity;
  hold = -Infinity;
  holdUntil = -Infinity;
  at: number | undefined;
  readonly clip = new HeldIndicator();
}

/**
 * Owns the per-type reduction state behind one meter display. `capture()`
 * reads the source once and returns a snapshot whose typed arrays stay valid
 * until the next capture; the caller paints it immediately.
 */
export class AudioMeterDisplay {
  #type: AudioMeterDisplayType;
  #windowSeconds: number;
  #columnsPerSecond: number;
  #loudnessMode: AudioMeterLoudnessMode;
  #referenceDbfs: number;
  #bands: AudioMeterBandResolution;
  #gain: number;
  #peakDecay: number;

  #history?: LiveScrollBuffer;
  #startedAt?: number;
  #vuRms = 0;
  #vuAt?: number;
  #vuHold = new HeldMarker();
  #peakLit = new HeldIndicator();
  #clipLit = new HeldIndicator();
  #loudness = new LoudnessEstimator();
  #peakHoldDbfs = -Infinity;
  #kWeights?: {bins: number; sampleRate: number; weights: Float32Array};
  #correlation = 0;
  #correlationAt?: number;
  #balance = 0;
  #width = 0;
  #monoRight?: Float32Array;
  #peakChannels: PeakChannelState[] = [];
  #ppmChannels: {level: number; at: number | undefined}[] = [];
  #rta?: {resolution: AudioMeterBandResolution; sampleRate: number; centers: number[]; raw: Float32Array; levels: Float32Array; holds: Float32Array; holdUntil: Float64Array; at: number | undefined};
  #blocks = new LoudnessHistogram();
  #shortTerms = new LoudnessHistogram();
  #blockAt?: number;
  /** The tuner's two readings: of the last 40 ms, and of the long window. */
  #pitch: {size: number; sampleRate: number; detector: FundamentalTracker}[] = [];
  #tuner: {hz: number | undefined; midi: number; cents: number; clarity: number; at: number | undefined; heardAt: number} =
    {hz: undefined, midi: Number.NaN, cents: 0, clarity: 0, at: undefined, heardAt: -Infinity};

  constructor(options: AudioMeterDisplayOptions = {}) {
    this.#type = AUDIO_METER_DISPLAY_TYPES.includes(options.type as AudioMeterDisplayType)
      ? (options.type as AudioMeterDisplayType)
      : 'vu';
    this.#windowSeconds = Math.max(0.5, finiteOr(options.windowSeconds, 4));
    this.#columnsPerSecond = Math.max(1, finiteOr(options.columnsPerSecond, 60));
    this.#loudnessMode = normalizeLoudnessMode(options.loudnessMode);
    this.#referenceDbfs = finiteOr(options.referenceDbfs, -18);
    this.#bands = options.bands === 'octave' ? 'octave' : 'third';
    this.#gain = Math.max(0, finiteOr(options.gain, 1.8));
    this.#peakDecay = Math.max(0, finiteOr(options.peakDecay, 0.012));
  }

  get type(): AudioMeterDisplayType {
    return this.#type;
  }

  get windowSeconds(): number {
    return this.#windowSeconds;
  }

  get loudnessMode(): AudioMeterLoudnessMode {
    return this.#loudnessMode;
  }

  get referenceDbfs(): number {
    return this.#referenceDbfs;
  }

  get bands(): AudioMeterBandResolution {
    return this.#bands;
  }

  get gain(): number {
    return this.#gain;
  }

  get peakDecay(): number {
    return this.#peakDecay;
  }

  /** Whether the current type reads the stereo branch when one is attached. */
  get wantsStereo(): boolean {
    return this.#type === 'stereometer' || this.#type === 'loudness' || this.#type === 'peak' || this.#type === 'history' || this.#type === 'ppm';
  }

  /** Whether the current type reads the long window when one is attached. */
  get wantsLongWindow(): boolean {
    return this.#type === 'tuner';
  }

  /** The current history ring, when the type keeps one. */
  get history(): LiveScrollBuffer | undefined {
    return this.#history;
  }

  /**
   * Change options in place. Omitted fields keep their values. Changing the
   * type, axis or history length clears accumulated state; tuning a trigger,
   * reference or gain does not.
   */
  configure(options: AudioMeterDisplayOptions): void {
    let reset = false;
    if (options.type !== undefined && options.type !== this.#type) {
      this.#type = AUDIO_METER_DISPLAY_TYPES.includes(options.type) ? options.type : 'vu';
      reset = true;
    }
    if (options.windowSeconds !== undefined) {
      const next = Math.max(0.5, finiteOr(options.windowSeconds, 4));
      if (next !== this.#windowSeconds) {
        this.#windowSeconds = next;
        reset = true;
      }
    }
    if (options.loudnessMode !== undefined) this.#loudnessMode = normalizeLoudnessMode(options.loudnessMode);
    if (options.referenceDbfs !== undefined) this.#referenceDbfs = finiteOr(options.referenceDbfs, -18);
    if (options.bands !== undefined) {
      const next = options.bands === 'octave' ? 'octave' : 'third';
      if (next !== this.#bands) {
        this.#bands = next;
        this.#rta = undefined;
      }
    }
    if (options.gain !== undefined) this.#gain = Math.max(0, finiteOr(options.gain, 1.8));
    if (options.peakDecay !== undefined) this.#peakDecay = Math.max(0, finiteOr(options.peakDecay, 0.012));
    if (reset) this.clear();
  }

  /**
   * Let go of every held reading — the VU and level holds, the peak and clip
   * lamps, each channel's peak hold, the band maxima — so each starts again
   * from the next window. History, smoothing and loudness integration go on.
   */
  resetHolds(): void {
    this.#vuHold.clear();
    this.#peakLit.clear();
    this.#clipLit.clear();
    this.#peakHoldDbfs = -Infinity;
    for (const channel of this.#peakChannels) {
      // The hold starts again from the level, which keeps falling as before.
      channel.hold = channel.level;
      channel.holdUntil = -Infinity;
      channel.clip.clear();
    }
    if (this.#rta) {
      this.#rta.holds.fill(-Infinity);
      this.#rta.holdUntil.fill(-Infinity);
    }
  }

  /** Drop accumulated history, holds and smoothing, e.g. on source replacement. */
  clear(): void {
    this.#history = undefined;
    this.#startedAt = undefined;
    this.#vuRms = 0;
    this.#vuAt = undefined;
    this.#vuHold.clear();
    this.#peakLit.clear();
    this.#clipLit.clear();
    this.#loudness.clear();
    this.#peakHoldDbfs = -Infinity;
    this.#correlation = 0;
    this.#correlationAt = undefined;
    this.#balance = 0;
    this.#width = 0;
    this.#peakChannels = [];
    this.#ppmChannels = [];
    this.#rta = undefined;
    this.#blocks.clear();
    this.#shortTerms.clear();
    this.#blockAt = undefined;
    this.#pitch = [];
    this.#tuner = {hz: undefined, midi: Number.NaN, cents: 0, clarity: 0, at: undefined, heardAt: -Infinity};
  }

  /** Read the source once and reduce it for the current type. */
  capture(source: AudioMeterDisplaySource, nowMs: number): AudioMeterDisplaySnapshot {
    const time = Number.isFinite(nowMs) ? nowMs : 0;
    switch (this.#type) {
      case 'loudness': return this.#captureLoudness(source, time);
      case 'peak': return this.#capturePeak(source, time);
      case 'history': return this.#captureHistory(source, time);
      case 'tuner': return this.#captureTuner(source, time);
      case 'ppm': return this.#capturePpm(source, time);
      case 'rta': return this.#captureRta(source, time);
      case 'stereometer': return this.#captureStereometer(source, time);
      default: return this.#captureVu(source, time);
    }
  }

  #captureVu(source: AudioMeterDisplaySource, time: number): AudioMeterVuSnapshot {
    const {meanSquare, peak} = windowLevel(source.readTimeDomain());
    const rms = Math.sqrt(meanSquare);
    const previousAt = this.#vuAt;
    const elapsed = previousAt === undefined ? Infinity : Math.max(0, time - previousAt);
    const alpha = elapsed === Infinity ? 1 : 1 - Math.exp(-elapsed / VU_TIME_CONSTANT_MS);
    this.#vuRms += (rms - this.#vuRms) * alpha;
    this.#vuAt = time;
    const vu = vuFromRms(this.#vuRms, this.#referenceDbfs);
    const deflection = vuDeflection(vu);
    const peakDbfs = decibelsFromLinear(peak);
    return {
      type: 'vu',
      time,
      silent: peak < SILENCE_FLOOR,
      vu,
      deflection,
      hold: this.#vuHold.update(deflection, this.#peakDecay),
      referenceDbfs: this.#referenceDbfs,
      peakDbfs,
      peakLit: this.#peakLit.update(peakDbfs >= PEAK_INDICATOR_DBFS, time, PEAK_INDICATOR_HOLD_MS),
      clipLit: this.#clipLit.update(peak >= CLIP_INDICATOR_LINEAR, time, CLIP_INDICATOR_HOLD_MS),
    };
  }

  #captureLoudness(source: AudioMeterDisplaySource, time: number): AudioMeterLoudnessSnapshot {
    const weighted = this.#loudnessMode === 'momentary' || this.#loudnessMode === 'short-term';
    const {peak, stereo} = this.#measureLoudness(source, time, weighted);
    const peakDbfs = decibelsFromLinear(peak);
    // The hold decays in normalized units of the painted 50 dB scale.
    this.#peakHoldDbfs = Math.max(peakDbfs, this.#peakHoldDbfs - this.#peakDecay * 50);
    return {
      type: 'loudness',
      time,
      silent: peak < SILENCE_FLOOR,
      mode: this.#loudnessMode,
      value: this.#loudness.read(time, LOUDNESS_WINDOW_MS[this.#loudnessMode], weighted ? 'k' : 'none'),
      unit: weighted ? 'LUFS' : 'dB',
      peakDbfs,
      peakHoldDbfs: this.#peakHoldDbfs,
      stereo,
    };
  }

  /**
   * Read one window's channel energies into the loudness estimator, K-weighted
   * when `weighted`; returns the window's sample peak and whether the stereo
   * branch supplied the channels.
   */
  #measureLoudness(source: AudioMeterDisplaySource, time: number, weighted: boolean): {peak: number; stereo: boolean} {
    const info = source.frequencyInfo;
    const stereo = source.readStereo();
    let weights: Float32Array | undefined;
    if (weighted && info) {
      const cached = this.#kWeights;
      if (!cached || cached.bins !== info.frequencyBinCount || cached.sampleRate !== info.sampleRate) {
        this.#kWeights = {
          bins: info.frequencyBinCount,
          sampleRate: info.sampleRate,
          weights: kWeightingBinWeights(info.frequencyBinCount, info.sampleRate),
        };
      }
      weights = this.#kWeights!.weights;
    }
    // The spectrum describes the summed window; its K-weighting ratio is
    // applied to each channel's own energy. Separate channel spectra would
    // cost two more FFT reads for a difference far below meter resolution.
    const spectrum = weights ? source.readFrequencyDecibels() : undefined;
    let meanSquare = 0;
    let peak = 0;
    if (stereo) {
      for (const channel of [stereo.left, stereo.right]) {
        const level = windowLevel(channel);
        meanSquare += level.meanSquare;
        if (level.peak > peak) peak = level.peak;
      }
    } else {
      // A summed mono window stands in for two equal channels: exact for a
      // mono source, up to 3 dB low for wide stereo material.
      const level = windowLevel(source.readTimeDomain());
      meanSquare = level.meanSquare * 2;
      peak = level.peak;
    }
    const kWeighted = spectrum && weights ? meanSquare * kWeightingRatio(spectrum, weights) : meanSquare;
    // K-weighted modes sum the channels (BS.1770); RMS modes report the mean
    // channel energy so a mono source reads the same in both branches.
    this.#loudness.push(time, kWeighted, meanSquare / 2);
    return {peak, stereo: stereo !== undefined};
  }

  #capturePeak(source: AudioMeterDisplaySource, time: number): AudioMeterPeakSnapshot {
    const stereo = source.readStereo();
    const windows = stereo ? [stereo.left, stereo.right] : [source.readTimeDomain()];
    const labels: readonly ('L' | 'R' | 'M')[] = stereo ? ['L', 'R'] : ['M'];
    if (this.#peakChannels.length !== windows.length) this.#peakChannels = windows.map(() => new PeakChannelState());
    let loudest = 0;
    const channels = windows.map((window, index): AudioMeterPeakChannel => {
      const state = this.#peakChannels[index]!;
      const {peak} = windowLevel(window);
      if (peak > loudest) loudest = peak;
      const instant = decibelsFromLinear(peak);
      const elapsed = state.at === undefined ? 0 : Math.max(0, time - state.at) / 1_000;
      state.at = time;
      // Instant attack, then the release; a level released past -120 dBFS is silence.
      const released = state.level - PEAK_RELEASE_DB_PER_SECOND * elapsed;
      state.level = Math.max(instant, released > -120 ? released : -Infinity);
      if (instant >= state.hold) {
        state.hold = instant;
        state.holdUntil = time + PEAK_HOLD_MS;
      } else if (time >= state.holdUntil) {
        state.hold = state.level;
      }
      return {
        label: labels[index]!,
        peakDbfs: state.level,
        holdDbfs: state.hold,
        clip: state.clip.update(peak >= CLIP_INDICATOR_LINEAR, time, PEAK_CLIP_HOLD_MS),
      };
    });
    return {type: 'peak', time, silent: loudest < SILENCE_FLOOR, channels, stereo: stereo !== undefined};
  }

  #captureHistory(source: AudioMeterDisplaySource, time: number): AudioMeterHistorySnapshot {
    const {peak, stereo} = this.#measureLoudness(source, time, true);
    const momentary = this.#loudness.read(time, LOUDNESS_WINDOW_MS.momentary, 'k');
    const shortTerm = this.#loudness.read(time, LOUDNESS_WINDOW_MS['short-term'], 'k');
    const elapsed = this.#seconds(time) * 1_000;
    // One gating block every 100 ms once a whole 400 ms block has been heard,
    // and one short-term reading as often once 3 s have been.
    if (this.#blockAt === undefined || time - this.#blockAt >= LOUDNESS_BLOCK_STEP_MS) {
      this.#blockAt = time;
      if (elapsed >= LOUDNESS_WINDOW_MS.momentary) this.#blocks.add(momentary);
      if (elapsed >= LOUDNESS_WINDOW_MS['short-term']) this.#shortTerms.add(shortTerm);
    }
    const history = this.#ensureHistory(2);
    history.push(this.#seconds(time), [momentary, shortTerm]);
    return {
      type: 'history',
      time,
      silent: peak < SILENCE_FLOOR,
      history,
      momentary,
      shortTerm,
      integrated: this.#blocks.integrated(),
      range: this.#shortTerms.count >= 2 ? this.#shortTerms.range() : 0,
      stereo,
    };
  }

  #captureTuner(source: AudioMeterDisplaySource, time: number): AudioMeterTunerSnapshot {
    const sampleRate = source.frequencyInfo?.sampleRate ?? 0;
    const window = source.readLongWindow?.() ?? source.readTimeDomain();
    const latest = sampleRate > 0 ? window.subarray(-longWindowSize(sampleRate) / 2) : window;
    const {peak} = windowLevel(latest);
    const tuner = this.#tuner;
    const heard = sampleRate > 0 && latest.length >= 64 && peak >= SILENCE_FLOOR * 10
      ? this.#hear(window, latest, sampleRate) : undefined;
    if (heard) {
      const {hz, clarity} = heard;
      const exact = 69 + 12 * Math.log2(hz / 440);
      const midi = Math.round(exact);
      const cents = (exact - midi) * 100;
      const elapsed = tuner.at === undefined ? Infinity : Math.max(0, time - tuner.at);
      // A new note snaps the needle; the same note glides to its reading.
      const alpha = midi !== tuner.midi || elapsed === Infinity ? 1 : 1 - Math.exp(-elapsed / TUNER_TIME_CONSTANT_MS);
      tuner.cents += (cents - tuner.cents) * alpha;
      tuner.midi = midi;
      tuner.hz = hz;
      tuner.clarity = clarity;
      tuner.heardAt = time;
    }
    tuner.at = time;
    if (!heard && time - tuner.heardAt > TUNER_HOLD_MS) {
      if (peak < SILENCE_FLOOR * 10) this.#pitch = [];
      tuner.hz = undefined;
      tuner.midi = Number.NaN;
      tuner.cents = 0;
    }
    const named = tuner.hz === undefined ? undefined : describeFrequency(440 * Math.pow(2, (tuner.midi - 69) / 12));
    return {
      type: 'tuner',
      time,
      silent: peak < SILENCE_FLOOR,
      hz: tuner.hz,
      note: named?.note ?? '',
      midi: tuner.midi,
      cents: clamp(tuner.cents, -50, 50),
      clarity: tuner.clarity,
      live: heard !== undefined,
    };
  }

  /**
   * The note sounding at the end of a window. Its last 40 ms show a change of
   * note at once. Of a low note they hold fewer than three periods, too few to
   * be sure, so the whole window decides there, and they only bridge the
   * moment it takes to fill.
   */
  #hear(window: Float32Array, latest: Float32Array, sampleRate: number): {hz: number; clarity: number} | undefined {
    const read = (index: 0 | 1, samples: Float32Array) => {
      let pitch = this.#pitch[index];
      if (pitch?.size !== samples.length || pitch.sampleRate !== sampleRate) {
        pitch = this.#pitch[index] = {size: samples.length, sampleRate, detector: new FundamentalTracker(samples.length)};
      }
      const {frequency: hz, clarity} = pitch.detector.detect(samples, sampleRate);
      return clarity >= TUNER_CLARITY && hz >= TUNER_MIN_HZ && hz <= TUNER_MAX_HZ ? {hz, clarity} : undefined;
    };
    const periods = (hz: number) => hz * latest.length / sampleRate;
    const quick = read(0, latest);
    if (window.length <= latest.length || (quick && periods(quick.hz) >= TUNER_PERIODS)) return quick;
    const sure = read(1, window.subarray(-2 * latest.length));
    return sure && periods(sure.hz) < 1.1 * TUNER_PERIODS ? sure : quick;
  }

  #capturePpm(source: AudioMeterDisplaySource, time: number): AudioMeterPpmSnapshot {
    const stereo = source.readStereo();
    const windows = stereo ? [stereo.left, stereo.right] : [source.readTimeDomain()];
    const labels: readonly ('L' | 'R' | 'M')[] = stereo ? ['L', 'R'] : ['M'];
    const sampleRate = source.frequencyInfo?.sampleRate ?? 48_000;
    const attack = 1 - Math.exp(-1 / (PPM_ATTACK_SECONDS * sampleRate));
    if (this.#ppmChannels.length !== windows.length) this.#ppmChannels = windows.map(() => ({level: 0, at: undefined}));
    let loudest = 0;
    const channels = windows.map((window, index): AudioMeterPpmChannel => {
      const state = this.#ppmChannels[index]!;
      // The return between captures, log-linear; then the window's samples attack the reading.
      const elapsed = state.at === undefined ? 0 : Math.max(0, time - state.at) / 1_000;
      state.at = time;
      let level = state.level * Math.pow(10, (-PPM_RETURN_DB_PER_SECOND * elapsed) / 20);
      for (let sample = 0; sample < window.length; sample += 1) {
        const magnitude = isSample(window[sample]!) ? Math.abs(window[sample]!) : 0;
        if (magnitude > loudest) loudest = magnitude;
        if (magnitude > level) level += (magnitude - level) * attack;
      }
      state.level = level > SILENCE_FLOOR ? level : 0;
      const dbfs = decibelsFromLinear(state.level);
      return {label: labels[index]!, dbfs, deflection: ppmDeflection(dbfs - this.#referenceDbfs)};
    });
    return {type: 'ppm', time, silent: loudest < SILENCE_FLOOR, channels, referenceDbfs: this.#referenceDbfs, stereo: stereo !== undefined};
  }

  #captureRta(source: AudioMeterDisplaySource, time: number): AudioMeterRtaSnapshot {
    const info = source.frequencyInfo;
    const sampleRate = info?.sampleRate ?? 0;
    const decibels = source.readFrequencyDecibels();
    let state = this.#rta;
    if (!state || state.resolution !== this.#bands || state.sampleRate !== sampleRate) {
      const nyquist = sampleRate > 0 ? sampleRate / 2 : DEFAULT_MAX_HZ;
      const all = this.#bands === 'octave' ? OCTAVE_CENTERS : THIRD_OCTAVE_CENTERS;
      const centers = all.filter((center) => center * (this.#bands === 'octave' ? Math.SQRT2 : Math.pow(2, 1 / 6)) <= nyquist * 1.0001);
      state = this.#rta = {
        resolution: this.#bands, sampleRate, centers,
        raw: new Float32Array(centers.length),
        levels: new Float32Array(centers.length).fill(-Infinity),
        holds: new Float32Array(centers.length).fill(-Infinity),
        holdUntil: new Float64Array(centers.length).fill(-Infinity),
        at: undefined,
      };
    }
    bandLevels(decibels, sampleRate, state.centers, state.resolution, state.raw);
    const elapsed = state.at === undefined ? Infinity : Math.max(0, time - state.at);
    state.at = time;
    // A 125 ms average in power; the hold keeps a band's highest reading 1.5 s, then falls.
    const alpha = elapsed === Infinity ? 1 : 1 - Math.exp(-elapsed / RTA_TIME_CONSTANT_MS);
    let loudest = -Infinity;
    for (let band = 0; band < state.centers.length; band += 1) {
      const now = state.raw[band]!;
      const previous = state.levels[band]!;
      const power = (Number.isFinite(previous) ? Math.pow(10, previous / 10) : 0) * (1 - alpha)
        + (Number.isFinite(now) ? Math.pow(10, now / 10) : 0) * alpha;
      const level = power > 0 ? 10 * Math.log10(power) : -Infinity;
      state.levels[band] = level;
      if (level > loudest) loudest = level;
      if (level >= state.holds[band]! || !Number.isFinite(state.holds[band]!)) {
        state.holds[band] = level;
        state.holdUntil[band] = time + RTA_HOLD_MS;
      } else if (time > state.holdUntil[band]!) {
        const fallen = state.holds[band]! - RTA_FALL_DB_PER_SECOND * (elapsed === Infinity ? 0 : elapsed / 1_000);
        state.holds[band] = Math.max(level, fallen);
      }
    }
    const ceilingDb = (info?.maxDecibels ?? -30) + 10;
    return {
      type: 'rta',
      time,
      silent: !(loudest > ceilingDb - RTA_RANGE_DB),
      resolution: state.resolution,
      centers: state.centers,
      levels: state.levels,
      holds: state.holds,
      ceilingDb,
      floorDb: ceilingDb - RTA_RANGE_DB,
    };
  }

  #captureStereometer(source: AudioMeterDisplaySource, time: number): AudioMeterStereometerSnapshot {
    const stereo = source.readStereo();
    let left: Float32Array;
    let right: Float32Array;
    if (stereo) {
      left = stereo.left;
      right = stereo.right;
    } else {
      left = source.readTimeDomain();
      if (!this.#monoRight || this.#monoRight.length !== left.length) this.#monoRight = new Float32Array(left.length);
      this.#monoRight.set(left);
      right = this.#monoRight;
    }
    const previousAt = this.#correlationAt;
    const elapsed = previousAt === undefined ? Infinity : Math.max(0, time - previousAt);
    const alpha = elapsed === Infinity ? 1 : 1 - Math.exp(-elapsed / CORRELATION_TIME_CONSTANT_MS);
    const instant = stereoCorrelation(left, right);
    this.#correlation += (instant - this.#correlation) * alpha;
    this.#correlationAt = time;
    const leftLevel = windowLevel(left);
    const rightLevel = windowLevel(right);
    const peak = Math.max(leftLevel.peak, rightLevel.peak);
    const {balance, width} = stereoField(left, right, leftLevel.meanSquare, rightLevel.meanSquare);
    this.#balance += (balance - this.#balance) * alpha;
    this.#width += (width - this.#width) * alpha;
    const silent = peak < SILENCE_FLOOR;
    const correlation = silent ? 0 : this.#correlation;
    const history = this.#ensureHistory(2);
    history.push(this.#seconds(time), [correlation, silent ? 0 : this.#balance]);
    return {
      type: 'stereometer',
      time,
      silent,
      left,
      right,
      stereo: stereo !== undefined,
      correlation,
      gain: this.#gain,
      hue: this.#hueOf(source),
      balance: silent ? 0 : this.#balance,
      width: silent ? 0 : this.#width,
      history,
    };
  }

  #hueOf(source: AudioMeterDisplaySource): number {
    const info = source.frequencyInfo;
    if (!info) return 0;
    const centroid = spectralCentroid(source.readFrequency(), info.sampleRate);
    return centroid > 0 ? fractionOf(centroid, 'log') : 0;
  }

  #seconds(time: number): number {
    this.#startedAt ??= time;
    return Math.max(0, (time - this.#startedAt) / 1_000);
  }

  #ensureHistory(rows: number): LiveScrollBuffer {
    const current = this.#history;
    if (current && current.rows === rows && current.windowSeconds === this.#windowSeconds) return current;
    this.#history = new LiveScrollBuffer({
      rows,
      windowSeconds: this.#windowSeconds,
      columnsPerSecond: this.#columnsPerSecond,
    });
    return this.#history;
  }
}

/** Build an {@link AudioMeterDisplay} (the `createX` convention). */
export function createAudioMeterDisplay(options?: AudioMeterDisplayOptions): AudioMeterDisplay {
  return new AudioMeterDisplay(options);
}

function normalizeLoudnessMode(value: unknown): AudioMeterLoudnessMode {
  return value === 'short-term' || value === 'rms-fast' || value === 'rms-slow' ? value : 'momentary';
}
