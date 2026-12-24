// @vitest-environment jsdom

import {afterEach, beforeEach, describe, expect, it} from 'vitest';
import * as kit from '../src';
import {
  STYLE_CONTRACTS, STYLE_PROPERTIES, THEME_TOKENS, controlsStyle, styleContract, styleContractsOf, styleProperty, stylePropertiesOf,
  type StyleContract, type StylePart,
} from '../src';
import {faderStyle} from '../src/fader';
import {knobStyle} from '../src/knob';
import {zeroSpecificity} from '../src/internal/style';
import {declaredInline, focusLost, focusOutline, overOutline, readTokenChain, scrollers, tokenReaders, tokensDrawn, tokensRead} from '../../../test/style-contract';
import {RENDER, clearRenders, stubCanvas} from './style-renders';

beforeEach(stubCanvas);
afterEach(clearRenders);

const SHARED = new Set(THEME_TOKENS.map((token) => token.name));
/** Every part of every contract, with the contract that declares it. */
const PARTS = new Map(STYLE_CONTRACTS.flatMap((item) => item.parts.map((part) => [part.name, {part, item}] as const)));
const PRESENTERS = STYLE_CONTRACTS.filter((item) => item.parts.length > 0);
const SVG = 'http://www.w3.org/2000/svg';
/** The theme's focus outline: a page's whole one, or two pixels in a page's colour, or in the ink. */
const FOCUS_RING = /^var\(--wm-focus-ring, 2px solid var\(--wm-focus, .+\)\)$/;
/** The part that shows the focus of another: an input nobody sees leaves it to what it moves, a played keyboard to the key that would sound. */
const SHOWN_ON: Readonly<Record<string, string>> = {'eq-input': 'eq-root', 'envelope-input': 'envelope-root', 'timeline-seek': 'timeline-lane', 'keyboard-root': 'keyboard-key'};
const tokensOf = (element: Element): string[] => (element.getAttribute('part') ?? '').split(/\s+/).filter(Boolean);
const declaredOn = (element: Element): StylePart[] => tokensOf(element).flatMap((name) => PARTS.has(name) ? [PARTS.get(name)!.part] : []);
const within = (roots: readonly Element[]): Element[] => roots.flatMap((root) => [root, ...root.querySelectorAll('*')]).filter((element) => element.localName !== 'style');

describe('the style vocabulary (DEC-101)', () => {
  it('lists each property once, by group and by the kinds of part it applies to', () => {
    const names = STYLE_PROPERTIES.map((property) => property.name);
    expect(new Set(names).size).toBe(names.length);
    expect(Object.isFrozen(STYLE_PROPERTIES)).toBe(true);
    for (const property of STYLE_PROPERTIES) {
      expect(property.kinds.length).toBeGreaterThan(0);
      expect(Object.isFrozen(property)).toBe(true);
    }
    expect(styleProperty('box-shadow')?.group).toBe('depth');
    expect(stylePropertiesOf('shape').map((property) => property.name)).toEqual(expect.arrayContaining(['stroke', 'stroke-width', 'fill']));
    expect(stylePropertiesOf('shape').map((property) => property.name)).not.toContain('background');
  });

  it('lets a rule take any part out, and do nothing else to how it is laid out (DEC-103)', () => {
    const display = styleProperty('display');
    expect(display).toMatchObject({group: 'show', values: ['none']});
    for (const kind of ['box', 'text', 'shape', 'icon', 'canvas'] as const) expect(stylePropertiesOf(kind).map((property) => property.name)).toContain('display');
    // No other property is limited to a list of values.
    expect(STYLE_PROPERTIES.filter((property) => property.values).map((property) => property.name)).toEqual(['display']);
  });

  it('leaves out what changes what a part is or where it sits', () => {
    for (const name of ['position', 'content', 'z-index', 'pointer-events', 'top', 'left', 'inset', 'margin', 'visibility', 'behavior']) {
      expect(styleProperty(name), name).toBeUndefined();
    }
  });
});

describe('the style contracts (DEC-101)', () => {
  it('names each presenter once, with parts, states and tokens that resolve', () => {
    const names = STYLE_CONTRACTS.map((item) => item.name);
    expect(new Set(names).size).toBe(names.length);
    expect(Object.isFrozen(STYLE_CONTRACTS)).toBe(true);
    for (const item of STYLE_CONTRACTS) {
      expect(Object.isFrozen(item)).toBe(true);
      for (const used of item.uses ?? []) expect(styleContract(used), `${item.name} uses ${used}`).toBeDefined();
      const states = new Set(styleContractsOf(item.name).flatMap((each) => each.states.map((state) => state.name)));
      for (const part of item.parts) {
        for (const state of part.states ?? []) expect(states.has(state), `${item.name} ${part.name}:${state}`).toBe(true);
        for (const property of part.driven ?? []) expect(styleProperty(property)?.kinds, `${part.name} drives ${property}`).toContain(part.kind);
        expect(part.role, part.name).toMatch(/^[A-Z]/);
      }
      expect(new Set(item.states.map((state) => state.name)).size, `${item.name} names a state once`).toBe(item.states.length);
      for (const state of item.states) expect(() => document.body.matches(`:is(${state.selector})`), `${item.name}:${state.name}`).not.toThrow();
      for (const token of item.tokens) {
        expect(token.name, item.name).toMatch(/^--wm-[a-z0-9-]+$/);
        expect(SHARED.has(token.name), `${token.name} is a shared role`).toBe(false);
        if (token.part) expect(item.parts.some((part) => part.name === token.part), `${item.name} ${token.name} → ${token.part}`).toBe(true);
        else expect(item.parts, `${token.name} names no part`).toEqual([]);
      }
    }
    expect(styleContractsOf('dial').map((item) => item.name)).toEqual(['dial', 'knob']);
    expect(styleContractsOf('canvas-stage').map((item) => item.name)).toEqual(['canvas-stage', 'stage', 'status']);
    expect(styleContractsOf('nothing')).toEqual([]);
  });

  it('gives every part a name no other presenter uses: <presenter>-<role>, the root first', () => {
    const names = STYLE_CONTRACTS.flatMap((item) => item.parts.map((part) => part.name));
    expect(new Set(names).size).toBe(names.length);
    for (const item of PRESENTERS) {
      expect(item.parts[0]!.name, item.name).toBe(`${item.name}-root`);
      for (const part of item.parts) expect(part.name.startsWith(`${item.name}-`), part.name).toBe(true);
    }
  });

  it('keeps a family of shared tokens as a contract with no parts, which presenters name in uses', () => {
    const families = STYLE_CONTRACTS.filter((item) => item.parts.length === 0);
    expect(families.map((item) => item.name)).toEqual(['harmony']);
    for (const family of families) {
      expect(family.tokens.length).toBeGreaterThan(0);
      expect(STYLE_CONTRACTS.filter((item) => item.uses?.includes(family.name)).map((item) => item.name).sort())
        .toEqual(['chip-strip', 'flow-lane', 'fretboard', 'keyboard', 'nameplate', 'staff', 'wheel']);
    }
  });

  it('has a rendering for every presenter', () => {
    expect(Object.keys(RENDER).sort()).toEqual(PRESENTERS.map((item) => item.name).sort());
  });

  describe.each(PRESENTERS.map((item) => [item.name, item] as const))('%s', (_name, item: StyleContract) => {
    const reach = styleContractsOf(item.name);
    const reached = new Set(reach.flatMap((each) => each.parts.map((part) => part.name)));
    const tokens = new Set(reach.flatMap((each) => each.tokens.map((token) => token.name)));

    it('renders the parts it declares, and every node it paints is one of them', () => {
      const rendered = RENDER[item.name]!();
      const nodes = within(rendered.roots);
      const seen = new Set(nodes.flatMap(tokensOf).filter((name) => PARTS.has(name)));
      // Nothing it renders is a part of a presenter it does not hold: a rule for that one would reach in here.
      for (const name of seen) expect(reached.has(name), `${item.name} renders ${name}, a part of ${PARTS.get(name)!.item.name}`).toBe(true);
      expect(item.parts.map((part) => part.name).filter((name) => !seen.has(name)), 'declared and not rendered').toEqual([]);
      for (const node of nodes) {
        if (declaredOn(node).length) continue;
        // What an SVG part holds is that part's drawing; every HTML node is a part of its own.
        let inside = false;
        for (let up = node.parentElement; up && !inside; up = up.parentElement) inside = declaredOn(up).length > 0;
        expect(node.namespaceURI === SVG && inside, `<${node.localName} class="${node.getAttribute('class') ?? ''}"> in ${item.name} is no declared part`).toBe(true);
      }
      rendered.destroy();
    });

    it('carries the short tokens beside the unique ones, and the root is named for the presenter', () => {
      const rendered = RENDER[item.name]!();
      const root = rendered.roots.find((node) => tokensOf(node).includes(`${item.name}-root`));
      expect(root, `${item.name}-root`).toBeDefined();
      rendered.destroy();
    });

    it('names states by what the presenter sets on the node that carries them', () => {
      const rendered = RENDER[item.name]!();
      const nodes = within(rendered.roots);
      const written = new Set(nodes.flatMap((node) => [...node.attributes].map((attribute) => attribute.name)));
      for (const state of item.states) {
        // A pseudo-class needs no attribute; an attribute selector names one the presenter writes, or a rule of its stylesheet reads.
        const attributes = [...state.selector.matchAll(/\[([a-z-]+)[=\]]/g)].map((match) => match[1]!);
        if (!attributes.length) expect(state.selector, `${item.name}:${state.name}`).toMatch(/^:(?:hover|focus|focus-visible|disabled|active)$/);
        else expect(attributes.some((attribute) => written.has(attribute) || rendered.css.includes(`[${attribute}=`)), `${item.name}:${state.name} uses ${attributes.join(', ')}`).toBe(true);
        const carriers = state.on === 'root'
          ? nodes.filter((node) => tokensOf(node).includes(`${item.name}-root`))
          : nodes.filter((node) => declaredOn(node).some((part) => part.name.startsWith(`${item.name}-`) && part.states?.includes(state.name)));
        expect(carriers.length, `${item.name}:${state.name} has a carrier`).toBeGreaterThan(0);
      }
      rendered.destroy();
    });

    it('writes on a part only the properties it declares as driven, and reads no token it does not declare', () => {
      const rendered = RENDER[item.name]!();
      const nodes = within(rendered.roots);
      for (const node of nodes) {
        const parts = declaredOn(node);
        const driven = new Set(parts.flatMap((part) => part.driven ?? []));
        // A property limited to a list of values is written `!important` by a host, so an inline value does not fix it.
        const settable = new Set(parts.flatMap((part) => stylePropertiesOf(part.kind).filter((property) => !property.values).map((property) => property.name)));
        // A rule may set these on this kind of part: one the presenter writes inline is one a rule cannot change, and the contract says so.
        const fixed = declaredInline(node).filter((name) => settable.has(name) && !driven.has(name));
        expect(fixed, `${item.name} <${node.localName} part="${node.getAttribute('part') ?? ''}"> writes inline`).toEqual([]);
        for (const attribute of node.attributes) {
          for (const name of tokensRead(attribute.value)) expect(SHARED.has(name) || tokens.has(name), `${item.name} <${node.localName} ${attribute.name}> reads ${name}`).toBe(true);
        }
      }
      for (const [name, reader] of tokenReaders(rendered.css, nodes)) {
        expect(SHARED.has(name) || tokens.has(name), `${item.name}: ${name} is read by <${reader.localName} part="${reader.getAttribute('part') ?? ''}"> and not declared`).toBe(true);
      }
      rendered.destroy();
    });

    it('reads each token it declares through the chain it declares, on the part it names', () => {
      const rendered = RENDER[item.name]!();
      const nodes = within(rendered.roots);
      const inline = nodes.flatMap((node) => [...node.attributes].map((attribute) => attribute.value)).join('\n');
      const readers = tokenReaders(rendered.css, nodes);
      for (const token of item.tokens) {
        const chain = readTokenChain(`${rendered.css}\n${inline}`, token.name);
        expect(chain, `${token.name} is read`).toBeDefined();
        expect(chain!.via, token.name).toEqual(token.via);
        expect(chain!.fallback, token.name).toBe(token.fallback);
        const reader = readers.get(token.name) ?? nodes.find((node) => [...node.attributes].some((attribute) => tokensRead(attribute.value).has(token.name)));
        // The part that reads it, or the nearest part of this presenter around a node that has none of its own.
        const around: string[] = [];
        for (let up: Element | null | undefined = reader; up; up = up.parentElement) around.push(...tokensOf(up));
        expect(around, `${token.name} is read by ${token.part}`).toContain(token.part);
      }
      rendered.destroy();
    });

    it('draws something with each token it declares', () => {
      const rendered = RENDER[item.name]!();
      const drawn = tokensDrawn(rendered.css, within(rendered.roots));
      expect(item.tokens.map((token) => token.name).filter((name) => !drawn.has(name)), 'declared, and nothing is drawn with it').toEqual([]);
      rendered.destroy();
    });

    it('outlines what the keyboard reaches with the theme’s focus ring', () => {
      const rendered = RENDER[item.name]!();
      const nodes = within(rendered.roots);
      for (const node of nodes.filter((each) => each.matches('[tabindex]:not([tabindex="-1"]), button, input, textarea'))) {
        const part = declaredOn(node)[0]?.name ?? node.localName;
        const shown = SHOWN_ON[part] ? nodes.filter((each) => tokensOf(each).includes(SHOWN_ON[part]!)) : [node];
        expect(shown.map((each) => focusOutline(rendered.css, each)).find(Boolean) ?? '', part).toMatch(FOCUS_RING);
        expect(shown.map((each) => focusLost(rendered.css, each)).filter(Boolean), `${part} ${node.getAttribute('aria-label')}`).toEqual([]);
      }
      rendered.destroy();
    });
  });

  it('shares, as the harmony family, the tokens its presenters draw with, through the chain each reads', () => {
    const family = styleContract('harmony')!;
    const rendered = PRESENTERS.filter((item) => item.uses?.includes(family.name)).map((item) => RENDER[item.name]!());
    const drawn = new Set(rendered.flatMap(({css, roots}) => [...tokensDrawn(css, within(roots))]));
    expect(family.tokens.map((token) => token.name).filter((name) => !drawn.has(name)), 'declared, and nothing is drawn with it').toEqual([]);
    const read = [...new Set(rendered.flatMap(({css, roots}) => [css, ...within(roots).flatMap((node) => [...node.attributes].map((attribute) => attribute.value))]))].join('\n');
    for (const token of family.tokens) {
      const chain = readTokenChain(read, token.name)!;
      expect(chain.via, token.name).toEqual(token.via);
      expect(chain.fallback, token.name).toBe(token.fallback);
    }
    for (const each of rendered) each.destroy();
  }, 20_000);

  it('outlines whatever scrolls, which some browsers let the keyboard reach by themselves, over what it holds', () => {
    const seen = new Set<string>(), lost: string[] = [];
    for (const item of PRESENTERS) {
      const rendered = RENDER[item.name]!();
      for (const node of scrollers(rendered.css, within(rendered.roots))) {
        const part = declaredOn(node)[0]!.name;
        // A menu's card keeps Tab among its choices, and a played keyboard shows the focus on a key.
        if (part === 'menu-card' || node.matches('[data-playable="true"]')) continue;
        seen.add(part);
        if (!FOCUS_RING.test(focusOutline(rendered.css, node))) lost.push(`${part} has no outline of the page's`);
        for (const over of overOutline(rendered.css, node)) lost.push(`the outline of ${part} lies under ${over.getAttribute('part')}`);
      }
      rendered.destroy();
    }
    expect(lost).toEqual([]);
    expect([...seen].sort()).toEqual([
      'chip-strip-list', 'document-text', 'fretboard-root', 'keyboard-root', 'list-root',
      'nameplate-alternates', 'nameplate-caption', 'nameplate-symbol', 'nameplate-voicing', 'staff-root', 'stage-root',
    ]);
  }, 20_000);

  it('outlines a plot that a page may invert in the colour of its curve, clear of the edge', () => {
    // An editor that fills its box has no frame, and a signal whose cursor is set only a hairline: the outline lies on the plot.
    for (const [name, curve] of [
      ['envelope', 'var(--wm-envelope-curve, currentColor)'], ['eq', 'var(--wm-eq-curve, '], ['trace', 'var(--wm-trace-ink, '], ['spectroscope', 'var(--wm-spectroscope-ink, '],
    ] as const) {
      const rendered = RENDER[name]!();
      const root = rendered.roots.find((each) => each.getAttribute('role') === 'slider') ?? rendered.roots[0]!;
      if (name === 'envelope' || name === 'eq') root.setAttribute('data-fill', 'true');
      expect(focusOutline(rendered.css, root), name).toMatch(FOCUS_RING);
      expect(focusOutline(rendered.css, root), name).toContain(`var(--wm-focus, ${curve}`);
      // At the edge a light line on a dark plot reads as the page round it.
      expect(focusOutline(rendered.css, root, 'outline-offset'), name).toBe('-4px');
      rendered.destroy();
    }
  });
});

/** A selector list split at the commas outside any bracket. */
function topLevel(list: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let index = 0; index < list.length; index += 1) {
    if ('(['.includes(list[index]!)) depth += 1;
    else if (')]'.includes(list[index]!)) depth -= 1;
    else if (list[index] === ',' && depth === 0) { parts.push(list.slice(start, index).trim()); start = index + 1; }
  }
  return [...parts, list.slice(start).trim()];
}

describe('zero specificity (DEC-101)', () => {
  const sheets = Object.entries(kit).filter((entry): entry is [string, string] => typeof entry[1] === 'string' && /\{[^}]*:[^}]*\}/.test(entry[1]));

  it('finds the kit\'s stylesheets', () => {
    expect(sheets.map(([name]) => name)).toEqual(expect.arrayContaining(['controlsStyle', 'envelopeStyle', 'eqStyle', 'harmonyPresenterStyle', 'pitchStyle', 'signalStyle', 'stageStyle', 'statusStyle', 'timelineStyle']));
    expect(sheets.length).toBeGreaterThan(8);
  });

  it.each(sheets)('%s is already in the form the transform gives', (_name, css) => {
    expect(zeroSpecificity(css)).toBe(css);
    // Every selector is `:where()`, with at most its pseudo-elements outside; a shadow host is the one exception.
    for (const [, selectors] of css.matchAll(/(?:^|[{}])\s*([^{}@]+?)\s*\{/g)) {
      if (/^(?:from|to|[\d.]+%)/.test(selectors!.trim())) continue;
      for (const selector of topLevel(selectors!)) {
        expect(selector, selector).toMatch(/^:where\(.*\)(?:::?[\w-]+(?:\([^()]*\))?)*$|:host/s);
      }
    }
  });

  it('orders rules as the cascade did, so the stylesheet resolves as before', () => {
    const css = zeroSpecificity(`
      .a.b { color: red; }
      /* a comment */
      .a { color: blue; }
      :where(.a) { color: green; }
      #x .a, .a:hover { color: black; }
    `);
    const order = [...css.matchAll(/color: (\w+)/g)].map((match) => match[1]);
    // The list's two selectors differ in specificity and still end together, so they stay one rule.
    expect(order).toEqual(['green', 'blue', 'red', 'black']);
    expect(css).toContain(':where(.a.b) {');
    expect(css).toContain(':where(.a:hover), :where(#x .a) {');
    expect(css).not.toContain('comment');
  });

  it('leaves pseudo-elements outside, keeps one list from one rule, and never joins two rules', () => {
    const css = zeroSpecificity(`
      .r::-webkit-slider-thumb { width: 1px; }
      .r::-moz-range-thumb { width: 1px; }
      .x::before, .y::before { content: ""; }
      :host(.q) .z { color: red; }
    `);
    expect(css).toContain(':where(.r)::-webkit-slider-thumb { width: 1px; }');
    expect(css).toContain(':where(.r)::-moz-range-thumb { width: 1px; }');
    expect(css).toContain(':where(.x)::before, :where(.y)::before {');
    expect(css).toContain(':host(.q) .z { color: red; }');
  });

  it('keeps conditions around their rules and descriptors as written', () => {
    const css = zeroSpecificity(`
      @keyframes spin { from { opacity: 0; } to { opacity: 1; } }
      @media (prefers-reduced-motion: reduce) { .a .b { animation: none; } .a { transition: none; } }
      .c { color: red; }
    `);
    expect(css).toContain('@keyframes spin { from { opacity: 0; } to { opacity: 1; } }');
    expect(css).toContain('@media (prefers-reduced-motion: reduce) { :where(.a) { transition: none; } }');
    expect(css).toContain('@media (prefers-reduced-motion: reduce) { :where(.a .b) { animation: none; } }');
    expect(css.indexOf(':where(.c)')).toBeLessThan(css.indexOf(':where(.a .b)'));
  });
});

describe('the added roles (DEC-101)', () => {
  it('gives every shared role at least one reader in the kit\'s stylesheets', () => {
    const sheets = Object.values(kit).map((value) => typeof value === 'string' ? value : value && typeof value === 'object' ? JSON.stringify(value) : '').join('\n');
    const read = tokensRead(sheets);
    // The recording colour and the gap between a strip's controls are read by the recorders and players
    // Score and Audio draw from the kit's objects (DEC-115, DEC-116); the kit's own recorder and transport
    // that read them went with the component-level entries (DEC-176).
    const readElsewhere = new Set(['--wm-recording', '--wm-control-gap']);
    for (const token of THEME_TOKENS) expect(read.has(token.name) || readElsewhere.has(token.name), `${token.name} has no reader`).toBe(true);
  });

  it('ends each chain in what the controls drew before the role was listed', () => {
    for (const text of [
      'border: var(--wm-line-width, 1px) solid var(--wm-control-border,',
      'background: var(--wm-control-background, var(--wm-surface, light-dark(#fff, #111)));',
      'box-shadow: var(--wm-shadow-raised, none);',
      'box-shadow: var(--wm-shadow-sunken, none);',
      'box-shadow: var(--wm-shadow-floating, 0 8px 24px rgb(0 0 0 / 18%));',
      'font: var(--wm-font-weight, 500) var(--wm-font-size, .75rem)/1 var(--wm-font-mono,',
      'font-size: var(--wm-caption-size, .6875rem);',
      'letter-spacing: var(--wm-caption-spacing, .08em); text-transform: var(--wm-caption-transform, uppercase);',
      'var(--wm-motion-duration, 0s) var(--wm-motion-easing, ease)',
    ]) expect(controlsStyle, text).toContain(text);
    expect(faderStyle).toContain('border-radius: var(--wm-fader-thumb-radius, var(--wm-mark-radius, 0));');
    expect(knobStyle).toContain(':where(.wui-knob)');
  });
});
