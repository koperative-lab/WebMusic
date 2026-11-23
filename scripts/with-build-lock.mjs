#!/usr/bin/env node
// Serialize the commands that rebuild or read the packages' `dist/` in one
// checkout (DEC-094). `build:packages` rewrites each `dist/` in place and
// prunes it afterwards (clean-dist.mjs), so a second build or gate started
// meanwhile would read one package from two builds. Every locked command takes one directory lock; a
// command run inside a locked one (the gate's own `build:packages`) inherits
// it through WEBMUSIC_BUILD_LOCK instead of waiting on itself.
//
// Usage: node scripts/with-build-lock.mjs <command> [args...]
import {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {mkdir, readdir, rename, rmdir, unlink, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {fileURLToPath} from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const BUILD_LOCK_ENV = 'WEBMUSIC_BUILD_LOCK';
export const DEFAULT_BUILD_LOCK = path.join(repoRoot, 'node_modules', '.cache', 'webmusic-build-lock');

/**
 * Run `action` while holding the checkout's build lock. The lock is a
 * directory renamed into place atomically, holding one `<pid>-<uuid>` file;
 * a lock whose process has exited is reclaimed. `action` receives the owner
 * token to hand to nested commands. With `env[BUILD_LOCK_ENV]` already set the
 * caller holds the lock, so `action` runs at once.
 */
export async function withBuildLock(action, {lock = DEFAULT_BUILD_LOCK, env = process.env, timeout = 30 * 60_000, poll = 250, log = () => {}} = {}) {
  const inherited = env[BUILD_LOCK_ENV];
  if (inherited) return action(inherited);
  const directory = path.dirname(lock);
  const owner = `${process.pid}-${randomUUID()}`;
  const candidate = `${lock}-${owner}`;
  const deadline = Date.now() + timeout;
  await mkdir(directory, {recursive: true});
  await mkdir(candidate);
  let acquired = false;
  let announced = false;
  try {
    await writeFile(path.join(candidate, owner), '');
    while (!acquired) {
      try {
        await rename(candidate, lock);
        acquired = true;
      } catch (error) {
        if (!['EEXIST', 'ENOTEMPTY', 'EPERM'].includes(error.code)) throw error;
        let owners;
        try { owners = await readdir(lock); } catch (readError) {
          if (readError.code === 'ENOENT') continue;
          throw readError;
        }
        if (owners.length === 0) {
          await removeEmptyDirectory(lock);
          continue;
        }
        const pid = owners.length === 1 && /^\d+-[0-9a-f-]+$/.test(owners[0]) ? Number(owners[0].split('-')[0]) : NaN;
        if (!Number.isSafeInteger(pid) || pid <= 0) throw new Error(`Invalid build lock: ${lock}. Remove it once no build is running.`, {cause: error});
        if (!isAlive(pid)) {
          await removeOwner(lock, owners[0]);
          continue;
        }
        if (Date.now() >= deadline) throw new Error(`Process ${pid} still holds the build lock ${lock}.`, {cause: error});
        if (!announced) {
          announced = true;
          log(`Waiting for process ${pid}, which is building or checking the packages…`);
        }
        await delay(poll);
      }
    }
    return await action(owner);
  } finally {
    if (acquired) await removeOwner(lock, owner);
    else await removeOwner(candidate, owner);
  }
}

function isAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === 'EPERM';
  }
}

async function removeEmptyDirectory(directory) {
  try { await rmdir(directory); } catch (error) {
    if (!['ENOENT', 'ENOTEMPTY', 'EEXIST'].includes(error.code)) throw error;
  }
}

async function removeOwner(directory, owner) {
  try { await unlink(path.join(directory, owner)); } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  await removeEmptyDirectory(directory);
}

/** Run a command with the lock held; resolve to its exit code. */
export function runLocked(command, args, {owner, env = process.env, cwd = repoRoot} = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {cwd, env: {...env, [BUILD_LOCK_ENV]: owner}, stdio: 'inherit', shell: process.platform === 'win32'});
    const forward = (signal) => { child.kill(signal); };
    process.on('SIGINT', forward);
    process.on('SIGTERM', forward);
    child.on('error', reject);
    child.on('exit', (code, signal) => {
      process.off('SIGINT', forward);
      process.off('SIGTERM', forward);
      resolve(code ?? (signal ? 1 : 0));
    });
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [command, ...args] = process.argv.slice(2);
  if (!command) {
    console.error('Usage: node scripts/with-build-lock.mjs <command> [args...]');
    process.exit(2);
  }
  try {
    process.exitCode = await withBuildLock((owner) => runLocked(command, args, {owner}), {log: (message) => console.error(message)});
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
