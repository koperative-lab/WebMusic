import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';

// Compile the audio thread in isolation. Resolve the same esbuild that tsup
// uses and the same workspace sources as the browser bundles. The package
// entry inventory imports tsup.config.mjs without building anything.
let sources;
export function workletDefines() {
  if (!sources) {
    const fromTsup = createRequire(createRequire(import.meta.url).resolve('tsup'));
    const {buildSync} = fromTsup('esbuild');
    const directory = fileURLToPath(new URL('../', import.meta.url));
    const bundle = contents => JSON.stringify(buildSync({
      absWorkingDir: directory,
      stdin: {contents, resolveDir: directory},
      tsconfig: '../../scripts/tsconfig.browser-iife.json',
      platform: 'browser',
      target: 'es2020',
      format: 'iife',
      bundle: true,
      minify: true,
      write: false,
    }).outputFiles[0].text);
    sources = {
      __WM_STRETCH_WORKER__: bundle("import {installStretchWorker} from './src/play/core/stretch-plan'; installStretchWorker();"),
      __WM_STRETCH_WORKLET__: bundle("import {registerStretchWorklet} from './src/play/core/stretch-worklet'; registerStretchWorklet();"),
      __WM_TEMPO_WORKLET__: bundle("import {registerTempoWorklet} from './src/analyze/core/tempo-worklet'; registerTempoWorklet();"),
    };
  }
  return sources;
}
