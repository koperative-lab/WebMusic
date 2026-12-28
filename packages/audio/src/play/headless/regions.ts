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
  /** Seconds over which it rises at its start. Where the two fades overlap, the lower one holds. */
  readonly fadeIn: number;
  /** Seconds over which it falls to its end, or to that of the recording when that is sooner. */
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
  const level = Math.max(0, region.gain), at = region.when;
  // Seconds of the region, from here on. It ends where its recording does when that is sooner, and its fades with it.
  const end = Math.min(region.duration, buffer.duration - region.offset), length = (end - region.from) / rate;
  const fadeIn = Math.max(0, region.fadeIn), fadeOut = Math.max(0, Math.min(region.fadeOut, end));
  // Where the fades overlap the lower one holds: they meet under the full level, and straight ramps draw both exactly.
  const peak = fadeIn + fadeOut > end ? end / (fadeIn + fadeOut) : 1, rises = fadeIn * peak, falls = end - fadeOut * peak;
  const heard = (seconds: number) => level * (seconds < rises ? seconds / fadeIn : seconds > falls ? (end - seconds) / fadeOut : peak);
  const time = (seconds: number) => at + (seconds - region.from) / rate;
  gain.gain.setValueAtTime(heard(region.from), at);
  if (region.from < rises) gain.gain.linearRampToValueAtTime(level * peak, time(rises));
  if (fadeOut > 0) {
    if (falls > Math.max(region.from, rises)) gain.gain.setValueAtTime(level * peak, time(falls));
    gain.gain.linearRampToValueAtTime(0, time(end));
  }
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
