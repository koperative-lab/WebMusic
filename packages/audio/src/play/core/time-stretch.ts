import {hannWindow} from '@webmusic/kernel/processor-worklet';
import {renderPhaseVocoder} from './phase-vocoder';

export interface TimeStretchPoint {
  /** First source frame played at this rate, starting at zero. */
  readonly frame: number;
  /** Source frames per output frame. Values above one shorten playback. */
  readonly rate: number;
}

export type TimeStretchAlgorithm = 'ola' | 'wsola' | 'phase-vocoder';

interface Segment extends TimeStretchPoint {
  /** Fractional output position. Only the total output length is rounded. */
  readonly output: number;
}

/** Piecewise constant rates on the original (unstretched) time axis. */
export function stretchMap(length: number, rate: number | readonly TimeStretchPoint[]) {
  const points = typeof rate === 'number' ? [{frame: 0, rate}] : rate;
  if (!Array.isArray(points) || !points.length || points[0]?.frame !== 0) {
    throw new RangeError('The time stretch map must start at input frame zero');
  }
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

// Compare the continuation of the last grain with a candidate. Sum across
// channels before normalizing so even opposite-polarity stereo keeps one lag.
// A symmetric energy denominator also penalizes mismatched levels.
function similarity(channels: readonly Float32Array[], a: number, b: number, hop: number, stride: number) {
  let dot = 0, energy = 0;
  for (const data of channels) {
    for (let i = 0; i < hop; i += stride) {
      const x = data[a + i], y = data[b + i];
      dot += x * y;
      energy += x * x + y * y;
    }
  }
  return energy > 0 ? 2 * dot / energy : 0;
}

// WSOLA: find a matching wave shape near the desired source position.
// Search coarsely, then refine at single-sample resolution. A small cost
// for moving away from the clock prevents wandering on periodic material.
function align(channels: readonly Float32Array[], reference: number, target: number, hop: number) {
  // Search a full 40 ms span so a low bass note can match one full cycle.
  const radius = hop;
  const lo = Math.max(0, target - radius);
  const hi = Math.min(channels[0].length - hop * 2, target + radius);
  const step = Math.max(1, Math.floor(radius / 240));
  const stride = Math.max(1, Math.floor(hop / 160));
  let best = target;
  let score = similarity(channels, reference, target, hop, stride);
  if (score === 1) return target;
  for (let p = lo; p <= hi; p += step) {
    const distance = (p - target) / radius;
    const value = similarity(channels, reference, p, hop, stride) - .005 * distance * distance;
    if (value > score) {
      best = p;
      score = value;
    }
  }
  const start = Math.max(lo, best - step + 1);
  const end = Math.min(hi, best + step - 1);
  score = similarity(channels, reference, target, hop, 1);
  best = target;
  for (let p = start; p <= end; p++) {
    const distance = (p - target) / radius;
    const value = similarity(channels, reference, p, hop, 1) - .005 * distance * distance;
    if (value > score) {
      best = p;
      score = value;
    }
  }
  return best;
}

/** All renderers visit successive window centres on the same output clock. */
export function renderStretch(
  channels: readonly Float32Array[], sampleRate: number, algorithm: TimeStretchAlgorithm,
  segments: readonly Segment[], frames: number, phaseLocking: boolean,
): Float32Array[] {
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
