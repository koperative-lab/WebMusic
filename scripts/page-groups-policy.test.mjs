import assert from 'node:assert/strict';
import test from 'node:test';
import {apiPageProblems, pageGroupProblems, playAddressProblems} from './page-groups-policy.mjs';

const directory = '/score/headless/play';
const row = {label: 'Web MIDI input', href: `${directory}/score-player/#web-midi-input`};
const list = () => ({
  directory,
  route: '/score/headless/',
  groups: [
    {slug: 'player', label: 'Player', rows: ['score-player', 'metronome']},
    {slug: 'recorder', label: 'Recorder', rows: []},
    {slug: 'midi', label: 'MIDI', rows: [row, {label: 'Devices', href: '/score/headless/#devices'}]},
  ],
  pages: ['metronome', 'score-player'],
  inventoryName: 'score/headless/index.mdx',
  part: 'Play',
  words: ['Player', 'Recorder', 'MIDI', 'Live'],
  inventory: `## Play\n\n### Player\n\n[A](${directory}/score-player/)\n[B](${directory}/metronome/)\n\n### MIDI\n\n[C](${row.href})\n\n#### Devices\n\n### Module scope\n\n## View\n\n### Live\n`,
  headingAt: (href) => ({[row.href]: 'Web MIDI input', '/score/headless/#devices': 'Devices', '/score/headless/#player': 'Player', '/score/headless/#midi': 'MIDI'})[href],
});

test('one list of groups in the catalog, the pages and the inventory has no problem', () => {
  assert.deepEqual(pageGroupProblems(list()), []);
});

for (const [name, change, expected] of [
  ['a page in no group', (input) => input.pages.push('rack'), /play\/rack is in 0 groups/],
  ['a page in two groups', (input) => { input.groups[1].rows = ['metronome']; }, /play\/metronome is in 2 groups/],
  ['a page that does not exist', (input) => { input.groups[2].rows = ['midi']; }, /play\/midi is in the catalog but does not exist/],
  ['a row that leads to another heading', (input) => { input.headingAt = () => 'Clock input'; }, /"Web MIDI input" leads to .* the heading "Clock input"/],
  ['a row that leads nowhere', (input) => { input.headingAt = () => undefined; }, /which is no heading/],
  ['an inventory without the part', (input) => { input.inventory = '## View\n'; }, /has no "## Play" section/],
  ['a group the inventory lacks', (input) => { input.inventory = input.inventory.replace('### MIDI', '### Hardware'); }, /its groups are Player; the catalog has Player, MIDI/],
  ['a group the catalog has nothing in', (input) => { input.inventory = input.inventory.replace('### Module scope', '### Recorder'); }, /its groups are Player, MIDI, Recorder; the catalog has Player, MIDI/],
  ['groups in another order', (input) => { input.groups.reverse(); }, /its groups are Player, MIDI; the catalog has MIDI, Player/],
  ['a page its group does not link', (input) => { input.inventory = input.inventory.replace('/metronome/', '/rack/'); }, /"Player": does not list .*\/metronome\//],
  ['a section its group does not link', (input) => { input.inventory = input.inventory.replace(row.href, `${directory}/rack/`); }, /"MIDI": does not list .*#web-midi-input/],
  ['a section of its own page that stands elsewhere', (input) => { input.inventory = `${input.inventory.replace('#### Devices\n', '')}#### Devices\n`; }, /"MIDI": does not list \/score\/headless\/#devices/],
  ['an anchor that is not the group\'s', (input) => { input.groups[2].slug = 'devices'; }, /#devices is not the anchor of "MIDI"/],
  ['pages in another order', (input) => { input.groups[0].rows.reverse(); }, /"Player": lists its rows in another order than the catalog, metronome, score-player/],
]) {
  test(`reports ${name}`, () => { const input = list(); change(input); assert.match(pageGroupProblems(input).join('\n'), expected); });
}

const address = '@webmusic/score/play/headless';
const good = () => ({
  family: 'score',
  groups: [{slug: 'player', label: 'Player', rows: ['score-player']}, {slug: 'midi', label: 'MIDI', rows: [row]}],
  entries: ['play', 'play/headless', 'play/headless/player', 'play/headless/midi'],
  barrel: "export * from './groups/player';\nexport * from './groups/midi';\n",
  values: {player: ['ScorePlayer'], midi: ['MidiNoteSink']},
  types: {player: ['ScorePlayerOptions'], midi: []},
  inventory: `## Play\n\n### Player\n\n\`${address}/player\`: \`ScorePlayer\`\n\n### MIDI\n\n\`${address}/midi\`: \`MidiNoteSink\`\n\n## Analyze\n`,
  pages: {'score-player': `## Import\n\nimport {ScorePlayer} from '${address}/player';\n\n## Related\n`},
});

test('one grouping in the export map, the inventory and the pages has no problem', () => {
  assert.deepEqual(playAddressProblems(good()), []);
});

for (const [name, change, expected] of [
  ['a published group the catalog lacks', (input) => input.entries.push('play/headless/extra'), /extra is published but not in the catalog/],
  ['a group that is not published', (input) => input.entries.pop(), /midi is in the catalog but not in the export map/],
  ['an aggregate that leaves a group out', (input) => { input.barrel = "export * from './groups/player';\n"; }, /does not export its group midi/],
  ['a name in two groups', (input) => input.types.midi.push('ScorePlayerOptions'), /ScorePlayerOptions is in two groups/],
  ['a value listed under another heading', (input) => { input.values.player.push('MidiNoteSink'); input.values.midi = []; }, /"Player": does not list MidiNoteSink/],
  ['a missing section', (input) => { input.inventory = input.inventory.replace('### MIDI', '### Devices'); }, /no "### MIDI" section/],
  ['a section without its address', (input) => { input.inventory = input.inventory.replace(`${address}/midi`, address); }, /does not name the import address/],
  ['a page that imports from the aggregate', (input) => { input.pages['score-player'] = input.pages['score-player'].replace('/player', ''); }, /does not import from .*\/player/],
]) {
  test(`reports ${name}`, () => { const input = good(); change(input); assert.match(playAddressProblems(input).join('\n'), expected); });
}

const play = '@webmusic/score/play';
const page = () => ({
  name: 'score/api/play.mdx',
  words: ['Player', 'Effect', 'MIDI'],
  groups: [
    {label: 'Player', links: ['/score/headless/#player', '/score/element/#player']},
    {label: 'MIDI', links: ['/score/headless/#midi']},
  ],
  entry: play,
  exported: {[play]: ['renderScore', 'RenderOptions', 'midiToHz'], [`${play}/drivers`]: ['bindScroll'], [`${play}/render`]: ['paint']},
  source: `## Install

## Player

[Headless](/score/headless/#player) and [Components](/score/element/#player)

### Export

## MIDI

[Headless](/score/headless/#midi)

### MIDI bytes

## API Reference

The classes are in \`${play}/headless\`.

| Export | Kind |
| --- | --- |
| \`renderScore(score, options?)\` | Function |

| Type | What it is |
| --- | --- |
| \`RenderOptions\`, \`midiToHz\` | \`Unlisted\` |

### \`${play}/drivers\`

| Export | Kind |
| --- | --- |
| \`bindScroll\` | Function |

### Drawing

| Export — \`${play}/render\` | Kind |
| --- | --- |
| \`paint\` | Function |
`,
});

test('a page of functions in the catalog\'s order, with its exports named, has no problem', () => {
  assert.deepEqual(apiPageProblems(page()), []);
});

const edit = (from, to) => (input) => { assert.ok(input.source.includes(from)); input.source = input.source.replace(from, to); };
for (const [name, change] of [
  ['a lower heading in the part of an entry', edit(`### \`${play}/drivers\`\n`, `### \`${play}/drivers\`\n\n#### Functions\n`)],
  ['headings and tables inside an example', edit('### MIDI bytes', '### MIDI bytes\n\n```md\n## Stateless helpers\n```')],
  ['a type written with an escaped bar', edit('| `renderScore(score, options?)` |', '| `renderScore(score: Score \\| string)` |')],
]) {
  test(`accepts ${name}`, () => { const input = page(); change(input); assert.deepEqual(apiPageProblems(input), []); });
}
for (const [name, change, expected] of [
  ['functions in another order', (input) => input.words.reverse(), /its functions are Player, MIDI; the catalog's order is MIDI, Player/],
  ['a function that has two sections', edit('## API Reference', '## Player\n\n### Again\n\n## API Reference'), /its functions are Player, MIDI, Player/],
  ['a page without functions', (input) => { input.words = ['Viewer']; }, /no section is a function word/],
  ['another section between the functions', edit('## MIDI\n', '## Stateless helpers\n\n## MIDI\n'), /"## Stateless helpers" stands between its functions/],
  ['a function with nothing under it', edit('### MIDI bytes', ''), /"MIDI": has no "###" section/],
  ['a function that does not link its classes', edit('/score/headless/#midi', '/score/headless/'), /"MIDI": does not link \/score\/headless\/#midi/],
  ['a function that does not link its tags', edit('/score/element/#player', '/score/element/'), /"Player": does not link \/score\/element\/#player/],
  ['a page without a reference', edit('## API Reference', '## Exports'), /has no "## API Reference"/],
  ['an export the reference leaves out', (input) => input.exported[play].push('formatTime'), /does not name formatTime, which @webmusic\/score\/play exports/],
  ['a class among the functions', edit('| `renderScore(', '| `ScorePlayer`, `renderScore('), /names ScorePlayer for @webmusic\/score\/play, which does not export it/],
  ['a tag among the functions', edit('| `renderScore(', '| `<score-player>`, `renderScore('), /names <score-player> for @webmusic\/score\/play, which does not export it/],
  ['a function whose only subject is inside an example', edit('### MIDI bytes', '```md\n### MIDI bytes\n```'), /"MIDI": has no "###" section/],
  ['a name in the table of another entry', edit('| `bindScroll` |', '| `bindScroll`, `midiToHz` |'), /names midiToHz for @webmusic\/score\/play\/drivers/],
  ['an entry without a table', edit(`### \`${play}/drivers\``, '### Drivers'), /does not name bindScroll, which @webmusic\/score\/play\/drivers exports/],
]) {
  test(`reports ${name}`, () => { const input = page(); change(input); assert.match(apiPageProblems(input).join('\n'), expected); });
}
