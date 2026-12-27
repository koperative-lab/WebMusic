import assert from 'node:assert/strict';
import test from 'node:test';
import {pageGroupProblems, playAddressProblems} from './page-groups-policy.mjs';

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
