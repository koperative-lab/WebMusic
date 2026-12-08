import {readFileSync} from 'node:fs';
import {defineConfig} from 'tsup';

/**
 * Every published module entry: scripts/check-architecture.mjs reconciles this
 * list against the exports map, so add entries here and in
 * package.json#exports together.
 */
export const moduleEntries = ['src/index.ts', 'src/component.ts', 'src/app.ts', 'src/runtime.ts', 'src/component/global.ts'];

const globalDeclarationEntry = 'src/component/global.ts';
const declarationEntries = moduleEntries.filter(entry => entry !== globalDeclarationEntry && entry !== 'src/runtime.ts');

/**
 * Optional engines of the packages the browser bundle carries (decoders,
 * analysis models, SoundFont playback). Each is imported by its literal name
 * only when its feature is used; they stay out of the bundle for a page's
 * import map to supply, or to fail as a missing engine does.
 */
const optionalEngines = ['../../packages/score', '../../packages/audio'].flatMap(directory => {
  const manifest = JSON.parse(readFileSync(new URL(`${directory}/package.json`, import.meta.url), 'utf8'));
  return Object.entries(manifest.peerDependenciesMeta ?? {})
    .filter(([name, meta]) => meta.optional && !name.startsWith('@webmusic/') && name !== 'react')
    .map(([name]) => name);
});

export default defineConfig([
  // No `clean: true`: these configs write one dist concurrently, and
  // `scripts/clean-dist.mjs` prunes it once after every step has written.
  {
    entry: moduleEntries,
    format: ['esm', 'cjs'],
    tsconfig: 'tsconfig.build.json',
    dts: {entry: declarationEntries},
    sourcemap: true,
  },
  // The browser global's declaration: one ESM declaration target that refers
  // to the public `/component` declarations instead of copying them.
  {
    entry: {global: globalDeclarationEntry},
    outDir: 'dist/component',
    format: ['esm'],
    tsconfig: 'tsconfig.build.json',
    external: ['../component.js', '../app.js'],
    dts: {only: true},
  },
  // Browser IIFE (DEC-095): `@webmusic/bridge/component` with Kernel, UI Kit,
  // Score and Audio bundled from SOURCE through the repo-level browser
  // tsconfig paths — never from dist — as the WebMusicComponent global.
  {
    // `/component` and `/app` together (DEC-142): an exported app runs on the same global.
    entry: {component: 'src/runtime.ts'},
    format: ['iife'],
    globalName: 'WebMusicComponent',
    platform: 'browser',
    tsconfig: '../../scripts/tsconfig.browser-iife.json',
    minify: true,
    sourcemap: true,
    define: {'import.meta.url': 'undefined'},
    // tsup applies `external` to module formats only; a browser bundle takes it through esbuild.
    esbuildOptions(options) {
      options.external = [...(options.external ?? []), ...optionalEngines];
    },
  },
]);
