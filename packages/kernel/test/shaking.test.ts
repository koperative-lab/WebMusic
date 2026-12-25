// What a page takes along with one name of the module entry. A bundler leaves
// out a class nothing uses, unless something is written on it afterwards: then
// it keeps the class and all it needs. The files are built as they are for the
// package, and one name is bundled from them as an application would.
import {createRequire} from 'node:module';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';
import ts from 'typescript';
import {expect, it} from 'vitest';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const {build} = createRequire(import.meta.url)('esbuild') as {
  build(options: Record<string, unknown>): Promise<{outputFiles: {text: string}[]}>;
};

it('brings one small name of the module entry into a page without the module system', async () => {
  const tsconfig = join(ROOT, 'tsconfig.build.json');
  const {options} = ts.getParsedCommandLineOfConfigFile(tsconfig, {}, {...ts.sys, onUnRecoverableConfigFileDiagnostic: (problem) => { throw new Error(String(problem.messageText)); }})!;
  const shared = {bundle: true, format: 'esm', write: false, logLevel: 'silent'};
  const entry = (await build({...shared, tsconfig, target: ts.ScriptTarget[options.target!], entryPoints: [join(ROOT, 'src/module.ts')]})).outputFiles[0]!.text;
  const page = (await build({
    ...shared, minify: true, stdin: {contents: 'import {panelParameterOf} from "entry"; globalThis.used = panelParameterOf;'},
    plugins: [{name: 'entry', setup(api: {onResolve: (...args: unknown[]) => void; onLoad: (...args: unknown[]) => void}) {
      api.onResolve({filter: /^entry$/}, () => ({path: 'entry', namespace: 'entry'}));
      api.onLoad({filter: /.*/, namespace: 'entry'}, () => ({contents: entry}));
    }}],
  })).outputFiles[0]!.text;
  expect(page).toContain('used');
  expect(entry.length).toBeGreaterThan(200_000);
  expect(page.length).toBeLessThan(10_000);
}, 30_000);
