import assert from 'node:assert/strict';
import {execFileSync, spawnSync} from 'node:child_process';
import {copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {test} from 'node:test';
import {packageDirectories} from './package-policy.mjs';

const scriptsDirectory = path.dirname(fileURLToPath(import.meta.url));
const canonical = 'git+https://github.com/example/WebMusic.git';

function checkout(t, origin) {
  const root = mkdtempSync(path.join(tmpdir(), 'webmusic-release-manifests-'));
  t.after(() => rmSync(root, {recursive: true, force: true}));
  mkdirSync(path.join(root, 'scripts'));
  for (const filename of ['release-manifests.mjs', 'release-surface.mjs', 'release-version.mjs', 'package-policy.mjs']) {
    copyFileSync(path.join(scriptsDirectory, filename), path.join(root, 'scripts', filename));
  }
  for (const directory of packageDirectories) {
    mkdirSync(path.join(root, directory), {recursive: true});
    writeFileSync(path.join(root, directory, 'package.json'), JSON.stringify({
      name: `@webmusic/${path.basename(directory)}`,
      version: '0.1.0',
      repository: {type: 'git', url: canonical, directory},
      publishConfig: {access: 'public'},
    }));
  }
  mkdirSync(path.join(root, 'packages/bridge/src'), {recursive: true});
  writeFileSync(path.join(root, 'packages/bridge/src/version.ts'), "export const BRIDGE_VERSION = '0.1.0';\n");
  mkdirSync(path.join(root, 'doc'), {recursive: true});
  writeFileSync(path.join(root, 'doc/package.json'), JSON.stringify({name: 'webmusic-doc', private: true}));
  if (origin !== undefined) {
    execFileSync('git', ['init', '--quiet', root]);
    if (origin !== null) execFileSync('git', ['-C', root, 'remote', 'add', 'origin', origin]);
  }
  return root;
}

function check(root, args = [], githubRepository) {
  const env = {...process.env};
  delete env.GITHUB_REPOSITORY;
  if (githubRepository) env.GITHUB_REPOSITORY = githubRepository;
  const result = spawnSync(process.execPath, ['scripts/release-manifests.mjs', ...args], {cwd: root, env, encoding: 'utf8'});
  return {status: result.status, output: `${result.stdout}${result.stderr}`};
}

test('explicit origin verification accepts GitHub HTTPS and both SSH URL forms', (t) => {
  for (const origin of [
    'https://github.com/example/WebMusic.git',
    'https://github.com/example/WebMusic/',
    'git@github.com:example/WebMusic.git',
    'ssh://git@github.com/example/WebMusic.git',
  ]) {
    const result = check(checkout(t, origin), ['--verify-origin']);
    assert.equal(result.status, 0, result.output);
  }
});

test('forks pass ordinary local checks but fail explicit publication-origin verification', (t) => {
  const root = checkout(t, 'git@github.com:contributor/WebMusic.git');
  const local = check(root);
  assert.equal(local.status, 0, local.output);
  const release = check(root, ['--verify-origin']);
  assert.equal(release.status, 1, release.output);
  assert.match(release.output, /expected git\+https:\/\/github\.com\/contributor\/WebMusic\.git from Git origin/);
});

test('explicit verification rejects missing Git metadata, missing origin and unsupported origins', (t) => {
  for (const origin of [undefined, null, 'https://gitlab.com/example/WebMusic.git']) {
    const root = checkout(t, origin);
    const local = check(root);
    assert.equal(local.status, 0, local.output);
    const release = check(root, ['--verify-origin']);
    assert.equal(release.status, 1, release.output);
    assert.match(release.output, /Cannot verify Git origin:/);
  }
});

test('fork CI passes default checks while explicit CI verification enforces repository identity', (t) => {
  const root = checkout(t, 'git@github.com:contributor/WebMusic.git');
  const ordinary = check(root, [], 'contributor/WebMusic');
  assert.equal(ordinary.status, 0, ordinary.output);
  const matching = check(root, ['--verify-ci-repository'], 'example/WebMusic');
  assert.equal(matching.status, 0, matching.output);
  const mismatched = check(root, ['--verify-ci-repository'], 'contributor/WebMusic');
  assert.equal(mismatched.status, 1, mismatched.output);
  assert.match(mismatched.output, /from GITHUB_REPOSITORY/);
});

test('explicit CI verification rejects missing or malformed GITHUB_REPOSITORY', (t) => {
  const root = checkout(t);
  for (const identifier of [undefined, '', 'example', 'example/WebMusic/extra', 'example/WebMusic\n', 'https://github.com/example/WebMusic', 'example/..']) {
    const ordinary = check(root, [], identifier);
    assert.equal(ordinary.status, 0, ordinary.output);
    const explicit = check(root, ['--verify-ci-repository'], identifier);
    assert.equal(explicit.status, 1, explicit.output);
    assert.match(explicit.output, /Cannot verify CI repository:/);
  }
});

test('origin and CI verification can be combined without bypassing either check', (t) => {
  const args = ['--verify-origin', '--verify-ci-repository'];
  const canonicalRoot = checkout(t, 'ssh://git@github.com/example/WebMusic.git');
  const matching = check(canonicalRoot, args, 'example/WebMusic');
  assert.equal(matching.status, 0, matching.output);
  const wrongCI = check(canonicalRoot, args, 'contributor/WebMusic');
  assert.equal(wrongCI.status, 1, wrongCI.output);
  assert.match(wrongCI.output, /from GITHUB_REPOSITORY/);
  const forkRoot = checkout(t, 'git@github.com:contributor/WebMusic.git');
  const explicit = check(forkRoot, args, 'example/WebMusic');
  assert.equal(explicit.status, 1, explicit.output);
  assert.match(explicit.output, /from Git origin/);
});

test('ordinary local checks still reject inconsistent package repository URLs', (t) => {
  const root = checkout(t, 'git@github.com:contributor/WebMusic.git');
  const filename = path.join(root, packageDirectories[0], 'package.json');
  const manifest = JSON.parse(readFileSync(filename, 'utf8'));
  manifest.repository.url = 'git+https://github.com/different/WebMusic.git';
  writeFileSync(filename, JSON.stringify(manifest));
  const result = check(root);
  assert.equal(result.status, 1, result.output);
  assert.match(result.output, /Published package repository.url values differ/);
});

test('a version named in source is checked against the manifests and written with them', (t) => {
  const root = checkout(t, 'git@github.com:contributor/WebMusic.git');
  const source = path.join(root, 'packages/bridge/src/version.ts');
  writeFileSync(source, "export const BRIDGE_VERSION = '0.0.9';\n");
  const stale = check(root);
  assert.equal(stale.status, 1, stale.output);
  assert.match(stale.output, /version\.ts names version 0\.0\.9, expected 0\.1\.0/);

  const prepared = check(root, ['--write', '0.2.0']);
  assert.equal(prepared.status, 0, prepared.output);
  assert.equal(readFileSync(source, 'utf8'), "export const BRIDGE_VERSION = '0.2.0';\n");
  assert.equal(JSON.parse(readFileSync(path.join(root, packageDirectories[0], 'package.json'), 'utf8')).version, '0.2.0');
  const consistent = check(root);
  assert.equal(consistent.status, 0, consistent.output);

  rmSync(source);
  const missing = check(root);
  assert.equal(missing.status, 1, missing.output);
  assert.match(missing.output, /version\.ts is missing/);
});

test('an address of a package on a CDN names the release, and is written with it', (t) => {
  const root = checkout(t, 'git@github.com:contributor/WebMusic.git');
  const files = {
    'packages/audio/README.md': '<script src="https://unpkg.com/@webmusic/audio@0.1.0/dist/play/auto.global.js"></script>\n',
    'packages/audio/src/play/element/auto.ts': '// https://cdn.jsdelivr.net/npm/@webmusic/audio/play/auto/+esm\n',
    'doc/src/content/docs/audio/index.mdx': 'first\n<script src="https://cdn.jsdelivr.net/npm/@webmusic/audio@0.0.9/dist/play/auto.global.js"></script>\n',
    // An address the code completes, and one of another package, are left alone.
    'packages/bridge/src/source.ts': 'const url = `https://cdn.jsdelivr.net/npm/@webmusic/bridge@${version}/app/+esm`; // https://unpkg.com/other/index.js\n',
  };
  const at = (file) => path.join(root, file);
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(path.dirname(at(file)), {recursive: true});
    writeFileSync(at(file), text);
  }
  const stale = check(root);
  assert.equal(stale.status, 1, stale.output);
  assert.match(stale.output, /2 problem/);
  assert.match(stale.output, /auto\.ts:1 .*@webmusic\/audio names no version, expected 0\.1\.0/);
  assert.match(stale.output, /index\.mdx:2 .*@webmusic\/audio names version 0\.0\.9, expected 0\.1\.0/);

  const prepared = check(root, ['--write', '0.2.0']);
  assert.equal(prepared.status, 0, prepared.output);
  assert.match(readFileSync(at('packages/audio/README.md'), 'utf8'), /@webmusic\/audio@0\.2\.0\/dist/);
  assert.match(readFileSync(at('packages/audio/src/play/element/auto.ts'), 'utf8'), /@webmusic\/audio@0\.2\.0\/play/);
  assert.equal(readFileSync(at('packages/bridge/src/source.ts'), 'utf8'), files['packages/bridge/src/source.ts']);
  const consistent = check(root);
  assert.equal(consistent.status, 0, consistent.output);
});
