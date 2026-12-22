import {existsSync} from 'node:fs';
import {createRequire} from 'node:module';
import {relative} from 'node:path';
import {fileURLToPath} from 'node:url';
import {describe, expect, it} from 'vitest';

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
    // The integrated API also returns the 3-second short-term LUFS curve.
    expect(file.text).toContain('shortTerm');
    expect(file.contents.byteLength).toBeLessThan(3400);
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
    expect(initial.reduce((total, file) => total + file.contents.length, 0)).toBeLessThan(100000);
  });
});
