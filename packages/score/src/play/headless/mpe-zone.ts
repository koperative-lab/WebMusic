import {checkGlide, createTuning, type PitchTuning} from '../core/tuning';
import {PitchVoices} from './pitch-voices';

export interface MpeZoneOptions {
  /** Lower uses channel 0 as manager. Upper uses channel 15. */
  readonly zone?: 'lower' | 'upper';
  /** Channels adjacent to the manager, 1–15. Default 15. */
  readonly members?: number;
  /** Member and manager pitch-wheel ranges in semitones, default 48 and 2. */
  readonly bendRange?: number;
  readonly masterBendRange?: number;
  /** Smooth an incoming bend for this long, in seconds. Default zero. */
  readonly glideSeconds?: number;
  /** Scale for member note numbers, default twelve equal divisions of an octave. */
  readonly tuning?: PitchTuning;
  /** MIDI key at degree zero, default 69. */
  readonly baseMidi?: number;
}

/** A live view. Velocities, pressure and CC74 timbre are normalized to 0–1. */
export interface MpeVoice {
  readonly channel: number;
  readonly active: boolean;
  readonly sustained: boolean;
  /** Increases with each note-on, even when a member immediately reuses the same key. */
  readonly occurrence: number;
  readonly midi: number;
  readonly velocity: number;
  readonly releaseVelocity: number;
  readonly pressure: number;
  readonly timbre: number;
  /** Destination of this channel's bend, excluding the manager's contribution. */
  readonly bendCents: number;
}

type Member = {-readonly [Key in keyof MpeVoice]: MpeVoice[Key]} & {
  range: number;
  wheel: number;
  rpnMsb: number;
  rpnLsb: number;
};

function range(value: number): number {
  if (!(value > 0 && value <= 96)) throw new RangeError('MPE pitch bend range must be in (0, 96] semitones.');
  return value;
}

function dataByte(value: number): boolean {
  return Number.isInteger(value) && value >= 0 && value <= 127;
}

/**
 * One MIDI 1.0 MPE zone, with one current note per member channel.
 * Feed complete MIDI messages on the caller's seconds axis. No device,
 * handler or clock is installed. State and ramps are allocated up front.
 */
export class MpeZone {
  readonly master: number;
  readonly members: number;
  readonly #channels: Member[];
  readonly #pitch = new PitchVoices({voices: 16});
  readonly #tuning: PitchTuning;
  readonly #baseMidi: number;
  readonly #glide: number;
  readonly #memberRange: number;
  readonly #masterRange: number;
  #sustain = false;
  #sequence = 0;

  constructor({
    zone = 'lower', members = 15, bendRange = 48, masterBendRange = 2, glideSeconds = 0,
    tuning = createTuning({baseHz: 440, steps: 12}), baseMidi = 69,
  }: MpeZoneOptions = {}) {
    if (zone !== 'lower' && zone !== 'upper') throw new RangeError('Expected the lower or upper MPE zone.');
    if (!Number.isInteger(members) || members < 1 || members > 15) throw new RangeError('An MPE zone needs 1–15 member channels.');
    if (!dataByte(baseMidi)) throw new RangeError('Base MIDI key must be in 0–127.');
    checkGlide(0, glideSeconds, 'smooth');
    this.master = zone === 'lower' ? 0 : 15;
    this.members = members;
    this.#memberRange = range(bendRange);
    this.#masterRange = range(masterBendRange);
    this.#glide = glideSeconds;
    this.#baseMidi = baseMidi;
    this.#tuning = tuning;
    this.#channels = Array.from({length: 16}, (_, channel) => ({
      channel, active: false, sustained: false, occurrence: 0, midi: 0, velocity: 0, releaseVelocity: 0,
      pressure: 0, timbre: 64 / 127, bendCents: 0, wheel: 0, range: 0, rpnMsb: 127, rpnLsb: 127,
    }));
    this.reset();
  }

  #inZone(channel: number): boolean {
    return Number.isInteger(channel) && channel >= 0 && channel <= 15 && Math.abs(channel - this.master) <= this.members;
  }

  /** The manager's view holds its global controllers. It never plays a note. */
  voice(channel: number): MpeVoice {
    if (!this.#inZone(channel)) throw new RangeError('Channel outside the MPE zone.');
    return this.#channels[channel];
  }

  /** Member pitch including the independent manager bend. A silent channel returns zero. */
  hzAt(seconds: number, channel: number): number {
    if (!this.voice(channel).active) return 0;
    return this.#pitch.hzAt(seconds, channel) * this.#pitch.hzAt(seconds, this.master);
  }

  #bend(v: Member, seconds: number): void {
    v.bendCents = v.wheel * v.range * 100 / 8192;
    this.#pitch.bend(v.channel, v.bendCents, seconds, v.active || v.channel === this.master ? this.#glide : 0);
  }

  #center(v: Member): void {
    v.pressure = 0;
    v.timbre = 64 / 127;
    v.wheel = v.bendCents = 0;
    this.#pitch.bend(v.channel, 0, 0);
  }

  #silence(v: Member): void {
    v.active = v.sustained = false;
    this.#pitch.release(v.channel);
    this.#center(v);
  }

  #pedal(down: boolean): void {
    this.#sustain = down;
    if (down) return;
    for (let i = 0; i < 16; i++) if (this.#channels[i].sustained) this.#silence(this.#channels[i]);
  }

  /** Panic or device replacement. Clear all controls and restore configured bend ranges. */
  reset(): void {
    this.#sustain = false;
    for (let i = 0; i < 16; i++) {
      const v = this.#channels[i];
      this.#silence(v);
      v.occurrence = v.midi = v.velocity = v.releaseVelocity = 0;
      v.range = i === this.master ? this.#masterRange : this.#memberRange;
      v.rpnMsb = v.rpnLsb = 127;
    }
    // The manager's slot represents a frequency multiplier, independent of the member's ramp.
    this.#pitch.setHz(this.master, 1, 0);
  }

  /** True for handled messages. Truncated bytes, other zones and stale note-offs are ignored. */
  receive(bytes: ArrayLike<number>, seconds: number): boolean {
    if (!Number.isFinite(seconds)) throw new RangeError('Expected a finite event time in seconds.');
    const first = bytes[0], a = bytes[1], b = bytes[2];
    if (!Number.isInteger(first) || first < 0x80 || first > 0xef || !dataByte(a)) return false;
    const channel = first & 15, op = first & 0xf0;
    if (!this.#inZone(channel) || bytes.length !== (op === 0xd0 ? 2 : 3) || (op !== 0xd0 && !dataByte(b))) return false;
    const v = this.#channels[channel], manager = channel === this.master;
    if (op === 0xe0) {
      v.wheel = (b << 7 | a) - 8192;
      this.#bend(v, seconds);
    } else if (op === 0xd0) {
      v.pressure = a / 127;
    } else if (op === 0xb0) {
      if (a === 74) v.timbre = b / 127;
      else if (a === 64 && manager) this.#pedal(b >= 64);
      else if (a === 101) v.rpnMsb = b;
      else if (a === 100) v.rpnLsb = b;
      else if (a === 6 && v.rpnMsb === 0 && v.rpnLsb === 0 && b > 0 && b <= 96) {
        v.range = b;
        this.#bend(v, seconds);
      } else if (a === 120 || a === 123 || a === 121) {
        // Channel mode messages on the manager apply to the complete zone.
        if (manager) this.#pedal(false);
        for (let i = 0; i < 16; i++) {
          if (!(manager ? this.#inZone(i) : channel === i)) continue;
          const target = this.#channels[i];
          if (a === 121 || i === this.master) this.#center(target);
          else this.#silence(target);
        }
      } else return false;
    } else if (manager) return false;
    else if (op === 0x90 && b !== 0) {
      const hz = this.#tuning.hzAt(a - this.#baseMidi);
      this.#pitch.setHz(channel, hz, seconds);
      v.occurrence = ++this.#sequence;
      v.active = true;
      v.sustained = false;
      v.midi = a;
      v.velocity = b / 127;
      v.releaseVelocity = 0;
    } else if (op === 0x80 || op === 0x90) {
      if (!v.active || v.sustained || v.midi !== a) return false;
      v.releaseVelocity = b / 127;
      if (this.#sustain) v.sustained = true;
      else this.#silence(v);
    } else if (op === 0xa0 && v.active && v.midi === a) {
      v.pressure = b / 127;
    } else return false;
    return true;
  }
}
