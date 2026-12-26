// @vitest-environment jsdom
import {afterAll, afterEach, beforeAll, describe, expect, it} from 'vitest';
import {Duration, MeasureId, NoteId, PartId, Pitch, Rational, ScoreBuilder, VoiceId, type NoteData, type PartData, type Score, type ScoreEditOperation} from '../../src/core';
import {applyScoreOperations} from '../../src/view/core/edit-operations';
import {arrangeForGuitar} from '../../src/view/core/guitar-arrangement';
import {notesToScore} from '../../src/play/core/record';
import {isPerformedTimeline} from '../../src/view/core/performed-rhythm';
import {projectStaffNotation} from '../../src/view/core/staff-notation';
import {renderScoreVisualizer} from '../../src/view/render';
import {layoutGuitarTab} from '../../src/view/render/renderers/tab';
import {giveSvgBoxes} from '../svg-boxes';

// Music that has bars and keys, and times instead of written lengths, as a MIDI file or a recording is read.

type Extra = Omit<Partial<NoteData>, 'pitch' | 'onsetQuarters'>;
type Line = readonly (readonly [string, number, number, Extra?])[];
const TICK = 480;
const q = (value: number): Rational => new Rational(Math.round(value * TICK), TICK);
const p = PartId('p');
const id = (name: string): NoteId => NoteId(name);

/** Parts of `[pitch, onset, quarters, more]` at sixty quarters a minute in bars of four; `played` parts carry their times. */
function music(parts: readonly {part?: Partial<PartData>; line: Line; played?: boolean}[], options: {bars?: number} = {}): Score {
  const {bars = 2} = options;
  const builder = new ScoreBuilder();
  builder.addTempo({atQuarters: q(0), bpm: 60});
  for (let index = 0; index < bars; index += 1) builder.addMeasure({id: MeasureId(`m${index}`), number: index + 1, onsetQuarters: q(index * 4), durationQuarters: q(4),
    ...(index ? {} : {timeSignature: {numerator: 4, denominator: 4}, keySignature: {fifths: 0}})});
  parts.forEach(({part, line, played = true}, at) => {
    const own = at ? PartId(`p${at}`) : p;
    builder.addPart({id: own, name: `Part ${at}`, ...part});
    line.forEach(([pitch, onset, length, more], index) => builder.addNote(own, {id: id(`${at || ''}n${index}`), pitch: Pitch.parse(pitch), onsetQuarters: q(onset),
      duration: new Duration({base: q(length)}), voice: VoiceId('1'), ...(played ? {performed: {onsetSec: onset, durationSec: length, velocity: 80}} : {}), ...more}));
  });
  return builder.build();
}
/** The events of a layer as `onset+length`, a rest with an `r`. */
const rhythm = (score: Score, layer = 0): string[] => projectStaffNotation(score).layers[layer].measures
  .flatMap((measure) => measure.voices.flatMap((voice) => voice.events)).sort((a, b) => a.onsetQuarters.cmp(b.onsetQuarters))
  .map((event) => `${event.rest ? 'r' : ''}${event.onsetQuarters.toFloat()}+${event.duration.quarters.toFloat()}`);
const edited = (score: Score, ...operations: ScoreEditOperation[]): Score => applyScoreOperations(score, operations).score;
/** Eight quarters, each let go a little early. */
const SCALE: Line = ['C5', 'D5', 'E5', 'F5', 'G5', 'A5', 'B5', 'C6'].map((pitch, index) => [pitch, index, .95] as const);
const QUARTERS = Array.from({length: 8}, (_, index) => `${index}+1`);

let takeBoxes: () => void;
beforeAll(() => { takeBoxes = giveSvgBoxes(); });
afterAll(() => takeBoxes());
afterEach(() => document.body.replaceChildren());
function host(): HTMLElement {
  const element = document.createElement('div');
  document.body.append(element);
  return element;
}

describe('an edit of music that has times', () => {
  const score = music([{line: SCALE}]);

  it('leaves the rhythm of the other notes', () => {
    expect(rhythm(score)).toEqual(QUARTERS);
    expect(rhythm(edited(score, {type: 'resize-notes', noteIds: [id('n2')], durationQuarters: [3, 4]}))).toEqual([...QUARTERS.slice(0, 2), '2+0.75', 'r2.75+0.25', ...QUARTERS.slice(3)]);
    expect(rhythm(edited(score, {type: 'insert-notes', notes: [{id: id('x'), partId: p, pitch: {step: 'C', alter: 0, octave: 4}, onsetQuarters: [0, 1], durationQuarters: [3, 1], voice: VoiceId('2')}]}))).toEqual(['0+1', '0+3', ...QUARTERS.slice(1)]);
  });

  it('draws the rest it makes as one that can be chosen', () => {
    const after = edited(score, {type: 'notes-to-rests', noteIds: [id('n2')]});
    expect(rhythm(after)).toEqual([...QUARTERS.slice(0, 2), 'r2+1', ...QUARTERS.slice(3)]);
    const drawn = host();
    renderScoreVisualizer(after, drawn, 'staff');
    expect(drawn.querySelector('[data-note-id="n2"]')).not.toBeNull();
  });

  it('writes a value where the silences around it have no written length', () => {
    const late = music([{line: [['C5', .02, .9], ['D5', 1.02, .9], ['E5', 2.02, .9]]}], {bars: 1});
    const after = edited(late, {type: 'write-notation', partId: p, voice: VoiceId('1'), staff: 1, onsetQuarters: q(1.02).toJSON(), duration: {base: [1, 2]}, notes: [{id: id('n1'), pitch: {step: 'D', alter: 0, octave: 5}}]});
    expect(after.getNote(id('n1'))!.duration.quarters.toFloat()).toBe(.5);
    expect(rhythm(after)[0]).toBe('0+1');
  });

  it('keeps the two staves of a keyboard, and edits the lower one', () => {
    const line = [...SCALE, ...SCALE.map(([, onset, length], index) => [index % 2 ? 'G2' : 'C3', onset, length] as const)];
    const keyboard = music([{line}]);
    const staves = (value: Score) => projectStaffNotation(value).layers.map((layer) => layer.staff);
    expect(staves(keyboard)).toEqual([1, 2]);
    const rested = edited(keyboard, {type: 'notes-to-rests', noteIds: [id('n8')]});
    expect(staves(rested)).toEqual([1, 2]);
    expect(rhythm(rested, 1)).toEqual(['r0+1', ...QUARTERS.slice(1)]);
    const written = edited(keyboard, {type: 'write-notation', partId: p, voice: VoiceId('1'), staff: 2, onsetQuarters: [2, 1], duration: {base: [1, 1]}, notes: [{id: id('n10'), pitch: {step: 'E', alter: 0, octave: 3}}]});
    expect(written.getNote(id('n2'))).toBe(keyboard.getNote(id('n2')));
    expect(rhythm(written, 1)).toEqual(QUARTERS);
  });
});

it('writes a recording of two hands on two staves', () => {
  const hand = (pitches: readonly number[], length: number) => Array.from({length: 8 / length}, (_, index) =>
    ({midi: pitches[index % pitches.length], velocity: 80, voice: 'keys', onsetSec: index * length / 2 + .01, durationSec: length / 2 - .04}));
  const score = notesToScore([...hand([72, 74, 76, 77], 1), ...hand([36, 43], 2)]);
  expect(rhythm(score, 0)).toEqual(QUARTERS);
  expect(rhythm(score, 1)).toEqual(['0+2', '2+2', '4+2', '6+2']);
  expect(projectStaffNotation(notesToScore(hand([72, 74], 1))).layers).toHaveLength(1);
});

describe('which parts only have times', () => {
  const notes = (line: Line, played: boolean) => music([{line, played}]).parts[0].notes;

  it('is told from their lengths and their marks', () => {
    const plain: Line = [['C5', 0, 1], ['D5', 1, 1], ['E5', 2, 2]];
    expect(isPerformedTimeline(true, notes(plain, false))).toBe(false);
    expect(isPerformedTimeline(false, notes(plain, false))).toBe(true);
    expect(isPerformedTimeline(true, notes(plain, true))).toBe(true);
    // Times without `performed`, as a file has them after a way through MusicXML.
    expect(isPerformedTimeline(true, notes(SCALE, false))).toBe(true);
    expect(isPerformedTimeline(true, notes([['C5', 0, 1], ['D5', 0.5, 1]], false))).toBe(true);
    // Written music that someone played.
    expect(isPerformedTimeline(true, notes([['C5', 0, 1, {stem: 'up'}], ['D5', 1, 1]], true))).toBe(false);
  });

  it('is asked of each part', () => {
    const both = music([{line: SCALE}, {line: [['C5', 0, 1.5, {duration: new Duration({base: q(1), dots: 1})}], ['D5', 1.5, .5], ['E5', 2, 2]], played: false}, {line: []}], {bars: 2});
    expect(rhythm(both, 0)).toEqual(QUARTERS);
    expect(rhythm(both, 1)).toEqual(['0+1.5', '1.5+0.5', '2+2']);
    expect(rhythm(both, 2)).toEqual(['r0+4', 'r4+4']);
  });

  it('is asked of each part for tablature', () => {
    const late: Line = [['E4', .02, .9], ['G4', 1.03, .9], ['B4', 1.98, .9], ['E4', 3.01, .9]];
    const written: Line = [['E5', 0, 4, {stem: 'up'}]];
    const score = music([{line: late}, {line: written, played: false}], {bars: 1});
    const places = layoutGuitarTab(score, arrangeForGuitar(score)).bars.flatMap((bar) => bar.columns.map((column) => column.written));
    expect(places).toEqual([0, 1, 2, 3]);
  });
});

describe('times next to written values', () => {
  it('joins a piece that a bar line cut off to its note', () => {
    expect(rhythm(music([{line: [['C5', 0, 4, {tie: 'start'}], ['C5', 4, 2 / TICK, {tie: 'stop'}], ['D5', 5, .95]]}]))).toEqual(['0+4', 'r4+1', '5+1', 'r6+2']);
  });

  it('writes a chord that is rolled by the fingers as one, and quick notes apart', () => {
    expect(rhythm(music([{line: [['C4', 0, 2], ['E4', .04, 1.96], ['G4', .08, 1.92], ['C5', 2, 2]]}], {bars: 1}))).toEqual(['0+2', '2+2']);
    expect(rhythm(music([{line: [['C5', 0, .06], ['D5', .0625, .06], ['E5', .125, .06], ['F5', .1875, .06]]}], {bars: 1})).filter((event) => !event.startsWith('r'))).toHaveLength(4);
  });
});
