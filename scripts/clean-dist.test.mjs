import assert from 'node:assert/strict';
import {mkdtemp, mkdir, readFile, readdir, rm, utimes, writeFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import {DIST_CLOCK_MARGIN, beginDist, pruneDist} from './clean-dist.mjs';
import {packageDirectories} from './package-policy.mjs';

const repository = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

async function workspace() {
  const cwd = await mkdtemp(path.join(os.tmpdir(), 'webmusic-clean-dist-'));
  return {cwd, cache: path.join(cwd, '.cache'), dist: path.join(cwd, 'dist')};
}

test('a build keeps its previous files until it replaces them, then loses only the stale ones', async () => {
  const {cwd, cache, dist} = await workspace();
  try {
    await mkdir(path.join(dist, 'old'), {recursive: true});
    const past = new Date(Date.now() - 60_000);
    for (const file of ['index.js', 'chunk-OLD.js', 'old/entry.js']) {
      await writeFile(path.join(dist, file), 'previous');
      await utimes(path.join(dist, file), past, past);
    }
    await beginDist('dist', {cwd, cache});
    // The previous build is still whole while the new one runs.
    assert.deepEqual((await readdir(dist)).sort(), ['chunk-OLD.js', 'index.js', 'old']);
    await writeFile(path.join(dist, 'index.js'), 'next');
    await writeFile(path.join(dist, 'chunk-NEW.js'), 'next');
    const removed = await pruneDist('dist', {cwd, cache});
    assert.deepEqual(removed.map((file) => path.relative(dist, file)).sort(), ['chunk-OLD.js', path.join('old', 'entry.js')]);
    assert.deepEqual((await readdir(dist)).sort(), ['chunk-NEW.js', 'index.js']);
  } finally { await rm(cwd, {recursive: true, force: true}); }
});

test('a build begins only once the clock files are stamped with is past its moment', async () => {
  const {cwd, cache} = await workspace();
  try {
    const start = await beginDist('dist', {cwd, cache});
    // A filesystem's coarse clock trails Date.now(): returning at the moment itself let a file written next read as older.
    assert.ok(DIST_CLOCK_MARGIN >= 20);
    assert.ok(Date.now() >= start + DIST_CLOCK_MARGIN, `returned ${start + DIST_CLOCK_MARGIN - Date.now()} ms early`);
    await writeFile(path.join(cwd, 'dist', 'first.js'), 'next');
    assert.deepEqual(await pruneDist('dist', {cwd, cache}), []);
  } finally { await rm(cwd, {recursive: true, force: true}); }
});

test('pruning needs a build that was begun, and stays inside the package', async () => {
  const {cwd, cache} = await workspace();
  try {
    await assert.rejects(pruneDist('dist', {cwd, cache}), /no build of/);
    await assert.rejects(beginDist('..', {cwd, cache}), /refusing/);
    await assert.rejects(beginDist('.', {cwd, cache}), /refusing/);
  } finally { await rm(cwd, {recursive: true, force: true}); }
});

test('a package prunes its dist before the notices are written into its bundles', async () => {
  // The notices go into every bundle that has a source map, and one written again is no longer older than the build.
  for (const directory of packageDirectories) {
    const {scripts} = JSON.parse(await readFile(path.join(repository, directory, 'package.json'), 'utf8'));
    const steps = scripts.build.split('&&').map((step) => step.trim());
    const prune = steps.findIndex((step) => step.includes('--prune')), notices = steps.findIndex((step) => step.includes('bundle-notices'));
    assert.ok(prune >= 0, directory);
    if (notices >= 0) assert.ok(prune < notices, `${directory} writes notices into bundles of the build before`);
  }
});
