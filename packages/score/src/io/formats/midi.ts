import {
  Duration,
  MeasureId,
  PartId,
  Pitch,
  Rational,
  ScoreBuilder,
  VoiceId,
  mergedTiedNotes,
  midiToPitch,
  noteVelocity,
  scoreKeySignatures,
  scoreTitle,
  soundingPitch,
  ticksToQuarters,
  type Alter,
  type KeySignature,
  type Part,
  type Score,
  type Step,
} from '../../core';
import type {ScoreDiagnostic, ScoreParseResult} from '../diagnostics';
import {exactPpq} from './exact-ppq';
import {META, readSmf, writeSmf, type SmfEvent, type SmfFile} from './smf';

export interface MIDIParseLimits {
  /** Maximum source size accepted by the direct parser. */
  maxInputBytes: number;
  /** Maximum number of `MTrk` chunks. */
  maxTracks: number;
  /** Maximum number of channel, meta and system events across all tracks. */
  maxEvents: number;
}

export type MIDIParseOptions = Partial<MIDIParseLimits>;

export const DEFAULT_MIDI_PARSE_LIMITS: Readonly<MIDIParseLimits> = Object.freeze({
  maxInputBytes: 32 * 1024 * 1024,
  maxTracks: 512,
  maxEvents: 1_000_000,
});

export class MIDIParseLimitError extends Error {
  readonly code = 'midi-parse-limit';

  constructor(message: string) {
    super(message);
    this.name = 'MIDIParseLimitError';
  }
}

export function resolveMIDIParseLimits(options: MIDIParseOptions = {}): MIDIParseLimits {
  const maxInputBytes = options.maxInputBytes ?? DEFAULT_MIDI_PARSE_LIMITS.maxInputBytes;
  const maxTracks = options.maxTracks ?? DEFAULT_MIDI_PARSE_LIMITS.maxTracks;
  const maxEvents = options.maxEvents ?? DEFAULT_MIDI_PARSE_LIMITS.maxEvents;
  if (!Number.isSafeInteger(maxInputBytes) || maxInputBytes < 1) {
    throw new RangeError('MIDI maxInputBytes must be a positive safe integer');
  }
  if (!Number.isSafeInteger(maxTracks) || maxTracks < 1) {
    throw new RangeError('MIDI maxTracks must be a positive safe integer');
  }
  if (!Number.isSafeInteger(maxEvents) || maxEvents < 1) {
    throw new RangeError('MIDI maxEvents must be a positive safe integer');
  }
  return {maxInputBytes, maxTracks, maxEvents};
}

/**
 * MIDI permits several meta events at one tick. Preserve their source order
 * explicitly: the shared TimeMap contract resolves a same-position collision
 * to the final declaration.
 */
function sortByTicks<T extends {ticks: number}>(entries: ReadonlyArray<T>): T[] {
  return entries
    .map((entry, declarationOrder) => ({entry, declarationOrder}))
    .sort((left, right) => left.entry.ticks - right.entry.ticks || left.declarationOrder - right.declarationOrder)
    .map(({entry}) => entry);
}

/** Number of source declarations shadowed by a later declaration at the same tick. */
function shadowedSameTickEntries<T extends {ticks: number}>(entries: ReadonlyArray<T>): number {
  let shadowed = 0;
  for (let index = 1; index < entries.length; index += 1) {
    if (entries[index - 1].ticks === entries[index].ticks) shadowed += 1;
  }
  return shadowed;
}

/**
 * `sortByTicks` keeps source order for diagnostics; consumers of a timeline
 * need just its observable value, for which the final same-tick declaration
 * wins.
 */
function retainLastEntryAtEachTick<T extends {ticks: number}>(entries: ReadonlyArray<T>): T[] {
  return entries.filter(
    (entry, index) => index === entries.length - 1 || entry.ticks !== entries[index + 1].ticks,
  );
}

/**
 * SMF text meta events carry raw bytes, and writers routinely pad or terminate
 * them with NUL — a track literally named `"Piano\0"` is common. Those bytes are
 * not printable text, and NUL in particular is illegal in XML 1.0, so leaving it
 * on the part name and id corrupts every downstream consumer (a MusicXML export
 * becomes unparseable). Strip C0/C1 controls on the way in and trim the result;
 * everything else, including non-ASCII names, is preserved as authored.
 */
function metaText(bytes: ArrayLike<number>): string {
  // eslint-disable-next-line no-control-regex
  return decodeMetaText(Uint8Array.from(bytes)).replace(/[\u0000-\u001F\u007F-\u009F]/g, '').trim();
}

/** The file says no encoding: UTF-8 where the bytes are that, Latin-1 where they are not. */
function decodeMetaText(bytes: Uint8Array): string {
  try { return new TextDecoder('utf-8', {fatal: true}).decode(bytes); } catch {
    return Array.from(bytes, (byte) => String.fromCharCode(byte)).join('');
  }
}

/** The events of the file, or an Error that says why the bytes are none. */
function readMidi(buffer: ArrayBuffer): SmfFile {
  const bytes = new Uint8Array(buffer);
  const header = bytes.length >= 14 && ascii(bytes, 0) === 'MThd';
  if (header && ((bytes[10] === 0 && bytes[11] === 0) || bytes.length <= 8 + readU32(bytes, 4))) throw new Error('The MIDI file has no tracks');
  try { return readSmf(bytes); } catch (cause) {
    throw Object.assign(new Error(`These bytes are not a valid MIDI file: ${(cause as Error).message}`), {cause});
  }
}

/** Exact ceiling used for synthetic MIDI measure labels without float drift. */
function ceilNonNegativeRational(value: Rational): number {
  if (value.num <= 0) return 0;
  const whole = Math.floor(value.num / value.den);
  return value.num % value.den === 0 ? whole : whole + 1;
}

function nominalMeasureLength(timeSignature: readonly number[]): Rational {
  return new Rational(4 * timeSignature[0], timeSignature[1]);
}

/** Index of the last entry at or before a tick, in entries sorted by tick; -1 before the first. */
function lastAt(entries: ReadonlyArray<{ticks: number}>, ticks: number): number {
  let low = -1;
  let high = entries.length - 1;
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if (entries[middle].ticks <= ticks) low = middle; else high = middle - 1;
  }
  return low;
}

/** Convert SMF ticks to seconds through the canonical tempo stream, whose first entry is at tick 0. */
function createTicksToSeconds(
  tempoEntries: ReadonlyArray<{ticks: number; bpm: number}>,
  ppq: number,
): (ticks: number) => number {
  const starts = [0];
  for (let index = 1; index < tempoEntries.length; index += 1) {
    const previous = tempoEntries[index - 1];
    starts.push(starts[index - 1] + ((tempoEntries[index].ticks - previous.ticks) / ppq) * (60 / previous.bpm));
  }
  return (ticks: number): number => {
    const index = Math.max(0, lastAt(tempoEntries, ticks));
    return starts[index] + ((ticks - tempoEntries[index].ticks) / ppq) * (60 / tempoEntries[index].bpm);
  };
}

/** A sounding note of one track, before its part is known. */
interface MidiNote {
  readonly ticks: number;
  end?: number;
  readonly key: number;
  readonly velocity: number;
  readonly channel: number;
  readonly program: number;
  lyric?: string;
}

interface MidiTrack {
  readonly name: string;
  readonly instrument: string;
  readonly notes: MidiNote[];
  readonly lyrics: {ticks: number; text: string}[];
  /** The sound a track without notes is set to, when it chooses one. */
  readonly sound?: {channel: number; program: number};
  readonly expression: boolean;
}

/**
 * The program of a channel at a tick. A program change is a state of its
 * channel, in whichever track of the file it stands.
 */
function programTimeline(tracks: ReadonlyArray<ReadonlyArray<SmfEvent>>): (channel: number, ticks: number) => number {
  const changes = Array.from({length: 16}, () => [] as {ticks: number; program: number}[]);
  for (const track of tracks) for (const event of track) {
    if ((event.status & 0xf0) === 0xc0) changes[event.status & 0x0f].push({ticks: event.tick, program: event.data[0]});
  }
  const timelines = changes.map(sortByTicks);
  return (channel, ticks) => timelines[channel][lastAt(timelines[channel], ticks)]?.program ?? 0;
}

/**
 * Pair the notes of a track. Of two equal notes that overlap, the first to
 * begin is the first to end; one whose end is missing lasts to the end of the
 * track, as it does in a synthesizer.
 */
function readTrackEvents(events: ReadonlyArray<SmfEvent>, programAt: (channel: number, ticks: number) => number): MidiTrack & {unended: number} {
  const notes: MidiNote[] = [];
  const open = new Map<number, MidiNote[]>();
  const lyrics: {ticks: number; text: string}[] = [];
  let name = '', instrument = '', expression = false;
  let sound: MidiTrack['sound'];
  for (const {tick: ticks, status, meta, data} of events) {
    if (meta !== undefined) {
      if (meta === META.trackName) name ||= metaText(data);
      else if (meta === META.instrumentName) instrument ||= metaText(data);
      else if (meta === META.lyric) { const text = metaText(data); if (text) lyrics.push({ticks, text}); }
      continue;
    }
    const channel = status & 0x0f, kind = status & 0xf0;
    if (kind === 0xc0) sound = {channel, program: data[0]};
    if (kind === 0xb0 || kind === 0xe0) expression = true;
    if (kind !== 0x90 && kind !== 0x80) continue;
    const slot = channel * 128 + data[0];
    if (kind === 0x90 && data[1] > 0) {
      const note: MidiNote = {ticks, key: data[0], velocity: data[1], channel, program: programAt(channel, ticks)};
      notes.push(note);
      const sounding = open.get(slot);
      if (sounding) sounding.push(note); else open.set(slot, [note]);
    } else {
      const ended = open.get(slot)?.shift();
      if (ended) ended.end = ticks;
    }
  }
  let unended = 0;
  const end = events[events.length - 1]?.tick ?? 0;
  for (const note of notes) if (note.end === undefined) { note.end = end; unended += 1; }
  return {name, instrument, notes, lyrics, expression, unended, sound};
}

/** Put each syllable on the first note of its tick; the number that found none. */
function attachLyrics(lyrics: MidiTrack['lyrics'], notes: ReadonlyArray<MidiNote>): number {
  const byTick = new Map<number, MidiNote>();
  for (const note of notes) if (!byTick.has(note.ticks)) byTick.set(note.ticks, note);
  let lost = 0;
  for (const {ticks, text} of lyrics) {
    const note = byTick.get(ticks);
    if (note && note.lyric === undefined) note.lyric = text; else lost += 1;
  }
  return lost;
}

/**
 * Some writers keep the words of a voice in a track of their own. Such a
 * track belongs to the voice whose notes begin where its syllables stand.
 */
function placeLyrics(tracks: ReadonlyArray<MidiTrack>): number {
  let lost = 0;
  const free = tracks.filter((track) => track.notes.length > 0 && !track.lyrics.length)
    .map(({notes}) => ({notes, onsets: new Set(notes.map((note) => note.ticks))}));
  for (const track of tracks) {
    if (!track.lyrics.length) continue;
    if (track.notes.length) { lost += attachLyrics(track.lyrics, track.notes); continue; }
    let best = -1, bestCount = 0;
    free.forEach(({onsets}, index) => {
      const count = track.lyrics.filter(({ticks}) => onsets.has(ticks)).length;
      if (count > bestCount) { best = index; bestCount = count; }
    });
    if (bestCount * 2 < track.lyrics.length || best < 0) { lost += track.lyrics.length; continue; }
    lost += attachLyrics(track.lyrics, free.splice(best, 1)[0].notes);
  }
  return lost;
}

const FIFTHS_STEPS: readonly Step[] = ['F', 'C', 'G', 'D', 'A', 'E', 'B'];

/**
 * Spell a key number in a key signature. The twelve names nearest to the key
 * on the line of fifths are its scale and the altered notes that are common in
 * it: in C major F# C# G# Eb Bb, in A minor D# in place of Eb.
 */
function spellInKey(midi: number, key: KeySignature): Pitch {
  const lowest = key.fifths - (key.mode === 'minor' ? 2 : 3);
  // C is 0 on the line; seven semitones to a fifth.
  const place = lowest + ((((midi * 7 - lowest) % 12) + 12) % 12);
  const step = FIFTHS_STEPS[(((place + 1) % 7) + 7) % 7];
  const alter = Math.floor((place + 1) / 7);
  return new Pitch(step, alter as Alter, (midi - alter - Pitch.STEP_TO_SEMITONE[step]) / 12 - 1);
}

/** More bars than this come from a meter nobody plays; such a file keeps its meters without a grid. */
const MAX_MIDI_MEASURES = 16_384;

interface MidiMeasure {ticks: number; length: Rational; number: number; meter?: readonly number[]; key?: KeySignature}

/**
 * Bars from the meters of a file: each meter begins one, and the bar before
 * it is cut short when it was not full.
 */
function layOutMeasures(meters: ReadonlyArray<{ticks: number; timeSignature: readonly number[]}>, end: number, ppq: number): MidiMeasure[] | undefined {
  const measures: MidiMeasure[] = [];
  for (const [index, meter] of meters.entries()) {
    const nominal = nominalMeasureLength(meter.timeSignature);
    const next = meters[index + 1]?.ticks ?? Infinity;
    const start = ticksToQuarters(meter.ticks, ppq);
    for (let count = 0; ; count += 1) {
      const onset = start.add(nominal.mul(new Rational(count)));
      const ticks = onset.toFloat() * ppq;
      if (ticks >= next || (ticks >= end && measures.length > 0)) break;
      if (measures.length >= MAX_MIDI_MEASURES) return undefined;
      const rest = next === Infinity ? undefined : ticksToQuarters(next, ppq).sub(onset);
      measures.push({ticks, length: rest?.lt(nominal) ? rest : nominal, number: measures.length + 1,
        ...(count === 0 ? {meter: meter.timeSignature} : {})});
    }
  }
  return measures;
}

/** Put each key signature on the bar it begins, or on the next bar when it stands inside one; the number that had to move. */
function placeKeys(keys: ReadonlyArray<{ticks: number; key: KeySignature}>, measures: ReadonlyArray<MidiMeasure>): number {
  let moved = 0;
  for (const {ticks, key} of keys) {
    const before = lastAt(measures, ticks);
    const measure = measures[before]?.ticks === ticks ? measures[before] : measures[before + 1];
    if (measure?.ticks !== ticks) moved += 1;
    if (measure) measure.key = key;
  }
  return moved;
}

/**
 * Build a Score from a SMF byte buffer. MIDI is a Performed-view source:
 * we preserve exact onset/duration/velocity via Note.performed and
 * project the same timing into notated quarter-positions for the model.
 */
export function parseMIDI(buffer: ArrayBuffer, options: MIDIParseOptions = {}): Score {
  return parseMIDIDetailed(buffer, options).score;
}

/**
 * Parse SMF data while recording normalisations that the Score model does not
 * reconstruct from MIDI's performance-oriented representation.
 */
export function parseMIDIDetailed(buffer: ArrayBuffer, options: MIDIParseOptions = {}): ScoreParseResult {
  assertMIDIStructureLimits(buffer, options);
  const header = new Uint8Array(buffer);
  if (header.length >= 14 && ascii(header, 0) === 'MThd' && readU32(header, 4) >= 6) {
    if ((header[12] & 0x80) !== 0) {
      throw new Error('SMPTE-timed MIDI is not supported; convert to quarter-note PPQ timing first');
    }
    if (header[12] === 0 && header[13] === 0) throw new Error('MIDI PPQ must be positive');
    if (header[8] !== 0 || header[9] > 1) {
      throw new Error('MIDI format 2 independent sequences are not supported; load a format 0 or 1 file');
    }
  }
  const {ppq, format, tracks: events, incomplete} = readMidi(buffer);
  const builder = new ScoreBuilder();
  const diagnostics: ScoreDiagnostic[] = [];
  const report = (code: string, severity: ScoreDiagnostic['severity'], message: string) => {
    diagnostics.push({code, severity, format: 'midi', message});
  };
  const counted = (count: number, thing: string) => `${count} ${thing}${count === 1 ? '' : 's'}`;

  const programAt = programTimeline(events);
  const tracks = events.map((track) => readTrackEvents(track, programAt));
  const metas = events.flat().filter((event) => event.meta !== undefined);
  const tempos = metas.filter(({meta, data}) => meta === META.tempo && data.length === 3)
    .map(({tick, data}) => ({ticks: tick, bpm: 60_000_000 / (data[0] * 65536 + data[1] * 256 + data[2])}))
    .filter(({bpm}) => Number.isFinite(bpm));
  const timeSignatures = metas.filter(({meta, data}) => meta === META.meter && data.length >= 2 && data[0] > 0 && data[1] <= 16)
    .map(({tick, data}) => ({ticks: tick, timeSignature: [data[0], 2 ** data[1]] as [number, number]}));
  // Each staff of a file repeats its key: at one tick the first track speaks for all.
  const keySignatures = sortByTicks(metas.filter(({meta, data}) => meta === META.key && data.length === 2)
    .map(({tick, data}) => ({ticks: tick, key: {fifths: data[0] << 24 >> 24, mode: data[1] ? 'minor' : 'major'} as KeySignature})))
    .filter(({ticks, key}, index, all) => Math.abs(key.fifths) <= 7 && (index === 0 || all[index - 1].ticks !== ticks));

  const tempoEntries = sortByTicks(
    tempos.length ? tempos : [{ticks: 0, bpm: 120}],
  );
  const shadowedTempoEvents = shadowedSameTickEntries(tempoEntries);
  // SMF's default tempo applies until its first tempo meta event. Do not
  // retroactively apply a future declaration to the score's opening span.
  if (tempoEntries[0].ticks > 0) tempoEntries.unshift({ticks: 0, bpm: 120});
  const canonicalTempoEntries = retainLastEntryAtEachTick(tempoEntries);
  const ticksToSeconds = createTicksToSeconds(canonicalTempoEntries, ppq);
  for (const t of canonicalTempoEntries) {
    builder.addTempo({atQuarters: ticksToQuarters(t.ticks, ppq), bpm: t.bpm});
  }

  const meterEntries = sortByTicks(
    timeSignatures.length ? timeSignatures : [{ticks: 0, timeSignature: [4, 4] as [number, number]}],
  );
  const shadowedMeterEvents = shadowedSameTickEntries(meterEntries);
  if (shadowedTempoEvents > 0) report('midi-same-tick-tempo-normalized', 'warning',
    `Retained the last tempo declaration at each shared MIDI tick (${counted(shadowedTempoEvents, 'earlier declaration')} normalised)`);
  if (shadowedMeterEvents > 0) report('midi-same-tick-meter-normalized', 'warning',
    `Retained the last meter declaration at each shared MIDI tick (${counted(shadowedMeterEvents, 'earlier declaration')} normalised)`);
  // SMF's default meter applies until its first time-signature meta event.
  if (meterEntries[0].ticks > 0) {
    meterEntries.unshift({ticks: 0, timeSignature: [4, 4] as [number, number]});
  }

  // TimeMap resolves shared-position collisions to the final declaration.
  // Canonicalise before deriving synthetic measure labels so a shadowed
  // same-tick event cannot advance a label that never reaches the TimeMap.
  const canonicalMeterEntries = retainLastEntryAtEachTick(meterEntries);

  // MIDI has meters and writes no bars. Derive the same labels as TimeMap's no-grid
  // path: any consumed fraction of the preceding nominal bar advances the next
  // label (ceil, not floor). That prevents a mid-bar change from arriving as
  // m2 and being canonically exposed as m3.
  let measureNumber = 1;
  let previousAtQuarters = ticksToQuarters(canonicalMeterEntries[0].ticks, ppq);
  let previousMeasureLength = nominalMeasureLength(canonicalMeterEntries[0].timeSignature);
  canonicalMeterEntries.forEach((sig, i) => {
    const atQuarters = ticksToQuarters(sig.ticks, ppq);
    if (i > 0) {
      const consumedMeasures = ceilNonNegativeRational(
        atQuarters.sub(previousAtQuarters).div(previousMeasureLength),
      );
      measureNumber += Math.max(1, consumedMeasures);
    }
    builder.addMeter({
      atQuarters,
      measureNumber,
      timeSignature: {numerator: sig.timeSignature[0], denominator: sig.timeSignature[1]},
    });
    previousAtQuarters = atQuarters;
    previousMeasureLength = nominalMeasureLength(sig.timeSignature);
  });

  const end = tracks.reduce((latest, track) => track.notes.reduce((last, note) => Math.max(last, note.end!, note.ticks + 1), latest), 0);
  const measures = layOutMeasures(canonicalMeterEntries, end, ppq);
  if (measures) {
    const moved = placeKeys(keySignatures, measures);
    if (moved > 0) report('midi-key-signature-moved', 'info',
      `${counted(moved, 'key signature')} inside a bar ${moved === 1 ? 'holds' : 'hold'} from the next bar on`);
    for (const {ticks, length, number, meter, key} of measures) builder.addMeasure({
      id: MeasureId(`m${number}`), number, durationQuarters: length,
      onsetQuarters: ticksToQuarters(ticks, ppq),
      timeSignature: meter && {numerator: meter[0], denominator: meter[1]}, keySignature: key,
    });
  } else report('midi-measure-grid-not-reconstructed', 'warning',
    `The meters of this file make more than ${MAX_MIDI_MEASURES.toLocaleString()} bars; it is read without bars and key signatures`);
  const keyed = measures?.filter((measure) => measure.key) ?? [];

  const lostLyrics = placeLyrics(tracks);
  // The first track of a format 1 file conducts, unless it has notes: its name is that of the piece.
  const conductor = format === 1 && !tracks[0].notes.length ? tracks[0] : undefined;
  if (conductor?.name && !/^control track$/i.test(conductor.name)) builder.setMetadata({title: conductor.name});

  // Same-named tracks must not collapse into one part (that silently merges /
  // drops notes) — deduplicate ids with a -2, -3, … suffix.
  const usedPartIds = new Set<string>();
  const usedNames = new Set<string>();
  let deduplicatedPartIds = 0;
  for (const track of tracks) {
    if (track === conductor) continue;
    // A part has one channel and one program, so a track with more becomes more parts.
    const sounds = new Map<string, {channel: number; program: number; notes: MidiNote[]}>();
    for (const note of track.notes) {
      const key = `${note.channel} ${note.program}`;
      const sound = sounds.get(key);
      if (sound) sound.notes.push(note); else sounds.set(key, {channel: note.channel, program: note.program, notes: [note]});
    }
    if (!sounds.size) {
      if (!track.name && !track.sound) continue;
      sounds.set('', {channel: 0, program: 0, ...track.sound, notes: []});
    }
    if (track.name && usedNames.has(track.name)) deduplicatedPartIds += 1;
    usedNames.add(track.name);
    for (const {channel, program, notes} of sounds.values()) {
      const name = track.name || track.instrument || `Track ${usedPartIds.size + 1}`;
      const baseId = track.name || `track-${usedPartIds.size + 1}`;
      let candidate = baseId;
      for (let n = 2; usedPartIds.has(candidate); n += 1) candidate = `${baseId}-${n}`;
      usedPartIds.add(candidate);
      const partId = PartId(candidate);
      builder.addPart({id: partId, name, midiProgram: program, midiChannel: channel});
      const voice = VoiceId(`${partId}-v1`);
      for (const note of notes) {
        const key = keyed[lastAt(keyed, note.ticks)]?.key;
        const onsetSec = ticksToSeconds(note.ticks);
        // A note that ends on the tick of its begin, as those of a drum may, has a tick to be heard in.
        const length = Math.max(1, note.end! - note.ticks);
        builder.addNote(partId, {
          id: builder.newNoteId(),
          // On the drum channel a key number names a drum, not a degree of the key.
          pitch: key && channel !== 9 ? spellInKey(note.key, key) : midiToPitch(note.key),
          onsetQuarters: ticksToQuarters(note.ticks, ppq),
          duration: new Duration({base: ticksToQuarters(length, ppq)}),
          voice,
          ...(note.lyric === undefined ? {} : {lyric: note.lyric}),
          performed: {onsetSec, durationSec: ticksToSeconds(note.ticks + length) - onsetSec, velocity: note.velocity},
        });
      }
    }
  }

  if (incomplete > 0) report('midi-track-incomplete', 'warning',
    `${counted(incomplete, 'track')} end${incomplete === 1 ? 's' : ''} before ${incomplete === 1 ? 'its' : 'their'} time, as in a file that was cut off; what is there is read`);
  if (deduplicatedPartIds > 0) report('midi-track-id-deduplicated', 'warning',
    `Deduplicated ${counted(deduplicatedPartIds, 'same-named MIDI track')} into distinct Score Part ids`);
  const unended = tracks.reduce((sum, track) => sum + track.unended, 0);
  if (unended > 0) report('midi-note-end-missing', 'warning',
    `${counted(unended, 'note')} without an end last${unended === 1 ? 's' : ''} to the end of the track`);
  if (lostLyrics > 0) report('midi-lyrics-ignored', 'warning', `Ignored ${counted(lostLyrics, 'syllable')} that no note begins with`);
  const expressive = tracks.filter((track) => track.expression).length;
  if (expressive > 0) report('midi-expression-events-ignored', 'warning',
    `Ignored control-change or pitch-bend data from ${counted(expressive, 'MIDI track')}`);

  return {score: builder.build(), diagnostics: Object.freeze(diagnostics)};
}

/** Count SMF chunks/events before the events are read. */
export function assertMIDIStructureLimits(buffer: ArrayBuffer, options: MIDIParseOptions = {}): void {
  const limits = resolveMIDIParseLimits(options);
  if (buffer.byteLength > limits.maxInputBytes) {
    throw new MIDIParseLimitError(
      `MIDI resource limit exceeded: input is ${buffer.byteLength.toLocaleString()} bytes (maxInputBytes is ${limits.maxInputBytes.toLocaleString()})`,
    );
  }
  const bytes = new Uint8Array(buffer);
  if (bytes.length < 8 || ascii(bytes, 0) !== 'MThd') return; // preserve the parser's normal malformed-file error

  const headerLength = readU32(bytes, 4);
  let cursor = 8 + headerLength;
  let tracks = 0;
  let events = 0;

  while (cursor + 8 <= bytes.length) {
    const type = ascii(bytes, cursor);
    const length = readU32(bytes, cursor + 4);
    const start = cursor + 8;
    const end = start + length;
    if (!Number.isSafeInteger(end) || end > bytes.length) return; // let the reader report truncation
    cursor = end;
    if (type !== 'MTrk') continue;

    tracks += 1;
    if (tracks > limits.maxTracks) {
      throw new MIDIParseLimitError(
        `MIDI resource limit exceeded: more than ${limits.maxTracks.toLocaleString()} tracks`,
      );
    }
    events = countTrackEvents(bytes, start, end, events, limits.maxEvents);
  }
}

function countTrackEvents(
  bytes: Uint8Array,
  start: number,
  end: number,
  initialEvents: number,
  maxEvents: number,
): number {
  let cursor = start;
  let runningStatus = 0;
  let events = initialEvents;
  while (cursor < end) {
    cursor = skipVlq(bytes, cursor, end); // delta time
    if (cursor >= end) return events;

    let status = bytes[cursor];
    if (status < 0x80) {
      if (runningStatus === 0) return events; // malformed; defer the detailed error to the reader
      status = runningStatus;
    } else {
      cursor += 1;
      if (status < 0xf0) runningStatus = status;
    }

    events += 1;
    if (events > maxEvents) {
      throw new MIDIParseLimitError(
        `MIDI resource limit exceeded: more than ${maxEvents.toLocaleString()} events`,
      );
    }

    if (status === 0xff) {
      if (cursor >= end) return events;
      cursor += 1; // meta type
      const length = readVlq(bytes, cursor, end);
      cursor = Math.min(end, length.next + length.value);
      continue;
    }
    if (status === 0xf0 || status === 0xf7) {
      const length = readVlq(bytes, cursor, end);
      cursor = Math.min(end, length.next + length.value);
      continue;
    }

    const high = status & 0xf0;
    const dataBytes = high === 0xc0 || high === 0xd0 ? 1 : high >= 0x80 && high <= 0xe0 ? 2 : systemDataBytes(status);
    if (dataBytes < 0) return events;
    cursor = Math.min(end, cursor + dataBytes);
  }
  return events;
}

function skipVlq(bytes: Uint8Array, cursor: number, end: number): number {
  return readVlq(bytes, cursor, end).next;
}

function readVlq(bytes: Uint8Array, cursor: number, end: number): {value: number; next: number} {
  let value = 0;
  for (let count = 0; cursor < end && count < 4; count += 1) {
    const byte = bytes[cursor++];
    value = value * 128 + (byte & 0x7f);
    if ((byte & 0x80) === 0) break;
  }
  return {value, next: cursor};
}

function systemDataBytes(status: number): number {
  if (status === 0xf1 || status === 0xf3) return 1;
  if (status === 0xf2) return 2;
  if (status === 0xf6 || status >= 0xf8) return 0;
  return -1;
}

function readU32(bytes: Uint8Array, offset: number): number {
  return ((bytes[offset] * 0x1000000) + (bytes[offset + 1] << 16) + (bytes[offset + 2] << 8) + bytes[offset + 3]) >>> 0;
}

function ascii(bytes: Uint8Array, offset: number): string {
  return String.fromCharCode(bytes[offset], bytes[offset + 1], bytes[offset + 2], bytes[offset + 3]);
}

/** A part's channel: its own, that of the drums, or the next one no other part has. */
function assignChannels(parts: ReadonlyArray<Part>): number[] {
  const taken = new Set(parts.flatMap((part) => part.midiChannel ?? []));
  const free = Array.from({length: 16}, (_, channel) => channel).filter((channel) => channel !== 9 && !taken.has(channel));
  let next = 0;
  return parts.map((part) => {
    if (part.midiChannel != null) return part.midiChannel;
    if (part.notes.some((note) => note.unpitched) && part.notes.every((note) => note.unpitched || note.rest)) return 9;
    // With more parts than channels the last free one is shared, and its program changes with the notes.
    return free.length ? free[Math.min(next++, free.length - 1)] : 0;
  });
}

const metaEvent = (tick: number, meta: number, data: ArrayLike<number>): SmfEvent => ({tick, status: 0xff, meta, data});

/**
 * Serialize a Score back to SMF. Uses each note's performed timing when
 * available, otherwise derives ticks from the notated quarters via PPQ.
 */
export function serializeMIDI(score: Score, opts: {ppq?: number} = {}): Uint8Array {
  const ppq = opts.ppq ?? exactPpq(score, 0x7fff);
  if (!Number.isInteger(ppq) || ppq < 1 || ppq > 0x7fff) {
    throw new RangeError('MIDI PPQ must be an integer between 1 and 32767');
  }
  const performedSecondsToQuarters = createPerformedSecondsProjector(score);
  const text = new TextEncoder();
  const ticksOf = (quarters: Rational) => Math.round(quarters.toFloat() * ppq);

  const title = scoreTitle(score);
  const conductor: SmfEvent[] = title ? [metaEvent(0, META.trackName, text.encode(title))] : [];
  for (const {tick, fifths, mode} of scoreKeySignatures(score, ppq)) {
    conductor.push(metaEvent(tick, META.key, [fifths & 0xff, mode === 'minor' ? 1 : 0]));
  }
  for (const tempo of score.timeMap.tempi) {
    // Three bytes hold at most 16.8 seconds to a quarter note.
    const microseconds = Math.max(1, Math.min(0xffffff, Math.round(60_000_000 / (tempo.bpm * (tempo.unit ?? 1)))));
    conductor.push(metaEvent(ticksOf(tempo.atQuarters), META.tempo, [microseconds >> 16, microseconds >> 8 & 0xff, microseconds & 0xff]));
  }
  for (const {atQuarters, numerator, denominator} of barMeters(score)) {
    const power = Math.log2(denominator);
    // A bar of 300 quarters or of thirds of a note has no place in the format; the meter before it goes on.
    if (numerator <= 0xff && Number.isInteger(power)) conductor.push(metaEvent(ticksOf(atQuarters), META.meter, [numerator, power, 24, 8]));
  }

  const channels = assignChannels(score.parts);
  const written = score.parts.map((part) => {
    const notes: {ticks: number; end: number; key: number; velocity: number; lyric?: string}[] = [];
    for (const event of mergedTiedNotes(part)) {
      const note = event.first;
      if (note.grace || note.cue) continue; // silent, and no inferred steal time for notation-only grace notes
      // MIDI sources can carry a performed-time overlay that deliberately
      // differs from their notated position (human timing, swing, recording
      // capture). Convert that clock time through this score's tempo map so
      // the emitted SMF preserves the performed event rather than silently
      // snapping it back to notation. Project directly at the requested PPQ:
      // TimeMap.secondsToQuarters() is a legacy 480-PPQ compatibility inverse
      // and would otherwise erase sub-480 timing before this final rounding.
      const ticks = note.performed
        ? Math.round(performedSecondsToQuarters(note.performed.onsetSec) * ppq)
        : ticksOf(note.onsetQuarters);
      let end = ticks + 1;
      for (const member of event.notes) {
        end = Math.max(end, member.performed
          ? Math.round(performedSecondsToQuarters(member.performed.onsetSec + member.performed.durationSec) * ppq)
          : ticksOf(member.offsetQuarters));
      }
      const key = soundingPitch(note, part).midi;
      if (!Number.isInteger(key) || key < 0 || key > 127) {
        throw new RangeError(`MIDI sounding pitch must be an integer between 0 and 127 (got ${key})`);
      }
      notes.push({ticks, end, key, velocity: noteVelocity(note), lyric: note.lyric});
    }
    return notes;
  });

  const tracks = score.parts.map((part, index) => {
    const events: SmfEvent[] = [metaEvent(0, META.trackName, text.encode(part.name ?? part.id))];
    // At one tick a sounding note ends before the next begins.
    for (const {end, key} of written[index]) events.push({tick: end, status: 0x80 | channels[index], data: [key, 0]});
    return events;
  });
  for (const channel of new Set(channels)) {
    const members = score.parts.flatMap((part, index) => channels[index] === channel ? [{program: part.midiProgram ?? 0, index}] : []);
    if (new Set(members.map(({program}) => program)).size === 1) {
      for (const {program, index} of members) tracks[index].push({tick: 0, status: 0xc0 | channel, data: [program]});
      continue;
    }
    // Parts with several sounds share the channel: it takes each sound where its notes begin.
    let current: number | undefined;
    const starts = members.flatMap(({program, index}) => written[index].map(({ticks}) => ({ticks, program, index})));
    for (const {ticks, program, index} of starts.sort((left, right) => left.ticks - right.ticks)) {
      if (program !== current) tracks[index].push({tick: ticks, status: 0xc0 | channel, data: [program]});
      current = program;
    }
  }
  score.parts.forEach((_, index) => {
    for (const {ticks, key, velocity, lyric} of written[index]) {
      if (lyric) tracks[index].push(metaEvent(ticks, META.lyric, text.encode(lyric)));
      tracks[index].push({tick: ticks, status: 0x90 | channels[index], data: [key, velocity]});
    }
  });
  return writeSmf(ppq, [conductor, ...tracks]);
}

/**
 * The meters of a score with those that its bars need. The format has no bars,
 * and a reader counts them out from the meters: a pickup and any other bar that
 * is not as long as its meter says gets a meter of its own length, as notation
 * programs write it, and the bar behind it the usual one again.
 */
function barMeters(score: Score): {atQuarters: Rational; numerator: number; denominator: number}[] {
  const meters = score.timeMap.meters.map(({atQuarters, timeSignature}) => ({atQuarters, ...timeSignature}));
  const added = new Map<string, (typeof meters)[number]>();
  let next = 0;
  let usual = meters[0];
  let restore = false;
  for (const {onsetQuarters: start, offsetQuarters: end} of score.measures) {
    while (meters[next]?.atQuarters.lte(start)) { usual = meters[next++]!; restore &&= !usual.atQuarters.eq(start); }
    if (!usual) break;
    const length = end.sub(start);
    const beats = length.mul(new Rational(usual.denominator, 4));
    const full = nominalMeasureLength([usual.numerator, usual.denominator]);
    const change = meters[next]?.atQuarters;
    // The next meter cuts a bar short by itself, and one inside a bar begins another in any case.
    if (length.eq(full) || change?.lt(end) || change?.eq(end) && length.lt(full)) {
      if (restore) added.set(start.toString(), {...usual, atQuarters: start});
      restore = false;
      continue;
    }
    added.set(start.toString(), {atQuarters: start, numerator: beats.num, denominator: usual.denominator * beats.den});
    restore = true;
  }
  return [...meters.filter(({atQuarters}) => !added.has(atQuarters.toString())), ...added.values()].sort((left, right) => left.atQuarters.cmp(right.atQuarters));
}

/**
 * Build an O(log tempo-events) inverse for performed seconds. Unlike the
 * public legacy TimeMap inverse, this keeps float quarter precision until the
 * final target-PPQ tick rounding in serializeMIDI().
 */
function createPerformedSecondsProjector(score: Score): (seconds: number) => number {
  const segments = score.timeMap.tempi.map((tempo) => ({
    seconds: score.timeMap.quartersToSeconds(tempo.atQuarters),
    quarters: tempo.atQuarters.toFloat(),
    secondsPerQuarter: 60 / (tempo.bpm * (tempo.unit ?? 1)),
  }));

  return (seconds: number): number => {
    if (!(seconds > 0)) return 0;
    let low = 0;
    let high = segments.length - 1;
    let index = 0;
    while (low <= high) {
      const mid = (low + high) >> 1;
      if (segments[mid].seconds <= seconds) {
        index = mid;
        low = mid + 1;
      } else {
        high = mid - 1;
      }
    }
    const segment = segments[index];
    return segment.quarters + (seconds - segment.seconds) / segment.secondsPerQuarter;
  };
}
