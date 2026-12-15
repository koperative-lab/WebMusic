// What an Audio entry holds (DEC-172, DEC-173), as Score's: stateless functions
// are the API's, objects are Headless, and an Element entry repeats no API
// function.
import {describe, expect, it} from 'vitest';
import * as play from '../src/play/api';
import * as playHeadless from '../src/play/headless';
import * as playElement from '../src/play/element';
import * as view from '../src/view/api';
import * as viewHeadless from '../src/view/headless';
import * as analyzeHeadless from '../src/analyze/headless';
import * as io from '../src/io';
import {readFileSync} from 'node:fs';

const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {exports: Record<string, unknown>};

const isClass = (value: unknown): boolean => typeof value === 'function' && /^class[\s{]/.test(Function.prototype.toString.call(value));
const FACTORY = /^(create|load|bind|play|get|record|watch|configure)[A-Z]/;
/**
 * Functions Headless keeps although their names do not say so: the effect
 * recipes and their composition make objects that build audio graphs, the
 * shared buffers of a context are a registry, acquiring an analysis or
 * timeline creates an independently releasable lease on shared work, and Kernel's parameter groups are
 * re-exported for `<audio-panel>` (DEC-160).
 */
const HEADLESS_FUNCTIONS = new Set([
  'gain', 'filter', 'delay', 'compressor', 'reverb', 'panner', 'limiter', 'tremolo', 'chorus', 'distortion', 'bitcrusher',
  'chainEffects', 'customEffect', 'insertEffect', 'sharedBuffersFor', 'parameterGroupsOf',
  'acquireAudioAnalysis', 'acquireAudioTimeline',
]);

function strayFunctions(entry: Record<string, unknown>): string[] {
  return Object.entries(entry)
    .filter(([name, value]) => typeof value === 'function' && !isClass(value) && !FACTORY.test(name) && !HEADLESS_FUNCTIONS.has(name))
    .map(([name]) => name);
}

describe('Audio API and Headless after DEC-173', () => {
  it('keeps every stateless function out of the Headless entries', () => {
    expect(strayFunctions(playHeadless)).toEqual([]);
    expect(strayFunctions(viewHeadless)).toEqual([]);
    expect(strayFunctions(analyzeHeadless)).toEqual([]);
    expect('audioDocumentPlaybackCompatible' in view).toBe(true);
    expect('audioDocumentPlaybackCompatible' in viewHeadless).toBe(false);
    expect('clipOfBuffer' in playHeadless).toBe(false);
    expect(typeof io.clipFromAudioBuffer).toBe('function');
  });

  it('repeats no API function in the Play element entry', () => {
    for (const name of ['formatTime', 'parseLoopAttr']) {
      expect(typeof (play as Record<string, unknown>)[name], name).toBe('function');
      expect(name in playElement, name).toBe(false);
    }
  });

  it('publishes the same kinds of entries as Score', () => {
    const exports = Object.keys(manifest.exports);
    for (const entry of ['./io/load', './io/formats', './play/drivers', './view/auto', './view/global', './analyze/auto', './analyze/global', './analyze/render']) {
      expect(exports, entry).toContain(entry);
    }
  });
});
