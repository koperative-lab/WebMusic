// A `--wm-*` token a page names is one that something reads. The style
// contracts list them (DEC-101): the kit's, and the one of each Element. The
// packages' own tests hold every contract to the stylesheets, so a page held
// to the contracts offers no token that changes nothing.
import {readFileSync, readdirSync} from 'node:fs';
import {dirname, relative, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import * as audioAnalyze from '@webmusic/audio/analyze/element';
import * as audioPlay from '@webmusic/audio/play/element';
import * as audioView from '@webmusic/audio/view/element';
import * as bridgeComponent from '@webmusic/bridge/component';
import * as scoreAnalyze from '@webmusic/score/analyze/element';
import * as scorePlay from '@webmusic/score/play/element';
import * as scoreView from '@webmusic/score/view/element';
import {STYLE_CONTRACTS, THEME_TOKENS, type StyleContract} from '@webmusic/ui';
import {describe, expect, it} from 'vitest';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const PACKAGES = ['kernel', 'ui', 'score', 'audio', 'bridge'];
const read = (file: string): string => readFileSync(file, 'utf8');
const filesOf = (directory: string, ending: RegExp): string[] =>
  readdirSync(directory, {recursive: true, encoding: 'utf8'}).filter((name) => ending.test(name)).map((name) => resolve(directory, name)).sort();

/** Every token something reads: the shared roles, those of the contracts, and the frames of the React components. */
function tokensRead(): Set<string> {
  const names = new Set(THEME_TOKENS.map((token) => token.name));
  const take = (contract: StyleContract): void => {
    for (const token of contract.tokens) for (const name of [token.name, ...token.via]) names.add(name);
  };
  STYLE_CONTRACTS.forEach(take);
  for (const entry of [audioAnalyze, audioPlay, audioView, bridgeComponent, scoreAnalyze, scorePlay, scoreView]) {
    for (const member of Object.values(entry)) {
      const contract = typeof member === 'function' ? (member as {styleContract?: StyleContract}).styleContract : undefined;
      if (contract) take(contract);
    }
  }
  // A React component has no contract: it draws its frame inline, under the name it gives here.
  for (const domain of ['score', 'audio']) {
    for (const file of filesOf(resolve(ROOT, `packages/${domain}/src/react`), /\.tsx$/)) {
      for (const [, name] of read(file).matchAll(/componentSurfaceStyle\('([a-z-]+)'/g)) {
        for (const role of ['background', 'border', 'padding', 'radius', 'foreground']) names.add(`--wm-${name}-surface-${role}`);
      }
    }
  }
  return names;
}

/** The tokens a text names: whole ones, and families written `--wm-trace-*`. A name with a placeholder in it is neither. */
function tokensNamed(text: string): {name: string; family: boolean; line: number}[] {
  return [...text.matchAll(/(?<![\w-])(--wm-[a-z0-9]+(?:-[a-z0-9]+)*)(-\*|(?![\w-]))/g)].map((match) => ({
    name: match[1]!, family: match[2] === '-*', line: text.slice(0, match.index).split('\n').length,
  }));
}

describe('style tokens the documentation names (DEC-101)', () => {
  const known = tokensRead();
  const reads = ({name, family}: {name: string; family: boolean}): boolean =>
    family ? [...known].some((token) => token.startsWith(`${name}-`)) : known.has(name);

  it('reads a token, a family and a placeholder apart', () => {
    expect(tokensNamed('`--wm-trace-ink`,\n`--wm-stage-*` and `--wm-<tag>-line`, `--wm-degree-<role>`, `--wm-<object>-*`')).toEqual([
      {name: '--wm-trace-ink', family: false, line: 1},
      {name: '--wm-stage', family: true, line: 2},
    ]);
    expect(reads({name: '--wm-trace-ink', family: false})).toBe(true);
    expect(reads({name: '--wm-trace', family: true})).toBe(true);
    expect(reads({name: '--wm-trace-paint', family: false})).toBe(false);
    expect(reads({name: '--wm-minimap', family: true})).toBe(false);
  });

  it('are each read by the kit, an Element or a React component', () => {
    const pages = [
      ...filesOf(resolve(ROOT, 'doc/src/content/docs'), /\.mdx?$/),
      ...PACKAGES.map((name) => resolve(ROOT, `packages/${name}/README.md`)),
    ];
    const named = pages.flatMap((page) => tokensNamed(read(page)).map((token) => ({...token, page: relative(ROOT, page)})));
    expect(named.length).toBeGreaterThan(500);
    expect(named.filter((token) => !reads(token)).map((token) => `${token.page}:${token.line} ${token.name}${token.family ? '-*' : ''}`)).toEqual([]);
  });
});
