import {hannWindow} from '@webmusic/kernel/processor-worklet';
import {renderPhaseVocoder} from './phase-vocoder';
import {stretchAttacks} from './stretch-attacks';
import {align, similarity} from './waveform-match';

// Match the waveform immediately before the attack against a clean earlier
// interval. If periodic, continue that sound underneath the hit. Only the
// difference travels with the attack, leaving e.g. a held bass note intact.
export function predictionLag(input: readonly Float32Array[], start: number, width: number, cleanFrom: number) {
  const reference = start - width;
  if (reference - 3 * width < cleanFrom) return 0;
  const match = align(input, reference, reference - 2 * width, width);
  return similarity(input, reference, match, width, 1) >= .9 ? reference - match : 0;
}

// A long synthesis window can smear a ringing tail backwards into a rest.
// Only gate digital silence shared by every channel. Never gate a quiet bed.
function silenceBefore(input: readonly Float32Array[], hit: number, limit: number) {
  let p = hit;
  while (p > limit) {
    for (const samples of input) if (samples[p - 1] !== 0) return p;
    p--;
  }
  return p;
}

/**
 * Separate native-speed attack grains before the long-window transform.
 * A sparse plan and one shared envelope avoid a second full PCM render.
 */
export function renderHybrid(
  input: readonly Float32Array[], output: Float32Array[], sampleRate: number,
  sourceAt: (frame: number) => number, outputAt: (frame: number) => number, phaseLocking: boolean,
) {
  const width = Math.max(8, Math.min(4096, Math.round(sampleRate * .020)));
  const lead = Math.round(width * .1), release = Math.round(width * .4);
  const hits = stretchAttacks(input, sampleRate, width);
  if (!hits.length) return renderPhaseVocoder(input, output, sampleRate, sourceAt, phaseLocking);

  const rise = hannWindow(lead * 2), fall = hannWindow(release * 2);
  const envelope = new Float32Array(width).fill(1);
  envelope.set(rise.subarray(0, lead));
  envelope.set(fall.subarray(release), width - release);
  const grains = hits.map(({frame: hit, channels}, index) => {
    const start = hit - lead;
    const active = channels.map(c => input[c]);
    const cleanFrom = index ? hits[index - 1].frame - lead + width : 0;
    const rest = silenceBefore(active, hit, cleanFrom);
    const quietFrom = rest === 0 || hit - rest >= lead ? outputAt(rest) : undefined;
    const lag = quietFrom === undefined ? predictionLag(active, start, width, cleanFrom) : 0;
    return {start, anchor: outputAt(hit), lag, quietFrom, channels};
  });

  // The FFT reads overlapping windows and folds both edges. Follow that
  // cursor in either direction, including when switching stereo channels.
  let index = 0;
  renderPhaseVocoder(input, output, sampleRate, sourceAt, phaseLocking, (c, p) => {
    while (index > 0 && p < grains[index].start) index--;
    while (index + 1 < grains.length && p >= grains[index + 1].start) index++;
    const {start, lag, channels} = grains[index];
    const samples = input[c];
    const i = p - start;
    if (i < 0 || i >= width || !channels.includes(c)) return samples[p];
    const prediction = lag ? samples[p - lag] : 0;
    return samples[p] + (prediction - samples[p]) * envelope[i];
  });

  // Restore each residual once on the output clock, with the same offset
  // in all channels. Shorten the release if compression crowds two hits.
  for (let g = 0; g < grains.length; g++) {
    const {start, anchor, lag, quietFrom, channels} = grains[g];
    const dest = anchor - lead;
    if (quietFrom !== undefined) {
      // Taper the preceding tail into a rest. Leave already restored
      // grains alone even when their output anchors are very close.
      const from = Math.max(quietFrom, g ? grains[g - 1].anchor + width - lead : 0);
      const fade = from ? Math.max(0, Math.min(lead, anchor - from)) : 0;
      for (const c of channels) {
        const samples = output[c];
        for (let j = 0; j < fade; j++) samples[from + j] *= 1 - rise[Math.floor(j * lead / fade)];
        samples.fill(0, from + fade, anchor);
      }
    }
    const next = grains[g + 1];
    const span = next ? next.anchor - anchor : width;
    const end = Math.min(width, input[0].length - start, output[0].length - dest);
    const first = quietFrom === undefined ? Math.max(0, -start, -dest) : lead;
    for (let i = first; i < end; i++) {
      let gain = envelope[i];
      if (next && i >= lead) {
        const left = span - (i - lead);
        if (left <= 0) break;
        if (left < release) gain = Math.min(gain, fall[Math.round(left * release / Math.min(span, release))]);
      }
      for (const c of channels) {
        const samples = input[c];
        const prediction = lag ? samples[start + i - lag] : 0;
        if (quietFrom !== undefined) output[c][dest + i] *= 1 - gain;
        output[c][dest + i] += (samples[start + i] - prediction) * gain;
      }
    }
  }
}
