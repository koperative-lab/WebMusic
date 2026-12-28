import assert from 'node:assert/strict';
import test from 'node:test';
import {redirectProblems} from './redirects-policy.mjs';

const pages = new Map([
  ['/play/', {headings: new Set(['import', 'tonejs-instruments'])}],
  ['/view/', {headings: new Set()}],
]);
const problems = (...redirects) => redirectProblems({redirects: new Map(redirects), pages});

test('a redirect may lead to a page or to a heading of one', () => {
  assert.deepEqual(problems(
    ['/old/play/', '/play/'],
    ['/old/tone/', '/play/#tonejs-instruments'],
    ['/old/import/', '/play#import'],
  ), []);
});

test('a heading the target page does not have is a problem', () => {
  assert.deepEqual(problems(['/old/tone/', '/play/#toneplayer']), [
    '/old/tone/ → /play/#toneplayer: no heading #toneplayer on that page',
  ]);
  assert.deepEqual(problems(['/old/map/', '/view#map']), [
    '/old/map/ → /view#map: no heading #map on that page',
  ]);
});

test('a target that is no page is a problem', () => {
  assert.deepEqual(problems(['/old/', '/gone/']), ['/old/ → /gone/ is not a page']);
  assert.deepEqual(problems(['/old/', '/gone/#import']), ['/old/ → /gone/#import is not a page']);
});

test('a redirect leads to its page in one step', () => {
  assert.deepEqual(problems(['/older/', '/old/#import'], ['/old/', '/play/']), [
    '/older/ → /old/#import leads to another redirect, to /play/',
  ]);
});

test('the address of a page is not redirected', () => {
  assert.deepEqual(problems(['/view/', '/play/']), ['/view/ redirects to /play/, but it is a page']);
});
