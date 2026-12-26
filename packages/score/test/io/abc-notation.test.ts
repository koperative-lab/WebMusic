import {describe, expect, it} from 'vitest';
import {Duration, MeasureId, PartId, Pitch, Rational, ScoreBuilder, VoiceId, expandRepeats, tieChains, type MeasureData, type Note, type Score} from '../../src/core';
import {parseABC, parseABCDetailed, serializeABC, serializeABCDetailed} from '../../src/io/formats/abc';

const HEADER = 'X:1\nM:4/4\nL:1/4\nK:C\n';

/** A note as `F#4@1+1/2`: pitch, start and length in quarters; `g` before a grace note, `z` for a rest. */
const said = (note: Note) =>
  `${note.grace ? 'g' : ''}${note.rest ? 'z' : note.pitch}@${note.onsetQuarters}+${note.duration.quarters}`;
const notesOf = (score: Score, part = 0) => score.parts[part].notes.map(said).join(' ');
const read = (abc: string) => notesOf(parseABC(abc));
const pitches = (abc: string) => parseABC(abc).parts[0].notes.map((note) => String(note.pitch)).join(' ');
const codes = (abc: string) => parseABCDetailed(abc).diagnostics.map(({code}) => code);
const tempi = (score: Score) => score.timeMap.tempi.map(({atQuarters, bpm, unit = 1}) => [atQuarters.toFloat(), bpm, unit]);
const bars = (score: Score) => score.measures.map((measure) => String(measure.durationQuarters)).join(' ');

describe('ABC keys', () => {
  it.each([
    ['D', 'fc', 'F#5 C#5', 2, 'major'],
    ['F#m', 'fg', 'F#5 G#5', 3, 'minor'],
    ['Ador', 'fc', 'F#5 C5', 1, 'dorian'],
    ['E Phrygian', 'fb', 'F5 B5', 0, 'phrygian'],
    ['BbMix', 'ba', 'Bb5 Ab5', -3, 'mixolydian'],
    ['HP', 'fcg', 'F#5 C#5 G5', 2, 'mixolydian'],
    ['none', 'fc', 'F5 C5', 0, undefined],
    ['D exp ^f ^c', 'fcg', 'F#5 C#5 G5', 2, 'major'],
    ['D =c ^g', 'fcg', 'F#5 C5 G#5', 2, 'major'],
    ['Am ^g', 'fg', 'F5 G#5', 0, 'minor'],
  ])('sounds K:%s', (key, body, expected, fifths, mode) => {
    const abc = `X:1\nK:${key}\n${body}|`;
    expect(pitches(abc)).toBe(expected);
    expect(parseABC(abc).measures[0].keySignature).toEqual(mode ? {fifths, mode} : {fifths});
  });

  it('changes the key between bars and inside one, and lets a written accidental win until the bar ends', () => {
    expect(pitches(`${HEADER}F=F^FF|[K:D]F=FFF|F2 [K:C] F2|F4|`)).toBe('F4 F4 F#4 F#4 F#4 F4 F4 F4 F#4 F4 F4');
    expect(parseABC(`${HEADER}F4|[K:D]F4|\nK:C\nF4|`).measures.map((measure) => measure.keySignature?.fifths)).toEqual([0, 2, 0]);
  });
});

describe('ABC clefs, transposition and octaves', () => {
  it('sounds the octave of a clef and of octave=, not of a plain clef', () => {
    expect(pitches('X:1\nK:C treble-8\nC|')).toBe('C3');
    expect(pitches('X:1\nK:C bass\nC,|')).toBe('C3');
    expect(pitches('X:1\nK:C clef=bass octave=-1\nC|')).toBe('C3');
    expect(pitches('X:1\nK:C\nC|[K:treble+8]C|[K:treble]C|')).toBe('C4 C5 C4');
  });

  it('keeps transpose= as the transposition of the part', () => {
    expect(parseABC('X:1\nK:C transpose=-2\nC|').parts[0].transpose).toEqual({chromatic: -2});
    // A later directive takes the place of that of the header: the second note sounds an octave higher.
    expect(pitches('X:1\n%%MIDI transpose -12\nK:C\nC|\n%%MIDI transpose 0\nC|')).toBe('C4 C5');
  });
});

describe('ABC metres, unit lengths and tempo', () => {
  it.each([
    ['C', '4/4', '1/2'], ['C|', '2/2', '1/2'], ['2/4', '2/4', '1/4'], ['6/8', '6/8', '1/2'], ['2+2+3/16', '7/16', '1/4'], ['(2+2+3)/16', '7/16', '1/4'],
  ])('reads M:%s as %s with an unwritten L of %s quarters', (meter, expected, unit) => {
    const score = parseABC(`X:1\nM:${meter}\nK:C\nC|`);
    const {numerator, denominator} = score.measures[0].timeSignature!;
    expect(`${numerator}/${denominator}`).toBe(expected);
    expect(String(score.parts[0].notes[0].duration.quarters)).toBe(unit);
  });

  it('keeps free music as long as its bars are written', () => {
    const {score, diagnostics} = parseABCDetailed('X:1\nM:none\nK:C\nCDE|F|');
    expect(bars(score)).toBe('3/2 1/2');
    expect(score.measures[0].timeSignature).toBeUndefined();
    expect(diagnostics.map(({code}) => code)).toEqual(['abc-free-meter']);
  });

  it('changes metre and unit length inside the tune', () => {
    const score = parseABC('X:1\nM:3/4\nL:1/4\nK:C\nCDE|[M:2/4]CD|[M:3/8][L:1/8]CDE|');
    expect(bars(score)).toBe('3 2 3/2');
    expect(score.measures.map((measure) => measure.timeSignature?.numerator)).toEqual([3, 2, 3]);
  });

  it.each([
    ['1/4=100', 100, 1], ['3/8=50', 50, 1.5], ['120', 120, 0.5], ['"Allegro" 1/4=132', 132, 1], ['1/4 3/8=40', 40, 2.5], ['C3=40', 40, 1.5],
  ])('plays Q:%s', (tempo, bpm, unit) => {
    expect(tempi(parseABC(`X:1\nQ:${tempo}\nK:C\nC|`))).toEqual([[0, bpm, unit]]);
  });

  it('changes the tempo where Q: stands and keeps its words', () => {
    const score = parseABC(`${HEADER}CDEF|[Q:"Presto" 1/4=200]GABc|`);
    expect(tempi(score)).toEqual([[0, 120, 1], [4, 200, 1]]);
    expect(score.parts[0].directions?.map((mark) => mark.kind)).toEqual(['words', 'metronome']);
  });
});

describe('ABC bar lines and repeats', () => {
  it('makes a measure of every written bar, also of a pickup and a bar cut by a repeat', () => {
    expect(bars(parseABC(`${HEADER}G|cdef|gab:|:g|c'4|]`))).toBe('1 4 3 1 4');
  });

  it('reads | |] || :| |: :: and dotted bars', () => {
    const {measures} = parseABC(`${HEADER}C4||C4::C4:|:C4:||:C4.|C4|]`);
    expect(measures.map(({repeat}) => `${repeat?.start ? '|:' : ''}${repeat?.end ? ':|' : ''}`)).toEqual(['|:', ':|', '|::|', '|::|', '|:', '']);
    expect(measures[0].barlineEnd).toBe('light-light');
    expect(measures[4].barlineEnd).toBe('dotted');
    expect(measures[5].barlineEnd).toBe('light-heavy');
  });

  it.each([
    ['|:C4|1 D4:|2 E4|]F4|', 'C D C E F'],
    ['C4|[1 D4:|[2 E4|]F4|', 'C D C E F'],
    ['|:C4|[1,3 D4:|[2 E4:|[4 F4|]', 'C D C E C D C F'],
    ['|:C4|[1-2 D4:|[3 E4|]', 'C D C D C E'],
    ['|:C4:|:D4:|', 'C C D D'],
    ['C4::D4:|', 'C C D D'],
    ['|::C4::|', 'C C C'],
    ['|:C4|[1,3 D4:|[2 E4:|F4|]', 'C D C E C D F'],
    // Without `|:` a repeat goes back to where the endings before it were over.
    ['|:C4|1 D4:|2 E4||F4|[1-3 G4:|4 A4|]', 'C D C E F G F G F G F A'],
    ['|:C4|1 D4:|2 E4|F4|1 G4:|2 A4|]', 'C D C E F G F A'],
  ])('plays %s', (body, expected) => {
    const played = expandRepeats(parseABC(HEADER + body));
    expect(played.parts[0].notes.filter((note) => !note.rest).map((note) => note.pitch!.step).join(' ')).toBe(expected);
  });

  it('keeps music without bar lines in bars of its metre', () => {
    expect(bars(parseABC(`${HEADER}CDEFGABc`))).toBe('4 4');
  });
});

describe('ABC note lengths', () => {
  it.each([
    ['A>B c<d', 'A4@0+3/2 B4@3/2+1/2 C5@2+1/2 D5@5/2+3/2'],
    ['A>>B c<<<d', 'A4@0+7/4 B4@7/4+1/4 C5@2+1/8 D5@17/8+15/8'],
    ['(3ABc d', 'A4@0+2/3 B4@2/3+2/3 C5@4/3+2/3 D5@2+1'],
    ['(3A2B c', 'A4@0+4/3 B4@4/3+2/3 C5@2+2/3'],
    ['(3:2:4A/B/cd e', 'A4@0+1/3 B4@1/3+1/3 C5@2/3+2/3 D5@4/3+2/3 E5@2+1'],
    ['(2AB', 'A4@0+3/2 B4@3/2+3/2'],
    ['(5ABcde', 'A4@0+2/5 B4@2/5+2/5 C5@4/5+2/5 D5@6/5+2/5 E5@8/5+2/5'],
    ['[C2E]F', 'C4@0+2 E4@0+1 F4@2+1'],
    ['[CE]2F', 'C4@0+2 E4@0+2 F4@2+1'],
    ['{c}d{/ef}g', 'gC5@0+0 D5@0+1 gE5@1+0 gF5@1+0 G5@1+1'],
    ['C y4 D', 'C4@0+1 D4@1+1'],
    ['Z2|C4', 'z@0+4 z@4+4 C4@8+4'],
  ])('reads %s', (body, expected) => {
    expect(read(`${HEADER}${body}|`)).toBe(expected);
  });

  it('gives (5 three in place of two in a compound metre', () => {
    expect(read('X:1\nM:6/8\nL:1/8\nK:C\n(5ABcde|')).toBe('A4@0+3/10 B4@3/10+3/10 C5@3/5+3/10 D5@9/10+3/10 E5@6/5+3/10');
  });

  it('ties across bars with the accidental of the first note, and inside chords', () => {
    const score = parseABC(`${HEADER}C2^F2-|F2F2|[C-E]2[CE]2|`);
    expect(tieChains(score.parts[0]).map((chain) => `${chain[0].pitch}+${chain.length}`)).toEqual([
      'C4+1', 'F#4+2', 'F4+1', 'C4+2', 'E4+1', 'E4+1',
    ]);
  });

  it('ties grace notes to the note behind them, and no other', () => {
    const ties = (body: string) => parseABC(`${HEADER}${body}|`).parts[0].notes.map((note) => `${said(note)}${note.tie ? ` ${note.tie}` : ''}`);
    expect(ties('C{c-}c')).toEqual(['C4@0+1', 'gC5@1+0 start', 'C5@1+1 stop']);
    expect(ties('A{[A-c]}A')).toEqual(['A4@0+1', 'gA4@1+0 start', 'gC5@1+0', 'A4@1+1 stop']);
    expect(ties('A{g-}A')).toEqual(['A4@0+1', 'gG5@1+0', 'A4@1+1']);
  });

  it('keeps grace notes before their note where a broken rhythm follows them, and no rests among them', () => {
    expect(read(`${HEADER}A{g}<B {z}c|`)).toBe('A4@0+1/2 gG5@1/2+0 B4@1/2+3/2 C5@2+1');
  });

  it('plays the voices of an overlay together', () => {
    expect(read(`${HEADER}C2 E2 & G4|c4|`)).toBe('C4@0+2 G4@0+4 E4@2+2 C5@4+4');
  });
});

describe('ABC words and marks', () => {
  it('puts syllables under their notes', () => {
    const lyrics = (body: string) => parseABC(HEADER + body).parts[0].notes.map((note) => note.lyric ?? '');
    expect(lyrics('CDEF|GABc|\nw:one two-three * | wor~ld _ a\\-b')).toEqual(['one', 'two-', 'three', '', 'wor ld', '', 'a-b', '']);
    // A line of words speaks of all notes since the last one.
    expect(lyrics('CDEF|\nw:one\nGA|\nBc|\nw:down here and there')).toEqual(['one', '', '', '', 'down', 'here', 'and', 'there']);
  });

  it('keeps chord symbols, annotations, slurs, dynamics and ornaments', () => {
    const [part] = parseABC(`${HEADER}"Am7"(A "_low"B) !mp!!<(!.c !<)!Td|`).parts;
    expect(part.directions?.map((mark) => [mark.kind, String(mark.onsetQuarters)])).toEqual([
      ['words', '0'], ['words', '1'], ['dynamics', '2'], ['wedge', '2'], ['wedge', '3'],
    ]);
    expect(part.notes.map((note) => note.slur)).toEqual([[{type: 'start', number: 1}], [{type: 'stop', number: 1}], undefined, undefined]);
    expect(part.notes[2].articulations).toEqual(['staccato']);
    expect(part.notes[3].ornaments).toEqual(['trill']);
  });

  it('reads the text escapes of titles and names', () => {
    const {metadata, parts} = parseABC('X:1\nT:Fran\\ccois caf\\\'e \\u266f &amp; AT&eacute;\nC:Trad.\nK:C\nV:1 name="Fl\\"ote"\nC|');
    expect(metadata).toMatchObject({title: 'François café ♯ & ATé', composer: 'Trad.'});
    expect(parts[0].name).toBe('Flöte');
    // Once only: this is a backslash and an n.
    expect(parseABC('X:1\nV:1 name="\\\\new"\nK:C\nC|').parts[0].name).toBe('\\new');
  });
});

describe('ABC voices and tunes', () => {
  it('makes a part of every voice, written in turns or inline', () => {
    const turns = parseABC('X:1\nL:1/4\nK:C\nV:1 name="Flute"\nCD|EF|\nV:2 clef=bass\nC,2|D,2|\nV:1\nGA|\nV:2\nE,2|');
    expect(turns.parts.map((part) => part.name)).toEqual(['Flute', '2']);
    expect(notesOf(turns)).toBe('C4@0+1 D4@1+1 E4@2+1 F4@3+1 G4@4+1 A4@5+1');
    expect(notesOf(turns, 1)).toBe('C3@0+2 D3@2+2 E3@4+2');
    const inline = parseABC('X:1\nL:1/4\nV:1\nV:2\nK:C\n[V:1]CD|[V:2]E2|\n[V:1]EF|[V:2]G2|');
    expect([notesOf(inline), notesOf(inline, 1)]).toEqual(['C4@0+1 D4@1+1 E4@2+1 F4@3+1', 'E4@0+2 G4@2+2']);
  });

  it('makes one part with staves of voices in the braces of %%score', () => {
    const score = parseABC('X:1\n%%score {(1 2) 3}\nV:1\nV:2\nV:3 bass\nL:1/4\nK:C\n[V:1]c4|[V:2]E4|[V:3]C,4|');
    expect(score.parts).toHaveLength(1);
    expect(score.parts[0].notes.map((note) => [String(note.pitch), note.staff])).toEqual([['C5', 1], ['E4', 1], ['C3', 2]]);
  });

  it('gives a voice of the header the instrument written under it', () => {
    const {parts} = parseABC('X:1\nV:1\n%%MIDI program 40\nV:2\n%%MIDI channel 3\n%%MIDI program 32\nK:C\n[V:1]C|[V:2]C,|');
    expect(parts.map((part) => [part.midiProgram, part.midiChannel])).toEqual([[40, undefined], [32, 2]]);
  });

  it('reads the first tune of several and says so, and goes on over an empty line inside a tune', () => {
    const {score, diagnostics} = parseABCDetailed('L:1/4\n\nX:1\nT:One\nK:C\nC4|\n\nD4|\n\nX:2\nT:Two\nK:G\nF4|');
    expect(score.metadata.title).toBe('One');
    expect(notesOf(score)).toBe('C4@0+4 D4@4+4');
    expect(diagnostics.map(({code}) => code).sort()).toEqual(['abc-additional-tunes-ignored', 'abc-empty-lines-inside-tune']);
  });

  it('takes the lines behind an old H: for its text, not for music', () => {
    const score = parseABC('X:1\nT:Old\nH:Found in a barn\nby a cat | and a dog.\nM:6/8\nL:1/8\nK:D\ndef|');
    expect(notesOf(score)).toBe('D5@0+1/2 E5@1/2+1/2 F#5@1+1/2');
    expect(score.measures[0].timeSignature).toMatchObject({numerator: 6});
    // Without a `K:` behind it, music is what it was.
    expect(read('X:1\nH:Found\nL:1/4\nCD|')).toBe('C4@0+1 D4@1+1');
  });

  it('takes comments, line continuations and directives for no music', () => {
    expect(read(`${HEADER}CD\\\n% A B\nEF|%G\n%%text ABC\n%%begintext\nA B C\n%%endtext\nG4|`)).toBe('C4@0+1 D4@1+1 E4@2+1 F4@3+1 G4@4+4');
    expect(codes(`${HEADER}C4|\n%%text ABC\nD4|`)).toEqual(['abc-directives-ignored']);
  });

  it('reads lines that end as on old Macintosh computers', () => {
    expect(read('X:1\rL:1/4\rK:C\rCD|\rE2|\r')).toBe('C4@0+1 D4@1+1 E4@2+2');
  });
});

describe('ABC of an unknown writer', () => {
  const long = 200_000;
  it.each([
    ['open slurs', '('], ['open chords', '['], ['open graces', '{'], ['quotes', '"'], ['quotes that are escaped', '"\\'], ['exclamation marks', '!'],
    ['bar lines', '|'], ['colons', ':'], ['endings', '[1'], ['tuplets', '(3'], ['overlays', '&'], ['fields', '[K:G]'], ['open fields', '[M:'], ['ties', '-'],
    ['broken rhythms', '>'], ['spacers', 'y'], ['empty lines', '\n'], ['text blocks', '\n%%begintext'],
  ])('passes over a long row of %s without slowing down', (_name, piece) => {
    const abc = `${HEADER}C${piece.repeat(Math.floor(long / piece.length))}\n`;
    const started = performance.now();
    parseABC(abc);
    expect(performance.now() - started).toBeLessThan(2000);
  });

  it('counts bars and voices against the limits', () => {
    expect(() => parseABC(`${HEADER}${'C|'.repeat(20)}`, {maxMeasures: 10})).toThrow(/maxMeasures/);
    expect(() => parseABC(`${HEADER}${'[V:1]C|[V:2]C|'.repeat(20)}`, {maxMeasures: 10})).toThrow(/maxMeasures/);
    expect(() => parseABC(`X:1\n${Array.from({length: 300}, (_, index) => `V:${index}`).join('\n')}\nK:C\nC|`)).toThrow(/voices/);
  });
});

describe('ABC that a score is written as', () => {
  /** What was written, read again and written again, is the same text. */
  const written = (abc: string) => {
    const text = serializeABC(parseABC(abc));
    expect(serializeABC(parseABC(text))).toBe(text);
    return text.slice(text.indexOf('\nK:') + 1);
  };

  it.each([
    ['chords and ties over bars', '[CEG]2 ^F2- | F4 |'],
    ['tuplets', '(3ABc (3:2:4A/B/cd |'],
    ['repeats and endings', '|: C4 | [1 D4 :| [2 E4 |]'],
    ['key and metre changes', 'F4 | [M:3/4][K:D]F ^G =F |'],
    ['grace notes, slurs and ornaments', '{cd}e (f g) Ta |'],
    ['chord symbols', '"Am"A2 "G7"B2 |'],
    ['several bars and accidentals', '^F F =F _B | F B2 z |'],
  ])('writes %s as they were read', (_name, body) => {
    expect(written(HEADER + body)).toBe(`K:C\n${body}`);
  });

  it('writes all parts with their voices, names, instruments, clefs and lyrics', () => {
    const abc = 'X:1\nL:1/4\n%%score {(1 2) 3}\nV:1 name="Piano"\n%%MIDI program 4\nV:2\nV:3 bass\nV:S name="Voice"\nK:G\n'
      + '[V:1]f4|[V:2]B4|[V:3]G,4|[V:S]d2e2|\nw:la li|';
    const once = parseABC(abc);
    const back = parseABC(serializeABC(once));
    expect(back.parts.map((part) => [part.name, part.midiProgram, part.notes.map((note) => [said(note), note.staff, note.lyric])]))
      .toEqual(once.parts.map((part) => [part.name, part.midiProgram, part.notes.map((note) => [said(note), note.staff, note.lyric])]));
    expect(back.parts).toHaveLength(2);
    expect(back.parts[0].notes.map(said)).toEqual(['F#5@0+4', 'B4@0+4', 'G3@0+4']);
  });

  /** Bars of a whole note each, with their repeats and endings. */
  const barsOf = (...each: Array<Pick<MeasureData, 'repeat' | 'volta' | 'barlineEnd'>>) => {
    const builder = new ScoreBuilder();
    builder.addPart({id: PartId('abc'), name: 'ABC'});
    each.forEach((bar, index) => {
      const onsetQuarters = new Rational(4 * index);
      builder.addMeasure({id: MeasureId(`m${index}`), number: index + 1, onsetQuarters, durationQuarters: new Rational(4), ...bar});
      builder.addNote(PartId('abc'), {
        id: builder.newNoteId(), voice: VoiceId('v'), pitch: new Pitch('CDEFGAB'[index] as 'C', 0, 4), onsetQuarters, duration: new Duration({base: new Rational(4)}),
      });
    });
    return builder.build();
  };
  const order = (score: Score) => expandRepeats(score).parts[0].notes.map((note) => note.pitch!.step).join('');

  it.each([
    ['a double bar line inside an ending', 'CDECF', [{repeat: {start: true}}, {volta: [1], barlineEnd: 'light-light'}, {volta: [1], repeat: {end: true}}, {volta: [2]}]],
    ['a passage played once', 'CD', [{repeat: {start: true, end: true, times: 1}}, {}]],
    ['a passage played twelve times', 'C'.repeat(12), [{repeat: {start: true, end: true, times: 12}}]],
  ] as const)('writes %s so that it is played alike', (_name, expected, each) => {
    const score = barsOf(...each);
    expect(order(score)).toBe(expected);
    const back = parseABC(serializeABC(score));
    expect(order(back)).toBe(expected);
    expect(back.measures.map(({volta}) => volta?.join())).toEqual(score.measures.map(({volta}) => volta?.join()));
  });

  it('keeps the key of a voice that is written in another', () => {
    const keys = ({parts, measures}: Score) => [
      parts.map((part) => part.keyChanges?.map((change) => `${change.keySignature.fifths}@${change.onsetQuarters}`).join(' ')), measures.map((bar) => bar.keySignature?.fifths),
    ];
    const {score, diagnostics} = parseABCDetailed('X:1\nL:1/4\nM:4/4\nV:1 transpose=-2\nV:2\nK:C\n[V:1][K:D]f4|[K:A]c4|\n[V:2]C4|[K:G]F4|');
    expect(diagnostics).toEqual([]);
    // The bars have the key that sounds, that of the voice which does not transpose.
    expect(keys(score)).toEqual([['2@0 3@4', undefined], [0, 1]]);
    const back = parseABC(serializeABC(score));
    expect(keys(back)).toEqual(keys(score));
    expect(notesOf(back)).toBe(notesOf(score));
    expect(notesOf(back, 1)).toBe('C4@0+4 F#4@4+4');
  });

  it('gives the bars the key that sounds where every voice transposes', () => {
    const score = parseABC('X:1\nL:1/4\nM:4/4\nV:1 transpose=-2\nK:D\nf4|[K:A]c4|');
    const keys = ({parts, measures}: Score) => [measures.map((bar) => bar.keySignature?.fifths), parts[0]!.keyChanges?.map((change) => change.keySignature.fifths)];
    expect(keys(score)).toEqual([[0, 1], [2, 3]]);
    expect(keys(parseABC(serializeABC(score)))).toEqual(keys(score));
    expect(serializeABC(score)).toContain('K:D');
  });

  it('keeps the drums that sound at places on the staff', () => {
    const drums = ({parts}: Score) => parts.map((part) => part.notes.map((note) => [note.pitch?.toString(), note.unpitched, note.percussion]));
    const score = parseABC('X:1\nL:1/4\nV:1\n%%MIDI channel 10\n%%MIDI drummap F 36\n%%MIDI drummap c 38\nV:2\nK:C\n[V:1]Fc|[V:2]Fc|');
    expect(drums(score)).toEqual([[['F4', true, 36], ['C5', true, 38]], [['F4', undefined, undefined], ['C5', undefined, undefined]]]);
    expect(drums(parseABC(serializeABC(score)))).toEqual(drums(score));
  });

  it('writes the ties of grace notes, and passes over grace notes without a pitch', () => {
    expect(written(`${HEADER}C {c-}c z2 |`)).toBe('K:C\nC {c-}c z2 |');
    const builder = new ScoreBuilder();
    builder.addPart({id: PartId('abc'), name: 'ABC'});
    const note = {voice: VoiceId('v'), onsetQuarters: Rational.ZERO};
    builder.addNote(PartId('abc'), {...note, id: builder.newNoteId(), rest: true, grace: true, duration: new Duration({base: Rational.ZERO})});
    builder.addNote(PartId('abc'), {...note, id: builder.newNoteId(), pitch: Pitch.parse('C4'), duration: new Duration({base: new Rational(4)})});
    expect(read(serializeABC(builder.build()))).toBe('C4@0+4');
  });

  it('writes text that begins like a bar line as text', () => {
    const score = parseABC(`X:1\nT:\\:a\nC:\\|b\nL:1/4\nK:C\n[P:\\:c]C4|\nw:\\:d`);
    const back = parseABC(serializeABC(score));
    expect(back.metadata).toMatchObject({title: ':a', composer: '|b'});
    expect(back.measures[0].rehearsal).toBe(':c');
    expect(back.parts[0].notes.map((note) => [said(note), note.lyric])).toEqual([['C4@0+4', ':d']]);
  });

  it('keeps tempo changes and the titles', () => {
    const back = parseABC(serializeABC(parseABC(`X:1\nT:Andr\\'e & co\nC:Trad.\nL:1/4\nQ:1/4=90\nK:C\nC4|[Q:3/8=60]D4|`)));
    expect(back.metadata).toMatchObject({title: 'André & co', composer: 'Trad.'});
    expect(tempi(back)).toEqual([[0, 90, 1], [4, 60, 1.5]]);
  });

  it('moves times that no note value has to the nearest one and says so', () => {
    const builder = new ScoreBuilder();
    const part = PartId('p');
    builder.addPart({id: part, name: 'Played'});
    for (const [pitch, at, length] of [['C4', new Rational(1, 97), new Rational(95, 97)], ['D4', Rational.ONE, Rational.ONE]] as const) {
      builder.addNote(part, {
        id: builder.newNoteId(), voice: VoiceId('v'), pitch: Pitch.parse(pitch), onsetQuarters: at, duration: new Duration({base: length}),
      });
    }
    const {data, diagnostics} = serializeABCDetailed(builder.build());
    expect(diagnostics.map(({code}) => code)).toEqual(['abc-times-quantised']);
    expect(read(data).replace(/ z@.*/, '')).toBe('C4@0+1 D4@1+1');
  });
});
