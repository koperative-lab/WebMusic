// Reading a stylesheet the way a style contract describes it (DEC-101): which
// public `--wm-` tokens it reads through `var()`, and the chain one of them
// falls back through. Private `--wui-` properties are a presenter's own
// plumbing and are left out of a chain, as they are left out of a contract.

const PUBLIC = /^--wm-[a-z0-9-]+$/;

/** The index of the parenthesis that closes the one before `from`, or -1. */
function closing(css: string, from: number): number {
  let depth = 1;
  for (let index = from; index < css.length; index += 1) {
    if (css[index] === '(') depth += 1;
    else if (css[index] === ')' && (depth -= 1) === 0) return index;
  }
  return -1;
}

/** The first comma of `text` outside any parentheses, or -1. */
function topComma(text: string): number {
  let depth = 0;
  for (let index = 0; index < text.length; index += 1) {
    if (text[index] === '(') depth += 1;
    else if (text[index] === ')') depth -= 1;
    else if (text[index] === ',' && depth === 0) return index;
  }
  return -1;
}

/** Every public token `css` reads through `var()`. A custom property it only sets is not one. */
export function tokensRead(css: string): Set<string> {
  const names = new Set<string>();
  for (const [, name] of css.matchAll(/var\(\s*(--[a-z0-9-]+)/g)) if (PUBLIC.test(name!)) names.add(name!);
  return names;
}

export interface TokenChain {
  /** The public tokens tried after the first, in order. */
  readonly via: readonly string[];
  /** The literal after them; empty when the chain ends in a token. */
  readonly fallback: string;
}

function chainOf(inner: string): {tokens: string[]; fallback: string} {
  const comma = topComma(inner);
  if (comma < 0) return {tokens: [inner.trim()], fallback: ''};
  const name = inner.slice(0, comma).trim();
  const rest = inner.slice(comma + 1).trim();
  // `var(--a, var(--b, x))` is one chain; `var(--a, 1px solid var(--b))` ends in a literal.
  if (rest.startsWith('var(') && closing(rest, 4) === rest.length - 1) {
    const next = chainOf(rest.slice(4, -1));
    return {tokens: [name, ...next.tokens], fallback: next.fallback};
  }
  return {tokens: [name], fallback: rest};
}

/**
 * The longest chain in `css` that starts at `name`: the tokens it falls back
 * through and the literal after them. Undefined when `css` never reads it.
 */
export function readTokenChain(css: string, name: string): TokenChain | undefined {
  let best: TokenChain | undefined;
  let at = css.indexOf(`var(${name}`);
  while (at >= 0) {
    const after = css[at + 4 + name.length];
    const end = closing(css, at + 4);
    if (end < 0) break;
    if (after === ',' || after === ')' || after === ' ') {
      const {tokens, fallback} = chainOf(css.slice(at + 4, end));
      const via = tokens.slice(1).filter((token) => PUBLIC.test(token));
      if (!best || via.length > best.via.length) best = {via, fallback};
    }
    // From just after this one, not after its end: a chain nested in another token's fallback is still a read.
    at = css.indexOf(`var(${name}`, at + 1);
  }
  return best;
}

/** The properties an element's inline style declares, custom properties included. */
export function declaredInline(element: Element): string[] {
  const style = (element as Element & {style?: CSSStyleDeclaration}).style;
  if (!style) return [];
  return Array.from({length: style.length}, (_, index) => style.item(index));
}

const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** `selector` as a zero-specificity stylesheet writes it: inside `:where()`, its pseudo-elements after. */
export function flat(selector: string): string {
  const at = selector.search(/::|:(?:before|after)\b/);
  const head = at < 0 ? selector : selector.slice(0, at);
  return head.startsWith(':where(') ? selector : `:where(${head})${at < 0 ? '' : selector.slice(at)}`;
}

/** The bodies of the rules of `css` that name `selector`, as written or inside `:where()`. */
export function ruleBodies(css: string, selector: string): string[] {
  const named = [...new Set([selector, flat(selector)])].map(escapeRegExp).join('|');
  return [...css.matchAll(new RegExp(`(?:^|[\\s,{}(])(?:${named})\\)?\\s*(?:,[^{}]*)?\\{([^}]*)\\}`, 'g'))].map((match) => match[1] ?? '');
}

/**
 * What the author stylesheets and the inline style of `element` declare for
 * `property`: the last matching rule, which is the cascade's answer when
 * every rule has zero specificity. jsdom ranks its own default stylesheet by
 * specificity against them, so its computed `display` is not that answer.
 * With `forcedColors` the rules for the system's forced colours count too.
 */
export function authored(element: Element, property: string, {forcedColors = false} = {}): string {
  const elsewhere = forcedColors ? /prefers-reduced-motion|@container/ : /prefers-reduced-motion|forced-colors|@container/;
  const inline = (element as HTMLElement).style?.getPropertyValue(property);
  if (inline) return inline;
  let value = '';
  const root = element.getRootNode() as Document | ShadowRoot;
  const visit = (rules: CSSRuleList): void => {
    for (const rule of rules) {
      const nested = (rule as CSSMediaRule).cssRules;
      const selector = (rule as CSSStyleRule).selectorText;
      if (selector === undefined) { if (nested && !elsewhere.test(rule.cssText.slice(0, 80))) visit(nested); continue; }
      let matches = false;
      try { matches = element.matches(selector); } catch { /* a selector jsdom cannot read matches nothing */ }
      const declared = (rule as CSSStyleRule).style.getPropertyValue(property);
      if (matches && declared) value = declared;
    }
  };
  // jsdom lists the sheets of a document, and not those of a shadow root.
  for (const sheet of root.styleSheets ?? [...root.querySelectorAll('style')].flatMap((style) => style.sheet ?? [])) visit(sheet.cssRules);
  return value;
}

/**
 * The value `property` has on `element`, its own or an inherited one such as
 * `color`, with each `var()` in it read from the nearest element that sets it.
 * jsdom computes no such value. A custom property that names itself, in a
 * fallback too, has none: some browsers read it so even where the fallback is
 * not needed, and what holds here holds in all.
 */
export function resolvedStyle(element: Element, property: string): string | undefined {
  const above = (at: Element): Element | null => at.parentElement ?? (at.getRootNode() as Partial<ShadowRoot>).host ?? null;
  const reading: {at: Element; name: string; needsItself: boolean}[] = [];
  const valueOf = (from: Element, name: string): string | undefined => {
    let at: Element | null = from;
    while (at && !authored(at, name)) at = above(at);
    if (!at) return undefined;
    const open = reading.findIndex((each) => each.at === at && each.name === name);
    if (open >= 0) { for (const each of reading.slice(open)) each.needsItself = true; return undefined; }
    const own = {at, name, needsItself: false};
    reading.push(own);
    const value = filled(authored(at, name), at);
    reading.pop();
    return own.needsItself ? undefined : value;
  };
  const filled = (text: string, at: Element): string | undefined => {
    const start = text.indexOf('var('), end = closing(text, start + 4);
    if (start < 0 || end < 0) return text;
    const inner = text.slice(start + 4, end), comma = topComma(inner);
    const named = valueOf(at, (comma < 0 ? inner : inner.slice(0, comma)).trim());
    const fallback = comma < 0 ? undefined : filled(inner.slice(comma + 1), at);
    const rest = filled(text.slice(end + 1), at);
    const value = named ?? fallback;
    return value === undefined || rest === undefined ? undefined : text.slice(0, start) + value + rest;
  };
  return valueOf(element, property)?.trim();
}

const DYNAMIC = /:(?:hover|focus-visible|focus-within|focus|active|disabled|enabled|checked|indeterminate|placeholder-shown)(?![\w-])/g;

/**
 * `selector` as it matches at rest: no pseudo-elements, and its dynamic
 * pseudo-classes taken as met. What that leaves empty is any element. The
 * spaces round a combinator go first: `.a > span` has nothing empty in it.
 */
function atRest(selector: string): string {
  return selector
    .replace(/::[\w-]+(?:\([^()]*\))?/g, '')
    .replace(DYNAMIC, '')
    .replace(/:(?:where|is|not)\(\s*\)/g, '')
    .replace(/\s*([>+~,])\s*/g, '$1')
    .replace(/(^|[\s>+~,(])(?=[\s>+~,)]|$)/g, '$1*');
}

/**
 * For each public token a rule of `css` reads, the first of `nodes` that the
 * rule selects: the node whose part reads it. A token only rules for other
 * presenters read (one stylesheet often serves several) has no reader here.
 */
export function tokenReaders(css: string, nodes: readonly Element[], host?: Element): Map<string, Element> {
  const document = (nodes[0] ?? host)?.ownerDocument;
  if (!document) return new Map();
  const style = document.createElement('style');
  style.textContent = css;
  document.head.append(style);
  const readers = new Map<string, Element>();
  const visit = (rules: CSSRuleList): void => {
    for (const rule of rules) {
      const selector = (rule as CSSStyleRule).selectorText;
      const nested = (rule as CSSMediaRule).cssRules;
      if (selector === undefined) { if (nested) visit(nested); continue; }
      const read = tokensRead((rule as CSSStyleRule).style.cssText);
      if (!read.size) continue;
      // A rule for the shadow host is read by the Element itself, which no selector inside its root matches.
      let hit: Element | undefined = host && /:host\b/.test(selector) ? host : undefined;
      for (const each of selector.split(/,(?![^()]*\))/)) {
        try { hit ??= nodes.find((node) => node.matches(atRest(each.trim()))); } catch { /* a selector jsdom cannot read selects nothing */ }
      }
      if (hit) for (const name of read) if (!readers.has(name)) readers.set(name, hit);
    }
  };
  visit(style.sheet!.cssRules);
  style.remove();
  return readers;
}

/** One selector of a rule, the nodes it selects, and whether the rule holds under a condition only: a narrow container, reduced motion. */
interface MetRule {readonly selector: string; readonly style: CSSStyleDeclaration; readonly on: readonly Element[]; readonly conditional: boolean}

/** The selectors of each stylesheet with their declarations, read once: a contract is asked about one node after another. */
const READ = new Map<string, readonly (Omit<MetRule, 'on'> & {readonly resting: string})[]>();

function selectorsOf(css: string, document: Document): NonNullable<ReturnType<typeof READ.get>> {
  const read = READ.get(css);
  if (read) return read;
  const sheet = document.createElement('style');
  sheet.textContent = css;
  document.head.append(sheet);
  const found: (Omit<MetRule, 'on'> & {readonly resting: string})[] = [];
  const visit = (rules: CSSRuleList, conditional: boolean): void => {
    for (const rule of rules) {
      const {selectorText, style} = rule as CSSStyleRule;
      const nested = (rule as CSSMediaRule).cssRules;
      if (selectorText === undefined) { if (nested && !/forced-colors/.test(rule.cssText.slice(0, 40))) visit(nested, true); continue; }
      for (const each of selectorText.split(/,(?![^()]*\))/)) found.push({selector: each.trim(), resting: atRest(each.trim()), style, conditional});
    }
  };
  visit(sheet.sheet!.cssRules, false);
  sheet.remove();
  READ.set(css, found);
  return found;
}

/**
 * Each selector of `css` that selects one of `nodes`, its dynamic
 * pseudo-classes taken as met. The kit's rules all weigh the same, so of two
 * that set one property the later one is the cascade's answer.
 */
function rulesFor(css: string, nodes: readonly Element[]): MetRule[] {
  if (!nodes.length) return [];
  // One walk of each tree finds all of its nodes a selector selects; asking them one by one takes many times as long.
  const given = new Set(nodes);
  const tops = nodes.filter((node) => !given.has(node.parentElement!));
  const selected = (selector: string): Element[] => {
    if (nodes.length === 1) return nodes[0]!.matches(selector) ? [nodes[0]!] : [];
    const found = new Set(tops.flatMap((top) => [...(top.matches(selector) ? [top] : []), ...top.querySelectorAll(selector)]));
    return nodes.filter((node) => found.has(node));
  };
  return selectorsOf(css, nodes[0]!.ownerDocument).flatMap(({resting, ...rule}) => {
    let on: Element[] = [];
    try { on = selected(resting); } catch { /* one jsdom cannot read selects nothing */ }
    return on.length ? [{...rule, on}] : [];
  });
}

/** What `css` outlines `node` with while the focus is on it or in it, or gives another `property` then, as written; empty when that is left to the browser. */
export function focusOutline(css: string, node: Element, property = 'outline'): string {
  return rulesFor(css, [node]).filter(({selector, conditional}) => !conditional && /:focus/.test(selector))
    .map(({style}) => style.getPropertyValue(property)).filter(Boolean).at(-1) ?? '';
}

/**
 * What hides the outline of a focused `node`: a clip, which cuts the outline
 * with the box; a canvas in it, which WebKit paints over the outline unless it
 * lies under the node; a line of ink of its own, on which an outline of ink
 * only looks like a thicker line; or, on a face its state or part fills with
 * ink, an outline of ink or one of another colour at its very edge, where it
 * reads as the ground round a smaller face. Empty when it is seen.
 */
export function focusLost(css: string, node: Element): string {
  const rules = rulesFor(css, [node]).filter(({selector, conditional}) => !conditional && !/::|:(?:hover|active|disabled)/.test(selector));
  const last = (property: string): string => rules.map(({style}) => style.getPropertyValue(property)).filter(Boolean).at(-1) ?? '';
  const ink = (value: string): boolean => /var\(--wm-foreground[,)]/.test(value);
  const outline = last('outline'), offset = Number.parseFloat(last('outline-offset'));
  if (!/^(?:none)?$/.test(last('clip-path'))) return 'clipped';
  const under = (canvas: Element): boolean => last('isolation') === 'isolate' && rulesFor(css, [canvas]).some(({style}) => Number(style.getPropertyValue('z-index')) < 0);
  if (offset < 0 && ![...node.querySelectorAll(':scope > canvas')].every(under)) return 'under a canvas';
  if (offset < 0 && offset > -4 && ink(last('border')) && !ink(last('background'))) return 'on its own line';
  if (!(offset < 0) || !ink(last('background'))) return '';
  if (ink(/currentColor/i.test(outline) ? last('color') : outline)) return 'ink on ink';
  return offset > -4 ? 'at the edge' : '';
}

/** What `css` or the inline style gives `node` while the focus is on it, or on what holds it: the last matching rule, a custom property set inline put in. */
function whileFocused(css: string, node: Element, property: string): string {
  const inline = (node as HTMLElement).style;
  const value = inline?.getPropertyValue(property) || rulesFor(css, [node]).filter(({selector, conditional}) => !conditional && !/::|:(?:hover|active|disabled)/.test(selector))
    .map(({style}) => style.getPropertyValue(property)).filter(Boolean).at(-1) || '';
  return value.replace(/var\((--[\w-]+)(?:,\s*([^()]*))?\)/g, (read, name: string, fallback?: string) => inline?.getPropertyValue(name) || (fallback ?? read));
}

/** Each of `nodes` that `css` or its inline style lets scroll: some browsers make a stop of the keyboard of whatever does. */
export function scrollers(css: string, nodes: readonly Element[]): Element[] {
  const some = new Set(rulesFor(css, nodes).flatMap(({style, on}) => /overflow/.test(style.cssText) ? on : []));
  return nodes.filter((node) => (some.has(node) || /overflow/.test(node.getAttribute('style') ?? ''))
    && ['overflow', 'overflow-x', 'overflow-y'].some((property) => /^(?:auto|scroll)\b/.test(whileFocused(css, node, property))));
}

/** What gives a box a level of its own: it is painted after everything in the flow, and after the outline of what holds it. */
const RAISING: Readonly<Record<string, RegExp>> = {position: /^(?!static)./, opacity: /^(?!1$)./, transform: /^(?!none)./, filter: /^(?!none)./, isolation: /^isolate/, contain: /paint|layout|strict|content/};

/**
 * What `node` holds that is painted over an outline inside its edge while the
 * focus is on it: whatever has a level of its own, unless it lies below the
 * others in a stacking context of the node's own, with everything in it.
 */
export function overOutline(css: string, node: Element): Element[] {
  const own = (element: Element, property: string): string => whileFocused(css, element, property);
  if (!(Number.parseFloat(own(node, 'outline-offset')) < 0)) return [];
  const lowered = (child: Element): boolean => own(node, 'isolation') === 'isolate' && Number(own(child, 'z-index')) < 0
    && (/^(?!static)./.test(own(child, 'position')) || /flex|grid/.test(own(node, 'display')));
  // An SVG is painted in one place, whatever its shapes do among themselves.
  const visit = (parent: Element): Element[] => [...parent.children].flatMap((child) => child.localName === 'style' || (parent === node && lowered(child)) ? []
    : Object.entries(RAISING).some(([property, raises]) => raises.test(own(child, property))) ? own(child, 'width') === '1px' ? [] : [child]
      : child.localName === 'svg' ? [] : visit(child));
  return visit(node);
}

/**
 * The public tokens something is drawn with: those a property of one of
 * `nodes` ends up with, from `css` or inline, straight or through the custom
 * properties the same rendering sets. A token whose property a later rule or an
 * inline style takes over is not one, nor is one that only gives a value to a
 * custom property nothing reads, however often it is written.
 */
export function tokensDrawn(css: string, nodes: readonly Element[]): Set<string> {
  const drawn = new Set<string>();
  const set = new Map<string, Set<string>>();
  const names = (value: string): string[] => [...value.matchAll(/var\(\s*(--[a-z0-9-]+)/g)].map((match) => match[1]!);
  const declarations = (body: string): [string, string][] => [...body.matchAll(/(?:^|[;{\s])(-{0,2}[a-z][\w-]*)\s*:\s*([^;{}]+)/g)].map((match) => [match[1]!, match[2]!]);
  const read = ([property, value]: [string, string]): void => {
    if (!property.startsWith('--')) names(value).forEach((name) => drawn.add(name));
    else set.set(property, new Set([...(set.get(property) ?? []), ...names(value)]));
  };
  const last = new Map(nodes.map((node) => [node, new Map<string, string>()]));
  for (const {selector, style, on, conditional} of rulesFor(css, nodes)) {
    const found = declarations(style.cssText);
    // A pseudo-element is drawn beside its node; a passing state and a condition take its place for a while only.
    if (conditional || selector.includes('::') || selector.search(DYNAMIC) >= 0) found.forEach(read);
    else for (const node of on) for (const [property, value] of found) last.get(node)!.set(property, value);
  }
  for (const [node, given] of last) {
    for (const {name, value} of node.attributes) {
      if (name === 'style') declarations(value).forEach(([property, own]) => given.set(property, own));
      else names(value).forEach((each) => drawn.add(each));
    }
    [...given].forEach(read);
  }
  for (const name of drawn) for (const next of set.get(name) ?? []) drawn.add(next);
  return new Set([...drawn].filter((name) => PUBLIC.test(name)));
}

/**
 * Every divider that cannot be seen: a rule drawing `border-inline-start` on a
 * class whose own rules set the colour it reads to `transparent`. A strip's
 * place turns its object's frame off by setting `--wm-control-border`
 * transparent, and a divider on that place reading the same token vanished
 * with it. Answers `class reads token` for each, so an empty list is the pass.
 */
export function hiddenDividers(css: string): string[] {
  const rules = [...css.matchAll(/:where\(([^{}]*)\)\s*\{([^{}]*)\}/g)].map(([, selectors, body]) => ({
    classes: selectors!.split(',').map((selector) => selector.trim()),
    body: body!,
  }));
  const transparent = new Map<string, Set<string>>();
  for (const {classes, body} of rules) {
    for (const [, token] of body.matchAll(/(--[\w-]+)\s*:\s*transparent\b/g)) {
      for (const name of classes) transparent.set(name, new Set([...(transparent.get(name) ?? []), token!]));
    }
  }
  const hidden: string[] = [];
  for (const {classes, body} of rules) {
    const border = /border-inline-start\s*:\s*([^;}]+)/.exec(body)?.[1];
    if (!border) continue;
    // The colour a divider takes is the first token its value reads after the width.
    const colour = [...border.matchAll(/var\((--[\w-]+)/g)].map(([, token]) => token!).find((token) => token !== '--wm-line-width');
    if (!colour) continue;
    for (const name of classes) if (transparent.get(name)?.has(colour)) hidden.push(`${name} reads ${colour}`);
  }
  return hidden;
}

/**
 * Every custom property a rule gives the value of another one that the same
 * rule sets: `--a:var(--b);--b:…` reads the new `--b`, not the one inherited.
 * A toggle that took the ink for its face and, in the same rule, handed its
 * glyph the colour on ink drew both alike, and its glyph was gone while it was
 * on. Answers `selector: --a reads --b` for each, so an empty list is the pass.
 */
export function readsItsOwnSetting(css: string): string[] {
  const found: string[] = [];
  for (const [, selector, body] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const declarations = [...body!.matchAll(/(--[\w-]+)\s*:\s*([^;]+)/g)].map(([, name, value]) => ({name: name!, value: value!}));
    const set = new Set(declarations.map(({name}) => name));
    for (const {name, value} of declarations) {
      const first = /^var\((--[\w-]+)/.exec(value.trim())?.[1];
      if (first && first !== name && set.has(first)) found.push(`${selector!.trim()}: ${name} reads ${first}`);
    }
  }
  return found;
}

/**
 * Every custom property a rule of `css` sets from itself, in a fallback too.
 * It has no value, and what reads it falls back past the one the rule meant to
 * hand on: a row meant to take a playlist's own colour took the kit's. Read
 * the value under another name on the element around it, and hand that on.
 * Answers `selector: --a` for each, so an empty list is the pass.
 */
export function readsItself(css: string): string[] {
  return [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].flatMap(([, selector, body]) =>
    [...body!.matchAll(/(--[\w-]+)\s*:\s*([^;]+)/g)]
      .filter(([, name, value]) => new RegExp(`var\\(\\s*${name}\\s*[,)]`).test(value!))
      .map(([, name]) => `${selector!.trim()}: ${name}`));
}
