import { Duration, PartId, Pitch, Rational, ScoreBuilder, VoiceId, noteMidi, scoreNotes } from '../../src/core';
import { describe, expect, it } from 'vitest';
import { ABCParseLimitError, parseABC, parseABCDetailed, serializeABC, serializeABCDetailed } from '../../src/io/formats/abc';
import { loadScore, loadScoreDetailed } from '../../src/io/load';

const HEADER = 'X:1\nM:4/4\nL:1/4\nK:C\n';

describe('ABC parser resource limits', () => {
  it('rejects an oversized individual duration before materializing measures', () => {
    expect(() => parseABC(`${HEADER}C100000`)).toThrow(ABCParseLimitError);
    expect(() => parseABC(`${HEADER}C100000`)).toThrow(/maxDurationQuarters/);
  });

  it('limits token and generated-measure counts with clear errors', () => {
    expect(() => parseABC(`${HEADER}${'C '.repeat(5)}`, { maxTokens: 4 })).toThrow(/maxTokens/);
    expect(() => parseABC(`${HEADER}z16`, { maxDurationQuarters: 32, maxMeasures: 3 })).toThrow(/maxMeasures/);
  });

  it('reads past accidentals without a letter, also a long row of them, as quickly as the source is long', () => {
    const midis = (body: string) => scoreNotes(parseABC(`${HEADER}${body}`)).map((note) => noteMidi(note));
    // They leave no mark: the next letter has its own, and a barline between them still ends those before it.
    expect(midis('^C ^^ C _ | = C ^D')).toEqual([61, 61, 60, 63]);
    const started = performance.now();
    expect(midis(`C ${'^'.repeat(100_000)} D`)).toEqual([60, 62]);
    expect(performance.now() - started).toBeLessThan(1500);
  });

  it('allows a trusted caller to raise a limit explicitly', () => {
    const score = parseABC(`${HEADER}C64`, {
      maxDurationQuarters: 64,
      maxMeasures: 32,
    });
    expect(scoreNotes(score)).toHaveLength(1);
    expect(score.measures).toHaveLength(16);
  });

  it('rejects oversized binary ABC before decoding it', async () => {
    const bytes = new TextEncoder().encode(`${HEADER}C`);
    await expect(loadScore(bytes, { format: 'abc', abc: { maxInputBytes: 4 } })).rejects.toThrow(/maxInputBytes/);
  });

  it('materializes z rests so their timing survives an ABC round-trip', () => {
    const once = parseABC(`${HEADER}C z2 D`);
    const firstRest = [...once.allNotes()].find((note) => note.rest);

    expect(firstRest).toBeDefined();
    expect(firstRest!.onsetQuarters.toFloat()).toBe(1);
    expect(firstRest!.duration.quarters.toFloat()).toBe(2);
    expect(scoreNotes(once).map((note) => note.onsetQuarters.toFloat())).toEqual([0, 3]);

    const twice = parseABC(serializeABC(once));
    const secondRest = [...twice.allNotes()].find((note) => note.rest);

    expect(secondRest).toBeDefined();
    expect(secondRest!.onsetQuarters.toFloat()).toBe(1);
    expect(secondRest!.duration.quarters.toFloat()).toBe(2);
    expect(scoreNotes(twice).map((note) => note.onsetQuarters.toFloat())).toEqual([0, 3]);
  });

  it('preserves common slash duration forms through direct and load APIs', async () => {
    const abc = `${HEADER}C C2 C/ C// C3/ C3// C/2 C3/2`;
    const expected = ['1', '2', '1/2', '1/4', '3/2', '3/4', '1/2', '3/2'];
    const durations = (score: Awaited<ReturnType<typeof loadScore>>) =>
      scoreNotes(score).map((note) => note.duration.quarters.toString());

    expect(durations(parseABC(abc))).toEqual(expected);
    await expect(loadScore(abc, { format: 'abc' }).then(durations)).resolves.toEqual(expected);
  });

  it('reads lyrics, fields, directives and comments as what they are, not as notes', () => {
    const abc = `${HEADER}C: Composer C D
%%MIDI program 1
C % D E
w: C D E
D
[K:G] [CEG] F`;
    const {score, diagnostics} = parseABCDetailed(abc);

    expect(scoreNotes(score).map((note) => note.pitch.toString())).toEqual(['C4', 'D4', 'C4', 'E4', 'G4', 'F#4']);
    expect(score.metadata.composer).toBe('Composer C D');
    expect(score.parts[0].midiProgram).toBe(1);
    expect(scoreNotes(score).map((note) => note.lyric)).toEqual(['C', undefined, undefined, undefined, undefined, undefined]);
    expect(diagnostics.map((diagnostic) => diagnostic.code)).toEqual(['abc-comments-ignored', 'abc-mid-bar-change-moved']);
  });

  it('reads chord symbols as words above the staff, not as notes', () => {
    const {score, diagnostics} = parseABCDetailed(`${HEADER}"Cmaj7" C "G7" D`);

    expect(scoreNotes(score).map((note) => note.pitch.toString())).toEqual(['C4', 'D4']);
    expect(score.parts[0].directions?.map((mark) => mark.kind === 'words' && [mark.text, mark.onsetQuarters.toString()])).toEqual([
      ['Cmaj7', '0'], ['G7', '1'],
    ]);
    expect(diagnostics).toEqual([]);
  });

  it('gives grace notes and decorations no time of their own', () => {
    const grace = parseABC(`${HEADER}C {c} D`);
    const decoration = parseABCDetailed(`${HEADER}!fermata! C !snap! D`);

    expect(grace.parts[0].notes.map((note) => [note.pitch.toString(), note.onsetQuarters.toString(), Boolean(note.grace)])).toEqual([
      ['C4', '0', false], ['C5', '1', true], ['D4', '1', false],
    ]);
    expect(scoreNotes(decoration.score).map((note) => [note.pitch.toString(), note.ornaments])).toEqual([['C4', ['fermata']], ['D4', undefined]]);
    expect(decoration.diagnostics).toEqual([expect.objectContaining({code: 'abc-decorations-ignored', message: expect.stringContaining('snap')})]);
  });

  it('writes implicit rests from note onsets when serializing a sparse monophonic part', () => {
    const builder = new ScoreBuilder();
    const part = PartId('p');
    const voice = VoiceId('p-v1');
    builder.addPart({ id: part, name: 'Sparse' });
    builder.addNote(part, {
      id: builder.newNoteId(),
      pitch: Pitch.parse('C4'),
      onsetQuarters: new Rational(2),
      duration: Duration.quarter(),
      voice,
    });
    builder.addNote(part, {
      id: builder.newNoteId(),
      pitch: Pitch.parse('D4'),
      onsetQuarters: new Rational(4),
      duration: Duration.quarter(),
      voice,
    });

    const serialized = serializeABC(builder.build());
    const twice = parseABC(serialized);

    expect(serialized).toContain('z2');
    expect(scoreNotes(twice).map((note) => [note.pitch.toString(), note.onsetQuarters.toString()])).toEqual([
      ['C4', '2'],
      ['D4', '4'],
    ]);
  });

  it('writes overlapping notes of one voice as two ABC voices, each note at its time', () => {
    const builder = new ScoreBuilder();
    const part = PartId('p');
    const voice = VoiceId('p-v1');
    builder.addPart({ id: part, name: 'Overlap' });
    for (const [pitch, onset, duration] of [
      ['C4', 0, 2],
      ['E4', 1, 1],
      ['G4', 2, 1],
    ] as const) {
      builder.addNote(part, {
        id: builder.newNoteId(),
        pitch: Pitch.parse(pitch),
        onsetQuarters: new Rational(onset),
        duration: new Duration({ base: new Rational(duration) }),
        voice,
      });
    }

    const serialized = serializeABCDetailed(builder.build());
    const twice = parseABC(serialized.data);

    expect(serialized.diagnostics).toEqual([]);
    expect(twice.parts).toHaveLength(1);
    expect(scoreNotes(twice).map((note) => [note.pitch.toString(), note.onsetQuarters.toString(), note.duration.quarters.toString()])).toEqual([
      ['C4', '0', '2'],
      ['E4', '1', '1'],
      ['G4', '2', '1'],
    ]);
  });

  it('gives the same diagnostics through the detailed parser and the loader', async () => {
    const abc = `${HEADER}Q:1/4=90\nV:melody\nC |: (3DEF [CEG] A>B {c} & :|\nw: la\nw: second verse\n!snap! C`;
    const direct = parseABCDetailed(abc);
    const loaded = await loadScoreDetailed(abc, { format: 'abc' });
    const codes = direct.diagnostics.map((diagnostic) => diagnostic.code);

    expect(codes).toEqual(['abc-verses-ignored', 'abc-decorations-ignored']);
    expect(loaded.diagnostics.map((diagnostic) => diagnostic.code)).toEqual(codes);
    expect(scoreNotes(direct.score).map(noteMidi)).toEqual([60, 62, 64, 65, 60, 64, 67, 69, 71, 72, 60]);
    expect(scoreNotes(parseABC(abc)).map(noteMidi)).toEqual(scoreNotes(direct.score).map(noteMidi));
  });
});

describe('ABC accidental serialization', () => {
  it('round-trips flats at the same MIDI pitch instead of shifting them down', () => {
    const abc = `${HEADER}_B _E ^F _C`;
    const once = parseABC(abc);
    expect(scoreNotes(once).map((note) => note.pitch.midi)).toEqual([70, 63, 66, 59]);

    const serialized = serializeABC(once);
    const twice = parseABC(serialized);
    expect(scoreNotes(twice).map((note) => note.pitch.midi)).toEqual([70, 63, 66, 59]);

    // The original spelling survives too: flats stay flats, not sharp respellings.
    expect(serialized).toContain('_B');
    expect(serialized).toContain('_E');
    expect(serialized).toContain('_C');
    expect(serialized).toContain('^F');
  });

  it('keeps sharp spellings stable across repeated round-trips', () => {
    const abc = `${HEADER}^C ^G ^A`;
    const once = serializeABC(parseABC(abc));
    const twice = serializeABC(parseABC(once));

    expect(twice).toBe(once);
    expect(scoreNotes(parseABC(twice)).map((note) => note.pitch.midi)).toEqual([61, 68, 70]);
  });

  it('round-trips double accidentals and naturals at the same MIDI pitch', () => {
    const abc = `${HEADER}__B ^^F =B`;
    const once = parseABC(abc);
    expect(scoreNotes(once).map((note) => note.pitch.midi)).toEqual([69, 67, 71]);

    const twice = parseABC(serializeABC(once));
    expect(scoreNotes(twice).map((note) => note.pitch.midi)).toEqual([69, 67, 71]);
  });
});
