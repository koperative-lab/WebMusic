import {createFFT, hannWindow} from '@webmusic/kernel/processor-worklet';

export interface TempoCalibrationResult {
  roundTripSeconds: number;
  confidence: number;
  measurements: number;
}

// Vary the spacing so that an echo beyond the search window cannot appear
// as a consistent short delay on the next sweep.
const SLOTS = [.58, .61, .64, .67, .60];

function consensus(delays: Float64Array, scores: Float64Array): TempoCalibrationResult | {error: string} {
  const hits = [];
  for (let i = 0; i < scores.length; i++) if (scores[i]) hits.push(delays[i]);
  hits.sort((a, b) => a - b);
  const centre = hits[hits.length >> 1];
  const inliers = [];
  let quality = 0;
  for (let i = 0; i < scores.length; i++) {
    if (!scores[i] || Math.abs(delays[i] - centre) > .003) continue;
    inliers.push(delays[i]);
    quality += scores[i];
  }
  if (inliers.length < 3) return {error: 'No consistent calibration return within 500 ms.'};
  inliers.sort((a, b) => a - b);
  const mid = inliers.length >> 1;
  const roundTripSeconds = (inliers[mid] + inliers[(inliers.length - 1) >> 1]) / 2;
  return {roundTripSeconds, confidence: Math.min(1, quality / scores.length), measurements: inliers.length};
}

/** Stream the probe and find its return on the same sample clock. Only lag and score survive each trial. */
export function createTempoCalibration(rate: number) {
  // Average short groups for both the reference and the input. This bounds
  // each matched filter to a 1024-point FFT even at high hardware rates.
  const group = Math.max(1, Math.floor(rate / 14000));
  const hz = rate / group;
  const length = Math.round(.018 * hz);
  const size = 2 ** Math.ceil(Math.log2(2 * length));
  const hop = size / 2;
  const fft = createFFT(size);
  const probe = new Float32Array(length * group);
  const taper = hannWindow(2 * Math.round(probe.length / 8));
  const sweep = (Math.min(4900, .38 * hz) - 650) * rate / probe.length;
  const reference = new Float32Array(size), quadrature = new Float32Array(size);
  for (let i = 0; i < probe.length; i++) {
    const t = i / rate;
    const edge = Math.min(i, probe.length - 1 - i, taper.length / 2);
    probe[i] = .04 * taper[edge] * Math.sin(2 * Math.PI * t * (650 + .5 * sweep * t));
    reference[Math.floor(i / group)] += probe[i] / group;
  }
  let energy = 0;
  for (let i = 0; i < length; i++) energy += reference[i] ** 2;
  fft.forward(reference, quadrature);

  const real = new Float32Array(size), imag = new Float32Array(size);
  const delays = new Float64Array(SLOTS.length), scores = new Float64Array(SLOTS.length);
  const channels = [new Float32Array(size), new Float32Array(size)];
  const threshold = Math.max(.22, 4.2 / Math.sqrt(length));
  let slot = 0, frame = 0, stored = 0, offset = 0, count = 0;

  function correlate(data: Float32Array) {
    // IFFT(input × conjugate(reference)). Only the first half has complete
    // linear overlaps. Slide a matching energy window to normalize each lag.
    real.set(data);
    imag.fill(0);
    fft.forward(real, imag);
    for (let i = 0; i < size; i++) {
      const x = real[i], y = imag[i];
      real[i] = x * reference[i] + y * quadrature[i];
      imag[i] = y * reference[i] - x * quadrature[i];
    }
    fft.inverse(real, imag);
    let power = 0;
    for (let i = 0; i < length; i++) power += data[i] ** 2;
    for (let i = 0; i < hop; i++) {
      const lag = (offset + i) / hz;
      if (lag > .5) break;
      const score = power > length * 1e-12 ? Math.abs(real[i]) / Math.sqrt(energy * power) : 0;
      // Resolve the local peak of either polarity. Prefer a clear direct
      // path to a later room reflection, even when the echo is louder.
      const distance = lag - delays[slot];
      const factor = Math.abs(distance) < .001 ? 1 : distance > 0 ? 1.8 : 1 / 1.8;
      if (score >= threshold && score > factor * scores[slot]) {
        scores[slot] = Math.min(1, score);
        delays[slot] = lag;
      }
      power += data[i + length] ** 2 - data[i] ** 2;
    }
    data.copyWithin(0, hop);
    data.fill(0, hop);
  }

  return (input: Float32Array[], output: Float32Array) => {
    // An input can lack channels while it is silent. Each one that has
    // been heard stays in the search, on the clock of the probe.
    count = Math.max(count, Math.min(2, input.length));
    for (let i = 0; i < output.length; i++) {
      output[i] = frame < probe.length ? probe[frame] : 0;
      for (let c = 0; c < count; c++) channels[c][stored] += (input[c]?.[i] ?? 0) / group;
      frame++;
      if (frame % group === 0 && ++stored === size) {
        for (let c = 0; c < count; c++) correlate(channels[c]);
        offset += hop;
        stored = hop;
      }
      if (frame >= SLOTS[slot] * rate) {
        if (++slot === SLOTS.length) {
          output.fill(0, i + 1);
          return consensus(delays, scores);
        }
        frame = stored = offset = 0;
        for (let c = 0; c < count; c++) channels[c].fill(0);
      }
    }
  };
}
