import {describe, expect, it} from 'vitest';
import {Duration, NoteId, PartId, Pitch, Rational, ScoreBuilder, VoiceId, expandRepeats, scoreFromJSON, soundingPitch, type Score} from '../../src/core';
import {ScoreTimeline} from '../../src/play/headless/score-timeline';
import {parseMIDI, parseMusicXML, parseMusicXMLDetailed, serializeMIDI, serializeMusicXML} from '../../src/io';

const pitch = (name: string) => `<pitch><step>${name[0]}</step>${name.length > 2 ? `<alter>${name.slice(1, -1)}</alter>` : ''}<octave>${name.at(-1)}</octave></pitch>`;
const note = (name: string, duration: number, more = '', attributes = '') => `<note${attributes}>${pitch(name)}<duration>${duration}</duration>${more}</note>`;
const bar = (content: string, number = 1) => `<measure number="${number}">${content}</measure>`;
const attributes = (inside = '', time = '<time><beats>4</beats><beat-type>4</beat-type></time>') => `<attributes><divisions>1</divisions>${inside}${time}</attributes>`;
const file = (parts: string[], heads: string[] = parts.map(() => '')) => `<score-partwise version="4.0"><part-list>${
  heads.map((head, index) => `<score-part id="P${index + 1}"><part-name>Part ${index + 1}</part-name>${head}</score-part>`).join('')}</part-list>${
  parts.map((content, index) => `<part id="P${index + 1}">${content}</part>`).join('')}</score-partwise>`;
const again = (score: Score) => parseMusicXML(serializeMusicXML(score));
const starts = (score: Score) => score.measures.map((measure) => String(measure.onsetQuarters));

describe('what MusicXML programs write', () => {
  it('takes a key without a mode into a score that JSON can carry', () => {
    const score = parseMusicXML(file([bar(attributes('<key><fifths>0</fifths><mode>none</mode></key>') + note('C4', 4))]));
    expect(score.measures[0].keySignature).toEqual({fifths: 0});
    expect(JSON.stringify(scoreFromJSON(JSON.parse(JSON.stringify(score))))).toBe(JSON.stringify(score));
  });

  it('plays the drum an unpitched note names', () => {
    const drum = (id: string) => `<note><unpitched><display-step>C</display-step><display-octave>5</display-octave></unpitched><duration>2</duration><instrument id="${id}"/></note>`;
    const head = ['a', 'b'].map((id) => `<score-instrument id="${id}"><instrument-name>${id}</instrument-name></score-instrument>`).join('')
      + '<midi-instrument id="a"><midi-channel>10</midi-channel><midi-unpitched>37</midi-unpitched></midi-instrument><midi-instrument id="b"><midi-channel>10</midi-channel><midi-unpitched>43</midi-unpitched></midi-instrument>';
    const score = parseMusicXML(file([bar(attributes() + drum('a') + drum('b'))], [head]));
    const keys = (one: Score) => one.parts[0].notes.map((each) => soundingPitch(each, one.parts[0]).midi);
    expect(keys(score)).toEqual([36, 42]);
    expect(keys(again(score))).toEqual([36, 42]);
  });

  it('keeps a cue note on the page and does not play it', () => {
    const cue = '<note><cue/><pitch><step>G</step><octave>5</octave></pitch><duration>4</duration><voice>2</voice></note>';
    const score = parseMusicXML(file([bar(`${attributes()}${note('G4', 4, '<voice>1</voice>')}<backup><duration>4</duration></backup>${cue}`)]));
    for (const one of [score, again(score), scoreFromJSON(JSON.parse(JSON.stringify(score)))]) {
      expect(one.notes.map((each) => [each.pitch.toString(), each.cue])).toEqual([['G4', undefined], ['G5', true]]);
    }
    expect(new ScoreTimeline(score).prepare().map(({midi}) => midi)).toEqual([67]);
    expect(parseMIDI(serializeMIDI(score).buffer as ArrayBuffer).notes).toHaveLength(1);
  });

  it('gives every voice the loudness written before it in time, not before it in the file', () => {
    const mark = (level: string, sound = '') => `<direction><direction-type><dynamics><${level}/></dynamics></direction-type>${sound}</direction>`;
    const score = parseMusicXML(file([bar(`${attributes()}${mark('p')}${note('C5', 2, '<voice>1</voice>')}${mark('f', '<sound dynamics="100"/>')}${note('D5', 1, '<voice>1</voice>')}${mark('sfz')}${note('E5', 1, '<voice>1</voice>')}<backup><duration>4</duration></backup>${note('C4', 1, '<voice>2</voice>')}${note('D4', 1, '<voice>2</voice>')}${note('E4', 2, '<voice>2</voice>')}`)
      + bar(note('C5', 2) + note('C5', 2, '', ' dynamics="50"'), 2)]));
    const levels = (one: Score) => one.notes.map((each) => `${each.pitch}:${each.velocity}`).sort();
    expect(levels(score)).toEqual(['C4:49', 'C5:45', 'C5:49', 'C5:90', 'D4:49', 'D5:90', 'E4:90', 'E5:112']);
    expect(levels(again(score))).toEqual(levels(score));
  });

  it('reads the music of a file whose loudness or meter is left blank, as before', () => {
    const blank = attributes('', '<time><beats></beats><beat-type></beat-type></time>');
    const score = parseMusicXML(file([bar(`${blank}<sound dynamics=""/>${note('C4', 2, '', ' dynamics="loud"')}<sound dynamics="x"/>${note('D4', 2, '', ' dynamics=""')}`)]));
    expect(score.timeMap.meters[0].timeSignature).toEqual({numerator: 4, denominator: 4});
    expect(score.notes.map((each) => [each.pitch.toString(), each.velocity])).toEqual([['C4', 80], ['D4', 80]]);
  });

  it('keeps the syllables of a word together', () => {
    const lyric = (text: string, syllabic: string, number = 1) => `<lyric number="${number}"><syllabic>${syllabic}</syllabic><text>${text}</text></lyric>`;
    const {score, diagnostics} = parseMusicXMLDetailed(file([bar(attributes()
      + note('C4', 1, lyric('zwei', 'single', 2) + lyric('Mi', 'begin')) + note('D4', 1, lyric('se', 'end')) + note('E4', 1, lyric('rag -', 'single'))
      + note('F4', 1, '<lyric><syllabic>end</syllabic><text>ti</text><elision>‿</elision><syllabic>begin</syllabic><text>a</text></lyric>'))]));
    const words = ['Mi-', 'se', 'rag -', 'ti‿a-'];
    expect(score.notes.map((each) => each.lyric)).toEqual(words);
    expect(again(score).notes.map((each) => each.lyric)).toEqual(words);
    expect(diagnostics.map(({code}) => code)).toEqual(['musicxml-lyric-verses-ignored']);
  });

  it('plays repeats, first, second and third endings, also without a written start', () => {
    const ending = (number: string, type: string, repeat = '') => `<barline location="${type === 'start' ? 'left' : 'right'}"><ending number="${number}" type="${type}"/>${repeat}</barline>`;
    const back = '<repeat direction="backward"/>';
    const score = parseMusicXML(file([
      bar(attributes() + note('C4', 4), 1) + bar(ending('1', 'start') + note('D4', 4) + ending('1', 'stop', back), 2)
      + bar(ending('2', 'start') + note('E4', 4) + ending('2', 'stop', back), 3) + bar(ending('3', 'start') + note('F4', 4) + ending('3', 'stop'), 4)]));
    const played = (one: Score) => expandRepeats(one).notes.map((each) => each.pitch.toString()).join(' ');
    expect(played(score)).toBe('C4 D4 C4 E4 C4 F4');
    expect(played(again(score))).toBe('C4 D4 C4 E4 C4 F4');
  });

  it('plays a note that is tied from a grace note, and one tie from voice to voice', () => {
    const grace = `<note><grace/>${pitch('C4')}<tie type="start"/><voice>1</voice></note>`;
    const score = parseMusicXML(file([bar(attributes() + grace + note('C4', 2, '<tie type="stop"/><voice>1</voice>') + note('E4', 2, '<tie type="start"/><voice>2</voice>'))
      + bar(note('E4', 4, '<tie type="stop"/><voice>1</voice>'), 2)]));
    const sounds = (one: Score) => new ScoreTimeline(one).prepare().map(({midi, start, end}) => [midi, start, end]);
    expect(sounds(score)).toEqual([[60, 0, 1], [64, 1, 4]]);
    expect(sounds(again(score))).toEqual(sounds(score));
    expect(parseMIDI(serializeMIDI(score).buffer as ArrayBuffer).notes.map((each) => String(each.duration.quarters))).toEqual(['2', '6']);
  });

  it('reads the tempo another part than the first states', () => {
    const score = parseMusicXML(file([bar(attributes() + note('C4', 4)), bar(`${attributes()}<sound tempo="72"/>${note('C3', 4)}`)]));
    expect(score.timeMap.tempi.map(({bpm}) => bpm)).toEqual([72]);
  });

  it('gives a bar the length of the part that fills it', () => {
    const empty = bar('', 2);
    const score = parseMusicXML(file([bar(attributes() + note('C4', 4)) + empty + bar(note('D4', 4), 3), bar(attributes() + note('C3', 4)) + bar(note('E3', 4), 2) + bar(note('F3', 4), 3)]));
    expect(starts(score)).toEqual(['0', '4', '8']);
    expect(score.parts.map((part) => String(part.notes.at(-1)!.onsetQuarters))).toEqual(['8', '8']);
    // Without a single note a bar is as long as its meter.
    expect(starts(parseMusicXML(file([bar(attributes()) + bar(note('C4', 4), 2)])))).toEqual(['0', '4']);
  });

  it('adds up a meter written as a sum', () => {
    const score = parseMusicXML(file([bar(attributes('', '<time><beats>3+2</beats><beat-type>8</beat-type></time>'), 1) + bar(note('C4', 2), 2)]));
    expect(score.timeMap.meters[0].timeSignature).toEqual({numerator: 5, denominator: 8});
    expect(starts(score)).toEqual(['0', '5/2']);
  });

  it('rounds a quarter tone to a key and says so', () => {
    const {score, diagnostics} = parseMusicXMLDetailed(file([bar(attributes() + note('C0.54', 2) + note('C14', 2))]));
    expect(score.notes.every((each) => Number.isInteger(each.pitch.midi))).toBe(true);
    expect(diagnostics.map(({code}) => code)).toEqual(['musicxml-microtone-rounded']);
  });

  it('keeps the key a transposing part is written in beside the key that sounds', () => {
    const key = (fifths: number) => `<key><fifths>${fifths}</fifths></key>`;
    const transpose = '<transpose><diatonic>-1</diatonic><chromatic>-2</chromatic></transpose>';
    const clarinet = `<attributes><divisions>1</divisions>${key(-1)}<time><beats>4</beats><beat-type>4</beat-type></time>${transpose}</attributes>`;
    const score = parseMusicXML(file([bar(clarinet + note('C5', 4)), bar(attributes(key(-3)) + note('C3', 4))]));
    for (const one of [score, again(score)]) {
      expect(one.measures[0].keySignature?.fifths).toBe(-3);
      expect(one.parts[0].keyChanges).toEqual([{onsetQuarters: Rational.ZERO, keySignature: {fifths: -1}}]);
      expect(soundingPitch(one.parts[0].notes[0], one.parts[0]).midi).toBe(70);
      expect(one.parts[1].keyChanges).toBeUndefined();
    }
    expect(JSON.stringify(scoreFromJSON(JSON.parse(JSON.stringify(score))))).toBe(JSON.stringify(score));
  });

  it.each([
    ['a clarinet in B flat', -1, -2, 0, 2, 0], ['a horn in F', -4, -7, 0, 1, 0], ['an alto saxophone', -5, -9, 0, 6, 3],
    ['a clarinet in A', -2, -3, 0, -4, -1], ['a tenor saxophone', -1, -2, -1, -5, 5], ['a guitar', 0, 0, -1, 4, 4],
  ])('works out the key that sounds from %s alone', (_, diatonic, chromatic, octaves, written, sounding) => {
    const inside = `<key><fifths>${written}</fifths></key><time><beats>4</beats><beat-type>4</beat-type></time><transpose><diatonic>${diatonic}</diatonic><chromatic>${chromatic}</chromatic><octave-change>${octaves}</octave-change></transpose>`;
    const score = parseMusicXML(file([bar(attributes(inside, '') + note('C5', 4))]));
    for (const one of [score, again(score)]) {
      expect(one.measures[0].keySignature?.fifths).toBe(sounding);
      expect(one.parts[0].keyChanges?.map(({keySignature}) => keySignature.fifths)).toEqual(written === sounding ? undefined : [written]);
    }
    expect(serializeMusicXML(score)).toContain(`<fifths>${written}</fifths>`);
    expect(parseMIDI(serializeMIDI(score).buffer as ArrayBuffer).measures[0].keySignature?.fifths).toBe(sounding);
  });

  it('takes the key that sounds from a guitar before a clarinet', () => {
    const inside = (fifths: number, transpose: string) => attributes(`<key><fifths>${fifths}</fifths></key><time><beats>4</beats><beat-type>4</beat-type></time><transpose>${transpose}</transpose>`, '');
    const score = parseMusicXML(file([bar(inside(2, '<chromatic>-2</chromatic>') + note('D5', 4)), bar(inside(0, '<chromatic>0</chromatic><octave-change>-1</octave-change>') + note('C4', 4))]));
    expect(score.measures[0].keySignature?.fifths).toBe(0);
    expect(score.parts.map((part) => part.keyChanges?.[0].keySignature.fifths)).toEqual([2, undefined]);
  });

  it('writes a key that a part changes inside a bar at the next one', () => {
    const plain = parseMusicXML(file([bar(attributes('<key><fifths>0</fifths></key>') + note('C4', 4)) + bar(note('D4', 4), 2)]));
    const data = JSON.parse(JSON.stringify(plain));
    data.parts[0].keyChanges = [{onsetQuarters: [0, 1], keySignature: {fifths: 1}}, {onsetQuarters: [2, 1], keySignature: {fifths: 3}}];
    expect([...serializeMusicXML(scoreFromJSON(data)).matchAll(/<fifths>(\d)/g)].map(([, fifths]) => fifths)).toEqual(['1', '3']);
  });

  it.each(['0', '-1', '1.5', 'left'])('leaves out a staff numbered "%s" and says so, in a score that JSON can carry', (staff) => {
    const words = `<direction><direction-type><words>dolce</words></direction-type><staff>${staff}</staff></direction>`;
    const clef = `<clef number="${staff}"><sign>F</sign><line>4</line></clef>`;
    const {score, diagnostics} = parseMusicXMLDetailed(file([bar(attributes(clef) + words + note('C4', 2, `<staff>${staff}</staff>`) + note('D4', 2, '<staff>2</staff>'), 3)]));
    const [part] = score.parts;
    expect([part.notes.map(each => each.staff), part.staves]).toEqual([[undefined, 2], 2]);
    expect([part.directions?.map(each => each.staff), part.clefChanges?.map(each => each.staff)]).toEqual([[undefined], [1]]);
    expect(diagnostics).toEqual([expect.objectContaining({code: 'musicxml-staff-ignored', location: {partId: 'P1', measureNumber: 3}, message: expect.stringContaining('3 occurrences')})]);
    expect(JSON.stringify(scoreFromJSON(JSON.parse(JSON.stringify(score))))).toBe(JSON.stringify(score));
  });

  it('carries slurs of any number through JSON', () => {
    const slur = (type: string) => `<notations><slur type="${type}" number="9"/></notations>`;
    const score = parseMusicXML(file([bar(attributes() + note('C4', 2, slur('start')) + note('D4', 2, slur('stop')))]));
    expect(JSON.stringify(scoreFromJSON(JSON.parse(JSON.stringify(score))))).toBe(JSON.stringify(score));
  });
});

describe('what other programs read of a written file', () => {
  it('fills a bar that ends in silence, and takes no rest for it when read again', () => {
    const score = parseMusicXML(file([bar(`${attributes()}${note('C4', 1)}<forward><duration>3</duration></forward>`) + bar('', 2) + bar(note('D4', 4), 3)]));
    const xml = serializeMusicXML(score);
    const total = [...xml.matchAll(/<duration>(\d+)<\/duration>/g)].reduce((sum, [, ticks]) => sum + Number(ticks), 0);
    expect(total).toBe(12 * 480);
    expect(xml).toMatch(/<rest measure="yes"\/>/);
    expect(xml).not.toContain('<forward>');
    expect(parseMusicXML(xml).notes).toHaveLength(2);
    expect(starts(parseMusicXML(xml))).toEqual(['0', '4', '8']);
  });

  it('uses ids that XML allows, whatever the ids of the score are', () => {
    const score = parseMusicXML(file([bar(attributes() + note('C4', 4)), bar(attributes() + note('C3', 4))]));
    const data = JSON.parse(JSON.stringify(score).replaceAll('"P1"', '"1 a"').replaceAll('"P2"', '"track:2"'));
    const ids = [...serializeMusicXML(scoreFromJSON(data)).matchAll(/<(?:score-part|part) id="([^"]*)"/g)].map(([, id]) => id);
    expect(ids).toHaveLength(4);
    expect(ids.every((id) => /^[A-Za-z_][\w.-]*$/.test(id))).toBe(true);
    expect(ids.slice(0, 2)).toEqual(ids.slice(2));
    expect(new Set(ids).size).toBe(2);
  });

  it('writes a score of thousands of bars without reading all its notes for each of them', () => {
    const builder = new ScoreBuilder();
    const part = builder.addPart({id: PartId('P1'), name: 'Long'});
    for (let index = 0; index < 24_000; index += 1) builder.addNote(part, {
      id: NoteId(`n${index}`), pitch: Pitch.fromMidi(48 + index % 24), voice: VoiceId('1'), onsetQuarters: new Rational(index, 2), duration: new Duration({base: new Rational(1, 2)}),
    });
    const score = builder.build();
    const {gt} = Rational.prototype;
    let compared = 0;
    Rational.prototype.gt = function (other) { compared += 1; return gt.call(this, other); };
    let xml: string;
    try { xml = serializeMusicXML(score); } finally { Rational.prototype.gt = gt; }
    // It was 72 million when every bar went through the 24,000 notes.
    expect(compared).toBeLessThan(200_000);
    expect(xml.split('<pitch>')).toHaveLength(24_001);
    expect(xml.split('<measure ')).toHaveLength(3_001);
  });

  it('writes a place no 480th part of a quarter can hold', () => {
    const score = parseMusicXML(file([bar(`<attributes><divisions>1024</divisions><time><beats>1</beats><beat-type>4</beat-type></time></attributes>${note('C4', 3)}${note('D4', 1021)}`)]));
    expect(again(score).notes.map((each) => String(each.duration.quarters))).toEqual(['3/1024', '1021/1024']);
  });
});
