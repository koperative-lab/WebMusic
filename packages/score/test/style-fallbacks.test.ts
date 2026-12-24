import {fileURLToPath} from 'node:url';
import {describe, expect, it} from 'vitest';
import {fixedFocusOutlines, literalLineWidths, singleSchemeFallbacks, unboundHas} from '../../../test/style-fallbacks';

describe('a neutral fallback names both schemes (DEC-094)', () => {
  it('leaves no token of the package ending in one grey', () => {
    expect(singleSchemeFallbacks(fileURLToPath(new URL('../src', import.meta.url)))).toEqual([]);
  });
});

describe('a line reads the line width role (DEC-101)', () => {
  it('leaves no border of the package one literal pixel wide', () => {
    expect(literalLineWidths(fileURLToPath(new URL('../src', import.meta.url)))).toEqual([]);
  });
});

describe('an outline of the focus is the page’s to replace or to colour', () => {
  it('reads --wm-focus-ring and --wm-focus in every rule', () => {
    expect(fixedFocusOutlines(fileURLToPath(new URL('../src', import.meta.url)))).toEqual([]);
  });
});

describe('a rule asks the elements it is about, not the whole page', () => {
  it('names an element before every :has()', () => {
    expect(unboundHas(fileURLToPath(new URL('../src', import.meta.url)))).toEqual([]);
  });
});
