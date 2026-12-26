import {XMLBuilder} from 'fast-xml-parser';
import {
  Duration,
  Rational,
  noteDurationTicks,
  noteMidi,
  scoreKeySignatures,
  scoreTempos,
  scoreTimeSignatures,
  scoreTitle,
  type Clef,
  type BarlineStyle,
  type GuitarTechnique,
  type KeySignature,
  type MeasureRepeat,
  type Note,
  type Ornament,
  type Part,
  type PartDirection,
  type PartClefChange,
  type Score,
  type TupletMark,
} from '../../../core';
import {getPartQueryIndex} from '../../../core/model/Part';
import {exactPpq} from '../exact-ppq';
import {SILENCE_ID} from './silence';

const DURATION_TYPES: Record<string, number> = {
  maxima: 32,
  long: 16,
  breve: 8,
  whole: 4,
  half: 2,
  quarter: 1,
  eighth: 0.5,
  '16th': 0.25,
  '32nd': 0.125,
  '64th': 0.0625,
  '128th': 0.03125,
  '256th': 0.015625,
  '512th': 0.0078125,
  '1024th': 0.00390625,
};

type XmlBuildNode = Record<string, unknown>;

interface SerializeContext {
  ppq: number;
  timeSignatures: ReturnType<typeof scoreTimeSignatures>;
  tempi: ReturnType<typeof scoreTempos>;
  tupletMarks: ReadonlyMap<Note, readonly TupletMark[]>;
  /** Notes a later note is hammered, pulled or slid from, by ID: they carry the start of that mark. */
  guitarStarts: ReadonlyMap<string, readonly NonNullable<GuitarTechnique['from']>[]>;
}

/** What the measures of one part need of it, and the words begun in its voices. */
interface SerializedPart {
  part: Part;
  id: string;
  keySignatures: readonly {tick: number; fifths: number; mode?: KeySignature['mode']}[];
  drums: ReadonlyMap<number, string>;
  openWords: Set<string>;
}

interface GridMeasure {
  number: number;
  onsetQuarters: Rational;
  offsetQuarters: Rational;
  clef?: Clef;
  clefs?: Readonly<Record<number, Clef>>;
  barlineStart?: BarlineStyle;
  barlineEnd?: BarlineStyle;
  repeat?: MeasureRepeat;
  volta?: readonly number[];
}

/** Finer than any music needs; a score beyond it is rounded to 480. */
const MAX_DIVISIONS = 1_000_000;

/** Serialize a Score to score-partwise MusicXML 4.0. */
export function serializeMusicXML(
  score: Score,
  options: {ppq?: number} = {},
): string {
  const ppq = options.ppq ?? exactPpq(score, MAX_DIVISIONS);
  if (!Number.isSafeInteger(ppq) || ppq < 1) {
    throw new RangeError('MusicXML PPQ must be a positive safe integer');
  }
  const builder = new XMLBuilder({
    ignoreAttributes: false,
    attributeNamePrefix: '@_',
    format: true,
    preserveOrder: true,
    suppressEmptyNode: true,
  });
  const context: SerializeContext = {
    ppq,
    timeSignatures: scoreTimeSignatures(score, ppq),
    tempi: scoreTempos(score, ppq),
    tupletMarks: inferredTupletMarks(score),
    guitarStarts: guitarStarts(score),
  };
  const grid = measureGrid(score);
  const title = scoreTitle(score);
  const keySignatures = scoreKeySignatures(score, ppq);
  const ids = xmlIds(score.parts.map((part) => String(part.id)));
  const parts = score.parts.map((part, index): SerializedPart => ({
    part, id: ids[index], drums: drumIds(part, ids[index]), openWords: new Set(),
    keySignatures: part.keyChanges?.map(({onsetQuarters, keySignature}) => ({
      tick: Math.round(onsetQuarters.toFloat() * ppq), ...keySignature,
    })) ?? keySignatures,
  }));
  const document: XmlBuildNode[] = [
    {'?xml': [{'#text': ''}], ':@': {'@_version': '1.0', '@_encoding': 'UTF-8'}},
    element(
      'score-partwise',
      [
        ...(title != null ? [leaf('movement-title', title)] : []),
        ...identification(score),
        element('part-list', parts.map(serializePartInfo)),
        ...parts.map((part) => element(
          'part',
          grid.map((measure, index) => serializeMeasure(
            part,
            measure,
            index,
            grid,
            context,
          )),
          {id: part.id},
        )),
      ],
      {version: '4.0'},
    ),
  ];
  return builder.build(document);
}

/** The ids of the parts, made into XML names where they are none, as `Pick Bass` from a MIDI file. */
function xmlIds(ids: readonly string[]): string[] {
  const isName = (id: string) => /^[\p{L}_][\p{L}\p{N}._-]*$/u.test(id);
  const taken = new Set(ids.filter(isName));
  return ids.map((id, index) => {
    if (isName(id)) return id;
    let name = `P${index + 1}`;
    while (taken.has(name)) name += '_';
    taken.add(name);
    return name;
  });
}

function drumIds(part: Part, id: string): ReadonlyMap<number, string> {
  const keys = new Set(part.notes.flatMap((note) => note.unpitched && note.percussion !== undefined ? [note.percussion] : []));
  return new Map([...keys].sort((left, right) => left - right).map((key) => [key, `${id}-D${key + 1}`]));
}

function identification(score: Score): XmlBuildNode[] {
  const {composer, arranger, lyricist, copyright, source, encoding} = score.metadata;
  const children = [
    ...Object.entries({composer, arranger, lyricist}).flatMap(([type, name]) => name ? [leaf('creator', name, {type})] : []),
    ...(copyright ? [leaf('rights', copyright)] : []),
    ...(encoding?.software || encoding?.date ? [element('encoding', [
      ...(encoding.software ? [leaf('software', encoding.software)] : []),
      ...(encoding.date ? [leaf('encoding-date', encoding.date)] : []),
    ])] : []),
    ...(source ? [leaf('source', source)] : []),
  ];
  return children.length > 0 ? [element('identification', children)] : [];
}

/** Name and sound of a part. MusicXML counts channels, programs and drum keys from 1. */
function serializePartInfo({part, id, drums}: SerializedPart): XmlBuildNode {
  const sound = [
    ...(part.midiChannel !== undefined ? [leaf('midi-channel', part.midiChannel + 1)] : []),
    ...(part.midiProgram !== undefined ? [leaf('midi-program', part.midiProgram + 1)] : []),
  ];
  const instruments = drums.size > 0
    ? [...drums].map(([key, drum]) => ({drum, sound: [...sound, leaf('midi-unpitched', key + 1)]}))
    : sound.length > 0 ? [{drum: `${id}-I1`, sound}] : [];
  return element('score-part', [
    leaf('part-name', part.name),
    ...(part.abbreviation ? [leaf('part-abbreviation', part.abbreviation)] : []),
    // Not the name of the part: readers take "Clarinet" here for one that transposes, although the part says nothing of it.
    ...instruments.map(({drum}, index) => element('score-instrument', [leaf('instrument-name', `Sound ${index + 1}`)], {id: drum})),
    ...instruments.map(({drum, sound: midi}) => element('midi-instrument', midi, {id: drum})),
  ], {id});
}

/** A bar line with what stands at it: an ending is bracketed from its first bar to its last or to its repeat sign. */
function barline(location: 'left' | 'right', style: BarlineStyle | undefined, grid: readonly GridMeasure[], index: number): XmlBuildNode[] {
  const {volta, repeat} = grid[index];
  const left = location === 'left';
  const beside = grid[index + (left ? -1 : 1)];
  const number = volta?.join(', ');
  const edge = number && (beside?.volta?.join(', ') !== number || (left ? beside : grid[index]).repeat?.end);
  const children = [
    ...(style ? [leaf('bar-style', style)] : []),
    ...(edge ? [element('ending', [], {number, type: left ? 'start' : 'stop'})] : []),
    ...(left && repeat?.start ? [element('repeat', [], {direction: 'forward'})] : []),
    ...(!left && repeat?.end ? [element('repeat', [], {direction: 'backward', times: repeat.times || undefined})] : []),
  ];
  return children.length > 0 ? [element('barline', children, {location})] : [];
}

function serializeMeasure(
  serialized: SerializedPart,
  measure: GridMeasure,
  index: number,
  grid: readonly GridMeasure[],
  context: SerializeContext,
): XmlBuildNode {
  const {part} = serialized;
  const {ppq} = context;
  const notes = notesForMeasure(notesNear(part, measure), measure);
  const content: XmlBuildNode[] = [];
  content.push(...barline('left', measure.barlineStart, grid, index));
  const measureStartTicks = Math.round(measure.onsetQuarters.toFloat() * ppq);

  const attributes = attributesAt(serialized, measure, grid[index - 1], measureStartTicks, context);
  if (attributes.length > 0) content.push(element('attributes', attributes));
  content.push(
    ...tempoSoundsInMeasure(
      measureStartTicks,
      Math.round(measure.offsetQuarters.toFloat() * ppq),
      context,
    ),
  );
  for (const direction of part.directions ?? []) {
    if ((index === 0 || direction.onsetQuarters.gte(measure.onsetQuarters)) &&
        (direction.onsetQuarters.lt(measure.offsetQuarters) || index === grid.length - 1)) {
      content.push(serializeDirection(direction, Math.round(direction.onsetQuarters.sub(measure.onsetQuarters).toFloat() * ppq)));
    }
  }

  const voiceGroups = new Map<string, Note[]>();
  for (const note of notes) {
    const label = voiceLabel(part.id, note);
    const group = voiceGroups.get(label);
    if (group) group.push(note);
    else voiceGroups.set(label, [note]);
  }
  const labels = [...voiceGroups.keys()].sort(compareVoiceLabels);
  const changes = (part.clefChanges ?? []).filter((change) => change.onsetQuarters.gt(measure.onsetQuarters) &&
    (change.onsetQuarters.lt(measure.offsetQuarters) || index === grid.length - 1 && change.onsetQuarters.eq(measure.offsetQuarters)));
  const changeVoices = new Map<PartClefChange, string>();
  for (const change of changes) changeVoices.set(change,
    labels.find((label) => voiceGroups.get(label)!.some((note) => (note.staff ?? 1) === change.staff)) ?? labels[0] ?? '1');
  if (!labels.length && changes.length) { labels.push('1'); voiceGroups.set('1', []); }
  let previousEndTicks = measureStartTicks;
  let furthestTicks = measureStartTicks;

  labels.forEach((label, groupIndex) => {
    const voiceNotes = voiceGroups.get(label)!
      .slice()
      .sort((left, right) => left.onsetQuarters.cmp(right.onsetQuarters));
    if (groupIndex > 0 && previousEndTicks > measureStartTicks) {
      content.push(element('backup', [
        leaf('duration', previousEndTicks - measureStartTicks),
      ]));
    }
    let cursor = measureStartTicks;
    let previousOnset: number | undefined;
    let previousDuration = 0;
    let previousGrace = false;
    const ordered: Array<{at: Rational; note?: Note; change?: PartClefChange}> = [
      ...voiceNotes.map((note) => ({at: note.onsetQuarters, note})),
      ...changes.filter((change) => changeVoices.get(change) === label).map((change) => ({at: change.onsetQuarters, change})),
    ];
    ordered.sort((a, b) => a.at.cmp(b.at) || (a.change ? -1 : b.change ? 1 : 0));
    for (const entry of ordered) {
      if (entry.change) {
        const at = Math.round(entry.at.toFloat() * ppq);
        if (at !== cursor) content.push(element(at > cursor ? 'forward' : 'backup', [leaf('duration', Math.abs(at - cursor))]));
        cursor = at;
        content.push(element('attributes', [createClefNode(entry.change.clef,
          (part.staves ?? 1) > 1 || entry.change.staff !== 1 ? entry.change.staff : undefined)]));
        continue;
      }
      const note = entry.note!;
      const onsetTicks = Math.round(note.onsetQuarters.toFloat() * ppq);
      const durationTicks = Math.max(1, noteDurationTicks(note, ppq));
      // A copied/split chord marker cannot override the Score's actual onset.
      // MusicXML also forbids a chord member outlasting its anchor note.
      const isChord = Boolean(note.chord && previousOnset === onsetTicks &&
        previousGrace === Boolean(note.grace) && durationTicks <= previousDuration);
      if (!isChord && onsetTicks !== cursor) {
        content.push(element(onsetTicks > cursor ? 'forward' : 'backup', [
          leaf('duration', Math.abs(onsetTicks - cursor)),
        ]));
        cursor = onsetTicks;
      }
      // A hammer, pull or slide starts where the note it leaves stops sounding: on its last tied fragment.
      const starts = note.tie === 'start' || note.tie === 'continue' ? undefined : context.guitarStarts.get(note.id);
      content.push(serializeNote(note, label, ppq, isChord, serialized, context.tupletMarks.get(note), starts));
      if (!isChord) {
        previousOnset = onsetTicks;
        previousDuration = durationTicks;
        previousGrace = Boolean(note.grace);
        if (!note.grace) cursor += durationTicks;
        furthestTicks = Math.max(furthestTicks, cursor);
      }
    }
    previousEndTicks = cursor;
  });

  // Preserve the supplied measure grid even when its final beats are silent: a
  // parser that derives bar length from events moves all that follows. Some
  // count only notes and rests, so a rest fills the bar, named for our reader
  // as one the score does not have. After the last bar nothing can move.
  const measureEndTicks = Math.round(measure.offsetQuarters.toFloat() * ppq);
  if (furthestTicks < measureEndTicks) {
    if (previousEndTicks < furthestTicks) content.push(element('forward', [leaf('duration', furthestTicks - previousEndTicks)]));
    const duration = leaf('duration', measureEndTicks - furthestTicks);
    content.push(index === grid.length - 1 ? element('forward', [duration]) : element('note', [
      element('rest', [], furthestTicks === measureStartTicks ? {measure: 'yes'} : undefined),
      duration, leaf('voice', labels[labels.length - 1] ?? '1'),
    ], {id: `${SILENCE_ID}${serialized.id}-${index + 1}`, 'print-object': furthestTicks === measureStartTicks ? undefined : 'no'}));
  }

  content.push(...barline('right', measure.barlineEnd, grid, index));
  return element('measure', content, {number: measure.number});
}

/** Attributes that begin this measure. Later entries are emitted only when a
 * key/time signature actually changes at this measure boundary. */
function attributesAt(
  {part, keySignatures}: SerializedPart,
  measure: GridMeasure,
  before: GridMeasure | undefined,
  tick: number,
  context: SerializeContext,
): XmlBuildNode[] {
  const attributes: XmlBuildNode[] = [];
  if (!before) attributes.push(leaf('divisions', context.ppq));

  // A key that a part changes inside a bar holds from the next bar on, as the staff draws it.
  const key = lastAtOrBefore(keySignatures, tick);
  if (key && (!before || key.tick > Math.round(before.onsetQuarters.toFloat() * context.ppq))) {
    attributes.push(element('key', [
      leaf('fifths', key.fifths),
      ...(key.mode ? [leaf('mode', key.mode)] : []),
    ]));
  }

  const time = !before
    ? lastAtOrBefore(context.timeSignatures, tick)
    : exactAt(context.timeSignatures, tick);
  if (time) {
    attributes.push(element('time', [
      leaf('beats', time.numerator),
      leaf('beat-type', time.denominator),
    ]));
  }

  if (!before && part.staves && part.staves > 1) {
    attributes.push(leaf('staves', part.staves));
  }
  const storedClefs = part.clefChanges !== undefined
    ? part.clefChanges.filter((change) => change.onsetQuarters.eq(measure.onsetQuarters)).map((change) => createClefNode(change.clef,
      (part.staves ?? 1) > 1 || change.staff !== 1 ? change.staff : undefined))
    : clefNodes(measure);
  if (!before) {
    attributes.push(...(storedClefs.length > 0 ? storedClefs : clefsForPart(part)));
  } else {
    attributes.push(...storedClefs);
  }
  if (!before && part.transpose) {
    attributes.push(element('transpose', [
      ...(part.transpose.diatonic != null
        ? [leaf('diatonic', part.transpose.diatonic)]
        : []),
      leaf('chromatic', part.transpose.chromatic),
      ...(part.transpose.octaveChange
        ? [leaf('octave-change', part.transpose.octaveChange)]
        : []),
    ]));
  }
  return attributes;
}

function exactAt<T extends {tick: number}>(entries: readonly T[], tick: number): T | undefined {
  return entries.find((entry) => entry.tick === tick);
}

function lastAtOrBefore<T extends {tick: number}>(entries: readonly T[], tick: number): T | undefined {
  let result: T | undefined;
  for (const entry of entries) {
    if (entry.tick > tick) break;
    result = entry;
  }
  return result;
}

function tempoSoundsInMeasure(
  startTick: number,
  endTick: number,
  context: SerializeContext,
): XmlBuildNode[] {
  return context.tempi
    .filter((tempo) => tempo.tick >= startTick && tempo.tick < endTick)
    // Playback-only tempos belong directly in the measure. A <direction>
    // requires a visual <direction-type>; omitting it makes real readers
    // abandon the measure, while inventing one changes the authored notation.
    .map((tempo) => element('sound', [
      ...(tempo.tick === startTick ? [] : [leaf('offset', tempo.tick - startTick)]),
    ], {tempo: tempo.bpm}));
}

/** The notes that can reach into a measure, so that a long score is not read whole for every bar. */
function notesNear(part: Part, measure: GridMeasure): readonly Note[] {
  const {onsetFloats, maxDurationFloat} = getPartQueryIndex(part);
  // A little more on both sides: the exact places decide.
  const first = (at: number): number => {
    let low = 0, high = onsetFloats.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (onsetFloats[middle] < at) low = middle + 1; else high = middle;
    }
    return low;
  };
  return part.notes.slice(first(measure.onsetQuarters.toFloat() - maxDurationFloat - 0.01), first(measure.offsetQuarters.toFloat() + 0.01));
}

/**
 * Split any note crossing a measure boundary into sound-preserving fragments.
 * The core model permits a note to span bars; MusicXML does not. Fragments
 * gain the required stop/start tie state while an existing tie chain remains
 * connected to its neighbouring source notes.
 */
function notesForMeasure(notes: readonly Note[], measure: GridMeasure): Note[] {
  const out: Note[] = [];
  for (const note of notes) {
    if (note.grace) {
      if (note.onsetQuarters.gte(measure.onsetQuarters) && note.onsetQuarters.lt(measure.offsetQuarters)) {
        out.push(note);
      }
      continue;
    }
    const start = note.onsetQuarters.gt(measure.onsetQuarters)
      ? note.onsetQuarters
      : measure.onsetQuarters;
    const end = note.offsetQuarters.lt(measure.offsetQuarters)
      ? note.offsetQuarters
      : measure.offsetQuarters;
    if (end.lte(start)) continue;

    if (start.eq(note.onsetQuarters) && end.eq(note.offsetQuarters)) {
      out.push(note);
      continue;
    }

    const incoming = start.gt(note.onsetQuarters) || note.tie === 'stop' || note.tie === 'continue';
    const outgoing = end.lt(note.offsetQuarters) || note.tie === 'start' || note.tie === 'continue';
    const firstFragment = start.eq(note.onsetQuarters);
    out.push(note.with({
      onsetQuarters: start,
      duration: new Duration({base: end.sub(start)}),
      tie: tieState(incoming, outgoing),
      // Beam levels and tuplet glyphs describe the original written duration;
      // newly split durations need fresh grouping. Other note annotations are
      // anchored to the original onset, not repeated on every tied fragment.
      beams: undefined,
      tupletId: undefined,
      tupletMarks: undefined,
      slur: firstFragment ? note.slur : undefined,
      articulations: firstFragment ? note.articulations : undefined,
      ornaments: firstFragment ? note.ornaments : undefined,
      lyric: firstFragment ? note.lyric : undefined,
      dynamic: firstFragment ? note.dynamic : undefined,
      // The struck fragment carries the technique; the tied ones keep only the place on the neck.
      guitar: firstFragment || !note.guitar ? note.guitar : placeOnNeck(note.guitar),
    }));
  }
  return out;
}

function placeOnNeck(guitar: GuitarTechnique): GuitarTechnique | undefined {
  const place = {...(guitar.string !== undefined ? {string: guitar.string} : {}), ...(guitar.fret !== undefined ? {fret: guitar.fret} : {})};
  return Object.keys(place).length ? place : undefined;
}

/**
 * For each note reached by a hammer-on, pull-off or slide, the note it leaves:
 * the latest earlier note of its voice, on its string when one says so, else
 * the nearest in pitch.
 */
function guitarStarts(score: Score): ReadonlyMap<string, readonly NonNullable<GuitarTechnique['from']>[]> {
  const starts = new Map<string, NonNullable<GuitarTechnique['from']>[]>();
  for (const part of score.parts) {
    const voices = new Map<string, Note[]>();
    for (const note of part.notes) if (!note.rest && !note.grace) {
      const list = voices.get(String(note.voice)) ?? [];
      list.push(note);
      voices.set(String(note.voice), list);
    }
    for (const notes of voices.values()) {
      notes.sort((left, right) => left.onsetQuarters.cmp(right.onsetQuarters));
      notes.forEach((note, index) => {
        const from = note.guitar?.from;
        if (!from) return;
        let before = index - 1;
        while (before >= 0 && notes[before]!.onsetQuarters.eq(note.onsetQuarters)) before -= 1;
        if (before < 0) return;
        const onset = notes[before]!.onsetQuarters;
        const candidates = notes.filter((other) => other.onsetQuarters.eq(onset));
        const leaves = candidates.find((other) => note.guitar?.string !== undefined && other.guitar?.string === note.guitar.string)
          ?? candidates.reduce((best, other) => Math.abs(other.pitch.midi - note.pitch.midi) < Math.abs(best.pitch.midi - note.pitch.midi) ? other : best);
        starts.set(leaves.id, [...starts.get(leaves.id) ?? [], from]);
      });
    }
  }
  return starts;
}

/** MusicXML marks of a note's guitar technique (DEC-130), and the starts of marks it is left by. */
function guitarNotations(guitar: GuitarTechnique | undefined, starts: readonly NonNullable<GuitarTechnique['from']>[] = []): XmlBuildNode[] {
  const technical: XmlBuildNode[] = [];
  const notations: XmlBuildNode[] = [];
  if (guitar?.string !== undefined) technical.push(leaf('string', guitar.string));
  if (guitar?.fret !== undefined) technical.push(leaf('fret', guitar.fret));
  for (const kind of starts) {
    if (kind === 'slide') notations.push(element('slide', [], {type: 'start', 'line-type': 'solid'}));
    else technical.push(leaf(kind, kind === 'hammer-on' ? 'H' : 'P', {type: 'start'}));
  }
  if (guitar?.from === 'slide') notations.push(element('slide', [], {type: 'stop', 'line-type': 'solid'}));
  else if (guitar?.from) technical.push(element(guitar.from, [], {type: 'stop'}));
  if (guitar?.bend) {
    technical.push(element('bend', [leaf('bend-alter', guitar.bend.semitones), ...(guitar.bend.preBend ? [element('pre-bend')] : [])]));
    if (guitar.bend.release) technical.push(element('bend', [leaf('bend-alter', -guitar.bend.semitones), element('release')]));
  }
  if (guitar?.harmonic) technical.push(element('harmonic', [element(guitar.harmonic)]));
  if (guitar?.palmMute) technical.push(leaf('other-technical', 'palm mute'));
  if (guitar?.letRing) technical.push(leaf('other-technical', 'let ring'));
  if (guitar?.vibrato) notations.push(element('ornaments', [element('wavy-line', [], {type: 'start'}), element('wavy-line', [], {type: 'stop'})]));
  if (technical.length) notations.push(element('technical', technical));
  return notations;
}

function tieState(incoming: boolean, outgoing: boolean): Note['tie'] {
  if (incoming && outgoing) return 'continue';
  if (incoming) return 'stop';
  if (outgoing) return 'start';
  return undefined;
}

function serializeNote(
  note: Note, voice: string, ppq: number, isChord: boolean, {drums, openWords}: SerializedPart,
  inferredMarks?: readonly TupletMark[],
  guitarStartMarks?: readonly NonNullable<GuitarTechnique['from']>[],
): XmlBuildNode {
  const durationTicks = Math.max(1, noteDurationTicks(note, ppq));
  const dots = note.duration.dots ?? 0;
  const isGrace = note.grace != null && note.grace !== false;
  const children: XmlBuildNode[] = [];
  if (isGrace) {
    const slash = typeof note.grace === 'object' && note.grace.slash === true;
    children.push(element('grace', [], slash ? {slash: 'yes'} : undefined));
  }
  if (note.cue) children.push(element('cue'));
  if (isChord) children.push(element('chord'));
  if (note.rest) {
    children.push(element('rest', note.restDisplay ? [leaf('display-step', note.restDisplay.step), leaf('display-octave', note.restDisplay.octave)] : []));
  } else if (note.unpitched) {
    children.push(element('unpitched', [
      leaf('display-step', note.pitch.step),
      leaf('display-octave', note.pitch.octave),
    ]));
  } else {
    children.push(element('pitch', [
      leaf('step', note.pitch.step),
      ...(note.pitch.alter ? [leaf('alter', note.pitch.alter)] : []),
      leaf('octave', note.pitch.octave),
    ]));
  }
  if (!isGrace) children.push(leaf('duration', durationTicks));
  const tieTypes: Array<'start' | 'stop'> = note.tie === 'continue'
    ? ['stop', 'start']
    : note.tie
      ? [note.tie]
      : [];
  if (tieTypes.length > 0) {
    // MusicXML represents a continuing tie with both endpoints on the same
    // note. Writing only `start` disconnects the previous segment on import.
    for (const type of tieTypes) children.push(element('tie', [], {type}));
  }
  const drum = note.unpitched && note.percussion !== undefined ? drums.get(note.percussion) : undefined;
  if (drum) children.push(element('instrument', [], {id: drum}));
  children.push(leaf('voice', voice));
  children.push(leaf(
    'type',
    isGrace ? 'eighth' : inferDurationType(note.duration.base.toFloat()),
  ));
  if (!isGrace) {
    for (let index = 0; index < dots; index += 1) children.push(element('dot'));
  }
  const [actual, normal] = note.duration.tuplet;
  if (!isGrace && actual !== normal) children.push(element('time-modification', [
    leaf('actual-notes', actual),
    leaf('normal-notes', normal),
  ]));
  if (note.stem != null) children.push(leaf('stem', note.stem));
  if (note.staff != null) children.push(leaf('staff', note.staff));
  for (const beam of note.beams ?? []) children.push(leaf('beam', beam.type, {number: beam.number}));
  // The MusicXML schema puts notations after voice/type/staff, while sound
  // ties precede those fields. Keep both semantics in their declared order.
  const notations = tieTypes.map((type) => element('tied', [], {type, placement: note.tiePlacement}));
  const slurs = typeof note.slur === 'string' ? [{type: note.slur}] :
    Array.isArray(note.slur) ? note.slur : note.slur ? [note.slur] : [];
  for (const slur of slurs) notations.push(element('slur', [], {type: slur.type, number: slur.number, placement: slur.placement}));
  if (note.articulations?.length) notations.push(element('articulations', note.articulations.map((mark) => element(mark === 'marcato' ? 'strong-accent' : mark))));
  const ornaments = (note.ornaments ?? []).flatMap((mark) => mark === 'fermata' ? [] : [element(ORNAMENTS[mark])]);
  if (ornaments.length > 0) notations.push(element('ornaments', ornaments));
  if (note.ornaments?.includes('fermata')) notations.push(element('fermata'));
  const dynamic = note.dynamic?.split(/\s+/).filter(Boolean) ?? [];
  if (dynamic.length > 0) notations.push(dynamics(dynamic));
  for (const mark of note.tupletMarks ?? inferredMarks ?? []) notations.push(element('tuplet', [], {
    type: mark.type,
    number: mark.number,
    bracket: mark.bracket === undefined ? undefined : mark.bracket ? 'yes' : 'no',
    placement: mark.placement,
    'show-number': mark.showNumber,
  }));
  if (!note.rest) notations.push(...guitarNotations(note.guitar, guitarStartMarks));
  if (notations.length > 0) children.push(element('notations', notations));
  if (note.lyric) {
    // A hyphen at its end says that the word goes on with the next syllable.
    const goesOn = /[^\s-]-$/.test(note.lyric);
    const begun = openWords.has(voice);
    if (goesOn) openWords.add(voice); else openWords.delete(voice);
    children.push(element('lyric', [
      leaf('syllabic', goesOn ? begun ? 'middle' : 'begin' : begun ? 'end' : 'single'),
      leaf('text', goesOn ? note.lyric.slice(0, -1) : note.lyric),
    ], {number: 1}));
  }
  const velocity = note.rest ? undefined : note.velocityOverride ?? note.performed?.velocity;
  return element('note', children, {
    'print-object': note.printObject === undefined ? undefined : note.printObject ? 'yes' : 'no',
    // In percent of a forte of 90.
    dynamics: velocity === undefined ? undefined : Math.round(velocity * 10_000 / 90) / 100,
  });
}

const ORNAMENTS: Readonly<Record<Exclude<Ornament, 'fermata'>, string>> = {trill: 'trill-mark', mordent: 'mordent', turn: 'turn'};

/** Programmatic tuplet IDs supply endpoints when no authored endpoints exist. */
function inferredTupletMarks(score: Score): ReadonlyMap<Note, readonly TupletMark[]> {
  const marks = new Map<Note, readonly TupletMark[]>();
  for (const part of score.parts) {
    const groups = new Map<string, Note[]>();
    for (const note of part.notes) if (note.tupletId) {
      const key = `${note.voice}\u0000${note.tupletId}`;
      const group = groups.get(key);
      if (group) group.push(note);
      else groups.set(key, [note]);
    }
    for (const group of groups.values()) {
      if (group.some((note) => note.tupletMarks?.length)) continue;
      group.sort((left, right) => left.onsetQuarters.cmp(right.onsetQuarters));
      const first = group[0];
      const last = group[group.length - 1];
      marks.set(first, first === last ? [{type: 'start'}, {type: 'stop'}] : [{type: 'start'}]);
      if (last !== first) marks.set(last, [{type: 'stop'}]);
    }
  }
  return marks;
}

function voiceLabel(partId: string, note: Note): string {
  const voice = String(note.voice);
  const prefix = `${partId}-`;
  return voice.startsWith(prefix) ? voice.slice(prefix.length) : voice;
}

function compareVoiceLabels(left: string, right: string): number {
  const leftNumber = Number(left);
  const rightNumber = Number(right);
  if (Number.isFinite(leftNumber) && Number.isFinite(rightNumber)) {
    return leftNumber - rightNumber;
  }
  return left < right ? -1 : left > right ? 1 : 0;
}

function createClefNode(clef: Clef, staff?: number): XmlBuildNode {
  return element(
    'clef',
    [
      leaf('sign', clef.sign),
      ...(clef.line != null ? [leaf('line', clef.line)] : []),
      ...(clef.octaveChange
        ? [leaf('clef-octave-change', clef.octaveChange)]
        : []),
    ],
    staff != null ? {number: staff} : undefined,
  );
}

function clefNodes(measure: GridMeasure): XmlBuildNode[] {
  const nodes: XmlBuildNode[] = [];
  if (measure.clef) nodes.push(createClefNode(measure.clef));
  if (measure.clefs) {
    for (const [staff, clef] of Object.entries(measure.clefs)) {
      nodes.push(createClefNode(clef, Number(staff)));
    }
  }
  return nodes;
}

const DYNAMIC_MARKS = new Set(['p', 'pp', 'ppp', 'pppp', 'ppppp', 'pppppp', 'f', 'ff', 'fff', 'ffff', 'fffff', 'ffffff', 'mp', 'mf', 'sf', 'sfp', 'sfpp', 'fp', 'rf', 'rfz', 'sfz', 'sffz', 'fz', 'n', 'pf', 'sfzp']);

function dynamics(values: readonly string[], attrs?: Record<string, unknown>): XmlBuildNode {
  return element('dynamics', values.map((value) => DYNAMIC_MARKS.has(value) ? element(value) : leaf('other-dynamics', value)), attrs);
}

function serializeDirection(direction: PartDirection, offset: number): XmlBuildNode {
  const attrs: Record<string, unknown> = {};
  for (const key of ['defaultX', 'defaultY', 'relativeX', 'relativeY'] as const) if (direction[key] !== undefined) {
    attrs[key.replace(/[XY]/g, (axis) => `-${axis.toLowerCase()}`)] = direction[key];
  }
  let mark: XmlBuildNode;
  if (direction.kind === 'words' || direction.kind === 'rehearsal') {
    mark = leaf(direction.kind, direction.text, {...attrs, 'font-style': direction.fontStyle, 'font-weight': direction.fontWeight, 'font-size': direction.fontSize});
  } else if (direction.kind === 'dynamics') {
    mark = dynamics(direction.values, attrs);
  } else if (direction.kind === 'metronome') {
    mark = element('metronome', [leaf('beat-unit', inferDurationType(direction.beatUnit.base.toFloat())),
      ...Array.from({length: direction.beatUnit.dots}, () => element('beat-unit-dot')), leaf('per-minute', direction.perMinute)],
    {...attrs, parentheses: direction.parentheses === undefined ? undefined : direction.parentheses ? 'yes' : 'no'});
  } else if (direction.kind === 'pedal') {
    mark = element('pedal', [], {...attrs, type: direction.type, number: direction.number,
      line: direction.line === undefined ? undefined : direction.line ? 'yes' : 'no',
      sign: direction.sign === undefined ? undefined : direction.sign ? 'yes' : 'no'});
  } else if (direction.kind === 'wedge') {
    mark = element('wedge', [], {...attrs, type: direction.type, number: direction.number, spread: direction.spread,
      niente: direction.niente === undefined ? undefined : direction.niente ? 'yes' : 'no'});
  } else {
    throw new TypeError('Unsupported direction kind');
  }
  return element('direction', [element('direction-type', [mark]),
    ...(offset ? [leaf('offset', offset)] : []), ...(direction.staff !== undefined ? [leaf('staff', direction.staff)] : [])],
  {placement: direction.placement, 'print-object': direction.printObject === undefined ? undefined : direction.printObject ? 'yes' : 'no'});
}

function clefsForPart(part: Part): XmlBuildNode[] {
  if (part.staves && part.staves > 1) {
    return Array.from({length: part.staves}, (_, index) => {
      const staff = index + 1;
      const clef = clefForNotes(
        part.notes.filter((note) => (note.staff ?? 1) === staff),
        staff,
      );
      return element('clef', [
        leaf('sign', clef.sign),
        leaf('line', clef.line),
      ], {number: staff});
    });
  }
  if (part.notes.some((note) => note.unpitched) && part.notes.every((note) => note.unpitched || note.rest)) {
    return [element('clef', [leaf('sign', 'percussion')])];
  }
  const clef = clefForNotes(part.notes, 1);
  return [element('clef', [leaf('sign', clef.sign), leaf('line', clef.line)])];
}

function clefForNotes(
  notes: ReadonlyArray<Note>,
  staff: number,
): {sign: string; line: number} {
  const midiValues = notes.filter((note) => !note.rest).map(noteMidi);
  if (midiValues.length === 0 && staff > 1) return {sign: 'F', line: 4};
  const average = midiValues.length > 0
    ? midiValues.reduce((sum, midi) => sum + midi, 0) / midiValues.length
    : 64;
  return average < 56 ? {sign: 'F', line: 4} : {sign: 'G', line: 2};
}

function measureGrid(score: Score): GridMeasure[] {
  if (score.measures.length > 0) {
    const grid: GridMeasure[] = score.measures.map((measure) => ({
      number: measure.number,
      onsetQuarters: measure.onsetQuarters,
      offsetQuarters: measure.offsetQuarters,
      clef: measure.clef,
      clefs: measure.clefs,
      barlineStart: measure.barlineStart,
      barlineEnd: measure.barlineEnd,
      repeat: measure.repeat,
      volta: measure.volta,
    }));
    // A hand-built Score can legitimately contain a note that outlives its
    // supplied measure list. Extend the grid rather than putting that whole
    // note in the final bar (which creates invalid MusicXML timing).
    let cursor = grid[grid.length - 1]?.offsetQuarters ?? Rational.ZERO;
    let number = (grid[grid.length - 1]?.number ?? 0) + 1;
    let guard = 0;
    while (cursor.lt(score.durationQuarters) && guard < 100_000) {
      const timeSignature = score.timeMap.timeSignatureAt(cursor);
      const duration = new Rational(4 * timeSignature.numerator, timeSignature.denominator);
      grid.push({
        number,
        onsetQuarters: cursor,
        offsetQuarters: cursor.add(duration),
      });
      cursor = cursor.add(duration);
      number += 1;
      guard += 1;
    }
    return grid;
  }
  const total = score.durationQuarters;
  const grid: GridMeasure[] = [];
  let cursor = Rational.ZERO;
  let number = 1;
  let guard = 0;
  while (cursor.lt(total) && guard < 100_000) {
    const timeSignature = score.timeMap.timeSignatureAt(cursor);
    const length = new Rational(
      4 * timeSignature.numerator,
      timeSignature.denominator,
    );
    grid.push({
      number,
      onsetQuarters: cursor,
      offsetQuarters: cursor.add(length),
    });
    cursor = cursor.add(length);
    number += 1;
    guard += 1;
  }
  if (grid.length === 0) {
    const timeSignature = score.timeMap.timeSignatureAt(Rational.ZERO);
    const length = new Rational(
      4 * timeSignature.numerator,
      timeSignature.denominator,
    );
    grid.push({
      number: 1,
      onsetQuarters: Rational.ZERO,
      offsetQuarters: length,
    });
  }
  return grid;
}

function inferDurationType(baseQuarters: number): string {
  const exact = Object.entries(DURATION_TYPES).find(
    ([, value]) => Math.abs(value - baseQuarters) < 0.001,
  );
  if (exact) return exact[0];
  let closest = 'quarter';
  let closestDistance = Infinity;
  for (const [name, value] of Object.entries(DURATION_TYPES)) {
    const distance = Math.abs(
      Math.log2(Math.max(1e-6, baseQuarters) / value),
    );
    if (distance < closestDistance) {
      closestDistance = distance;
      closest = name;
    }
  }
  return closest;
}

/**
 * Characters XML 1.0 forbids outright — they cannot be escaped, so a document
 * containing one is not parseable at all (§2.2 Char excludes C0 apart from tab,
 * LF and CR, plus the two non-characters and unpaired surrogates).
 *
 * Real inputs carry them: MIDI text meta events are frequently NUL-padded, so a
 * `.mid` whose track name is `"Piano\0"` round-trips into
 * `<score-part id="Piano\0">` and every downstream XML reader rejects the whole
 * file. Serialization is the single chokepoint where a Score becomes XML, so
 * scrubbing here keeps the output well-formed no matter how the Score was made.
 */
const XML_FORBIDDEN =
  // C0 controls except tab/LF/CR, the two non-characters, and unpaired surrogates:
  // with the `u` flag a pair is one character, so only a lone one is in the range.
  // eslint-disable-next-line no-control-regex
  /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uD800-\uDFFF\uFFFE\uFFFF]/gu;

/** Drop characters that no XML 1.0 document may contain. Non-strings pass through. */
function xmlSafe(value: unknown): unknown {
  return typeof value === 'string' ? value.replace(XML_FORBIDDEN, '') : value;
}

function element(
  name: string,
  children: XmlBuildNode[] = [],
  attrs?: Record<string, unknown>,
): XmlBuildNode {
  const node: XmlBuildNode = {[name]: children};
  if (attrs) {
    const cleaned: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(attrs)) {
      if (value != null) cleaned[`@_${key}`] = xmlSafe(value);
    }
    if (Object.keys(cleaned).length > 0) node[':@'] = cleaned;
  }
  return node;
}

function leaf(
  name: string,
  value: unknown,
  attrs?: Record<string, unknown>,
): XmlBuildNode {
  return element(name, value == null ? [] : [{'#text': xmlSafe(value)}], attrs);
}
