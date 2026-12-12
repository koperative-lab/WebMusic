// @vitest-environment jsdom
//
// <score-live> (DEC-170): the notes heard in the last seconds, scrolling as
// they are played. The headless window that keeps them, the two drawings, and
// the Element following what <score-pitch> follows.

import {afterEach, describe, expect, it, vi} from 'vitest';
import {createModuleHandle, SOURCE_SCHEMAS, SourcePublisher, type ModuleHandle, type ModulePort} from '@webmusic/kernel/module';
import type {ScorePlaybackNote, ScorePlaybackSnapshot, ScorePlaybackSource} from '../../src/core';
import {createLiveNoteView} from '../../src/view/headless/live-notes';
import {liveNotesRange, paintLiveNotes} from '../../src/view/render/live-notes';
import {defineScoreLiveElement, type ScoreLiveElement} from '../../src/view/element/score-live';

defineScoreLiveElement();

afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

/** A 2D context that records what is filled, and in which colour, and the lines its grid runs along. */
function recordingContext(canvas: unknown = {}) {
  const fills: Array<{color: string; x: number; y: number; width: number; height: number}> = [];
  const grid: Array<{color: string; from: [number, number]; to: [number, number]}> = [];
  let from: [number, number] = [0, 0];
  const context = {
    canvas,
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    setLineDash: () => undefined,
    beginPath: () => undefined,
    stroke: () => undefined,
    moveTo: (x: number, y: number) => { from = [x, y]; },
    lineTo: (x: number, y: number) => { grid.push({color: String(context.strokeStyle), from, to: [x, y]}); },
    clearRect: () => undefined,
    setTransform: () => undefined,
    fillRect(x: number, y: number, width: number, height: number) { fills.push({color: String(context.fillStyle), x, y, width, height}); },
  };
  return {context: context as unknown as CanvasRenderingContext2D, fills, grid};
}

describe('the live note window', () => {
  it('keeps each occurrence from its start to its release, and drops what has left the window', () => {
    const view = createLiveNoteView({windowSeconds: 2});
    view.noteOn(60, 10);
    view.noteOn(64, 10.5);
    view.noteOff(60, 11);
    let snapshot = view.snapshot(11.2);
    expect(snapshot.notes).toEqual([{midi: 60, start: 10, end: 11}, {midi: 64, start: 10.5}]);
    expect(snapshot.held).toEqual([64]);
    expect([snapshot.now, snapshot.windowSeconds]).toEqual([11.2, 2]);
    // C4 ended at 11 and leaves once the window starts after it; E4 is still held.
    snapshot = view.snapshot(13.5);
    expect(snapshot.notes.map((note) => note.midi)).toEqual([64]);
  });

  it('releases the earliest of repeated occurrences first, and ignores a release of nothing held', () => {
    const view = createLiveNoteView();
    view.noteOn(60, 1);
    view.noteOn(60, 2);
    view.noteOff(60, 3);
    view.noteOff(62, 3);
    expect(view.snapshot(3).notes).toEqual([{midi: 60, start: 1, end: 3}, {midi: 60, start: 2}]);
  });

  it('ends every held note at a stop, keeps them in the window, and forgets all on clear', () => {
    const view = createLiveNoteView();
    view.noteOn(48, 1);
    view.noteOn(72, 1);
    view.releaseAll(2);
    const snapshot = view.snapshot(2);
    expect(snapshot.held).toEqual([]);
    expect(snapshot.notes.every((note) => note.end === 2)).toBe(true);
    expect([snapshot.lowest, snapshot.highest]).toEqual([48, 72]);
    view.clear();
    expect(view.snapshot(2)).toMatchObject({notes: [], held: []});
    expect(view.snapshot(2).lowest).toBeUndefined();
  });

  it('ends the window at the latest note when a frame is stamped earlier, and refuses a pitch that is not MIDI', () => {
    const view = createLiveNoteView();
    view.noteOn(60, 5);
    expect(view.snapshot(4.99).now).toBe(5);
    view.noteOn(128, 5);
    view.noteOn(60.5, 5);
    expect(view.snapshot(5).notes).toHaveLength(1);
    view.setWindowSeconds(0.1);
    expect(view.windowSeconds).toBe(0.5);
  });
});

describe('the live drawings', () => {
  it('span C3–C6, widened by whole octaves to hold what was played, unless both ends are given', () => {
    expect(liveNotesRange({})).toEqual({minPitch: 48, maxPitch: 84});
    expect(liveNotesRange({lowest: 40, highest: 90})).toEqual({minPitch: 36, maxPitch: 96});
    expect(liveNotesRange({lowest: 40, highest: 90}, {minPitch: 60, maxPitch: 72})).toEqual({minPitch: 60, maxPitch: 72});
  });

  it('draws a piano roll with the newest moment at the right edge, held notes in the sounding colour', () => {
    const view = createLiveNoteView({windowSeconds: 4});
    view.noteOn(60, 0);
    view.noteOff(60, 1);
    view.noteOn(72, 2);
    const {context, fills, grid} = recordingContext();
    paintLiveNotes({context, width: 400, height: 130}, view.snapshot(4), 'piano-roll',
      {minPitch: 60, maxPitch: 72, noteColor: 'black', activeNoteColor: 'red', guideColor: 'grey'});
    const notes = fills;
    // Rows of 10 px from B4... C5 at the top down to C4 at the bottom.
    expect(notes).toEqual([
      {color: 'black', x: 0, y: 120.5, width: 100, height: 9},
      {color: 'red', x: 200, y: 0.5, width: 200, height: 9},
    ]);
    // Dots under each C's row.
    expect(grid).toEqual([{color: 'grey', from: [0, 129.5], to: [400, 129.5]}, {color: 'grey', from: [0, 10.5], to: [400, 10.5]}]);
  });

  it('draws a waterfall whose columns are a keyboard\'s keys, the newest moment at the bottom', () => {
    const view = createLiveNoteView({windowSeconds: 2});
    view.noteOn(61, 1);
    view.noteOn(60, 1.5);
    view.noteOff(60, 1.9);
    const {context, fills, grid} = recordingContext();
    // C4–B4: seven white keys of 20 px.
    paintLiveNotes({context, width: 140, height: 200}, view.snapshot(2), 'waterfall',
      {minPitch: 60, maxPitch: 71, noteColor: 'black', activeNoteColor: 'red', guideColor: 'grey'});
    const [white, black] = fills;
    expect(grid).toEqual([{color: 'grey', from: [0.5, 0], to: [0.5, 200]}]);
    // C4 sounded from 1.5 to 1.9 s: 50 to 10 px above the bottom, in its white column.
    expect(white).toMatchObject({color: 'black', x: 0.5, width: 19});
    expect([white!.y, white!.y + white!.height]).toEqual([150, 190]);
    // C♯4 is held, from 1 s to now, centred on the line between C and D and painted last.
    expect(black).toMatchObject({color: 'red', y: 100, height: 100});
    expect(black!.x).toBeCloseTo(20 - 20 * 0.62 / 2 + 0.5);
  });
});

function note(occurrenceId: string, midi: number): ScorePlaybackNote {
  return {occurrenceId, noteId: occurrenceId, partId: 'piano', midi, nominalStartSeconds: 0, nominalEndSeconds: 2};
}

function snapshot(overrides: Partial<ScorePlaybackSnapshot> = {}): ScorePlaybackSnapshot {
  return {revision: 0, sourceRevision: 0, readiness: 'ready', state: 'playing',
    nominalSeconds: 0, nominalDurationSeconds: 2, transportSeconds: 0, transportDurationSeconds: 2,
    rate: 1, activeNotes: [], ...overrides};
}

function playbackSource(initial: ScorePlaybackSnapshot) {
  let state = initial;
  const listeners = new Set<(value: ScorePlaybackSnapshot) => void>();
  const playback: ScorePlaybackSource = {
    snapshot: () => state,
    subscribe: (listener) => { listeners.add(listener); listener(state); return () => listeners.delete(listener); },
  };
  return {playback, emit(next: ScorePlaybackSnapshot) { state = next; for (const listener of [...listeners]) listener(state); }};
}

function sourceModule(id: string): {module: ModuleHandle; port: SourcePublisher<ScorePlaybackSource>} {
  const port = new SourcePublisher<ScorePlaybackSource>(SOURCE_SCHEMAS.score, {id: 'source'});
  const ports: ModulePort[] = [port];
  return {module: createModuleHandle({id, ports: () => ports}), port};
}

const statusText = (element: Element): string | undefined => {
  const layer = element.querySelector('.wui-stage__status') as HTMLElement | null;
  return layer && !layer.hidden ? layer.querySelector('.wui-status__message')?.textContent?.trim() : undefined;
};

describe('<score-live>', () => {
  it('waits for a note source, then follows the notes an element dispatches', () => {
    const keys = document.createElement('div');
    keys.id = 'keys';
    const live = document.createElement('score-live') as ScoreLiveElement;
    document.body.append(live);
    expect(statusText(live)).toBe('Waiting for a note source');
    document.body.prepend(keys);
    live.setAttribute('input', '#keys');
    expect(statusText(live)).toBeUndefined();
    keys.dispatchEvent(new CustomEvent('webscore:noteon', {detail: {midi: 64}}));
    keys.dispatchEvent(new CustomEvent('webscore:noteon', {detail: {midi: 60}}));
    expect(live.active).toEqual([60, 64]);
    keys.dispatchEvent(new CustomEvent('webscore:noteoff', {detail: {midi: 64}}));
    expect(live.active).toEqual([60]);
    // A stop ends what is held.
    keys.dispatchEvent(new CustomEvent('webscore:stop'));
    expect(live.active).toEqual([]);
  });

  it('draws each frame from what it follows, in the type it is given', () => {
    const recorded = recordingContext();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
      (recorded.context as {canvas: unknown}).canvas = this;
      return recorded.context;
    });
    const keys = document.createElement('div');
    keys.id = 'keys';
    document.body.append(keys);
    const live = document.createElement('score-live') as ScoreLiveElement;
    live.setAttribute('input', '#keys');
    live.setAttribute('note-color', 'black');
    live.setAttribute('active-note-color', 'red');
    document.body.append(live);
    expect(live.type).toBe('piano-roll');
    keys.dispatchEvent(new CustomEvent('webscore:noteon', {detail: {midi: 62}}));
    recorded.fills.length = 0;
    live.setAttribute('type', 'waterfall');
    expect(live.type).toBe('waterfall');
    expect(recorded.fills.some((fill) => fill.color === 'red')).toBe(true);
    live.setAttribute('type', 'staff');
    expect(live.type).toBe('piano-roll');
  });

  it('follows the source port `port` names, and starts an empty window for a new source', () => {
    const first = playbackSource(snapshot({activeNotes: [note('a', 60)]}));
    const {module, port} = sourceModule('deck');
    port.ready(first.playback);
    const live = document.createElement('score-live') as ScoreLiveElement;
    live.setAttribute('port', 'source');
    live.inputModule = module;
    document.body.append(live);
    expect(live.active).toEqual([60]);
    first.emit(snapshot({revision: 1, activeNotes: [note('a', 60), note('b', 67)]}));
    expect(live.active).toEqual([60, 67]);
    first.emit(snapshot({revision: 2, activeNotes: [note('b', 67)]}));
    expect(live.active).toEqual([67]);

    port.loading();
    expect(live.active).toEqual([]);
    live.inputModule = null;
    expect(statusText(live)).toBe('Waiting for a note source');
  });

  it('takes width and height as defaults, and releases everything when removed', () => {
    const live = document.createElement('score-live') as ScoreLiveElement;
    live.setAttribute('width', '320');
    document.body.append(live);
    expect([live.style.width, live.style.height]).toEqual(['320px', '10rem']);
    live.setAttribute('height', '96');
    expect(live.style.height).toBe('96px');
    live.style.width = '50%';
    live.removeAttribute('width');
    expect(live.style.width).toBe('50%');
    live.remove();
    expect(live.querySelector('.wui-stage')).toBeNull();
  });
});
