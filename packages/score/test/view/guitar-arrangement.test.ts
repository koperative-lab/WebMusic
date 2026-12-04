import {describe, expect, it} from 'vitest';
import {Duration, NoteId, PartId, Pitch, Rational, ScoreBuilder, VoiceId, type NoteData, type Score} from '../../src/core';
import {arrangeForGuitar} from '../../src/view/core/guitar-arrangement';
import {layoutGuitarTab} from '../../src/view/render/renderers/tab';
import {loadArabesqueMxlFixture} from '../arabesque-fixture';

/** Notes as `[pitch, onset, quarters, extra?]`, one part, one voice. */
function score(notes: readonly (readonly [string, number, number, Partial<NoteData>?])[]): Score {
  const builder = new ScoreBuilder();
  const part = PartId('guitar');
  builder.addPart({id: part, name: 'Guitar'});
  notes.forEach(([pitch, at, length, extra], index) => builder.addNote(part, {id: NoteId(`n${index}`), pitch: Pitch.parse(pitch),
    onsetQuarters: Rational.from(at), duration: new Duration({base: length}), voice: VoiceId('v'), ...extra}));
  return builder.build();
}

const shapeOf = (arrangement: ReturnType<typeof arrangeForGuitar>, ids: readonly string[]) =>
  Array.from({length: 6}, (_unused, string) => {
    const position = ids.map((id) => arrangement.positions.get(`guitar/${id}`)).find((each) => each?.string === string);
    return position ? String(position.fret) : 'x';
  }).join('');

describe('arrangeForGuitar', () => {
  it('plays a struck C chord as the open shape: x32010', () => {
    const arrangement = arrangeForGuitar(score([['C3', 0, 4], ['E3', 0, 4], ['G3', 0, 4], ['C4', 0, 4], ['E4', 0, 4]]));
    expect(shapeOf(arrangement, ['n0', 'n1', 'n2', 'n3', 'n4'])).toBe('x32010');
    expect(arrangement.omitted).toEqual([]);
  });

  it('holds one shape through an arpeggio, as a hand does, and keeps each ringing note on its own string', () => {
    const arpeggio = score([['C3', 0, 4], ['E3', 0.5, 3.5], ['G3', 1, 3], ['C4', 1.5, 2.5], ['E4', 2, 2], ['C4', 2.5, 1.5], ['G3', 3, 1], ['E3', 3.5, 0.5]]);
    const arrangement = arrangeForGuitar(arpeggio);
    expect(shapeOf(arrangement, ['n0', 'n1', 'n2', 'n3', 'n4'])).toBe('x32010');
    // The returning notes take the strings they took on the way up.
    expect(arrangement.positions.get('guitar/n5')).toMatchObject({string: 4, fret: 1});
    expect(arrangement.positions.get('guitar/n7')).toMatchObject({string: 2, fret: 2});
    const shape = arrangement.shapeAt(2.2);
    expect(shape?.positions).toHaveLength(8);
    expect(arrangement.shapes).toHaveLength(1);
  });

  it('plays a quick rising arpeggio in one position across the strings, not up one string', () => {
    // A–C#–E–A–C#–E in triplet eighths, none left ringing.
    const notes = ['A3', 'C#4', 'E4', 'A4', 'C#5', 'E5'].map((pitch, index) => [pitch, index / 3, 1 / 3] as [string, number, number]);
    const arrangement = arrangeForGuitar(score(notes));
    const placed = notes.map((_note, index) => arrangement.positions.get(`guitar/n${index}`)!);
    expect(new Set(placed.map((position) => position.string)).size).toBeGreaterThanOrEqual(4);
    expect(arrangement.shapes).toHaveLength(1);
    const fretted = placed.filter((position) => position.fret > 0).map((position) => position.fret);
    expect(Math.max(...fretted) - Math.min(...fretted)).toBeLessThanOrEqual(3);
  });

  it('plays a note where the score says, and keeps a hammered note on the string of the note before (DEC-130)', () => {
    const placed = arrangeForGuitar(score([['E4', 0, 1, {guitar: {string: 2, fret: 5}}], ['B3', 1, 1, {guitar: {string: 3}}]]));
    expect(placed.positions.get('guitar/n0')).toMatchObject({string: 4, fret: 5, technique: {string: 2, fret: 5}});
    expect(placed.positions.get('guitar/n1')).toMatchObject({string: 3, fret: 4});
    // Placed notes are played even where the hand would rather not reach, and two of them never share a string.
    const reach = arrangeForGuitar(score([['C3', 0, 1, {guitar: {string: 5, fret: 3}}], ['E5', 0, 1, {guitar: {string: 1, fret: 12}}],
      ['A4', 1, 1], ['E4', 2, 1, {guitar: {string: 1, fret: 0}}], ['B3', 2, 1, {guitar: {string: 1, fret: 0}}]]));
    expect(['n0', 'n1'].map((id) => reach.positions.get(`guitar/${id}`)?.fret)).toEqual([3, 12]);
    expect(reach.omitted).toHaveLength(1);
    // A string the tuning lacks is no place: the note is arranged as any other.
    expect(arrangeForGuitar(score([['E4', 0, 1, {guitar: {string: 7}}]])).positions.get('guitar/n0')).toMatchObject({string: 5, fret: 0});
    // B3 alone is the open B string; hammered from A3 it is the fourth fret of A3's string.
    const plain = arrangeForGuitar(score([['A3', 0, 1], ['B3', 1, 1]]));
    expect(plain.positions.get('guitar/n1')).toMatchObject({string: 4, fret: 0});
    const hammered = arrangeForGuitar(score([['A3', 0, 1], ['B3', 1, 1, {guitar: {from: 'hammer-on'}}]]));
    const [a, b] = ['n0', 'n1'].map((id) => hammered.positions.get(`guitar/${id}`)!);
    expect(a.string).toBe(b.string);
    expect([b.fret - a.fret, b.from]).toEqual([2, 'hammer-on']);
  });

  it('reads a slur joining two notes on one string as a hammer-on going up and a pull-off coming down', () => {
    const slurred = arrangeForGuitar(score([['E4', 0, 0.5, {slur: 'start'}], ['F#4', 0.5, 0.5], ['E4', 1, 0.5, {slur: 'stop'}], ['F#4', 1.5, 0.5]]));
    const at = (id: string) => slurred.positions.get(`guitar/${id}`)!;
    expect([at('n0'), at('n1'), at('n2')].map((position) => `${position.string}:${position.fret}`)).toEqual(['5:0', '5:2', '5:0']);
    expect([at('n0').from, at('n1').from, at('n2').from, at('n3').from]).toEqual([undefined, 'hammer-on', 'pull-off', undefined]);
    // A gap between the notes is no legato.
    const detached = arrangeForGuitar(score([['E4', 0, 0.25, {slur: 'start'}], ['F#4', 0.5, 0.5, {slur: 'stop'}]]));
    expect(detached.positions.get('guitar/n1')!.from).toBeUndefined();
  });

  it('moves a note out of range by octaves, or leaves it out when told not to', () => {
    const low = score([['C1', 0, 1], ['A2', 1, 1]]);
    expect(arrangeForGuitar(low).positions.get('guitar/n0')).toMatchObject({midi: 48, fold: 2});
    expect(arrangeForGuitar(low, {foldOctaves: false}).omitted).toEqual(['guitar/n0']);
    // Seven notes struck together: six strings take six, and the bass and the top stay.
    const crowded = arrangeForGuitar(score(['E2', 'A2', 'D3', 'G3', 'B3', 'E4', 'C4'].map((pitch) => [pitch, 0, 1] as [string, number, number])));
    expect([crowded.positions.size, crowded.omitted.length]).toEqual([6, 1]);
    expect(crowded.positions.get('guitar/n0')).toBeDefined();
    expect(crowded.positions.get('guitar/n5')).toBeDefined();
  });

  it('arranges Arabesque No. 1 whole: every note placed or accounted for, no two struck together on one string, the hand within reach', async () => {
    const arabesque = await loadArabesqueMxlFixture();
    const started = performance.now();
    const arrangement = arrangeForGuitar(arabesque);
    expect(performance.now() - started).toBeLessThan(4000);
    const pitched = arabesque.parts.flatMap((part) => part.notes.filter((note) => note.pitch && !note.rest && !note.grace));
    expect(arrangement.positions.size + arrangement.omitted.length).toBeGreaterThanOrEqual(pitched.length);
    const byStart = new Map<number, number[]>();
    for (const position of arrangement.positions.values()) {
      expect(position.fret).toBeGreaterThanOrEqual(0);
      expect(position.fret).toBeLessThanOrEqual(19);
      byStart.set(position.startQuarters, [...(byStart.get(position.startQuarters) ?? []), position.string]);
    }
    for (const strings of byStart.values()) expect(new Set(strings).size).toBe(strings.length);
    // Most of it is played: a piano piece loses only what six strings cannot hold at once.
    expect(arrangement.positions.size / pitched.length).toBeGreaterThan(0.85);
    for (const shape of arrangement.shapes) {
      const fretted = shape.positions.filter((position) => position.fret > 0).map((position) => position.fret);
      if (fretted.length) expect(Math.max(...fretted) - Math.min(...fretted)).toBeLessThanOrEqual(5);
    }
    // The hand holds positions: far fewer shapes than the piece has bars' worth of moments, and short shifts.
    const travel = arrangement.shapes.slice(1).reduce((sum, shape, index) => sum + Math.abs(shape.position - arrangement.shapes[index]!.position), 0);
    expect(arrangement.shapes.length).toBeLessThan(arabesque.measures.length * 3);
    expect(travel / arrangement.shapes.length).toBeLessThan(2.2);
  });

  it('lays the arrangement of Arabesque No. 1 out as tablature No. 1: every arranged note in one column of its own bar', async () => {
    const arabesque = await loadArabesqueMxlFixture();
    const arrangement = arrangeForGuitar(arabesque);
    const layout = layoutGuitarTab(arabesque, arrangement);
    expect(layout.bars).toHaveLength(arabesque.measures.length);
    const drawn = layout.bars.flatMap((bar) => bar.columns.flatMap((column) => column.positions.map((position) => {
      expect(position.startQuarters).toBeGreaterThanOrEqual(bar.start - 1e-9);
      return `${position.partId}/${position.noteId}`;
    })));
    expect(new Set(drawn).size).toBe(arrangement.positions.size);
    expect(drawn).toHaveLength(arrangement.positions.size);
    // Arabesque's triplets are written as triplets under the strings.
    expect(layout.bars.some((bar) => bar.columns.some((column) => column.rhythm.triplet))).toBe(true);
  });
});
