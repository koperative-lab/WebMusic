// @vitest-environment jsdom
import {afterEach, describe, expect, it, vi} from 'vitest';
vi.mock('@webmusic/ui/pitch', () => import('../../../ui/src/pitch'));
import type {ScorePlaybackNote, ScorePlaybackSnapshot, ScorePlaybackSource} from '../../src/core';
import {definePitchViewElement, type PitchViewElement, type PitchViewType} from '../../src/view/element/score-pitch';
import {Duration, NoteId, PartId, Pitch, Rational, ScoreBuilder, VoiceId} from '../../src/core';
import {renderScoreVisualizer} from '../../src/view/render';
import {ScoreTimeline} from '../../src/play/headless/score-timeline';
import {writtenStaffMarks, writtenStaffValue} from '../../src/view/core/pitch-readout';

definePitchViewElement();
afterEach(() => { document.body.replaceChildren(); vi.restoreAllMocks(); });
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

function note(occurrenceId: string, midi = 60): ScorePlaybackNote {
  return {occurrenceId, noteId: occurrenceId, partId: 'piano', midi, nominalStartSeconds: 0, nominalEndSeconds: 2};
}

function snapshot(overrides: Partial<ScorePlaybackSnapshot> = {}): ScorePlaybackSnapshot {
  return {revision: 0, sourceRevision: 0, readiness: 'ready', state: 'playing',
    nominalSeconds: 0, nominalDurationSeconds: 2, transportSeconds: 0, transportDurationSeconds: 2,
    rate: 1, activeNotes: [], ...overrides};
}

function player(initial: ScorePlaybackSnapshot) {
  let state = initial;
  const subscriptions = new Set<(value: ScorePlaybackSnapshot) => void>();
  const cleanup = vi.fn();
  const playback: ScorePlaybackSource = {
    snapshot: () => state,
    subscribe: vi.fn((listener) => { subscriptions.add(listener); listener(state); return () => { subscriptions.delete(listener); cleanup(); }; }),
    seekNominal: vi.fn(async () => {}),
  };
  const element = Object.assign(document.createElement('div'), {
    playback, stop: vi.fn(), dispose: vi.fn(),
    legacy: {nominalSeconds: 0, playing: true, activeNotes: [] as Array<{midi: number}>},
    getPlaybackSnapshot() { return this.legacy; },
  });
  element.id = 'pitch-owner';
  document.body.append(element);
  return {element, playback, subscriptions, cleanup, emit(next: ScorePlaybackSnapshot) {
    state = next;
    for (const listener of [...subscriptions]) listener(state);
  }};
}

function mount(type: PitchViewType = 'keyboard') {
  const element = document.createElement('score-pitch') as PitchViewElement;
  element.setAttribute('input', '#pitch-owner');
  element.setAttribute('type', type);
  element.setAttribute('data-motion', 'none');
  document.body.append(element);
  return element;
}

describe('pitch-view shared native follower', () => {
  it('preserves occurrence counts and its borrowed subscription across scroll and type changes', () => {
    const owner = player(snapshot({activeNotes: [note('left'), note('right')]}));
    const view = mount();
    view.setAttribute('scroll', 'true');
    view.querySelector<HTMLElement>('[role="img"]')!.scrollLeft = 100;
    view.setAttribute('scroll', 'false');
    expect(view.querySelector<HTMLElement>('[role="img"]')!.scrollLeft).toBe(0);
    view.type = 'staff'; view.setAttribute('scroll', 'true'); view.type = 'keyboard';
    view.removeAttribute('scroll');
    expect(view.active).toEqual([60]);
    expect(view.querySelector('[data-midi="60"]')!.getAttribute('data-active')).toBe('true');
    expect(owner.playback.subscribe).toHaveBeenCalledOnce();
    expect(owner.cleanup).not.toHaveBeenCalled();
    owner.emit(snapshot({revision: 1, activeNotes: [note('right')]}));
    expect(view.active).toEqual([60]);
    owner.emit(snapshot({revision: 2, activeNotes: []}));
    expect(view.active).toEqual([]);
    view.remove();
    expect(owner.cleanup).toHaveBeenCalledOnce();
    expect(owner.subscriptions.size).toBe(0);
    owner.emit(snapshot({revision: 3, activeNotes: [note('late')]}));
    expect(view.active).toEqual([]);
    expect(owner.element.stop).not.toHaveBeenCalled();
    expect(owner.element.dispose).not.toHaveBeenCalled();
    expect(owner.playback.seekNominal).not.toHaveBeenCalled();
  });

  it('uses waiting and loading only while the borrowed source is unavailable, preserving ready silence', async () => {
    const view = mount('staff');
    const status = () => view.querySelector<HTMLElement>('[part~="pitch-status"]')!;
    expect(status().dataset.kind).toBe('waiting');
    const owner = player(snapshot({readiness: 'loading'}));
    await flush();
    expect(status().dataset.kind).toBe('loading');
    expect(status().getAttribute('aria-busy')).toBe('true');
    owner.emit(snapshot({revision: 1, readiness: 'ready', activeNotes: []}));
    expect(status().hidden).toBe(true);
    expect(view.querySelector<HTMLElement>('[role="img"]')!.hidden).toBe(false);
    expect(view.textContent).toContain('No sounding notes');
    owner.emit(snapshot({revision: 2, readiness: 'error', error: new Error('Source failed')}));
    expect(status().dataset.kind).toBe('error');
    expect(status().textContent).toContain('Source failed');
    owner.element.remove();
    await flush();
    expect(status().dataset.kind).toBe('waiting');
    view.remove();
    expect(view.querySelector('[part~="pitch-status"]')).toBeNull();
  });

  it.each(['keyboard', 'staff', 'fretboard'] as const)('%s reuses occurrence-aware snapshots and clears reused IDs at stop', (type) => {
    const owner = player(snapshot({activeNotes: [note('left'), note('right')]}));
    const view = mount(type);
    expect(view.active).toEqual([60]);
    expect(owner.playback.subscribe).toHaveBeenCalledOnce();
    owner.element.dispatchEvent(new CustomEvent('webscore:noteon', {detail: {midi: 67}}));
    owner.element.dispatchEvent(new CustomEvent('webscore:noteoff', {detail: {midi: 60}}));
    expect(view.active).toEqual([60]);
    owner.emit(snapshot({revision: 1, activeNotes: [note('right')]}));
    expect(view.active).toEqual([60]);
    owner.emit(snapshot({revision: 2, state: 'stopped', activeNotes: [note('right')]}));
    expect(view.active).toEqual([]);
    owner.emit(snapshot({revision: 3, activeNotes: [note('right')]}));
    expect(view.active).toEqual([60]);
    view.type = 'staff'; view.type = 'fretboard'; view.type = 'keyboard';
    expect(view.active).toEqual([60]);
    expect(owner.playback.subscribe).toHaveBeenCalledOnce();
    owner.emit(snapshot({revision: 4, sourceRevision: 1, activeNotes: [note('right', 65)]}));
    expect(view.active).toEqual([65]);
    owner.emit(snapshot({revision: 5, readiness: 'disposed', activeNotes: [note('right', 65)]}));
    expect(view.active).toEqual([]);
    view.remove();
    expect(owner.cleanup).toHaveBeenCalledOnce();
    expect(owner.element.stop).not.toHaveBeenCalled();
    expect(owner.element.dispose).not.toHaveBeenCalled();
    expect(owner.playback.seekNominal).not.toHaveBeenCalled();
  });

  it('reconstructs unavailable native sources from legacy snapshots without accumulating counts', () => {
    const owner = player(snapshot({readiness: 'unavailable'}));
    owner.element.legacy.activeNotes = [{midi: 64}, {midi: 64}];
    const view = mount();
    expect(view.active).toEqual([64]);
    owner.emit(snapshot({revision: 1, readiness: 'unavailable'}));
    owner.element.legacy.activeNotes = [{midi: 64}];
    owner.element.dispatchEvent(new CustomEvent('webscore:noteoff', {detail: {midi: 64}}));
    expect(view.active).toEqual([64]);
    owner.element.legacy.activeNotes = [];
    owner.element.dispatchEvent(new CustomEvent('webscore:noteoff', {detail: {midi: 64}}));
    expect(view.active).toEqual([]);
    owner.emit(snapshot({revision: 2, activeNotes: [note('native', 67)]}));
    expect(view.active).toEqual([67]);
    owner.element.legacy.activeNotes = [{midi: 72}];
    owner.emit(snapshot({revision: 3, readiness: 'unavailable'}));
    expect(view.active).toEqual([72]);
    owner.element.legacy.activeNotes = [];
    owner.element.dispatchEvent(new CustomEvent('webscore:noteoff', {detail: {midi: 72}}));
    expect(view.active).toEqual([]);
  });

  it('resets revision scope when discovery replaces a native owner and ignores detached updates', async () => {
    const previous = player(snapshot({revision: 20, activeNotes: [note('old')]}));
    const view = mount();
    previous.element.remove();
    const next = player(snapshot({revision: 0, activeNotes: [note('new', 67)]}));
    await flush();
    expect(previous.cleanup).toHaveBeenCalledOnce();
    expect(next.playback.subscribe).toHaveBeenCalledOnce();
    expect(view.active).toEqual([67]);
    previous.emit(snapshot({revision: 30, activeNotes: [note('late', 72)]}));
    expect(view.active).toEqual([67]);
    view.remove();
    next.emit(snapshot({revision: 1, activeNotes: [note('late', 72)]}));
    expect(view.active).toEqual([]);
    expect(next.cleanup).toHaveBeenCalledOnce();
    document.body.append(view);
    expect(view.active).toEqual([72]);
    expect(next.subscriptions.size).toBe(1);
  });

  it('releases the presenter and held state even when a borrowed source cleanup fails', () => {
    const owner = player(snapshot({activeNotes: [note('held')]}));
    const view = mount();
    owner.cleanup.mockImplementation(() => { throw new Error('cleanup failed'); });
    expect(() => view.disconnectedCallback()).toThrow('cleanup failed');
    expect(view.active).toEqual([]);
    expect(view.querySelector('[role="img"]')).toBeNull();
    expect(owner.subscriptions.size).toBe(0);
    expect(() => view.disconnectedCallback()).not.toThrow();
    expect(owner.cleanup).toHaveBeenCalledOnce();
  });
});

describe('the pitch staff draws what the score writes', () => {
  /** Two voices on the upper staff: a dotted half G4 in one, a quarter C5 then an eighth D5 in the other; C3 below. */
  function written() {
    const builder = new ScoreBuilder();
    const part = PartId('piano');
    builder.addPart({id: part, name: 'Piano', staves: 2});
    const add = (id: string, pitch: string, at: number, base: number, dots: number, voice: string, staff: number) =>
      builder.addNote(part, {id: NoteId(id), pitch: Pitch.parse(pitch), onsetQuarters: Rational.from(at),
        duration: new Duration({base, dots}), voice: VoiceId(voice), staff});
    add('low', 'G4', 0, 2, 1, 'lower', 1);
    add('high', 'C5', 0, 1, 0, 'upper', 1);
    add('eighth', 'D5', 1, 0.5, 0, 'upper', 1);
    add('bass', 'C3', 0, 4, 0, 'bass', 2);
    return builder.build();
  }

  it('takes each sounding note\'s written value, voice and staff from the score, on the UI Kit\'s staff (DEC-139)', () => {
    const score = written();
    const sounding = (ids: [string, number][]) => ids.map(([id, midi]) => ({...note(id, midi), noteId: id}));
    const owner = player(snapshot({score, activeNotes: sounding([['low', 67], ['high', 72], ['bass', 48]])}));
    const staff = mount('staff');
    const heads = () => [...staff.querySelectorAll<SVGElement>('[part~="staff-note"]')];
    const stems = () => [...staff.querySelectorAll<SVGElement>('[part~="staff-stem"]')];
    expect(staff.querySelector('[part~="staff-root"]')).not.toBeNull();
    expect(heads().map((head) => head.getAttribute('data-midi')).sort()).toEqual(['48', '67', '72']);
    // A dotted half and a quarter, the higher voice stemmed up and the lower down, and a whole note below without a stem.
    const value = (midi: string) => heads().find((head) => head.getAttribute('data-midi') === midi)!.querySelector('[part~="staff-head"]')!.getAttribute('data-value');
    expect([value('67'), value('72'), value('48')]).toEqual(['half', 'quarter', 'whole']);
    expect(heads().find((head) => head.getAttribute('data-midi') === '67')!.querySelectorAll('[part~="staff-dot"]')).toHaveLength(1);
    expect(stems().map((stem) => stem.getAttribute('data-direction')).sort()).toEqual(['down', 'up']);
    owner.emit(snapshot({revision: 1, score, activeNotes: sounding([['eighth', 74]])}));
    expect(heads().map((head) => head.getAttribute('data-midi'))).toEqual(['74']);
    // An eighth: a stem and its flag.
    expect(stems()).toHaveLength(1);
    expect(stems()[0]!.querySelectorAll('[part~="staff-flag"]')).toHaveLength(1);
  });

  it('writes values, voices, staves and accidentals as the staff reads them', () => {
    expect([4, 2, 1, .5, .25, .125, .0625, 8, 1 / 128].map(writtenStaffValue))
      .toEqual(['whole', 'half', 'quarter', 'eighth', 'sixteenth', 'thirty-second', 'sixty-fourth', 'whole', 'sixty-fourth']);
    const marks = writtenStaffMarks([
      {midi: 73, step: 'C', alter: 1, octave: 5, quarters: 1, voice: 'a', staff: 1},
      {midi: 66, step: 'F', alter: 1, octave: 4, quarters: 2, dots: 1, voice: 'b', staff: 1},
      {midi: 46, step: 'B', alter: -2, octave: 2, voice: 'c'},
    ], 'grand');
    expect(marks.map(({label, value, dots, voice, staff, accidental, diatonic}) => ({label, value, dots, voice, staff, accidental, diatonic}))).toEqual([
      {label: 'C#5', value: 'quarter', dots: undefined, voice: 0, staff: 'upper', accidental: 'sharp', diatonic: 35},
      {label: 'F#4', value: 'half', dots: 1, voice: 1, staff: 'upper', accidental: 'sharp', diatonic: 31},
      {label: 'Bbb2', value: 'whole', dots: undefined, voice: 0, staff: 'lower', accidental: 'double-flat', diatonic: 20},
    ]);
    // A single staff names none.
    expect(writtenStaffMarks([{midi: 60, step: 'C', alter: 0, octave: 4}], 'treble')[0]!.staff).toBeUndefined();
  });

  it('keeps one width for the staff whatever sounds', () => {
    const score = written();
    const sounding = (ids: [string, number][]) => ids.map(([id, midi]) => ({...note(id, midi), noteId: id}));
    const owner = player(snapshot({score, activeNotes: sounding([['high', 72]])}));
    const staff = mount('staff');
    const box = () => staff.querySelector('svg')!.getAttribute('viewBox');
    expect(staff.querySelector('[part~="staff-root"]')!.getAttribute('data-fit')).toBe('content');
    const plain = box();
    owner.emit(snapshot({revision: 1, score, activeNotes: sounding([['low', 67], ['high', 72], ['bass', 48]])}));
    expect(box()).toBe(plain);
    owner.emit(snapshot({revision: 2, score, activeNotes: []}));
    expect(box()).toBe(plain);
  });
});

describe('the fretboard shows the hand, not a list of positions', () => {
  it('holds the arrangement\'s shape through an arpeggio and lights the string being played', () => {
    const builder = new ScoreBuilder();
    const part = PartId('piano');
    builder.addPart({id: part, name: 'Guitar'});
    (['C3', 'E3', 'G3', 'C4', 'E4'] as const).forEach((pitch, index) => builder.addNote(part, {id: NoteId(`n${index}`),
      pitch: Pitch.parse(pitch), onsetQuarters: Rational.from(index / 2), duration: new Duration({base: 4 - index / 2}), voice: VoiceId('v')}));
    const score = builder.build();
    // 120 bpm: 1.1 s is quarter 2.2, when E4 has just been struck and the others ring.
    player(snapshot({score, nominalSeconds: 1.1, activeNotes: [{...note('n4', 64), noteId: 'n4'}]}));
    const fretboard = mount('fretboard');
    const marks = [...fretboard.querySelectorAll<SVGElement>('[data-midi][data-fret]')].map((node) =>
      `${node.getAttribute('data-midi')}@${node.getAttribute('data-fret')}:${node.style.getPropertyValue('--wui-pitch-weight') || '1'}`).sort();
    // x32010, the open high E sounding and the rest of the shape held faintly; the low E carries no mark.
    expect(marks).toEqual(['48@3:0.35', '52@2:0.35', '55@0:0.35', '60@1:0.35', '64@0:1']);
    expect(fretboard.querySelectorAll('.wui-pitch-fretboard__muted')).toHaveLength(0);
  });

  it('marks full what the tablature lights, through a tie and a note that takes a ringing string', () => {
    const builder = new ScoreBuilder();
    const part = PartId('piano');
    builder.addPart({id: part, name: 'Guitar'});
    // E4 alone would be the open first string, which A5 needs while E4 is tied over; then G5 takes A5's string while A5 rings.
    ([['e', 'E4', 0, 1, 'start'], ['tied', 'E4', 1, 2, 'stop'], ['a', 'A5', 1, 2], ['g', 'G5', 2, 2], ['c', 'C#5', 2, 1]] as const).forEach(([id, pitch, at, length, tie]) =>
      builder.addNote(part, {id: NoteId(id), pitch: Pitch.parse(pitch), onsetQuarters: Rational.from(at), duration: new Duration({base: length}),
        voice: VoiceId(id === 'g' ? 'w' : 'v'), ...(tie ? {tie} : {}), ...(id === 'a' || id === 'g' ? {guitar: {string: 1}} : {})}));
    const score = builder.build();
    const timeline = new ScoreTimeline(score).prepare();
    const tab = document.createElement('div');
    document.body.append(tab);
    const rendered = renderScoreVisualizer(score, tab, 'tab');
    const owner = player(snapshot({score}));
    const fretboard = mount('fretboard');
    fretboard.setAttribute('first-fret', '0');
    fretboard.setAttribute('frets', '24');
    const open = [64, 59, 55, 50, 45, 40];
    // The middle of every stretch between two changes of what sounds.
    const changes = [...new Set(timeline.flatMap(({start, end}) => [start, end]))].sort((a, b) => a - b);
    let revision = 0;
    const seen: string[][] = [];
    changes.slice(1).forEach((end, index) => {
      const at = (changes[index]! + end) / 2;
      rendered.redrawAtTime!(at, false);
      owner.emit(snapshot({revision: revision += 1, score, nominalSeconds: at, activeNotes: timeline.filter((each) => each.start <= at && at < each.end)
        .map((each) => ({...note(String(each.note.id), each.midi), partId: each.partId}))}));
      const lit = [...tab.querySelectorAll<SVGElement>('text[data-active]')].map((text) => `${open[Number(text.dataset.string) - 1]! + Number(text.dataset.fret)}@${text.dataset.fret}`).sort();
      const full = [...fretboard.querySelectorAll<SVGElement>('[data-midi][data-fret]')].filter((dot) => (dot.style.getPropertyValue('--wui-pitch-weight') || '1') === '1')
        .map((dot) => `${dot.dataset.midi}@${dot.dataset.fret}`).sort();
      expect(full, `at ${at} s`).toEqual(lit);
      seen.push(lit);
    });
    // E4 where it was struck, and A5 until G5 takes the string.
    expect(seen.map((lit) => lit.length)).toEqual([1, 2, 3, 1]);
    expect(seen[1]).toEqual(expect.arrayContaining([seen[0]![0], '81@17']));
    expect(seen[2]).toEqual(expect.arrayContaining([seen[0]![0], '79@15']));
    expect(seen[3]).toEqual(['79@15']);
  });
});
