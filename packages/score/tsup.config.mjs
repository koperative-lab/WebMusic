import {readdirSync} from 'node:fs';
import {defineConfig} from 'tsup';

/**
 * Every published module entry. This list is the single source of truth for
 * the dist layout: scripts/check-architecture.mjs imports it to reconcile
 * build entries against the exports map, so add entries here and in
 * package.json#exports together.
 *
 * `src/analyze/worker-url.ts` is a deliberate non-public entry: it anchors the
 * default worker URL to `dist/analyze/` (entry modules are never hoisted into
 * shared chunks, so its `import.meta.url` stays next to `worker.js`).
 */
export const moduleEntries = [
  'src/index.ts',
  'src/io/index.ts',
  'src/io/load.ts',
  'src/io/formats/index.ts',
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
  'src/play/headless/groups/modulation.ts',
  'src/play/headless/groups/midi.ts',
  'src/play/headless/groups/recorder.ts',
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
  'src/analyze/worker-client.ts',
  'src/analyze/worker-protocol.ts',
  'src/analyze/worker.ts',
  'src/analyze/worker-url.ts',
  'src/react/index.tsx',
];

// Each capability's browser global has one declaration file of its own (see
// `globalDeclarations` below), so the shared declaration pass skips them.
const capabilitiesWithGlobals = ['play', 'view', 'analyze'];
const globalDeclarationEntries = capabilitiesWithGlobals.map((capability) => `src/${capability}/element/global.ts`);
const declarationEntries = moduleEntries.filter((entry) => !globalDeclarationEntries.includes(entry));

/**
 * Each Element's own module, built as a file beside the entry that exports
 * it. A bundler keeps a class with static fields wherever it keeps the file,
 * so Elements that shared one would come together: a page that defines one
 * Element would carry the others with all they use. As files, `sideEffects`
 * in package.json lets a bundler leave them out. They publish nothing, so
 * they are not among `moduleEntries`.
 */
const elementModules = capabilitiesWithGlobals.flatMap((capability) =>
  readdirSync(new URL(`src/${capability}/element/`, import.meta.url))
    .filter((file) => file.startsWith('score-'))
    .map((file) => `src/${capability}/element/${file}`));

/** The renderers behind `/view/render`, files for the same reason: only the staff brings the library that engraves. */
const rendererModules = ['piano-roll', 'staff', 'tab', 'waterfall'].map((name) => `src/view/render/renderers/${name}.ts`);

// Tonal's package metadata can drift from its published files across patch
// versions. Bundle this internal music-theory implementation so Score's public
// entries resolve from our built artifact alone in an external install.
const bundledTonalDependencies = [/^@tonaljs\//];

export default defineConfig([
  // ESM: code-split so the core model and other shared modules live in ONE
  // chunk — subpath entries must share class identity, not carry copies.
  // No `clean: true` here: tsup runs these configs concurrently against one
  // dist, and a per-config clean sweep deletes the other configs' fresh
  // output. `scripts/clean-dist.mjs` prunes dist once, after every step has written.
  {
    entry: [...moduleEntries, ...elementModules, ...rendererModules],
    format: ['esm'],
    tsconfig: 'tsconfig.build.json',
    dts: {entry: declarationEntries},
    noExternal: bundledTonalDependencies,
    sourcemap: true,
  },
  // tsup also splits CJS through Rollup. Keep one core implementation per
  // format so IO-created Score/Note/Rational instances work with the root API.
  // `import.meta.url` is compiled away so worker clients take their
  // documented in-process fallback (guarded by scripts/check-cjs-worker-client.mjs).
  {
    entry: [...moduleEntries, ...elementModules, ...rendererModules],
    format: ['cjs'],
    tsconfig: 'tsconfig.build.json',
    splitting: true,
    dts: {entry: declarationEntries},
    noExternal: bundledTonalDependencies,
    sourcemap: true,
    define: {'import.meta.url': 'undefined'},
  },
  // Preserve each browser global's reference to the public Element declaration.
  // Bundling its namespace with all entries turns imported type-only aliases
  // into invalid `typeof` values in rollup-plugin-dts's namespace rewriting.
  // Each IIFE has one ESM declaration target, not a CommonJS module contract.
  ...capabilitiesWithGlobals.map(globalDeclarations),
  // Browser IIFEs: <script>-tag bundles registering each capability's elements
  // and its WebMusicScore* global. They bundle kernel and sibling capabilities
  // from SOURCE via the repo-level browser tsconfig paths — never from dist.
  iife('play', 'WebMusicScorePlay'),
  iife('view', 'WebMusicScoreView'),
  iife('analyze', 'WebMusicScoreAnalyze'),
]);

function globalDeclarations(capability) {
  return {
    entry: {global: `src/${capability}/element/global.ts`},
    outDir: `dist/${capability}/element`,
    format: ['esm'],
    tsconfig: 'tsconfig.build.json',
    external: ['./index.js'],
    dts: {only: true},
  };
}

function iife(capability, globalName) {
  return {
    entry: {[`${capability}/auto`]: `src/${capability}/element/auto.ts`},
    format: ['iife'],
    globalName,
    platform: 'browser',
    tsconfig: '../../scripts/tsconfig.browser-iife.json',
    // Optional SoundFont playback must not add the peer's JS/WASM to every
    // script-tag download. tsup skips its external plugin for IIFEs, so set
    // esbuild's own option. Direct browser users supply an import map for it.
    esbuildOptions(options) {
      options.external = [...(options.external ?? []), 'spessasynth_lib'];
    },
    // A classic script has no module URL: worker clients take their
    // documented in-process fallback, as Audio's IIFEs do.
    ...(capability === 'play' ? {} : {define: {'import.meta.url': 'undefined'}}),
    minify: true,
    sourcemap: true,
  };
}
