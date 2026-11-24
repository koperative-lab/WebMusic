import assert from 'node:assert/strict';
import test from 'node:test';
import {packageFormProblems} from './package-forms-policy.mjs';

const clean = {entries: ['.', './module', './message', './package.json'], files: [{path: 'src/metro.ts', text: "static readonly type = 'webmusic.metro';"}]};

test('a package of classes, functions and structured options passes', () => {
  assert.deepEqual(packageFormProblems(clean), []);
  // A registration may refuse a record that carries argument text.
  assert.deepEqual(packageFormProblems({entries: ['.'], files: [{path: 'src/plugin.ts', text: "if ('args' in config) throw new Error('argument text');"}]}), []);
  // Words that merely contain the letters are not entries or identifiers.
  assert.deepEqual(packageFormProblems({entries: ['./objective'], files: [{path: 'a.ts', text: 'const subject = parseArguments(objects);'}]}), []);
});

test('an objects entry is refused', () => {
  for (const entry of ['./objects', './object', './play/objects', './message-objects']) {
    assert.match(packageFormProblems({entries: [entry], files: []})[0], /holds? no objects/);
  }
});

test('an object-prefixed module type, a list of object names and argument parsing are refused', () => {
  const problems = (text) => packageFormProblems({entries: ['.'], files: [{path: 'src/a.ts', text}]});
  assert.match(problems("const id = 'webmusic.object.metro';")[0], /object-prefixed module type/);
  assert.match(problems('const id = `webmusic.object.${name}`;')[0], /object-prefixed module type/);
  assert.match(problems('export const OBJECT_NAMES = [];')[0], /list of object names/);
  assert.match(problems('import {OBJECT_PLUGIN_PREFIX} from "x";')[0], /object prefix/);
  assert.match(problems('const args = parseArgs(record.config);')[0], /argument text/);
  assert.match(problems('const text = record.config.args;')[0], /argument text/);
  assert.match(problems("const text = config['args'];")[0], /argument text/);
});
