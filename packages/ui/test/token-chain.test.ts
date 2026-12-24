// @vitest-environment jsdom

import {describe, expect, it} from 'vitest';
import {
  harmonyDensity,
  harmonyInline,
  harmonyMotion,
  harmonyParts,
  harmonyScheme,
  harmonyTokens,
  harmonyValues,
  progressionTone,
  severityFill,
  toneFill,
  toneInk,
  toneMark,
  type ToneRole,
} from '../src/harmony-style';

/**
 * The name each `--wui-*` token a pitch surface declares must still reach.
 *
 * The four colours carry a documented `--webscore-analyze-*` predecessor: those
 * names are read by pages this repo does not own, so a chain that stops short of
 * one silently un-themes somebody's site. Everything else is a new concept whose
 * oldest name is its own public `--wm-*` token.
 *
 * The table is exhaustive in both directions — a new token with no recorded
 * predecessor fails here rather than shipping unthemed.
 */
const PREDECESSOR: Readonly<Record<string, string>> = {
  '--wui-harmony-ink': '--webscore-analyze-color',
  '--wui-harmony-ink-muted': '--webscore-analyze-muted',
  '--wui-harmony-line': '--webscore-analyze-rule',
  '--wui-harmony-accent': '--webscore-analyze-accent',
  '--wui-harmony-font': '--wm-harmony-font',
  '--wui-harmony-font-mono': '--wm-harmony-font-mono',
  '--wui-harmony-motion-ease': '--wm-harmony-motion-ease',
  '--wui-harmony-motion-tone': '--wm-harmony-motion-tone',
  '--wui-harmony-motion-chip': '--wm-harmony-motion-chip',
  '--wui-harmony-size-label': '--wm-harmony-size-label',
  '--wui-harmony-size-micro': '--wm-harmony-size-micro',
  '--wui-harmony-keyboard-height': '--wm-keyboard-height',
  '--wui-harmony-staff-space': '--wm-staff-space',
  '--wui-harmony-fretboard-height': '--wm-fretboard-height',
  '--wui-degree-root': '--wm-degree-root',
  '--wui-degree-third': '--wm-degree-third',
  '--wui-degree-fifth': '--wm-degree-fifth',
  '--wui-degree-seventh': '--wm-degree-seventh',
  '--wui-degree-extension': '--wm-degree-extension',
  '--wui-degree-bass': '--wm-degree-bass',
  '--wui-degree-other': '--wm-degree-other',
  '--wui-degree-ghost': '--wm-degree-ghost',
  '--wui-degree-ink': '--wm-degree-ink',
};

/** Each chain an existing page may already be theming with: what a pitch surface declares, and what a read-out reads. */
const COMPAT_CHAINS: readonly (readonly [name: string, chain: string])[] = [
  ...['--wui-harmony-ink', '--wui-harmony-ink-muted', '--wui-harmony-line', '--wui-harmony-accent']
    .map((name) => [name, harmonyTokens[name]!] as const),
  ...(['ink', 'inkMuted', 'surface', 'line', 'accent', 'track'] as const).map((name) => [name, harmonyValues[name]] as const),
];

/**
 * What each chain resolves to on an unthemed page in the LIGHT scheme: the
 * literals this family has always ended in. A dark scheme is a second branch
 * that only a page declaring a `color-scheme` can reach.
 */
const LIGHT_DEFAULT: Readonly<Record<string, string>> = {
  '--wui-harmony-ink': 'inherit',
  '--wui-harmony-ink-muted': '#777',
  '--wui-harmony-line': '#d8d8d8',
  '--wui-harmony-accent': '#111',
  ink: 'inherit',
  inkMuted: '#777',
  surface: 'transparent',
  onAccent: '#fff',
  line: '#d8d8d8',
  accent: '#111',
  track: '#eee',
};

/** The light side of a chain: the first arm of its twin, or its last fallback. */
function terminalLight(chain: string): string {
  const twin = /light-dark\(\s*([^,]+),/.exec(chain);
  if (twin) return twin[1]!.trim();
  const bare = /,\s*([^,()]+)\)+$/.exec(chain);
  return bare ? bare[1]!.trim() : chain;
}

const ROLES: readonly ToneRole[] = [
  'root',
  'third',
  'fifth',
  'seventh',
  'extension',
  'bass',
  'other',
  'ghost',
];

describe('the token record', () => {
  it('declares every token the predecessor table records, and no other', () => {
    expect(Object.keys(harmonyTokens).sort()).toEqual(Object.keys(PREDECESSOR).sort());
  });

  it('keeps every chain reaching the name it replaced', () => {
    for (const [token, predecessor] of Object.entries(PREDECESSOR)) {
      expect(harmonyTokens[token], `${token} is missing`).toBeTruthy();
      expect(harmonyTokens[token], `${token} lost ${predecessor}`).toContain(predecessor);
    }
  });

  it('puts the host layers ahead of the old name, and the old name ahead of the literal', () => {
    for (const [name, chain] of COMPAT_CHAINS) {
      const harmony = chain.indexOf('--wm-harmony-');
      const analysis = chain.indexOf('--wm-analysis-');
      const legacy = chain.indexOf('--webscore-analyze-');
      expect(harmony, `${name} has no --wm-harmony-* layer`).toBeGreaterThan(-1);
      expect(analysis, `${name} has no --wm-analysis-* layer`).toBeGreaterThan(-1);
      expect(legacy, `${name} has no --webscore-analyze-* layer`).toBeGreaterThan(-1);
      // Outermost wins in CSS, so a later index is a deeper fallback.
      expect(harmony).toBeLessThan(analysis);
      expect(analysis).toBeLessThan(legacy);
    }
  });

  it('ends every chain at the literal it has always ended at', () => {
    const chains: Readonly<Record<string, string>> = {...harmonyTokens, ...harmonyValues};
    for (const [name, expected] of Object.entries(LIGHT_DEFAULT)) expect(terminalLight(chains[name]!), `${name} moved its light default`).toBe(expected);
  });

  it('keeps selected text independent from a transparent background', () => {
    expect(harmonyValues.onAccent).toContain('--wm-accent-foreground');
    expect(harmonyValues.onAccent).toContain('--cp-accent-foreground');
    expect(harmonyValues.onAccent).not.toContain('--wm-analysis-background');
    expect(harmonyValues.onAccent).not.toContain('--webscore-analyze-bg');
    expect(harmonyValues.onAccent).not.toContain('--wm-surface');
  });

  it('gives each severity its public token, and a warning a colour that stands out on white', () => {
    expect(severityFill('error')).toContain('var(--wm-harmony-danger, var(--wm-analysis-error, var(--wm-error, var(--wm-danger, ');
    expect(severityFill('warning')).toContain('var(--wm-harmony-warning, ');
    expect(severityFill('info')).toContain('var(--wm-harmony-info, ');
    expect(severityFill(undefined)).toBe(severityFill('info'));
    expect([severityFill('error'), severityFill('warning'), severityFill('info')].map(terminalLight)).toEqual(['#c0392b', '#a86a00', '#888']);
    // #d98c00 on white is 2.73:1, under the 3:1 floor for a graphic — and the
    // severity bead IS the graphic that tells a warning row from an error one.
    expect(severityFill('warning')).not.toContain('#d98c00');
  });

  it('resolves light and dark from one value rather than a media query', () => {
    // The inline path cannot carry an @media block, so the scheme has to live
    // in the value. Every token that ends at a COLOUR ends at a light-dark().
    const colours = [...Object.entries(harmonyTokens), ...Object.entries(harmonyValues), ...(['error', 'warning', 'info'] as const).map((each) => [each, severityFill(each)] as const)];
    for (const [name, chain] of colours) {
      if (!/#[0-9a-f]{3,8}|rgba?\(/.test(chain)) continue;
      expect(chain, `${name} has a literal colour outside a light-dark()`).toContain('light-dark(');
    }
    // The two that defer to the page instead of answering: a read-out that painted
    // its own opaque ground would stop being able to sit on the host's.
    expect(harmonyTokens['--wui-harmony-ink']).not.toContain('light-dark(');
    expect(harmonyValues.surface).not.toContain('light-dark(');
  });

  it('never lets a PAINT bottom out at a CSS-wide keyword', () => {
    // A var() that substitutes `inherit` is invalid at computed-value time, so
    // the property falls back to its inherited value: `fill` paints black and
    // `stroke` paints nothing. A rule can afford to defer to the page; an SVG
    // presentation attribute cannot, so only the ink defers.
    for (const [name, value] of Object.entries(harmonyValues)) {
      if (name === 'ink') continue;
      expect(value, `harmonyValues.${name} defers instead of painting`).not.toMatch(
        /\b(?:inherit|initial|unset|revert|revert-layer)\b/,
      );
    }
    expect(harmonyValues.ink).toContain('inherit');
  });

  it('leaves the colour scheme to the host unless a caller pins it', () => {
    // `inherit` declares nothing: on a light-only page every light-dark() below
    // stays light, which is why the defaults above can be believed.
    expect(harmonyScheme.inherit).toEqual({});
    expect(harmonyScheme.system['color-scheme']).toBe('light dark');
    expect(harmonyScheme.light['color-scheme']).toBe('light');
    expect(harmonyScheme.dark['color-scheme']).toBe('dark');
  });

  it('gives both densities the same sizes and geometries', () => {
    expect(Object.keys(harmonyDensity.compact)).toEqual(Object.keys(harmonyDensity.comfortable));
    for (const [token, value] of Object.entries(harmonyDensity.compact)) {
      // A host that names a size explicitly outranks the density default.
      expect(value).toContain(PREDECESSOR[token]!);
      expect(value).not.toBe(harmonyDensity.comfortable[token]);
    }
  });

  it('gives both motion budgets the same durations to spend', () => {
    expect(Object.keys(harmonyMotion.reduced)).toEqual(Object.keys(harmonyMotion.full));
    for (const value of Object.values(harmonyMotion.reduced)) expect(value).toBe('0s');
  });
});

describe('the tone-role palette', () => {
  it('answers every role from the degree tokens', () => {
    for (const role of ROLES) {
      expect(toneFill(role)).toContain(`var(--wui-degree-${role},`);
      expect(harmonyTokens[`--wui-degree-${role}`]).toBeTruthy();
    }
    expect(toneFill(undefined)).toBe(toneFill('other'));
    expect(toneInk('root')).toContain('var(--wui-degree-ink,');
    // A ghost is a wash rather than a fill, so it takes the surrounding ink.
    expect(toneInk('ghost')).toContain('var(--wui-harmony-ink-muted,');
  });

  it('still paints when the host node carries no tokens at all', () => {
    // `mountKeyboard(someDiv, …)` is a supported call, and there the degree
    // tokens are undeclared. A bare `var(--wui-degree-root)` would be invalid
    // at computed-value time and the key would come out INVISIBLE, so every
    // read carries the public token and the literal behind it.
    for (const role of ROLES) {
      const fill = toneFill(role);
      expect(fill, `${role} has no --wm-* layer`).toContain(`var(--wm-degree-${role},`);
      expect(fill, `${role} has no literal behind it`).toMatch(/light-dark\(/);
    }
    expect(toneInk('root')).toContain('var(--wm-degree-ink,');
    for (const slot of [0, 5, 11]) {
      expect(progressionTone(slot)).toContain(`var(--wm-progression-tone-${slot},`);
    }
    // Out-of-range and non-numeric pitch classes wrap rather than throw.
    expect(progressionTone(12)).toBe(progressionTone(0));
    expect(progressionTone(-1)).toBe(progressionTone(11));
    expect(progressionTone(Number.NaN)).toBe(progressionTone(0));
  });

  it('prints an ASCII mark beside every colour', () => {
    const marks = [...ROLES.map(toneMark), toneMark(undefined)];
    expect(marks).toEqual(['R', '3', '5', '7', '9', 'B', '.', '.', '.']);
    for (const mark of marks) {
      expect(mark.length).toBe(1);
      // The kit may not contain a notation glyph, and colour alone may not
      // carry a fact — so the second channel has to survive a grayscale print.
      expect(mark.codePointAt(0)!).toBeLessThanOrEqual(0x7e);
      expect(mark.codePointAt(0)!).toBeGreaterThanOrEqual(0x20);
    }
  });
});

describe('the generated strings', () => {
  it('terminates every inline declaration list', () => {
    for (const [name, part] of Object.entries(harmonyParts)) {
      const inline = harmonyInline(part);
      expect(inline.endsWith(';'), `${name} does not end with a semicolon`).toBe(true);
      expect(inline.includes(';;'), `${name} contains an empty declaration`).toBe(false);
    }
  });
});
