// Holding an Element to its style contract (DEC-101). An Element's static
// `styleContract` names the presenters it mounts (`uses`), the parts it
// renders itself, its own tokens and the attributes that are style. Score
// and Audio test their Elements with this one reading of a mounted Element.

import {expect, vi} from 'vitest';
import {STYLE_CONTRACTS, THEME_TOKENS, styleContract, styleContractsOf, styleProperty, stylePropertiesOf, type StyleContract, type StylePart} from '@webmusic/ui';
import {declaredInline, readsItself, readTokenChain, tokenReaders, tokensRead} from './style-contract';

const SHARED = new Set(THEME_TOKENS.map((token) => token.name));
/** Every part of every presenter of the kit. */
const KIT = new Map(STYLE_CONTRACTS.flatMap((item) => item.parts.map((part) => [part.name, part] as const)));
const SVG = 'http://www.w3.org/2000/svg';

/** The element above `node`, through the shadow root it may be in. */
const parentOf = (node: Element): Element | null => node.parentElement ?? ((node.getRootNode() as ShadowRoot).host ?? null);

export const partTokensOf = (element: Element): string[] => (element.getAttribute('part') ?? '').split(/\s+/).filter(Boolean);

/** A 2D context that accepts every call: jsdom has no canvas. */
export function stubCanvas(): void {
  const context = new Proxy({}, {
    get: (_target, key) => key === 'canvas' ? document.createElement('canvas')
      : key === 'measureText' ? () => ({width: 10})
        : key === 'createLinearGradient' ? () => ({addColorStop: () => {}})
          : key === 'getImageData' ? () => ({data: new Uint8ClampedArray(4)})
            : key === 'createImageData' ? (width: number, height: number) => ({data: new Uint8ClampedArray(4 * (width || 1) * (height || 1)), width, height})
              : () => {},
    set: () => true,
  });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context as never);
}

/** What a mounted Element holds, read once. */
export interface ElementSurvey {
  readonly host: HTMLElement;
  /** Every node in the Element's root, its nested shadow roots included. */
  readonly nodes: readonly Element[];
  /** The nodes that are the Element's own: no part of a presenter, and inside none. */
  readonly own: readonly Element[];
  /** The kit's parts it renders, by name. */
  readonly kit: ReadonlySet<string>;
  /** The stylesheets installed in its root. */
  readonly css: string;
}

export function surveyElement(host: HTMLElement): ElementSurvey {
  const root: ParentNode = host.shadowRoot ?? host;
  const nodes: Element[] = [];
  const own: Element[] = [];
  const kit = new Set<string>();
  const styles: string[] = [];
  const visit = (parent: ParentNode, inside: boolean): void => {
    for (const element of parent.children) {
      if (element.localName === 'style') { styles.push(element.textContent ?? ''); continue; }
      if (element.localName === 'script') continue;
      const named = partTokensOf(element).filter((name) => KIT.has(name));
      for (const name of named) kit.add(name);
      const within = inside || named.some((name) => name.endsWith('-root'));
      nodes.push(element);
      if (!within && !named.length) own.push(element);
      visit(element, within);
      if (element.shadowRoot) visit(element.shadowRoot, within);
    }
  };
  visit(root, false);
  return {host, nodes, own, kit, css: styles.join('\n')};
}

/** The contract an Element's class declares. */
export function contractOf(host: Element): StyleContract | undefined {
  return (host.constructor as {styleContract?: StyleContract}).styleContract;
}

/** The checks that need no rendering: the contract is well formed and names things that exist. */
export function expectWellFormed(tag: string, item: StyleContract, observed: readonly string[]): void {
  expect(Object.isFrozen(item), `${tag} contract is frozen`).toBe(true);
  expect(item.name).toBe(tag);
  for (const used of item.uses ?? []) expect(styleContract(used), `${tag} uses ${used}`).toBeDefined();
  const reach = styleContractsOf(item);
  const parts = new Set(reach.flatMap((each) => each.parts.map((part) => part.name)));
  const states = new Set(reach.flatMap((each) => each.states.map((state) => state.name)));
  expect(new Set(item.parts.map((part) => part.name)).size, `${tag} names a part once`).toBe(item.parts.length);
  for (const part of item.parts) {
    // Named for the Element, or for a renderer of its package that more than one Element draws with.
    expect(part.name.startsWith(`${tag}-`) || part.name.startsWith(`${tag.split('-')[0]}-`), part.name).toBe(true);
    expect(KIT.has(part.name), `${part.name} is a presenter's part`).toBe(false);
    expect(part.role, part.name).toMatch(/^[A-Z]/);
    for (const state of part.states ?? []) expect(item.states.some((each) => each.name === state) || states.has(state), `${part.name}:${state}`).toBe(true);
    for (const property of part.driven ?? []) expect(styleProperty(property)?.kinds, `${part.name} drives ${property}`).toContain(part.kind);
  }
  for (const state of item.states) expect(() => document.body.matches(`:is(${state.selector})`), `${tag}:${state.name}`).not.toThrow();
  for (const token of item.tokens) {
    expect(token.name, tag).toMatch(/^--wm-[a-z0-9-]+$/);
    expect(SHARED.has(token.name), `${token.name} is a shared role`).toBe(false);
    // An Element's token is read by a part of its own, by a part of a presenter it mounts, or by the Element itself.
    if (token.part) expect(parts.has(token.part), `${tag} ${token.name} → ${token.part}`).toBe(true);
  }
  for (const attribute of item.attributes ?? []) expect(observed, `${tag} observes ${attribute}`).toContain(attribute);
}

/** The checks against one mounted Element: what it renders and reads is what its contract declares. */
export function expectHeld(survey: ElementSurvey, item: StyleContract): void {
  const tag = item.name;
  const reach = styleContractsOf(item);
  const reached = new Set(reach.flatMap((each) => each.parts.map((part) => part.name)));
  const tokens = new Set(reach.flatMap((each) => each.tokens.map((token) => token.name)));
  const declared = new Map(item.parts.map((part) => [part.name, part] as const));
  const ownParts = (node: Element): StylePart[] => partTokensOf(node).flatMap((name) => declared.has(name) ? [declared.get(name)!] : []);

  // Nothing it renders is a part of a presenter it does not name: a rule for that one would reach in here.
  for (const name of survey.kit) expect(reached.has(name), `${tag} renders ${name} and does not use its presenter`).toBe(true);

  const seen = new Set<string>();
  for (const node of survey.own) {
    const parts = ownParts(node);
    for (const part of parts) seen.add(part.name);
    if (parts.length || node.localName === 'slot') continue;
    // What an SVG part holds is that part's drawing; every HTML node is a part of its own.
    let inside = false;
    for (let up = parentOf(node); up && !inside; up = parentOf(up)) inside = ownParts(up).length > 0;
    expect(node.namespaceURI === SVG && inside, `<${node.localName} class="${node.getAttribute('class') ?? ''}" part="${node.getAttribute('part') ?? ''}"> in ${tag} is no declared part`).toBe(true);
  }

  for (const node of survey.own) {
    const parts = ownParts(node);
    if (!parts.length) continue;
    const driven = new Set(parts.flatMap((part) => part.driven ?? []));
    // A property limited to a list of values is written `!important` by a host (DEC-103), so an inline value does not fix it:
    // an Element may show and hide a part of its own.
    const settable = new Set(parts.flatMap((part) => stylePropertiesOf(part.kind).filter((property) => !property.values).map((property) => property.name)));
    expect(declaredInline(node).filter((name) => settable.has(name) && !driven.has(name)), `${tag} <${node.localName} part="${node.getAttribute('part')}"> writes inline`).toEqual([]);
  }

  expect(readsItself(survey.css), `${tag} sets a property from itself`).toEqual([]);
  const inline = survey.nodes.flatMap((node) => [...node.attributes].map((attribute) => attribute.value)).join('\n');
  const readers = tokenReaders(survey.css, survey.nodes, survey.host);
  for (const node of survey.nodes) for (const attribute of node.attributes) for (const name of tokensRead(attribute.value)) if (!readers.has(name)) readers.set(name, node);
  for (const [name, reader] of readers) {
    expect(SHARED.has(name) || tokens.has(name), `${tag}: ${name} is read by <${reader.localName} part="${reader.getAttribute('part') ?? ''}"> and not declared`).toBe(true);
  }
  for (const token of item.tokens) {
    const reader = readers.get(token.name);
    if (!reader) continue;                    // read only in a state this rendering does not show
    const chain = readTokenChain(`${survey.css}\n${inline}`, token.name)!;
    expect(chain.via, token.name).toEqual(token.via);
    expect(chain.fallback, token.name).toBe(token.fallback);
    if (reader === survey.host) { expect(token.part, `${token.name} is read by the Element itself`).toBeUndefined(); continue; }
    const around: string[] = [];
    for (let up: Element | null = reader; up; up = parentOf(up)) around.push(...partTokensOf(up));
    if (token.part) expect(around, `${token.name} is read by ${token.part}`).toContain(token.part);
  }
}

/** A selector list split at the commas outside any bracket. */
function selectorsOf(list: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let index = 0; index < list.length; index += 1) {
    if ('(['.includes(list[index]!)) depth += 1;
    else if (')]'.includes(list[index]!)) depth -= 1;
    else if (list[index] === ',' && depth === 0) { parts.push(list.slice(start, index).trim()); start = index + 1; }
  }
  return [...parts, list.slice(start).trim()].filter(Boolean);
}

/**
 * Every rule of the stylesheets a mounted Element installs has zero
 * specificity (DEC-101): its selector is `:where()`, with at most its
 * pseudo-elements outside, or it is a rule for the shadow host. A rule of a
 * theme, adopted after them, then wins whatever the Element's selector was.
 */
export function expectZeroSpecificity(host: HTMLElement): void {
  const root: ParentNode = host.shadowRoot ?? host;
  const visit = (rules: CSSRuleList): void => {
    for (const rule of rules) {
      const selector = (rule as CSSStyleRule).selectorText;
      const nested = (rule as CSSMediaRule).cssRules;
      if (selector === undefined) { if (nested && !/^@(?:-webkit-)?keyframes/.test(rule.cssText)) visit(nested); continue; }
      for (const each of selectorsOf(selector)) {
        expect(each, `<${host.localName}> installs a rule that is not at zero specificity`).toMatch(/^:where\(.*\)(?:::?[\w-]+(?:\([^()]*\))?)*$|:host/s);
      }
    }
  };
  for (const style of root.querySelectorAll('style')) if (style.sheet) visit(style.sheet.cssRules);
}

/** The own parts a mounted Element shows, for a test that wants each declared one rendered. */
export function renderedOwnParts(survey: ElementSurvey, item: StyleContract): Set<string> {
  const declared = new Set(item.parts.map((part) => part.name));
  return new Set(survey.own.flatMap(partTokensOf).filter((name) => declared.has(name)));
}

/** What the contract tests of one package need: its Elements and where each is written. */
export interface ElementContractSuite {
  /** Register the package's Elements. */
  define(): void;
  /** Each tag with the source files that build it, relative to the repository root. */
  readonly sources: Readonly<Record<string, readonly string[]>>;
  /** The text of one of those files. */
  read(file: string): string;
}

/**
 * The checks every Element's contract is held to, as one suite: it is well
 * formed; it holds for what the Element renders, bare and with each card it
 * can open; and it declares every token and part its source names. A caller
 * runs it inside its own `describe`, in a jsdom environment.
 */
export function elementContractChecks(tag: string, suite: ElementContractSuite): {
  wellFormed(): void;
  held(): Promise<void>;
  declared(): void;
} {
  const mount = async (): Promise<HTMLElement> => {
    stubCanvas();
    suite.define();
    const host = document.createElement(tag);
    document.body.append(host);
    await new Promise((resolve) => setTimeout(resolve, 30));
    return host;
  };
  const source = (): string => (suite.sources[tag] ?? []).map((file) => suite.read(file)).join('\n');
  return {
    wellFormed() {
      suite.define();
      const constructor = customElements.get(tag) as (CustomElementConstructor & {styleContract?: StyleContract; observedAttributes?: readonly string[]}) | undefined;
      expect(constructor, `<${tag}> is defined`).toBeDefined();
      expect(constructor!.styleContract, `<${tag}> declares a style contract`).toBeDefined();
      expectWellFormed(tag, constructor!.styleContract!, constructor!.observedAttributes ?? []);
    },
    async held() {
      const host = await mount();
      try {
        const item = contractOf(host)!;
        expectHeld(surveyElement(host), item);
        expectZeroSpecificity(host);
        // Every card the Element can open, one at a time.
        for (const opener of [...(host.shadowRoot ?? host).querySelectorAll<HTMLElement>('[aria-haspopup]')]) {
          opener.click();
          await new Promise((resolve) => setTimeout(resolve, 5));
          expectHeld(surveyElement(host), item);
        }
      } finally { host.remove(); }
    },
    declared() {
      suite.define();
      const item = (customElements.get(tag) as unknown as {styleContract: StyleContract}).styleContract;
      const text = source();
      const reach = styleContractsOf(item);
      const tokens = new Set(reach.flatMap((each) => each.tokens.map((token) => token.name)));
      // A name built from a template (`--wm-recorder-${role}`) is read as its prefix; the tokens it makes are declared one by one.
      for (const name of tokensRead(text)) if (!name.endsWith('-')) expect(SHARED.has(name) || tokens.has(name), `<${tag}> reads ${name} in its source and does not declare it`).toBe(true);
      // A token is read by name, or by a name a template builds: `--wm-recorder-${role}`, `--wm-${component}-surface-border`.
      const prefixes = [...text.matchAll(/(--wm-[a-z0-9-]*)\$\{/g)].map((match) => match[1]!).filter((prefix) => prefix.length > 5);
      const suffixes = [...text.matchAll(/--wm-\$\{[^}]+\}(-[a-z0-9-]+)/g)].map((match) => match[1]!);
      for (const token of item.tokens) {
        const read = text.includes(token.name) || prefixes.some((prefix) => token.name.startsWith(prefix)) || suffixes.some((suffix) => token.name.endsWith(suffix));
        expect(read, `<${tag}> declares ${token.name}, which its source does not read`).toBe(true);
      }
      for (const part of item.parts) {
        const role = part.name.startsWith(`${tag}-`) ? part.name.slice(tag.length + 1) : part.name;
        const named = text.includes(part.name) || (text.includes(`${tag}-\${`) && new RegExp(`['"\`]${role}['"\`]`).test(text)) || text.includes(`\${this.localName}-${role}`)
          // A part a shared frame names after the tag it is given (the UI Kit's display frame, DEC-168).
          || new RegExp(`\\$\\{(?:options\\.)?tag\\}-${role}\\b`).test(text);
        expect(named, `<${tag}> declares ${part.name}, which its source does not name`).toBe(true);
      }
    },
  };
}
