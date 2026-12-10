// What a Score entry holds (DEC-164, DEC-165): stateless functions are the
// API's, objects are Headless, an Element entry repeats no API function, and
// the names Score shares with Audio carry its prefix.
import {describe, expect, it} from 'vitest';
import * as analyze from '../src/analyze/api';
import * as analyzeHeadless from '../src/analyze/headless';
import * as play from '../src/play/api';
import * as playHeadless from '../src/play/headless';
import * as view from '../src/view/api';
import * as viewHeadless from '../src/view/headless';
import * as playElement from '../src/play/element';
import {readFileSync} from 'node:fs';

const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {exports: Record<string, unknown>};

const isClass = (value: unknown): boolean => typeof value === 'function' && /^class[\s{]/.test(Function.prototype.toString.call(value));
/** A function that makes or binds an object, by the verbs its name starts with. */
const FACTORY = /^(create|load|bind|play|get|record|watch)[A-Z]/;
/** Functions Headless keeps although their names do not say so: effect resolution and module plugins make objects. */
const HEADLESS_FUNCTIONS = new Set(['insertEffect', 'resolveEffect', 'soundModulePlugin']);

function strayFunctions(entry: Record<string, unknown>): string[] {
  return Object.entries(entry)
    .filter(([name, value]) => typeof value === 'function' && !isClass(value) && !FACTORY.test(name) && !HEADLESS_FUNCTIONS.has(name))
    .map(([name]) => name);
}

describe('Score API and Headless after DEC-164', () => {
  it('keeps the analysis projections in the API', () => {
    for (const name of ['projectNameplate', 'projectBasicInspection', 'projectRhythmPatternFlow', 'projectKeyFlow', 'soundingMidisAt']) {
      expect(name in analyze, name).toBe(true);
      expect(name in analyzeHeadless, name).toBe(false);
    }
    expect(typeof analyzeHeadless.createAnalysisFollower).toBe('function');
  });

  it('names the session and key detection after the score, as Audio names its after the clip', () => {
    expect(typeof analyzeHeadless.createScoreAnalysisSession).toBe('function');
    expect(typeof analyze.detectScoreKey).toBe('function');
    expect('createAnalysisSession' in analyzeHeadless).toBe(false);
    expect('detectKey' in analyze).toBe(false);
  });

  it('renders offline from the API only', () => {
    for (const name of ['renderScoreToBuffer', 'renderScoreToWav', 'bufferToWav']) {
      expect(name in play, name).toBe(true);
      expect(name in playHeadless, name).toBe(false);
    }
  });

  it('keeps every stateless function out of the Headless entries (DEC-165)', () => {
    expect(strayFunctions(playHeadless)).toEqual([]);
    expect(strayFunctions(analyzeHeadless)).toEqual([]);
    expect(strayFunctions(viewHeadless)).toEqual([]);
    for (const name of ['appendTap', 'tapTempo', 'lfoWave', 'eqFrequencyToX', 'midiBytes', 'sendSysex', 'chooseZone', 'playbackRateFor', 'recordedNotesToScore', 'recorderNow', 'formatTime', 'pianoKeys']) {
      expect(typeof (play as Record<string, unknown>)[name], name).toBe('function');
      expect(name in playHeadless, name).toBe(false);
    }
    for (const name of ['createScoreReport', 'rateFromDurations']) {
      expect(name in analyze, name).toBe(true);
      expect(name in analyzeHeadless, name).toBe(false);
    }
    expect('scoreDocumentPlaybackCompatible' in view).toBe(true);
    expect('scoreDocumentPlaybackCompatible' in viewHeadless).toBe(false);
  });

  it('repeats no API function in the Play element entry (DEC-165)', () => {
    for (const name of ['gridCellMidi', 'qwertyMidi', 'parseGridMap', 'DEFAULT_TR808_GRID_MAP', 'lfoWave', 'formatTime', 'pianoKeys']) {
      expect(name in playElement, name).toBe(false);
    }
  });

  it('publishes the same kinds of entries as Audio and no teaching entry (DEC-165)', () => {
    const exports = Object.keys(manifest.exports);
    for (const entry of ['./view/auto', './view/global', './analyze/auto', './analyze/global', './analyze/render', './play/drivers']) {
      expect(exports, entry).toContain(entry);
    }
    expect(exports).not.toContain('./play/demos');
  });
});

