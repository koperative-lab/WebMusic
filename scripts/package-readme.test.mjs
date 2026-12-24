// The README is what npm shows of a package: it names every entry the export map offers, no entry it does not, and beside
// each optional peer the entries that cannot be imported without it.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import {packageDirectories, staticOptionalPeerEntries} from './package-policy.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
/** The public subpath of a build entry of the policy: `view/element/auto.ts` is `/view/auto`, `react/index.tsx` is `/react`. */
const subpathOf = entry => `/${entry.replace(/\.tsx?$/, '').replace(/\/index$/, '').replace(/\/element\/auto$/, '/auto')}`;

for (const directory of packageDirectories) {
  const manifest = JSON.parse(readFileSync(path.join(root, directory, 'package.json'), 'utf8'));
  const lines = readFileSync(path.join(root, directory, 'README.md'), 'utf8').split('\n');
  const entries = Object.keys(manifest.exports).filter(subpath => subpath !== './package.json').map(subpath => manifest.name + subpath.slice(1));

  test(`${manifest.name}'s README lists every entry of its export map, and none it does not have`, () => {
    const listed = lines.map(line => /^\| `(@webmusic\/[a-z0-9/-]+)` \|/.exec(line)?.[1]).filter(name => name === manifest.name || name?.startsWith(`${manifest.name}/`));
    assert.deepEqual([...new Set(listed)].sort(), [...entries].sort());
  });

  const needed = new Map();
  for (const [entry, peers] of Object.entries(staticOptionalPeerEntries[manifest.name] ?? {})) for (const peer of peers) needed.set(peer, [...(needed.get(peer) ?? []), subpathOf(entry)]);
  for (const [peer, subpaths] of needed) {
    test(`${manifest.name}'s README says which entries need ${peer}`, () => {
      const said = lines.filter(line => line.startsWith('|') && line.includes(`\`${peer}\``));
      const missing = said.map(line => subpaths.filter(subpath => !line.includes(`\`${subpath}\``) && !line.includes(`\`${manifest.name}${subpath}\``)));
      assert.ok(missing.some(left => left.length === 0), `no row names ${peer} with ${subpaths.join(', ')}; the nearest lacks ${missing.sort((a, b) => a.length - b.length)[0]?.join(', ') ?? 'everything'}`);
    });
  }
}
