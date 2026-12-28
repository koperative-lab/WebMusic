import {
  Duration,
  MeasureId,
  PartId,
  Pitch,
  Rational,
  ScoreBuilder,
  VoiceId,
  type Alter,
  type Articulation,
  type BarlineStyle,
  type BeamMark,
  type Clef,
  type GraceNote,
  type GuitarTechnique,
  type MeasureRepeat,
  type ScoreMetadata,
  type KeySignature,
  type NoteData,
  type Ornament,
  type PartKeyChange,
  type PartDirection,
  type Score,
  type SlurMark,
  type Step,
  type StemDirection,
  type Transpose,
  type TupletMark,
} from '../../../core';
import { transposedKey, transposeSemitones } from '../../../core/query/transposition';
import type { ScoreDiagnostic, ScoreParseResult } from '../../diagnostics';
import { MusicXmlLevels } from './levels';
import { SILENCE_ID } from './silence';
import { readMeter, walkMusicXmlMeasure, type MusicXmlNoteEvent } from './measure-walker';
import {
  attrsOf,
  childList,
  childOf,
  childText,
  childrenOf,
  parseOrderedXml,
  requireNumber,
  tagOf,
  textOf,
  type OrderedXmlNode,
  type OrderedXmlParseOptions,
} from './ordered-tree';

export type MusicXMLParseOptions = OrderedXmlParseOptions;

/**
 * Parse score-partwise MusicXML into a Score and recoverable diagnostics.
 * This is the explicit boundary for callers that need to inspect information
 * the normalised Score model could not represent.
 */
export function parseMusicXMLDetailed(xml: string, options: MusicXMLParseOptions = {}): ScoreParseResult {
  const document = parseOrderedXml(xml, options);
  if (document.some((node) => tagOf(node) === 'score-timewise')) {
    throw new Error('score-timewise MusicXML documents are not supported — ' + 'convert to score-partwise first.');
  }
  const root = document.find((node) => tagOf(node) === 'score-partwise');
  if (!root) {
    throw new Error('Unsupported MusicXML document: expected score-partwise');
  }

  const diagnostics = new MusicXmlDiagnosticCollector();
  const builder = new ScoreBuilder();
  builder.setMetadata(collectMetadata(root));
  const partInfo = collectPartInfo(root);
  const parts = childList(root, 'part');
  const partIds = parts.map((part, index) => {
    const id = PartId(String(attrsOf(part).id ?? `P${index + 1}`));
    const info = partInfo.get(String(id));
    builder.addPart({
      id,
      name: info?.name ?? id,
      abbreviation: info?.abbreviation,
      midiProgram: info?.program,
      midiChannel: info?.channel,
      staves: detectPartStaves(part),
      transpose: detectPartTranspose(part, () => diagnostics.warn('musicxml-transpose-change-ignored',
        `Part ${id} changes its transposition; the first one is kept for all its notes`, {partId: String(id)})),
      clefChanges: [],
      directions: [],
    });
    return id;
  });

  const lengths = measureLengths(parts, diagnostics);
  const keys = parts.map((part) => partKeys(part, lengths));
  const soundingKeys = keysThatSound(keys, parts.map((part) => transposeSemitones(detectPartTranspose(part))));
  const masterGrid = parseMasterTimeline(parts[0], lengths, soundingKeys, builder, diagnostics);
  const tempos = new MusicXmlTempos();
  parts.forEach((part, index) => {
    if (keys[index].length > 0 && !sameKeys(keys[index], soundingKeys)) builder.setKeyChanges(partIds[index], keys[index]);
    tempos.part();
    parsePartNotes(part, partIds[index], masterGrid, partInfo.get(String(partIds[index]))?.drums, tempos, builder, diagnostics);
  });
  tempos.addTo(builder, diagnostics);

  return { score: builder.build(), diagnostics: diagnostics.toArray() };
}

/** Parse a score-partwise MusicXML document into the immutable Score model. */
export function parseMusicXML(xml: string, options: MusicXMLParseOptions = {}): Score {
  return parseMusicXMLDetailed(xml, options).score;
}

/** One authoritative measure position from the first (master) MusicXML part. */
interface MasterMeasure {
  readonly number: number;
  readonly onsetQuarters: Rational;
  readonly durationQuarters: Rational;
}

/**
 * How long each bar is. The first part says so, except where it does not fill
 * the bar: many files leave a silent bar of a part empty or write only its
 * beginning. Then the fullest part counts, up to what the meter allows.
 */
function measureLengths(parts: readonly OrderedXmlNode[], diagnostics: MusicXmlDiagnosticCollector): readonly Rational[] {
  const walked = parts.map((part) => {
    const state = {divisions: 1};
    return childList(part, 'measure').map((measure) => walkMusicXmlMeasure(measure, state));
  });
  let nominal = new Rational(4);
  return (parts[0] ? childList(parts[0], 'measure') : []).map((measure, index) => {
    for (const attributes of childList(measure, 'attributes')) {
      const time = parseTimeSignature(attributes, diagnostics);
      if (time) nominal = new Rational(4 * time.numerator, time.denominator);
    }
    let length = walked[0][index];
    for (const part of walked) {
      const other = part[index];
      if (other?.gt(length) && !other.gt(nominal)) length = other;
    }
    // A bar without anything in it lasts its meter.
    return length.eq(Rational.ZERO) ? nominal : length;
  });
}

/** The key signatures of a part at the bars where they stand. */
function partKeys(part: OrderedXmlNode, lengths: readonly Rational[]): PartKeyChange[] {
  const keys: PartKeyChange[] = [];
  const state = {divisions: 1};
  let onsetQuarters = Rational.ZERO;
  for (const [index, measure] of childList(part, 'measure').entries()) {
    let keySignature: KeySignature | undefined;
    walkMusicXmlMeasure(measure, state, (event) => {
      if (event.kind === 'attributes' && event.atQuarters.eq(Rational.ZERO)) keySignature = parseKeySignature(event.node) ?? keySignature;
    });
    if (keySignature) keys.push({onsetQuarters, keySignature});
    if (!lengths[index]) break;
    onsetQuarters = onsetQuarters.add(lengths[index]);
  }
  return keys;
}

/**
 * The keys the bars show are those that sound: they are read from the first
 * part that sounds in the key it writes, at any octave, and else worked out
 * from the first part with keys.
 */
function keysThatSound(keys: readonly PartKeyChange[][], semitones: readonly number[]): readonly PartKeyChange[] {
  const written = (test: (index: number) => boolean) => keys.findIndex((changes, index) => changes.length > 0 && test(index));
  const concert = written((index) => semitones[index] % 12 === 0);
  const part = concert < 0 ? written(() => true) : concert;
  return (keys[part] ?? []).map((change) => ({...change, keySignature: transposedKey(change.keySignature, semitones[part])}));
}

function sameKeys(left: readonly PartKeyChange[], right: readonly PartKeyChange[]): boolean {
  return left.length === right.length && left.every((change, index) => change.onsetQuarters.eq(right[index].onsetQuarters) &&
    change.keySignature.fifths === right[index].keySignature.fifths);
}

/** The bar numbers of the file when each is a number of its own; a pickup bar is often 0. */
function authoredNumbers(measures: readonly OrderedXmlNode[]): readonly number[] | undefined {
  const numbers = measures.map((measure) => String(attrsOf(measure).number ?? ''));
  return numbers.every((number) => /^\d{1,9}$/.test(number)) && new Set(numbers.map(Number)).size === numbers.length
    ? numbers.map(Number) : undefined;
}

/**
 * Tempos of all parts: most files write them in the first, some in the part
 * they print them over. An earlier part has the word where two speak at once.
 */
class MusicXmlTempos {
  private entries: Array<{atQuarters: Rational; bpm: number; part: number}> = [];
  private current = -1;
  part(): void { this.current += 1; }
  add(atQuarters: Rational, bpm: number): void {
    // Tempo 0 is written by some programs to stop a preview; it is no tempo.
    if (bpm > 0) this.entries.push({atQuarters: atQuarters.lt(Rational.ZERO) ? Rational.ZERO : atQuarters, bpm, part: this.current});
  }
  addTo(builder: ScoreBuilder, diagnostics: MusicXmlDiagnosticCollector): void {
    this.entries.sort((left, right) => left.atQuarters.cmp(right.atQuarters) || left.part - right.part);
    // MusicXML, like SMF, does not let a later declaration retroactively
    // change the opening tempo. Keep Core's documented default before it.
    if (this.entries.length > 0 && !this.entries[0].atQuarters.eq(Rational.ZERO)) builder.addTempo({atQuarters: Rational.ZERO, bpm: 120});
    let previous: (typeof this.entries)[number] | undefined;
    for (const entry of this.entries) {
      if (previous?.atQuarters.eq(entry.atQuarters)) {
        if (entry.part !== previous.part) continue;
        diagnostics.warnSamePositionTempo(entry.atQuarters);
      }
      builder.addTempo({atQuarters: entry.atQuarters, bpm: entry.bpm});
      previous = entry;
    }
  }
}

/** Use the first part as the authoritative measure and meter timeline. */
function parseMasterTimeline(
  masterPart: OrderedXmlNode | undefined,
  lengths: readonly Rational[],
  keys: readonly PartKeyChange[],
  builder: ScoreBuilder,
  diagnostics: MusicXmlDiagnosticCollector,
): readonly MasterMeasure[] {
  const meterEntries: Array<{
    atQuarters: Rational;
    measureNumber: number;
    timeSignature: { numerator: number; denominator: number };
    declarationOrder: number;
  }> = [];
  let nextMeterDeclarationOrder = 0;
  const masterGrid: MasterMeasure[] = [];
  const state = { divisions: 1 };
  let cumulativeQuarters = Rational.ZERO;
  let measureNumber = 0;

  const measures = masterPart ? childList(masterPart, 'measure') : [];
  const numbers = authoredNumbers(measures);
  const repeats = collectRepeats(measures);
  for (const [index, measure] of measures.entries()) {
    measureNumber = numbers?.[index] ?? index + 1;
    let timeSignature: { numerator: number; denominator: number } | undefined;
    let measureClefs: Map<number, Clef> | undefined;

    const durationQuarters = lengths[index];
    walkMusicXmlMeasure(measure, state, (event) => {
      if (event.kind !== 'attributes') return;
      const atMeasureBoundary = event.atQuarters.eq(Rational.ZERO);
      const time = parseTimeSignature(event.node, diagnostics);
      if (time) {
        if (atMeasureBoundary) {
          meterEntries.push({
            atQuarters: cumulativeQuarters,
            measureNumber,
            timeSignature: time,
            declarationOrder: nextMeterDeclarationOrder++,
          });
          // The Score Measure model represents declarations at its start;
          // retain the final same-position declaration, matching TimeMap.
          timeSignature = time;
        } else {
          diagnostics.warnMidMeasureAttribute('time', measureNumber, event.atQuarters);
        }
      }
      if (!atMeasureBoundary && parseKeySignature(event.node)) {
        diagnostics.warnMidMeasureAttribute('key', measureNumber, event.atQuarters);
      }
      for (const clefNode of childList(event.node, 'clef')) {
        const clef = parseClef(clefNode);
        if (!clef) continue;
        if (!atMeasureBoundary) {
          // The per-part clef stream below retains the exact position. The
          // compatibility Measure field represents only boundary declarations.
          continue;
        }
        if (!measureClefs) measureClefs = new Map();
        measureClefs.set(staffNumber(attrsOf(clefNode).number) ?? 1, clef);
      }
    });

    const clefList = measureClefs ? ([...measureClefs.entries()] as Array<[number, Clef]>) : [];
    const barlines = childList(measure, 'barline');
    const barlineStart = barlines.find((barline) => attrsOf(barline).location === 'left');
    const barlineEnd = barlines.find((barline) => (attrsOf(barline).location ?? 'right') === 'right');
    builder.addMeasure({
      ...repeats[index],
      id: MeasureId(`m${index + 1}`),
      number: measureNumber,
      onsetQuarters: cumulativeQuarters,
      durationQuarters,
      timeSignature,
      keySignature: keys.find((change) => change.onsetQuarters.eq(cumulativeQuarters))?.keySignature,
      barlineStart: barlineStart ? childText(barlineStart, 'bar-style') as BarlineStyle | undefined : undefined,
      barlineEnd: barlineEnd ? childText(barlineEnd, 'bar-style') as BarlineStyle | undefined : undefined,
      clef: clefList.length === 1 && clefList[0][0] === 1 ? clefList[0][1] : undefined,
      clefs:
        clefList.length > 1 || (clefList.length === 1 && clefList[0][0] !== 1)
          ? Object.fromEntries(clefList)
          : undefined,
    });
    masterGrid.push({
      number: measureNumber,
      onsetQuarters: cumulativeQuarters,
      durationQuarters,
    });
    cumulativeQuarters = cumulativeQuarters.add(durationQuarters);
  }

  meterEntries.sort(
    (left, right) => left.atQuarters.cmp(right.atQuarters) || left.declarationOrder - right.declarationOrder,
  );
  for (const entry of meterEntries) {
    builder.addMeter({
      atQuarters: entry.atQuarters,
      measureNumber: entry.measureNumber,
      timeSignature: entry.timeSignature,
    });
  }

  return Object.freeze(masterGrid);
}

function parsePartNotes(
  part: OrderedXmlNode,
  partId: PartId,
  masterGrid: readonly MasterMeasure[],
  drums: ReadonlyMap<string, number> | undefined,
  tempos: MusicXmlTempos,
  builder: ScoreBuilder,
  diagnostics: MusicXmlDiagnosticCollector,
): void {
  const state = { divisions: 1 };
  const measures = childList(part, 'measure');
  const tupletGroups = new MusicXmlTupletGroups(String(partId));
  const guitar = new MusicXmlGuitarState();
  const levels = new MusicXmlLevels();
  const notes: NoteData[] = [];
  let unmatchedMeasureStart =
    masterGrid.length > 0
      ? masterGrid[masterGrid.length - 1].onsetQuarters.add(masterGrid[masterGrid.length - 1].durationQuarters)
      : Rational.ZERO;
  for (const [measureIndex, measure] of measures.entries()) {
    const measureNumber = measureDiagnosticNumber(measure, measureIndex + 1);
    const masterMeasure = masterGrid[measureIndex];
    const measureStartQuarters = masterMeasure?.onsetQuarters ?? unmatchedMeasureStart;
    guitar.measure(measureStartQuarters);
    const staffOf = (text: unknown): number | undefined => {
      const staff = staffNumber(text);
      if (text != null && staff === undefined) diagnostics.warn('musicxml-staff-ignored',
        `Part ${partId} names a staff that is no whole number from 1; it is left out`, {partId: String(partId), measureNumber});
      return staff;
    };
    const measureQuarters = walkMusicXmlMeasure(measure, state, (event) => {
      if (event.kind === 'attributes') {
        for (const node of childList(event.node, 'clef')) {
          const clef = parseClef(node);
          if (clef) builder.addClefChange(partId, {
            onsetQuarters: measureStartQuarters.add(event.atQuarters),
            staff: staffOf(attrsOf(node).number) ?? 1, clef,
          });
        }
        return;
      }
      if (event.kind === 'tempo') { tempos.add(measureStartQuarters.add(event.atQuarters), event.bpm); return; }
      if (event.kind === 'sound') {
        const {attributes} = event;
        const percent = loudness(attributes);
        if (percent !== undefined) levels.sound(measureStartQuarters.add(event.atQuarters), percent);
        if (['dacapo', 'dalsegno', 'tocoda', 'fine'].some((jump) => attributes[jump] != null)) {
          diagnostics.warn('musicxml-jump-ignored', 'D.C., D.S., coda and fine are not followed when repeats are expanded', {measureNumber});
        }
        return;
      }
      if (event.kind === 'direction') {
        const onset = measureStartQuarters.add(event.atQuarters);
        for (const type of childList(event.node, 'direction-type')) for (const marks of childList(type, 'dynamics')) {
          levels.mark(onset, childrenOf(marks).map(tagOf));
        }
        const guitarDashes = guitar.direction(event.node, onset);
        for (const direction of parseDirections(event.node, onset, staffOf(childText(event.node, 'staff')), () =>
          diagnostics.warnUnsupportedDirection(String(partId), measureNumber), guitarDashes)) builder.addDirection(partId, direction);
        return;
      }
      if (event.kind !== 'note' || String(attrsOf(event.node).id ?? '').startsWith(SILENCE_ID)) return;
      const tupletMarks = parseTupletMarks(event.node);
      const common = {
        id: builder.newNoteId(),
        onsetQuarters: measureStartQuarters.add(event.onsetQuarters),
        duration: noteDuration(event, childList(event.node, 'dot').length, () =>
          diagnostics.warnDurationMismatch(String(partId), measureNumber)),
        voice: VoiceId(`${partId}-${event.voiceLabel}`),
        staff: staffOf(childText(event.node, 'staff')),
        tupletId: tupletGroups.noteGroup(event, tupletMarks),
        tupletMarks,
        beams: parseBeams(event.node),
        stem: parseStem(event.node),
        printObject: attrsOf(event.node)['print-object'] === 'no' ? false :
          attrsOf(event.node)['print-object'] === 'yes' ? true : undefined,
        slur: parseSlurs(event.node),
        articulations: parseArticulations(event.node),
        ornaments: parseOrnaments(event.node),
      };
      const technique = event.isRest ? undefined
        : guitar.note(event.node, event.voiceLabel, common.onsetQuarters, common.staff);
      if (event.isRest) {
        const rest = childOf(event.node, 'rest')!;
        const step = childText(rest, 'display-step');
        const octave = childText(rest, 'display-octave');
        notes.push({ ...common, rest: true,
          restDisplay: step != null && octave != null ? {step: step as Step, octave: requireNumber(octave, '<rest><display-octave>')} : undefined,
        });
        return;
      }
      const pitch = parseNotePitch(event.node, () => diagnostics.warn('musicxml-microtone-rounded',
        `Notes of part ${partId} between two semitones are read as the nearest one`, {partId: String(partId), measureNumber}));
      if (!pitch) {
        diagnostics.warnMissingPitch(String(partId), measureNumber);
        return;
      }
      const lyrics = childList(event.node, 'lyric');
      if (lyrics.length > 1) diagnostics.warn('musicxml-lyric-verses-ignored',
        `Part ${partId} has several verses; the first is kept`, {partId: String(partId), measureNumber});
      const dynamic = notationChildren(event.node, 'dynamics').flatMap(childrenOf).map(tagOf);
      if (dynamic.length > 0) levels.mark(common.onsetQuarters, dynamic);
      const percent = loudness(attrsOf(event.node));
      if (percent !== undefined) levels.note(common.id, percent);
      notes.push({
        ...common,
        pitch: pitch.pitch,
        unpitched: pitch.unpitched || undefined,
        percussion: pitch.unpitched ? drumKey(event.node, drums) : undefined,
        cue: childOf(event.node, 'cue') ? true : undefined,
        lyric: parseLyric(lyrics),
        dynamic: dynamic.length > 0 ? dynamic.join(' ') : undefined,
        grace: event.isGrace ? parseGrace(event.node) : undefined,
        chord: event.isChord,
        tie: parseTie(childList(event.node, 'tie')),
        tiePlacement: parseTiePlacement(event.node),
        ...(technique ? {guitar: technique} : {}),
      });
    });
    if (masterMeasure) {
      if (!measureQuarters.eq(masterMeasure.durationQuarters)) {
        diagnostics.warnPartMeasureDurationMismatch(
          String(partId),
          measureNumber,
          measureQuarters,
          masterMeasure.durationQuarters,
        );
      }
    } else {
      diagnostics.warnPartMeasureOutsideMasterGrid(String(partId), measureNumber);
      unmatchedMeasureStart = unmatchedMeasureStart.add(measureQuarters);
    }
  }
  for (const note of notes) builder.addNote(partId, note.rest ? note : {...note, velocityOverride: levels.velocity(note.id, note.onsetQuarters)});
  if (measures.some((measure) => childOf(measure, 'harmony'))) diagnostics.warn('musicxml-harmony-ignored',
    `The chord symbols of part ${partId} are not kept`, {partId: String(partId)});
  if (masterGrid.length > measures.length) {
    diagnostics.warnPartMeasureCountMismatch(String(partId), measures.length, masterGrid.length);
  }
}

function measureDiagnosticNumber(measure: OrderedXmlNode, fallback: number): number {
  const parsed = Number(attrsOf(measure).number);
  return Number.isSafeInteger(parsed) ? parsed : fallback;
}

/**
 * Bound and aggregate diagnostics so malformed input cannot allocate one
 * warning per note. Entries aggregate by family and part; the first measure
 * is retained as a useful location hint.
 */
class MusicXmlDiagnosticCollector {
  private static readonly maximumEntries = 100;
  private readonly entries = new Map<
    string,
    {
      diagnostic: ScoreDiagnostic;
      occurrences: number;
    }
  >();
  private omitted = 0;

  warnUnsupportedDirection(partId: string, measureNumber: number): void {
    const code = 'musicxml-direction-unsupported';
    this.add(code, 'A direction outside the supported text, dynamics, metronome, pedal and wedge subset was not retained',
      {partId, measureNumber}, `${code}\u0000${partId}`);
  }

  warnDurationMismatch(partId: string, measureNumber: number): void {
    const code = 'musicxml-notation-duration-mismatch';
    this.add(code,
      `Notated type, dots and time-modification disagree with <duration> in part ${partId}; ` +
      'the encoded musical timing is retained with a compatible duration base',
      {partId, measureNumber}, `${code}\u0000${partId}`);
  }

  warnMissingPitch(partId: string, measureNumber: number): void {
    const code = 'musicxml-note-without-pitch';
    const key = `${code}\u0000${partId}`;
    const existing = this.entries.get(key);
    if (existing) {
      existing.occurrences += 1;
      return;
    }
    if (this.entries.size >= MusicXmlDiagnosticCollector.maximumEntries) {
      this.omitted += 1;
      return;
    }
    this.entries.set(key, {
      diagnostic: {
        code,
        severity: 'warning',
        format: 'musicxml',
        message: `Skipped a note without <pitch> or <unpitched> in part ${partId}`,
        location: { partId, measureNumber },
      },
      occurrences: 1,
    });
  }

  /** Report the documented last-declaration-wins policy for one tempo position. */
  warnSamePositionTempo(atQuarters: Rational): void {
    const code = 'musicxml-tempo-same-position-normalized';
    const key = `${code}\u0000${atQuarters.toString()}`;
    const existing = this.entries.get(key);
    if (existing) {
      existing.occurrences += 1;
      return;
    }
    if (this.entries.size >= MusicXmlDiagnosticCollector.maximumEntries) {
      this.omitted += 1;
      return;
    }
    this.entries.set(key, {
      diagnostic: {
        code,
        severity: 'warning',
        format: 'musicxml',
        message: `Multiple tempo declarations occur at quarter ${atQuarters}; ` + 'the final declaration is retained',
      },
      occurrences: 1,
    });
  }

  /**
   * A real Measure grid owns MBS coordinates. Moving a time-signature event
   * into its middle would make q → MBS → q non-invertible, so every
   * mid-measure attribute is deliberately reported rather than relocated.
   */
  warnMidMeasureAttribute(attribute: 'time' | 'key' | 'clef', measureNumber: number, atQuarters: Rational): void {
    const messages = {
      time:
        `A <time> declaration occurs ${atQuarters} quarters into measure ${measureNumber}; ` +
        'it is not added to the TimeMap because the Score measure grid cannot represent a partial-bar meter change without breaking MBS round-trips',
      key:
        `A <key> declaration occurs ${atQuarters} quarters into measure ${measureNumber}; ` +
        'the Score model only stores key signatures at measure boundaries, so it was not moved',
      clef:
        `A <clef> declaration occurs ${atQuarters} quarters into measure ${measureNumber}; ` +
        'the Score model only stores clefs at measure boundaries, so it was not moved',
    } as const;
    const code = `musicxml-mid-measure-${attribute}-ignored`;
    this.add(code, messages[attribute], { measureNumber }, `${code}\u0000${measureNumber}\u0000${atQuarters}`);
  }

  warnPartMeasureDurationMismatch(
    partId: string,
    measureNumber: number,
    partDuration: Rational,
    masterDuration: Rational,
  ): void {
    const code = 'musicxml-part-measure-duration-mismatch';
    this.add(
      code,
      `Part ${partId} measure ${measureNumber} encodes ${partDuration} quarters, ` +
        `but the master measure encodes ${masterDuration}; note positions use the master start`,
      { partId, measureNumber },
      `${code}\u0000${partId}\u0000${measureNumber}`,
    );
  }

  warnPartMeasureOutsideMasterGrid(partId: string, measureNumber: number): void {
    const code = 'musicxml-part-measure-outside-master-grid';
    this.add(
      code,
      `Part ${partId} contains measure ${measureNumber} beyond the authoritative master grid; ` +
        'it is placed after the final master measure',
      { partId, measureNumber },
      `${code}\u0000${partId}`,
    );
  }

  warnPartMeasureCountMismatch(partId: string, partCount: number, masterCount: number): void {
    const code = 'musicxml-part-measure-count-mismatch';
    this.add(
      code,
      `Part ${partId} contains ${partCount} measures while the master grid contains ${masterCount}; ` +
        'missing measures retain the master timeline without synthesized notes',
      { partId },
      `${code}\u0000${partId}`,
    );
  }

  /** One warning of a kind for each part. */
  warn(code: string, message: string, location: ScoreDiagnostic['location']): void {
    this.add(code, message, location, `${code}\u0000${location?.partId ?? ''}`);
  }

  private add(code: string, message: string, location: ScoreDiagnostic['location'], key: string): void {
    const existing = this.entries.get(key);
    if (existing) {
      existing.occurrences += 1;
      return;
    }
    if (this.entries.size >= MusicXmlDiagnosticCollector.maximumEntries) {
      this.omitted += 1;
      return;
    }
    this.entries.set(key, {
      diagnostic: {
        code,
        severity: 'warning',
        format: 'musicxml',
        message,
        location,
      },
      occurrences: 1,
    });
  }

  toArray(): readonly ScoreDiagnostic[] {
    const diagnostics = [...this.entries.values()].map(({ diagnostic, occurrences }) =>
      occurrences === 1
        ? diagnostic
        : {
            ...diagnostic,
            message: `${diagnostic.message} (${occurrences} occurrences; first location shown)`,
          },
    );
    if (this.omitted > 0) {
      diagnostics.push({
        code: 'diagnostics-truncated',
        severity: 'warning',
        format: 'musicxml',
        message:
          `Suppressed ${this.omitted} additional diagnostic famil${this.omitted === 1 ? 'y' : 'ies'} ` +
          `(maximum ${MusicXmlDiagnosticCollector.maximumEntries})`,
      });
    }
    return Object.freeze(diagnostics);
  }
}

function parseTimeSignature(attributes: OrderedXmlNode, diagnostics: MusicXmlDiagnosticCollector): { numerator: number; denominator: number } | undefined {
  const meter = readMeter(attributes);
  if (!meter || [meter.numerator, meter.denominator].every((count) => Number.isInteger(count) && count > 0)) return meter;
  diagnostics.warn('musicxml-time-unsupported', 'A meter that is no whole number of note values is left out', undefined);
  return undefined;
}

const KEY_MODES: readonly string[] = ['major', 'minor', 'dorian', 'phrygian', 'lydian', 'mixolydian', 'aeolian', 'locrian'];

/** A key of up to seven signs. `<mode>` may also be "none" or a word of another tradition: then the key has no mode. */
function parseKeySignature(attributes: OrderedXmlNode): KeySignature | undefined {
  const fifths = childOf(attributes, 'key') && childText(childOf(attributes, 'key')!, 'fifths');
  if (fifths == null) return undefined;
  const count = requireNumber(fifths, '<key><fifths>');
  if (!Number.isInteger(count) || Math.abs(count) > 7) return undefined;
  const mode = childText(childOf(attributes, 'key')!, 'mode')?.toLowerCase();
  return {fifths: count, ...(mode && KEY_MODES.includes(mode) ? {mode: mode as KeySignature['mode']} : {})};
}

/**
 * Repeats and endings from the bar lines of the first part. A repeat whose
 * beginning is not written goes back to the bar after the repeat before it, or
 * to the beginning of the piece.
 */
function collectRepeats(measures: readonly OrderedXmlNode[]): Array<{repeat?: MeasureRepeat; volta?: readonly number[]}> {
  const bars = measures.map((measure) => {
    const bar: {forward?: boolean; back?: MeasureRepeat; ending?: number[]; closes?: boolean} = {};
    for (const barline of childList(measure, 'barline')) {
      const ending = childOf(barline, 'ending');
      const type = ending && attrsOf(ending).type;
      if (type === 'start') bar.ending = String(attrsOf(ending!).number ?? '').split(/[\s,]+/).map(Number).filter((number) => Number.isSafeInteger(number) && number > 0);
      else if (type) bar.closes = true;
      const repeat = childOf(barline, 'repeat');
      const direction = repeat && attrsOf(repeat).direction;
      if (direction === 'forward') bar.forward = true;
      else if (direction === 'backward') {
        const times = Number(attrsOf(repeat!).times);
        bar.back = {end: true, ...(Number.isSafeInteger(times) && times > 0 ? {times} : {})};
      }
    }
    return bar;
  });
  const voltas: Array<readonly number[] | undefined> = bars.map(() => undefined);
  bars.forEach((bar, index) => {
    if (!bar.ending?.length) return;
    // A bracket nobody closes holds to its repeat sign, or for its first bar only.
    let next = index + 1;
    while (next < bars.length && !bars[next].ending) next += 1;
    const until = (test: (candidate: typeof bar) => unknown) => bars.slice(index, next).findIndex(test);
    const length = Math.max(0, until((each) => each.closes) < 0 ? until((each) => each.back) : until((each) => each.closes));
    for (let covered = index; covered <= index + length; covered += 1) voltas[covered] = bar.ending;
  });

  // Where the section that is being read begins, and whether a repeat sign says so.
  let start = 0, begun = false, returned = false;
  const starts = new Set<number>();
  bars.forEach((bar, index) => {
    // Past the last ending of a repeat a new section begins.
    if (returned && !voltas[index]) { start = index; begun = false; returned = false; }
    if (bar.forward) { start = index; begun = true; returned = false; starts.add(index); }
    if (!bar.back) return;
    if (!begun) starts.add(start);
    begun = true;
    returned = true;
  });
  return bars.map((bar, index) => ({
    ...(bar.back || starts.has(index) ? {repeat: {...(starts.has(index) ? {start: true} : {}), ...bar.back}} : {}),
    ...(voltas[index] ? {volta: voltas[index]} : {}),
  }));
}

const DURATION_BASES: Readonly<Record<string, readonly [number, number]>> = {
  maxima: [32, 1], long: [16, 1], breve: [8, 1], whole: [4, 1], half: [2, 1], quarter: [1, 1],
  eighth: [1, 2], '16th': [1, 4], '32nd': [1, 8], '64th': [1, 16], '128th': [1, 32],
  '256th': [1, 64], '512th': [1, 128], '1024th': [1, 256],
};

function noteDuration(event: MusicXmlNoteEvent, dots: number, mismatch: () => void): Duration {
  if (event.isGrace || event.durationQuarters.eq(Rational.ZERO)) {
    return new Duration({ base: Rational.ZERO });
  }
  const modification = childOf(event.node, 'time-modification');
  const tuplet = modification ? [
    requireNumber(childText(modification, 'actual-notes'), '<time-modification><actual-notes>'),
    requireNumber(childText(modification, 'normal-notes'), '<time-modification><normal-notes>'),
  ] as const : [1, 1] as const;
  const writtenBase = DURATION_BASES[childText(event.node, 'type') ?? ''];
  if (writtenBase) {
    const written = new Duration({base: writtenBase, dots, tuplet});
    if (written.quarters.eq(event.durationQuarters)) return written;
    mismatch();
  }
  const numerator = Math.pow(2, dots);
  const denominator = Math.pow(2, dots + 1) - 1;
  const base = event.durationQuarters.mul(new Rational(numerator, denominator)).mul(new Rational(tuplet[0], tuplet[1]));
  return new Duration({ base, dots, tuplet });
}

function parseBeams(node: OrderedXmlNode): BeamMark[] | undefined {
  const beams = childList(node, 'beam').map((beam) => ({
    number: requireNumber(attrsOf(beam).number ?? 1, '<beam number>'),
    type: textOf(beam) as BeamMark['type'],
  }));
  return beams.length > 0 ? beams : undefined;
}

function parseStem(node: OrderedXmlNode): StemDirection | undefined {
  return childText(node, 'stem') as StemDirection | undefined;
}

function notationChildren(node: OrderedXmlNode, tag: string): OrderedXmlNode[] {
  return childList(node, 'notations').flatMap((notations) => childList(notations, tag));
}

function parseTupletMarks(node: OrderedXmlNode): TupletMark[] | undefined {
  const marks = notationChildren(node, 'tuplet').map((tuplet) => {
    const attrs = attrsOf(tuplet);
    return {
      type: attrs.type as TupletMark['type'],
      ...(attrs.number != null ? {number: requireNumber(attrs.number, '<tuplet number>')} : {}),
      ...(attrs.bracket != null ? {bracket: attrs.bracket === 'yes'} : {}),
      ...(attrs.placement != null ? {placement: attrs.placement as TupletMark['placement']} : {}),
      ...(attrs['show-number'] != null ? {showNumber: attrs['show-number'] as TupletMark['showNumber']} : {}),
    };
  });
  return marks.length > 0 ? marks : undefined;
}

function parseSlurs(node: OrderedXmlNode): SlurMark[] | undefined {
  const marks = notationChildren(node, 'slur').map((slur) => {
    const attrs = attrsOf(slur);
    return {
      type: attrs.type as SlurMark['type'],
      ...(attrs.number != null ? {number: requireNumber(attrs.number, '<slur number>')} : {}),
      ...(attrs.placement != null ? {placement: attrs.placement as SlurMark['placement']} : {}),
    };
  });
  return marks.length > 0 ? marks : undefined;
}

function parseArticulations(node: OrderedXmlNode): Articulation[] | undefined {
  const supported: Record<string, Articulation> = {staccato: 'staccato', accent: 'accent', tenuto: 'tenuto', 'strong-accent': 'marcato', staccatissimo: 'staccatissimo'};
  const marks = notationChildren(node, 'articulations').flatMap((group) => childrenOf(group).flatMap((mark) => {
    const value = supported[tagOf(mark) ?? ''];
    return value ? [value] : [];
  }));
  return marks.length ? marks : undefined;
}

const ORNAMENTS: Readonly<Record<string, Ornament>> = {
  'trill-mark': 'trill', mordent: 'mordent', 'inverted-mordent': 'mordent',
  turn: 'turn', 'inverted-turn': 'turn', 'delayed-turn': 'turn', 'delayed-inverted-turn': 'turn',
};

function parseOrnaments(node: OrderedXmlNode): Ornament[] | undefined {
  const marks = notationChildren(node, 'ornaments').flatMap(childrenOf).flatMap((mark) => ORNAMENTS[tagOf(mark)] ?? []);
  if (notationChildren(node, 'fermata').length > 0) marks.push('fermata');
  return marks.length > 0 ? [...new Set(marks)] : undefined;
}

/** The first verse. A syllable the word goes on from ends in a hyphen. */
function parseLyric(lyrics: readonly OrderedXmlNode[]): string | undefined {
  const first = lyrics.reduce<OrderedXmlNode | undefined>((best, lyric) =>
    !best || Number(attrsOf(lyric).number ?? 1) < Number(attrsOf(best).number ?? 1) ? lyric : best, undefined);
  if (!first) return undefined;
  let text = '';
  let syllabic: string | undefined;
  for (const child of childrenOf(first)) {
    const tag = tagOf(child);
    if (tag === 'syllabic') syllabic = textOf(child);
    // Two syllables sung on one note, as in "ti amo".
    // Some fonts keep the slur between them at a private place.
    else if (tag === 'elision') text += (textOf(child) ?? ' ').replace(/[\uE000-\uF8FF]+/g, '\u203F');
    else if (tag === 'text') text += textOf(child) ?? '';
  }
  text = text.trim();
  if (!text) return undefined;
  return (syllabic === 'begin' || syllabic === 'middle') && !text.endsWith('-') ? `${text}-` : text;
}

/** The drum an unpitched note names, or the only one its part has. */
function drumKey(node: OrderedXmlNode, drums: ReadonlyMap<string, number> | undefined): number | undefined {
  if (!drums?.size) return undefined;
  const instrument = childOf(node, 'instrument');
  if (instrument) return drums.get(String(attrsOf(instrument).id));
  return drums.size === 1 ? [...drums.values()][0] : undefined;
}

function parseTiePlacement(node: OrderedXmlNode): 'above' | 'below' | undefined {
  const attrs = notationChildren(node, 'tied').map(attrsOf).find((attrs) => attrs.placement != null || attrs.orientation != null);
  if (attrs?.placement === 'above' || attrs?.placement === 'below') return attrs.placement;
  return attrs?.orientation === 'over' ? 'above' : attrs?.orientation === 'under' ? 'below' : undefined;
}

function parseDirections(node: OrderedXmlNode, onsetQuarters: Rational, staff: number | undefined, unsupported: () => void, guitarDashes = false): PartDirection[] {
  const result: PartDirection[] = [];
  const parent = attrsOf(node);
  for (const directionType of childList(node, 'direction-type')) for (const child of childrenOf(directionType)) {
    const kind = tagOf(child);
    if (!kind) continue;
    // The dashed line of a P.M. or let ring is read as the notes' technique (DEC-130).
    if (kind === 'dashes' && guitarDashes) continue;
    const attrs = {...parent, ...attrsOf(child)};
    const common = {
      onsetQuarters,
      ...(staff !== undefined ? {staff} : {}),
      ...(attrs.placement ? {placement: attrs.placement as 'above' | 'below'} : {}),
      ...(attrs['print-object'] != null ? {printObject: attrs['print-object'] !== 'no'} : {}),
      ...Object.fromEntries(['default-x', 'default-y', 'relative-x', 'relative-y'].flatMap((key) =>
        attrs[key] == null ? [] : [[key.replace(/-([xy])/g, (_, letter: string) => letter.toUpperCase()), requireNumber(attrs[key], `<${kind} ${key}>`)]])),
    };
    if (kind === 'words' || kind === 'rehearsal') {
      const size = attrs['font-size'] == null ? undefined : Number(attrs['font-size']);
      result.push({...common, kind, text: textOf(child) ?? '',
        ...(attrs['font-style'] ? {fontStyle: attrs['font-style'] as 'normal' | 'italic'} : {}),
        ...(attrs['font-weight'] ? {fontWeight: attrs['font-weight'] as 'normal' | 'bold'} : {}),
        ...(Number.isFinite(size) ? {fontSize: size} : {}),
      });
    } else if (kind === 'dynamics') {
      result.push({...common, kind, values: childrenOf(child).flatMap((mark) => {
        const tag = tagOf(mark);
        return tag ? [tag === 'other-dynamics' ? textOf(mark) ?? '' : tag] : [];
      })});
    } else if (kind === 'pedal') {
      result.push({...common, kind, type: attrs.type as Extract<PartDirection, {kind: 'pedal'}>['type'],
        ...(attrs.number != null ? {number: requireNumber(attrs.number, '<pedal number>')} : {}),
        ...(attrs.line != null ? {line: attrs.line === 'yes'} : {}),
        ...(attrs.sign != null ? {sign: attrs.sign === 'yes'} : {}),
      });
    } else if (kind === 'wedge') {
      result.push({...common, kind, type: attrs.type as Extract<PartDirection, {kind: 'wedge'}>['type'],
        ...(attrs.number != null ? {number: requireNumber(attrs.number, '<wedge number>')} : {}),
        ...(attrs.spread != null ? {spread: requireNumber(attrs.spread, '<wedge spread>')} : {}),
        ...(attrs.niente != null ? {niente: attrs.niente === 'yes'} : {}),
      });
    } else if (kind === 'metronome') {
      const base = DURATION_BASES[childText(child, 'beat-unit') ?? ''];
      const perMinute = Number(childText(child, 'per-minute'));
      if (!base || !Number.isFinite(perMinute) || perMinute <= 0) { unsupported(); continue; }
      result.push({...common, kind, beatUnit: new Duration({base, dots: childList(child, 'beat-unit-dot').length}), perMinute,
        ...(attrs.parentheses != null ? {parentheses: attrs.parentheses === 'yes'} : {}),
      });
    } else unsupported();
  }
  return result;
}

const PALM_MUTE = /^\s*(p\.?\s*m\.?|palm[\s-]*mut(e|ing))[\s.-]*$/i;
const LET_RING = /^\s*let[\s-]*ring[\s.-]*$/i;
type MutableTechnique = {-readonly [Key in keyof GuitarTechnique]: GuitarTechnique[Key]};
/** A P.M. or let ring line: where it starts and, once it has stopped, where; a note struck at its stop is past it. */
interface MusicXmlGuitarSpan { readonly kind: 'palmMute' | 'letRing'; readonly staff?: number; readonly from: Rational; to?: Rational }

/**
 * What MusicXML says of how a guitarist plays each note (DEC-130): its
 * `<technical>` marks, slides, vibrato lines, and P.M. or let ring written as
 * words, alone or with a dashed line over the notes they hold for.
 *
 * A bar is written one voice after another, so the order of the file is not
 * the order of time: a P.M. or let ring holds for the notes struck while it
 * lasts, in whichever voice of its staff and wherever the file writes them.
 */
class MusicXmlGuitarState {
  /** Wavy lines open in each source voice, by number. */
  private readonly vibrato = new Map<string, Set<number>>();
  /** P.M. and let ring lines not yet stopped, by dashes number. */
  private readonly open = new Map<number, MusicXmlGuitarSpan>();
  /** Every line a note still to be read may be struck under: from where it starts to where it stops, or still open. */
  private spans: MusicXmlGuitarSpan[] = [];
  /** P.M. and let ring written without a line: they hold for the notes struck where they stand. */
  private points: {kind: 'palmMute' | 'letRing'; staff?: number; at: Rational}[] = [];

  /** A bar begins at `start`: what ended before it holds for no note still to be read. */
  measure(start: Rational): void {
    this.spans = this.spans.filter((span) => span.to === undefined || span.to.gt(start));
    this.points = this.points.filter((point) => !point.at.lt(start));
  }

  /** Read a direction's P.M. or let ring; true when its dashes belong to one. */
  direction(node: OrderedXmlNode, onset: Rational): boolean {
    const staff = staffNumber(childText(node, 'staff'));
    const kinds: ('palmMute' | 'letRing')[] = [];
    const dashes: {type?: string; number: number}[] = [];
    for (const directionType of childList(node, 'direction-type')) for (const child of childrenOf(directionType)) {
      const tag = tagOf(child);
      if (tag === 'words') {
        const text = textOf(child) ?? '';
        if (PALM_MUTE.test(text)) kinds.push('palmMute');
        else if (LET_RING.test(text)) kinds.push('letRing');
      } else if (tag === 'dashes') {
        const attrs = attrsOf(child);
        dashes.push({type: typeof attrs.type === 'string' ? attrs.type : undefined, number: attrs.number == null ? 1 : Number(attrs.number)});
      }
    }
    let handled = false;
    for (const dash of dashes) {
      const line = this.open.get(dash.number);
      if (dash.type === 'start' && kinds.length) {
        // A line started again under its number ends the one before it.
        if (line) line.to = onset;
        const span: MusicXmlGuitarSpan = {kind: kinds[0]!, staff, from: onset};
        this.open.set(dash.number, span);
        this.spans.push(span);
        handled = true;
      } else if (dash.type === 'stop' && line) { line.to = onset; this.open.delete(dash.number); handled = true; }
      else if (dash.type === 'continue' && line) handled = true;
    }
    if (kinds.length && !dashes.some((dash) => dash.type === 'start')) for (const kind of kinds) this.points.push({kind, staff, at: onset});
    return handled;
  }

  /** The technique of one note, or undefined when MusicXML says nothing of it. */
  note(node: OrderedXmlNode, voice: string, onset: Rational, staff: number | undefined): GuitarTechnique | undefined {
    const technique: MutableTechnique = {};
    let semitones = 0;
    let preBend = false;
    let release = false;
    for (const technical of notationChildren(node, 'technical')) for (const mark of childrenOf(technical)) {
      const tag = tagOf(mark);
      const value = Number(textOf(mark));
      if (tag === 'string' && Number.isSafeInteger(value) && value >= 1 && value <= 12) technique.string = value;
      else if (tag === 'fret' && Number.isSafeInteger(value) && value >= 0 && value <= 36) technique.fret = value;
      else if ((tag === 'hammer-on' || tag === 'pull-off') && attrsOf(mark).type === 'stop') technique.from = tag;
      else if (tag === 'bend') {
        const alter = Number(childText(mark, 'bend-alter'));
        // A release is its own <release/>, or in older files a bend back by a negative alter.
        if (childOf(mark, 'release') || alter < 0) release = true;
        else if (alter > 0) semitones = Math.max(semitones, Math.min(6, alter));
        if (childOf(mark, 'pre-bend')) preBend = true;
      } else if (tag === 'harmonic') technique.harmonic = childOf(mark, 'artificial') ? 'artificial' : 'natural';
      else if (tag === 'other-technical') {
        const text = textOf(mark) ?? '';
        if (PALM_MUTE.test(text)) technique.palmMute = true;
        else if (LET_RING.test(text)) technique.letRing = true;
      }
    }
    if (semitones > 0) technique.bend = {semitones, ...(preBend ? {preBend} : {}), ...(release ? {release} : {})};
    for (const slide of [...notationChildren(node, 'slide'), ...notationChildren(node, 'glissando')]) {
      if (attrsOf(slide).type === 'stop') technique.from = 'slide';
    }
    let open = this.vibrato.get(voice);
    if (open?.size) technique.vibrato = true;
    for (const ornaments of notationChildren(node, 'ornaments')) for (const line of childList(ornaments, 'wavy-line')) {
      const attrs = attrsOf(line);
      const number = attrs.number == null ? 1 : Number(attrs.number);
      technique.vibrato = true;
      if (attrs.type === 'start') { if (!open) this.vibrato.set(voice, open = new Set()); open.add(number); }
      else if (attrs.type === 'stop') open?.delete(number);
    }
    const holds = (each: {staff?: number}) => each.staff === undefined || staff === undefined || each.staff === staff;
    // By when the note is struck, not by where the file writes it: from the line's start up to its stop.
    for (const span of this.spans) {
      if (holds(span) && !onset.lt(span.from) && (span.to === undefined || onset.lt(span.to))) technique[span.kind] = true;
    }
    for (const point of this.points) if (point.at.eq(onset) && holds(point)) technique[point.kind] = true;
    return Object.keys(technique).length ? technique : undefined;
  }
}

/** Tuplet numbers repeat; pair endpoints independently in each source voice. */
class MusicXmlTupletGroups {
  private readonly voices = new Map<string, Map<number, string>>();
  private readonly chordGroups = new Map<string, {onset: Rational; group?: string}>();
  private nextGroup = 0;

  constructor(private readonly partId: string) {}

  noteGroup(event: MusicXmlNoteEvent, marks: readonly TupletMark[] | undefined): string | undefined {
    let active = this.voices.get(event.voiceLabel);
    if (!active) this.voices.set(event.voiceLabel, active = new Map());
    for (const mark of marks ?? []) if (mark.type === 'start') {
      active.set(mark.number ?? 1, `${this.partId}:${event.voiceLabel}:tuplet-${++this.nextGroup}`);
    }
    const previous = this.chordGroups.get(event.voiceLabel);
    const groups = [...active.values()];
    const group = event.isChord && previous?.onset.eq(event.onsetQuarters)
      ? previous.group
      : groups[groups.length - 1];
    for (const mark of marks ?? []) if (mark.type === 'stop') active.delete(mark.number ?? 1);
    if (!event.isChord) this.chordGroups.set(event.voiceLabel, {onset: event.onsetQuarters, group});
    return group;
  }
}

function parseNotePitch(node: OrderedXmlNode, rounded: () => void): { pitch: Pitch; unpitched: boolean } | undefined {
  const pitched = childOf(node, 'pitch');
  if (pitched) {
    const alterText = childText(pitched, 'alter');
    const written = alterText == null ? 0 : requireNumber(alterText, '<pitch><alter>');
    const alter = Math.round(written);
    if (alter !== written) rounded();
    const step = childText(pitched, 'step') as Step;
    const octave = requireNumber(childText(pitched, 'octave'), '<pitch><octave>');
    if (Math.abs(alter) <= 2) return {pitch: new Pitch(step, alter as Alter, octave), unpitched: false};
    return {pitch: Pitch.fromMidi(new Pitch(step, 0, octave).midi + alter), unpitched: false};
  }
  const unpitched = childOf(node, 'unpitched');
  if (!unpitched) return undefined;
  const step = (childText(unpitched, 'display-step') ?? 'C') as Step;
  const octaveText = childText(unpitched, 'display-octave');
  const octave = octaveText == null ? 4 : requireNumber(octaveText, '<unpitched><display-octave>');
  return { pitch: new Pitch(step, 0 as Alter, octave), unpitched: true };
}

function parseTie(ties: OrderedXmlNode[]): 'start' | 'stop' | 'continue' | undefined {
  const hasStart = ties.some((tie) => attrsOf(tie).type === 'start');
  const hasStop = ties.some((tie) => attrsOf(tie).type === 'stop');
  if (hasStart && hasStop) return 'continue';
  if (hasStart) return 'start';
  if (hasStop) return 'stop';
  return undefined;
}

function parseClef(node: OrderedXmlNode): Clef | undefined {
  const sign = childText(node, 'sign');
  if (!sign) return undefined;
  const clef: Clef = { sign: sign as Clef['sign'] };
  const line = childText(node, 'line');
  if (line != null) clef.line = requireNumber(line, '<clef><line>');
  const octave = childText(node, 'clef-octave-change');
  if (octave != null) {
    const change = requireNumber(octave, '<clef><clef-octave-change>');
    if (change !== 0) clef.octaveChange = change;
  }
  return clef;
}

/** The `dynamics` in percent of a sound or a note. One that is no number is no reason to refuse the music. */
function loudness({dynamics}: Record<string, unknown>): number | undefined {
  const percent = String(dynamics ?? '').trim() === '' ? NaN : Number(dynamics);
  return Number.isFinite(percent) ? percent : undefined;
}

function parseGrace(node: OrderedXmlNode): GraceNote | true {
  const grace = childOf(node, 'grace');
  return grace && attrsOf(grace).slash === 'yes' ? { slash: true } : true;
}

/** The first transposition of a part; written pitch that is sounding pitch is none. */
function detectPartTranspose(part: OrderedXmlNode, changed?: () => void): Transpose | undefined {
  const [first, ...later] = childList(part, 'measure').flatMap((measure) => childList(measure, 'attributes'))
    .flatMap((attributes) => childList(attributes, 'transpose')).map((node): Transpose => {
      const diatonic = childText(node, 'diatonic');
      const octaveChange = requireNumber(childText(node, 'octave-change') ?? 0, '<transpose><octave-change>');
      return {
        chromatic: requireNumber(childText(node, 'chromatic') ?? 0, '<transpose><chromatic>'),
        ...(diatonic != null ? {diatonic: requireNumber(diatonic, '<transpose><diatonic>')} : {}),
        ...(octaveChange !== 0 ? {octaveChange} : {}),
      };
    });
  if (!first) return undefined;
  if (later.some((other) => other.chromatic !== first.chromatic || other.octaveChange !== first.octaveChange)) changed?.();
  return first.chromatic === 0 && first.octaveChange === undefined ? undefined : first;
}

/** The number of a staff, which counts from 1, or none where the file writes another thing. */
function staffNumber(text: unknown): number | undefined {
  const staff = Number(text ?? NaN);
  return Number.isSafeInteger(staff) && staff >= 1 ? staff : undefined;
}

function detectPartStaves(part: OrderedXmlNode): number | undefined {
  let maximumStaff = 0;
  for (const measure of childList(part, 'measure')) {
    for (const attributes of childList(measure, 'attributes')) {
      maximumStaff = Math.max(maximumStaff, staffNumber(childText(attributes, 'staves')) ?? 0);
    }
    for (const note of childList(measure, 'note')) {
      maximumStaff = Math.max(maximumStaff, staffNumber(childText(note, 'staff')) ?? 0);
    }
  }
  return maximumStaff > 1 ? maximumStaff : undefined;
}

interface MusicXmlPartInfo {
  name?: string;
  abbreviation?: string;
  program?: number;
  channel?: number;
  /** The percussion key of each instrument that has one, by instrument id. */
  drums: ReadonlyMap<string, number>;
}

function collectPartInfo(root: OrderedXmlNode): Map<string, MusicXmlPartInfo> {
  const partList = childOf(root, 'part-list');
  // MusicXML counts programs, channels and drum keys from 1.
  const number = (node: OrderedXmlNode, name: string, most: number): number | undefined => {
    const value = Number(childText(node, name) ?? NaN);
    return Number.isInteger(value) && value >= 1 && value <= most ? value - 1 : undefined;
  };
  return new Map((partList ? childList(partList, 'score-part') : []).map((entry) => {
    const instruments = childList(entry, 'midi-instrument');
    const first = <T>(read: (node: OrderedXmlNode) => T | undefined): T | undefined => {
      for (const node of instruments) { const value = read(node); if (value !== undefined) return value; }
      return undefined;
    };
    return [String(attrsOf(entry).id), {
      name: childText(entry, 'part-name'),
      abbreviation: childText(entry, 'part-abbreviation'),
      program: first((node) => number(node, 'midi-program', 128)),
      channel: first((node) => number(node, 'midi-channel', 16)),
      drums: new Map(instruments.flatMap((node) => {
        const key = number(node, 'midi-unpitched', 128);
        return key === undefined ? [] : [[String(attrsOf(node).id), key] as const];
      })),
    }];
  }));
}

/** Title and authors. Many programs write the title of a single piece as that of the work. */
function collectMetadata(root: OrderedXmlNode): Partial<ScoreMetadata> {
  const work = childOf(root, 'work');
  const identification = childOf(root, 'identification');
  const creator = (type: string) => identification && childList(identification, 'creator')
    .filter((node) => attrsOf(node).type === type).map(textOf).filter(Boolean).join(', ') || undefined;
  const encoding = identification && childOf(identification, 'encoding');
  const software = encoding && childText(encoding, 'software');
  const date = encoding && childText(encoding, 'encoding-date');
  const metadata: Partial<ScoreMetadata> = {
    title: textOf(childOf(root, 'movement-title')) ?? (work && childText(work, 'work-title')),
    composer: creator('composer'), arranger: creator('arranger'), lyricist: creator('lyricist'),
    copyright: identification && childText(identification, 'rights'),
    source: identification && childText(identification, 'source'),
    encoding: software || date ? {...(software ? {software} : {}), ...(date ? {date} : {})} : undefined,
  };
  return Object.fromEntries(Object.entries(metadata).filter(([, value]) => value !== undefined));
}
