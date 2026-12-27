// @vitest-environment jsdom
// The Score Analyze Elements draw one musical question each, as `type`
// chooses (DEC-113). These tests hold the reductions the displays draw from,
// what each display paints, and the Elements' source, time and live behaviour.
import {afterEach, describe, expect, it, vi} from 'vitest';
import {Duration, Pitch, Rational, ScoreBuilder, VoiceId, type Score} from '../../src/core';
import {analyzeIntervals, inspectScoreRhythm} from '../../src/analyze/core';
import {keyscape, PitchTimeline, timedPitches} from '../../src/analyze/core/display-timeline';
import {
  defineAllScoreAnalyzeElements, type ChordAnalysisElement, type IntervalAnalysisElement,
  type RhythmAnalysisElement, type ScaleAnalysisElement,
} from '../../src/analyze/element';
import {ChordTimeline, HeldHistory, setNames, spellPc, type ChordSource} from '../../src/analyze/render/chord-model';
import {createChordDisplay, fifthsFrom} from '../../src/analyze/render/chord-displays';
import {trackWindow} from '../../src/analyze/render/axis';
import {keyRegion, riemann, tonnetzPc, wheelSeat} from '../../src/analyze/render/chord-circles';
import {createIntervalDisplay, crosses, IntervalTimeline, RUNG_NAMES, sizeClass} from '../../src/analyze/render/interval-displays';
import {defaultDisplayPalette as defaultPalette} from '@webmusic/ui/stage';
import {beatsText, createRhythmDisplay, RhythmTimeline} from '../../src/analyze/render/rhythm-displays';
import {createScaleDisplay, keyDistance, scaleReference, spelledDegree} from '../../src/analyze/render/scale-displays';
import type {DisplayState} from '../../src/analyze/render/types';
import {figureAndReading, label, musical, shade} from '../../src/analyze/render/draw';
import {colorSchemeListeners} from '../../../../test/color-scheme';
import {parseBeatGroups} from '../../src/analyze/element/internal/display/settings';

defineAllScoreAnalyzeElements();
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('beat groups written as text', () => {
  it('reads one grouping per numerator, however they are spaced, in as long as the text is', () => {
    expect([null, '', ' 2 + 3 ', '2+3 2+2+3', '2\t+\n3,  2 +2+ 3;'].map(parseBeatGroups)).toEqual([undefined, undefined, [[2, 3]], [[2, 3], [2, 2, 3]], [[2, 3], [2, 2, 3]]]);
    const started = performance.now();
    expect(parseBeatGroups(`2${' '.repeat(50_000)}3`)).toEqual([[2], [3]]);
    expect(performance.now() - started).toBeLessThan(500);
  });
});

/** C, F, G7, C: one chord a quarter, then a melody over the last bar. */
function cadence(): Score {
  const builder = new ScoreBuilder();
  const part = builder.newPartId();
  builder.addPart({id: part, name: 'Piano'});
  const chords = [['C4', 'E4', 'G4'], ['F3', 'A3', 'C4'], ['G3', 'B3', 'D4', 'F4'], ['C4', 'E4', 'G4']];
  chords.forEach((pitches, at) => pitches.forEach((pitch, index) => builder.addNote(part, {
    id: builder.newNoteId(), pitch: Pitch.parse(pitch), onsetQuarters: new Rational(at), duration: Duration.quarter(), voice: VoiceId(String(index)),
  })));
  ['E5', 'G5', 'C6', 'B5'].forEach((pitch, at) => builder.addNote(part, {
    id: builder.newNoteId(), pitch: Pitch.parse(pitch), onsetQuarters: new Rational(4 + at), duration: Duration.quarter(), voice: VoiceId('melody'),
  }));
  return builder.build();
}

/** A C major cadence, then the same in F sharp major: two keys a tritone apart. */
function twoKeys(): Score {
  const builder = new ScoreBuilder();
  const part = builder.newPartId();
  builder.addPart({id: part, name: 'Piano'});
  const chords = [['C4', 'E4', 'G4'], ['F4', 'A4', 'C5'], ['G4', 'B4', 'D5'], ['C4', 'E4', 'G4'],
    ['F#4', 'A#4', 'C#5'], ['B4', 'D#5', 'F#5'], ['C#5', 'E#5', 'G#5'], ['F#4', 'A#4', 'C#5']];
  chords.forEach((pitches, at) => pitches.forEach((pitch, index) => builder.addNote(part, {
    id: builder.newNoteId(), pitch: Pitch.parse(pitch), onsetQuarters: new Rational(at), duration: Duration.quarter(), voice: VoiceId(String(index)),
  })));
  return builder.build();
}

/** A context that keeps the text painted on it. */
function recorder() {
  const texts: string[] = [];
  const context = new Proxy({} as Record<string | symbol, unknown>, {
    // Accidentals are drawn as music sets them (♯ ♭); the assertions read them back in ASCII.
    get: (target, key) => key === 'fillText' ? (text: string) => { texts.push(text.replace(/\u266F/g, '#').replace(/\u266D/g, 'b')); }
      : key === 'measureText' ? (text: string) => ({width: text.length * 6})
        : key in target ? target[key] : () => {},
    set: (target, key, value) => { target[key] = value; return true; },
  });
  const frame = {context: context as unknown as CanvasRenderingContext2D, canvas: document.createElement('canvas'), width: 480, height: 200, pixelRatio: 1, time: 0};
  return {frame, texts};
}

interface Painted {
  texts: {text: string; x: number; y: number; width: number; size: number; align: string; alphabetic: boolean}[];
  rects: {x: number; y: number; width: number; height: number; fill: string}[];
  strokes: {line: [number, number, number, number]; width: number; dash: number[]}[];
}

/** A context that keeps where each text, rectangle and straight stroke was painted. */
function surveyor(width = 480, height = 200): {frame: ReturnType<typeof recorder>['frame']; painted: Painted} {
  const painted: Painted = {texts: [], rects: [], strokes: []};
  let path: [number, number][] = [];
  let dash: number[] = [];
  const style: Record<string | symbol, unknown> = {font: '400 10px mono', textAlign: 'left', fillStyle: '', lineWidth: 1};
  const sizeNow = () => Number(/(\d+)px/.exec(String(style.font))?.[1] ?? 10);
  const measure = (text: string) => text.length * sizeNow() * 0.6;
  const calls: Record<string, (...args: never[]) => unknown> = {
    measureText: (text: string) => ({width: measure(text)}),
    fillText: (text: string, x: number, y: number) => {
      const size = sizeNow(), wide = measure(text), align = String(style.textAlign);
      painted.texts.push({text: text.replace(/\u266F/g, '#').replace(/\u266D/g, 'b'), x: align === 'center' ? x - wide / 2 : align === 'right' ? x - wide : x, y, width: wide, size, align, alphabetic: style.textBaseline === 'alphabetic'});
    },
    fillRect: (x: number, y: number, wide: number, tall: number) => { painted.rects.push({x, y, width: wide, height: tall, fill: String(style.fillStyle)}); },
    beginPath: () => { path = []; },
    moveTo: (x: number, y: number) => { path.push([x, y]); },
    lineTo: (x: number, y: number) => { path.push([x, y]); },
    setLineDash: (next: number[]) => { dash = next; },
    stroke: () => { if (path.length === 2) painted.strokes.push({line: [...path[0]!, ...path[1]!], width: Number(style.lineWidth), dash}); },
  };
  const context = new Proxy(style, {
    get: (target, key) => typeof key === 'string' && key in calls ? calls[key] : key in target ? target[key] : () => {},
    set: (target, key, value) => { target[key] = value; return true; },
  });
  return {frame: {context: context as unknown as CanvasRenderingContext2D, canvas: document.createElement('canvas'), width, height, pixelRatio: 1, time: 0}, painted};
}

function state(score: Score | undefined, quarters: number, extra: Partial<DisplayState> = {}): DisplayState {
  return {score, revision: 1, quarters, seconds: score ? score.timeMap.quartersToSeconds(Rational.from(quarters)) : 0,
    playing: false, sounding: [], soundingAt: -Infinity, now: 0, palette: defaultPalette(), ...extra};
}

function chordSource(score: Score, options: {key?: {tonic: string; mode: 'major' | 'minor'}; live?: boolean} = {}): ChordSource {
  const timeline = new ChordTimeline(score, {grouping: 'beat', key: options.key, pitchMode: 'written', spelling: 'auto'});
  return {live: Boolean(options.live), key: options.key, timeline: () => options.live ? undefined : timeline,
    held: () => ({pitches: [], pcs: []})};
}

afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('the reductions the displays draw from', () => {
  it('answers what sounds at a moment and how long each pitch class sounded in a window', () => {
    const timeline = new PitchTimeline(timedPitches(cadence()));
    expect(timeline.soundingAt(1.5).map((note) => note.name)).toEqual(['F', 'A', 'C']);
    expect(timeline.soundingAt(4).map((note) => note.name)).toEqual(['E']);
    const chroma = timeline.chroma(0, 4);
    // C sounds in the first, second and last chord: three quarters.
    expect(chroma[0]).toBe(3);
    expect(chroma[7]).toBe(3);
    expect(timeline.total()[0]).toBe(4);
  });

  it('estimates a keyscape: short windows at the bottom, the whole piece at the apex', () => {
    const rows = keyscape(new PitchTimeline(timedPitches(twoKeys())), 8, 2);
    expect(rows.map((row) => row.map((cell) => [cell.from, cell.to, `${cell.tonic} ${cell.mode}`]))).toEqual([
      [[0, 4, 'C major'], [4, 8, 'F# major']],
      [[0, 8, expect.any(String)]],
    ]);
    expect(rows[0]![0]!.score).toBeGreaterThan(0.5);
    // A silent window estimates nothing.
    expect(keyscape(new PitchTimeline([]), 8, 2)[0]![0]!.score).toBe(0);
  });

  it('reads the chord span under the playhead and the chords either side, with degrees from an explicit key', () => {
    const timeline = new ChordTimeline(cadence(), {grouping: 'beat', key: {tonic: 'C', mode: 'major'}, pitchMode: 'written', spelling: 'auto'});
    const at = timeline.at(2.5);
    expect(at.current?.chord?.symbol).toBe('G7');
    expect(at.current?.chord?.roman).toBe('V7');
    expect(timeline.before(at.index, 2).map((item) => item.chord?.symbol)).toEqual(['C', 'F']);
    expect(timeline.after(at.index, 'G7')?.chord?.symbol).toBe('C');
    // V is one fifth above the tonic and IV one below.
    expect([fifthsFrom(0, 7), fifthsFrom(0, 5), fifthsFrom(0, 0)]).toEqual([1, -1, 0]);
  });

  it('indexes melodic moves by their arrival and harmonic pairs by their overlap', () => {
    const score = cadence();
    const timeline = new IntervalTimeline(analyzeIntervals(score, {fromQuarters: 0, toQuarters: 8}).intervals);
    const arrived = timeline.arrived(5.5, 1)[0]!;
    expect([arrived.label, arrived.direction, arrived.evidence.map((note) => note.pitch)]).toEqual(['3m', 'ascending', ['E5', 'G5']]);
    expect(timeline.sounding(0.5).map((interval) => interval.label).sort()).toEqual(['3M', '3m', '5P'].sort());
  });

  it('counts intervals by size class, folds compound ones in, and finds the notes and moves in a window', () => {
    expect([0, 4, -7, 12, 16, 24].map(sizeClass)).toEqual([0, 4, 7, 12, 4, 12]);
    const timeline = new IntervalTimeline(analyzeIntervals(cadence(), {fromQuarters: 0, toQuarters: 8}).intervals);
    const total = timeline.total();
    // Each chord voice falls a fifth, rises a step and rises a fourth; the melody adds 3m and 4P up and 2m down.
    expect([total.up[5], total.down[7], total.up[2], total.up[3], total.down[1]]).toEqual([4, 3, 3, 1, 1]);
    const late = timeline.counts(4, 8);
    expect([late.up.reduce((a, b) => a + b), late.down.reduce((a, b) => a + b), late.up[3], late.up[5], late.down[1]]).toEqual([2, 1, 1, 1, 1]);
    expect(timeline.notesIn(4.5, 8).map((note) => note.pitch)).toEqual(['E5', 'G5', 'C6', 'B5']);
    expect(timeline.movesIn(5.5, 6.5).map((move) => move.label)).toEqual(['4P', '2m']);
  });

  it('follows each line of attacks and the time from each to the next, in beats', () => {
    const timeline = new RhythmTimeline(inspectScoreRhythm(cadence(), {beatUnit: 'meter', subdivision: 2}));
    expect(timeline.lanes.map((lane) => lane.split('/')[1])).toEqual(['0', '1', '2', '3', 'melody']);
    // Three chord voices and the melody each move once a beat; the fourth voice sounds once.
    expect(timeline.points).toHaveLength(12);
    expect(timeline.points.every((point) => point.ioi === 1 && point.subbeat === 0)).toBe(true);
    expect(timeline.knownBy(5)).toBe(10);
    expect(timeline.beatAt(5.5)?.beat).toBe(2);
    expect([1 / 3, 1.5, 2, 0.3, 0.125].map(beatsText)).toEqual(['1/3', '1 1/2', '2', '0.30', '1/8']);
  });

  it('cuts a rhythm inspection into bars with their beats, divisions and attacks', () => {
    const timeline = new RhythmTimeline(inspectScoreRhythm(cadence(), {beatUnit: 'meter', subdivision: 2}));
    expect(timeline.bars.map((bar) => [bar.measure, bar.start, bar.end, bar.beats.length])).toEqual([[1, 0, 4, 4], [2, 4, 8, 4]]);
    expect(timeline.bars[0]!.divisions).toEqual([0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5]);
    expect(timeline.barIndexAt(5)).toBe(1);
    expect(timeline.bars[1]!.onsets.map((onset) => onset.atQuarters)).toEqual([4, 5, 6, 7]);
  });
});

describe('what each display paints', () => {
  it('name: the chord symbol with its degree, its neighbours and its pitches', () => {
    const score = cadence();
    const {frame, texts} = recorder();
    createChordDisplay('name', chordSource(score, {key: {tonic: 'C', mode: 'major'}})).paint(frame, state(score, 2.5));
    // The symbol is set in parts, as a lead sheet sets it: the root, then the quality smaller and raised.
    expect(texts).toEqual(expect.arrayContaining(['G', '7', 'V7', 'F', 'C', 'G3', 'B3', 'D4', 'F4']));
  });

  it('name: a rest is a dash and live mode names the notes held', () => {
    const {frame, texts} = recorder();
    const live: ChordSource = {live: true, timeline: () => undefined,
      held: () => ({chord: {symbol: 'Am', root: 'A', bass: 'C', quality: 'minor', family: 'triad', inversion: 1}, pitches: ['C4', 'E4', 'A4'], pcs: [0, 4, 9], root: 9})};
    createChordDisplay('name', live).paint(frame, state(undefined, 0));
    expect(texts).toEqual(expect.arrayContaining(['A', 'm', '/C', 'C4', 'E4', 'A4']));
    const rest = recorder();
    createChordDisplay('name', {live: true, timeline: () => undefined, held: () => ({pitches: [], pcs: []})}).paint(rest.frame, state(undefined, 0));
    expect(rest.texts).toContain('—');
  });

  it('name: one chord stands either side, and neither lands on another (DEC-182)', () => {
    const score = cadence();
    const {frame, painted} = surveyor(600, 200);
    // C, F, then G7 now: the two before it must not share the left edge.
    createChordDisplay('name', chordSource(score)).paint(frame, state(score, 2.5));
    const left = painted.texts.filter((text) => text.x + text.width < 150 && text.y < 150);
    expect(left.map((text) => text.text)).toEqual(['F']);
    const right = painted.texts.filter((text) => text.x > 450 && text.y < 150);
    expect(right.map((text) => text.text)).toEqual(['C']);
  });

  it('track: blocks for the chords in view with their degrees, barlines and a seekable axis', () => {
    const score = cadence();
    const {frame, texts} = recorder();
    const display = createChordDisplay('track', chordSource(score, {key: {tonic: 'C', mode: 'major'}}));
    display.paint(frame, state(score, 1));
    expect(texts).toEqual(expect.arrayContaining(['C', 'I', 'F', 'IV', 'G', '7', 'V7']));
    expect(display.seeks).toBe(true);
    // The playhead stands a third of the way in: a point there is the playhead itself.
    // The window narrows with the frame: about 44 pixels a quarter.
    const {from, to, span} = trackWindow(1, frame.width);
    expect([span, trackWindow(1, 200).span, trackWindow(1, 2000).span, trackWindow(1).span]).toEqual([11, 6, 20, 16]);
    expect(display.hit!(frame.width / 3, 10, frame, state(score, 1))).toBeCloseTo(1);
    expect(display.hit!(frame.width, 10, frame, state(score, 1))).toBeCloseTo(to);
    expect(from).toBeLessThan(1);
  });

  it('wheel: seats each chord by its root and family, shades the key and reads the chord beside it', () => {
    const chord = (symbol: string, root: string, quality: string) => ({symbol, root, bass: root, quality, family: 'triad', inversion: 0}) as never;
    expect(wheelSeat(chord('C', 'C', 'major'))).toEqual({position: 0, ring: 'major', exact: true});
    expect(wheelSeat(chord('G7', 'G', 'dominant-seventh'))).toEqual({position: 1, ring: 'major', exact: true});
    // A minor sits inside C, its relative major; B diminished leans to B minor, inside D.
    expect(wheelSeat(chord('Am', 'A', 'minor'))).toEqual({position: 0, ring: 'minor', exact: true});
    expect(wheelSeat(chord('Bdim', 'B', 'diminished'))).toEqual({position: 2, ring: 'minor', exact: false});
    // E major and C sharp minor share one region: A, E and B with their relative minors.
    expect(keyRegion({tonic: 'E', mode: 'major'})).toEqual([3, 4, 5]);
    expect(keyRegion({tonic: 'C#', mode: 'minor'})).toEqual([3, 4, 5]);
    const score = cadence();
    const {frame, texts} = recorder();
    const display = createChordDisplay('wheel', chordSource(score, {key: {tonic: 'C', mode: 'major'}}));
    display.paint(frame, state(score, 2.5));
    expect(texts).toEqual(expect.arrayContaining(['C', 'G', 'F#', 'Am', 'Dm', '7', 'V7', 'C MAJOR']));
    expect(display.describe(state(score, 2.5))).toBe('G7 dominant seventh, V7');
  });

  it('tonnetz: triads as triangles on a lattice of fifths and thirds, a two-note move named', () => {
    expect([tonnetzPc(0, 1, 0), tonnetzPc(0, 0, 1), tonnetzPc(0, 1, -1), tonnetzPc(4, 0, 0)]).toEqual([7, 4, 3, 4]);
    const named = (symbol: string, root: string, quality: string) => ({chord: {symbol, root, bass: root, quality, family: 'triad', inversion: 0}, pitches: [], pcs: []}) as never;
    expect(riemann(named('C', 'C', 'major'), named('Am', 'A', 'minor'))).toBe('R');
    expect(riemann(named('C', 'C', 'major'), named('Cm', 'C', 'minor'))).toBe('P');
    expect(riemann(named('C', 'C', 'major'), named('Em', 'E', 'minor'))).toBe('L');
    expect(riemann(named('Em', 'E', 'minor'), named('C', 'C', 'major'))).toBe('L');
    expect(riemann(named('C', 'C', 'major'), named('G', 'G', 'major'))).toBeUndefined();
    // The lattice spells as the key does, and an unnamed set names each class once.
    expect([spellPc(8, {tonic: 'E', mode: 'major'}), spellPc(8, {tonic: 'Eb', mode: 'major'}), spellPc(1, {tonic: 'D', mode: 'minor'}), spellPc(8, undefined)]).toEqual(['G#', 'Ab', 'Db', 'Ab']);
    expect(setNames({pitches: ['G#3', 'B3', 'G#4'], pcs: [8, 11]})).toBe('G# B');
    const score = cadence();
    const {frame, texts} = recorder();
    const display = createChordDisplay('tonnetz', chordSource(score, {key: {tonic: 'C', mode: 'major'}}));
    display.paint(frame, state(score, 3.5));
    expect(texts).toEqual(expect.arrayContaining(['C', 'E', 'G', 'I', 'C MAJOR']));
    expect(display.describe(state(score, 3.5))).toBe('C major, I');
  });

  it('chroma: twelve bands from the tonic, the scale marked by degree', () => {
    const score = cadence();
    const {frame, texts} = recorder();
    const timeline = new PitchTimeline(timedPitches(score));
    createScaleDisplay('chroma', {timeline: () => timeline, reference: () => scaleReference('G', 'major')}).paint(frame, state(score, 2.5));
    expect(texts.slice(0, 3)).toEqual(['G', '1', 'Ab']);
    expect(texts).toEqual(expect.arrayContaining(['F#', '7', 'C', '4']));
    const plain = recorder();
    createScaleDisplay('chroma', {timeline: () => timeline, reference: () => undefined}).paint(plain.frame, state(score, 2.5));
    // No tonic: the classes from C and no degrees, as no key is inferred.
    expect(plain.texts).toEqual(['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B']);
  });

  it('necklace: twelve beads from the tonic, the scale as a shape and the sounding notes by spelled degree', () => {
    const reference = scaleReference('E', 'major');
    expect([spelledDegree('G', reference), spelledDegree('G#', reference), spelledDegree('A#', reference), spelledDegree('F##', reference)]).toEqual(['b3', '3', '#4', '#2']);
    const score = cadence();
    const {frame, texts} = recorder();
    const timeline = new PitchTimeline(timedPitches(score));
    const display = createScaleDisplay('necklace', {timeline: () => timeline, reference: () => scaleReference('G', 'major')});
    display.paint(frame, state(score, 2.5));
    // G7 in G major: the tonic, its third and fifth, and the seventh a step below the tonic, F natural.
    expect(texts).toEqual(expect.arrayContaining(['G', 'F#', 'F', '1', '7', '1 3 5 b7', 'G MAJOR']));
    expect(display.describe(state(score, 2.5))).toBe('G 1, B 3, D 5, F b7');
  });

  it('keyscape: shades each window by its key, names the key here and overall, and seeks', () => {
    expect([keyDistance({pc: 4, mode: 'major'}, {pc: 1, mode: 'minor'}), keyDistance({pc: 0, mode: 'major'}, {pc: 7, mode: 'major'}),
      keyDistance({pc: 0, mode: 'major'}, {pc: 6, mode: 'major'})]).toEqual([0, 1, 6]);
    const score = twoKeys();
    const {frame, texts} = recorder();
    const timeline = new PitchTimeline(timedPitches(score));
    const display = createScaleDisplay('keyscape', {timeline: () => timeline, reference: () => undefined});
    display.paint(frame, state(score, 6));
    expect(texts).toEqual(expect.arrayContaining(['HERE', 'F# major', 'WHOLE']));
    expect(display.describe(state(score, 6))).toMatch(/^here F# major, whole piece \S+ (major|minor)$/);
    expect(display.seeks).toBe(true);
    // The triangle spans the frame, its readings in the empty corners: its middle is the middle of the piece.
    expect(display.hit!(frame.width / 2, 10, frame, state(score, 6))).toBeCloseTo(4);
    expect(display.hit!(frame.width, 10, frame, state(score, 6))).toBeCloseTo(8);
  });

  it('keyscape: names no key where nothing with a pitch sounds', () => {
    // A chord at either end of 16 quarters of rest; and the same score heard as drums, which have no pitches.
    const builder = new ScoreBuilder();
    const part = builder.newPartId();
    builder.addPart({id: part, name: 'Piano'});
    for (const at of [0, 16]) for (const pitch of ['C4', 'E4', 'G4']) builder.addNote(part, {
      id: builder.newNoteId(), pitch: Pitch.parse(pitch), onsetQuarters: new Rational(at), duration: Duration.quarter(), voice: VoiceId('1'),
    });
    const score = builder.build();
    for (const [notes, said] of [[timedPitches(score), 'here —, whole piece C major'], [[], 'here —, whole piece —']] as const) {
      const {frame, texts} = recorder();
      const timeline = new PitchTimeline(notes);
      const display = createScaleDisplay('keyscape', {timeline: () => timeline, reference: () => undefined});
      display.paint(frame, state(score, 8.5));
      expect(display.describe(state(score, 8.5))).toBe(said);
      expect(texts.filter((text) => text === '—')).toHaveLength(notes.length ? 1 : 2);
    }
  });

  it('keyscape: the playhead stays in the triangle, clear of the readings in its corners (DEC-182)', () => {
    const score = twoKeys();
    const timeline = new PitchTimeline(timedPitches(score));
    for (const quarters of [0, 0.5, 2, 4, 7.5, 8]) {
      const {frame, painted} = surveyor(600, 240);
      createScaleDisplay('keyscape', {timeline: () => timeline, reference: () => undefined}).paint(frame, state(score, quarters));
      const ink = defaultPalette().playhead;
      const marks = painted.rects.filter((rect) => rect.fill === `rgb(${ink.join(', ')})`);
      expect(marks).toHaveLength(2);
      for (const mark of marks) {
        expect(mark.x).toBeGreaterThanOrEqual(0);
        expect(mark.x + mark.width).toBeLessThanOrEqual(600);
        for (const text of painted.texts) {
          const apart = mark.x >= text.x + text.width || text.x >= mark.x + mark.width || mark.y >= text.y + text.size / 2 || mark.y + mark.height <= text.y - text.size / 2;
          expect(apart, `${text.text} at ${quarters}`).toBe(true);
        }
      }
    }
  });

  it('clock: the latest melodic move titled with its direction, and the twelve classes round it', () => {
    const score = cadence();
    const {frame, texts} = recorder();
    const timeline = new IntervalTimeline(analyzeIntervals(score, {fromQuarters: 0, toQuarters: 8}).intervals);
    const display = createIntervalDisplay('clock', {kind: 'melodic', timeline: () => timeline});
    display.paint(frame, state(score, 6.2));
    expect(texts).toEqual(expect.arrayContaining(['C', 'G', '4P ↑', 'G5 → C6', '5 SEMITONES']));
    expect(display.describe(state(score, 6.2))).toBe('4P, ascending, 5 semitones');
  });

  it('ladder: rungs from unison to octave, the interval now named beside them', () => {
    const score = cadence();
    const {frame, texts} = recorder();
    const timeline = new IntervalTimeline(analyzeIntervals(score, {fromQuarters: 0, toQuarters: 8}).intervals);
    const display = createIntervalDisplay('ladder', {kind: 'melodic', timeline: () => timeline});
    display.paint(frame, state(score, 6.2));
    expect(texts).toEqual(expect.arrayContaining([...RUNG_NAMES, '4P ↑', 'G5 → C6']));
    expect(display.describe(state(score, 6.2))).toBe('4P ↑, 4 in the piece');
  });

  it('contour: the voices along a timeline, each move labelled, the one just made named, and seeks', () => {
    const score = cadence();
    const {frame, texts} = recorder();
    const timeline = new IntervalTimeline(analyzeIntervals(score, {fromQuarters: 0, toQuarters: 8}).intervals);
    const display = createIntervalDisplay('contour', {kind: 'both', timeline: () => timeline});
    display.paint(frame, state(score, 6.2));
    expect(texts).toEqual(expect.arrayContaining(['3m', '4P', '2m']));
    expect(display.seeks).toBe(true);
    expect(display.describe(state(score, 6.2))).toBe('4P, ascending, 5 semitones');
    expect(display.hit!(frame.width / 3, 10, frame, state(score, 6.2))).toBeCloseTo(6.2);
  });

  it('contour: names the move just made, and no other name lands on a line or a name (DEC-182)', () => {
    const score = cadence();
    const timeline = new IntervalTimeline(analyzeIntervals(score, {fromQuarters: 0, toQuarters: 8}).intervals);
    const {frame, painted} = surveyor(900, 200);
    createIntervalDisplay('contour', {timeline: () => timeline, kind: 'both'}).paint(frame, state(score, 5));
    const names = painted.texts.filter((text) => /^\d+[A-Za-z]+$/.test(text.text));
    expect(names.length).toBeGreaterThan(1);
    const solid = painted.strokes.filter((stroke) => stroke.dash.length === 0);
    const boxes = names.map((text) => ({x: text.x, y: text.y - text.size / 2, width: text.width, height: text.size, size: text.size}));
    // The move just made is set larger and is named whatever it stands on.
    expect(boxes.filter((box) => box.size === 12)).toHaveLength(1);
    for (const box of boxes) {
      if (box.size !== 12) expect(solid.some((stroke) => crosses({x: box.x + 1, y: box.y + 1, width: box.width - 2, height: box.height - 2}, stroke.line))).toBe(false);
      for (const other of boxes) {
        if (other !== box) expect(box.x < other.x + other.width && other.x < box.x + box.width && box.y < other.y + other.height && other.y < box.y + box.height).toBe(false);
      }
    }
    expect(crosses({x: 10, y: 10, width: 10, height: 10}, [0, 0, 30, 30])).toBe(true);
    expect(crosses({x: 10, y: 10, width: 10, height: 10}, [0, 25, 40, 25])).toBe(false);
    expect(crosses({x: 10, y: 10, width: 10, height: 10}, [15, 0, 15, 8])).toBe(false);
    expect(crosses({x: 10, y: 10, width: 10, height: 10}, [0, 15, 5, 15])).toBe(false);
  });

  it('every timeline carries one playhead: a hairline with a square at its top (DEC-182)', () => {
    const score = cadence();
    const intervals = new IntervalTimeline(analyzeIntervals(score, {fromQuarters: 0, toQuarters: 8}).intervals);
    const rhythm = new RhythmTimeline(inspectScoreRhythm(score, {beatUnit: 'meter', subdivision: 2}));
    const displays = [
      createChordDisplay('track', chordSource(score)),
      createIntervalDisplay('contour', {timeline: () => intervals, kind: 'melodic'}),
      createRhythmDisplay('grid', {timeline: () => rhythm}),
    ];
    const ink = `rgb(${defaultPalette().playhead.join(', ')})`;
    for (const display of displays) {
      const {frame, painted} = surveyor();
      display.paint(frame, state(score, 1.5));
      const marks = painted.rects.filter((rect) => rect.fill === ink);
      expect(marks.map((mark) => [mark.width, mark.height]), display.label).toEqual([[1, 200], [5, 5]]);
      // The grid behind it is dots, never a solid rule from top to bottom.
      expect(painted.strokes.filter((stroke) => stroke.dash.length === 0 && Math.abs(stroke.line[3] - stroke.line[1]) > 150)).toEqual([]);
    }
  });

  describe('in a frame lower than its type asks for', () => {
    const score = cadence();
    const pitches = new PitchTimeline(timedPitches(score));
    const intervals = new IntervalTimeline(analyzeIntervals(score, {fromQuarters: 0, toQuarters: 8}).intervals);
    const rhythm = new RhythmTimeline(inspectScoreRhythm(score, {beatUnit: 'meter', subdivision: 2}));
    const key = {tonic: 'C', mode: 'major'} as const;
    const displays = [
      ...(['name', 'track', 'wheel', 'tonnetz'] as const).map((type) => createChordDisplay(type, chordSource(score, {key}))),
      ...(['clock', 'ladder', 'contour'] as const).map((type) => createIntervalDisplay(type, {timeline: () => intervals, kind: 'both'})),
      ...(['chroma', 'necklace', 'keyscape'] as const).map((type) => createScaleDisplay(type, {timeline: () => pitches, reference: () => scaleReference('C', 'major')})),
      ...(['necklace', 'grid', 'radar'] as const).map((type) => createRhythmDisplay(type, {timeline: () => rhythm})),
    ];
    // The stage of a tag 48 to 220 pixels high, inside its border and padding.
    it.each(displays.map((display) => [display.label, display] as const))('%s: every word is whole and stands clear of the others', (_label, display) => {
      for (const width of [320, 480, 900]) for (const height of [30, 38, 46, 54, 62, 78, 102, 126, 160, 200]) for (const quarters of [0.5, 2.5, 5.2, 6.5]) {
        const {frame, painted} = surveyor(width, height);
        display.paint(frame, state(score, quarters));
        const boxes = painted.texts.map((text) => ({...text, top: text.y - text.size * (text.alphabetic ? 0.7 : 0.4), bottom: text.y + text.size * (text.alphabetic ? 0 : 0.4)}));
        const where = `${width} × ${height} at ${quarters}`;
        for (const box of boxes) {
          expect(box.top, `${box.text} in ${where}`).toBeGreaterThanOrEqual(-1);
          expect(box.bottom, `${box.text} in ${where}`).toBeLessThanOrEqual(height + 1);
          for (const other of boxes) {
            if (other === box) break;
            const apart = box.x >= other.x + other.width - 1 || other.x >= box.x + box.width - 1 || box.top >= other.bottom - 1 || other.top >= box.bottom - 1;
            expect(apart, `${other.text} and ${box.text} in ${where}`).toBe(true);
          }
        }
        // The reading itself never gives way.
        if (display.describe(state(score, quarters))) expect(painted.texts.length, where).toBeGreaterThan(0);
      }
    });
  });

  it('necklace: the bar and beat under the playhead and its meter', () => {
    const score = cadence();
    const {frame, texts} = recorder();
    const timeline = new RhythmTimeline(inspectScoreRhythm(score, {beatUnit: 'meter', subdivision: 2}));
    const display = createRhythmDisplay('necklace', {timeline: () => timeline});
    display.paint(frame, state(score, 5.5));
    expect(texts).toEqual(['2 · 2', '4/4']);
    expect(display.describe(state(score, 5.5))).toBe('bar 2, 4 attacks, 4 beats');
  });

  it('grid: the bar under the playhead in columns of beats, a row for each line, and seeks', () => {
    const score = cadence();
    const {frame, texts} = recorder();
    const timeline = new RhythmTimeline(inspectScoreRhythm(score, {beatUnit: 'meter', subdivision: 2}));
    const display = createRhythmDisplay('grid', {timeline: () => timeline});
    display.paint(frame, state(score, 5.5));
    expect(texts).toEqual(expect.arrayContaining(['2', '3', '4', 'v0', 'v3', 'mel']));
    expect(display.describe(state(score, 5.5))).toBe('bar 2, beat 2, 5 lines');
    expect(display.seeks).toBe(true);
    const left = Math.min(40, Math.max(28, frame.width * 0.08));
    expect(display.hit!(left, 10, frame, state(score, 5.5))).toBeCloseTo(4);
    expect(display.hit!(frame.width, 10, frame, state(score, 5.5))).toBeCloseTo(8);
    expect(display.hit!(left / 2, 10, frame, state(score, 5.5))).toBeUndefined();
  });

  it('radar: each attack by its place in the beat and the time to the next, the latest named', () => {
    const score = cadence();
    const {frame, texts} = recorder();
    const timeline = new RhythmTimeline(inspectScoreRhythm(score, {beatUnit: 'meter', subdivision: 2}));
    const display = createRhythmDisplay('radar', {timeline: () => timeline});
    display.paint(frame, state(score, 5.5));
    expect(texts).toEqual(expect.arrayContaining(['1/4', '1', '4', '1 beat', 'AT BEAT + 0']));
    expect(display.describe(state(score, 5.5))).toBe('latest attack at beat + 0, next after 1 beat');
  });

  it('shades a neutral at 8% in either theme, and a hue more so it reads as one (DEC-182)', () => {
    expect(shade(defaultPalette('mono'))).toBe('rgba(17, 17, 17, 0.080)');
    expect(shade(defaultPalette('color'))).toBe('rgba(17, 17, 17, 0.080)');
    expect(shade(defaultPalette('color'), [40, 120, 200])).toBe('rgba(40, 120, 200, 0.200)');
  });

  it('sets accidentals as music does, and leaves out text that will not fit rather than squeeze it', () => {
    expect([musical('F#m7/C#'), musical('Bb major'), musical('b3 #4'), musical('E5 → G5')]).toEqual(['F\u266Fm7/C\u266F', 'B\u266D major', '\u266D3 \u266F4', 'E5 → G5']);
    const {frame} = recorder();
    expect(label(frame.context, 'C#m7', 0, 0, [0, 0, 0], 12, defaultPalette(), {maxWidth: 100})).toBeGreaterThan(0);
    // At the least size the text is 4 × 6 px wide in the recorder: in 10 px it is left out.
    expect(label(frame.context, 'C#m7', 0, 0, [0, 0, 0], 12, defaultPalette(), {maxWidth: 10})).toBe(0);
  });

  it('stands a figure beside its reading where there is room, and the reading above it where there is not', () => {
    const wide = figureAndReading(480, 200);
    expect([wide.side, wide.figure.width, wide.reading.x > wide.figure.x + wide.figure.width]).toEqual([true, 196, true]);
    const narrow = figureAndReading(260, 200);
    expect([narrow.side, narrow.reading.height, narrow.figure.y >= narrow.reading.height]).toEqual([false, 24, true]);
    expect(narrow.figure.x + narrow.figure.width / 2).toBeCloseTo(130);
  });

  it('live history keeps each new chord once, nearest last', () => {
    const history = new HeldHistory();
    const named = (symbol: string) => ({chord: {symbol, root: symbol, bass: symbol, quality: 'major' as const, family: 'triad' as const, inversion: 0 as const}, pitches: [], pcs: []});
    for (const symbol of ['C', 'C', 'F', 'G']) history.push(named(symbol), 0);
    expect(history.before('G', 3).map((item) => item.reading.chord?.symbol)).toEqual(['C', 'F']);
  });
});

/** A followed player: its score, its snapshot and its events. */
function owner(score: Score = cadence()) {
  const snapshot = {nominalSeconds: 0, rate: 1, playing: false, activeNotes: [] as {midi: number}[]};
  const element = Object.assign(document.createElement('div'), {resolvedScore: score, getPlaybackSnapshot: () => snapshot, seek: vi.fn()});
  element.id = 'performance';
  document.body.append(element);
  return {element, snapshot};
}

const stage = (host: Element) => host.shadowRoot!.querySelector('[part~="canvas-stage-root"]')!;
const frameOf = (host: Element) => host.shadowRoot!.querySelector<HTMLElement>('[part~="frame"]')!;

describe('the Elements', () => {
  it('each draws its default type in one frame and switches type in place', async () => {
    const cases: [string, string, string][] = [['score-chord', 'name', 'tonnetz'], ['score-scale', 'chroma', 'keyscape'],
      ['score-interval', 'clock', 'contour'], ['score-rhythm', 'necklace', 'radar']];
    for (const [tag, first, other] of cases) {
      const host = document.createElement(tag) as ChordAnalysisElement;
      document.body.append(host);
      expect(host.type).toBe(first);
      expect(frameOf(host).dataset.type).toBe(first);
      expect(frameOf(host).getAttribute('part')).toBe(`frame ${tag}-frame`);
      expect(host.shadowRoot!.querySelectorAll('canvas')).toHaveLength(1);
      host.type = other;
      expect(frameOf(host).dataset.type).toBe(other);
      expect(host.shadowRoot!.querySelectorAll('canvas')).toHaveLength(1);
    }
  });

  it("sizes its frame as Audio's Analyze Elements do: the display's aspect between its floor and the size cap, a fixed height or a width (DEC-168)", () => {
    const host = document.createElement('score-chord') as ChordAnalysisElement;
    document.body.append(host);
    const frame = frameOf(host);
    expect((customElements.get('score-chord') as unknown as {hostFit: {least: number}}).hostFit.least).toBe(32);
    expect(frame.style.getPropertyValue('--wui-display-aspect')).toBe('2.6');
    expect(frame.style.getPropertyValue('--wui-display-max-height')).toBe('var(--wm-surface-md, 144px)');
    expect(frame.style.getPropertyValue('--wui-display-min-height')).toBe('120px');
    host.size = 'lg';
    expect(host.getAttribute('size')).toBe('lg');
    expect(frame.style.getPropertyValue('--wui-display-max-height')).toBe('var(--wm-surface-lg, 216px)');
    host.setAttribute('size', 'huge');
    expect(host.size).toBe('md');
    host.height = 80;
    expect(frame.style.getPropertyValue('--wui-display-height')).toBe('80px');
    expect(frame.style.getPropertyValue('--wui-display-max-height')).toBe('80px');
    expect(frame.style.getPropertyValue('--wui-display-min-height')).toBe('0px');
    host.width = '240';
    expect(host.style.width).toBe('240px');
    host.width = undefined;
    expect(host.style.width).toBe('');
    host.type = 'wheel';
    host.height = undefined;
    expect(frame.style.getPropertyValue('--wui-display-height')).toBe('');
    expect(frameOf(host).style.getPropertyValue('--wui-display-aspect')).not.toBe('2.6');
  });

  it('draws an idle canvas again when a colour it is drawn with changes, only while it is in the page', () => {
    const {frame: {context}} = recorder(), schemes = colorSchemeListeners();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context);
    vi.useFakeTimers({toFake: ['requestAnimationFrame', 'cancelAnimationFrame']});
    for (const tag of ['score-chord', 'score-scale', 'score-interval', 'score-rhythm']) {
      const host = document.createElement(tag) as ScaleAnalysisElement;
      for (const time of ['first', 'again']) {
        document.body.append(host);
        const probe = host.shadowRoot!.querySelector(`[part="${tag}-palette"]`)!, cleared = context.clearRect = vi.fn();
        // Light and dark change every colour at once, and one drawing shows them all.
        for (const _ of ['color', 'outline-color']) probe.dispatchEvent(new Event('transitionrun', {bubbles: true}));
        vi.advanceTimersToNextFrame();
        expect([tag, time, cleared.mock.calls.length]).toEqual([tag, time, 1]);
        // The page keeps whatever listens to the system's scheme.
        expect([tag, time, schemes.size]).toEqual([tag, time, 1]);
        host.remove();
        expect([tag, time, schemes.size]).toEqual([tag, time, 0]);
      }
    }
  });

  it('says a score that does not load as webscore:error (DEC-168)', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('offline'); }));
    const host = document.createElement('score-scale') as ScaleAnalysisElement;
    const errors: {operation: string; error: Error}[] = [];
    document.body.addEventListener('webscore:error', (event) => errors.push((event as CustomEvent).detail));
    host.setAttribute('src', '/missing.mid');
    document.body.append(host);
    await vi.waitFor(() => expect(errors).toHaveLength(1));
    expect(errors[0]!.operation).toBe('score-scale');
    expect(errors[0]!.error).toBeInstanceOf(Error);
    expect(errors[0]!.error.message).toBe('Could not load /missing.mid: offline');
    vi.unstubAllGlobals();
  });

  it('falls back to the default type and says so once', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const host = document.createElement('score-rhythm') as RhythmAnalysisElement;
    host.setAttribute('type', 'pizza-oven');
    document.body.append(host);
    host.setAttribute('theme', 'color');
    host.removeAttribute('type');
    host.setAttribute('type', 'pizza-oven');
    expect(host.type).toBe('necklace');
    expect(warn.mock.calls.filter(([message]) => String(message).includes('pizza-oven'))).toHaveLength(1);
  });

  it('names the meter that needs beat groups in every tool on the page that has it', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const builder = new ScoreBuilder().addMeter({atQuarters: Rational.ZERO, timeSignature: {numerator: 5, denominator: 8}, measureNumber: 1});
    const part = builder.newPartId();
    builder.addPart({id: part, name: 'Piano'});
    builder.addNote(part, {id: builder.newNoteId(), pitch: Pitch.parse('C4'), onsetQuarters: Rational.ZERO, duration: Duration.quarter(), voice: VoiceId('one')});
    const irregular = builder.build();
    for (const tag of ['score-chord', 'score-rhythm'] as const) {
      const host = document.createElement(tag) as ChordAnalysisElement | RhythmAnalysisElement;
      document.body.append(host);
      host.score = irregular;
    }
    await flush();
    const told = warn.mock.calls.map(([message]) => String(message)).filter(message => message.includes('5/8'));
    expect(told.map(message => message.slice(0, message.indexOf('>') + 1)).sort()).toEqual(['<score-chord>', '<score-rhythm>']);
  });

  it('says a mode and a grouping it does not know once, and reads their defaults', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const host = document.createElement('score-chord') as ChordAnalysisElement;
    host.setAttribute('mode', 'lvie');
    host.setAttribute('grouping', 'together');
    document.body.append(host);
    expect([host.mode, host.grouping, host.mode, host.grouping]).toEqual(['score', 'beat', 'score', 'beat']);
    const told = (word: string) => warn.mock.calls.filter(([message]) => String(message).includes(word)).length;
    expect([told('lvie'), told('together')]).toEqual([1, 1]);
    host.setAttribute('mode', 'live');
    host.setAttribute('grouping', 'simultaneous');
    expect([host.mode, host.grouping]).toEqual(['live', 'simultaneous']);
  });

  it('waits for a score, then reads the one it is given', async () => {
    const host = document.createElement('score-chord') as ChordAnalysisElement;
    host.setAttribute('key', 'C major');
    document.body.append(host);
    expect(stage(host).getAttribute('aria-label')).toBe('Chord name');
    host.score = cadence();
    await flush();
    expect(host.chord).toBe('C');
    expect(stage(host).getAttribute('aria-label')).toBe('Chord name: C major, I');
  });

  it('follows the player it is given: its score, its cursor and a seek on the track', async () => {
    const {element, snapshot} = owner();
    const host = document.createElement('score-chord') as ChordAnalysisElement;
    host.setAttribute('input', '#performance');
    host.setAttribute('type', 'track');
    document.body.append(host);
    await flush();
    expect(host.chord).toBe('C');
    // 120 bpm: 1.2 s is 2.4 quarters, inside the G7.
    snapshot.nominalSeconds = 1.2;
    element.dispatchEvent(new CustomEvent('webscore:timeupdate', {detail: snapshot}));
    expect(host.chord).toBe('G7');
    const slider = host.shadowRoot!.querySelector<HTMLElement>('[role="slider"]')!;
    expect(slider.getAttribute('aria-valuenow')).toBe('1.2');
    expect(slider.getAttribute('aria-valuetext')).toBe('G7 dominant seventh');
    const seeks = vi.fn();
    host.addEventListener('webscore:seek', seeks);
    slider.dispatchEvent(new KeyboardEvent('keydown', {key: 'ArrowRight', bubbles: true}));
    // One beat on: at 120 bpm half a second.
    expect((seeks.mock.calls[0]![0] as CustomEvent).detail).toEqual({quarters: 3.4, seconds: 1.7});
    expect(element.seek).toHaveBeenCalledWith(1.7);
    // A second key before the player answers steps on from where the first sent it.
    slider.dispatchEvent(new KeyboardEvent('keydown', {key: 'ArrowRight', bubbles: true}));
    expect((seeks.mock.calls[1]![0] as CustomEvent).detail).toEqual({quarters: 4.4, seconds: 2.2});
    expect(element.seek).toHaveBeenLastCalledWith(2.2);
  });

  it('following a score, announces each chord under the cursor once, as it changes', async () => {
    const {element, snapshot} = owner();
    const host = document.createElement('score-chord') as ChordAnalysisElement;
    host.setAttribute('input', '#performance');
    const changes = vi.fn();
    host.addEventListener('webscore:chordchange', changes);
    document.body.append(host);
    await flush();
    element.dispatchEvent(new CustomEvent('webscore:timeupdate', {detail: snapshot}));
    element.dispatchEvent(new CustomEvent('webscore:timeupdate', {detail: snapshot}));
    // 120 bpm: 1.2 s is 2.4 quarters, inside the G7.
    snapshot.nominalSeconds = 1.2;
    element.dispatchEvent(new CustomEvent('webscore:timeupdate', {detail: snapshot}));
    expect(changes.mock.calls.map(([event]) => (event as CustomEvent<{chord?: string}>).detail.chord)).toEqual(['C', 'G7']);
  });

  it('in live mode names the notes held, announces a steady chord and clears when the player stops', async () => {
    const {element} = owner();
    const host = document.createElement('score-chord') as ChordAnalysisElement;
    host.setAttribute('mode', 'live');
    host.setAttribute('input', '#performance');
    host.setAttribute('stability-ms', '0');
    document.body.append(host);
    await flush();
    const changes = vi.fn();
    host.addEventListener('webscore:chordchange', changes);
    for (const midi of [57, 60, 64]) element.dispatchEvent(new CustomEvent('webscore:noteon', {detail: {midi}}));
    expect(host.chord).toBe('Am');
    expect(changes.mock.calls.map(([event]) => (event as CustomEvent).detail)).toEqual([{chord: 'Am', midis: [57, 60, 64]}]);
    element.dispatchEvent(new CustomEvent('webscore:stop'));
    await flush();
    expect(host.chord).toBeUndefined();
    // Live mode reads no score, whatever the player holds.
    expect(stage(host).getAttribute('aria-label')).toBe('Chord name: no notes');
  });

  it('reads the musical attributes of each tool', async () => {
    const score = cadence();
    const scale = document.createElement('score-scale') as ScaleAnalysisElement;
    scale.setAttribute('tonic', 'F');
    scale.score = score;
    document.body.append(scale);
    await flush();
    expect(stage(scale).getAttribute('aria-label')).toBe('Pitch-class meter: sounding C E G');
    const interval = document.createElement('score-interval') as IntervalAnalysisElement;
    interval.setAttribute('kind', 'harmonic');
    interval.score = score;
    document.body.append(interval);
    await flush();
    expect(interval.kind).toBe('harmonic');
    expect(stage(interval).getAttribute('aria-label')).toMatch(/^Interval clock: \d[MmP]/);
    const rhythm = document.createElement('score-rhythm') as RhythmAnalysisElement;
    rhythm.setAttribute('subdivision', '4');
    rhythm.score = score;
    document.body.append(rhythm);
    await flush();
    expect(stage(rhythm).getAttribute('aria-label')).toBe('Rhythm necklace: bar 1, 13 attacks, 4 beats');
  });
});
