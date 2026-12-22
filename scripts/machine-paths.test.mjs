import assert from 'node:assert/strict';
import {test} from 'node:test';
import {machinePathsIn} from './machine-paths.mjs';

// Paths are assembled here so this file names no machine directory itself.
const at = (...parts) => `/${parts.join('/')}`;
const home = at('Users', 'debussy');

test('a home, a Windows profile and the temporary directories are found with their lines', () => {
  const text = [
    'npm error A complete log of this run can be found in:',
    `${home}/.npm/_logs/debug-0.log`,
    `at ${at('home', 'ravel', 'checkout', 'src', 'index.ts')}:3:1`,
    `C:${['', 'Users', 'satie', 'checkout'].join('\\')}\\dist`,
    `${at('var', 'folders', 'ab', 'cd', 'T', 'probe')} and ${at('private', 'tmp', 'probe.log')}`,
    `file://${home}/checkout/dist/index.js`,
  ].join('\n');
  assert.deepEqual(machinePathsIn(text, {home: at('Users', 'nobody')}).map(({line}) => line), [2, 3, 4, 5, 6]);
});

test('the home of the machine that runs the check is found whatever it is called', () => {
  const elsewhere = at('srv', 'people', 'debussy');
  assert.deepEqual(machinePathsIn(`log: ${elsewhere}/checkout\n`, {home: elsewhere}), [{line: 1, path: elsewhere}]);
  assert.deepEqual(machinePathsIn('cd /root/checkout\n', {home: '/root'}), [], 'a one-segment home is not searched for');
});

test('placeholders, example users, URLs and ordinary paths pass', () => {
  const text = [
    '<local-worktree>/packages/score/src/index.ts',
    '<local-home>/.npm/_logs/debug-0.log and <local-tmp>/probe.log',
    `[ref]: ${at('home', 'person', 'file.md')} and ${at('Users', 'old', 'checkout.md')}`,
    '--root=/tmp/other',
    'https://example.org/users/debussy/ and node_modules/.cache/home',
  ].join('\n');
  assert.deepEqual(machinePathsIn(text, {home}), []);
});
