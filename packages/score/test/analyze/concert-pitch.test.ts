import {describe, expect, it} from 'vitest';
import {Duration, NoteId, Part, PartId, Pitch, Rational, ScoreBuilder, VoiceId, type PartData, type Score} from '../../src/core';
import {analyzeIntervals, chordTimeline, detectScoreKey, distributions, findMotifs, findRhythmPatternOccurrences, inspectScoreChords, inspectScoreRhythm, projectKeyFlow, projectVoiceFlow, romanNumerals, segmentChords, soundingMidisAt, summarizeScore, voiceLeading} from '../../src/analyze';
import {createScoreAnalysisSession} from '../../src/analyze/headless';

type Written = readonly [pitch: string, onset: number, quarters: number];
type Voice = Omit<Partial<PartData>, 'notes'> & {readonly notes: readonly Written[]};

function scoreOf(parts: Readonly<Record<string, Voice>>): Score {
  const builder = new ScoreBuilder();
  for (const [name, {notes, ...part}] of Object.entries(parts)) {
    const id = builder.addPart({...part, id: PartId(name), name});
    notes.forEach(([pitch, onset, quarters], index) => builder.addNote(id, {
      id: NoteId(`${name}-${index}`), pitch: Pitch.parse(pitch), onsetQuarters: Rational.from(onset),
      duration: new Duration({base: Rational.from(quarters)}), voice: VoiceId(`${name}-1`),
    }));
  }
  return builder.build();
}

const inBb = {chromatic: -2, diatonic: -1} as const;
const piano: Voice = {notes: [['C4', 0, 4], ['E4', 0, 4], ['F4', 4, 4], ['A4', 4, 4], ['G3', 8, 4], ['D4', 8, 4], ['C4', 12, 4], ['E4', 12, 4]]};
/** Written a tone higher than it sounds: G, C, B, G. */
const clarinet: Voice = {transpose: inBb, notes: [['A4', 0, 4], ['D5', 4, 4], ['C#5', 8, 4], ['A4', 12, 4]]};
const drums: Voice = {midiChannel: 9, notes: [['C2', 0, 1], ['Eb2', 1, 1], ['F#2', 2, 1], ['C#3', 3, 1], ['C2', 4, 1], ['Eb2', 5, 1], ['F#2', 6, 1], ['C#3', 7, 1]]};

describe('analysis at concert pitch', () => {
  it('reads a transposing part as it sounds', () => {
    const score = scoreOf({piano, clarinet});
    expect(segmentChords(score).map((segment) => segment.chord)).toEqual(['CM', 'FM', 'GM', 'CM']);
    expect(detectScoreKey(score)).toMatchObject({tonic: 'C', mode: 'major'});
    expect(distributions(score).pitchClasses.filter((bin) => bin.value > 0).map((bin) => bin.label)).toEqual(['C', 'D', 'E', 'F', 'G', 'A', 'B']);
    expect(soundingMidisAt(score, 1)).toEqual([60, 64, 67]);
    expect(summarizeScore(score).pitchRange).toEqual({low: 'G3', high: 'C5'});
    expect(projectKeyFlow(score, {windowQuarters: 16}).bands[0]?.primary).toBe('C major');
  });

  it('returns the notes of the score itself with a chord of their sound', () => {
    const score = scoreOf({piano, clarinet});
    const [first] = chordTimeline(score, {windowQuarters: 4});
    expect(first?.chord).toBe('CM');
    expect(first?.notes.every((note) => score.getNote(note.id) === note)).toBe(true);
  });

  it('compares voices by their sound', () => {
    // Written a tone apart, the two sound the same line in octaves.
    const score = scoreOf({
      flute: {notes: [['C5', 0, 1], ['D5', 1, 1], ['E5', 2, 1]]},
      clarinet: {transpose: inBb, notes: [['D4', 0, 1], ['E4', 1, 1], ['F#4', 2, 1]]},
    });
    expect(voiceLeading(score).map((issue) => issue.type)).toEqual(['parallel-octave', 'parallel-octave']);
  });

  it('keeps an edited session equal to a new analysis, also when a transposition or a channel changes', () => {
    const score = scoreOf({piano, clarinet, drums});
    const session = createScoreAnalysisSession(score);
    const fresh = (next: Score) => createScoreAnalysisSession(next).result;
    const moved = score.edit((tx) => tx.updateNote(NoteId('clarinet-1'), {pitch: Pitch.parse('B4')}));
    expect(session.update(moved)).toEqual(fresh(moved));
    expect(session.result.chords).toEqual(segmentChords(moved));
    const inA = moved.withPart(new Part({...moved.parts[1], transpose: {chromatic: -3, diatonic: -2}}));
    expect(session.update(inA)).toEqual(fresh(inA));
    const pitched = scoreOf({piano, clarinet, drums: {...drums, midiChannel: 1}});
    expect(session.update(pitched)).toEqual(fresh(pitched));
    expect(session.result.chords).toEqual(segmentChords(pitched));
  });
});

describe('percussion on its MIDI channel', () => {
  it('has rhythm and no pitches', () => {
    const score = scoreOf({drums});
    expect(detectScoreKey(score)).toMatchObject({confidence: 0, scores: []});
    expect(segmentChords(score)).toEqual([]);
    expect(findMotifs(score)).toEqual([]);
    expect(voiceLeading(score)).toEqual([]);
    expect(distributions(score).intervals).toEqual([]);
    expect(distributions(score).durations).toHaveLength(1);
    expect(summarizeScore(score).pitchRange).toBeUndefined();
    expect(soundingMidisAt(score, 0.5)).toEqual([]);
    expect(analyzeIntervals(score, {partId: 'drums'}).intervals).toEqual([]);
    expect(inspectScoreChords(score).spans.every((span) => span.notes.length === 0)).toBe(true);
    const {result} = createScoreAnalysisSession(score);
    expect(result).toMatchObject({chords: [], roman: [], motifs: [], issues: []});
    expect(projectVoiceFlow(result, score).bands).toEqual([]);
  });

  it('leaves the harmony of the other parts alone', () => {
    expect(segmentChords(scoreOf({piano, clarinet, drums}))).toEqual(segmentChords(scoreOf({piano, clarinet})));
  });
});

describe('cue notes', () => {
  const cued = (score: Score, id: string) => score.edit((tx) => {
    for (const note of score.getPart(PartId(id))!.notes) tx.updateNote(note.id, {cue: true});
  });
  const cues: Voice = {transpose: inBb, notes: [['F#5', 0, 1], ['G#5', 1, 1], ['A#5', 2, 1], ['F#5', 3, 1], ['F#5', 4, 1], ['G#5', 5, 1], ['A#5', 6, 1], ['F#5', 7, 1]]};

  it('are silent, so no analysis reads them', () => {
    const plain = scoreOf({piano});
    const score = cued(scoreOf({piano, cues}), 'cues');
    expect(detectScoreKey(score)).toEqual(detectScoreKey(plain));
    expect(segmentChords(score)).toEqual(segmentChords(plain));
    expect(distributions(score).pitchClasses).toEqual(distributions(plain).pitchClasses);
    expect(soundingMidisAt(score, 1)).toEqual([60, 64]);
    expect(summarizeScore(score).pitchRange).toEqual(summarizeScore(plain).pitchRange);
    expect(findMotifs(score, {length: 3})).toEqual(findMotifs(plain, {length: 3}));
    expect(voiceLeading(score)).toEqual(voiceLeading(plain));
    expect(inspectScoreChords(score)).toEqual(inspectScoreChords(plain));
    expect(analyzeIntervals(score, {partId: PartId('cues')}).intervals).toEqual([]);
    expect(inspectScoreRhythm(score).onsets).toEqual(inspectScoreRhythm(plain).onsets);
    expect(findRhythmPatternOccurrences(score, {partId: 'cues'})).toEqual([]);
  });

  it('are dropped by a session when a note becomes one', () => {
    const score = scoreOf({piano, cues});
    const session = createScoreAnalysisSession(score);
    const next = cued(score, 'cues');
    expect(session.update(next)).toEqual(createScoreAnalysisSession(next).result);
    expect(session.result.key).toEqual(detectScoreKey(scoreOf({piano})));
  });
});

describe('harmony of few notes', () => {
  it('gives a single note no numeral', () => {
    const score = scoreOf({voice: {notes: [['E4', 0, 1], ['G4', 1, 1]]}});
    const roman = romanNumerals(score, {tonic: 'E', mode: 'minor'});
    expect(roman.map((entry) => entry.roman)).toEqual(['E', 'G']);
    expect(createScoreAnalysisSession(score).result.roman.map((entry) => entry.roman)).toEqual(['E', 'G']);
  });

  it('names the chord of a window under the notes that only pass', () => {
    const score = scoreOf({
      left: {notes: [['C3', 0, 4], ['E3', 0, 4], ['G3', 0, 4]]},
      right: {notes: [['C5', 0, 3], ['D5', 3, 0.5], ['C#5', 3.5, 0.25], ['D#5', 3.75, 0.25]]},
    });
    const [window] = chordTimeline(score, {windowQuarters: 4});
    expect(window).toMatchObject({chord: 'CMadd9', root: 'C', pitchClasses: [0, 1, 2, 3, 4, 7]});
    // Six pitches that last equally long are no chord with something passing.
    const cluster = scoreOf({hands: {notes: ['C3', 'C#4', 'D#4', 'E4', 'F#4', 'G4'].map((pitch) => [pitch, 0, 4] as const)}});
    expect(chordTimeline(cluster, {windowQuarters: 4})[0]?.chord).toBe('N.C.');
  });
});
