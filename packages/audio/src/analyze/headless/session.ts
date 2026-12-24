// ============================================================================
// AudioAnalysisSession — the incremental analysis driver (digital-audio
// counterpart to ScoreAnalysisSession in @webmusic/score/analyze/headless).
//
// Identical PCM at the same sample rate reuses the cached result. The longest
// common prefix and suffix bound the changed samples for peaks and onsets.
// Pitch, spectrogram and feature frames are recomputed in full so their
// time axes and any history across frame boundaries stay consistent.
//
// Pure (no DOM / audio globals), so the same session runs in a worker or Node.
// ============================================================================

import type { AudioClip, AudioPeaks, PeaksLevel } from "../../core";
import { computePeaks, reduceLevel } from "../core/peaks";
import type { AudioAnalysisResult } from "../core/types";
import {
  analyzeChannels,
  clipPcm,
  type AudioAnalysisOptions,
} from "../core/analyze-clip";

/** Options for an incremental analysis session. */
export type AudioAnalysisSessionOptions = AudioAnalysisOptions;

export interface AudioAnalysisSession {
  /** Run every requested task and return a full result (memoized). */
  analyze(): Promise<AudioAnalysisResult>;
  /**
   * Re-analyze after an edit. Peaks and onsets can reuse unchanged ranges.
   * Other requested tasks recompute over the full clip when the samples change.
   */
  update(editedClip: AudioClip): Promise<AudioAnalysisResult>;
  /** The clip the session is currently analyzing. */
  readonly clip: AudioClip;
}

/** Longest common prefix/suffix of two channel sets, in samples. */
function diffRange(
  a: Float32Array[] | null,
  b: Float32Array[] | null,
): { prefix: number; suffix: number; changed: boolean } {
  if (!a || !b || a.length !== b.length || a.length === 0) {
    return { prefix: 0, suffix: 0, changed: true };
  }
  const lenA = a[0].length;
  const lenB = b[0].length;
  const minLen = Math.min(lenA, lenB);

  let prefix = 0;
  outerPrefix: while (prefix < minLen) {
    for (let c = 0; c < a.length; c++) {
      if (a[c][prefix] !== b[c][prefix]) break outerPrefix;
    }
    prefix++;
  }
  if (prefix === lenA && lenA === lenB) {
    return { prefix, suffix: 0, changed: false };
  }

  let suffix = 0;
  const maxSuffix = minLen - prefix;
  outerSuffix: while (suffix < maxSuffix) {
    for (let c = 0; c < a.length; c++) {
      if (a[c][lenA - 1 - suffix] !== b[c][lenB - 1 - suffix])
        break outerSuffix;
    }
    suffix++;
  }
  return { prefix, suffix, changed: true };
}

class IncrementalAudioAnalysisSession implements AudioAnalysisSession {
  #clip: AudioClip;
  readonly #options: AudioAnalysisSessionOptions;
  #cache?: Awaited<ReturnType<typeof analyzeChannels>>;
  #operationTail: Promise<void> = Promise.resolve();

  constructor(clip: AudioClip, options: AudioAnalysisSessionOptions) {
    this.#clip = clip;
    this.#options = options;
  }

  get clip(): AudioClip {
    return this.#clip;
  }

  analyze(): Promise<AudioAnalysisResult> {
    return this.#serialize(async () => {
      this.#cache ??= await analyzeChannels(clipPcm(this.#clip), this.#clip.sampleRate, this.#options);
      return this.#cache.result;
    });
  }

  update(editedClip: AudioClip): Promise<AudioAnalysisResult> {
    return this.#serialize(async () => {
      const prev = this.#cache;
      // Read the previous samples from the clip we already retain rather than
      // keeping a second copy alive for the session's whole lifetime.
      // `channels()` copies defensively, so a retained copy doubled resident
      // PCM per registered clip (an hour of 44.1 kHz stereo is ~1.2 GB); this
      // copy lives only for the diff.
      const nextChannels = clipPcm(editedClip);
      const sampleRate = editedClip.sampleRate;
      const prevChannels = prev && sampleRate === this.#clip.sampleRate ? clipPcm(this.#clip) : null;
      let peaks: AudioPeaks | undefined;
      let reuse;
      if (prev && prevChannels && nextChannels && prevChannels.length === nextChannels.length) {
        const { prefix, suffix, changed } = diffRange(prevChannels, nextChannels);
        if (!changed) {
          this.#clip = editedClip;
          return prev.result;
        }
        peaks = this.#incrementalPeaks(prev.result.peaks, prevChannels, nextChannels, prefix, suffix);
        if (prev.onsetFrames) reuse = {previous: prev.onsetFrames, prefix, suffix};
      }

      const next = await analyzeChannels(nextChannels, sampleRate, this.#options, peaks, reuse);
      this.#clip = editedClip;
      this.#cache = next;
      return next.result;
    });
  }

  /** Preserve call order so concurrent analyze/update operations cannot corrupt caches. */
  #serialize<Result>(operation: () => Promise<Result>): Promise<Result> {
    const result = this.#operationTail.then(operation, operation);
    this.#operationTail = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }

  /** Splice local edits into the base level when the layout is unchanged. */
  #incrementalPeaks(
    prevPeaks: AudioPeaks,
    prevChannels: Float32Array[],
    nextChannels: Float32Array[],
    prefix: number,
    suffix: number,
  ): AudioPeaks {
    const base = prevPeaks.baseSamplesPerPeak;
    const prevLen = prevChannels[0].length;
    const nextLen = nextChannels[0].length;
    const firstPeak = Math.floor(prefix / base);
    const lastPeak = Math.floor((nextLen - 1 - suffix) / base);
    const end = (lastPeak + 1) * base;
    if (prevLen !== nextLen || (firstPeak === 0 && end >= nextLen)) {
      return computePeaks(
        nextChannels,
        prevPeaks.sampleRate,
        this.#options.peaks,
      );
    }
    const recomputed = computePeaks(
      nextChannels.map((ch) => ch.subarray(firstPeak * base, end)),
      prevPeaks.sampleRate,
      { baseSamplesPerPeak: base, minPeaksPerLevel: lastPeak - firstPeak + 1 },
    );
    return this.#spliceBaseLevel(prevPeaks, recomputed, firstPeak, lastPeak);
  }

  /** Splice recomputed base-level peaks into the cached pyramid, then rebuild coarser levels. */
  #spliceBaseLevel(
    prevPeaks: AudioPeaks,
    recomputed: AudioPeaks,
    firstPeak: number,
    lastPeak: number,
  ): AudioPeaks {
    const channels = prevPeaks.channels;
    const baseLevel = prevPeaks.levels[0];
    const merged = new Int8Array(baseLevel.data);
    const recBase = recomputed.levels[0].data;
    const stride = channels * 2;
    for (let p = firstPeak; p <= lastPeak; p++) {
      const recIndex = (p - firstPeak) * stride;
      const dstIndex = p * stride;
      if (
        recIndex + stride <= recBase.length &&
        dstIndex + stride <= merged.length
      ) {
        for (let k = 0; k < stride; k++)
          merged[dstIndex + k] = recBase[recIndex + k];
      }
    }
    // Rebuild the pyramid from the spliced base level by repeated 2:1 reduction.
    const levels: PeaksLevel[] = [
      { samplesPerPeak: baseLevel.samplesPerPeak, data: merged },
    ];
    // Length-preserving edits keep the configured pyramid depth.
    while (levels.length < prevPeaks.levels.length) {
      levels.push(reduceLevel(levels[levels.length - 1], channels));
    }
    return {
      sampleRate: prevPeaks.sampleRate,
      channels,
      baseSamplesPerPeak: prevPeaks.baseSamplesPerPeak,
      levels,
    };
  }
}

/**
 * Create an incremental audio-analysis session.
 *
 * ```ts
 * const session = createAudioAnalysisSession(clip, {tasks: ['peaks', 'loudness', 'onsets']});
 * const result  = await session.analyze();
 * const result2 = await session.update(editedClip);  // reuses unchanged ranges
 * ```
 */
export function createAudioAnalysisSession(
  clip: AudioClip,
  options: AudioAnalysisSessionOptions = {},
): AudioAnalysisSession {
  return new IncrementalAudioAnalysisSession(clip, options);
}
