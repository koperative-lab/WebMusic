import assert from 'node:assert/strict';
import test from 'node:test';
import {headlessGroupProblems} from './headless-groups-policy.mjs';

const address = '@webmusic/score/play/headless';
const good = () => ({
  family: 'score',
  groups: [{slug: 'player', label: 'Player', pages: ['score-player']}, {slug: 'midi', label: 'MIDI', pages: []}],
  entries: ['play', 'play/headless', 'play/headless/player', 'play/headless/midi'],
  barrel: "export * from './groups/player';\nexport * from './groups/midi';\n",
  values: {player: ['ScorePlayer'], midi: ['MidiNoteSink']},
  types: {player: ['ScorePlayerOptions'], midi: []},
  inventory: `## Play\n\n### Player\n\n\`${address}/player\`: \`ScorePlayer\`\n\n### MIDI\n\n\`${address}/midi\`: \`MidiNoteSink\`\n\n## Analyze\n`,
  pages: {'score-player': `## Import\n\nimport {ScorePlayer} from '${address}/player';\n\n## Related\n`},
});
const problems = (change) => { const input = good(); change(input); return headlessGroupProblems(input); };

test('one grouping in the export map, the inventory and the pages has no problem', () => {
  assert.deepEqual(headlessGroupProblems(good()), []);
});

for (const [name, change, expected] of [
  ['a published group the catalog lacks', (input) => input.entries.push('play/headless/extra'), /extra is published but not in the catalog/],
  ['a group that is not published', (input) => input.entries.pop(), /midi is in the catalog but not in the export map/],
  ['an aggregate that leaves a group out', (input) => { input.barrel = "export * from './groups/player';\n"; }, /does not export its group midi/],
  ['a name in two groups', (input) => input.types.midi.push('ScorePlayerOptions'), /ScorePlayerOptions is in two groups/],
  ['a value listed under another heading', (input) => { input.values.player.push('MidiNoteSink'); input.values.midi = []; }, /"Player": does not list MidiNoteSink/],
  ['a missing section', (input) => { input.inventory = input.inventory.replace('### MIDI', '### Devices'); }, /no "### MIDI" section/],
  ['a section without its address', (input) => { input.inventory = input.inventory.replace(`${address}/midi`, address); }, /does not name the import address/],
  ['a page in no group', (input) => { input.pages.rack = ''; }, /rack\.mdx is in 0 groups/],
  ['a page that does not exist', (input) => input.groups[1].pages.push('midi'), /midi\.mdx is in the catalog but does not exist/],
  ['a page that imports from the aggregate', (input) => { input.pages['score-player'] = input.pages['score-player'].replace('/player', ''); }, /does not import from .*\/player/],
]) {
  test(`reports ${name}`, () => { assert.match(problems(change).join('\n'), expected); });
}
