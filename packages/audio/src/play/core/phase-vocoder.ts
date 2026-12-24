import {createFFT, hannWindow} from '@webmusic/kernel/processor-worklet';
import {continuation} from './waveform-match';

const tau = 2 * Math.PI;

function wrap(angle: number) {
  return angle - tau * Math.round(angle / tau);
}

/**
 * Identity phase locking. Giving every bin in a peak's neighbourhood the
 * same rotation preserves its *input* phase difference from that peak.
 * Split at midpoints, giving a tie to the lower peak. Work in place so a
 * peak that moves one bin on the next frame inherits its previous rotation.
 */
export function lockToPeaks(power: Float64Array, rotation: Float64Array): void {
  let peak = -1, left = 0;
  for (let k = 0; k < power.length; k++) {
    if (power[k] <= (power[k - 1] ?? 0) || power[k] < (power[k + 1] ?? 0)) continue;
    if (peak >= 0) {
      const right = Math.floor((peak + k) / 2) + 1;
      rotation.fill(rotation[peak], left, right);
      left = right;
    }
    peak = k;
  }
  if (peak >= 0) rotation.fill(rotation[peak], left);
}

// Rotating a window can push sound into a fade to silence. If a boundary
// grew louder, ramp back from its original level over at most 4 ms.
// Match each channel's own boundary so a held channel cannot mask a
// faded one. Proportional pairs receive the same relative correction.
function limitEdge(
  input: readonly Float32Array[], output: Float32Array[], count: number, end: boolean,
) {
  const first = end ? output[0].length - 1 : 0;
  for (let c = 0; c < input.length; c++) {
    const original = Math.abs(input[c][end ? input[c].length - 1 : 0]);
    const rendered = Math.abs(output[c][first]);
    if (rendered <= original) continue;
    const reduction = 1 - original / rendered;
    for (let i = 0; i < count; i++) {
      const gain = 1 - reduction * .5 * (1 + Math.cos(Math.PI * i / count));
      output[c][end ? first - i : i] *= gain;
    }
  }
}

/**
 * Offline STFT with a fixed synthesis hop and a variable analysis hop.
 * Kernel's FFT and periodic Hann window are shared by all channels. Its
 * fixed-hop spectral frame driver cannot advance the two clocks separately.
 */
export function renderPhaseVocoder(
  input: readonly Float32Array[], output: Float32Array[], sampleRate: number,
  sourceAt: (outputFrame: number) => number, phaseLocking: boolean,
  // Hybrid mode takes the attacks out of the sound. Reading the ends in the
  // same way keeps an attack near one of them from returning beyond it.
  read: (channel: number, frame: number) => number = (channel, frame) => input[channel][frame],
): void {
  const length = input[0].length;
  const frames = output[0].length;
  // Aim for 160 ms to separate neighbouring bass partials. Shorten the
  // window for brief excerpts, keeping the FFT size a power of two.
  const target = Math.min(sampleRate * .16, length);
  const size = 2 ** Math.max(5, Math.min(14, Math.round(Math.log2(target))));
  const half = size / 2, hop = size / 8;
  const fft = createFFT(size);
  const window = hannWindow(size);
  const spectra = input.map(() => ({
    real: new Float32Array(size), imag: new Float32Array(size),
    prevReal: new Float32Array(half + 1), prevImag: new Float32Array(half + 1),
  }));
  const power = new Float64Array(half + 1);
  const crossReal = new Float64Array(half + 1);
  const crossImag = new Float64Array(half + 1);
  const rotation = new Float64Array(half + 1);
  const frequency = Float64Array.from(power, (_, k) => tau * k / size);
  let previous = 0;

  // The windows at both ends reach past the clip. Let them see a sound that
  // goes on there: a step or a turned phase would spread back into the clip.
  const reach = Math.min(length, Math.round(sampleRate * .07));
  const beyond = (frame: (i: number) => number) => continuation(
    input.map((_, c) => Float32Array.from({length: reach}, (_, i) => read(c, frame(i)))), half, sampleRate,
  );
  const before = beyond(i => reach - 1 - i), after = beyond(i => length - reach + i);

  for (let out = 0; out < frames; out += hop) {
    const centre = Math.min(length - 1, Math.round(sourceAt(out)));
    const step = centre - previous;
    power.fill(0);
    crossReal.fill(0);
    crossImag.fill(0);
    for (let c = 0; c < input.length; c++) {
      const {real, imag, prevReal, prevImag} = spectra[c];
      for (let i = 0; i < size; i++) {
        const p = centre + i - half;
        real[i] = window[i] * (p < 0 ? before[c][-p - 1] : p < length ? read(c, p) : after[c][p - length]);
      }
      imag.fill(0);
      fft.forward(real, imag);
      // Sum X[n] * conjugate(X[n-1]) across channels. Opposite polarity
      // reinforces the phase estimate, even if a mono mix would be silent.
      for (let k = 0; k <= half; k++) {
        const r = real[k], j = imag[k];
        power[k] += r * r + j * j;
        crossReal[k] += r * prevReal[k] + j * prevImag[k];
        crossImag[k] += j * prevReal[k] - r * prevImag[k];
        prevReal[k] = r;
        prevImag[k] = j;
      }
    }

    // Track synthesis phase minus analysis phase. A repeated source centre
    // uses the last frequency estimate, and a new sound starts in phase.
    if (out > 0) {
      rotation[0] = 0;
      rotation[half] = (out - centre) % 2 === 0 ? 0 : Math.PI;
      for (let k = 1; k < half; k++) {
        const bin = tau * k / size;
        if (crossReal[k] === 0 && crossImag[k] === 0) {
          frequency[k] = bin;
          rotation[k] = 0;
          continue;
        }
        if (step > 0) {
          const advance = Math.atan2(crossImag[k], crossReal[k]);
          frequency[k] = bin + wrap(advance - bin * step) / step;
        }
        rotation[k] = wrap(rotation[k] + frequency[k] * (hop - step));
      }
      if (phaseLocking) lockToPeaks(power, rotation);
    }

    // Apply one unit phasor per bin to every channel, retaining the stereo
    // phase difference. DC and Nyquist must remain purely real.
    for (let k = 1; k < half; k++) {
      const cos = Math.cos(rotation[k]), sin = Math.sin(rotation[k]);
      for (const {real, imag} of spectra) {
        const r = real[k] * cos - imag[k] * sin;
        const j = real[k] * sin + imag[k] * cos;
        real[k] = real[size - k] = r;
        imag[k] = j;
        imag[size - k] = -j;
      }
    }
    const start = out - half;
    const from = Math.max(0, -start), until = Math.min(size, frames - start);
    for (let c = 0; c < spectra.length; c++) {
      const {real, imag} = spectra[c];
      if ((out - centre) % 2 !== 0) real[half] *= -1;
      imag[0] = imag[half] = 0;
      fft.inverse(real, imag);
      for (let i = from; i < until; i++) output[c][start + i] += real[i] * window[i];
    }
    previous = centre;
  }

  // Sum the actual squared windows at both edges. The eight overlapping
  // Hann windows in the interior have constant squared sum 8 * 3/8.
  const last = Math.floor((frames - 1) / hop) * hop;
  for (let i = 0; i < frames; i++) {
    let weight = 3;
    if (i < half || i + half > last) {
      weight = 0;
      const first = Math.max(0, (Math.floor((i - half) / hop) + 1) * hop);
      for (let centre = first; centre <= last && centre <= i + half; centre += hop) {
        const w = window[i - centre + half];
        weight += w * w;
      }
    }
    for (const channel of output) channel[i] /= weight;
  }
  const fade = Math.min(Math.round(sampleRate * .004), Math.floor(frames / 2));
  limitEdge(input, output, fade, false);
  limitEdge(input, output, fade, true);
}
