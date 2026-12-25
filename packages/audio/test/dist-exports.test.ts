import {existsSync} from 'node:fs';
import {createRequire} from 'node:module';
import {relative} from 'node:path';
import {fileURLToPath} from 'node:url';
import {describe, expect, it} from 'vitest';
import {pageLoad} from '../../../test/page-load';

// Exercises the BUILT dist files, unlike the other suites which import src/.
// Each published format must keep one Core implementation shared by its
// entries, or errors and clips created through one entry fail instanceof
// checks and lose their codes in another.
const hasDist = existsSync(new URL('../dist/index.js', import.meta.url)) && existsSync(new URL('../dist/index.cjs', import.meta.url));
const requireBuilt = createRequire(import.meta.url);
const load = (name: string, extension: string) => extension === 'js'
  ? import(new URL(`../dist/${name}.js`, import.meta.url).href)
  : Promise.resolve(requireBuilt(fileURLToPath(new URL(`../dist/${name}.cjs`, import.meta.url))));

describe.skipIf(!hasDist)('@webmusic/audio built dist', () => {
  it.each(['js', 'cjs'])('Analyze Headless keeps session, meter, worker and live tracker exports (%s)', async (extension) => {
    const entry = await load('analyze/headless/index', extension);
    expect(Object.keys(entry).sort()).toEqual([
      'AnalysisJob', 'AudioMeterController', 'AudioMeterDisplay', 'LoudnessEstimator', 'LoudnessHistogram',
      'acquireAudioAnalysis', 'acquireAudioTimeline', 'configureAnalysisWorkerScriptUrl',
      'createAnalysisPlugins', 'createAnalysisWorker', 'createAudioAnalysisSession', 'createAudioFrameReader',
      'createAudioMeterController', 'createAudioMeterDisplay', 'createMicrophoneTempoTracker', 'createRealtimeAnalyzer',
      'createTempoTracker', 'createTransientDetector',
    ]);
  });

  it.each(['js', 'cjs'])('View editing and Play export entries share Core classes and keep failure codes (%s)', async (extension) => {
    const root = await load('index', extension);
    const view = await load('view/index', extension);
    const headless = await load('view/headless/index', extension);
    const play = await load('play/index', extension);
    expect(view.AudioEditError).toBe(root.AudioEditError);
    expect(view.AudioSequenceError).toBe(root.AudioSequenceError);
    expect(typeof view.applyAudioOperations).toBe('function');
    expect(typeof play.exportAudioSequenceWav).toBe('function');
    const clip = root.createAudioClip({sampleRate: 8000, channelData: [new Float32Array(8)]});
    const editor = headless.createAudioClipEditor(clip);
    const result = editor.execute({version: 1, documentId: editor.getSnapshot().documentId, expectedRevision: 0,
      label: 'Split', operations: [{type: 'split', segmentId: 'missing', frame: 4, leftId: 'a', rightId: 'b'}]});
    expect(result.status).toBe('failed');
    expect(result.error).toBeInstanceOf(root.AudioEditError);
    expect(result.error.code).toBe('unknown-segment');
    editor.dispose();
  });
});

// Measure a consumer of the published entries, including the bundled Kernel.
// A small source file alone doesn't guarantee a small import from a barrel.
describe.skipIf(!hasDist)('Audio browser imports', () => {
  const {buildSync} = createRequire(requireBuilt.resolve('tsup'))('esbuild') as typeof import('esbuild');
  function bundle(name: string, entry: string, splitting = false) {
    return buildSync({
      stdin: {contents: `export {${name}} from '@webmusic/audio/${entry}'`, resolveDir: fileURLToPath(new URL('../', import.meta.url))},
      bundle: true, write: false, outdir: 'out', platform: 'browser', format: 'esm', logLevel: 'silent',
      external: Object.keys(requireBuilt('../package.json').peerDependenciesMeta),
      target: 'es2022', minify: true, splitting, metafile: true,
    });
  }

  it('keeps clip models, feature tables and player capabilities out of standalone loudness', () => {
    const [file] = bundle('measureLoudness', 'analyze').outputFiles;
    expect(file.text).not.toMatch(/AudioClip|audio\.player-owner|perceptualSharpness|sustained|melodic/);
    // It holds the 3-second short-term curve, the rule for broken samples and the texts that name a refusal.
    expect(file.text).toContain('shortTerm');
    expect(file.contents.byteLength).toBeLessThan(4200);
  });

  it('defers the stretch processor and analysis worker in a split player build', () => {
    const {outputFiles, metafile} = bundle('createAudioClipPlayer', 'play/headless', true);
    const eager = new Set<string>();
    function visit(path: string) {
      if (eager.has(path)) return;
      eager.add(path);
      for (const edge of metafile.outputs[path].imports) {
        if (!edge.external && edge.kind !== 'dynamic-import') visit(edge.path);
      }
    }
    visit('out/stdin.js');
    const initial = outputFiles.filter(file => eager.has(relative(process.cwd(), file.path).replaceAll('\\', '/')));
    for (const marker of ['registerProcessor', 'WorkerGlobalScope']) {
      expect(outputFiles.some(file => file.text.includes(marker))).toBe(true);
      expect(initial.some(file => file.text.includes(marker))).toBe(false);
    }
    for (const file of initial) {
      expect(file.text).not.toMatch(/webmusic\.(buffer-recorder|microphone)|getUserMedia/);
    }
    expect(initial.reduce((total, file) => total + file.contents.length, 0)).toBeLessThan(108000);
  });

  /** Minified bytes a page loads to define one Element, with room for a feature and none for a second Element's player. */
  it.each(Object.entries({
    play: {
      defineAudioEffectElement: 75_000,
      defineAudioMicrophoneElement: 440_000,
      defineAudioMixerElement: 620_000,
      defineAudioPanelElement: 430_000,
      defineAudioPlayerElement: 640_000,
      defineAudioPlaylistElement: 280_000,
      defineAudioRecorderElement: 270_000,
    },
    view: {
      defineAudioClipElement: 500_000,
      defineAudioLiveElement: 82_000,
      defineAudioViewElement: 440_000,
    },
    analyze: {
      defineAudioLevelAnalyzerElement: 82_000,
      defineAudioMeterElement: 125_000,
      defineAudioOscilloscopeElement: 82_000,
      defineAudioSpectrumAnalyzerElement: 82_000,
      defineAudioTransientAnalyzerElement: 84_000,
    },
  }))('each %s Element comes without the others', async (capability, defines) => {
    const names = Object.keys(await load(`${capability}/element/index`, 'js')).filter((name) => /^define(?!All).*Element$/.test(name));
    expect(names.sort()).toEqual(Object.keys(defines).sort());
    for (const [name, limit] of Object.entries(defines)) {
      expect(pageLoad(`export {${name}} from '@webmusic/audio/${capability}/element'`).bytes, name).toBeLessThan(limit);
    }
    // One bundle after another: a busy machine needs more than the usual five seconds.
  }, 30_000);
});
