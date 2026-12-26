import {builtinEnvironments} from 'vitest/runtime';
import {afterAll, afterEach, beforeAll, expect, it, vi} from 'vitest';
import {musicFiles, readMusic} from '../../../test/music';
import {isSoundingNote, type Note, type Score} from '../src/core';
import {loadScoreDetailed} from '../src/io';
import {createPianoRollLayout, createWaterfallLayout} from '../src/view/core/layout';
import {scoreToNoteSequence} from '../src/view/core/note-sequence';
import {projectStaffNotation, staffMeasureGrid} from '../src/view/core/staff-notation';
import {mountScoreGrid, renderScoreVisualizer} from '../src/view/render';
import {StaffSVGVisualizer} from '../src/view/render/renderers/staff';
import {giveSvgBoxes} from './svg-boxes';

/** Bars that are engraved of each file: the whole of most, and the opening of the longest, where the browser would take seconds. */
const BARS = 24;

let leave: (() => unknown) | undefined;
beforeAll(async () => {
  // The document comes after the imports: Vite gives the modules of a jsdom test no file addresses to read the music from.
  leave = (await builtinEnvironments.jsdom.setup(globalThis, {})).teardown.bind(undefined, globalThis);
  giveSvgBoxes();
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterAll(async () => { vi.restoreAllMocks(); await leave?.(); });
afterEach(() => document.body.replaceChildren());

function box(): HTMLDivElement {
  const host = document.createElement('div');
  host.getBoundingClientRect = () => ({width: 900, height: 480, x: 0, y: 0, left: 0, top: 0, right: 900, bottom: 480, toJSON() { return {}; }});
  document.body.append(host);
  return host;
}
const drawnIds = (host: Element): Set<string> => new Set([...host.querySelectorAll<SVGElement>('[data-note-id]')].map((element) => element.dataset.noteId!));
const isRestOf = (note: Note, other: Note): boolean => !!other.rest && other.printObject !== false && other.staff === note.staff &&
  other.onsetQuarters.eq(note.onsetQuarters) && other.duration.quarters.eq(note.duration.quarters);

it.for(['midi', 'musicxml', 'mxl', 'abc'].flatMap(musicFiles))('draws %s in every view', async (file, {skip}) => {
  // Whether a file is read is the matter of the tests of its format.
  const score = await loadScoreDetailed(readMusic(file)).then((loaded) => loaded.score, (error: Error): Score => skip(error.message));
  const sounding = score.parts.flatMap((part) => part.notes.filter(isSoundingNote));
  const bars = staffMeasureGrid(score);
  const projection = projectStaffNotation(score);
  const last = Math.min(BARS, bars.length);
  // A performer's note just before a bar line is written after it.
  const until = (bars.at(last - 1)?.endQuarters.toFloat() ?? 0) - .15;

  // The staff has every note and rest of its bars, and each of them once in a bar.
  const staff = box();
  new StaffSVGVisualizer(scoreToNoteSequence(score), staff, {noteHeight: 10}, score, {start: 0, end: last, projection});
  const written = drawnIds(staff);
  const missing = score.parts.flatMap((part) => part.notes.filter((note) => note.printObject !== false && note.onsetQuarters.toFloat() < until && !written.has(note.id) &&
    // Equal rests of two voices are written once.
    !(note.rest && part.notes.some((other) => other !== note && isRestOf(note, other) && written.has(other.id)))));
  expect(missing.map((note) => `${note.id} ${note.onsetQuarters}`)).toEqual([]);
  expect(staff.innerHTML).not.toMatch(/NaN|Infinity|undefined/);

  // The other views draw what sounds, at finite places.
  for (const layout of [createPianoRollLayout(score), createWaterfallLayout(score)]) {
    expect(layout).toHaveLength(sounding.length);
    expect(layout.every((note) => note.x >= 0 && note.y >= 0 && note.width > 0 && note.height > 0)).toBe(true);
  }
  for (const type of ['piano-roll', 'waterfall', 'tab'] as const) {
    const host = box();
    const view = renderScoreVisualizer(score, host, type);
    const middle = scoreToNoteSequence(score).notes[sounding.length >> 1];
    if (middle) view.redrawAtTime?.(middle.startTime + 1e-4, true);
    expect(host.innerHTML, type).not.toMatch(/NaN|Infinity/);
    view.dispose?.();
  }
  const grid = box();
  mountScoreGrid(grid, {score});
  expect(grid.innerHTML).not.toMatch(/NaN|Infinity/);
});
