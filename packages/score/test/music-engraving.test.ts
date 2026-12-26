// @vitest-environment jsdom
import {afterAll, afterEach, beforeAll, describe, expect, it, vi} from 'vitest';
import {Duration, MeasureId, NoteId, PartId, Pitch, Rational, ScoreBuilder, VoiceId, type NoteData, type Score} from '../src/core';
import {arrangeForGuitar} from '../src/view/core/guitar-arrangement';
import {groupStaffBeams} from '../src/view/core/staff-beaming';
import {projectStaffNotation, type StaffNotationEvent} from '../src/view/core/staff-notation';
import {mountScoreGrid, mountScoreSheet, renderScoreVisualizer} from '../src/view/render';
import {beamGroups, layoutGuitarTab} from '../src/view/render/renderers/tab';
import {giveSvgBoxes} from './svg-boxes';

// Small cases of what the music of `test/music/` showed in the views.

type Extra = Omit<Partial<NoteData>, 'pitch' | 'onsetQuarters'>;
const q = (value: number): Rational => Rational.from(value);
const p = PartId('p');

/** Notes as `[pitch, onset, quarters, more]` in one part. With `bars` they are written; without, they only have times, as in a MIDI file. */
function music(notes: readonly (readonly [string, number, number, Extra?])[], options: {
  bars?: readonly number[]; meter?: readonly [number, number]; fifths?: readonly number[]; staves?: number; channel?: number; prepare?: (builder: ScoreBuilder) => void;
} = {}): Score {
  const {bars, meter: [numerator, denominator] = [4, 4], fifths = [0], staves = 1, channel} = options;
  const builder = new ScoreBuilder();
  builder.addPart({id: p, name: 'Part', staves, ...(channel === undefined ? {} : {midiChannel: channel})});
  builder.addTempo({atQuarters: q(0), bpm: 60});
  if (!bars) builder.addMeter({atQuarters: q(0), measureNumber: 1, timeSignature: {numerator, denominator}});
  let at = 0;
  bars?.forEach((length, index) => {
    builder.addMeasure({id: MeasureId(`m${index}`), number: index, onsetQuarters: q(at), durationQuarters: q(length),
      ...(index ? {} : {timeSignature: {numerator, denominator}}), ...(fifths[index] === undefined ? {} : {keySignature: {fifths: fifths[index]}})});
    at += length;
  });
  notes.forEach(([pitch, onset, length, more], index) => builder.addNote(p, {id: NoteId(`n${index}`), pitch: Pitch.parse(pitch),
    onsetQuarters: q(onset), duration: new Duration({base: q(length)}), voice: VoiceId('1'), ...more}));
  options.prepare?.(builder);
  return builder.build();
}

function box(width = 900, height = 480): HTMLElement {
  const host = document.createElement('div');
  host.getBoundingClientRect = () => ({width, height, x: 0, y: 0, left: 0, top: 0, right: width, bottom: height, toJSON() { return {}; }});
  document.body.append(host);
  return host;
}
function staff(score: Score): HTMLElement {
  const host = box();
  renderScoreVisualizer(score, host, 'staff');
  return host;
}
/** The events of the first staff as `onset+length`, a rest with an `r`. */
const rhythm = (score: Score): string[] => projectStaffNotation(score).layers[0].measures
  .flatMap((measure) => measure.voices.flatMap((voice) => voice.events)).sort((a, b) => a.onsetQuarters.cmp(b.onsetQuarters))
  .map((event: StaffNotationEvent) => `${event.rest ? 'r' : ''}${event.onsetQuarters.toFloat()}+${event.duration.quarters.toFloat()}`);
/** Where the heads of a note begin, in the drawing's own units. */
const headX = (host: Element, id: string): number[] => [...host.querySelectorAll(`.vf-notehead[data-note-id="${id}"] path`)].map((path) => Number(/M\s*(-?[\d.]+)/.exec(path.getAttribute('d')!)![1]));

let takeBoxes: () => void;
beforeAll(() => { takeBoxes = giveSvgBoxes(); });
afterAll(() => takeBoxes());
afterEach(() => { document.body.replaceChildren(); vi.restoreAllMocks(); });

describe('notes that only have times', () => {
  it('writes a legato that is let go early and struck late in the values that were meant', () => {
    expect(rhythm(music([['C5', .01, .94], ['D5', 1.02, .46], ['E5', 1.49, .47], ['F5', 2, 1.9]]))).toEqual(['0+1', '1+0.5', '1.5+0.5', '2+2']);
  });

  it('draws notes shorter than a 64th without an error or a place that is not a number', () => {
    const host = staff(music([['E5', 0, .5], ['C5', .5, 1 / 480], ['D5', .5 + 1 / 480, 239 / 480], ['F5', 1, 7 / 480], ['G5', 1 + 7 / 480, 233 / 480]]));
    expect(host.innerHTML).not.toMatch(/NaN/);
    expect(host.querySelectorAll('.vf-notehead').length).toBeGreaterThan(0);
  });

  it('writes a bar in which nothing sounds as one rest', () => {
    expect(rhythm(music([['C5', 0, 4], ['C5', 8, 4]]))).toEqual(['0+4', 'r4+4', '8+4']);
  });

  it('gives a held bass and the melody over it a voice each', () => {
    const [measure] = projectStaffNotation(music([['C4', 0, 4], ['G4', 0, 1], ['A4', 1, 1], ['B4', 2, 1], ['C5', 3, 1]])).layers[0].measures;
    expect(measure.voices).toHaveLength(2);
    expect(measure.voices.map((voice) => voice.events.filter((event) => !event.rest).length).sort()).toEqual([1, 4]);
  });
});

describe('beams of less common metres', () => {
  const eighths = (count: number, length = .5) => Array.from({length: count}, (_, index) => ({onset: index * length, duration: length, base: length, rest: false, voice: '1'}));
  it.each([
    [4, 8, 4, .5, [[0, 1], [2, 3]]],
    [5, 8, 5, .5, [[0, 1, 2], [3, 4]]],
    [13, 16, 13, .25, [[0, 1, 2], [3, 4], [5, 6], [7, 8], [9, 10], [11, 12]]],
  ])('groups %i/%i by its beats', (numerator, denominator, count, length, groups) => {
    expect(groupStaffBeams(eighths(count, length), {start: 0, numerator, denominator}).map((group) => group.indices)).toEqual(groups);
  });
});

describe('the staff', () => {
  it('draws a grace note before the note it leads to', () => {
    const host = staff(music([['C5', 0, 1], ['D5', 1, .5, {grace: true}], ['E5', 1, .5, {grace: true}], ['F5', 1, 1], ['G5', 2, 2]], {bars: [4]}));
    const xs = ['n0', 'n1', 'n2', 'n3'].map((id) => headX(host, id)[0]);
    for (let index = 1; index < xs.length; index += 1) expect(xs[index] - xs[index - 1]).toBeGreaterThan(8);
  });

  it('begins its first bar after the clef and key that stay in place, however many signs a later key has', () => {
    const host = staff(music([['C5', 0, 4], ['C5', 4, 4]], {bars: [4, 4], fifths: [0, -7]}));
    const header = host.querySelector('[data-webscore-staff-header] svg')!.getAttribute('viewBox')!.split(' ').map(Number);
    expect(headX(host, 'n0')[0]).toBeGreaterThan(header[2]);
  });

  it('draws a rest beside a hidden one and beside a longer one', () => {
    const score = music([
      ['C4', 0, 1, {rest: true}], ['C4', 0, 1, {rest: true, printObject: false, voice: VoiceId('2')}],
      ['C4', 1, 1, {rest: true}], ['C4', 1, 1.5, {rest: true, voice: VoiceId('2'), duration: new Duration({base: q(1), dots: 1})}], ['C5', 2, 2],
    ], {bars: [4]});
    const drawn = new Set([...staff(score).querySelectorAll<SVGElement>('[data-note-id]')].map((element) => element.dataset.noteId));
    expect(['n0', 'n2', 'n3'].filter((id) => !drawn.has(id))).toEqual([]);
  });

  it('draws the signs of a music font and drops the markup of another program', () => {
    const words = (text: string, at: number) => ({kind: 'words' as const, text, onsetQuarters: q(at)});
    const host = staff(music([['C5', 0, 4]], {bars: [4], prepare: (builder) => {
      builder.addDirection(p, words('Al \ue048', 0)).addDirection(p, words('<font size="12"/>D.C.', 2));
    }}));
    expect(host.textContent).toContain('D.C.');
    expect(host.textContent).not.toMatch(/[\ue000-\uf8ff]|<font/);
  });
});

describe('the page', () => {
  const pageOf = (score: Score) => {
    const host = box();
    mountScoreSheet(host, {score}, {layout: 'page', zoom: 1});
    const page = host.querySelector<HTMLElement>('[part~="page"]')!;
    const system = page.querySelector<HTMLElement>('[part~="system"]')!;
    const svg = system.querySelector('svg')!;
    return {page, right: Number.parseFloat(system.style.left) + Number.parseFloat(svg.getAttribute('width')!), bottom: Number.parseFloat(system.style.top) + Number.parseFloat(svg.getAttribute('height')!)};
  };

  it('draws more staves than fit in the height of a page smaller', () => {
    const {page, bottom} = pageOf(music([], {bars: [4], prepare: (builder) => {
      for (let index = 0; index < 23; index += 1) {
        const part = PartId(`more-${index}`);
        builder.addPart({id: part, name: `Part ${index}`});
        builder.addNote(part, {id: NoteId(`more-${index}`), pitch: Pitch.parse('C5'), onsetQuarters: q(0), duration: Duration.whole(), voice: VoiceId('1')});
      }
    }}));
    expect(bottom).toBeLessThanOrEqual(Number.parseFloat(page.style.height));
  });

  it('draws a bar longer than a line smaller', () => {
    const {page, right} = pageOf(music(Array.from({length: 64}, (_, index) => [index % 2 ? 'C#5' : 'C5', index / 16, 1 / 16] as const), {bars: [4]}));
    expect(right).toBeLessThanOrEqual(Number.parseFloat(page.style.width));
  });
});

describe('tablature of notes that only have times', () => {
  it('has the bars and the beams of their metre', () => {
    const layout = (score: Score) => layoutGuitarTab(score, arrangeForGuitar(score));
    const six = layout(music(Array.from({length: 12}, (_, index) => ['E4', index / 2, .5] as const), {meter: [6, 8]}));
    expect(six.bars.map((bar) => [bar.start, bar.stop])).toEqual([[0, 3], [3, 6]]);
    expect(beamGroups(six.bars[0]).map((group) => group.length)).toEqual([3, 3]);
    // Struck a little beside the beat, they are quarters nevertheless.
    const late = layout(music([['E4', .02, .9], ['G4', 1.03, .9], ['B4', 1.98, .9], ['E4', 3.01, .9]]));
    expect(late.bars.flatMap((bar) => bar.columns.map((column) => [column.written, column.rhythm.beams]))).toEqual([[0, 0], [1, 0], [2, 0], [3, 0]]);
  });

  it('does not give the strokes of a drum kit to a guitar', () => {
    expect(arrangeForGuitar(music([['C3', 0, 1], ['D3', 1, 1]], {channel: 9})).positions.size).toBe(0);
  });
});

describe('the note grid', () => {
  it('counts its bars from a pickup', () => {
    const host = box();
    const handle = mountScoreGrid(host, {score: music([['C5', 0, 1], ['D5', 1, 4], ['E5', 5, 4]], {bars: [1, 4, 4]})});
    const scale = handle.settings.pixelsPerQuarter;
    const x = [...host.querySelectorAll('[data-bar]')].slice(0, 4).map((line) => Number(line.getAttribute('x1')));
    expect(x.slice(1).map((value, index) => (value - x[index]) / scale)).toEqual([1, 4, 4]);
  });

  it('opens on the first notes when the others are far above them', () => {
    const height = vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(300);
    const width = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(900);
    const host = box(900, 300);
    mountScoreGrid(host, {score: music([['C2', 0, 1], ['D2', 1, 1], ['C7', 40, 1], ['D7', 41, 1]], {bars: [4, 40]})});
    const viewport = host.querySelector<HTMLElement>('[part~="viewport"]')!;
    const y = Number(host.querySelector('[data-note-id="n0"]')!.getAttribute('y'));
    expect(y).toBeGreaterThan(viewport.scrollTop);
    expect(y).toBeLessThan(viewport.scrollTop + 300);
    height.mockRestore(); width.mockRestore();
  });
});
