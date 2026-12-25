import {existsSync} from 'node:fs';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {describe, expect, it} from 'vitest';
import {engraves, pageLoad, reachedBy} from '../../../test/page-load';

// Regression guard for the bundled output: these tests exercise the BUILT
// dist files, unlike the other suites which import src/. They catch entries
// that bundle to empty barrels (the esbuild static-enumeration class of bug
// that unit tests over src can never see) and subpath entries whose dist
// files drift from the exports map.
const distIndex = new URL('../dist/index.js', import.meta.url);
const hasDist = existsSync(distIndex);

const entry = (relative: string) => import(new URL(`../dist/${relative}`, import.meta.url).href);
const requireBuilt = createRequire(import.meta.url);
const load = (name: string, extension: string) => extension === 'js' ? entry(`${name}.js`)
  : Promise.resolve(requireBuilt(fileURLToPath(new URL(`../dist/${name}.cjs`, import.meta.url))));

describe.skipIf(!hasDist)('@webmusic/score built dist', () => {
  // Two addresses of one class: a player made through one entry is an instance of the class of the other (DEC-232).
  it.each(['js', 'cjs'])('Play Headless gives each value of its groups itself (%s)', async (extension) => {
    const whole = await load('play/headless/index', extension);
    const grouped: string[] = [];
    for (const group of ['player', 'instrument', 'effect', 'mixer', 'modulation', 'midi', 'recorder']) {
      const part = await load(`play/headless/groups/${group}`, extension);
      const names = Object.keys(part);
      expect(names.length, group).toBeGreaterThan(0);
      for (const name of names) expect(part[name], `${group}: ${name}`).toBe(whole[name]);
      grouped.push(...names);
    }
    expect(new Set(grouped).size).toBe(grouped.length);
    expect(Object.keys(whole).filter((name) => !grouped.includes(name)).sort()).toEqual([]);
  });

  it('root exposes the core model', async () => {
    const root = await entry('index.js');
    expect(typeof root.Score).toBe('function');
    expect(typeof root.ScoreBuilder).toBe('function');
  });

  it('io entries are populated', async () => {
    const io = await entry('io/index.js');
    expect(typeof io.parseMusicXML).toBe('function');
    expect(Object.keys(await entry('io/load.js')).length).toBeGreaterThan(0);
    expect(Object.keys(await entry('io/formats/index.js')).length).toBeGreaterThan(0);
    const workerClient = await entry('io/worker-client.js');
    expect(typeof workerClient.createParserWorker).toBe('function');
    expect(Object.keys(await entry('io/worker-protocol.js')).length).toBeGreaterThan(0);
  });

  it.each(['js', 'cjs'])('View editing entries share Core values and execute a document transaction (%s)', async (extension) => {
    const load = (name: string) => extension === 'js' ? entry(`${name}.js`) : requireBuilt(fileURLToPath(new URL(`../dist/${name}.cjs`, import.meta.url)));
    const root = await load('index');
    const view = await load('view/index');
    const headless = await load('view/headless/index');
    expect(typeof view.applyScoreOperations).toBe('function');
    expect(view.ScoreEditError).toBe(root.ScoreEditError);
    const builder = new root.ScoreBuilder();
    builder.addPart({id: root.PartId('p'), name: 'Piano'});
    const score = builder.build();
    const editor = headless.createScoreEditor(score);
    expect(editor.transaction('Insert', (tx: {add(operation: unknown): void}) => tx.add({
      type: 'insert-notes', notes: [{id: root.NoteId('n'), partId: root.PartId('p'),
        pitch: {step: 'C', alter: 0, octave: 4}, onsetQuarters: [0, 1], durationQuarters: [1, 1], voice: root.VoiceId('v')}],
    })).status).toBe('committed');
    expect(editor.score.getNote(root.NoteId('n')).pitch.midi).toBe(60);
    expect(editor.undo().status).toBe('committed');
    expect(editor.score).toBe(score);
    editor.dispose();
  });

  it('view entries are populated', async () => {
    const view = await entry('view/index.js');
    expect(typeof view.scoreToNoteSequence).toBe('function');
    expect(Object.keys(await entry('view/headless/index.js')).length).toBeGreaterThan(0);
    expect(Object.keys(await entry('view/render/index.js')).length).toBeGreaterThan(0);
    expect(Object.keys(await entry('view/element/index.js')).length).toBeGreaterThan(0);
  });

  it.each(['js', 'cjs'])('score grid entries are built and staff editing is gone (%s)', async (extension) => {
    const load = (name: string) => extension === 'js' ? entry(`${name}.js`) : requireBuilt(fileURLToPath(new URL(`../dist/${name}.cjs`, import.meta.url)));
    const headless = await load('view/headless/index');
    const render = await load('view/render/index');
    const element = await load('view/element/index');
    expect(typeof render.mountScoreGrid).toBe('function');
    expect(render.SCORE_GRID_FEATURES).toEqual(['move', 'resize', 'draw', 'delete', 'velocity', 'snap', 'zoom', 'history']);
    expect(render.SCORE_GRID_SNAPS).toContain('1/16t');
    expect(render.parseScoreGridFeatures('history move')).toEqual(['move', 'history']);
    expect(() => render.parseScoreGridFeatures('erase')).toThrow(RangeError);
    expect(typeof element.ScoreGridViewElement).toBe('function');
    expect(typeof element.defineScoreGridViewElement).toBe('function');
    expect(typeof headless.createScoreViewEditing).toBe('function');
    for (const removed of ['mountStaffEditor', 'mountPianoRollEditor']) expect(render[removed]).toBeUndefined();
    expect(headless.createStaffViewEditing).toBeUndefined();
  });

  it('play entries are populated', async () => {
    const play = await entry('play/index.js');
    expect(Object.keys(play).length).toBeGreaterThan(0);
    const headless = await entry('play/headless/index.js');
    expect(typeof headless.ScorePlayer).toBe('function');
    expect(Object.keys(await entry('play/drivers.js')).length).toBeGreaterThan(0);
    expect(Object.keys(await entry('play/element/index.js')).length).toBeGreaterThan(0);
  });

  it('analyze entries are populated', async () => {
    const analyze = await entry('analyze/index.js');
    expect(typeof analyze.detectScoreKey).toBe('function');
    const headless = await entry('analyze/headless/index.js');
    expect(typeof headless.createScoreAnalysisSession).toBe('function');
    const workerClient = await entry('analyze/worker-client.js');
    expect(typeof workerClient.createAnalysisWorker).toBe('function');
    expect(Object.keys(await entry('analyze/element/index.js')).length).toBeGreaterThan(0);
  });

  it('react entry is populated', async () => {
    expect(Object.keys(await entry('react/index.js')).length).toBeGreaterThan(0);
  });
});

describe.skipIf(!hasDist)('Score browser imports', () => {
  /** Minified bytes a page loads to define one Element, with room for a feature and none for a second Element's library. */
  const limits: Readonly<Record<string, Readonly<Record<string, number>>>> = {
    play: {
      defineNoteInputElement: 360_000,
      defineRackControlElement: 540_000,
      defineRackPartElement: 340_000,
      defineScoreEffectElement: 260_000,
      defineScoreMetronomeElement: 390_000,
      defineScorePlayerElement: 590_000,
      defineScoreRecorderElement: 590_000,
      defineSynthPanelElement: 460_000,
    },
    view: {
      definePitchViewElement: 790_000,
      defineScoreGridViewElement: 280_000,
      defineScoreLiveElement: 120_000,
      defineScoreViewElement: 850_000,
      defineSheetViewElement: 880_000,
    },
    analyze: {
      defineChordAnalysisElement: 210_000,
      defineIntervalAnalysisElement: 180_000,
      defineRhythmAnalysisElement: 150_000,
      defineScaleAnalysisElement: 180_000,
    },
  };
  /** The Elements that draw notation; the staff of `<score-pitch>` is one of its types. */
  const notation = ['definePitchViewElement', 'defineScoreViewElement', 'defineSheetViewElement'];

  it.each(Object.entries(limits))('each %s Element comes without the others', async (capability, defines) => {
    const names = Object.keys(await entry(`${capability}/element/index.js`)).filter((name) => /^define(?!All).*Element$/.test(name));
    expect(names.sort()).toEqual(Object.keys(defines).sort());
    for (const [name, limit] of Object.entries(defines)) {
      const {bytes, files} = pageLoad(`export {${name}} from '@webmusic/score/${capability}/element'`);
      expect(bytes, name).toBeLessThan(limit);
      expect(files.some(engraves), `${name} loads the engraving library`).toBe(notation.includes(name));
    }
    // One bundle after another: a busy machine needs more than the usual five seconds.
  }, 30_000);

  it('/view/render brings the engraving library only with what draws notation', async () => {
    const names = Object.keys(await entry('view/render/index.js'));
    expect(names.filter((name) => pageLoad(`export {${name}} from '@webmusic/score/view/render'`).files.some(engraves)).sort())
      .toEqual(['mountScoreSheet', 'renderScoreVisualizer', 'renderStaffVisualizer']);
  }, 30_000);

  it.each(['play/element', 'play/auto', 'analyze/element', 'analyze/auto'])('/%s reaches no engraving library, bundled or not', (name) => {
    const reached = reachedBy(`@webmusic/score/${name}`);
    expect(reached.length).toBeGreaterThan(1);
    expect(reached.filter(engraves)).toEqual([]);
    expect(pageLoad(`import * as all from '@webmusic/score/${name}'; console.log(all)`).files.filter(engraves)).toEqual([]);
  });
});
