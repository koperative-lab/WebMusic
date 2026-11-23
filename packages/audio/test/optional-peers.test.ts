// The package's optional engines are reached only by dynamic imports of
// literal names that its manifest declares as optional peers. That pair is
// what lets a consumer's bundler include an installed engine and leave out a
// missing one without a list of its own (DEC-094).
import {readdirSync, readFileSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {describe, expect, it} from 'vitest';

const root = fileURLToPath(new URL('..', import.meta.url));
const manifest = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')) as {
  dependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  peerDependenciesMeta?: Record<string, {optional?: boolean}>;
};

function sources(directory: string): string[] {
  return readdirSync(directory, {withFileTypes: true}).flatMap((entry) => {
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) return sources(file);
    return /\.tsx?$/.test(entry.name) && !entry.name.endsWith('.d.ts') ? [file] : [];
  });
}

const packageName = (specifier: string) => specifier.split('/').slice(0, specifier.startsWith('@') ? 2 : 1).join('/');
/** Comments may show an import as an example; only code counts. */
const code = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

describe('optional engines', () => {
  const dynamic = new Map<string, string[]>();
  const computed: string[] = [];
  for (const file of sources(path.join(root, 'src'))) {
    const text = code(readFileSync(file, 'utf8'));
    const relative = path.relative(root, file);
    for (const match of text.matchAll(/\bimport\(\s*(['"])([^'"]+)\1(?:\s+as\s+string)?\s*\)/g)) {
      const specifier = match[2]!;
      if (specifier.startsWith('.')) continue;
      dynamic.set(packageName(specifier), [...(dynamic.get(packageName(specifier)) ?? []), relative]);
    }
    // Anything else in an import() is a name computed at run time.
    for (const match of text.matchAll(/\bimport\(\s*([^'")\s][^)]*)\)/g)) computed.push(`${relative}: import(${match[1]})`);
  }

  it('imports every engine by a literal name a bundler can follow', () => {
    expect(computed).toEqual([]);
  });

  it('declares every dynamically imported package as an optional peer', () => {
    expect([...dynamic.keys()].length).toBeGreaterThan(0);
    for (const [name, files] of dynamic) {
      expect(manifest.peerDependencies?.[name], `${name} (${files.join(', ')}) is a peer`).toBeDefined();
      expect(manifest.peerDependenciesMeta?.[name]?.optional, `${name} is optional`).toBe(true);
      expect(manifest.dependencies?.[name], `${name} is not also a dependency`).toBeUndefined();
    }
  });

  it('imports its own dependencies statically', () => {
    for (const name of Object.keys(manifest.dependencies ?? {})) expect(dynamic.has(name), `${name} is imported one way`).toBe(false);
  });
});
