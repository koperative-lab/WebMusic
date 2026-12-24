// What a page loads for the packages' BUILT files, which the suites over src/
// cannot see: how the build divides the source into files decides which of it a
// bundler can leave out. The packages' `dist-exports` tests share this reading.

import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';

const requireHere = createRequire(import.meta.url);
const {buildSync} = createRequire(requireHere.resolve('tsup'))('esbuild') as typeof import('esbuild');
/** The engines a feature loads when it runs: every optional peer of the domains but the kit they draw with. */
const engines = ['score', 'audio']
  .flatMap((name) => Object.keys((requireHere(`../packages/${name}/package.json`) as {peerDependenciesMeta: object}).peerDependenciesMeta))
  .filter((name) => name !== '@webmusic/ui');

const build = (contents: string) => buildSync({
  stdin: {contents, resolveDir: fileURLToPath(new URL('.', import.meta.url))},
  bundle: true, write: false, outdir: 'out', platform: 'browser', format: 'esm', target: 'es2022', logLevel: 'silent',
  external: engines, splitting: true, minify: true, metafile: true,
}).metafile;

/** Whether `path` belongs to VexFlow, the library that engraves staves: some 550 KB, which a bundler never takes apart. */
export const engraves = (path: string): boolean => /(?:^|\/)vexflow(?:\/|$)/.test(path);

/**
 * What a page loads for `code` once it is bundled: the minified bytes, and the
 * files they come from. Parts imported only when a feature runs are not in it.
 */
export function pageLoad(code: string): {readonly bytes: number; readonly files: readonly string[]} {
  const {outputs} = build(code);
  // A set is walked in the order it grows, so this visits what each file imports in turn.
  const loaded = new Set(['out/stdin.js']);
  for (const path of loaded) {
    for (const {path: next, kind, external} of outputs[path]!.imports) if (!external && kind !== 'dynamic-import') loaded.add(next);
  }
  const parts = [...loaded].map((path) => outputs[path]!);
  return {bytes: parts.reduce((sum, {bytes}) => sum + bytes, 0), files: parts.flatMap(({inputs}) => Object.keys(inputs))};
}

/** Every module the files of an entry import, used or not: what a page without a bundler and Node's `require` go through. */
export function reachedBy(entry: string): readonly string[] {
  return [`import '${entry}'`, `require('${entry}')`]
    .flatMap((code) => Object.values(build(code).inputs).flatMap(({imports}) => imports.map(({path}) => path)));
}
