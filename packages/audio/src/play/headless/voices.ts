// The caller owns the sample clock. One voice has no Web Audio resources or
// clock of its own, so the same state can run in a worklet or an offline loop.
const TAU = 2 * Math.PI;

/** The rate, partials and phase of an `AdditiveVoice`. */
export interface AdditiveVoiceOptions {
  /** Frames per second. */
  readonly sampleRate: number;
  /** Signed sine gains from the fundamental upward, copied at construction. Default [1]. */
  readonly harmonics?: readonly number[];
  /** Initial fundamental phase in cycles. Default 0. */
  readonly phase?: number;
}

/** The modes, decay and stiffness of a `StringVoice`. */
export interface StringVoiceOptions {
  /** Frames per second. */
  readonly sampleRate: number;
  /** Number of transverse modes, 1 to 256. Default 24. */
  readonly modes?: number;
  /** Fundamental amplitude decay time to −60 dB. Default 3 seconds. */
  readonly decaySeconds?: number;
  /** Nonnegative extra damping per unit of squared mode number above 1. Default 0.02. */
  readonly damping?: number;
  /** Inharmonicity coefficient B, 0 to 1. Zero gives an ideal flexible string. Default 0. */
  readonly stiffness?: number;
  /** Observation point strictly between the two fixed ends at 0 and 1. Default 0.35. */
  readonly pickup?: number;
}

/** The amplitudes of a standing wave at the most recently rendered sample. */
abstract class StandingWave {
  protected readonly amplitudes: Float64Array;

  protected constructor(readonly sampleRate: number, count: number) {
    if (!Number.isFinite(sampleRate) || sampleRate <= 0) throw new RangeError('sampleRate must be positive and finite.');
    if (!Number.isInteger(count) || count < 1 || count > 256) throw new RangeError('A voice needs 1 to 256 modes.');
    this.amplitudes = new Float64Array(count);
  }

  /** Read a point along the string without advancing the oscillator. */
  displacement(position: number): number {
    if (!(position >= 0 && position <= 1)) throw new RangeError('Position must be in [0, 1].');
    if (position === 0 || position === 1) return 0;
    let sum = 0;
    for (let i = 0; i < this.amplitudes.length; i++) sum += this.amplitudes[i]! * Math.sin(Math.PI * (i + 1) * position);
    return sum;
  }

  /** Fill a caller-owned array with equally spaced displacements including both ends. */
  sampleShape(out: Float32Array): void {
    if (out.length < 2) throw new RangeError('A shape needs at least two samples.');
    for (let i = 0; i < out.length; i++) out[i] = this.displacement(i / (out.length - 1));
  }
}

/** A phase-continuous additive oscillator. The output is the unnormalized sum of its partials. */
export class AdditiveVoice extends StandingWave {
  private readonly gains: Float64Array;
  private cycles = 0;

  constructor({sampleRate, harmonics = [1], phase = 0}: AdditiveVoiceOptions) {
    super(sampleRate, harmonics.length);
    if (!harmonics.every(Number.isFinite)) throw new RangeError('Harmonic gains must be finite.');
    this.gains = Float64Array.from(harmonics);
    this.reset(phase);
  }

  /** Phase of the next sample in cycles in [0, 1). */
  get phase(): number { return this.cycles; }

  /** Restart at a new phase in cycles. Clear the previous displacement. */
  reset(phase = 0): void {
    if (!Number.isFinite(phase)) throw new RangeError('Phase must be finite.');
    this.cycles = phase - Math.floor(phase);
    this.amplitudes.fill(0);
  }

  /** Render one sample, then advance by hz / sampleRate cycles. */
  sample(hz: number): number {
    if (!Number.isFinite(hz) || hz <= 0 || hz >= this.sampleRate / 2) throw new RangeError('Frequency must be positive and below Nyquist.');
    const angle = TAU * this.cycles;
    // All partials share one phase. The sine recurrence uses two transcendentals per voice.
    const twiceCos = 2 * Math.cos(angle);
    let sine = Math.sin(angle), previous = 0, sum = 0;
    for (let i = 0; i < this.gains.length; i++) {
      const partial = (i + 1) * hz < this.sampleRate / 2 ? sine * this.gains[i]! : 0;
      this.amplitudes[i] = partial;
      sum += partial;
      const next = twiceCos * sine - previous;
      previous = sine;
      sine = next;
    }
    this.cycles += hz / this.sampleRate;
    if (this.cycles >= 1) this.cycles--;
    return sum;
  }
}

/** A modal model of a plucked string with fixed ends, dispersion and frequency-dependent loss. */
export class StringVoice extends StandingWave {
  private readonly ratios: Float64Array;
  private readonly loss: Float64Array;
  private readonly pickup: Float64Array;
  private readonly envelope: Float64Array;
  private readonly phases: Float64Array;

  constructor({sampleRate, modes = 24, decaySeconds = 3, damping = .02, stiffness = 0, pickup = .35}: StringVoiceOptions) {
    super(sampleRate, modes);
    if (!(pickup > 0 && pickup < 1)) throw new RangeError('Pickup must be inside the string.');
    if (!Number.isFinite(decaySeconds) || decaySeconds <= 0) throw new RangeError('Decay time must be positive and finite.');
    if (!Number.isFinite(damping) || damping < 0) throw new RangeError('Damping must be nonnegative and finite.');
    if (!(stiffness >= 0 && stiffness <= 1)) throw new RangeError('Stiffness must be in [0, 1].');
    this.ratios = new Float64Array(modes);
    this.loss = new Float64Array(modes);
    this.pickup = new Float64Array(modes);
    this.envelope = new Float64Array(modes);
    this.phases = new Float64Array(modes);
    for (let i = 0; i < modes; i++) {
      const n = i + 1;
      // Normalize to the requested fundamental even when the overtones stretch.
      this.ratios[i] = n * Math.sqrt((1 + stiffness * n * n) / (1 + stiffness));
      this.loss[i] = .001 ** ((1 + damping * (n * n - 1)) / (sampleRate * decaySeconds));
      this.pickup[i] = Math.sin(Math.PI * n * pickup);
    }
  }

  /** Release a new triangular displacement from rest, replacing the previous pluck. */
  pluck(position = .2, amplitude = 1): void {
    if (!(position > 0 && position < 1)) throw new RangeError('Pluck position must be inside the string.');
    if (!Number.isFinite(amplitude)) throw new RangeError('Pluck amplitude must be finite.');
    this.phases.fill(0);
    for (let i = 0; i < this.envelope.length; i++) {
      const waveNumber = Math.PI * (i + 1);
      const coefficient = 2 * Math.sin(waveNumber * position) / (waveNumber ** 2 * position * (1 - position));
      this.amplitudes[i] = this.envelope[i] = amplitude * coefficient;
    }
  }

  /** Silence the string and clear all motion. */
  reset(): void {
    this.amplitudes.fill(0);
    this.envelope.fill(0);
    this.phases.fill(0);
  }

  /** Read the pickup, then evolve every mode by one sample at the requested fundamental. */
  sample(hz: number): number {
    if (!Number.isFinite(hz) || hz <= 0 || hz >= this.sampleRate / 2) throw new RangeError('Frequency must be positive and below Nyquist.');
    const step = hz / this.sampleRate;
    let sum = 0;
    for (let i = 0; i < this.envelope.length; i++) {
      const increment = step * this.ratios[i]!;
      const phase = this.phases[i]!;
      // Keep inaudible modes evolving so a downward bend can reveal them.
      const value = increment < .5 ? this.envelope[i]! * Math.cos(TAU * phase) : 0;
      this.amplitudes[i] = value;
      sum += value * this.pickup[i]!;
      const next = phase + increment;
      this.phases[i] = next - Math.floor(next);
      this.envelope[i] *= this.loss[i]!;
    }
    return sum;
  }
}
