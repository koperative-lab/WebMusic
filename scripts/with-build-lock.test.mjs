import assert from 'node:assert/strict';
import {mkdtemp, mkdir, readdir, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import test from 'node:test';
import {BUILD_LOCK_ENV, withBuildLock} from './with-build-lock.mjs';

async function scratch(t) {
  const root = await mkdtemp(path.join(tmpdir(), 'webmusic-build-lock-'));
  t.after(() => rm(root, {recursive: true, force: true}));
  return path.join(root, 'cache', 'lock');
}

test('two holders run one after the other', async (t) => {
  const lock = await scratch(t);
  const events = [];
  const hold = (name) => withBuildLock(async () => {
    events.push(`${name} start`);
    await delay(40);
    events.push(`${name} end`);
  }, {lock, env: {}, poll: 5});
  await Promise.all([hold('a'), hold('b')]);
  assert.deepEqual(events.map((event) => event.split(' ')[1]), ['start', 'end', 'start', 'end']);
  assert.deepEqual(await readdir(path.dirname(lock)), []);
});

test('a command inside a locked one inherits the lock', async (t) => {
  const lock = await scratch(t);
  const result = await withBuildLock(
    (owner) => withBuildLock((inner) => inner, {lock, env: {[BUILD_LOCK_ENV]: owner}, timeout: 50}),
    {lock, env: {}},
  );
  assert.match(result, /^\d+-/);
});

test('a lock left by an exited process is reclaimed', async (t) => {
  const lock = await scratch(t);
  await mkdir(lock, {recursive: true});
  // A pid that cannot exist on any supported platform.
  await writeFile(path.join(lock, '2147483646-00000000-0000-0000-0000-000000000000'), '');
  assert.equal(await withBuildLock(() => 'ran', {lock, env: {}, timeout: 1000, poll: 5}), 'ran');
});

test('a live holder past the timeout is reported, and the lock is released after a failure', async (t) => {
  const lock = await scratch(t);
  let release;
  const holding = withBuildLock(() => new Promise((resolve) => { release = resolve; }), {lock, env: {}});
  while (!release) await delay(5);
  await assert.rejects(withBuildLock(() => 'late', {lock, env: {}, timeout: 30, poll: 5}), /still holds the build lock/);
  release();
  await holding;
  await assert.rejects(withBuildLock(() => { throw new Error('build failed'); }, {lock, env: {}}), /build failed/);
  assert.equal(await withBuildLock(() => 'free', {lock, env: {}, timeout: 100}), 'free');
});
