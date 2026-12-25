import {readdirSync, readFileSync} from 'node:fs';
import {defineConfig} from 'tsup';
import {workletDefines} from './scripts/worklets.mjs';

const manifest = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'));
/**
 * The optional engines: every optional peer but the two the package composes
 * with (the UI Kit, which the browser bundles carry, and React). Each is
 * imported by its literal name only when its feature runs, so a browser
 * bundle leaves that import in place for the page to satisfy, with an import
 * map, or to fail as a missing engine does.
 */
export const optionalEngines = Object.entries(manifest.peerDependenciesMeta ?? {})
  .filter(([name, meta]) => meta.optional && name !== '@webmusic/ui' && name !== 'react')
  .map(([name]) => name);

/**
 * Every published module entry. This list is the single source of truth for
 * the dist layout: scripts/check-architecture.mjs imports it to reconcile
 * build entries against the exports map, so add entries here and in
 * package.json#exports together.
 */
export const moduleEntries = [
  'src/index.ts',
  'src/io/index.ts',
  'src/io/load.ts',
  'src/io/formats.ts',
  'src/io/worker-client.ts',
  'src/io/worker-protocol.ts',
  'src/io/worker.ts',
  'src/view/index.ts',
  'src/view/headless/index.ts',
  'src/view/render/index.ts',
  'src/view/element/index.ts',
  'src/view/element/auto.ts',
  'src/view/element/global.ts',
  'src/play/index.ts',
  'src/play/headless/index.ts',
  'src/play/headless/groups/player.ts',
  'src/play/headless/groups/instrument.ts',
  'src/play/headless/groups/effect.ts',
  'src/play/headless/groups/mixer.ts',
  'src/play/headless/groups/recorder.ts',
  'src/play/headless/groups/buffer.ts',
  'src/play/drivers.ts',
  'src/play/element/index.ts',
  'src/play/element/auto.ts',
  'src/play/element/global.ts',
  'src/analyze/index.ts',
  'src/analyze/headless/index.ts',
  'src/analyze/render/index.ts',
  'src/analyze/element/index.ts',
  'src/analyze/element/auto.ts',
  'src/analyze/element/global.ts',
  'src/analyze/transcribe.ts',
  'src/analyze/worker-client.ts',
  'src/analyze/worker-protocol.ts',
  'src/analyze/worker.ts',
  'src/react/index.tsx',
];

/**
 * Each Element's own module, built as a file beside the entry that exports
 * it. A bundler keeps a class with static fields wherever it keeps the file,
 * so Elements that shared one would come together: a page that defines one
 * Element would carry the others with all they use. As files, `sideEffects`
 * in package.json lets a bundler leave them out. They publish nothing, so
 * they are not among `moduleEntries`.
 */
const elementModules = ['view', 'play', 'analyze'].flatMap((capability) =>
  readdirSync(new URL(`src/${capability}/element/`, import.meta.url))
    .filter((file) => file.startsWith('audio-'))
    .map((file) => `src/${capability}/element/${file}`));

function embedWorklets(options) {
  options.define = {...options.define, ...workletDefines()};
}

/**
 * `ignoreAnnotations` for the bundles with lazy modules. What a bundle in one
 * file imports lazily is wrapped in a function that starts it, and so is what
 * that shares with the rest. Of a barrel that is declared free of side
 * effects, as Kernel's are, esbuild may then leave out the call that starts a
 * module behind it: `new InsertChain()` was a call of `undefined`, and no
 * `<audio-player>` could play. Without the declarations each module is started
 * where it is imported, for 1 KB more after gzip.
 */
const iife = (capability, globalName, ignoreAnnotations) => ({
  entry: {[`${capability}/auto`]: `src/${capability}/element/auto.ts`},
  format: ['iife'],
  globalName,
  platform: 'browser',
  tsconfig: '../../scripts/tsconfig.browser-iife.json',
  minify: true,
  sourcemap: true,
  define: {'import.meta.url': 'undefined'},
  // tsup applies `external` to module formats only; a browser bundle takes it through esbuild.
  esbuildOptions(options) {
    embedWorklets(options);
    options.ignoreAnnotations = ignoreAnnotations;
    options.external = [...(options.external ?? []), ...optionalEngines];
  },
});

export default defineConfig([
  // ESM: code-split so the core model and other shared modules live in ONE
  // chunk — subpath entries must share class identity, not carry copies.
  // No `clean: true` here: tsup runs these configs concurrently against one
  // dist, and a per-config clean sweep deletes the other configs' fresh
  // output. `scripts/clean-dist.mjs` prunes dist once, after every step has written.
  {
    entry: [...moduleEntries, ...elementModules],
    format: ['esm'],
    esbuildOptions: embedWorklets,
    tsconfig: 'tsconfig.build.json',
    dts: {entry: moduleEntries},
    sourcemap: true,
  },
  // tsup also splits CJS through Rollup. Keep one Core implementation per
  // format so clips, sequences and error classes created through one entry
  // remain the same objects and classes in every other entry.
  // `import.meta.url` is compiled away so the worker clients fall back
  // to configured/explicit workers.
  {
    entry: [...moduleEntries, ...elementModules],
    format: ['cjs'],
    esbuildOptions: embedWorklets,
    tsconfig: 'tsconfig.build.json',
    splitting: true,
    dts: {entry: moduleEntries},
    sourcemap: true,
    define: {'import.meta.url': 'undefined'},
  },
  // Browser IIFEs: <script>-tag bundles registering each capability's
  // elements and global. They bundle kernel and sibling capabilities from
  // SOURCE via the repo-level browser tsconfig paths — never from dist.
  iife('view', 'WebMusicAudioView', true),
  iife('play', 'WebMusicAudioPlay', true),
  iife('analyze', 'WebMusicAudioAnalyze', false),
]);
