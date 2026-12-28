import {hannWindow} from '@webmusic/kernel/processor-worklet';
import {readable} from '../../core/dsp/analysis-input';
import {renderHybrid} from './hybrid-stretch';
import type {stretchAttacks} from './stretch-attacks';
import {align} from './waveform-match';
import {renderPhaseVocoder} from './phase-vocoder';

/** A change of speed at a frame of the source. */
export interface TimeStretchPoint {
  /** First source frame played at this rate, starting at zero. */
  readonly frame: number;
  /** Source frames per output frame. Values above one shorten playback. */
  readonly rate: number;
}

/** How a clip is stretched: plain overlap-add, `wsola` with aligned frames, a phase vocoder, or a hybrid that keeps attacks. */
export type TimeStretchAlgorithm = 'ola' | 'wsola' | 'phase-vocoder' | 'hybrid';

interface Segment extends TimeStretchPoint {
  /** Fractional output position. Only the total output length is rounded. */
  readonly output: number;
}

/** Piecewise constant rates on the original (unstretched) time axis. */
export function stretchMap(length: number, rate: number | readonly TimeStretchPoint[]) {
  const points = typeof rate === 'number' ? [{frame: 0, rate}] : rate;
  // Plain JavaScript can pass a string or no rate at all. Name the option
  // rather than a map that the caller never wrote.
  if (!Array.isArray(points)) throw new RangeError('Time stretch rate must be a number or a list of {frame, rate} points');
  if (points[0]?.frame !== 0) throw new RangeError('The time stretch map must start at input frame zero');
  const segments: Segment[] = [];
  let previous = -1;
  for (const point of points) {
    if (!point || !Number.isSafeInteger(point.frame) || point.frame <= previous || (point.frame > 0 && point.frame >= length)) {
      throw new RangeError('Time stretch points must increase strictly within the source');
    }
    const {frame, rate: speed} = point;
    if (!Number.isFinite(speed) || speed <= 0) throw new RangeError('Time stretch rate must be finite and positive');
    previous = frame;
    // Integrate a run of identical rates only once. A marker that leaves
    // the rate unchanged must never move the end of a clip by a sample.
    const last = segments[segments.length - 1];
    if (last?.rate === speed) continue;
    const output = last ? last.output + (frame - last.frame) / last.rate : 0;
    segments.push({frame, rate: speed, output});
  }
  const last = segments[segments.length - 1];
  return {segments, frames: Math.round(last.output + (length - last.frame) / last.rate)};
}

/** All renderers visit successive window centres on the same output clock. */
export function renderStretch(
  channels: readonly Float32Array[], sampleRate: number, algorithm: TimeStretchAlgorithm,
  segments: readonly Segment[], frames: number, phaseLocking: boolean,
  attacks?: ReturnType<typeof stretchAttacks>,
): Float32Array[] {
  // One broken sample would go through a phase vocoder into everything after it.
  channels = channels.map(readable);
  if (segments.every(segment => segment.rate === 1)) return channels.map(channel => channel.slice());
  let index = 0;
  function sourceAt(centre: number): number {
    while (index + 1 < segments.length && segments[index + 1].output <= centre) index++;
    const segment = segments[index];
    return segment.frame + (centre - segment.output) * segment.rate;
  }
  const length = channels[0].length;
  const output = channels.map(() => new Float32Array(frames));
  if (frames === 0) return output;
  if (algorithm === 'hybrid') {
    // Attacks arrive in input order. Keep this inverse cursor independent
    // of the vocoder's output clock and round only the final destination.
    let sourceIndex = 0;
    function outputAt(frame: number) {
      while (sourceIndex + 1 < segments.length && segments[sourceIndex + 1].frame <= frame) sourceIndex++;
      const segment = segments[sourceIndex];
      return Math.min(frames - 1, Math.round(segment.output + (frame - segment.frame) / segment.rate));
    }
    renderHybrid(channels, output, sampleRate, sourceAt, outputAt, phaseLocking, attacks);
    return output;
  }
  if (algorithm === 'phase-vocoder') {
    renderPhaseVocoder(channels, output, sampleRate, sourceAt, phaseLocking);
    return output;
  }

  // OLA and WSOLA read two grains at native pitch. The outgoing window
  // complements the incoming Hann half. Matching lags never move the clock.
  // Leave a complete overlap at each edge and pin the first and last samples.
  const hop = Math.min(Math.max(1, Math.round(sampleRate * .02)), 4096, Math.floor(Math.min(length, frames) / 3));
  if (!hop) {
    for (let c = 0; c < channels.length; c++) {
      for (let i = 0; i < frames; i++) output[c][i] = channels[c][Math.round(i * (length - 1) / Math.max(1, frames - 1))];
    }
    return output;
  }

  const window = hannWindow(2 * hop);
  for (let c = 0; c < channels.length; c++) output[c].set(channels[c].subarray(0, hop));
  let previous = 0;
  for (let out = hop; out < frames; out += hop) {
    // Mapping the full-weight centre keeps attacks near the clock position.
    const source = sourceAt(out + hop);
    const target = Math.max(0, Math.min(length - 2 * hop, Math.round(source) - hop));
    const last = frames - out <= 2 * hop;
    const reference = previous + hop;
    const next = last ? length - (frames - out) :
      algorithm === 'wsola' ? align(channels, reference, target, hop) : target;
    for (let c = 0; c < channels.length; c++) {
      const data = channels[c];
      const dest = output[c];
      for (let i = 0; i < hop; i++) {
        const a = data[reference + i];
        dest[out + i] = a + (data[next + i] - a) * window[i];
      }
      if (last) dest.set(data.subarray(next + hop), out + hop);
    }
    if (last) break;
    previous = next;
  }
  return output;
}
