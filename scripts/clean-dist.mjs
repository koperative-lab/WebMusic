// Keeps a package's dist/ free of stale files without ever emptying it
// (DEC-094).
//
//   node scripts/clean-dist.mjs --begin dist   before the build writes
//   node scripts/clean-dist.mjs --prune dist   after its last new file, before
//                                              a step that writes into the files there are
//   node scripts/clean-dist.mjs dist           remove it outright
//
// A build overwrites dist/ in place and then prunes what it did not write:
// every file older than the moment `--begin` recorded, and the directories
// that leaves empty. A consumer reading dist/ meanwhile — a dev server of
// this or another checkout — finds the previous build until each file is
// replaced, never a missing package, which is what removing dist/ first gave
// it for the length of the build.
//
// Why this is not tsup's own `clean: true`: the family packages build
// several tsup configs (ESM, CJS, and one IIFE pass per capability) that
// tsup runs CONCURRENTLY against one output directory. `clean` belongs to a
// single config, and its delete sweep is asynchronous — it globs the old
// dist, then unlinks what it found while the other configs are already
// writing. A capability's freshly written `dist/<cap>/auto.global.js` can be
// unlinked by that sweep because the path was in the glob from the previous
// build. Pruning once, after every step has written, has no such race.
import {mkdir, readFile, readdir, rm, rmdir, stat, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {fileURLToPath} from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function resolveTarget(target, cwd) {
  const resolved = path.resolve(cwd, target);
  if (path.relative(cwd, resolved).startsWith('..') || resolved === cwd) {
    throw new Error(`clean-dist: refusing to touch ${resolved} — it is not inside ${cwd}.`);
  }
  return resolved;
}

function markerOf(resolved, cache) {
  return path.join(cache, `${path.relative(repoRoot, resolved).replace(/[^a-zA-Z0-9._-]+/g, '_') || 'root'}.json`);
}

/**
 * How long past the recorded moment `beginDist` waits, in milliseconds. A
 * filesystem stamps a file with the kernel's coarse clock, which can trail
 * `Date.now()` by a tick (a few milliseconds on Linux): a file written just
 * as the moment passed could otherwise read as older than it and be pruned.
 */
export const DIST_CLOCK_MARGIN = 50;

/**
 * Record the start of a build of `target`. The moment is a whole second, and
 * this returns only once the coarse clock files are stamped with has passed it
 * too, so a file written afterwards is never older than it, even where a
 * filesystem keeps whole seconds only.
 */
export async function beginDist(target, {cwd = process.cwd(), cache = path.join(repoRoot, 'node_modules', '.cache', 'webmusic-dist')} = {}) {
  const resolved = resolveTarget(target, cwd);
  const start = Math.ceil(Date.now() / 1000) * 1000;
  await mkdir(cache, {recursive: true});
  await mkdir(resolved, {recursive: true});
  await writeFile(markerOf(resolved, cache), JSON.stringify({start}));
  const wait = start + DIST_CLOCK_MARGIN - Date.now();
  if (wait > 0) await delay(wait);
  return start;
}

/** Remove every file of `target` last written before its build began, then the directories left empty. Returns the removed files. */
export async function pruneDist(target, {cwd = process.cwd(), cache = path.join(repoRoot, 'node_modules', '.cache', 'webmusic-dist')} = {}) {
  const resolved = resolveTarget(target, cwd);
  const marker = markerOf(resolved, cache);
  let start;
  try { start = JSON.parse(await readFile(marker, 'utf8')).start; } catch { start = undefined; }
  if (!Number.isFinite(start)) throw new Error(`clean-dist: no build of ${resolved} was begun. Run it with --begin first.`);
  const removed = [];
  const sweep = async (directory) => {
    let kept = 0;
    for (const entry of await readdir(directory, {withFileTypes: true})) {
      const filename = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        if (await sweep(filename)) kept += 1;
        else await rmdir(filename);
      } else if ((await stat(filename)).mtimeMs < start) {
        await rm(filename, {force: true});
        removed.push(filename);
      } else kept += 1;
    }
    return kept > 0;
  };
  await sweep(resolved);
  await rm(marker, {force: true});
  return removed;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const mode = args.find((arg) => arg.startsWith('--'));
  const target = args.find((arg) => !arg.startsWith('--')) ?? 'dist';
  try {
    if (mode === '--begin') await beginDist(target);
    else if (mode === '--prune') await pruneDist(target);
    else if (mode === undefined) await rm(resolveTarget(target, process.cwd()), {recursive: true, force: true});
    else throw new Error(`clean-dist: unknown option ${mode}.`);
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
