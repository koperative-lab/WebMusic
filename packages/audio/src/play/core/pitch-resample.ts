import {hannWindow} from '@webmusic/kernel/processor-worklet';

/** Pitch is measured in equal-tempered semitones, independent of transport rate. */
export function pitchRatio(semitones: number): number {
  if (!Number.isFinite(semitones) || Math.abs(semitones) > 24) {
    throw new RangeError('Pitch must be finite and within -24 to 24 semitones.');
  }
  return 2 ** (semitones / 12);
}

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

/** Shorter bounded kernel for the audio thread. Allocate only at preparation. */
export class PitchSampler {
  private readonly table = sharedWindow ??= kernel(10);

  read(data: Float32Array, position: number, step: number, start: number, end: number, loopStart = -1): number {
    const span = end - loopStart;
    if (position >= end) {
      if (loopStart < 0) return 0;
      position = loopStart + (position - end) % span;
    }
    // A larger source step lowers the Nyquist limit in the input. Bound
    // work even for unusual combinations of source and context rates.
    const cutoff = Math.min(1, .84 / step);
    const radius = Math.min(48, 10 / cutoff);
    const first = Math.floor(position - radius) + 1, last = Math.ceil(position + radius);
    let value = 0, norm = 0;
    for (let j = first; j < last; j++) {
      let index = j;
      if (index < start || index >= end) {
        if (loopStart >= 0 && (index >= end || start === loopStart)) {
          index = loopStart + ((index - loopStart) % span + span) % span;
        } else {
          index = Math.min(end - 1, Math.max(start, index));
        }
      }
      const weight = tap(this.table, Math.abs(j - position) * cutoff * resolution);
      value += data[index] * weight;
      norm += weight;
    }
    return value / norm;
  }
}
