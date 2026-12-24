import {createFFT, hannWindow} from '@webmusic/kernel/processor-worklet';

// Flux identifies a short interval. Refine it on the unwindowed signal:
// a sharp increase in slope catches clicks over bass, while a level jump
// also catches softer low-frequency attacks. A steady background must not
// set the threshold for a hit in another channel.
function locate(samples: Float32Array, from: number, until: number, before: number, spacing: number, sampleRate: number) {
  let level = 0, slope = 0;
  for (let i = before; i < from; i++) {
    level = Math.max(level, Math.abs(samples[i]));
    if (i > before) slope = Math.max(slope, Math.abs(samples[i] - samples[i - 1]));
  }
  let peak = 0, edge = 0;
  for (let i = from; i < until; i++) {
    peak = Math.max(peak, Math.abs(samples[i]));
    if (i) edge = Math.max(edge, Math.abs(samples[i] - samples[i - 1]));
  }
  if (!from) {
    // The recording may begin on a hit. Use the crest factor instead of
    // comparing with a later peak, which can itself be a second hit.
    const after = Math.min(samples.length, until + 2 * spacing);
    let energy = 0;
    for (let i = 0; i < after; i++) energy += samples[i] ** 2;
    if (peak * peak * after <= 12 * energy) return until;
  }
  // Slow bass beating can exceed the level gate without a sharp edge.
  // Keep low-frequency attacks that emerge from silence.
  if (level && edge * sampleRate < 2 * Math.PI * 100 * peak) return until;
  if (peak <= 1.55 * level && edge <= 1.55 * slope) return until;
  const amplitude = Math.max(1.35 * level, peak * .15);
  const change = Math.max(1.35 * slope, edge * .15);
  for (let i = from; i < until; i++) {
    if (Math.abs(samples[i]) > amplitude || (i && Math.abs(samples[i] - samples[i - 1]) > change)) return i;
  }
  return until;
}

export function attackWidth(sampleRate: number) {
  return Math.max(8, Math.min(4096, Math.round(sampleRate * .02)));
}

// The steepest step between two samples.
function edge(samples: Float32Array, from: number, until: number) {
  let steepest = 0;
  for (let i = Math.max(1, from); i < Math.min(until, samples.length); i++) {
    steepest = Math.max(steepest, Math.abs(samples[i] - samples[i - 1]));
  }
  return steepest;
}

/**
 * How much of an attack must sound as recorded: half of its width, or as far
 * as the last onset inside it and a little more. The scan reports the strokes
 * of a flam as one attack when they are closer than a width.
 */
export function attackCore(channels: readonly Float32Array[], frame: number, width: number) {
  const step = width >> 3;
  let core = Math.floor(width / 2);
  for (const samples of channels) {
    let before = edge(samples, frame + step, frame + 2 * step);
    let last = edge(samples, frame + 2 * step, frame + 3 * step);
    for (let from = 3 * step; from < width; from += step) {
      const next = edge(samples, frame + from, frame + from + step);
      if (next > 1.5 * Math.max(before, last)) core = Math.max(core, from + 2 * step);
      before = last;
      last = next;
    }
  }
  return core;
}

/**
 * Offline attack anchors in source frames. Keep one previous spectrum per
 * channel so a louder channel cannot mask a quieter one. A shared anchor
 * retains the delays between related channels, including opposite polarity.
 * `progress` is called at the start and after every few seconds of audio.
 */
export function stretchAttacks(
  input: readonly Float32Array[], sampleRate: number, spacing = attackWidth(sampleRate), progress?: () => void,
) {
  const length = input[0].length;
  const size = 2 ** Math.max(5, Math.min(11, Math.round(Math.log2(sampleRate * .016))));
  const half = size / 2, hop = size / 4;
  const fft = createFFT(size), window = hannWindow(size);
  // Give the broadband edge of a quiet hit some weight beside loud bass.
  const weights = Float64Array.from({length: half + 1}, (_, k) => Math.min(1, .04 + k * sampleRate / (size * 3000)));
  const real = new Float32Array(size), imag = new Float32Array(size);
  const history = input.map(() => ({spectrum: new Float64Array(half + 1), average: 0, rising: false, nonzero: 0}));
  let current = new Float64Array(half + 1);
  const attacks: {frame: number; channels: number[]}[] = [];
  let next = 0;
  for (let centre = 0; centre < length + hop; centre += hop) {
    if (progress && centre % (1024 * hop) === 0) progress();
    let candidate = false;
    for (let c = 0; c < input.length; c++) {
      const samples = input[c], state = history[c], previous = state.spectrum;
      // Locate the next occupied frame once per silent run. A silent
      // window has exactly zero flux and clears the previous spectrum.
      let first = Math.max(state.nonzero, centre - half);
      while (first < length && samples[first] === 0) first++;
      state.nonzero = first;
      if (first === length || first >= centre + half) {
        previous.fill(0);
        state.average *= .9;
        state.rising = false;
        continue;
      }
      for (let i = 0; i < size; i++) {
        const p = centre + i - half;
        real[i] = p < 0 || p >= length ? 0 : samples[p] * window[i];
      }
      imag.fill(0);
      fft.forward(real, imag);
      let flux = 0, mass = 0;
      for (let k = 0; k <= half; k++) {
        current[k] = Math.sqrt(real[k] ** 2 + imag[k] ** 2);
        // Ignore energy simply moving between adjacent bins.
        const prior = Math.max(previous[k - 1] ?? 0, previous[k], previous[k + 1] ?? 0);
        mass += weights[k] * current[k];
        flux += weights[k] * Math.max(0, current[k] - prior);
      }
      // Normalize before smoothing so a loud hit cannot raise an absolute
      // threshold above the next quiet hit.
      const novelty = mass ? flux / mass : 0;
      const threshold = .06 + 1.65 * state.average;
      if (novelty > threshold) candidate = true;
      state.rising = novelty > .5 * threshold;
      state.average += .1 * (novelty - state.average);
      state.spectrum = current;
      current = previous;
    }
    const from = Math.max(next, centre - hop), until = Math.min(length, centre + half + hop);
    if (candidate && until > from) {
      // Look back across several bass periods but skip the previous peak.
      const before = Math.max(0, next - Math.floor(spacing / 2), from - 2 * spacing);
      const channels: number[] = [];
      let onset = until;
      for (let c = 0; c < input.length; c++) {
        const frame = locate(input[c], from, until, before, spacing, sampleRate);
        // Include a quieter stereo partner with a simultaneous spectral
        // rise, but leave unrelated steady channels in the vocoder.
        // At the opening, every nonempty spectrum rises against zero.
        // Only the time-domain check can distinguish a hit from a held note.
        if (frame < until || (from > 0 && history[c].rising)) channels.push(c);
        onset = Math.min(onset, frame);
      }
      if (onset < until) {
        attacks.push({frame: onset, channels});
        next = onset + spacing;
      }
    }
  }
  return attacks;
}
