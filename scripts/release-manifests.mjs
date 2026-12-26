import {readFile, readdir, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {packageDirectories} from './package-policy.mjs';
import {manifestBoundaryProblems} from './release-surface.mjs';
import {isReleaseVersion} from './release-version.mjs';
import {execFileSync} from 'node:child_process';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const write = process.argv.includes('--write');
const requestedVersion = process.argv.slice(2).find((argument) => !argument.startsWith('--'));
// The published packages, from the shared policy list; the unified doc
// app is private but its workspace ranges are validated too.
const packageDirs = packageDirectories.map((dir) => path.join(root, ...dir.split('/')));
const manifestPaths = [
  ...packageDirs.map((directory) => path.join(directory, 'package.json')),
  path.join(root, 'doc', 'package.json'),
];
const manifests = await Promise.all(manifestPaths.map(async (manifestPath) => ({
  manifestPath,
  value: JSON.parse(await readFile(manifestPath, 'utf8')),
})));
// Source that names the release in code. A manifest change that leaves one
// of these behind ships code pointing at another version, so they are checked
// and written with the manifests.
const versionSources = [
  {file: path.join(root, 'packages', 'bridge', 'src', 'version.ts'), pattern: /(export const BRIDGE_VERSION = ')([^']*)(';)/},
];
// What a reader copies into a page: an address without a version is that of
// the newest release, which changes the page the day it is published.
const addressSources = [
  ...packageDirs.flatMap((directory) => [path.join(directory, 'README.md'), path.join(directory, 'src')]),
  path.join(root, 'doc', 'src', 'content'),
];
const packageAddress = /(https:\/\/(?:cdn\.jsdelivr\.net\/npm|unpkg\.com|esm\.sh)\/(@webmusic\/[a-z]+))(?:@([^\s/"'`<>]*))?/g;
const publishedDirectories = new Set(packageDirs);
const published = manifests.filter(({manifestPath}) => publishedDirectories.has(path.dirname(manifestPath)));
const workspaceNames = new Set(published.map(({value}) => value.name));
// Fork contributors can validate unchanged publication metadata locally and
// in their own CI. Publication identity checks are explicit and independent.
const expectedRepositoryUrl = process.argv.includes('--verify-ci-repository') ? ciRepositoryUrl() : undefined;
const verifiedOriginUrl = process.argv.includes('--verify-origin') ? originRepositoryUrl() : undefined;

if (write && !requestedVersion) {
  fail('Usage: node scripts/release-manifests.mjs --write <version>');
}

const version = requestedVersion ?? singlePublishedVersion(published);
if (!isReleaseVersion(version)) {
  fail(`Invalid release version ${JSON.stringify(version)}; expected a stable x.y.z semver version.`);
}
const range = `^${version}`;
const errors = [];
const repositoryUrls = new Set();

for (const entry of manifests) {
  errors.push(...manifestBoundaryProblems(entry.value, workspaceNames).map((problem) => `${relative(entry.manifestPath)} ${problem}`));
  const isPublished = publishedDirectories.has(path.dirname(entry.manifestPath));
  if (isPublished && entry.value.version !== version) {
    if (write) entry.value.version = version;
    else errors.push(`${relative(entry.manifestPath)} has version ${entry.value.version}, expected ${version}.`);
  }
  if (isPublished) {
    const repository = entry.value.repository;
    const directory = path.relative(root, path.dirname(entry.manifestPath)).split(path.sep).join('/');
    if (!repository || repository.type !== 'git' || typeof repository.url !== 'string' || repository.url.length === 0) {
      errors.push(`${relative(entry.manifestPath)} is missing a git repository.url required for npm provenance.`);
    } else {
      repositoryUrls.add(repository.url);
      if (repository.directory !== directory) {
        errors.push(`${relative(entry.manifestPath)} repository.directory is ${JSON.stringify(repository.directory)}, expected ${JSON.stringify(directory)}.`);
      }
      if (expectedRepositoryUrl && repository.url !== expectedRepositoryUrl) {
        errors.push(`${relative(entry.manifestPath)} repository.url is ${repository.url}, expected ${expectedRepositoryUrl} from GITHUB_REPOSITORY.`);
      }
      if (verifiedOriginUrl && repository.url !== verifiedOriginUrl) {
        errors.push(`${relative(entry.manifestPath)} repository.url is ${repository.url}, expected ${verifiedOriginUrl} from Git origin.`);
      }
    }
    // Every package here is scoped, and npm defaults a scoped package to
    // restricted. Without this field the first publish of that package either
    // fails or quietly ships private, depending on the account's plan — and it
    // is the kind of miss that only shows up on the one publish that matters.
    // `npm publish --access public` would also cover it, but then correctness
    // depends on remembering a flag rather than on the manifest.
    if (entry.value.publishConfig?.access !== 'public') {
      errors.push(`${relative(entry.manifestPath)} is missing publishConfig.access "public"; npm defaults scoped packages to restricted.`);
    }
  }
  for (const field of ['dependencies', 'devDependencies', 'peerDependencies']) {
    const dependencies = entry.value[field];
    if (!dependencies) continue;
    for (const name of Object.keys(dependencies)) {
      if (!workspaceNames.has(name)) continue;
      if (dependencies[name] === range) continue;
      if (write) dependencies[name] = range;
      else errors.push(`${relative(entry.manifestPath)} ${field}.${name} is ${dependencies[name]}, expected ${range}.`);
    }
  }
}

const sourceWrites = [];
for (const {file, pattern} of versionSources) {
  let text;
  try {
    text = await readFile(file, 'utf8');
  } catch {
    errors.push(`${relative(file)} is missing; it names the release version in source.`);
    continue;
  }
  const match = pattern.exec(text);
  if (!match) {
    errors.push(`${relative(file)} does not declare its version in the expected form.`);
  } else if (match[2] !== version) {
    if (write) sourceWrites.push({file, text: text.replace(pattern, `$1${version}$3`)});
    else errors.push(`${relative(file)} names version ${match[2]}, expected ${version}.`);
  }
}

for (const file of (await Promise.all(addressSources.map(textFiles))).flat()) {
  const text = await readFile(file, 'utf8');
  const updated = text.replace(packageAddress, (address, base, name, named, offset) => {
    if (named === version || named?.startsWith('${')) return address;
    if (!write) errors.push(`${relative(file)}:${text.slice(0, offset).split('\n').length} address of ${name} names ${named ? `version ${named}` : 'no version'}, expected ${version}.`);
    return `${base}@${version}`;
  });
  if (write && updated !== text) sourceWrites.push({file, text: updated});
}

if (repositoryUrls.size > 1) {
  errors.push(`Published package repository.url values differ: ${[...repositoryUrls].join(', ')}.`);
}

if (write) {
  if (errors.length > 0) {
    console.error(`Release manifest check failed with ${errors.length} problem(s):`);
    for (const error of errors) console.error(`- ${error}`);
    process.exit(1);
  }
  for (const {manifestPath, value} of manifests) {
    await writeFile(manifestPath, `${JSON.stringify(value, null, 2)}\n`);
  }
  for (const {file, text} of sourceWrites) await writeFile(file, text);
  console.log(`Updated ${published.length} publishable packages and workspace dependency ranges to ${version}.`);
  console.log('Run npm install --package-lock-only before committing the release preparation.');
  process.exit(0);
}

if (errors.length > 0) {
  console.error(`Release manifest check failed with ${errors.length} problem(s):`);
  for (const error of errors) console.error(`- ${error}`);
  process.exitCode = 1;
} else {
  console.log(`Release manifests are consistent at ${version}.`);
}

function singlePublishedVersion(entries) {
  const versions = [...new Set(entries.map(({value}) => value.version))];
  if (versions.length !== 1) {
    fail(`Publishable packages do not share one version: ${versions.join(', ')}.`);
  }
  return versions[0];
}

/** The text files at `target`, a file or a folder; none where it is missing. */
async function textFiles(target) {
  if (/\.(?:mdx?|tsx?)$/.test(target)) return readFile(target).then(() => [target], () => []);
  const entries = await readdir(target, {withFileTypes: true}).catch(() => []);
  return (await Promise.all(entries.map((entry) => entry.isDirectory() || /\.(?:mdx?|tsx?)$/.test(entry.name) ? textFiles(path.join(target, entry.name)) : []))).flat();
}

function relative(file) {
  return path.relative(root, file);
}

function originRepositoryUrl() {
  let origin;
  try {
    origin = execFileSync('git', ['remote', 'get-url', 'origin'], {cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore']}).trim();
  } catch {
    fail('Cannot verify Git origin: this checkout has no readable origin remote.');
  }
  const match = /^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/.exec(origin);
  if (!match) fail('Cannot verify Git origin: expected a GitHub HTTPS, git@github.com:, or ssh://git@github.com/ URL.');
  return `git+https://github.com/${match[1]}.git`;
}

function ciRepositoryUrl() {
  const identifier = process.env.GITHUB_REPOSITORY;
  if (!identifier || !/^[A-Za-z0-9][A-Za-z0-9-]*\/[A-Za-z0-9_.-]+$/.test(identifier)
    || ['.', '..'].includes(identifier.split('/')[1])) {
    fail('Cannot verify CI repository: GITHUB_REPOSITORY must contain a valid owner/repository identifier.');
  }
  return `git+https://github.com/${identifier}.git`;
}

function fail(message) {
  console.error(message);
  process.exit(1);
}
