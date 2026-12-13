import {describe, expect, it} from 'vitest';
import {Duration, NoteId, PartId, Pitch, Rational, ScoreBuilder, VoiceId, scoreFromJSON, type Score} from '../../src/core';
import {parseMusicXML, parseMusicXMLDetailed, serializeMusicXML} from '../../src/io';
import {GUITAR} from '../guitar-fixture';

const EXPECTED = [
  {string: 4, fret: 2, palmMute: true},
  {string: 4, fret: 4, from: 'hammer-on', palmMute: true},
  {string: 4, fret: 2, from: 'pull-off'},
  {string: 4, fret: 5, from: 'slide'},
  {string: 3, fret: 4, bend: {semitones: 2, release: true}},
  {string: 2, fret: 5, letRing: true},
  {string: 1, fret: 12, harmonic: 'natural'},
  {string: 1, fret: 5, vibrato: true},
];

const techniques = (score: Score) => score.parts[0]!.notes.map((each) => each.guitar);

describe('guitar techniques in MusicXML (DEC-130)', () => {
  it('reads string, fret, hammer-ons, pull-offs, slides, bends, harmonics, vibrato, P.M. and let ring', () => {
    const {score, diagnostics} = parseMusicXMLDetailed(GUITAR);
    expect(techniques(score)).toEqual(EXPECTED);
    // The P.M. line is read as the notes' technique, not reported as an unsupported direction.
    expect(diagnostics.filter((each) => each.code.includes('direction'))).toEqual([]);
    expect(score.parts[0]!.directions?.filter((direction) => direction.kind === 'words').map((direction) => 'text' in direction && direction.text))
      .toEqual(['P.M.', 'let ring']);
  });

  it('keeps them through MusicXML and JSON', () => {
    const score = parseMusicXML(GUITAR);
    const xml = serializeMusicXML(score);
    expect(xml).toContain('<hammer-on type="start">H</hammer-on>');
    expect(xml).toContain('<slide type="start" line-type="solid"');
    expect(techniques(parseMusicXML(xml))).toEqual(EXPECTED);
    expect(techniques(scoreFromJSON(score.toJSON()))).toEqual(EXPECTED);
  });

  it('holds a P.M. or let ring for the notes struck while it lasts, in whichever voice the file writes them', () => {
    // A bar is written one voice after the other: voice 2's first notes are read after voice 1 opened its line.
    const note = (octave: number, voice: number) => `<note><pitch><step>E</step><octave>${octave}</octave></pitch><duration>1</duration><voice>${voice}</voice><type>quarter</type></note>`;
    const words = (text: string, dashes?: string) => `<direction><direction-type><words>${text}</words></direction-type>${dashes ? `<direction-type><dashes type="${dashes}" number="1"/></direction-type>` : ''}</direction>`;
    const back = '<backup><duration>4</duration></backup>';
    const low = [1, 2, 3, 4].map(() => note(2, 2)).join('');
    const xml = `<score-partwise version="4.0"><part-list><score-part id="P1"><part-name>Guitar</part-name></score-part></part-list>
      <part id="P1"><measure number="1"><attributes><divisions>1</divisions><time><beats>4</beats><beat-type>4</beat-type></time></attributes>
        ${note(3, 1)}${note(3, 1)}${words('P.M.', 'start')}${note(3, 1)}${note(3, 1)}${back}${low}
      </measure><measure number="2">
        ${note(3, 1)}<direction><direction-type><dashes type="stop" number="1"/></direction-type></direction>${words('let ring')}${note(3, 1)}${note(3, 1)}${note(3, 1)}${back}${low}
      </measure></part></score-partwise>`;
    const marked = (kind: 'palmMute' | 'letRing') => parseMusicXML(xml).parts[0]!.notes.filter((each) => each.guitar?.[kind])
      .map((each) => `${each.pitch!.midi < 48 ? 'low' : 'high'}@${each.onsetQuarters.toFloat()}`).sort();
    // The line runs from the third beat of bar 1 to the second of bar 2, over both voices and no note before or after it.
    expect(marked('palmMute')).toEqual(['high@2', 'high@3', 'high@4', 'low@2', 'low@3', 'low@4']);
    // Words without a line hold for what is struck where they stand, in either voice.
    expect(marked('letRing')).toEqual(['high@5', 'low@5']);
  });

  it('refuses a technique a tablature cannot mean', () => {
    const builder = new ScoreBuilder();
    const part = PartId('guitar');
    builder.addPart({id: part, name: 'Guitar'});
    const add = (guitar: unknown) => builder.addNote(part, {id: NoteId(`n${Math.random()}`), pitch: Pitch.parse('E4'), onsetQuarters: Rational.ZERO,
      duration: new Duration({base: Rational.from(1)}), voice: VoiceId('v'), guitar: guitar as never});
    expect(() => add({string: 0})).toThrow(RangeError);
    expect(() => add({fret: 40})).toThrow(RangeError);
    expect(() => add({from: 'tap'})).toThrow(TypeError);
    expect(() => add({bend: {semitones: 0}})).toThrow(RangeError);
    expect(() => add({finger: 2})).toThrow(TypeError);
    expect(() => scoreFromJSON({...parseMusicXML(GUITAR).toJSON(), parts: [{...parseMusicXML(GUITAR).toJSON().parts[0],
      notes: [{...parseMusicXML(GUITAR).toJSON().parts[0].notes[0], guitar: {harmonic: 'pinched'}}]}]} as never)).toThrow(/harmonic/);
  });
});
