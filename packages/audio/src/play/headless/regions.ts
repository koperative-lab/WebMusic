// A buffer region played (DEC-145): Audio's part of an arrangement. A region
// of a recording starts at a clock time, from some way into the region when
// the Session joins it part-way, with its offset into the recording, its
// gain and its fades, and stops at its end or when it is let go.
//
// Ownership: the returned stop function owns the source and gain it made;
// the context, the buffer and the destination are borrowed.

/** One sounding of a part of a recording: when it starts, how far in, how long, how loud, its fades and its rate. `playBufferRegion` plays it. */
export interface BufferRegionPlay {
  /** Clock time it starts sounding. */
  readonly when: number;
  /** How far into the region it starts, in seconds: 0 at its start. */
  readonly from: number;
  /** The region's whole length, in seconds. */
  readonly duration: number;
  /** Where the region starts in the recording, in seconds. */
  readonly offset: number;
  readonly gain: number;
  readonly fadeIn: number;
  readonly fadeOut: number;
  /** The rate the Session plays at; 1 by default. */
  readonly rate?: number;
}

/** Play `region` of `buffer` into `destination`; returns what stops it at once. */
export function playBufferRegion(context: BaseAudioContext, destination: AudioNode, buffer: AudioBuffer, region: BufferRegionPlay): () => void {
  const rate = region.rate && region.rate > 0 ? region.rate : 1;
  const left = Math.max(0, region.duration - region.from);
  const start = region.offset + region.from;
  if (left <= 0 || start >= buffer.duration) return () => {};
  const source = context.createBufferSource();
  source.buffer = buffer;
  source.playbackRate.value = rate;
  const gain = context.createGain();
  const level = Math.max(0, region.gain);
  const at = region.when, length = Math.min(left, buffer.duration - start) / rate;
  // Fades over the region's own ends; one entered part-way starts where its fade had got to.
  const inFade = Math.max(0, region.fadeIn - region.from) / rate;
  gain.gain.setValueAtTime(inFade > 0 ? level * Math.min(1, region.from / Math.max(1e-6, region.fadeIn)) : level, at);
  if (inFade > 0) gain.gain.linearRampToValueAtTime(level, at + inFade);
  const outFade = Math.min(region.fadeOut / rate, length);
  if (outFade > 0) { gain.gain.setValueAtTime(level, at + length - outFade); gain.gain.linearRampToValueAtTime(0, at + length); }
  source.connect(gain).connect(destination);
  source.start(at, start, length * rate);
  let stopped = false;
  return () => {
    if (stopped) return;
    stopped = true;
    try { source.stop(); } catch { /* Not started, or already ended. */ }
    source.disconnect(); gain.disconnect();
  };
}
