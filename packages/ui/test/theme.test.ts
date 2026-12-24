import {fileURLToPath} from 'node:url';
import {describe, expect, it} from 'vitest';
import {THEME_TOKENS, themeToken} from '../src';
import {neutralColor} from '../src/internal/palette';
import {controlBorderFallback} from '../src/internal/surface';
import {fixedFocusOutlines, isNeutralHex, literalLineWidths, singleSchemeFallbacks, unboundHas} from '../../../test/style-fallbacks';

describe('the shared roles (DEC-094)', () => {
  it('names each role once, with a kind and a fallback', () => {
    const names = THEME_TOKENS.map((token) => token.name);
    expect(new Set(names).size).toBe(names.length);
    for (const token of THEME_TOKENS) {
      expect(token.name).toMatch(/^--wm-[a-z-]+$/);
      expect(['color', 'length', 'border', 'font', 'paint', 'shadow', 'number', 'time', 'easing', 'keyword']).toContain(token.kind);
      expect(token.role).not.toBe('');
      expect(token.fallback).not.toBe('');
      expect(Object.isFrozen(token)).toBe(true);
    }
    expect(Object.isFrozen(THEME_TOKENS)).toBe(true);
    expect(names).toEqual(expect.arrayContaining(['--wm-foreground', '--wm-surface', '--wm-border', '--wm-accent', '--wm-control-radius', '--wm-control-size', '--wm-font-family']));
  });

  it('finds a role by name and nothing for a part\'s own token', () => {
    expect(themeToken('--wm-surface')?.kind).toBe('color');
    expect(themeToken('--wm-control-size')?.kind).toBe('length');
    expect(themeToken('--wm-roll-note')).toBeUndefined();
  });

  it('falls back to another role only when that role is listed', () => {
    for (const token of THEME_TOKENS) {
      for (const [, name] of token.fallback.matchAll(/var\((--wm-[a-z-]+)\)/g)) expect(themeToken(name!), `${token.name} → ${name}`).toBeDefined();
    }
  });

  it('gives a neutral colour as a pair for both schemes, the one the kit paints with', () => {
    for (const token of THEME_TOKENS) {
      if (token.kind !== 'color' || token.fallback.startsWith('var(')) continue;
      const literals = token.fallback.match(/#[0-9a-f]{3,8}/gi) ?? [];
      if (literals.some(isNeutralHex)) expect(token.fallback, token.name).toMatch(/^light-dark\(#[0-9a-f]+, #[0-9a-f]+\)$/);
    }
    expect(themeToken('--wm-foreground')!.fallback).toBe(neutralColor('foreground'));
    expect(themeToken('--wm-foreground-muted')!.fallback).toBe(neutralColor('muted'));
    expect(themeToken('--wm-border')!.fallback).toBe(neutralColor('border'));
    expect(controlBorderFallback).toBe(`var(--wm-control-border, var(--wm-border, ${themeToken('--wm-border')!.fallback}))`);
  });
});

describe('a neutral fallback names both schemes (DEC-094)', () => {
  it('recognises a grey', () => {
    expect(['#111', '#fff', '#d8d8d8', '#F3F3F3', '#0008'].every(isNeutralHex)).toBe(true);
    expect(['#b42318', '#c0392b', '#4869d8', '#2f8f5b'].some(isNeutralHex)).toBe(false);
  });

  it('leaves no token of the kit ending in one grey', () => {
    expect(singleSchemeFallbacks(fileURLToPath(new URL('../src', import.meta.url)))).toEqual([]);
  });

  it('draws no border one literal pixel wide: every line reads the line width role (DEC-101)', () => {
    expect(literalLineWidths(fileURLToPath(new URL('../src', import.meta.url)))).toEqual([]);
  });

  it('draws no outline of the focus a page cannot replace with --wm-focus-ring and colour with --wm-focus', () => {
    expect(fixedFocusOutlines(fileURLToPath(new URL('../src', import.meta.url)))).toEqual([]);
  });

  it('names an element before every :has(), which a browser otherwise asks the whole page', () => {
    expect(unboundHas(fileURLToPath(new URL('../src', import.meta.url)))).toEqual([]);
  });
});
