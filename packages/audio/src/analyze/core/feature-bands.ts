import {melEdges} from './spectrogram';

const MEL_BANDS = 26;
const COEFFICIENTS = 13;

/** Project power onto integer-bin mel triangles, then optionally apply DCT-II. */
export function createMelFeatures(size: number, sampleRate: number, cepstrum: boolean) {
  // The frame-feature convention rounds triangle vertices down. The
  // spectrogram uses the same Hz scale but keeps fractional vertices.
  const edges = Int32Array.from(melEdges(MEL_BANDS, sampleRate), hz =>
    Math.min(size / 2, Math.floor(hz * (size + 1) / sampleRate)));
  const bands = new Float32Array(MEL_BANDS);
  const basis = cepstrum ? Array.from({length: COEFFICIENTS}, (_, k) =>
    Float64Array.from(bands, (_, b) => 2 * Math.cos(Math.PI * k * (b + .5) / MEL_BANDS))) : undefined;

  return (power: Float32Array, out: Record<string, Float32Array[]>) => {
    for (let b = 0; b < bands.length; b++) {
      const left = edges[b], peak = edges[b + 1], right = edges[b + 2];
      // Empty sides at low resolutions contribute zero without a division.
      let energy = 0;
      for (let i = left; i < peak; i++) energy += power[i] * (i - left) / (peak - left);
      for (let i = peak; i < right; i++) energy += power[i] * (right - i) / (right - peak);
      bands[b] = Math.log1p(energy);
    }
    if (out.melBands) out.melBands.push(bands.slice());
    if (basis) {
      const coefficients = new Float32Array(basis.length);
      for (let k = 0; k < basis.length; k++) {
        let sum = 0;
        for (let b = 0; b < bands.length; b++) sum += basis[k][b] * bands[b];
        coefficients[k] = sum;
      }
      out.mfcc.push(coefficients);
    }
  };
}

/** A Gaussian pitch-class bank in semitones, weighted around A5. */
export function createChroma(size: number, sampleRate: number) {
  const bins = size / 2;
  const filters = Array.from({length: 12}, () => new Float32Array(bins));
  for (let i = 0; i < bins; i++) {
    // Model DC one and a half octaves below the first nonzero bin.
    const octave = Math.log2(Math.max(1, i) * sampleRate / size / 440) - (i ? 0 : 1.5);
    const pitch = 9 + 12 * octave;
    const width = i ? 12 * Math.log2(1 + 1 / i) : 18;
    const nearest = pitch - Math.round(pitch);
    let norm = 0;
    for (let pc = 0; pc < 12; pc++) {
      const offset = pitch - pc;
      const distance = offset - 12 * Math.round(offset / 12);
      // Subtract the nearest squared distance before normalizing to keep
      // narrow, high-frequency filters from underflowing together.
      const weight = Math.exp(-2 * (distance ** 2 - nearest ** 2) / width ** 2);
      filters[pc][i] = weight;
      norm += weight * weight;
    }
    const gain = Math.exp(-.125 * (octave - 1) ** 2) / Math.sqrt(norm);
    for (const filter of filters) filter[i] *= gain;
  }

  return (magnitude: Float32Array) => {
    const chroma = new Float32Array(12);
    let peak = 0;
    for (let pc = 0; pc < chroma.length; pc++) {
      let sum = 0;
      const filter = filters[pc];
      for (let i = 0; i < bins; i++) sum += magnitude[i] * filter[i];
      chroma[pc] = sum;
      peak = Math.max(peak, sum);
    }
    if (peak > 0) for (let pc = 0; pc < chroma.length; pc++) chroma[pc] /= peak;
    return chroma;
  };
}

function bark(hz: number): number {
  return 13 * Math.atan(hz / 1315.8) + 3.5 * Math.atan((hz / 7518) ** 2);
}

/** Relative loudness and two descriptors of its distribution over 24 Bark bands. */
export function createBarkFeatures(size: number, sampleRate: number) {
  const bands = new Float64Array(24);
  // Magnitudes already exclude Nyquist. Keep the highest retained bin in
  // the last band. DC belongs to band zero even for a two-sample FFT.
  const bins = size / 2;
  const width = bark((bins - 1) * sampleRate / size) / bands.length;
  const indices = new Uint8Array(bins);
  for (let i = 1; i < bins; i++) {
    const band = Math.ceil(bark(i * sampleRate / size) / width) - 1;
    indices[i] = Math.min(bands.length - 1, Math.max(0, band));
  }
  const sharpness = Float64Array.from(bands, (_, i) => {
    const z = i + 1;
    return z * (z <= 15 ? 1 : .066 * Math.exp(.171 * z));
  });

  return (magnitude: Float32Array, frame: number, out: Record<string, Float32Array>) => {
    bands.fill(0);
    for (let i = 0; i < indices.length; i++) bands[indices[i]] += magnitude[i];
    let total = 0, strongest = 0, weighted = 0;
    for (let i = 0; i < bands.length; i++) {
      const loudness = bands[i] ** .23;
      total += loudness;
      strongest = Math.max(strongest, loudness);
      weighted += loudness * sharpness[i];
    }
    if (out.loudness) out.loudness[frame] = total;
    if (!total) return;
    if (out.perceptualSpread) out.perceptualSpread[frame] = (1 - strongest / total) ** 2;
    if (out.perceptualSharpness) out.perceptualSharpness[frame] = .11 * weighted / total;
  };
}
