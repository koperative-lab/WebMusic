import assert from 'node:assert/strict';
import test from 'node:test';
import {catalogProblems, creditsOf} from './check-test-music.mjs';

const entry = (over = {}) => ({
  file: 'abc/tune.abc', title: 'A *tune*', composer: 'Traditional', performer: 'none', style: 'reel', license: 'CC-BY-4.0',
  licenseUrl: 'https://creativecommons.org/licenses/by/4.0/', attribution: 'A. Writer', rights: 'old', source: 'https://example.org/',
  changes: 'none', bytes: 3, sha256: 'aa', ...over,
});
const files = (sha256 = 'aa') => new Map([['abc/tune.abc', {bytes: 3, sha256}]]);
const reference = {'abc/tune.abc': {}};

test('a listed, licensed and unchanged file has no problem', () => {
  assert.deepEqual(catalogProblems([entry()], files(), reference), []);
});

test('each way a file can lack its paperwork is named', () => {
  const of = (catalog, present = files(), facts = reference) => catalogProblems(catalog, present, facts).join('\n');
  assert.match(of([]), /not in catalog\.json/);
  assert.match(of([entry()], new Map()), /no such file/);
  assert.match(of([entry()], files('bb')), /differs/);
  assert.match(of([entry(), entry()]), /listed twice/);
  assert.match(of([entry({attribution: ''})]), /no attribution/);
  assert.match(of([entry()], files(), {}), /reference\.json/);
  for (const license of ['CC-BY-NC-4.0', 'CC-BY-ND-3.0', 'GPL-3.0', undefined]) assert.match(of([entry({license})]), /licence/);
});

test('the credits name the work, its licence and its source', () => {
  const credits = creditsOf([entry()]);
  for (const part of ['A \\*tune\\*', '[CC-BY-4.0](https://creativecommons.org/licenses/by/4.0/)', '<https://example.org/>', 'A. Writer. Changes: none.']) {
    assert.ok(credits.includes(part), part);
  }
});
