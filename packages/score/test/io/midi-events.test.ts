import {describe, expect, it} from 'vitest';
import {Duration, Pitch, Rational, ScoreBuilder, VoiceId, mergedTiedNotes, soundingPitch, type Score} from '../../src/core';
import {parseABC, parseMIDI, parseMIDIDetailed, parseMusicXML, serializeMIDI, serializeMusicXML} from '../../src/io';

/** A MIDI file from `[tick, ...bytes]` per event, written here so that reader and writer are not tested by each other. */
function midi(ppq: number, ...tracks: number[][][]): ArrayBuffer {
  const variable = (value: number): number[] => value < 128 ? [value] : [...variable(value >> 7).map((byte) => byte | 128), value & 127];
  const chunks = tracks.map((events) => {
    let at = 0;
    const body = [...events].sort((left, right) => left[0] - right[0]).flatMap(([tick, ...data]) => { const delta = tick - at; at = tick; return [...variable(delta), ...data]; });
    body.push(0, 0xff, 0x2f, 0);
    return [0x4d, 0x54, 0x72, 0x6b, body.length >> 24, body.length >> 16 & 255, body.length >> 8 & 255, body.length & 255, ...body];
  });
  return new Uint8Array([0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 1, 0, tracks.length, ppq >> 8, ppq & 255, ...chunks.flat()]).buffer;
}
const name = (text: string, kind = 3): number[] => [0, 0xff, kind, text.length, ...[...text].map((letter) => letter.charCodeAt(0))];
const note = (from: number, to: number, key: number, channel = 0, velocity = 80): number[][] => [[from, 0x90 + channel, key, velocity], [to, 0x80 + channel, key, 0]];
const rewrite = (score: Score): Score => parseMIDI(serializeMIDI(score).buffer as ArrayBuffer);
const listed = (score: Score) => score.parts.map((part) => [part.name, part.midiChannel, part.midiProgram, part.notes.map((one) => `${one.onsetQuarters} ${one.duration.quarters} ${soundingPitch(one, part).midi}`)]);

describe('the sounds of a MIDI file', () => {
  it('keeps a note that is held while the program of its channel changes', () => {
    const score = parseMIDI(midi(480, [name('Timpani'), [0, 0xc0, 47], ...note(0, 960, 45), [480, 0xc0, 48], ...note(960, 1440, 60)]));
    expect(score.notes).toHaveLength(2);
    expect(listed(score)).toEqual([['Timpani', 0, 47, ['0 2 45']], ['Timpani', 0, 48, ['2 1 60']]]);
    expect(listed(rewrite(score))).toEqual(listed(score));
  });

  it('makes no part of a track that only sets the program of a channel another track plays', () => {
    const score = parseMIDI(midi(480, [name('Song'), [0, 0xc1, 40]], [name('Violin'), ...note(0, 480, 72, 1)]));
    expect(score.metadata.title).toBe('Song');
    expect(listed(score)).toEqual([['Violin', 1, 40, ['0 1 72']]]);
  });

  it('lets each of two equal notes that overlap end in the order they began', () => {
    const score = parseMIDI(midi(480, [...note(0, 480, 60), ...note(240, 960, 60)]));
    expect(listed(score)[0][3]).toEqual(['0 1 60', '1/2 3/2 60']);
    expect(listed(rewrite(score))).toEqual(listed(score));
  });

  it('gives a note that ends on the tick of its begin that tick to be heard in, as it is written', () => {
    const score = parseMIDI(midi(480, [...note(480, 480, 36, 9), ...note(960, 1440, 38, 9)]));
    expect(listed(score)[0][3]).toEqual(['1 1/480 36', '2 1 38']);
    expect(score.notes.map(one => one.performed!.durationSec)).toEqual([expect.closeTo(0.5 / 480, 9), expect.closeTo(0.5, 9)]);
  });

  it('keeps two equal notes apart that overlap across bars, also through the ties of MusicXML', () => {
    const score = parseMIDI(midi(480, [...note(0, 2400, 60), ...note(960, 5760, 60), ...note(1200, 1440, 60)]));
    const joined = (one: Score) => mergedTiedNotes(one.parts[0]).map(({onsetQuarters, durationQuarters}) => `${onsetQuarters} ${durationQuarters}`).sort();
    expect(joined(score)).toEqual(['0 3', '2 3', '5/2 19/2']);
    expect(joined(parseMusicXML(serializeMusicXML(score)))).toEqual(joined(score));
  });

  it('writes places 480 parts of a quarter cannot hold exactly', () => {
    const score = parseMIDI(midi(960, [...note(1, 137, 60), ...note(137, 960, 62)]));
    expect(listed(score)[0][3]).toEqual(['1/960 17/120 60', '137/960 823/960 62']);
    expect(listed(rewrite(score))).toEqual(listed(score));
  });

  it('writes a drum by its key on the channel of the drums', () => {
    const builder = new ScoreBuilder();
    const part = builder.addPart({id: builder.newPartId(), name: 'Kit'});
    builder.addNote(part, {id: builder.newNoteId(), pitch: Pitch.parse('C5'), unpitched: true, percussion: 38, onsetQuarters: Rational.ZERO, duration: Duration.quarter(), voice: VoiceId(`${part}-v1`)});
    const [kit] = rewrite(builder.build()).parts;
    expect([kit.midiChannel, soundingPitch(kit.notes[0], kit).midi]).toEqual([9, 38]);
  });
});

describe('a MIDI file that was cut off', () => {
  const whole = new Uint8Array(midi(480, [name('One'), ...note(0, 480, 60), ...note(480, 960, 62)], [name('Two'), ...note(0, 480, 50), ...note(480, 960, 52)]));
  const read = (bytes: Uint8Array) => { const {score, diagnostics} = parseMIDIDetailed(bytes.slice().buffer); return [score.parts.map((part) => part.notes.length), diagnostics.map(({code}) => code)]; };

  it('gives the notes before the cut, and says that something is missing', () => {
    expect(read(whole)).toEqual([[2, 2], []]);
    // Only the end of the track is gone, then the end of its last note, then that note.
    expect(read(whole.slice(0, -4))).toEqual([[2, 2], ['midi-track-incomplete']]);
    expect(read(whole.slice(0, -9))).toEqual([[2, 2], ['midi-track-incomplete', 'midi-note-end-missing']]);
    expect(read(whole.slice(0, -10))).toEqual([[2, 1], ['midi-track-incomplete']]);
  });

  it('is refused where nothing is left of its tracks', () => {
    expect(() => parseMIDI(whole.slice(0, 23).buffer)).toThrow(/not a valid MIDI file/);
    expect(() => parseMIDI(whole.slice(0, 14).buffer)).toThrow(Error);
  });
});

describe('the time, bars and keys of a MIDI file', () => {
  const file = midi(480,
    [[0, 0xff, 0x51, 3, 0x06, 0x05, 0xf0], [0, 0xff, 0x58, 4, 3, 2, 24, 8], [0, 0xff, 0x59, 2, 0xfd, 0], [2880, 0xff, 0x58, 4, 2, 2, 24, 8], [2880, 0xff, 0x59, 2, 1, 1]],
    [...note(0, 1440, 70), ...note(1440, 2880, 63), ...note(2880, 3840, 66)]);

  it('lays out the bars of its meters, with its keys', () => {
    const {score, diagnostics} = parseMIDIDetailed(file);
    expect(score.measures.map((bar) => [String(bar.onsetQuarters), String(bar.durationQuarters), bar.keySignature?.fifths, bar.keySignature?.mode])).toEqual([
      ['0', '3', -3, 'major'], ['3', '3', undefined, undefined], ['6', '2', 1, 'minor'],
    ]);
    expect(diagnostics).toEqual([]);
  });

  it('writes a meter for a pickup and for a bar of another length, and the usual one behind it', () => {
    const score = parseABC('X:1\nL:1/4\nM:4/4\nK:C\nG|cdef|gfedc|cdef|[M:3/4]cd|cde|c|');
    const again = parseMIDI(serializeMIDI(score).buffer as ArrayBuffer);
    expect(again.measures.map((bar) => bar.durationQuarters.toFloat())).toEqual([1, 4, 5, 4, 2, 3, 1]);
    expect(again.timeMap.meters.map(({atQuarters, timeSignature}) => `${timeSignature.numerator}/${timeSignature.denominator}@${atQuarters}`))
      .toEqual(['1/4@0', '4/4@1', '5/4@5', '4/4@10', '2/4@14', '3/4@16', '1/4@19']);
    // Written again it is the same: a bar that the next meter cuts short needs none of its own.
    expect(serializeMIDI(again)).toEqual(serializeMIDI(parseMIDI(serializeMIDI(again).buffer as ArrayBuffer)));
  });

  it('spells its keys by the key signature', () => {
    expect(parseMIDI(file).notes.map(({pitch}) => pitch.toString())).toEqual(['Bb4', 'Eb4', 'F#4']);
  });

  it('writes the microseconds of its tempo and its keys again', () => {
    const again = rewrite(parseMIDI(file));
    expect(60_000_000 / again.timeMap.tempi[0].bpm).toBeCloseTo(394_736, 6);
    expect(again.measures.map((bar) => bar.keySignature?.fifths)).toEqual([-3, undefined, 1]);
  });

  it('moves a key signature inside a bar to the next bar and says so', () => {
    const {score, diagnostics} = parseMIDIDetailed(midi(480, [[480, 0xff, 0x59, 2, 2, 0], ...note(0, 3840, 60)]));
    expect(score.measures.map((bar) => bar.keySignature?.fifths)).toEqual([undefined, 2]);
    expect(diagnostics.map(({code}) => code)).toEqual(['midi-key-signature-moved']);
  });

  it('reads and writes the lyrics of its notes', () => {
    const lyric = (tick: number, word: string) => [tick, ...name(word, 5).slice(1)];
    const score = parseMIDI(midi(480, [lyric(0, 'Mi-'), lyric(480, 'se'), ...note(0, 480, 60), ...note(480, 960, 62)]));
    expect(score.notes.map((one) => one.lyric)).toEqual(['Mi-', 'se']);
    expect(rewrite(score).notes.map((one) => one.lyric)).toEqual(['Mi-', 'se']);
  });
});
