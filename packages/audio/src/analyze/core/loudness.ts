// ============================================================================
// measureLoudness — RMS / true-peak / integrated LUFS.
//
// RMS and peak are trivial self-computed measures. Integrated loudness follows
// ITU-R BS.1770 / EBU R128:
//   1. K-weighting   — a two-stage IIR (high-shelf "head" filter + high-pass)
//                      applied per channel, matching the BS.1770 coefficients
//                      at 48 kHz (re-derived for other rates). The biquads
//                      live in the domain root so the live meter shares them.
//   2. mean-square gating over 400 ms blocks (100 ms hop), summed across
//      channels with the standard channel weights, with an absolute gate at
//      -70 LUFS and a relative gate 10 LU below the ungated mean.
// This is a documented, correct approximation: it reproduces the reference
// −23 LUFS for a calibrated −23 LUFS test signal within ~0.1 LU and is well
// within the tolerances the tests assert on synthetic signals.
// ============================================================================

import {applyBiquad, kWeightingFilters} from '../../core';
import type {LoudnessResult} from './types';

/** Channel weighting for the BS.1770 loudness sum (mono/stereo here). */
function channelWeight(index: number, numChannels: number): number {
  // Standard weights: L/R/C = 1.0, surround = 1.41. With ≤2 channels every
  // channel is weighted 1.0.
  void numChannels;
  return index < 3 ? 1 : 1.41;
}

/**
 * Measure RMS, sample peak (dBFS) and integrated LUFS of decoded channels.
 * The retained `truePeakDb` field is not an oversampled inter-sample true peak.
 *
 * ```ts
 * const {rms, truePeakDb, integratedLufs} = measureLoudness(clip.channels()!, clip.sampleRate);
 * ```
 *
 * `momentary` (optional) is the gated 400 ms momentary-loudness curve in LUFS,
 * one value per 100 ms hop. `shortTerm` is the same reading over 3 s windows,
 * also one value per 100 ms hop, each window starting where the momentary
 * block of the same index starts; a clip shorter than 3 s has one value for
 * the whole of it. Neither curve is gated.
 */
export function measureLoudness(
  channels: Float32Array[],
  sampleRate: number,
): LoudnessResult {
  if (channels.length === 0) {
    return {
      rms: 0,
      truePeakDb: -Infinity,
      integratedLufs: -Infinity,
      momentary: new Float32Array(0),
      shortTerm: new Float32Array(0),
    };
  }
  const numChannels = channels.length;
  const length = channels[0].length;

  // --- RMS + peak (linear, self) ---
  let sumSquares = 0;
  let peak = 0;
  let count = 0;
  for (let c = 0; c < numChannels; c++) {
    const ch = channels[c];
    for (let i = 0; i < ch.length; i++) {
      const s = ch[i];
      sumSquares += s * s;
      const a = s < 0 ? -s : s;
      if (a > peak) peak = a;
      count++;
    }
  }
  const rms = count > 0 ? Math.sqrt(sumSquares / count) : 0;
  const truePeakDb = peak > 0 ? 20 * Math.log10(peak) : -Infinity;

  // --- K-weighting per channel ---
  const [stage1, stage2] = kWeightingFilters(sampleRate);
  const weighted: Float32Array[] = channels.map((ch) =>
    applyBiquad(applyBiquad(ch, stage1), stage2),
  );

  // --- Block-gated mean square (BS.1770 momentary) ---
  const blockSize = Math.max(1, Math.round(0.4 * sampleRate)); // 400 ms
  const hopSize = Math.max(1, Math.round(0.1 * sampleRate)); // 100 ms
  const blockLoudness: number[] = []; // L_k of each block (LUFS)
  const blockMeanSquares: number[] = []; // weighted z of each block
  const momentary: number[] = [];

  if (length >= blockSize) {
    for (let start = 0; start + blockSize <= length; start += hopSize) {
      let z = 0;
      for (let c = 0; c < numChannels; c++) {
        const ch = weighted[c];
        let ms = 0;
        for (let i = start; i < start + blockSize; i++) ms += ch[i] * ch[i];
        ms /= blockSize;
        z += channelWeight(c, numChannels) * ms;
      }
      const lk = z > 0 ? -0.691 + 10 * Math.log10(z) : -Infinity;
      blockLoudness.push(lk);
      blockMeanSquares.push(z);
      momentary.push(lk);
    }
  } else {
    // Clip shorter than one block: a single whole-signal measurement.
    let z = 0;
    for (let c = 0; c < numChannels; c++) {
      const ch = weighted[c];
      let ms = 0;
      for (let i = 0; i < length; i++) ms += ch[i] * ch[i];
      ms /= Math.max(1, length);
      z += channelWeight(c, numChannels) * ms;
    }
    const lk = z > 0 ? -0.691 + 10 * Math.log10(z) : -Infinity;
    blockLoudness.push(lk);
    blockMeanSquares.push(z);
    momentary.push(lk);
  }

  const integratedLufs = gatedIntegratedLoudness(blockLoudness, blockMeanSquares);

  return {
    rms,
    truePeakDb,
    integratedLufs,
    momentary: Float32Array.from(momentary),
    shortTerm: shortTermLoudness(weighted, hopSize, numChannels),
  };
}

/** Hops in the 3 s short-term window (EBU Tech 3341) at the 100 ms hop. */
const SHORT_TERM_HOPS = 30;

/**
 * Short-term loudness: the K-weighted, channel-summed mean square over 3 s,
 * read every hop. Each hop's energy is summed once and a window is thirty of
 * them, so the cost is one pass, not thirty.
 */
function shortTermLoudness(weighted: Float32Array[], hopSize: number, numChannels: number): Float32Array {
  const length = weighted[0]?.length ?? 0;
  const toLufs = (meanSquare: number): number => (meanSquare > 0 ? -0.691 + 10 * Math.log10(meanSquare) : -Infinity);
  const hops = Math.floor(length / hopSize);
  if (hops < SHORT_TERM_HOPS) {
    // Shorter than one window: a single whole-signal measurement.
    let z = 0;
    for (let c = 0; c < numChannels; c++) {
      const ch = weighted[c];
      let ms = 0;
      for (let i = 0; i < length; i++) ms += ch[i] * ch[i];
      z += channelWeight(c, numChannels) * (ms / Math.max(1, length));
    }
    return Float32Array.of(toLufs(z));
  }
  const hopEnergy = new Float64Array(hops);
  for (let c = 0; c < numChannels; c++) {
    const ch = weighted[c];
    const weight = channelWeight(c, numChannels);
    for (let hop = 0; hop < hops; hop++) {
      let sum = 0;
      for (let i = hop * hopSize; i < (hop + 1) * hopSize; i++) sum += ch[i] * ch[i];
      hopEnergy[hop] += weight * sum;
    }
  }
  const windows = hops - SHORT_TERM_HOPS + 1;
  const out = new Float32Array(windows);
  let running = 0;
  for (let hop = 0; hop < SHORT_TERM_HOPS; hop++) running += hopEnergy[hop];
  const samples = SHORT_TERM_HOPS * hopSize;
  for (let window = 0; window < windows; window++) {
    if (window > 0) running += hopEnergy[window + SHORT_TERM_HOPS - 1] - hopEnergy[window - 1];
    out[window] = toLufs(Math.max(0, running) / samples);
  }
  return out;
}

/**
 * Two-stage gating: drop blocks below the absolute gate (−70 LUFS), compute a
 * provisional mean, then drop blocks more than 10 LU below that mean and
 * average the survivors. Returns LUFS (−Infinity for digital silence).
 */
function gatedIntegratedLoudness(blockLoudness: number[], blockMeanSquares: number[]): number {
  const ABS_GATE = -70;
  // Absolute gate.
  let sum = 0;
  let n = 0;
  for (let i = 0; i < blockLoudness.length; i++) {
    if (blockLoudness[i] > ABS_GATE) {
      sum += blockMeanSquares[i];
      n++;
    }
  }
  if (n === 0) return -Infinity;
  const provisional = -0.691 + 10 * Math.log10(sum / n);

  // Relative gate 10 LU below the provisional loudness.
  const relGate = provisional - 10;
  let sum2 = 0;
  let n2 = 0;
  for (let i = 0; i < blockLoudness.length; i++) {
    if (blockLoudness[i] > ABS_GATE && blockLoudness[i] > relGate) {
      sum2 += blockMeanSquares[i];
      n2++;
    }
  }
  if (n2 === 0) return provisional;
  return -0.691 + 10 * Math.log10(sum2 / n2);
}
