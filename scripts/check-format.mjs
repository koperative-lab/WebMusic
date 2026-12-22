import {execFile} from 'node:child_process';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';
import {machinePathsIn} from './machine-paths.mjs';

const execFileAsync = promisify(execFile);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const textExtensions = new Set([
  '.astro', '.css', '.js', '.json', '.md', '.mdx', '.mjs', '.ts', '.tsx', '.yaml', '.yml',
]);
// Media and archives are not read for the machine-directory rule; any other
// file is, unless its first bytes show it is not text.
const binaryExtensions = new Set([
  '.gif', '.gz', '.ico', '.jpeg', '.jpg', '.mid', '.midi', '.mp3', '.mxl', '.ogg', '.otf', '.pdf', '.png',
  '.sf2', '.sf3', '.tgz', '.ttf', '.wasm', '.wav', '.webp', '.woff', '.woff2', '.zip',
]);
const errors = [];

const {stdout} = await execFileAsync('git', ['ls-files', '-co', '--exclude-standard', '-z'], {
  cwd: root,
  encoding: 'utf8',
  maxBuffer: 16 * 1024 * 1024,
});

for (const relative of stdout.split('\0').filter(Boolean)) {
  const extension = path.extname(relative).toLowerCase();
  const formatted = textExtensions.has(extension);
  if (!formatted && binaryExtensions.has(extension)) continue;
  let buffer;
  try {
    buffer = await readFile(path.join(root, relative));
  } catch (error) {
    // `git ls-files --cached` still reports tracked files deleted in the
    // working tree. They are intentionally absent and need no format check.
    if (error?.code === 'ENOENT') continue;
    throw error;
  }
  if (!formatted && buffer.subarray(0, 8192).includes(0)) continue;
  const content = buffer.toString('utf8');
  for (const found of machinePathsIn(content)) {
    errors.push(`${relative}:${found.line}: names a directory of a machine (${found.path}); write a placeholder such as <local-worktree>, <local-home> or <local-tmp>.`);
  }
  if (!formatted) continue;
  if (content.includes('\r')) errors.push(`${relative}: contains CR/CRLF line endings.`);
  if (content.length > 0 && !content.endsWith('\n')) errors.push(`${relative}: missing final newline.`);
  const lines = content.split('\n');
  for (let index = 0; index < lines.length; index += 1) {
    if (/[ \t]+$/.test(lines[index])) errors.push(`${relative}:${index + 1}: trailing whitespace.`);
  }
  if (relative.endsWith('.json')) {
    try {
      JSON.parse(content);
    } catch (error) {
      errors.push(`${relative}: invalid JSON (${error instanceof Error ? error.message : String(error)}).`);
    }
  }
}

if (errors.length > 0) {
  console.error(`Format check failed with ${errors.length} problem(s):`);
  for (const error of errors) console.error(`- ${error}`);
  process.exitCode = 1;
} else {
  console.log('Format check passed.');
}
