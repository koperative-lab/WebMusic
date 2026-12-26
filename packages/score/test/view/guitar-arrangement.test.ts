import {describe, expect, it} from 'vitest';
import {Duration, NoteId, PartId, Pitch, Rational, ScoreBuilder, VoiceId, tieChains, type NoteData, type Score} from '../../src/core';
import {arrangeForGuitar} from '../../src/view/core/guitar-arrangement';
import {layoutGuitarTab} from '../../src/view/render/renderers/tab';
import {ScoreTimeline} from '../../src/play/headless/score-timeline';
import {scoreToNoteSequence} from '../../src/view/core/note-sequence';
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

  it('holds a tied note on one string and fret, whatever is struck meanwhile', () => {
    const place = (arrangement: ReturnType<typeof arrangeForGuitar>, id: string) => {
      const position = arrangement.positions.get(`guitar/${id}`);
      return position && `${position.string}:${position.fret}`;
    };
    // A5 needs the string E4 alone would be played on: E4 is put where it can ring on.
    const over = arrangeForGuitar(score([['E4', 0, 1, {tie: 'start'}], ['E4', 1, 1, {tie: 'stop'}], ['A5', 1, 1]]));
    expect(over.omitted).toEqual([]);
    expect(place(over, 'n2')).toBe('5:17');
    expect(place(over, 'n0')).not.toMatch(/^5:/);
    expect(place(over, 'n1')).toBe(place(over, 'n0'));
    // The score's place on either part of a tie holds for all of it.
    const E4 = (first: Partial<NoteData>, second: Partial<NoteData>) =>
      arrangeForGuitar(score([['E4', 0, 1, {tie: 'start', ...first}], ['A2', 0.5, 0.5], ['E4', 1, 1, {tie: 'stop', ...second}]]));
    expect(['n0', 'n2'].map((id) => place(E4({guitar: {string: 3, fret: 9}}, {}), id))).toEqual(['3:9', '3:9']);
    expect(['n0', 'n2'].map((id) => place(E4({}, {guitar: {string: 3, fret: 9}}), id))).toEqual(['3:9', '3:9']);
    // A place written on each part is kept as written.
    expect(['n0', 'n2'].map((id) => place(E4({guitar: {string: 1}}, {guitar: {string: 2}}), id))).toEqual(['5:0', '4:5']);
    // A note the score puts on the held string is played there, and the tie let go.
    const taken = arrangeForGuitar(score([['E4', 0, 1, {tie: 'start', guitar: {string: 1}}], ['E4', 1, 1, {tie: 'stop'}], ['F#4', 1, 1, {guitar: {string: 1}}]]));
    expect([place(taken, 'n0'), place(taken, 'n1'), place(taken, 'n2')]).toEqual(['5:0', undefined, '5:2']);
    expect(taken.omitted).toEqual(['guitar/n1']);
    // A voice that strikes the tied pitch again strikes the string it is held on.
    const again = arrangeForGuitar(score([['E4', 0, 1, {tie: 'start', guitar: {string: 3}}], ['E4', 1, 1, {voice: VoiceId('w')}], ['E4', 1, 1, {tie: 'stop'}]]));
    expect([place(again, 'n1') ?? place(again, 'n2'), again.omitted.length]).toEqual(['3:9', 1]);
  });

  it('says where the strings sound: one place to a string, the last struck, a tie counting from its start', () => {
    const on = (string: number, tie?: NoteData['tie']): Partial<NoteData> => ({guitar: {string}, ...(tie ? {tie} : {})});
    const arrangement = arrangeForGuitar(score([['E4', 0, 2, on(1, 'start')], ['G4', 1, 2, on(1)], ['E4', 2, 2, on(1, 'stop')], ['C4', 1, 1, on(2)]]));
    const at = (quarters: number, notes?: string[]) => arrangement.soundingAt(quarters, notes).map((position) => position.noteId).sort();
    expect(at(0.5)).toEqual(['n0']);
    // G4 took the string from E4, and keeps it while E4's second part is written.
    expect(at(1.5)).toEqual(['n1', 'n3']);
    expect(at(2.5)).toEqual(['n1']);
    // Cut off there, E4 does not come back once G4 has ended.
    expect(at(3.5)).toEqual([]);
    expect(at(2.5, ['guitar/n0', 'guitar/n1'])).toEqual(['n1']);
    expect(at(2.5, ['guitar/n0'])).toEqual([]);
    expect(at(0.5, ['guitar/none'])).toEqual([]);
    // A player names a tie by its first note.
    const held = arrangeForGuitar(score([['E4', 0, 2, on(1, 'start')], ['E4', 2, 2, on(1, 'stop')], ['C4', 1, 1, on(2)]]));
    expect([1.5, 2.5].map((quarters) => held.soundingAt(quarters, ['guitar/n0']).map((position) => position.noteId))).toEqual([['n0'], ['n1']]);
  });

  it('sounds a tie on from the string its next part is written on, whatever that string played before', () => {
    const on = (string: number, tie?: NoteData['tie']): Partial<NoteData> => ({guitar: {string}, ...(tie ? {tie} : {})});
    const sounds = (moved: ReturnType<typeof arrangeForGuitar>, at: number) => moved.soundingAt(at, ['guitar/n0']).map((position) => `${position.string} ${position.noteId}`);
    const moved = arrangeForGuitar(score([['E4', 0, 2, on(1, 'start')], ['E4', 2, 2, on(2, 'stop')], ['C4', 1, 0.5, on(2)], ['D4', 3, 1, on(2)]]));
    expect([1.2, 2.5, 3.5].map((at) => sounds(moved, at))).toEqual([['5 n0'], ['4 n1'], []]);
    // Cut off before it moves, it does not come back there.
    const cut = arrangeForGuitar(score([['E4', 0, 2, on(1, 'start')], ['E4', 2, 2, on(2, 'stop')], ['F4', 1, 0.5, on(1)]]));
    expect([0.5, 1.2, 2.5].map((at) => sounds(cut, at))).toEqual([['5 n0'], [], []]);
  });

  it('lets go of a tie whose middle part alone has a place', () => {
    // All six strings are taken while its first part sounds, and the hand is out of its reach at the last.
    const six = ['E2', 'A2', 'D3', 'G3', 'B3', 'E4'].map((pitch, index): [string, number, number, Partial<NoteData>] => [pitch, 0, 1, {guitar: {string: 6 - index}}]);
    const placed = arrangeForGuitar(score([['C#4', 0, 1, {tie: 'start'}], ['C#4', 1, 1, {tie: 'continue', guitar: {string: 3}}], ['C#4', 2, 1, {tie: 'stop'}], ...six, ['E5', 2, 1, {guitar: {string: 1}}]]));
    expect(placed.omitted).toEqual(['guitar/n0', 'guitar/n2']);
    expect([1.5, 2.5].map((at) => placed.soundingAt(at, ['guitar/n0']).map((position) => position.noteId))).toEqual([['n1'], []]);
  });

  it('no longer sounds a tie it let go', () => {
    // At quarter 2 the score puts C4 on the string that holds the E4 tied over.
    const arrangement = arrangeForGuitar(score([['E4', 0, 2, {guitar: {string: 2}, tie: 'start'}], ['E4', 2, 2, {tie: 'stop'}], ['C4', 2, 1, {guitar: {string: 2}}]]));
    expect(arrangement.omitted).toEqual(['guitar/n1']);
    expect([1, 2.5, 3.5].map((quarters) => arrangement.soundingAt(quarters, ['guitar/n0']).map((position) => position.noteId))).toEqual([['n0'], [], []]);
  });

  it('leaves the string a later part of a tie names to the note the score puts there where the tie begins', () => {
    const arrangement = arrangeForGuitar(score([['C4', 0, 1, {tie: 'start'}], ['C4', 1, 1, {tie: 'stop', guitar: {string: 2}}], ['D4', 0, 1, {guitar: {string: 2}}]]));
    expect(arrangement.omitted).toEqual([]);
    expect(arrangement.positions.get('guitar/n2')).toMatchObject({string: 4, fret: 3});
    expect(arrangement.positions.get('guitar/n0')!.string).not.toBe(4);
  });

  it('arranges staggered notes tied over at every quarter without weighing every way to hold them', () => {
    const tied: Parameters<typeof score>[0][number][] = [];
    for (let quarter = 0; quarter < 480; quarter += 1) for (let voice = 0; voice < 8; voice += 1) {
      const into = (quarter + voice) % 4;
      tied.push([`${'CDEFGA'[(quarter - into + voice * 2 + 24) % 6]}${3 + (voice >> 1) % 3}`, quarter, 1, {voice: VoiceId(`v${voice}`), tie: into === 0 ? 'start' : into === 3 ? 'stop' : 'continue'}]);
    }
    const begun = performance.now(), arrangement = arrangeForGuitar(score(tied));
    expect(arrangement.positions.size).toBeGreaterThan(400);
    // Some tenths of a second, where every way took most of a minute.
    expect(performance.now() - begun).toBeLessThan(8000);
  });

  it('reads a slur joining two notes on one string as a hammer-on going up and a pull-off coming down', () => {
    const slurred = arrangeForGuitar(score([['E4', 0, 0.5, {slur: 'start'}], ['F#4', 0.5, 0.5], ['E4', 1, 0.5, {slur: 'stop'}], ['F#4', 1.5, 0.5]]));
    const at = (id: string) => slurred.positions.get(`guitar/${id}`)!;
    expect([at('n0'), at('n1'), at('n2')].map((position) => `${position.string}:${position.fret}`)).toEqual(['5:0', '5:2', '5:0']);
    expect([at('n0').from, at('n1').from, at('n2').from, at('n3').from]).toEqual([undefined, 'hammer-on', 'pull-off', undefined]);
    // A gap between the notes is no legato.
    const detached = arrangeForGuitar(score([['E4', 0, 0.25, {slur: 'start'}], ['F#4', 0.5, 0.5, {slur: 'stop'}]]));
    expect(detached.positions.get('guitar/n1')!.from).toBeUndefined();
    // Nor is one whose string another voice has struck meanwhile.
    const between = (string: number) => arrangeForGuitar(score([['F#4', 0, 1, {slur: 'start', guitar: {string: 1}}], ['E4', 0.5, 0.5, {voice: VoiceId('w'), guitar: {string}}],
      ['G4', 1, 1, {slur: 'stop', guitar: {string: 1}}]])).positions.get('guitar/n2')!.from;
    expect([between(2), between(1)]).toEqual(['hammer-on', undefined]);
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
    // Every tie the guitar holds stays on its string and fret, and few are let go.
    const ties = arabesque.parts.flatMap((part) => tieChains(part).filter((chain) => chain.length > 1)
      .map((chain) => chain.map((note) => arrangement.positions.get(`${part.id}/${note.id}`)).filter((position) => position !== undefined)));
    for (const tie of ties) expect(new Set(tie.map((position) => `${position.string}:${position.fret}`)).size).toBeLessThanOrEqual(1);
    expect(ties.length).toBeGreaterThan(40);
    expect(ties.filter((tie) => tie.length < 2).length).toBeLessThanOrEqual(3);
    // The hand holds positions: far fewer shapes than the piece has bars' worth of moments, and short shifts.
    const travel = arrangement.shapes.slice(1).reduce((sum, shape, index) => sum + Math.abs(shape.position - arrangement.shapes[index]!.position), 0);
    expect(arrangement.shapes.length).toBeLessThan(arabesque.measures.length * 3);
    expect(travel / arrangement.shapes.length).toBeLessThan(2.2);
  });

  it('gives the notes a player names and the notes written at a time the same places, all through Arabesque No. 1', async () => {
    const arabesque = await loadArabesqueMxlFixture();
    const arrangement = arrangeForGuitar(arabesque);
    // A player names a tie by its first note for as long as it sounds; the tablature has each written part.
    const played = new ScoreTimeline(arabesque).prepare().map(({note, partId, start, end}) => ({key: `${partId}/${note.id}`, start, end}));
    const written = scoreToNoteSequence(arabesque).notes.map(({noteId, partId, startTime, endTime}) => ({key: `${partId}/${noteId}`, start: startTime, end: endTime}));
    const changes = [...new Set(written.flatMap(({start, end}) => [start, end]))].sort((a, b) => a - b);
    changes.slice(1).forEach((end, index) => {
      const at = (changes[index]! + end) / 2;
      const quarters = arabesque.timeMap.secondsToQuarters(at).toFloat();
      const places = (notes: typeof played) => arrangement.soundingAt(quarters, notes.filter((note) => note.start <= at && at < note.end).map((note) => note.key))
        .map((position) => `${position.string}:${position.fret} ${position.noteId}`).sort();
      const now = places(played);
      expect(new Set(now.map((place) => place[0])).size).toBe(now.length);
      expect(places(written), `at ${at} s`).toEqual(now);
    });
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
