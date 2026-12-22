import {createFFT, hannWindow, type FFT} from '@webmusic/kernel/processor-worklet';

function fftSize(samples: number) {
  return 2 ** Math.min(12, Math.max(8, Math.round(Math.log2(samples))));
}

// Only five power-of-two sizes are possible. Kernel FFT plans have no
// scratch state, so tracks can share them and their read-only windows.
const plans = new Map<number, FFT>();
const windows = new Map<number, Float32Array>();
function plan(size: number) {
  let fft = plans.get(size);
  if (!fft) {
    fft = createFFT(size);
    plans.set(size, fft);
  }
  return fft;
}

function interpolate(values: Float32Array, bin: number) {
  const index = Math.floor(bin);
  if (index >= values.length - 1) return values[values.length - 1];
  return values[index] + (bin - index) * (values[index + 1] - values[index]);
}

// Bypass the first 2 ms, then fade the attack into the filter over 3 ms.
// Offline resampling also has taps just before the detected onset.
export function onsetWeight(seconds: number) {
  const dry = Math.min(1, Math.max(0, (.005 - Math.abs(seconds)) / .003));
  return dry * dry * (3 - 2 * dry);
}

export function restoreOnset(output: Float32Array[], frame: number, onset: Float32Array) {
  let peak = 0;
  for (let c = 0; c < output.length; c++) {
    output[c][frame] += onset[c];
    peak = Math.max(peak, Math.abs(output[c][frame]));
  }
  if (peak > 1) for (let c = 0; c < output.length; c++) output[c][frame] /= peak;
}

/** Estimate one log-amplitude envelope from the channel powers. A waveform
 * downmix would lose opposite-polarity voices. Read centred source windows
 * directly from decoded PCM so this analysis never delays the transport. */
class Envelope {
  private readonly fft: FFT;
  private readonly window: Float32Array;
  private readonly real: Float32Array;
  private readonly imag: Float32Array;
  readonly power: Float32Array;
  readonly log: Float32Array;
  readonly hz: number;

  constructor(sampleRate: number) {
    const size = fftSize(.043 * sampleRate);
    this.fft = plan(size);
    let window = windows.get(size);
    if (!window) {
      window = hannWindow(size);
      windows.set(size, window);
    }
    this.window = window;
    this.real = new Float32Array(size);
    this.imag = new Float32Array(size);
    this.log = new Float32Array(size / 2 + 1);
    this.power = new Float32Array(this.log.length);
    this.hz = sampleRate / size;
  }

  measure(source: readonly Float32Array[], position: number, start: number, end: number, loopStart: number): boolean {
    const {real, imag, window, power, log} = this;
    const first = position - real.length / 2;
    power.fill(0);
    // Pack two real channels in one complex transform. Averaging the
    // mirrored bin powers cancels the cross terms even in anti-phase.
    for (let c = 0; c < source.length; c += 2) {
      const left = source[c], right = source[c + 1];
      let audible = false;
      for (let i = 0; i < real.length; i++) {
        let j = first + i;
        if (loopStart >= 0 && (j >= end || (j < start && start === loopStart))) {
          const span = end - loopStart;
          j = loopStart + ((j - loopStart) % span + span) % span;
        }
        if (j < start || j >= end) real[i] = imag[i] = 0;
        else {
          real[i] = left[j] * window[i];
          imag[i] = right ? right[j] * window[i] : 0;
          audible ||= real[i] !== 0 || imag[i] !== 0;
        }
      }
      if (!audible) continue;
      this.fft.forward(real, imag);
      power[0] += real[0] ** 2 + imag[0] ** 2;
      for (let i = 1; i < power.length; i++) {
        const mirror = real.length - i;
        power[i] += .5 * (real[i] ** 2 + imag[i] ** 2 + real[mirror] ** 2 + imag[mirror] ** 2);
      }
    }
    let max = 0;
    for (let i = 1; i < power.length; i++) max = Math.max(max, power[i]);
    if (!(max > 1e-16)) return false;

    // Join local spectral peaks in log magnitude. Interpolating across the
    // harmonic gaps avoids treating individual harmonics as resonances.
    let previous = -1, peaks = 0;
    for (let k = 1; k < power.length - 1; k++) {
      const p = power[k];
      if (p < max * 1e-7 || p < power[k - 1] || p <= power[k + 1]) continue;
      const value = .5 * Math.log(p);
      if (previous < 0) log.fill(value, 0, k + 1);
      else {
        const slope = (value - log[previous]) / (k - previous);
        for (let i = previous + 1; i <= k; i++) log[i] = log[previous] + (i - previous) * slope;
      }
      previous = k;
      peaks++;
    }
    if (peaks < 3) return false;
    log.fill(log[previous], previous + 1);
    return true;
  }
}

/** Minimum-phase equalizer for pitched PCM. Every channel uses the same
 * filter and fade. All work buffers are created before the first sample. */
export class FormantFilter {
  private readonly envelope: Envelope;
  private readonly fft: FFT;
  private readonly real: Float32Array;
  private readonly imag: Float32Array;
  private readonly lifter: Float32Array;
  private readonly current: Float32Array;
  private readonly next: Float32Array;
  private readonly history: Float32Array[];
  private readonly hop: number;
  private readonly preview: number;
  private measured = NaN;
  private measuredStart = 0;
  private measuredEnd = 0;
  private measuredLoopStart = -1;
  private voiced = false;
  private identity = true;
  private filtering = false;
  private readonly smoothing: number;
  private inputPower = 0;
  private outputPower = 0;
  private headroom = 1;
  private cursor = 0;
  private countdown = 0;
  private blend = 1;
  private pitch = 1;
  private target = 1;
  private bypass = true;
  private returning = false;
  private fresh = true;

  constructor(private readonly source: readonly Float32Array[], sourceRate: number, private readonly rate: number) {
    this.envelope = new Envelope(sourceRate);
    const size = fftSize(rate * .021);
    this.fft = plan(size);
    this.real = new Float32Array(size);
    this.imag = new Float32Array(size);
    // Smooth the log spectrum on a roughly 55 Hz scale. Retain only the
    // causal half of its real cepstrum for minimum-phase reconstruction.
    this.lifter = Float32Array.from({length: size / 2}, (_, q) =>
      2 * Math.exp(-.5 * (2 * Math.PI * 55 * q / rate) ** 2));
    const taps = Math.min(size / 2, 512, Math.max(16, Math.round(rate * .006)));
    this.current = new Float32Array(taps);
    this.next = new Float32Array(taps);
    this.next[0] = 1;
    this.history = source.map(() => new Float32Array(2 * taps));
    this.hop = Math.max(1, Math.round(rate * .012));
    this.preview = Math.floor(this.hop / 2);
    this.smoothing = 1 - Math.exp(-1 / this.hop);
  }

  get active() { return !this.bypass; }

  /** Output frames to the window centre. The renderer maps this time
   * through its own transport, including any change of BeatGrid slope. */
  get lookaheadFrames() {
    if (this.bypass || this.pitch === this.target) return 0;
    return this.countdown === 0 || this.countdown === this.preview ? this.hop + this.countdown : 0;
  }

  configure(pitch: number, target: number, reset: boolean) {
    this.pitch = pitch;
    this.target = target;
    if (reset || (this.bypass && pitch !== target)) {
      this.headroom = 1;
      this.inputPower = this.outputPower = 0;
      this.countdown = 0;
      this.measured = NaN;
      this.identity = true;
      for (let c = 0; c < this.history.length; c++) this.history[c].fill(0);
    }
    if (reset) {
      this.fresh = true;
      this.bypass = pitch === target;
      this.next.fill(0);
      this.next[0] = 1;
    } else if (pitch !== target) this.bypass = false;
  }

  private design() {
    const {real, imag, envelope, pitch, target, fft} = this;
    const hz = this.rate / real.length;
    const half = real.length / 2;
    const limit = Math.log(16);
    // At output frequency f, the pitched signal carries E(f / pitch).
    // Apply the ratio E(f / target) / E(f / pitch), keeping phase and
    // spacing of the excitation harmonics independent of the envelope.
    for (let k = 0; k <= half; k++) {
      const f = k * hz;
      const original = interpolate(envelope.log, f / (pitch * envelope.hz));
      const desired = interpolate(envelope.log, f / (target * envelope.hz));
      const strength = Math.min(1, f / 90, Math.max(0, (10000 - f) / 4000));
      real[k] = Math.max(-limit, Math.min(limit, desired - original)) * strength;
      if (k > 0 && k < half) real[real.length - k] = real[k];
    }
    imag.fill(0);
    fft.inverse(real, imag);
    for (let q = 1; q < half; q++) real[q] *= this.lifter[q];
    real.fill(0, half);
    imag.fill(0);
    fft.forward(real, imag);
    // Normalize the *smoothed* curve at the actual shifted partials.
    // Using the unsmoothed gain can amplify speech by several dB.
    let before = 0, after = 0;
    for (let k = 1; k < envelope.power.length; k++) {
      const bin = k * envelope.hz * pitch / hz;
      if (bin >= half) break;
      before += envelope.power[k];
      after += envelope.power[k] * Math.exp(2 * interpolate(real, bin));
    }
    const trim = after > 0 ? Math.min(2, Math.sqrt(before / after)) : 1;
    // The cepstrum is real, so the second half is conjugate symmetric.
    for (let k = 0; k <= half; k++) {
      const gain = Math.exp(real[k]) * trim;
      real[k] = gain * Math.cos(imag[k]);
      imag[k] = gain * Math.sin(imag[k]);
      if (k > 0 && k < half) {
        real[real.length - k] = real[k];
        imag[real.length - k] = -imag[k];
      }
    }
    fft.inverse(real, imag);
    const taps = this.next.length;
    for (let i = 0; i < taps; i++) {
      const tail = Math.max(0, 3 * i / taps - 2);
      this.next[i] = real[i] * (1 - tail * tail * (3 - 2 * tail));
    }
  }

  // Spread analysis and filter design over separate audio quanta. Predict
  // from decoded PCM and reuse the measurement only on an exact hit. A
  // reset invalidates both the window and the previous loop bounds.
  private measure(centre: number, start: number, end: number, loopStart: number) {
    const probe = Math.round(loopStart < 0 ? Math.min(centre, end - 1) : centre);
    if (probe !== this.measured || start !== this.measuredStart || end !== this.measuredEnd || loopStart !== this.measuredLoopStart) {
      this.measured = probe;
      this.measuredStart = start;
      this.measuredEnd = end;
      this.measuredLoopStart = loopStart;
      this.voiced = this.envelope.measure(this.source, probe, start, end, loopStart);
    }
    return this.voiced;
  }

  /** Process a pitched output frame in place. The filter update rate stays
   * bounded even if a host sends a new offset every quantum. */
  process(output: Float32Array[], frame: number, centre: number, start: number, end: number, loopStart = -1) {
    if (this.bypass) {
      this.fresh = false;
      return;
    }
    if (this.countdown === this.preview && this.pitch !== this.target) {
      this.measure(centre, start, end, loopStart);
    }
    if (this.countdown === 0) {
      this.current.set(this.next);
      this.returning = this.pitch === this.target;
      const identity = this.returning || !this.measure(centre, start, end, loopStart);
      this.filtering = !this.identity || !identity;
      this.identity = identity;
      if (!identity) {
        this.design();
      } else {
        this.next.fill(0);
        this.next[0] = 1;
      }
      this.blend = this.fresh ? 1 : 0;
      this.fresh = false;
      this.countdown = this.hop;
    }
    this.blend += (1 - this.blend) / this.countdown;
    this.countdown--;
    if (!this.countdown && this.returning && this.pitch === this.target) this.bypass = true;
    if (--this.cursor < 0) this.cursor = this.next.length - 1;
    let dry = 0, wet = 0, peak = 0;
    const {history, cursor, next} = this;
    for (let c = 0; c < output.length; c++) {
      const input = output[c][frame];
      history[c][cursor] = history[c][cursor + next.length] = input;
      dry += input * input;
    }
    if (this.filtering) this.filter(output, frame);
    for (let c = 0; c < output.length; c++) {
      const value = output[c][frame];
      wet += value * value;
      peak = Math.max(peak, Math.abs(value));
    }
    // Short attacks and changing vowels can differ substantially from the
    // analysis window. Only reduce excess energy. Catch overshoots at once
    // and recover gradually, with one gain for the entire stereo image.
    this.inputPower += this.smoothing * (dry - this.inputPower);
    this.outputPower += this.smoothing * (wet - this.outputPower);
    const ratio = Math.min(1, Math.sqrt((this.inputPower + 1e-12) / (this.outputPower + 1e-12)));
    const trim = this.returning ? ratio + this.blend * (1 - ratio) : ratio;
    this.headroom += .25 * this.smoothing * (1 - this.headroom);
    if (peak * trim * this.headroom > 1) this.headroom = 1 / (peak * trim);
    const gain = trim * (this.returning ? this.headroom + this.blend * (1 - this.headroom) : this.headroom);
    const linked = peak * gain > 1 ? 1 / peak : gain;
    for (let c = 0; c < output.length; c++) output[c][frame] *= linked;
  }

  // Interpolating the taps is equivalent to crossfading two FIR outputs.
  // Both channels can use the same coefficient and history index.
  private filter(output: Float32Array[], frame: number) {
    const {history, current, next, blend, cursor} = this;
    let c = 0;
    for (; c + 1 < output.length; c += 2) {
      const left = history[c], right = history[c + 1];
      let l = 0, r = 0;
      for (let i = 0; i < next.length; i++) {
        const tap = current[i] + blend * (next[i] - current[i]);
        l += tap * left[cursor + i];
        r += tap * right[cursor + i];
      }
      output[c][frame] = l;
      output[c + 1][frame] = r;
    }
    if (c < output.length) {
      const ring = history[c];
      let value = 0;
      for (let i = 0; i < next.length; i++) {
        value += (current[i] + blend * (next[i] - current[i])) * ring[cursor + i];
      }
      output[c][frame] = value;
    }
  }
}
