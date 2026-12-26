import {createHash} from 'node:crypto';
import {readdirSync, readFileSync, writeFileSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';

/**
 * The music the automated tests read, in `test/music`: every file is listed in
 * `catalog.json` with its source, licence and hash, and credited in
 * `CREDITS.md`, which `--write` makes from the catalogue.
 */

/** The licences a file here may have: each allows copies, changes and any use. */
const LICENSES = [
  /^CC0-1\.0$/,
  /^CC-BY(-SA)?-[1-4]\.[05](-[A-Z]{2})?$/,
  /^LicenseRef-CC-BY(-SA)?-unversioned$/,
  /^LicenseRef-Public-Domain$/,
  /^Unlicense$/,
];

const REQUIRED = [
  'file', 'title', 'composer', 'style', 'license', 'attribution', 'rights', 'source', 'changes', 'bytes', 'sha256',
];

const FORMAT_NAMES = {
  midi: 'MIDI', musicxml: 'MusicXML', mxl: 'Compressed MusicXML', abc: 'ABC', mp3: 'MP3', ogg: 'Ogg Vorbis',
  opus: 'Ogg Opus', flac: 'FLAC', wav: 'WAV', aiff: 'AIFF', aac: 'AAC (ADTS)', m4a: 'MPEG-4 audio', webm: 'WebM',
};

/** What is wrong with a catalogue and the files beside it, one line per fault. */
export function catalogProblems(catalog, files, reference) {
  const problems = [];
  const listed = new Set();
  for (const entry of catalog) {
    const name = entry.file ?? '(entry without a file)';
    if (listed.has(name)) problems.push(`${name}: listed twice`);
    listed.add(name);
    for (const key of REQUIRED) {
      if (entry[key] === undefined || entry[key] === null || entry[key] === '') problems.push(`${name}: no ${key}`);
    }
    if (!LICENSES.some((license) => license.test(entry.license ?? ''))) {
      problems.push(`${name}: licence ${entry.license} is not one this folder accepts`);
    }
    const file = files.get(name);
    if (!file) problems.push(`${name}: listed, but there is no such file`);
    else if (file.sha256 !== entry.sha256 || file.bytes !== entry.bytes) problems.push(`${name}: differs from its catalogue entry`);
    if (!reference[name]) problems.push(`${name}: no entry in reference.json`);
  }
  for (const name of files.keys()) if (!listed.has(name)) problems.push(`${name}: not in catalog.json`);
  for (const name of Object.keys(reference)) if (!listed.has(name)) problems.push(`${name}: in reference.json only`);
  return problems;
}

const line = (value) => String(value).replace(/\s+/g, ' ').trim();
const text = (value) => line(value).replace(/([\\`*_[\]<>|])/g, '\\$1');

/** The credits of every file, as Markdown. */
export function creditsOf(catalog) {
  const out = [
    '# Credits of the test music',
    '',
    'The files in this folder are read by automated tests only. They are not part',
    'of the npm packages, and the licence of the repository does not cover them:',
    'each has the licence named here. This page is made from `catalog.json` by',
    '`node scripts/check-test-music.mjs --write`; the catalogue also says where a',
    'file was downloaded and why it may be used.',
    '',
    'Old recordings and works marked as public domain are free in the United',
    'States. Another country may still protect some of them.',
  ];
  for (const format of Object.keys(FORMAT_NAMES)) {
    const entries = catalog.filter((entry) => entry.file.startsWith(`${format}/`));
    if (!entries.length) continue;
    out.push('', `## ${FORMAT_NAMES[format]}`, '');
    for (const entry of entries) {
      const license = entry.licenseUrl ? `[${entry.license}](${line(entry.licenseUrl)})` : entry.license;
      const by = entry.performer ? `${text(entry.composer)}; ${text(entry.performer)}` : text(entry.composer);
      out.push(
        `- \`${entry.file}\`: “${text(entry.title)}”, ${by}. ${license}, from <${line(entry.source)}>.`,
        `  Credit: ${text(entry.attribution)}. Changes: ${text(entry.changes)}.`.replace(/\.\.(?= |$)/g, '.'),
      );
    }
  }
  return `${out.join('\n')}\n`;
}

/** Every music file under `root`, by its path in the catalogue. */
export function readFiles(root) {
  const files = new Map();
  for (const directory of readdirSync(root, {withFileTypes: true})) {
    if (!directory.isDirectory()) continue;
    for (const name of readdirSync(path.join(root, directory.name))) {
      if (name === '.DS_Store') continue;
      const bytes = readFileSync(path.join(root, directory.name, name));
      files.set(`${directory.name}/${name}`, {bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex')});
    }
  }
  return files;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const root = fileURLToPath(new URL('../test/music/', import.meta.url));
  const read = (name) => JSON.parse(readFileSync(path.join(root, name), 'utf8'));
  const catalog = read('catalog.json');
  const problems = catalogProblems(catalog, readFiles(root), read('reference.json'));
  const creditsPath = path.join(root, 'CREDITS.md');
  const credits = creditsOf(catalog);
  if (process.argv.includes('--write')) writeFileSync(creditsPath, credits);
  else if (readFileSync(creditsPath, 'utf8') !== credits) problems.push('CREDITS.md: not what the catalogue gives; run with --write');
  if (problems.length) {
    console.error(problems.map((problem) => `test/music: ${problem}`).join('\n'));
    process.exit(1);
  }
  console.log(`Test music: ${catalog.length} files, each with its source, licence and credit.`);
}
