// @vitest-environment jsdom
import {afterAll, afterEach, beforeAll, expect, it} from 'vitest';
import {Duration, MeasureId, NoteId, PartId, Pitch, Rational, ScoreBuilder, VoiceId, type PartData, type Score} from '../../src/core';
import {projectStaffNotation} from '../../src/view/core/staff-notation';
import {createScoreEditor} from '../../src/view/headless';
import {createScoreViewEditing} from '../../src/view/headless/score-editing';
import {mountScoreSheet, renderScoreVisualizer} from '../../src/view/render';
import {giveSvgBoxes} from '../svg-boxes';

const q = (value: number): Rational => Rational.from(value);
/** Half notes in bars of four, in a score whose measures have a key. */
function music(fifths: number, parts: readonly {pitches: readonly string[]; part?: Partial<PartData>}[]): Score {
  const builder = new ScoreBuilder();
  for (let index = 0; index < 2; index += 1) builder.addMeasure({id: MeasureId(`m${index}`), number: index + 1, onsetQuarters: q(index * 4), durationQuarters: q(4),
    ...(index ? {} : {timeSignature: {numerator: 4, denominator: 4}, keySignature: {fifths}})});
  parts.forEach(({pitches, part}, at) => {
    const own = PartId(`p${at}`);
    builder.addPart({id: own, name: `Part ${at}`, ...part});
    pitches.forEach((pitch, index) => builder.addNote(own, {id: NoteId(`${at}-${index}`), pitch: Pitch.parse(pitch), onsetQuarters: q(index * 2), duration: Duration.half(), voice: VoiceId('1')}));
  });
  return builder.build();
}
/** A clarinet in B flat, two signs from the others. */
const clarinet = (): Score => music(0, [
  {pitches: ['F#5', 'F5', 'G5', 'F#5'], part: {keyChanges: [{onsetQuarters: q(0), keySignature: {fifths: 2}}]}},
  {pitches: ['C5', 'Bb4', 'C5', 'C5']},
]);

let takeBoxes: () => void;
beforeAll(() => { takeBoxes = giveSvgBoxes(); });
afterAll(() => takeBoxes());
afterEach(() => document.body.replaceChildren());
function host(): HTMLElement {
  const element = document.createElement('div');
  document.body.append(element);
  return element;
}

it('draws the key of a part that has its own, and the signs that differ from it', () => {
  const drawn = host();
  renderScoreVisualizer(clarinet(), drawn, 'staff');
  const key = (part: number) => drawn.querySelectorAll(`[data-webscore-part="${part}"] .vf-keysignature path`).length;
  // What is drawn with the head of a note besides the head.
  const signs = (note: string) => drawn.querySelectorAll(`.vf-notehead[data-note-id="${note}"] path`).length - 1;
  expect([key(0), key(1)]).toEqual([2, 0]);
  expect(['0-0', '0-1', '0-3', '1-0', '1-1'].map(signs)).toEqual([0, 1, 0, 0, 1]);
});

it('moves a note of the sheet along the key of its part', () => {
  const editing = createScoreViewEditing(createScoreEditor(clarinet()), {editable: true});
  const element = host();
  const sheet = mountScoreSheet(element, {editing});
  for (const [note, pitch] of [['0-2', 'F#5'], ['1-0', 'B4']] as const) {
    editing.select([NoteId(note)]);
    element.querySelector('[part~="viewport"]')!.dispatchEvent(new KeyboardEvent('keydown', {key: 'ArrowDown', altKey: true, shiftKey: true, bubbles: true, cancelable: true}));
    expect(editing.state.document.content!.getNote(NoteId(note))!.pitch.toString()).toBe(pitch);
  }
  sheet.dispose();
});

it('gives the drums no key', () => {
  const score = music(4, [{pitches: ['E5', 'F#5']}, {pitches: ['C2', 'D2'], part: {midiChannel: 9, clefChanges: [{onsetQuarters: q(0), staff: 1, clef: {sign: 'percussion', line: 3}}]}}]);
  expect(projectStaffNotation(score).layers.map((layer) => layer.measures[0].measure.keySignature.fifths)).toEqual([4, 0]);
});
