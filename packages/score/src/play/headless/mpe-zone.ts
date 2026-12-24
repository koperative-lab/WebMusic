import {checkGlide, createTuning, type PitchTuning} from '../core/tuning';
import {PitchVoices} from './pitch-voices';

/** Which channels an `MpeZone` reads, and how it turns their notes and bends into pitch. */
export interface MpeZoneOptions {
  /** Lower uses channel 0 as manager. Upper uses channel 15. */
  readonly zone?: 'lower' | 'upper';
  /** Channels adjacent to the manager, 1–15. Default 15. */
  readonly members?: number;
  /** Member and manager pitch-wheel ranges in semitones until the device sends its own, default 48 and 2. */
  readonly bendRange?: number;
  readonly masterBendRange?: number;
  /** Smooth an incoming bend for this long, in seconds. Default zero. */
  readonly glideSeconds?: number;
  /** Scale for note numbers, default twelve equal divisions of an octave. */
  readonly tuning?: PitchTuning;
  /** MIDI key at degree zero, default 69. */
  readonly baseMidi?: number;
}

/** A live view. Velocities, pressure and CC74 timbre are normalized to 0–1. */
export interface MpeVoice {
  readonly channel: number;
  readonly active: boolean;
  /** Its key is up and the manager's pedal holds it. */
  readonly sustained: boolean;
  /** Increases with each note-on, even when a channel immediately reuses the same key. */
  readonly occurrence: number;
  readonly midi: number;
  readonly velocity: number;
  readonly releaseVelocity: number;
  readonly pressure: number;
  readonly timbre: number;
  /** Destination of this channel's bend, excluding the manager's contribution. */
  readonly bendCents: number;
}

type Channel = {-readonly [Key in keyof MpeVoice]: MpeVoice[Key]} & {
  /** What the channel sent last: its next note starts with these. */
  readonly sent: {wheel: number; pressure: number; timbre: number};
  /** The registered parameter a data entry sets. 127 and 127 is none. */
  rpnMsb: number;
  rpnLsb: number;
};

const CENTER = 64 / 127;
/** The manager's pitch slot bends the whole zone, so a note of its own has a slot after the sixteen channels. */
const MANAGER_NOTE = 16;

function range(value: number): number {
  if (!(value > 0 && value <= 96)) throw new RangeError('MPE pitch bend range must be in (0, 96] semitones.');
  return value;
}

function dataByte(value: number): boolean {
  return Number.isInteger(value) && value >= 0 && value <= 127;
}

/**
 * One MIDI 1.0 MPE zone, with one current note per channel, the manager's
 * included. Feed complete MIDI messages on the caller's seconds axis. No
 * device, handler or clock is installed. State and ramps are allocated up front.
 */
export class MpeZone {
  /** The manager's channel: 0 for the lower zone, 15 for the upper. */
  readonly master: number;
  /** How many channels next to the manager carry notes of their own expression. */
  readonly members: number;
  readonly #channels: Channel[];
  readonly #pitch = new PitchVoices({voices: 17});
  readonly #tuning: PitchTuning;
  readonly #baseMidi: number;
  readonly #glide: number;
  readonly #configured: {readonly members: number; readonly manager: number};
  /** Semitones of a full wheel. All members share one range. */
  readonly #range = {members: 0, manager: 0};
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
    this.#configured = {members: range(bendRange), manager: range(masterBendRange)};
    this.#glide = glideSeconds;
    this.#baseMidi = baseMidi;
    this.#tuning = tuning;
    this.#channels = Array.from({length: 16}, (_, channel) => ({
      channel, active: false, sustained: false, occurrence: 0, midi: 0, velocity: 0, releaseVelocity: 0,
      pressure: 0, timbre: CENTER, bendCents: 0, sent: {wheel: 0, pressure: 0, timbre: CENTER}, rpnMsb: 127, rpnLsb: 127,
    }));
    this.reset();
  }

  #inZone(channel: number): boolean {
    return Number.isInteger(channel) && channel >= 0 && channel <= 15 && Math.abs(channel - this.master) <= this.members;
  }

  /** The manager's view holds the controllers of the whole zone, and a note of its own. */
  voice(channel: number): MpeVoice {
    if (!this.#inZone(channel)) throw new RangeError('Channel outside the MPE zone.');
    return this.#channels[channel];
  }

  /** Pitch of the channel's note including the manager's bend. A silent channel returns zero. */
  hzAt(seconds: number, channel: number): number {
    if (!this.voice(channel).active) return 0;
    return this.#pitch.hzAt(seconds, channel === this.master ? MANAGER_NOTE : channel) * this.#pitch.hzAt(seconds, this.master);
  }

  /**
   * Play the channel's note with what the channel sent last. A note that only
   * the pedal holds has left its key and keeps what it had, except for what
   * the manager sends, which is the zone's.
   */
  #express(v: Channel, seconds: number, glide = v.active || v.channel === this.master ? this.#glide : 0): void {
    const manager = v.channel === this.master;
    if (v.sustained && !manager) return;
    v.pressure = v.sent.pressure;
    v.timbre = v.sent.timbre;
    const cents = v.sent.wheel * (manager ? this.#range.manager : this.#range.members) * 100 / 8192;
    // Pressure or timbre that moves must not restart a bend that is still gliding.
    if (glide && cents === v.bendCents) return;
    v.bendCents = cents;
    this.#pitch.bend(v.channel, cents, seconds, glide);
  }

  #center(v: Channel, seconds: number): void {
    v.sent.wheel = v.sent.pressure = 0;
    v.sent.timbre = CENTER;
    v.rpnMsb = v.rpnLsb = 127;
    this.#express(v, seconds, 0);
  }

  #silence(v: Channel, seconds: number): void {
    v.active = v.sustained = false;
    this.#express(v, seconds);
  }

  /** The key is up. The note ends, or the pedal holds it. */
  #release(v: Channel, velocity: number, seconds: number): void {
    v.releaseVelocity = velocity / 127;
    if (this.#sustain) v.sustained = true;
    else this.#silence(v, seconds);
  }

  #pedal(down: boolean, seconds: number): void {
    this.#sustain = down;
    if (down) return;
    for (const v of this.#channels) if (v.sustained) this.#silence(v, seconds);
  }

  /** Panic or device replacement. Clear all controls and restore configured bend ranges. */
  reset(): void {
    this.#sustain = false;
    this.#range.members = this.#configured.members;
    this.#range.manager = this.#configured.manager;
    this.#pitch.reset();
    for (const v of this.#channels) {
      v.active = v.sustained = false;
      v.occurrence = v.midi = v.velocity = v.releaseVelocity = 0;
      this.#center(v, 0);
    }
    // The manager's slot represents a frequency multiplier, independent of every note's ramp.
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
    if (op === 0xb0) return this.#control(v, a, b, seconds);
    if (op === 0x90 && b !== 0) {
      this.#pitch.setHz(manager ? MANAGER_NOTE : channel, this.#tuning.hzAt(a - this.#baseMidi), seconds);
      v.occurrence = ++this.#sequence;
      v.active = true;
      v.sustained = false;
      v.midi = a;
      v.velocity = b / 127;
      v.releaseVelocity = 0;
      // A member's note starts at its bend. The manager's bend is already the zone's and glides on.
      if (!manager) this.#express(v, seconds, 0);
    } else if (op === 0x80 || op === 0x90) {
      if (!v.active || v.sustained || v.midi !== a) return false;
      this.#release(v, op === 0x80 ? b : 64, seconds);
    } else if (op === 0xe0) {
      v.sent.wheel = (b << 7 | a) - 8192;
      this.#express(v, seconds);
    } else if (op === 0xd0 || (op === 0xa0 && !manager && v.active && !v.sustained && v.midi === a)) {
      v.sent.pressure = (op === 0xd0 ? a : b) / 127;
      this.#express(v, seconds);
    } else return false;
    return true;
  }

  #control(v: Channel, number: number, value: number, seconds: number): boolean {
    const manager = v.channel === this.master;
    if (number === 74) {
      v.sent.timbre = value / 127;
      this.#express(v, seconds);
    } else if (number === 64 && manager) this.#pedal(value >= 64, seconds);
    else if (number === 101) v.rpnMsb = value;
    else if (number === 100) v.rpnLsb = value;
    else if (number === 98 || number === 99) {
      // An unregistered parameter is selected in place of the registered one, and its data is not for this zone.
      v.rpnMsb = v.rpnLsb = 127;
      return false;
    } else if (number === 6 && v.rpnMsb === 0 && v.rpnLsb === 0 && value <= 96) {
      this.#range[manager ? 'manager' : 'members'] = value;
      for (const each of this.#channels) if (this.#inZone(each.channel)) this.#express(each, seconds);
    } else if (number === 120 || number === 121 || number === 123) {
      if (number === 121 && manager) this.#pedal(false, seconds);
      for (const each of this.#channels) {
        // A channel mode message on the manager is for the whole zone.
        if (manager ? !this.#inZone(each.channel) : each !== v) continue;
        if (number === 121) this.#center(each, seconds);
        else if (number === 120) this.#silence(each, seconds);
        else if (each.active && !each.sustained) this.#release(each, 64, seconds);
      }
    } else return false;
    return true;
  }
}
