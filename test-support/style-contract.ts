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
    at = css.indexOf(`var(${name}`, end);
  }
  return best;
}

/** The properties an element's inline style declares, custom properties included. */
export function declaredInline(element: Element): string[] {
  const style = (element as Element & {style?: CSSStyleDeclaration}).style;
  if (!style) return [];
  return Array.from({length: style.length}, (_, index) => style.item(index));
}
