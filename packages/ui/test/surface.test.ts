import {describe, expect, it} from 'vitest';
import {
  controlsStyle,
  envelopeStyle,
  eqStyle,
  harmonyPresenterStyle,
  pitchStyle,
  stageStyle,
  statusStyle,
  timelineStyle,
} from '../src';
import {
  componentSurfaceDeclarations,
  controlBorderFallback,
} from '../src/internal/surface';
import {harmonyTokens, harmonyValues, severityFill} from '../src/harmony-style';
import {ruleBodies} from '../../../test/style-contract';

function expectRuleToContain(style: string, selector: string, value: string): void {
  expect(
    ruleBodies(style, selector).some((body) => body.includes(value)),
    `${selector} should contain ${value}`,
  ).toBe(true);
}

describe('component surfaces', () => {
  it('uses one strict neutral default and the canonical override order', () => {
    expect(componentSurfaceDeclarations('example')).toEqual({
      'box-sizing': 'border-box',
      padding: 'var(--wm-example-surface-padding, var(--wm-component-padding, .6rem))',
      border: 'var(--wm-example-surface-border, var(--wm-component-border, var(--wm-line-width, 1px) solid var(--wm-border, light-dark(#d8d8d8, #333))))',
      'border-radius': 'var(--wm-example-surface-radius, var(--wm-component-radius, var(--wm-control-radius, 0)))',
      background: 'var(--wm-example-surface-background, var(--wm-component-background, var(--wm-surface, light-dark(#fff, #111))))',
    });

    const legacy = componentSurfaceDeclarations('example', {background: 'var(--legacy, #fff)'});
    expect(legacy.background).toBe(
      'var(--wm-example-surface-background, var(--wm-component-background, var(--legacy, #fff)))',
    );
  });

  it.each([
    ['envelope', envelopeStyle],
    ['eq', eqStyle],
    ['harmony', harmonyPresenterStyle],
    ['pitch', pitchStyle],
    ['stage', stageStyle],
    ['status', statusStyle],
    ['timeline', timelineStyle],
  ])('%s owns its outer frame', (name, style) => {
    expect(style).toContain(`--wm-${name}-surface-background`);
    expect(style).toContain(`--wm-${name}-surface-border`);
    expect(style).toContain(`--wm-${name}-surface-padding`);
    expect(style).toContain(`--wm-${name}-surface-radius`);
    expect(style).toContain('--wm-component-background');
    expect(style).toContain('--wm-component-border');
    expect(style).toContain('--wm-component-padding');
    expect(style).toContain('--wm-component-radius');
  });

  it('keeps graph colour tokens on the functional SVG viewport', () => {
    expect(envelopeStyle).toMatch(/\.wui-envelope__svg[\s\S]*--wm-envelope-background/);
    expect(eqStyle).toMatch(/\.wui-eq__svg[\s\S]*--wm-eq-background/);
  });

  it('keeps canvas geometry inside the padded stage viewport', () => {
    expect(stageStyle).toContain('.wui-stage__surface');
    expect(statusStyle).toContain('.wui-status--embedded');
    expect(statusStyle).toContain('background: transparent');
  });

});

describe('internal control borders', () => {
  it('publishes one neutral fallback, paired for both schemes, independent from the outer surface', () => {
    expect(controlBorderFallback).toBe(
      'var(--wm-control-border, var(--wm-border, light-dark(#d8d8d8, #333)))',
    );
    expect(controlBorderFallback).not.toContain('--wm-component-border');
  });

  it.each([
    // One frame round the timeline, and a hairline between its ruler and its lane (DEC-180).
    ['timeline ruler', timelineStyle, '.wui-timeline__ruler', 'border-bottom:', '--wm-timeline-border'],
  ])('%s uses the shared light control edge', (_name, style, selector, property, token) => {
    expectRuleToContain(style, selector, property);
    expectRuleToContain(style, selector, token);
    expectRuleToContain(style, selector, controlBorderFallback);
  });

});

describe('shared theme composition', () => {
  it.each([
    ['envelope', envelopeStyle, '.wui-envelope', '.wui-envelope__svg'],
    ['EQ', eqStyle, '.wui-eq__curve', '.wui-eq__svg'],
  ])('draws %s on the component surface in its ink, inverting only through its own tokens', (_name, style, ink, surface) => {
    const inkRules = ruleBodies(style, ink).join('\n');
    expect(inkRules).toContain('var(--wm-foreground');
    expect(ruleBodies(style, surface).length).toBeGreaterThan(0);
    expect(style).not.toContain('--wm-surface-inverse, #111');
  });

  it('uses achromatic neutrals in both color schemes without stripping musical palettes', () => {
    const neutralChains = Object.entries(harmonyTokens)
      .filter(([name]) => /-(ink-muted|line|accent)$/.test(name))
      .map(([, value]) => value);
    neutralChains.push(...Object.values(harmonyValues), severityFill('info'));
    for (const match of pitchStyle.matchAll(/var\(--wui-pitch-(?:key-white|key-black|key-border|key-label|staff-line|fret-neck|fret-wire|fret-nut|fret-string|fret-inlay),[^;\n]+/g)) {
      neutralChains.push(match[0]);
    }
    expect(neutralChains.length).toBeGreaterThan(10);
    for (const value of neutralChains) {
      for (const [hex] of value.matchAll(/#[\da-f]{3,6}\b/gi)) {
        const digits = hex.slice(1);
        const channels = digits.length === 3 ? [...digits] : [digits.slice(0, 2), digits.slice(2, 4), digits.slice(4, 6)];
        expect(new Set(channels).size, `${hex} in ${value} should be neutral`).toBe(1);
      }
    }
    expect(harmonyTokens['--wui-degree-root']).toContain('#c2410c');
    expect(harmonyTokens['--wui-degree-third']).toContain('#0369a1');
  });

  it.each([
    ['EQ empty state', eqStyle, '.wui-eq__empty'],
  ])('lets the shared font family reach %s while retaining the legacy fallback', (_name, style, selector) => {
    const rule = ruleBodies(style, selector).join('\n');
    expect(rule).toMatch(/var\(--wm-font-family,\s*var\(--wm-font,/);
  });

  it('keeps value figures on the shared mono typography path', () => {
    // A drawn control's value tag (DEC-177); the envelope and the EQ show no figures of their own.
    expectRuleToContain(controlsStyle, '.wui-control__tag', '--wm-font-mono');
  });


  it('lets one control-size token resize the nameplate\'s alternate buttons', () => {
    expectRuleToContain(harmonyPresenterStyle, 'button.wui-harmony-nameplate__alternate', '--wm-control-size');
  });
});
