import {hannWindow} from '@webmusic/kernel/processor-worklet';

// One side of a symmetric, Hann-windowed sinc. A table avoids trigonometry
// when a sliding pitch changes the spacing of the filter taps every frame.
const resolution = 512;
function kernel(radius: number) {
  const length = radius * resolution;
  const window = hannWindow(2 * length);
  const table = new Float32Array(length + 1);
  table[0] = 1;
  for (let i = 1; i < length; i++) {
    const angle = Math.PI * i / resolution;
    table[i] = window[length + i] * Math.sin(angle) / angle;
  }
  return table;
}

function tap(table: Float32Array, distance: number) {
  const i = Math.floor(distance);
  if (i >= table.length - 1) return 0;
  return table[i] + (distance - i) * (table[i + 1] - table[i]);
}

/**
 * Offline conversion back to the original sample count. All channels share
 * the same fractional phases and anti-alias cutoff. A centred filter adds
 * no delay. Extend the endpoint samples for incomplete windows.
 */
export function resamplePitch(input: readonly Float32Array[], frames: number, ratio: number): Float32Array[] {
  const output = input.map(() => new Float32Array(frames));
  if (!frames || !input[0].length) return output;
  const cutoff = Math.min(1, .93 / ratio);
  const radius = 32;
  const table = kernel(radius);
  const half = Math.ceil(radius / cutoff);
  const width = 2 * half;
  const bank = new Float32Array(width * resolution);
  for (let phase = 0; phase < resolution; phase++) {
    const offset = phase * width;
    let sum = 0;
    for (let j = 0; j < width; j++) {
      const distance = Math.abs((j + 1 - half) * resolution - phase) * cutoff;
      if (distance < table.length - 1) {
        const value = tap(table, distance);
        bank[offset + j] = value;
        sum += value;
      }
    }
    for (let j = 0; j < width; j++) bank[offset + j] /= sum;
  }
  for (let c = 0; c < input.length; c++) {
    const data = input[c], result = output[c];
    for (let i = 0; i < frames; i++) {
      const phase = Math.round(i * ratio * resolution);
      const first = Math.floor(phase / resolution) - half + 1;
      const offset = (phase % resolution) * width;
      let sample = 0;
      if (first >= 0 && first + width <= data.length) {
        for (let j = 0; j < width; j++) sample += bank[offset + j] * data[first + j];
      } else {
        for (let j = 0; j < width; j++) {
          sample += bank[offset + j] * data[Math.min(data.length - 1, Math.max(0, first + j))];
        }
      }
      result[i] = sample;
    }
  }
  return output;
}

let sharedWindow: Float32Array | undefined;

// A 192 kHz source at +24 semitones into an 8 kHz context consumes 96
// source frames per output frame. Truncating the window at a fixed 48
// frames would leave less than one sinc lobe and leak audible aliases.
const maxStep = 96;

class TapSet {
  readonly weights: Float32Array;
  phase = -1;
  cutoff = 0;
  first = 0;
  count = 0;
  norm = 0;

  constructor(radius: number) {
    this.weights = new Float32Array(2 * radius);
  }

  prepare(table: Float32Array, phase: number, cutoff: number) {
    this.phase = phase;
    this.cutoff = cutoff;
    const radius = Math.min(this.weights.length / 2, 10 / cutoff);
    this.first = Math.floor(phase - radius) + 1;
    this.count = Math.ceil(phase + radius) - this.first;
    let sum = 0;
    for (let j = 0; j < this.count; j++) {
      this.weights[j] = tap(table, Math.abs(this.first + j - phase) * cutoff * resolution);
      sum += this.weights[j];
    }
    this.norm = sum;
  }
}

/** Cache the filter phases of all reads that can overlap (two grains, an
 * attack and the lead into the next one) across channels and integer-rate
 * reads. Allocate only at preparation on the audio thread. */
export class PitchSampler {
  private readonly table = sharedWindow ??= kernel(10);
  private readonly sets: TapSet[];
  private current: TapSet;
  private oldest = 0;

  constructor(peakStep = maxStep) {
    const radius = Math.ceil(10 / Math.min(1, .84 / Math.min(maxStep, peakStep)));
    this.sets = Array.from({length: 4}, () => new TapSet(radius));
    this.current = this.sets[0];
  }

  read(data: Float32Array, position: number, step: number, start: number, end: number, loopStart = -1): number {
    return this.interpolate(data, position, Math.min(1, .84 / step), start, end, loopStart);
  }

  // A fractional WSOLA lag offsets a whole grain without changing its
  // sample rate. Keep the entire passband when no decimation is involved.
  fractional(data: Float32Array, position: number, start: number, end: number): number {
    return this.interpolate(data, position, 1, start, end, -1);
  }

  private select(phase: number, cutoff: number) {
    for (const set of this.sets) {
      if (set.phase === phase && set.cutoff === cutoff) {
        this.current = set;
        return;
      }
    }
    this.oldest = (this.oldest + 1) % this.sets.length;
    this.current = this.sets[this.oldest];
    this.current.prepare(this.table, phase, cutoff);
  }

  private interpolate(data: Float32Array, position: number, cutoff: number, start: number, end: number, loopStart: number): number {
    const span = end - loopStart;
    if (position >= end) {
      if (loopStart < 0) return 0;
      position = loopStart + (position - end) % span;
    }
    const centre = Math.floor(position), phase = position - centre;
    if (phase !== this.current.phase || cutoff !== this.current.cutoff) this.select(phase, cutoff);
    const {count, weights, norm} = this.current;
    const first = centre + this.current.first;
    let value = 0;
    if (first >= start && first + count <= end) {
      for (let j = 0; j < count; j++) value += data[first + j] * weights[j];
      return value / norm;
    }
    for (let j = 0; j < count; j++) {
      let index = first + j;
      if (index < start || index >= end) {
        if (loopStart >= 0 && (index >= end || start === loopStart)) {
          index = loopStart + ((index - loopStart) % span + span) % span;
        } else {
          index = Math.min(end - 1, Math.max(start, index));
        }
      }
      value += data[index] * weights[j];
    }
    return value / norm;
  }
}
