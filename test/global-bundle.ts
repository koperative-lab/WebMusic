// The packages' script-tag bundles, run as a page runs them. Each carries its
// own copy of the packages, so only the BUILT files show whether what one of
// them defines works, and works with the others. The `global-bundles` tests of
// the packages share this.

import {existsSync, readFileSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';

// Not `new URL(…, import.meta.url)`: with a document Vite takes that for an asset of the page.
const pathOf = (name: string): string => join(dirname(fileURLToPath(import.meta.url)), '../packages', `${name}.global.js`);

/** Whether a bundle, such as `audio/dist/play/auto`, has been built. */
export const hasBundle = (name: string): boolean => existsSync(pathOf(name));

/** Run a bundle as a `<script>` does: in the global scope, where it leaves its global. */
export function loadBundle(name: string): void {
  // An indirect eval is a script: its `var` is the page's.
  (0, eval)(readFileSync(pathOf(name), 'utf8'));
}

/**
 * The modules a bundle wraps for an `import()` and never starts. What they
 * define stays undefined, and the first use of it fails: a bundler that takes
 * a file to be free of side effects can lose the call. Gives how many modules
 * are wrapped too, since a bundle written differently would show none.
 */
export function wrappedModules(name: string): {readonly count: number; readonly unstarted: readonly string[]} {
  const text = readFileSync(pathOf(name), 'utf8');
  // The bundler's helper is `start = (load, result) => () => (load && (…), result)`, with one more argument for what failed.
  const helper = /([\w$]+)=\(([\w$]+),[\w$]+(?:,([\w$]+))?\)=>\(\)=>(?:\{if\(\3\)throw|\(\2&&)/.exec(text.slice(0, 5000))?.[1];
  if (!helper) return {count: 0, unstarted: []};
  const wrapped = [...text.matchAll(new RegExp(`([\\w$]+)=${helper.replace(/\$/g, '\\$')}\\(\\(\\)=>\\{`, 'g'))];
  const started = new Set([...text.matchAll(/(?<![\w$.])([\w$]+)\(\)/g)].map(([, call]) => call));
  return {count: wrapped.length, unstarted: wrapped.filter(([, module]) => !started.has(module!)).map(({index}) => text.slice(index, index! + 160))};
}
