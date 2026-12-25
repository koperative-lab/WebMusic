import {centsToHz, checkGlide, glideFraction, type GlideCurve} from '../core/tuning';

interface Ramp {
  from: number;
  to: number;
  start: number;
  duration: number;
  curve: GlideCurve;
}

function ramp(): Ramp {
  return {from: 0, to: 0, start: 0, duration: 0, curve: 'smooth'};
}

function read(r: Ramp, seconds: number): number {
  const u = glideFraction(seconds - r.start, r.duration, r.curve);
  return u === 1 ? r.to : r.from + (r.to - r.from) * u;
}

function target(r: Ramp, seconds: number, value: number, duration: number, curve: GlideCurve): void {
  r.from = duration ? read(r, seconds) : value;
  r.to = value;
  r.start = seconds;
  r.duration = duration;
  r.curve = curve;
}

/** How many voices a `PitchVoices` holds at once. */
export interface PitchVoicesOptions {
  readonly voices: number;
}

/**
 * Independent, interruptible glissandi and bends. Feed commands in time order
 * as they take effect. Each voice retains only its current pair of ramps.
 * The caller owns the clock and the oscillators, including phase and release.
 */
export class PitchVoices {
  readonly #slots: {active: boolean; pitch: Ramp; bend: Ramp}[];

  constructor({voices}: PitchVoicesOptions) {
    if (!Number.isSafeInteger(voices) || voices < 1) throw new RangeError('Expected a positive voice count.');
    this.#slots = Array.from({length: voices}, () => ({active: false, pitch: ramp(), bend: ramp()}));
  }

  get voices(): number { return this.#slots.length; }

  #slot(voice: number) {
    if (!Number.isInteger(voice) || voice < 0 || voice >= this.voices) throw new RangeError('Invalid voice index.');
    return this.#slots[voice];
  }

  /** The first note starts immediately. Later changes keep the current bend. */
  setHz(voice: number, hz: number, seconds: number, glideSeconds = 0, curve: GlideCurve = 'smooth'): void {
    const slot = this.#slot(voice);
    checkGlide(seconds, glideSeconds, curve);
    if (!(hz > 0) || !Number.isFinite(hz)) throw new RangeError('Pitch must be finite and positive.');
    target(slot.pitch, seconds, Math.log2(hz), slot.active ? glideSeconds : 0, curve);
    slot.active = true;
  }

  /** Absolute displacement from the moving pitch, in cents. Can precede note-on. */
  bend(voice: number, cents: number, seconds: number, glideSeconds = 0, curve: GlideCurve = 'smooth'): void {
    const slot = this.#slot(voice);
    checkGlide(seconds, glideSeconds, curve);
    if (!Number.isFinite(cents)) throw new RangeError('Bend must be finite.');
    target(slot.bend, seconds, cents, glideSeconds, curve);
  }

  /** Zero for a released voice. */
  hzAt(seconds: number, voice: number): number {
    const slot = this.#slot(voice);
    if (!Number.isFinite(seconds)) throw new RangeError('Expected a finite position in seconds.');
    return slot.active ? centsToHz(read(slot.bend, seconds), 2 ** read(slot.pitch, seconds)) : 0;
  }

  release(voice: number): void {
    const slot = this.#slot(voice);
    slot.active = false;
    target(slot.bend, 0, 0, 0, 'smooth');
  }

  reset(): void {
    for (let i = 0; i < this.voices; i++) this.release(i);
  }
}
