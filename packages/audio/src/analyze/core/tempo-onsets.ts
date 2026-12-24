import {createFFT, hannWindow, isSample} from '@webmusic/kernel/processor-worklet';
import {readable} from '../../core/dsp/analysis-input';

export interface Pulse {
  time: number;
  /** Magnitude rise, normalized against nearby attacks for offline tracking. */
  strength: number;
  /** Original rise before local gain matching, for comparing beat accents. */
  rawStrength?: number;
  /** Fraction of the rise in the bass band. */
  bass: number;
  /** A noisy attack can mark a backbeat even when there is little bass. */
  broadband?: boolean;
  /** How many times a live attack exceeds the quiet moments of the last seconds. */
  aboveFloor?: number;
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
 * One decaying peak spectrum per channel. Combining positive changes after
 * the FFT preserves attacks even if the channels have opposite polarity.
 * The offline and streaming paths share the same frame geometry and flux.
 */
function createTempoFlux(rate: number, channelCount: number, contrast = .012) {
  const size = 2 ** Math.max(5, Math.min(13, Math.round(Math.log2(rate * .024))));
  const hop = size / 4, half = size / 2;
  const fft = createFFT(size), window = hannWindow(size);
  const real = new Float32Array(size), imag = new Float32Array(size);
  const last = Array.from({length: channelCount}, () => new Float32Array(half + 2));
  const lastPower = new Float64Array(channelCount);
  const background = new Float64Array(channelCount), spread = new Float64Array(channelCount);
  const smooth = Math.exp(-hop / (.04 * rate));
  const noiseContrast = 1.5 + 6 / Math.sqrt(half);
  // The sum of all rises of the last frame, and the same weighted with the number of bins that carry it.
  const ripple = {rise: 0, bins: 0};
  let spectrum = new Float32Array(half + 2);
  const bassBin = Math.round(180 * size / rate);
  // A sustained bass note can beat against the analysis window. A cymbal
  // spreads a single onset over hundreds of bins. Retain both, but give
  // a simultaneous mid-band articulation a chance to outweigh either.
  const gain = Float32Array.from({length: half + 1}, (_, k) =>
    k <= bassBin ? .5 : Math.min(1, 2000 * size / (k * rate)));
  const release = Math.exp(-hop / (.135 * rate));
  function measure(
    channels: readonly Float32Array[], centre: number, flux: Float32Array, low: Float32Array,
    spreadBins: Float32Array, f: number, draining = false,
  ) {
    const start = centre - half, length = channels[0].length;
    let total = 0, bass = 0, bins = 0, sound = 0;
    ripple.rise = ripple.bins = 0;
    for (let c = 0; c < channels.length; c++) {
      const data = channels[c], previous = last[c];
      for (let j = 0; j < size; j++) {
        const i = start + j;
        real[j] = i < 0 || i >= length ? 0 : data[i] * window[j];
      }
      imag.fill(0);
      fft.forward(real, imag);
      let rise = 0, mass = 0, bottom = 0, power = 0, firstBin = 0, energy = 0, sum = 0;
      for (let k = 1; k <= half; k++) {
        const squared = real[k] ** 2 + imag[k] ** 2;
        const magnitude = Math.sqrt(squared);
        energy += squared;
        sum += magnitude;
        const mag = gain[k] * magnitude;
        // Do not count the recovery from a brief spectral dip as another
        // attack. The envelope and its adjacent bins also tolerate vibrato.
        spectrum[k] = Math.max(mag, previous[k] * release);
        const delta = Math.max(0, mag - Math.max(previous[k - 1], previous[k], previous[k + 1]));
        rise += delta * delta;
        mass += delta;
        if (k === 1) firstBin = rise;
        if (k <= bassBin) bottom += delta * delta;
        power += mag * mag;
      }
      // Low frequencies can drift in and out of the first few bins as
      // their phases change. Demand more contrast for a bass-only rise.
      const threshold = firstBin >= .99 * rise ? .2 : contrast + .06 * (bottom / rise) ** 2;
      // A diffuse background keeps opening individual bins at random.
      // Compare squared mean magnitude with mean power before weighting.
      // When many bins are active, require the attack to lift the level
      // of the whole signal. Small FFTs need more margin for fluctuation.
      const noise = spread[c] > .6 * background[c] && energy < noiseContrast * background[c];
      background[c] = smooth * background[c] + (1 - smooth) * energy;
      spread[c] = smooth * spread[c] + (1 - smooth) * sum ** 2 / half;
      // Zero padding while flushing can spread a held note across bins.
      // Require a real increase in energy in those terminal windows.
      if (!noise && rise > power * threshold && (!draining || power > lastPower[c])) {
        total += rise;
        bass += bottom;
        bins += mass * mass;
      }
      lastPower[c] = power;
      ripple.rise += rise;
      ripple.bins += mass * mass;
      sound += energy;
      // A new entrance after silence has no competing sustain.
      if (!power) spectrum.fill(0);
      last[c] = spectrum;
      spectrum = previous;
    }
    flux[f] = Math.sqrt(total);
    low[f] = Math.sqrt(bass);
    // Effective number of rising bins. A single pitched note occupies
    // only a few, even when it has the same total flux as a snare.
    spreadBins[f] = total ? bins / total : 0;
    // Digital silence is no sound of a room.
    return sound > 1e-10;
  }
  return {hop, measure, ripple};
}

// Sum over the two adjacent hops on each side so the measured accent
// depends less on where the attack fell relative to a frame boundary.
function pulseAt(time: number, flux: Float32Array, low: Float32Array, spreadBins: Float32Array, i: number): Pulse {
  let strength = 0, bass = 0, bins = 0;
  for (let j = Math.max(0, i - 2); j <= Math.min(flux.length - 1, i + 2); j++) {
    strength += flux[j];
    bass += low[j];
    bins += spreadBins[j] * flux[j];
  }
  return {time, strength, bass: bass / strength, broadband: bins >= 24 * strength};
}

const minSpacing = .055;

// A single pitched note can give several close peaks. A new bass attack
// beside a high note can be independent once their accent windows clear.
// Keep the full separation for noise and peaks in the same register.
function separateAttacks(a: Pulse, b: Pulse) {
  const gap = b.time - a.time;
  // The closer the peaks, the stronger the second voice must be.
  // At 30 ms require at least half the stronger rise. Let the extra
  // contrast requirement fall to zero at the normal spacing.
  const overlap = (minSpacing - gap) / (minSpacing - .03);
  return gap >= minSpacing || (gap >= .03 && !a.broadband && !b.broadband &&
    Math.min(a.strength, b.strength) >= .5 * overlap * Math.max(a.strength, b.strength) &&
    Math.max(a.bass, b.bass) >= .55 && Math.min(a.bass, b.bass) < .08);
}

/** Retain three scalars per hop instead of a whole-clip spectrogram. */
export function tempoOnsets(channels: readonly Float32Array[], rate: number): Pulse[] {
  const {hop, measure} = createTempoFlux(rate, channels.length, .02);
  const half = 2 * hop, frames = Math.ceil(channels[0].length / hop);
  const flux = new Float32Array(frames), low = new Float32Array(frames), spreadBins = new Float32Array(frames);
  let maximum = 0;
  channels = channels.map(readable);
  for (let f = 0; f < frames; f++) {
    measure(channels, f * hop, flux, low, spreadBins, f);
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
    const pulse = pulseAt(frame / rate, flux, low, spreadBins, i);
    const prior = pulses[pulses.length - 1];
    if (!prior || separateAttacks(prior, pulse)) pulses.push(pulse);
    else if (pulse.strength > prior.strength) pulses[pulses.length - 1] = pulse;
  }

  normalizePulseLevels(pulses);
  return pulses;
}

// Mutate only an owned onset list. The streaming tracker makes a copy
// to preserve the original levels in its attack history.
export function normalizePulseLevels(pulses: Pulse[]) {
  // Normalise locally to follow level changes. Include neighbouring
  // attacks even at wide spacings so a lone beat keeps its bar accent.
  const levels = pulses.map(p => p.strength);
  let left = 0, right = 0, sum = 0;
  for (let i = 0; i < pulses.length; i++) {
    const p = pulses[i];
    while (right < pulses.length && (right <= i + 2 || pulses[right].time <= p.time + 2)) sum += levels[right++];
    while (left < i - 2 && pulses[left].time < p.time - 2) sum -= levels[left++];
    p.rawStrength = p.strength;
    p.strength = Math.min(3, p.strength * (right - left) / sum);
  }
}

/**
 * One pass over contiguous PCM. Each spectrum needs two future hops of
 * audio. Another two hops confirm a peak and measure its accent. Keep a
 * pending attack only until the next possible attack is 55 ms away.
 */
export class StreamingTempoOnsets {
  private readonly analysis: ReturnType<typeof createTempoFlux>;
  private readonly pcm: Float32Array[];
  private readonly flux: Float32Array;
  private readonly low: Float32Array;
  private readonly spreadBins: Float32Array;
  private readonly span: number;
  private readonly contrast: number;
  private missing: number;
  private samples = 0;
  private frame = 0;
  private pending?: Pulse;
  private ended = false;
  // Mean square of all rises in the spectrum over a twentieth of a second, those of an attack or not, how many
  // bins carry them, and the course of both over the last six seconds, from every third frame.
  private ripple = 0;
  private lifted = 0;
  private weight = 0;
  private readonly fade: number;
  private readonly course: Float32Array;
  private readonly bins: Float32Array;
  private silentAt = -Infinity;

  constructor(private readonly rate: number, channelCount: number, private readonly emit: (pulse: Pulse) => void) {
    this.analysis = createTempoFlux(rate, channelCount);
    const {hop} = this.analysis;
    this.span = Math.max(1, Math.round(.003 * rate));
    // Fewer independent bins in a small FFT give noisier flux estimates.
    this.contrast = Math.max(1.8, 1 + 14 / Math.sqrt(4 * hop));
    // Four hops in the FFT, two older hops and a 3 ms lead-in for attackFrame.
    this.pcm = Array.from({length: channelCount}, () => new Float32Array(6 * hop + this.span));
    const history = Math.max(3, Math.round(.09 * rate / hop));
    this.flux = new Float32Array(history + 3);
    this.low = new Float32Array(this.flux.length);
    this.spreadBins = new Float32Array(this.flux.length);
    this.missing = 2 * hop;
    this.fade = Math.exp(-hop / (.05 * rate));
    this.course = new Float32Array(Math.ceil(2 * rate / hop)).fill(Infinity);
    this.bins = new Float32Array(this.course.length);
  }

  push(channels: readonly Float32Array[]): void {
    if (this.ended) throw new Error('Cannot append samples to a flushed onset detector.');
    const length = channels[0].length;
    for (let i = 0; i < length;) {
      const count = Math.min(this.missing, length - i);
      for (let c = 0; c < channels.length; c++) {
        const src = channels[c], dst = this.pcm[c], start = dst.length - this.missing;
        // A broken sample is silence, as in every analysis. In the running
        // averages it would open the noise gate for the rest of the stream.
        for (let j = 0; j < count; j++) dst[start + j] = isSample(src[i + j]) ? src[i + j] : 0;
      }
      this.samples += count;
      this.missing -= count;
      i += count;
      if (!this.missing) this.advance();
    }
  }

  flush(): void {
    if (this.ended) return;
    this.ended = true;
    const frames = Math.ceil(this.samples / this.analysis.hop);
    while (this.frame < frames + 2) {
      for (const data of this.pcm) data.fill(0, data.length - this.missing);
      this.advance(true);
    }
    if (this.pending) this.emit(this.pending);
    this.pending = undefined;
  }

  // What the room does when nothing is played: only one moment in twenty was quieter. The very quietest
  // one says little, because noise swings by chance. Digital silence is no room, and there is no floor
  // under an attack that comes straight out of it.
  private floor() {
    const known = this.course.filter(x => x < Infinity).sort(), {length} = known;
    if (!length || this.frame - this.silentAt <= 8) return 0;
    const quiet = known[Math.floor(.05 * length)], middle = known[length >> 1], quarter = known[length >> 2];
    let bins = 0, count = 0;
    for (let i = 0; i < this.course.length; i++) if (this.course[i] <= quarter) { bins += this.bins[i]; count++; }
    // Music has loud and quiet moments. The middle ones of steady noise are hardly stronger than its quiet
    // ones. A rumble lies in a few bins only and swings more. The peaks of such a floor are higher.
    const steady = middle < (bins < 4 * count ? 1.7 : 1.35) ** 2 * quiet;
    return (steady ? 1.7 : 1) * Math.sqrt(quiet);
  }

  private pick(centre: number) {
    const {flux, low} = this;
    const i = flux.length - 3;
    if (flux[i] <= flux[i - 1] || flux[i] < flux[i + 1]) return;
    // Keep at least the five-hop accent window in the threshold at
    // startup, with silence for the two missing hops before frame zero.
    const from = Math.max(0, flux.length - 1 - Math.max(4, this.frame));
    let sum = 0;
    for (let j = from; j < flux.length; j++) sum += flux[j];
    if (flux[i] * (flux.length - from) < this.contrast * sum) return;
    const half = 2 * this.analysis.hop, local = half + this.span;
    const at = centre + attackFrame(this.pcm, local, half, this.span) - local;
    if (at < 0 || at >= this.samples) return;
    const pulse = pulseAt(at / this.rate, flux, low, this.spreadBins, i);
    pulse.aboveFloor = flux[i] / this.floor();
    if (this.pending && separateAttacks(this.pending, pulse)) {
      this.emit(this.pending);
      this.pending = undefined;
    }
    if (!this.pending || pulse.strength > this.pending.strength) this.pending = pulse;
  }

  private advance(draining = false) {
    const {hop, measure} = this.analysis;
    const {flux, low} = this;
    const last = flux.length - 1;
    flux.copyWithin(0, 1);
    low.copyWithin(0, 1);
    this.spreadBins.copyWithin(0, 1);
    if (this.frame * hop < this.samples) {
      const {fade} = this, {ripple} = this.analysis;
      const heard = measure(this.pcm, this.pcm[0].length - 2 * hop, flux, low, this.spreadBins, last, draining);
      if (!heard) {
        this.silentAt = this.frame;
        this.ripple = this.lifted = this.weight = 0;
      } else {
        this.ripple = fade * this.ripple + (1 - fade) * ripple.rise;
        this.lifted = fade * this.lifted + (1 - fade) * ripple.bins;
        this.weight = fade * this.weight + 1 - fade;
      }
      if (this.frame % 3 === 0) {
        const i = this.frame / 3 % this.course.length;
        this.course[i] = heard ? this.ripple / this.weight : Infinity;
        this.bins[i] = this.ripple && this.lifted / this.ripple;
      }
    } else flux[last] = low[last] = this.spreadBins[last] = 0;
    const centre = (this.frame - 2) * hop;
    if (centre >= 0) this.pick(centre);
    // The earliest refinement of the next candidate is one hop before
    // this centre. Once that clears the pending attack it is final.
    if (this.pending && (centre - hop) / this.rate >= this.pending.time + minSpacing) {
      this.emit(this.pending);
      this.pending = undefined;
    }
    for (const data of this.pcm) data.copyWithin(0, hop);
    this.missing = hop;
    this.frame++;
  }
}
