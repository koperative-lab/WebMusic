// @vitest-environment jsdom
import {afterEach, describe, expect, it, vi} from 'vitest';
import {Duration, MeasureId, NoteId, PartId, Pitch, Rational, ScoreBuilder, VoiceId, type Score} from '../../src/core';
import {arrangeForGuitar} from '../../src/view/core/guitar-arrangement';
import {validateScoreViewConfiguration} from '../../src/view/core/configuration';
import {renderScoreVisualizer} from '../../src/view/render';
import {beamGroups, layoutGuitarTab, tabRhythm} from '../../src/view/render/renderers/tab';
import {defineAllScoreViewElements} from '../../src/view/element';
import {parseMusicXML} from '../../src/io';
import {GUITAR} from '../guitar-fixture';
import type {ScoreViewElement} from '../../src/view/element';

/** Notes as `[pitch, onset, quarters]` in one part, with 4/4 bars over them. */
function score(notes: readonly [string, number, number][], bars = 1): Score {
  const builder = new ScoreBuilder();
  const part = PartId('guitar');
  builder.addPart({id: part, name: 'Guitar'});
  for (let bar = 0; bar < bars; bar += 1) {
    builder.addMeasure({id: MeasureId(`m${bar + 1}`), number: bar + 1, onsetQuarters: Rational.from(bar * 4), durationQuarters: Rational.from(4),
      ...(bar === 0 ? {timeSignature: {numerator: 4, denominator: 4}} : {})});
  }
  notes.forEach(([pitch, at, length], index) => builder.addNote(part, {id: NoteId(`n${index}`), pitch: Pitch.parse(pitch),
    onsetQuarters: Rational.from(at), duration: new Duration({base: Rational.from(length)}), voice: VoiceId('v')}));
  builder.addTempo({atQuarters: Rational.from(0), bpm: 60});
  return builder.build();
}

/** A C arpeggio in eighths, then the chord struck and held. */
const ARPEGGIO = score([
  ['C3', 0, 0.5], ['E3', 0.5, 0.5], ['G3', 1, 0.5], ['C4', 1.5, 0.5], ['E4', 2, 1],
  ['C3', 4, 4], ['E3', 4, 4], ['G3', 4, 4], ['C4', 4, 4], ['E4', 4, 4],
], 2);

function mount(source: Score) {
  const host = document.createElement('div');
  host.getBoundingClientRect = () => ({width: 320, height: 160, x: 0, y: 0, left: 0, top: 0, right: 320, bottom: 160, toJSON() { return {}; }});
  document.body.append(host);
  const rendered = renderScoreVisualizer(source, host, 'tab');
  const frets = () => [...host.querySelectorAll<SVGTextElement>('[data-webscore-tab-frets] text')];
  const active = () => frets().filter((text) => text.hasAttribute('data-active')).map((text) => `${text.dataset.string}:${text.dataset.fret}`).sort();
  return {host, rendered, frets, active};
}

afterEach(() => { document.body.replaceChildren(); });

describe('guitar tablature rhythm', () => {
  it('writes the gap between attacks as a plain, dotted or triplet value', () => {
    expect(tabRhythm(1)).toEqual({beams: 0, stem: 'full', dotted: false, triplet: false});
    expect(tabRhythm(0.5)).toMatchObject({beams: 1, triplet: false});
    expect(tabRhythm(0.25)).toMatchObject({beams: 2});
    expect(tabRhythm(0.75)).toMatchObject({beams: 1, dotted: true});
    expect(tabRhythm(1 / 3)).toMatchObject({beams: 1, triplet: true});
    expect(tabRhythm(1 / 6)).toMatchObject({beams: 2, triplet: true});
    expect(tabRhythm(2 / 3)).toMatchObject({beams: 0, triplet: true});
    expect(tabRhythm(2)).toMatchObject({stem: 'short', beams: 0});
    expect(tabRhythm(4)).toMatchObject({stem: 'none'});
    // Not a written value: the longest plain value that fits.
    expect(tabRhythm(0.4)).toMatchObject({beams: 2, dotted: false, triplet: false});
  });
});

describe('guitar tablature layout', () => {
  it('lays each bar out by time, a column for each attack, with room for every fret number', () => {
    const arrangement = arrangeForGuitar(ARPEGGIO);
    const layout = layoutGuitarTab(ARPEGGIO, arrangement);
    expect(layout.strings).toBe(6);
    expect(layout.bars.map((bar) => [bar.number, bar.columns.length])).toEqual([[1, 5], [2, 1]]);
    expect(layout.bars.map((bar) => [bar.meterShown, bar.meter])).toEqual([[true, {numerator: 4, denominator: 4}], [false, {numerator: 4, denominator: 4}]]);
    const xs = layout.bars.flatMap((bar) => bar.columns.map((column) => column.x));
    for (let index = 1; index < xs.length; index += 1) expect(xs[index]! - xs[index - 1]!).toBeGreaterThanOrEqual(15);
    // The struck chord is one column of five notes; the arpeggio's last note rings to the bar's end.
    expect(layout.bars[1]!.columns[0]!.positions).toHaveLength(5);
    expect(layout.bars[0]!.columns.map((column) => column.rhythm.beams)).toEqual([1, 1, 1, 1, 0]);
    expect(layout.bars[0]!.columns[4]!.rhythm).toMatchObject({stem: 'short'});
    expect(layout.bars[1]!.columns[0]!.rhythm).toMatchObject({stem: 'none'});
    expect(layout.bars[1]!.x).toBe(layout.bars[0]!.end);
  });

  it('beams by the meter in force, in bars that do not restate it', () => {
    const builder = new ScoreBuilder();
    const part = PartId('guitar');
    builder.addPart({id: part, name: 'Guitar'});
    for (let bar = 0; bar < 2; bar += 1) {
      builder.addMeasure({id: MeasureId(`m${bar + 1}`), number: bar + 1, onsetQuarters: Rational.from(bar * 3), durationQuarters: Rational.from(3),
        ...(bar === 0 ? {timeSignature: {numerator: 6, denominator: 8}} : {})});
    }
    for (let index = 0; index < 12; index += 1) {
      builder.addNote(part, {id: NoteId(`n${index}`), pitch: Pitch.parse(index % 2 ? 'G4' : 'E4'), onsetQuarters: Rational.from(index / 2),
        duration: new Duration({base: Rational.from(1 / 2)}), voice: VoiceId('v')});
    }
    const compound = builder.build();
    const layout = layoutGuitarTab(compound, arrangeForGuitar(compound));
    expect(layout.bars.map((bar) => bar.meterShown)).toEqual([true, false]);
    // Six eighths in 6/8 are two groups of three, in the second bar too.
    expect(layout.bars.map((bar) => beamGroups(bar).map((group) => group.length))).toEqual([[3, 3], [3, 3]]);
  });

  it('gives two-digit frets more room than one-digit frets', () => {
    const low = layoutGuitarTab(score([['E4', 0, 0.25], ['F4', 0.25, 0.25]]), arrangeForGuitar(score([['E4', 0, 0.25], ['F4', 0.25, 0.25]])));
    const high = score([['E5', 0, 0.25], ['F5', 0.25, 0.25]]);
    const wide = layoutGuitarTab(high, arrangeForGuitar(high));
    const gap = (layout: typeof low) => layout.bars[0]!.columns[1]!.x - layout.bars[0]!.columns[0]!.x;
    expect(wide.bars[0]!.columns.every((column) => column.positions[0]!.fret >= 10)).toBe(true);
    expect(gap(wide)).toBeGreaterThan(gap(low));
  });
});

describe('guitar tablature renderer', () => {
  it('draws each note as its fret on its string, with the string names and TAB held at the left', () => {
    const {host, frets} = mount(ARPEGGIO);
    const chord = frets().filter((text) => Number(text.dataset.noteId?.slice(1)) >= 5)
      .map((text) => `${text.dataset.string}:${text.textContent}`).sort();
    // x32010, strings numbered from the highest as guitarists do.
    expect(chord).toEqual(['1:0', '2:1', '3:0', '4:2', '5:3']);
    const header = host.querySelector<HTMLElement>('[part="score-tab-header"]')!;
    expect([...header.querySelectorAll('text')].map((text) => text.textContent).join('')).toBe('EADGBETAB');
    expect(host.querySelector('[part="score-tab-viewport"]')?.getAttribute('aria-label')).toBe('Guitar tablature timeline');
    expect(host.querySelectorAll('[data-webscore-tab-strings] path')).toHaveLength(6);
    expect(host.querySelectorAll('[data-webscore-tab-bars] [data-bar]')).toHaveLength(2);
  });

  it('lights only the notes sounding at a time, keeps the drawing\'s width, and clears', () => {
    const {host, rendered, active} = mount(ARPEGGIO);
    const svg = host.querySelector<SVGSVGElement>('[data-webscore-tab-drawing]')!;
    const width = svg.getAttribute('width');
    rendered.redrawAtTime!(0.6, false);
    expect(active()).toEqual(['4:2']);
    rendered.redrawAtTime!(2.2, false);
    expect(active()).toEqual(['1:0']);
    rendered.redrawAtTime!(5, false);
    expect(active()).toEqual(['1:0', '2:1', '3:0', '4:2', '5:3']);
    // Sounding is shown by inverting the number, not by colour alone.
    const chips = () => [...host.querySelectorAll<SVGRectElement>('[data-webscore-tab-chip]')].filter((chip) => chip.style.display !== 'none');
    expect(chips()).toHaveLength(5);
    expect(host.querySelector<SVGTextElement>('text[data-active]')!.style.fill).toBe('var(--webscore-tab-halo)');
    expect(svg.getAttribute('width')).toBe(width);
    const playhead = host.querySelector<HTMLElement>('[part="score-tab-playhead"]')!;
    expect(playhead.hidden).toBe(false);
    rendered.clearActiveNotes();
    expect(active()).toEqual([]);
    expect(chips()).toHaveLength(0);
    expect(playhead.hidden).toBe(true);
    rendered.dispose?.();
    expect(host.firstElementChild?.childElementCount).toBe(0);
  });

  it('lights one fret to a string, and a tie under the part of it being played', () => {
    const builder = new ScoreBuilder();
    const part = PartId('guitar');
    builder.addPart({id: part, name: 'Guitar'});
    builder.addTempo({atQuarters: Rational.from(0), bpm: 60});
    ([['a', 'E4', 0, 2, 1], ['b', 'G4', 1, 2, 1], ['c', 'C4', 0, 2, 2, 'start'], ['d', 'C4', 2, 2, 2, 'stop']] as const).forEach(([id, pitch, at, length, string, tie]) =>
      builder.addNote(part, {id: NoteId(id), pitch: Pitch.parse(pitch), onsetQuarters: Rational.from(at), duration: new Duration({base: Rational.from(length)}),
        voice: VoiceId(id === 'b' ? 'w' : 'v'), guitar: {string}, ...(tie ? {tie} : {})}));
    const {host, rendered} = mount(builder.build());
    const lit = (seconds: number) => { rendered.redrawAtTime!(seconds, false);
      return [...host.querySelectorAll<SVGTextElement>('text[data-active]')].map((text) => text.dataset.noteId).sort(); };
    expect(lit(0.5)).toEqual(['a', 'c']);
    expect(lit(1.5)).toEqual(['b', 'c']);
    expect(lit(2.5)).toEqual(['b', 'd']);
  });

  it('follows playback by scrolling its own viewport', () => {
    const long = score(Array.from({length: 32}, (_unused, index) => ['E4', index, 1] as [string, number, number]), 8);
    const {host, rendered} = mount(long);
    const viewport = host.querySelector<HTMLElement>('[part="score-tab-viewport"]')!;
    Object.defineProperty(viewport, 'clientWidth', {value: 300, configurable: true});
    expect(rendered.scrollViewport).toBe(viewport);
    rendered.redrawAtTime!(20, true);
    expect(viewport.scrollLeft).toBeGreaterThan(0);
    rendered.redrawAtTime!(0, true);
    expect(viewport.scrollLeft).toBe(0);
  });
});

describe('guitar symbols on the tablature (DEC-130)', () => {
  it('draws hammer-ons, pull-offs, a slide, a bend and release, a harmonic, vibrato, P.M. and let ring where the score marks them', () => {
    const guitar = parseMusicXML(GUITAR);
    const layout = layoutGuitarTab(guitar, arrangeForGuitar(guitar));
    // Bends, vibrato and the P.M. line take rows above the strings.
    expect(layout.top).toBeGreaterThan(30);
    const {host, frets} = mount(guitar);
    // The score's own strings and frets, the harmonic in angle brackets.
    expect(frets().map((text) => `${text.dataset.string}:${text.textContent}`)).toEqual(['4:2', '4:4', '4:2', '4:5', '3:4', '2:5', '1:<12>', '1:5']);
    const symbols = [...host.querySelectorAll<SVGElement>('[data-webscore-tab-symbols] [data-symbol]')];
    const named = (name: string) => symbols.filter((each) => each.dataset.symbol === name);
    expect(named('hammer-on').map((each) => each.textContent)).toEqual(['H']);
    expect(named('pull-off').map((each) => each.textContent)).toEqual(['P']);
    expect(named('slide').filter((each) => each.tagName === 'text').map((each) => each.textContent)).toEqual(['sl.']);
    expect(named('slide').filter((each) => each.tagName === 'path')).toHaveLength(1);
    expect(named('legato')).toHaveLength(2);
    expect(named('bend')).toHaveLength(1);
    expect(named('bend-amount').map((each) => each.textContent)).toEqual(['full']);
    expect(named('release')).toHaveLength(1);
    expect(named('vibrato')).toHaveLength(1);
    expect(named('palmMute').map((each) => each.textContent)).toEqual(['P.M.']);
    // P.M. holds over the first two notes: its dashed line runs from the first column to past the second.
    const columns = frets().map((text) => Number(text.getAttribute('x')));
    const line = named('palmMute-line')[0]!.getAttribute('d')!;
    expect(Number(/H([\d.]+)/.exec(line)![1])).toBeGreaterThan(columns[1]!);
    expect(Number(/H([\d.]+)/.exec(line)![1])).toBeLessThan(columns[2]!);
    expect(named('letRing').map((each) => each.textContent)).toEqual(['let ring']);
    // The slide rises from the 2nd fret to the 5th: its line climbs toward the higher fret.
    const [, , y0, , y1] = /M([\d.]+) ([\d.]+)L([\d.]+) ([\d.]+)/.exec(named('slide').find((each) => each.tagName === 'path')!.getAttribute('d')!)!.map(Number);
    expect(y1!).toBeLessThan(y0!);
  });

  it('writes H and P over notes a slur joins on one string, and nothing over plain notes', () => {
    const slurred = score([['E4', 0, 0.5], ['F#4', 0.5, 0.5], ['E4', 1, 0.5], ['F#4', 1.5, 0.5]]);
    const plain = mount(slurred).host;
    expect(plain.querySelectorAll('[data-webscore-tab-symbols] [data-symbol]')).toHaveLength(0);
    document.body.replaceChildren();
    const builder = new ScoreBuilder();
    const part = PartId('guitar');
    builder.addPart({id: part, name: 'Guitar'});
    builder.addMeasure({id: MeasureId('m1'), number: 1, onsetQuarters: Rational.from(0), durationQuarters: Rational.from(4), timeSignature: {numerator: 4, denominator: 4}});
    (['E4', 'F#4', 'E4', 'F#4'] as const).forEach((pitch, index) => builder.addNote(part, {id: NoteId(`n${index}`), pitch: Pitch.parse(pitch),
      onsetQuarters: Rational.from(index / 2), duration: new Duration({base: Rational.from(1 / 2)}), voice: VoiceId('v'),
      ...(index === 0 ? {slur: 'start' as const} : index === 2 ? {slur: 'stop' as const} : {})}));
    const {host} = mount(builder.build());
    expect([...host.querySelectorAll<SVGElement>('[data-webscore-tab-symbols] text')].map((each) => each.textContent)).toEqual(['H', 'P']);
    expect(layoutGuitarTab(builder.build(), arrangeForGuitar(builder.build())).top).toBe(30);
  });
});

describe('letters over the strings', () => {
  /** Two strings joined at one moment: a rise or a fall on each, by the frets given. */
  const joined = (moves: readonly {string: number; from: number; to: number}[]) => {
    const builder = new ScoreBuilder();
    const part = PartId('guitar');
    builder.addPart({id: part, name: 'Guitar'});
    const open = [64, 59, 55, 50, 45, 40];
    moves.forEach(({string, from, to}, index) => [from, to].forEach((fret, at) => builder.addNote(part, {id: NoteId(`n${index}${at}`),
      pitch: Pitch.fromMidi(open[string - 1]! + fret), onsetQuarters: Rational.from(at), duration: new Duration({base: Rational.from(1)}), voice: VoiceId(`v${index}`),
      guitar: {string, fret, ...(at ? {from: to > from ? 'hammer-on' as const : 'pull-off' as const} : {})}})));
    const {host} = mount(builder.build());
    return {arcs: host.querySelectorAll('[data-symbol="legato"]').length,
      letters: [...host.querySelectorAll<SVGTextElement>('[data-webscore-tab-symbols] text')].map((text) => ({value: text.textContent, x: Number(text.getAttribute('x'))}))};
  };

  it('stand side by side where two strings are joined at one moment, the higher string first', () => {
    const {arcs, letters} = joined([{string: 3, from: 4, to: 2}, {string: 1, from: 3, to: 5}]);
    expect(arcs).toBe(2);
    expect(letters.map((letter) => letter.value)).toEqual(['H', 'P']);
    expect(letters[1]!.x - letters[0]!.x).toBeGreaterThanOrEqual(6);
  });

  it('say a run of artificial harmonics once, with a line to its end, where they stand too close for the letters', () => {
    const run = (count: number) => {
      const builder = new ScoreBuilder(), part = PartId('guitar');
      builder.addPart({id: part, name: 'Guitar'});
      for (let index = 0; index < count; index += 1) builder.addNote(part, {id: NoteId(`n${index}`), pitch: Pitch.fromMidi(64 + index), onsetQuarters: Rational.from([index, 4]), duration: new Duration({base: Rational.from([1, 4])}), voice: VoiceId('v'),
        guitar: {string: 1, fret: index, harmonic: 'artificial'}});
      const {host} = mount(builder.build());
      return [host.querySelectorAll('[data-symbol="artificial-harmonic"]').length, host.querySelectorAll('[data-symbol="artificial-harmonic-line"]').length];
    };
    expect([run(1), run(2), run(8)]).toEqual([[1, 0], [2, 0], [1, 1]]);
    // The line ends short of the letter of a pull-off that follows.
    const builder = new ScoreBuilder(), part = PartId('guitar');
    builder.addPart({id: part, name: 'Guitar'});
    [5, 7, 8, 7].forEach((fret, index) => builder.addNote(part, {id: NoteId(`n${index}`), pitch: Pitch.fromMidi(64 + fret), onsetQuarters: Rational.from([index, 4]), duration: new Duration({base: Rational.from([1, 4])}), voice: VoiceId('v'),
      guitar: {string: 1, fret, ...(index < 3 ? {harmonic: 'artificial' as const} : {from: 'pull-off' as const})}}));
    const {host} = mount(builder.build());
    const end = Number(/H([\d.]+)/.exec(host.querySelector('[data-symbol="artificial-harmonic-line"]')!.getAttribute('d')!)![1]);
    expect(end).toBeLessThan(Number(host.querySelector('[data-symbol="pull-off"]')!.getAttribute('x')) - 3);
    // A letter in the middle of the run is left room, and the line goes on after it, to the run's last note.
    const crossed = new ScoreBuilder();
    crossed.addPart({id: part, name: 'Guitar'});
    const put = (id: string, string: number, fret: number, open: number, at: number, length: number, extra: object) => crossed.addNote(part, {id: NoteId(id), pitch: Pitch.fromMidi(open + fret), onsetQuarters: Rational.from([at, 4]), duration: new Duration({base: Rational.from([length, 4])}), voice: VoiceId(string === 1 ? 'v' : 'w'), guitar: {string, fret, ...extra}});
    [5, 7, 8, 7].forEach((fret, index) => put(`h${index}`, 1, fret, 64, index, 1, {harmonic: 'artificial'}));
    put('a', 4, 7, 50, 0, 4, {});
    put('b', 4, 5, 50, 4, 1, {from: 'pull-off'});
    const drawn = mount(crossed.build()).host, letter = Number(drawn.querySelector('[data-symbol="pull-off"]')!.getAttribute('x'));
    const pieces = [...drawn.querySelector('[data-symbol="artificial-harmonic-line"]')!.getAttribute('d')!.matchAll(/M([\d.]+) [\d.]+H([\d.]+)/g)].map(([, from, to]) => [Number(from), Number(to)] as const);
    expect(pieces).toHaveLength(2);
    expect(pieces[0]![1]).toBeLessThan(letter - 3);
    expect(pieces[1]![0]).toBeGreaterThan(letter + 3);
    // It begins after its own letters, where they stand.
    const own = Number(drawn.querySelector('[data-symbol="artificial-harmonic"]')!.getAttribute('x'));
    expect(pieces[0]![0]).toBeGreaterThan(own + 8);
  });

  it('say the same thing once', () => {
    const {arcs, letters} = joined([{string: 3, from: 2, to: 4}, {string: 1, from: 3, to: 5}]);
    expect(arcs).toBe(2);
    expect(letters.map((letter) => letter.value)).toEqual(['H']);
  });
});

describe('<score-view type="tab">', () => {
  it('accepts the type and its options, and draws the tablature with the tuning it is given', async () => {
    expect(() => validateScoreViewConfiguration({type: 'tab', options: {tuning: [38, 45, 50, 55, 59, 64], frets: 15, scrollType: 2}})).not.toThrow();
    expect(() => validateScoreViewConfiguration({type: 'tab', options: {showAnnotations: true}} as never)).toThrow(TypeError);
    defineAllScoreViewElements();
    const view = document.createElement('score-view') as ScoreViewElement;
    view.setAttribute('type', 'tab');
    view.setAttribute('tuning', '38 45 50 55 59 64');
    document.body.append(view);
    view.score = ARPEGGIO;
    expect(view.type).toBe('tab');
    const find = () => view.querySelector('[part="score-tab-header"]') ?? view.shadowRoot?.querySelector('[part="score-tab-header"]');
    await vi.waitFor(() => expect(find()).toBeTruthy());
    const header = find();
    expect([...header!.querySelectorAll('text')].map((text) => text.textContent).slice(0, 6).join(' ')).toBe('D A D G B E');
  });
});
