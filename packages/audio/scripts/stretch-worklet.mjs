import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';

// Compile the audio thread in isolation. Resolve the same esbuild that tsup
// uses and the same workspace sources as the browser bundles. The package
// entry inventory imports tsup.config.mjs without building anything.
let source;
export function stretchWorkletDefines() {
  if (source === undefined) {
    const fromTsup = createRequire(createRequire(import.meta.url).resolve('tsup'));
    const {buildSync} = fromTsup('esbuild');
    const directory = fileURLToPath(new URL('../', import.meta.url));
    const result = buildSync({
      absWorkingDir: directory,
      stdin: {
        contents: "import {registerStretchWorklet} from './src/play/core/stretch-worklet'; registerStretchWorklet();",
        resolveDir: directory,
      },
      tsconfig: '../../scripts/tsconfig.browser-iife.json',
      platform: 'browser',
      target: 'es2020',
      format: 'iife',
      bundle: true,
      minify: true,
      write: false,
    });
    source = JSON.stringify(result.outputFiles[0].text);
  }
  return {__WM_STRETCH_WORKLET__: source};
}
