import {BeatGrid} from '../../core';
import {trackBeats} from './beat-tracking';
import type {TempoResult} from './types';

/** The former 'music-tempo' selector remains a source-compatible alias for native. */
export type TempoEngine = 'native' | 'music-tempo' | 'essentia' | 'aubio' | 'realtime';

export interface TempoOptions {
  /** Offline TypeScript analysis by default. */
  engine?: TempoEngine;
  /** Optional constraints in BPM. With neither set, infer candidate intervals from the attacks. */
  minBpm?: number;
  maxBpm?: number;
  /** Constrain bar length to 2–12 beats. Otherwise compare 2, 3 and 4. */
  beatsPerBar?: number;
  /** Reserved. The positional sampleRate is authoritative. */
  sampleRate?: number;
}

/** Validate caller constraints without imposing a search band on the signal. */
export function tempoLimits({minBpm, maxBpm, beatsPerBar}: TempoOptions) {
  if ([minBpm, maxBpm].some(v => v !== undefined && (!Number.isFinite(v) || v <= 0)) ||
      (minBpm !== undefined && maxBpm !== undefined && minBpm > maxBpm)) {
    throw new RangeError('Tempo limits must be finite and positive, with minBpm <= maxBpm.');
  }
  if (beatsPerBar !== undefined && (!Number.isInteger(beatsPerBar) || beatsPerBar < 2 || beatsPerBar > 12)) {
    throw new RangeError('beatsPerBar must be an integer from 2 to 12.');
  }
  return {minBpm: minBpm ?? 0, maxBpm: maxBpm ?? Infinity};
}

/** Accept a multi-channel clip, an array of channels, or one channel. */
type TempoInput = Float32Array | Float32Array[];

function monoMix(input: TempoInput): Float32Array {
  if (input instanceof Float32Array) return input;
  if (input.length === 1) return input[0];
  const length = input[0].length;
  const out = new Float32Array(length);
  for (let c = 0; c < input.length; c++) {
    const ch = input[c];
    for (let i = 0; i < length; i++) out[i] += ch[i];
  }
  const inv = 1 / input.length;
  for (let i = 0; i < length; i++) out[i] *= inv;
  return out;
}

/** Confidence from the regularity of the detected beat intervals (0..1). */
function beatRegularity(beats: number[]): number {
  if (beats.length < 3) return beats.length >= 2 ? 0.5 : 0;
  let mean = 0;
  for (let i = 1; i < beats.length; i++) mean += beats[i] - beats[i - 1];
  mean /= beats.length - 1;
  if (mean <= 0) return 0;
  let variance = 0;
  for (let i = 1; i < beats.length; i++) {
    const d = beats[i] - beats[i - 1] - mean;
    variance += d * d;
  }
  variance /= beats.length - 1;
  const cv = Math.sqrt(variance) / mean; // coefficient of variation
  return Math.max(0, Math.min(1, 1 - cv));
}

function gridFromBeats(bpm: number, beats: number[], durationSeconds: number): TempoResult {
  let grid: BeatGrid;
  if (beats.length > 0) {
    grid = new BeatGrid({bpm, beats});
  } else {
    grid = BeatGrid.fromTempo(bpm > 0 ? bpm : 120, durationSeconds);
  }
  return {bpm, confidence: beatRegularity(beats), grid};
}

/**
 * Analyse one decoded recording. Markers use clip seconds, with optional
 * bar starts drawn from those exact markers. A zero-confidence grid is a
 * timing fallback and must not be treated as a detected pulse.
 */
export async function detectTempo(
  input: TempoInput,
  sampleRate: number,
  options: TempoOptions = {},
): Promise<TempoResult> {
  const channels = Array.isArray(input) ? input : [input];
  const {engine = 'native', beatsPerBar} = options;
  if (!Number.isFinite(sampleRate) || sampleRate <= 0) throw new RangeError('Sample rate must be positive and finite.');
  if (!channels.length || channels.some(c => c.length !== channels[0].length)) {
    throw new RangeError('Tempo analysis requires one or more equal-length channels.');
  }
  const {minBpm, maxBpm} = tempoLimits(options);

  const duration = channels[0].length / sampleRate;
  if (engine === 'essentia' || engine === 'aubio') {
    const advanced = await tryAdvancedEngine(engine, monoMix(input), sampleRate, duration);
    if (advanced) return advanced;
  }

  const result = trackBeats(channels, sampleRate, minBpm, maxBpm, beatsPerBar);
  return result ?? {bpm: 120, confidence: 0, grid: BeatGrid.fromTempo(120, duration)};
}

/**
 * Best-effort advanced engine via an optional peer. Returns null when the peer
 * is not installed (or fails), so the caller can fall back. Typed loosely
 * (`any`) so the build never needs the peer's types.
 */
async function tryAdvancedEngine(
  engine: TempoEngine,
  mono: Float32Array,
  sampleRate: number,
  durationSeconds: number,
): Promise<TempoResult | null> {
  try {
    if (engine === 'essentia') {
      const mod: any = await import('essentia.js' as string);
      const EssentiaCtor = mod.Essentia ?? mod.default?.Essentia ?? mod.default;
      const wasm = mod.EssentiaWASM ?? mod.default?.EssentiaWASM;
      const essentia = new EssentiaCtor(wasm);
      const vector = essentia.arrayToVector(mono);
      const out = essentia.RhythmExtractor2013
        ? essentia.RhythmExtractor2013(vector)
        : essentia.PercivalBpmEstimator(vector);
      const bpm: number = out.bpm ?? out.value ?? 120;
      const beats: number[] = out.ticks ? essentia.vectorToArray(out.ticks) : [];
      return gridFromBeats(bpm, Array.from(beats), durationSeconds);
    }
    if (engine === 'aubio') {
      const mod: any = await import('aubiojs' as string);
      const aubio = await (mod.default ?? mod)();
      const bufSize = 1024;
      const hop = 512;
      const tempo = new aubio.Tempo(bufSize, hop, sampleRate);
      const beats: number[] = [];
      for (let i = 0; i + hop <= mono.length; i += hop) {
        const frame = mono.subarray(i, i + hop);
        if (tempo.do(frame)) beats.push(tempo.getLastMs() / 1000);
      }
      const bpm: number = tempo.getBpm ? tempo.getBpm() : 120;
      return gridFromBeats(bpm, beats, durationSeconds);
    }
  } catch (error) {
    console.warn(`[WebAudio] tempo engine "${engine}" unavailable, falling back to native tempo analysis`, error);
  }
  return null;
}
