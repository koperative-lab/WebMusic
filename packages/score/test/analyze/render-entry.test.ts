// @vitest-environment jsdom
// Score's Analyze displays are an entry of their own (DEC-165), as Audio's
// meter painters are: a page makes a source from options, a display of a type,
// and paints it with no element. Small deterministic fixture only — demos use
// Arabesque No. 1.
import {describe, expect, it, vi} from 'vitest';
import {defaultDisplayPalette} from '@webmusic/ui/stage';
import {Duration, Pitch, Rational, ScoreBuilder, VoiceId, type Score} from '../../src/core';
import * as render from '../../src/analyze/render';
import * as analyze from '../../src/analyze';
import * as analyzeElement from '../../src/analyze/element';

function triads(): Score {
  const builder = new ScoreBuilder();
  const part = builder.newPartId();
  builder.addPart({id: part, name: 'Piano'});
  [['C4', 'E4', 'G4'], ['F4', 'A4', 'C5'], ['G4', 'B4', 'D5'], ['C4', 'E4', 'G4']].forEach((pitches, at) => pitches.forEach((pitch, index) =>
    builder.addNote(part, {id: builder.newNoteId(), pitch: Pitch.parse(pitch), onsetQuarters: new Rational(at), duration: Duration.quarter(), voice: VoiceId(String(index))})));
  return builder.build();
}

function frame() {
  const texts: string[] = [];
  const context = new Proxy({} as Record<string | symbol, unknown>, {
    get: (target, key) => key === 'fillText' ? (text: string) => { texts.push(text); }
      : key === 'measureText' ? (text: string) => ({width: text.length * 6})
        : key in target ? target[key] : () => {},
    set: (target, key, value) => { target[key] = value; return true; },
  });
  return {texts, frame: {context: context as unknown as CanvasRenderingContext2D, canvas: document.createElement('canvas'), width: 480, height: 200, pixelRatio: 1, time: 0}};
}

function state(score: Score | undefined, revision: number, extra: Partial<render.ScoreAnalysisDisplayState> = {}): render.ScoreAnalysisDisplayState {
  return {score, revision, quarters: 0.5, seconds: 0.25, playing: false, sounding: [], soundingAt: -Infinity, now: 0, palette: defaultDisplayPalette(), ...extra};
}

describe('@webmusic/score/analyze/render (DEC-165)', () => {
  it('holds the four families of displays, their types and their sources, and nothing of an element', () => {
    for (const name of ['createChordDisplay', 'createIntervalDisplay', 'createScaleDisplay', 'createRhythmDisplay',
      'createChordSource', 'createIntervalSource', 'createScaleSource', 'createRhythmSource']) {
      expect(typeof (render as Record<string, unknown>)[name], name).toBe('function');
      expect(name in analyze, name).toBe(false);
      expect(name in analyzeElement, name).toBe(false);
    }
    expect(render.CHORD_DISPLAY_TYPES).toEqual(['name', 'track', 'wheel', 'tonnetz']);
    expect(render.INTERVAL_DISPLAY_TYPES).toEqual(['clock', 'ladder', 'contour']);
    expect(render.SCALE_DISPLAY_TYPES).toEqual(['chroma', 'necklace', 'keyscape']);
    expect(render.RHYTHM_DISPLAY_TYPES).toEqual(['necklace', 'grid', 'radar']);
  });

  it('paints a chord display from a source made of options, memoised on the revision', () => {
    const score = triads();
    const source = render.createChordSource({key: {tonic: 'C', mode: 'major'}});
    const first = source.timeline(state(score, 1));
    expect(first).toBeDefined();
    expect(source.timeline(state(score, 1))).toBe(first);
    expect(source.timeline(state(score, 2))).not.toBe(first);
    const display = render.createChordDisplay('name', source);
    const {frame: canvas, texts} = frame();
    display.paint(canvas, state(score, 2));
    expect(texts.join(' ')).toMatch(/C/);
    expect(display.describe(state(score, 2))).toMatch(/^C/);
  });

  it('reads options from a function each time, as an element reads its attributes', () => {
    let mode: 'score' | 'live' = 'score';
    const source = render.createChordSource(() => ({mode}));
    expect(source.live).toBe(false);
    mode = 'live';
    expect(source.live).toBe(true);
    expect(source.held(state(undefined, 1, {sounding: [60, 64, 67]})).chord?.symbol).toBe('C');
  });

  it('reports a setting it cannot use and draws nothing for it', () => {
    const report = vi.fn();
    const source = render.createScaleSource({tonic: 'H#9'}, report);
    expect(source.reference()).toBeUndefined();
    expect(report).toHaveBeenCalledWith(expect.stringContaining('H#9'));
    const display = render.createScaleDisplay('chroma', source);
    expect(() => display.paint(frame().frame, state(triads(), 1))).not.toThrow();
  });

  it('makes interval and rhythm displays from their sources', () => {
    const score = triads();
    const intervals = render.createIntervalDisplay('ladder', render.createIntervalSource({kind: 'harmonic'}));
    const rhythm = render.createRhythmDisplay('grid', render.createRhythmSource({subdivision: 4}));
    expect(() => intervals.paint(frame().frame, state(score, 1))).not.toThrow();
    expect(() => rhythm.paint(frame().frame, state(score, 1))).not.toThrow();
    expect(rhythm.seeks).toBe(true);
  });
});
