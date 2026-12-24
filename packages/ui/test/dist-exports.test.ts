import {existsSync} from 'node:fs';
import {describe, expect, it} from 'vitest';
import {engraves, pageLoad, reachedBy} from '../../../test/page-load';

// Exercises the BUILT dist files, unlike the other suites which import src/.
const hasDist = existsSync(new URL('../dist/index.js', import.meta.url)) && existsSync(new URL('../dist/index.cjs', import.meta.url));

describe.skipIf(!hasDist)('UI Kit browser imports', () => {
  // Minified bytes a page loads for one mount, with room for a feature and none for a library.
  it.each([
    ['mountKeyboard', '@webmusic/ui/keyboard', 60_000],
    ['mountKeyboard', '@webmusic/ui/pitch', 60_000],
    ['mountKeyboard', '@webmusic/ui', 60_000],
    ['mountFretboard', '@webmusic/ui/fretboard', 60_000],
    ['mountFretboard', '@webmusic/ui/pitch', 60_000],
    ['mountFretboard', '@webmusic/ui', 60_000],
  ])('%s from %s brings no engraving library', (name, entry, limit) => {
    const {bytes, files} = pageLoad(`export {${name}} from '${entry}'`);
    expect(files.filter(engraves)).toEqual([]);
    expect(bytes).toBeLessThan(limit);
  });

  it.each(['@webmusic/ui/keyboard', '@webmusic/ui/fretboard'])('%s reaches no engraving library without a bundler either', (entry) => {
    const reached = reachedBy(entry);
    expect(reached.length).toBeGreaterThan(1);
    expect(reached.filter(engraves)).toEqual([]);
  });

  it('/pitch still holds the staff, the keyboard and the fretboard, which are the entries\' own', async () => {
    const load = (name: string) => import(new URL(`../dist/${name}.js`, import.meta.url).href);
    const [root, pitch, keyboard, fretboard] = await Promise.all(['index', 'pitch', 'keyboard', 'fretboard'].map(load));
    expect(Object.keys(pitch).sort()).toEqual(['fretPositionsFor', 'mountFretboard', 'mountKeyboard', 'mountStaff', 'pitchStyle', 'staffPlacement']);
    expect(pitch.mountKeyboard).toBe(keyboard.mountKeyboard);
    expect(pitch.mountFretboard).toBe(fretboard.mountFretboard);
    expect(keyboard.pitchStyle).toBe(fretboard.pitchStyle);
    for (const [name, value] of Object.entries(pitch)) expect(root[name]).toBe(value);
  });
});
