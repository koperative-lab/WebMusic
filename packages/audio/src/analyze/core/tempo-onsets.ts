import {createFFT, hannWindow} from '@webmusic/kernel/processor-worklet';

export interface Pulse {
  time: number;
  /** Magnitude rise relative to nearby attacks. */
  strength: number;
  /** Fraction of the rise in the bass band. */
  bass: number;
}

// Refine a spectral peak on the PCM clock. Compare short, adjacent
// energy windows to locate the leading edge, including an attack at 0.
function attackFrame(channels: readonly Float32Array[], centre: number, radius: number, span: number): number {
  const lo = Math.max(0, centre - radius);
  const hi = Math.min(channels[0].length - 1, centre + radius);
  let frame = lo, peak = 0;
  for (const data of channels) {
    let before = 0, after = 0;
    for (let i = Math.max(0, lo - span); i < lo; i++) before += data[i] ** 2;
    for (let i = lo; i < Math.min(data.length, lo + span); i++) after += data[i] ** 2;
    for (let i = lo; i <= hi; i++) {
      if (after - before >= peak) {
        peak = after - before;
        frame = i;
      }
      before += data[i] ** 2 - (i < span ? 0 : data[i - span] ** 2);
      after += (i + span >= data.length ? 0 : data[i + span] ** 2) - data[i] ** 2;
    }
  }
  return frame;
}

/**
 * One spectrum of history per channel. Combining positive changes after
 * the FFT preserves attacks even if the channels have opposite polarity.
 * Retain two scalars per hop instead of a whole-clip spectrogram.
 */
export function tempoOnsets(channels: readonly Float32Array[], rate: number): Pulse[] {
  const size = 2 ** Math.max(5, Math.min(13, Math.round(Math.log2(rate * .024))));
  const hop = size / 4, half = size / 2, length = channels[0].length;
  const frames = Math.ceil(length / hop);
  const flux = new Float32Array(frames), low = new Float32Array(frames);
  const fft = createFFT(size), window = hannWindow(size);
  const real = new Float32Array(size), imag = new Float32Array(size);
  const last = channels.map(() => new Float32Array(half + 2));
  let spectrum = new Float32Array(half + 2);
  const bassBin = Math.round(180 * size / rate);
  let maximum = 0;
  for (let f = 0; f < frames; f++) {
    let total = 0, bass = 0;
    for (let c = 0; c < channels.length; c++) {
      const data = channels[c], previous = last[c];
      const start = f * hop - half;
      for (let j = 0; j < size; j++) {
        const i = start + j;
        real[j] = i < 0 || i >= length ? 0 : data[i] * window[j];
      }
      imag.fill(0);
      fft.forward(real, imag);
      let rise = 0, bottom = 0, power = 0;
      for (let k = 1; k <= half; k++) {
        const mag = Math.sqrt(real[k] ** 2 + imag[k] ** 2);
        spectrum[k] = mag;
        // Reject small frequency shifts within a sustained note.
        const delta = Math.max(0, mag - Math.max(previous[k - 1], previous[k], previous[k + 1]));
        rise += delta * delta;
        if (k <= bassBin) bottom += delta * delta;
        power += mag * mag;
      }
      if (rise > power * .0025) {
        total += rise;
        bass += bottom;
      }
      last[c] = spectrum;
      spectrum = previous;
    }
    flux[f] = Math.sqrt(total);
    low[f] = Math.sqrt(bass);
    maximum = Math.max(maximum, flux[f]);
  }

  const pulses: Pulse[] = [];
  const radius = Math.max(3, Math.round(.09 * rate / hop));
  const span = Math.max(1, Math.round(.003 * rate));
  for (let i = 0; i < frames; i++) {
    if (flux[i] <= maximum * .008 || flux[i] <= (flux[i - 1] ?? 0) || flux[i] < (flux[i + 1] ?? 0)) continue;
    const from = Math.max(0, i - radius), to = Math.min(frames, i + radius + 1);
    let mean = 0;
    for (let j = from; j < to; j++) mean += flux[j];
    if (flux[i] * (to - from) < 1.55 * mean) continue;
    const frame = attackFrame(channels, i * hop, half, span);
    // Sum the rise across a window so the accent does not depend on
    // where the attack fell relative to the hop boundary.
    let strength = 0, bass = 0;
    for (let j = Math.max(0, i - 2); j <= Math.min(frames - 1, i + 2); j++) {
      strength += flux[j];
      bass += low[j];
    }
    const pulse = {time: frame / rate, strength, bass: bass / strength};
    const prior = pulses[pulses.length - 1];
    if (!prior || pulse.time - prior.time >= .055) pulses.push(pulse);
    else if (strength > prior.strength) pulses[pulses.length - 1] = pulse;
  }

  // Normalise locally to follow level changes without erasing bar accents.
  const levels = pulses.map(p => p.strength);
  let left = 0, right = 0, sum = 0;
  for (const p of pulses) {
    while (right < pulses.length && pulses[right].time <= p.time + 2) sum += levels[right++];
    while (pulses[left].time < p.time - 2) sum -= levels[left++];
    p.strength = Math.min(3, p.strength * (right - left) / sum);
  }
  return pulses;
}
