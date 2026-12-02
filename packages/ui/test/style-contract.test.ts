// @vitest-environment jsdom

import {afterEach, describe, expect, it} from 'vitest';
import * as kit from '../src';
import {
  STYLE_CONTRACTS, STYLE_PROPERTIES, THEME_TOKENS, controlsStyle, mountButton, mountDial, mountMappingOverlay, mountMatrix, mountMenu,
  mountMessage, mountMultislider, mountNodes, mountNumber, mountPresetGrid, mountSlider, mountTabs, mountToggle, styleContract,
  styleContractsOf, styleProperty, stylePropertiesOf, type StyleContract,
} from '../src';
import {createFader, faderStyle} from '../src/fader';
import {createKnob, knobStyle} from '../src/knob';
import {declaredInline, readTokenChain, tokensRead} from '../../../test-support/style-contract';

/** What a contract is held to: the nodes it renders and the stylesheet that paints them. */
interface Rendered { readonly roots: readonly Element[]; readonly css: string; destroy(): void }

const hosts: HTMLElement[] = [];
const host = (): HTMLElement => {
  const element = document.createElement('div');
  document.body.append(element);
  hosts.push(element);
  return element;
};
afterEach(() => { for (const element of hosts.splice(0)) element.remove(); });

const range = {snapshot: () => ({value: 40, min: 0, max: 127}), setValue: () => {}};
const choice = {snapshot: () => ({items: ['sine', 'saw', 'square'], index: 1}), select: () => {}};

/** One mounted presenter per contract, in the state that shows every part it has. */
const RENDER: Readonly<Record<string, () => Rendered>> = {
  knob: () => {
    const knob = createKnob(document, {label: 'Level', value: 0.4});
    host().append(knob.element);
    return {roots: [knob.element], css: knobStyle, destroy: knob.destroy};
  },
  fader: () => {
    const fader = createFader(document, {label: 'Level', value: 0.4});
    host().append(fader.element);
    return {roots: [fader.element], css: faderStyle, destroy: fader.destroy};
  },
  button: () => control(mountButton(host(), {snapshot: () => ({}), press: () => {}})),
  toggle: () => control(mountToggle(host(), {snapshot: () => ({on: true}), setOn: () => {}})),
  number: () => control(mountNumber(host(), {snapshot: () => ({value: 3}), setValue: () => {}})),
  slider: () => control(mountSlider(host(), range, {orientation: 'vertical'})),
  dial: () => control(mountDial(host(), range)),
  message: () => control(mountMessage(host(), {snapshot: () => ({text: 'bang'}), press: () => {}})),
  menu: () => {
    const cardHost = host();
    const handle = mountMenu(host(), choice, {cardHost});
    handle.element.querySelector('button')!.click();
    return {roots: [handle.element, ...cardHost.children], css: controlsStyle, destroy: () => handle.destroy()};
  },
  tabs: () => control(mountTabs(host(), choice)),
  multislider: () => control(mountMultislider(host(), {snapshot: () => ({values: [0.2, 0.8], min: 0, max: 1, float: true}), setValues: () => {}})),
  matrix: () => control(mountMatrix(host(), {snapshot: () => ({columns: 2, rows: 2, cells: [1, 0, 0, 1]}), setCell: () => {}})),
  preset: () => control(mountPresetGrid(host(), {snapshot: () => ({count: 4, stored: [1], current: 1}), recall: () => {}, store: () => {}})),
  nodes: () => control(mountNodes(host(), {
    snapshot: () => ({nodes: [{x: 0.2, y: 0.2, radius: 0.3}], cursor: {x: 0.5, y: 0.5}, weights: [1]}), setCursor: () => {}, moveNode: () => {},
  })),
  mapping: () => {
    const target = document.createElement('div');
    const over = host();
    over.append(target);
    return control(mountMappingOverlay(over, {snapshot: () => ({active: true, targets: [{id: 'a', label: 'Cutoff', element: target}]}), learn: () => {}, unmap: () => {}}));
  },
};
function control(handle: {readonly element: HTMLElement; destroy(): void}): Rendered {
  return {roots: [handle.element], css: controlsStyle, destroy: () => handle.destroy()};
}

const SHARED = new Set(THEME_TOKENS.map((token) => token.name));
const CONTAINERS = new Set(['svg', 'g', 'defs']);
/** Declarations that say how a part looks, which belong in a stylesheet a rule can override. */
const STATIC = /^(?:color|background(?:-.+)?|border(?:-.+)?|font(?:-.+)?|box-shadow|stroke|stroke-width|fill|cursor|display|box-sizing|overflow)$/;
const partsOf = (element: Element): string[] => (element.getAttribute('part') ?? '').split(/\s+/).filter(Boolean);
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

  it('leaves out what changes what a part is or where it sits', () => {
    for (const name of ['display', 'position', 'content', 'z-index', 'pointer-events', 'top', 'left', 'inset', 'margin', 'visibility', 'behavior']) {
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
      // The root is a part, and it is named after the presenter.
      expect(item.parts[0]?.name, item.name).toBe(item.name);
      expect(new Set(item.parts.map((part) => part.name)).size, item.name).toBe(item.parts.length);
      for (const used of item.uses ?? []) expect(styleContract(used), `${item.name} uses ${used}`).toBeDefined();
      const states = new Set(styleContractsOf(item.name).flatMap((each) => each.states.map((state) => state.name)));
      for (const part of item.parts) for (const state of part.states ?? []) expect(states.has(state), `${item.name} ${part.name}:${state}`).toBe(true);
      for (const state of item.states) expect(() => document.body.matches(`:is(${state.selector})`), `${item.name}:${state.name}`).not.toThrow();
      for (const token of item.tokens) {
        expect(token.name, item.name).toMatch(/^--wm-[a-z0-9-]+$/);
        expect(SHARED.has(token.name), `${token.name} is a shared role`).toBe(false);
        expect(item.parts.some((part) => part.name === token.part), `${item.name} ${token.name} → ${token.part}`).toBe(true);
      }
    }
    expect(styleContractsOf('dial').map((item) => item.name)).toEqual(['dial', 'knob']);
    expect(styleContractsOf('nothing')).toEqual([]);
  });

  it('has a rendering for every contract', () => {
    expect(Object.keys(RENDER).sort()).toEqual(STYLE_CONTRACTS.map((item) => item.name).sort());
  });

  describe.each(STYLE_CONTRACTS.map((item) => [item.name, item] as const))('%s', (_name, item: StyleContract) => {
    it('renders the parts it declares, and every node it paints is one of them', () => {
      const rendered = RENDER[item.name]!();
      const reached = styleContractsOf(item.name);
      const declared = new Map(reached.flatMap((each) => each.parts).map((part) => [part.name, part] as const));
      const nodes = within(rendered.roots);
      const seen = new Set(nodes.flatMap(partsOf));
      expect([...seen].sort(), 'parts rendered').toEqual([...declared.keys()].sort());
      const drawnInside = (element: Element): boolean => {
        for (let up = element.parentElement; up; up = up.parentElement) {
          if (partsOf(up).some((name) => ['icon', 'shape'].includes(declared.get(name)?.kind ?? ''))) return true;
        }
        return false;
      };
      for (const node of nodes) {
        if (partsOf(node).some((name) => declared.has(name))) continue;
        // An SVG container paints nothing; what an icon or a shape holds is that part's drawing.
        expect(node.namespaceURI === 'http://www.w3.org/2000/svg' && (CONTAINERS.has(node.localName) || drawnInside(node)), `<${node.localName}> in ${item.name} is no declared part`).toBe(true);
      }
      rendered.destroy();
    });

    it('names states by what the presenter sets on the node that carries them', () => {
      const rendered = RENDER[item.name]!();
      const nodes = within(rendered.roots);
      const source = nodes.map((node) => [...node.attributes].map((attribute) => attribute.name).join(' ')).join(' ');
      for (const state of item.states) {
        // A pseudo-class needs no attribute; an attribute selector names one the presenter writes, or a native one.
        const attribute = /^\[([a-z-]+)[=\]]/.exec(state.selector)?.[1];
        if (!attribute) { expect(state.selector, `${item.name}:${state.name}`).toMatch(/^:(?:hover|focus|focus-visible|disabled|active)$/); continue; }
        const written = source.includes(attribute) || rendered.css.includes(`[${attribute}=`);
        expect(written, `${item.name}:${state.name} uses ${attribute}`).toBe(true);
        const carriers = state.on === 'root' ? [rendered.roots[0]!] : nodes.filter((node) => partsOf(node).some((name) => item.parts.some((part) => part.name === name && part.states?.includes(state.name))));
        expect(carriers.length, `${item.name}:${state.name} has a carrier`).toBeGreaterThan(0);
      }
      rendered.destroy();
    });

    it('writes inline only what follows its data, and reads no token it does not declare', () => {
      const rendered = RENDER[item.name]!();
      const declared = new Set(styleContractsOf(item.name).flatMap((each) => each.tokens.map((token) => token.name)));
      for (const node of within(rendered.roots)) {
        // Geometry that follows the value may be measured against a declared token; nothing else reads one inline.
        for (const attribute of node.attributes) {
          for (const name of tokensRead(attribute.value)) expect(declared.has(name), `${item.name} <${node.localName} ${attribute.name}> reads ${name}`).toBe(true);
        }
        expect(declaredInline(node).filter((name) => STATIC.test(name)), `${item.name} <${node.localName}>`).toEqual([]);
      }
      rendered.destroy();
    });

    it('reads each token it declares through the chain it declares', () => {
      const rendered = RENDER[item.name]!();
      for (const token of item.tokens) {
        const chain = readTokenChain(rendered.css, token.name);
        expect(chain, `${token.name} is read`).toBeDefined();
        expect(chain!.via, token.name).toEqual(token.via);
        expect(chain!.fallback, token.name).toBe(token.fallback);
      }
      rendered.destroy();
    });
  });

  it('declares every token the controls, the knob and the fader read', () => {
    const declared = new Set(STYLE_CONTRACTS.flatMap((item) => item.tokens.map((token) => token.name)));
    for (const name of tokensRead(controlsStyle)) expect(SHARED.has(name) || declared.has(name), `${name} is read and not declared`).toBe(true);
    const own = (name: string) => new Set(styleContract(name)!.tokens.map((token) => token.name));
    for (const name of tokensRead(knobStyle)) expect(SHARED.has(name) || own('knob').has(name), name).toBe(true);
    for (const name of tokensRead(faderStyle)) expect(SHARED.has(name) || own('fader').has(name), name).toBe(true);
  });
});

describe('the added roles (DEC-101)', () => {
  it('gives every shared role at least one reader in the kit\'s stylesheets', () => {
    const sheets = Object.values(kit).map((value) => typeof value === 'string' ? value : value && typeof value === 'object' ? JSON.stringify(value) : '').join('\n');
    const read = tokensRead(sheets);
    for (const token of THEME_TOKENS) expect(read.has(token.name), `${token.name} has no reader`).toBe(true);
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
  });
});
