import {Duration} from '../primitives/Duration';
import {Pitch} from '../primitives/Pitch';
import {Rational} from '../primitives/Rational';
import type {NoteId, VoiceId} from '../types/ids';
import type {Step} from '../types/pitch';
import {assert} from '../utils/invariants';

export type Articulation = 'staccato' | 'accent' | 'tenuto' | 'marcato' | 'staccatissimo';
export type Ornament = 'trill' | 'mordent' | 'turn' | 'fermata';
export type Tie = 'start' | 'continue' | 'stop';
export type Slur = 'start' | 'continue' | 'stop';

/** Staff position for a rest glyph; it does not give the rest a sounding pitch. */
export interface RestDisplay {
  step: Step;
  octave: number;
}

/** One authored MusicXML beam level; a hook is a partial beam. */
export interface BeamMark {
  number: number;
  type: 'begin' | 'continue' | 'end' | 'forward hook' | 'backward hook';
}

export type StemDirection = 'up' | 'down' | 'none' | 'double';

/** Explicit tuplet endpoints; the duration carries its actual/normal ratio. */
export interface TupletMark {
  type: 'start' | 'stop';
  /** Independent nesting level (1..16); defaults to 1 in MusicXML. */
  number?: number;
  bracket?: boolean;
  placement?: 'above' | 'below';
  showNumber?: 'actual' | 'both' | 'none';
}

/**
 * A single slur endpoint with an optional MusicXML-style slur number,
 * allowing nested/overlapping slurs to be distinguished
 * (e.g. `{type: 'start', number: 2}` opens inner slur #2).
 */
export interface SlurMark {
  type: Slur;
  /** MusicXML slur level (1..16). Slurs sharing a number pair up. */
  number?: number;
  /** Authored side of the staff; absent lets the renderer choose. */
  placement?: 'above' | 'below';
}

/**
 * Accepted shapes for `NoteData.slur`. The bare string form is the original
 * (single, unnumbered) shape and remains fully supported; an object or an
 * array of objects carries slur numbers for nesting.
 */
export type SlurValue = Slur | SlurMark | ReadonlyArray<SlurMark>;

/**
 * How a guitarist plays a note (DEC-130): its place on the neck and what the
 * hand does with it, as MusicXML's `<technical>` and tablature write it. Every
 * member is optional; a note without them is played where an arrangement
 * puts it, struck plainly.
 */
export interface GuitarTechnique {
  /** The string, numbered from the highest as guitarists number them: 1 is the top string. */
  readonly string?: number;
  /** The fret, 0 for the open string. */
  readonly fret?: number;
  /** Reached from the note before it on its string without striking: hammered on, pulled off or slid to. */
  readonly from?: 'hammer-on' | 'pull-off' | 'slide';
  /** Bent up by `semitones` (2 is a whole step, written "full"); struck already bent (`preBend`), or let back down (`release`). */
  readonly bend?: {readonly semitones: number; readonly preBend?: boolean; readonly release?: boolean};
  /** Shaken by the fretting hand. */
  readonly vibrato?: boolean;
  /** Sounded as a harmonic: touched over a fret (`natural`) or fretted and touched an octave up (`artificial`). */
  readonly harmonic?: 'natural' | 'artificial';
  /** Damped by the picking hand at the bridge (P.M.). */
  readonly palmMute?: boolean;
  /** Left to ring past its written length. */
  readonly letRing?: boolean;
}

const GUITAR_KEYS = new Set(['string', 'fret', 'from', 'bend', 'vibrato', 'harmonic', 'palmMute', 'letRing']);

/** Validate and freeze a guitar technique; throws on anything a tablature cannot mean. */
function snapshotGuitar(value: GuitarTechnique | undefined): GuitarTechnique | undefined {
  if (value === undefined) return undefined;
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('note guitar must be an object');
  for (const key of Object.keys(value)) if (!GUITAR_KEYS.has(key)) throw new TypeError(`note guitar has no member ${key}`);
  if (value.string !== undefined && (!Number.isSafeInteger(value.string) || value.string < 1 || value.string > 12)) {
    throw new RangeError('note guitar string must be an integer from 1 to 12');
  }
  if (value.fret !== undefined && (!Number.isSafeInteger(value.fret) || value.fret < 0 || value.fret > 36)) {
    throw new RangeError('note guitar fret must be an integer from 0 to 36');
  }
  if (value.from !== undefined && !['hammer-on', 'pull-off', 'slide'].includes(value.from)) {
    throw new TypeError('note guitar from must be hammer-on, pull-off or slide');
  }
  if (value.harmonic !== undefined && value.harmonic !== 'natural' && value.harmonic !== 'artificial') {
    throw new TypeError('note guitar harmonic must be natural or artificial');
  }
  for (const key of ['vibrato', 'palmMute', 'letRing'] as const) {
    if (value[key] !== undefined && typeof value[key] !== 'boolean') throw new TypeError(`note guitar ${key} must be a boolean`);
  }
  let bend: GuitarTechnique['bend'];
  if (value.bend !== undefined) {
    const {semitones, preBend, release} = value.bend ?? {} as NonNullable<GuitarTechnique['bend']>;
    if (!value.bend || typeof value.bend !== 'object' || typeof semitones !== 'number' || !(semitones > 0) || semitones > 6) {
      throw new RangeError('note guitar bend needs semitones above 0 and at most 6');
    }
    if ((preBend !== undefined && typeof preBend !== 'boolean') || (release !== undefined && typeof release !== 'boolean')) {
      throw new TypeError('note guitar bend preBend and release must be booleans');
    }
    bend = Object.freeze({semitones, ...(preBend !== undefined ? {preBend} : {}), ...(release !== undefined ? {release} : {})});
  }
  return Object.freeze({...value, ...(bend ? {bend} : {})});
}

/**
 * Grace-note attributes. `grace: true` is shorthand for `{}` (an unslashed
 * grace note with unspecified steal time).
 */
export interface GraceNote {
  /** True for a slashed (acciaccatura-style) grace note. */
  slash?: boolean;
  /** Performance hint: how many quarters to steal from the neighbouring note. */
  stealQuarters?: number;
}

export interface PerformedAttributes {
  /** Onset in seconds, from start of piece. */
  onsetSec: number;
  /** Duration in seconds. */
  durationSec: number;
  /** MIDI velocity 1..127. */
  velocity: number;
}

/**
 * A single note (or chord member, or pitched percussion hit).
 *
 * Holds BOTH notated and performed information. Either may be missing
 * depending on the source — MusicXML carries rich notation, MIDI carries
 * exact micro-timing.
 */
export interface NoteData {
  id: NoteId;

  // --- Pitch ---
  /**
   * Notated pitch. Required for sounding notes; may be omitted ONLY when
   * `rest` is true (enforced by a runtime invariant in the Note constructor).
   */
  pitch?: Pitch;
  /** True for non-pitched percussion; `pitch` is then its place on the staff. */
  unpitched?: boolean;
  /** True for a note written to follow another player, or as a choice: it is silent. */
  cue?: boolean;
  /** The General MIDI percussion key 0..127 an `unpitched` note sounds, such as 38 for a snare drum. */
  percussion?: number;
  /**
   * True for an explicit rest. Rest notes have onset/duration like sounding
   * notes but no pitch. Queries exclude rests by default
   * (see `NoteQueryOptions.includeRests`).
   */
  rest?: boolean;
  restDisplay?: RestDisplay;
  /**
   * Grace-note marker. Grace notes typically carry a zero notated duration;
   * `notesAt` still returns them at their exact onset (see
   * `NoteQueryOptions.includeGrace`).
   */
  grace?: GraceNote | boolean;

  // --- Notated time (musical position) ---
  /** Offset from start of part, in quarter notes. */
  onsetQuarters: Rational;
  duration: Duration;
  /** Optional tuplet group identifier; notes sharing this string are in the same tuplet. */
  tupletId?: string;
  /** Explicit tuplet endpoints, including nested groups. */
  tupletMarks?: ReadonlyArray<TupletMark>;

  // --- Performed (optional override; otherwise derived from TempoMap). ---
  performed?: PerformedAttributes;
  /** MIDI velocity 1..127, overriding performed velocity without overriding timing. */
  velocityOverride?: number;

  // --- Voice / grouping ---
  voice: VoiceId;
  /** If true, this note sounds simultaneously with the previous note in the same voice (chord member). */
  chord?: boolean;
  /** Authored beam levels; absent means the renderer may group automatically. */
  beams?: ReadonlyArray<BeamMark>;
  /** Authored stem direction; absent means the renderer chooses. */
  stem?: StemDirection;
  /** False hides the notation while retaining its musical time and playback. */
  printObject?: boolean;

  // --- Articulation / expression ---
  articulations?: ReadonlyArray<Articulation>;
  ornaments?: ReadonlyArray<Ornament>;
  tie?: Tie;
  /** Authored tie side; absent lets the renderer choose. */
  tiePlacement?: 'above' | 'below';
  /** Slur marker(s); plain 'start'/'continue'/'stop' or numbered marks for nesting. */
  slur?: SlurValue;
  dynamic?: string;
  lyric?: string;
  /** How a guitarist plays it: string, fret and technique (DEC-130). */
  guitar?: GuitarTechnique;

  // --- Misc ---
  /** Staff number for multi-staff instruments (piano: 1=treble, 2=bass). */
  staff?: number;
  /** Free-form tags for analysis or UI state. */
  tags?: ReadonlyArray<string>;
}

// Lazy memo for offsetQuarters: Note instances are frozen, so the cache lives
// in a module-level WeakMap instead of an own property.
const offsetCache = new WeakMap<Note, Rational>();

function snapshotGrace(value: GraceNote | boolean | undefined): GraceNote | boolean | undefined {
  return typeof value === 'object' ? Object.freeze({...value}) : value;
}

function assertValidPerformed(value: PerformedAttributes | undefined): void {
  if (value === undefined) return;
  if (!value || typeof value !== 'object') {
    throw new TypeError('note performed timing must be an object');
  }
  if (!Number.isFinite(value.onsetSec) || value.onsetSec < 0) {
    throw new RangeError('note performed onsetSec must be a finite non-negative number');
  }
  if (!Number.isFinite(value.durationSec) || value.durationSec < 0) {
    throw new RangeError('note performed durationSec must be a finite non-negative number');
  }
  if (!Number.isSafeInteger(value.velocity) || value.velocity < 1 || value.velocity > 127) {
    throw new RangeError('note performed velocity must be an integer from 1 to 127');
  }
}

function snapshotPerformed(value: PerformedAttributes | undefined): PerformedAttributes | undefined {
  return value && Object.freeze({...value});
}

function snapshotSlur(value: SlurValue | undefined): SlurValue | undefined {
  for (const mark of typeof value === 'object' ? Array.isArray(value) ? value : [value] : []) {
    if (mark?.placement !== undefined && mark.placement !== 'above' && mark.placement !== 'below') {
      throw new TypeError('note slur placement must be above or below');
    }
  }
  if (Array.isArray(value)) return Object.freeze(value.map((mark) => Object.freeze({...mark})));
  return typeof value === 'object' ? Object.freeze({...value}) : value;
}

function snapshotBeams(value: ReadonlyArray<BeamMark> | undefined): ReadonlyArray<BeamMark> | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) throw new TypeError('note beams must be an array');
  const numbers = new Set<number>();
  return Object.freeze(value.map((mark) => {
    if (!mark || !Number.isSafeInteger(mark.number) || mark.number < 1 || mark.number > 8) {
      throw new RangeError('note beam number must be an integer from 1 to 8');
    }
    if (numbers.has(mark.number)) throw new RangeError('note beam numbers must be unique');
    numbers.add(mark.number);
    if (!['begin', 'continue', 'end', 'forward hook', 'backward hook'].includes(mark.type)) {
      throw new TypeError('note beam type is invalid');
    }
    return Object.freeze({...mark});
  }));
}

function snapshotTupletMarks(value: ReadonlyArray<TupletMark> | undefined): ReadonlyArray<TupletMark> | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) throw new TypeError('note tupletMarks must be an array');
  return Object.freeze(value.map((mark) => {
    if (!mark || (mark.type !== 'start' && mark.type !== 'stop')) {
      throw new TypeError('note tuplet mark type must be start or stop');
    }
    if (mark.number !== undefined && (!Number.isSafeInteger(mark.number) || mark.number < 1 || mark.number > 16)) {
      throw new RangeError('note tuplet mark number must be an integer from 1 to 16');
    }
    if (mark.bracket !== undefined && typeof mark.bracket !== 'boolean') {
      throw new TypeError('note tuplet mark bracket must be a boolean');
    }
    if (mark.placement !== undefined && mark.placement !== 'above' && mark.placement !== 'below') {
      throw new TypeError('note tuplet mark placement must be above or below');
    }
    if (mark.showNumber !== undefined && !['actual', 'both', 'none'].includes(mark.showNumber)) throw new TypeError('note tuplet showNumber is invalid');
    return Object.freeze({...mark});
  }));
}

export class Note implements Readonly<NoteData> {
  readonly id!: NoteId;
  /**
   * Notated pitch. Declared non-optional for backward compatibility with
   * existing consumers, but `undefined` at runtime when `rest` is true —
   * check the `rest` flag before reading it on potentially-rest notes.
   */
  readonly pitch!: Pitch;
  readonly unpitched?: boolean;
  readonly percussion?: number;
  readonly cue?: boolean;
  readonly rest?: boolean;
  readonly restDisplay?: RestDisplay;
  readonly grace?: GraceNote | boolean;
  readonly onsetQuarters!: Rational;
  readonly duration!: Duration;
  readonly tupletId?: string;
  readonly tupletMarks?: ReadonlyArray<TupletMark>;
  readonly performed?: PerformedAttributes;
  readonly velocityOverride?: number;
  readonly voice!: VoiceId;
  readonly chord?: boolean;
  readonly beams?: ReadonlyArray<BeamMark>;
  readonly stem?: StemDirection;
  readonly printObject?: boolean;
  readonly articulations?: ReadonlyArray<Articulation>;
  readonly ornaments?: ReadonlyArray<Ornament>;
  readonly tie?: Tie;
  readonly tiePlacement?: 'above' | 'below';
  readonly slur?: SlurValue;
  readonly dynamic?: string;
  readonly lyric?: string;
  readonly guitar?: GuitarTechnique;
  readonly staff?: number;
  readonly tags?: ReadonlyArray<string>;

  constructor(data: NoteData) {
    if (!data || typeof data !== 'object') throw new TypeError('note data must be an object');
    if (!(data.onsetQuarters instanceof Rational)) {
      throw new TypeError(`note ${data.id}: onsetQuarters must be a Rational value`);
    }
    if (!(data.duration instanceof Duration) || !(data.duration.quarters instanceof Rational)) {
      throw new TypeError(`note ${data.id}: duration must be a Duration value`);
    }
    if (data.duration.quarters.lt(Rational.ZERO)) {
      throw new RangeError(`note ${data.id}: duration must not be negative`);
    }
    if (data.pitch != null && !(data.pitch instanceof Pitch)) {
      throw new TypeError(`note ${data.id}: pitch must be a Pitch value`);
    }
    assertValidPerformed(data.performed);
    if (data.velocityOverride !== undefined &&
        (!Number.isSafeInteger(data.velocityOverride) || data.velocityOverride < 1 || data.velocityOverride > 127)) {
      throw new RangeError('note velocityOverride must be an integer from 1 to 127');
    }
    if (data.percussion !== undefined &&
        (!Number.isSafeInteger(data.percussion) || data.percussion < 0 || data.percussion > 127)) {
      throw new RangeError('note percussion must be an integer from 0 to 127');
    }
    if (data.restDisplay !== undefined) {
      if (!data.rest || !data.restDisplay || !['A', 'B', 'C', 'D', 'E', 'F', 'G'].includes(data.restDisplay.step) ||
          !Number.isSafeInteger(data.restDisplay.octave) || data.restDisplay.octave < 0 || data.restDisplay.octave > 9) {
        throw new TypeError('note restDisplay requires a rest with a valid step and octave from 0 to 9');
      }
    }
    if (data.tiePlacement !== undefined && data.tiePlacement !== 'above' && data.tiePlacement !== 'below') throw new TypeError('note tiePlacement must be above or below');
    if (data.stem !== undefined && !['up', 'down', 'none', 'double'].includes(data.stem)) {
      throw new TypeError('note stem direction is invalid');
    }
    if (data.printObject !== undefined && typeof data.printObject !== 'boolean') {
      throw new TypeError('note printObject must be a boolean');
    }
    assert(
      data.rest === true || data.pitch != null,
      `note ${data.id}: non-rest notes must have a pitch`,
    );
    this.id = data.id;
    this.pitch = data.pitch!;
    this.unpitched = data.unpitched;
    this.percussion = data.percussion;
    this.cue = data.cue;
    this.rest = data.rest;
    this.restDisplay = data.restDisplay && Object.freeze({...data.restDisplay});
    this.grace = snapshotGrace(data.grace);
    this.onsetQuarters = data.onsetQuarters;
    this.duration = data.duration;
    this.tupletId = data.tupletId;
    this.tupletMarks = snapshotTupletMarks(data.tupletMarks);
    this.performed = snapshotPerformed(data.performed);
    this.velocityOverride = data.velocityOverride;
    this.voice = data.voice;
    this.chord = data.chord;
    this.beams = snapshotBeams(data.beams);
    this.stem = data.stem;
    this.printObject = data.printObject;
    this.articulations = data.articulations && Object.freeze([...data.articulations]);
    this.ornaments = data.ornaments && Object.freeze([...data.ornaments]);
    this.tie = data.tie;
    this.tiePlacement = data.tiePlacement;
    this.slur = snapshotSlur(data.slur);
    this.dynamic = data.dynamic;
    this.lyric = data.lyric;
    this.guitar = snapshotGuitar(data.guitar);
    this.staff = data.staff;
    this.tags = data.tags && Object.freeze([...data.tags]);
    Object.freeze(this);
  }

  /** Notated offset (onset + duration) in quarters. Computed once and memoized. */
  get offsetQuarters(): Rational {
    let offset = offsetCache.get(this);
    if (!offset) {
      offset = this.onsetQuarters.add(this.duration.quarters);
      offsetCache.set(this, offset);
    }
    return offset;
  }

  // --- Legacy tick-based accessors (480 PPQ). ---

  /** Onset in ticks at 480 PPQ. */
  get onset(): number {
    return Math.round(this.onsetQuarters.toFloat() * 480);
  }

  /** Offset (onset + duration) in ticks at 480 PPQ. */
  get endTick(): number {
    return Math.round(this.offsetQuarters.toFloat() * 480);
  }

  /** Duration in ticks at 480 PPQ. */
  get durationTicks(): number {
    return Math.round(this.duration.quarters.toFloat() * 480);
  }

  /** Effective MIDI velocity: explicit override, performed velocity, then 80. */
  get velocity(): number {
    return this.velocityOverride ?? this.performed?.velocity ?? 80;
  }

  /** Functional update — returns a new Note. */
  with(patch: Partial<NoteData>): Note {
    return new Note({...(this as NoteData), ...patch});
  }

  toJSON() {
    return {
      id: this.id,
      pitch: this.pitch?.toJSON(),
      unpitched: this.unpitched,
      percussion: this.percussion,
      cue: this.cue,
      rest: this.rest,
      restDisplay: this.restDisplay,
      grace: this.grace,
      onsetQuarters: this.onsetQuarters.toJSON(),
      duration: this.duration.toJSON(),
      tupletId: this.tupletId,
      tupletMarks: this.tupletMarks,
      performed: this.performed,
      velocityOverride: this.velocityOverride,
      voice: this.voice,
      chord: this.chord,
      beams: this.beams,
      stem: this.stem,
      printObject: this.printObject,
      articulations: this.articulations,
      ornaments: this.ornaments,
      tie: this.tie,
      tiePlacement: this.tiePlacement,
      slur: this.slur,
      dynamic: this.dynamic,
      lyric: this.lyric,
      guitar: this.guitar,
      staff: this.staff,
      tags: this.tags,
    };
  }
}
