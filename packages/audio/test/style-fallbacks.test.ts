import {fileURLToPath} from 'node:url';
import {describe, expect, it} from 'vitest';
import {literalLineWidths, singleSchemeFallbacks} from '../../../test-support/style-fallbacks';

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
