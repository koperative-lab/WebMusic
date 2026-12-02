/**
 * One way to create a presenter's stylesheet node.
 *
 * Nineteen mounts built this node by hand and only eleven of them tagged it
 * `data-webmusic-ui`, so the marker that identifies kit-owned style — the one a
 * host page or a test uses to tell the kit's CSS from its own — was a coin
 * flip. This does exactly what those nineteen did, in one place, and always
 * stamps the marker.
 *
 * Deliberately unopinionated about placement: the node is returned, and the
 * caller appends it to its own host exactly as before. Moving light-DOM sheets
 * to `document.head` or de-duplicating them per document would change cascade
 * order and break mounts into a detached host, so it stays the default. A
 * host that mounts many of one presenter asks for {@link shareStyle} instead.
 */

/**
 * Build the stylesheet node for a presenter, or nothing when the caller opted
 * out with `stylesheet: false`.
 *
 * ```ts
 * const style = installStyle(document, 'stage', stageStyle, options.stylesheet);
 * if (style) host.append(style, root);
 * else host.append(root);
 * ```
 */
export function installStyle(document: Document, id: string, css: string): HTMLStyleElement;
export function installStyle(
  document: Document,
  id: string,
  css: string,
  enabled: boolean | undefined,
): HTMLStyleElement | undefined;
export function installStyle(
  document: Document,
  id: string,
  css: string,
  enabled?: boolean,
): HTMLStyleElement | undefined {
  if (enabled === false) return undefined;
  const style = document.createElement('style');
  style.dataset.webmusicUi = id;
  style.textContent = css;
  return style;
}

const shared = new WeakMap<Node, Map<string, HTMLStyleElement>>();

/**
 * Serve a presenter's stylesheet to `host` from the root it is in (DEC-094):
 * one node per stylesheet in the document's head or the shadow root, however
 * many mounts ask, in place of a copy beside each of them. The node carries
 * `data-webmusic-ui` and `data-webmusic-shared`, is appended once and left
 * there, as a page's own stylesheet is; a node a page removed is added again
 * by the next mount.
 *
 * Returns false, adding nothing, when `host` is in neither a document nor a
 * shadow root: the caller then installs its own node, as without sharing. A
 * host moved to another root afterwards must be mounted again there.
 */
export function shareStyle(host: Node, id: string, css: string): boolean {
  const root = host.getRootNode?.();
  const document = host.ownerDocument;
  if (!root || !document) return false;
  const into = root === document ? document.head : typeof (root as ShadowRoot).host === 'object' && (root as ShadowRoot).host ? root as ShadowRoot : undefined;
  if (!into) return false;
  const styles = shared.get(root) ?? new Map<string, HTMLStyleElement>();
  shared.set(root, styles);
  const existing = styles.get(id);
  if (existing?.isConnected && existing.getRootNode() === root && existing.textContent === css) return true;
  existing?.remove();
  const style = installStyle(document, id, css);
  style.dataset.webmusicShared = '';
  styles.set(id, style);
  into.append(style);
  return true;
}

/**
 * Write a rule's declarations straight onto a node.
 *
 * The other half of {@link installStyle}: a host that opts out of the
 * stylesheet still needs the box, and this paints it from the very same
 * records the sheet is generated from, so the two cannot drift. Custom
 * properties go through the same call — `setProperty` takes both.
 */
export function paint(
  node: {style: CSSStyleDeclaration},
  ...groups: ReadonlyArray<Readonly<Record<string, string>>>
): void {
  for (const group of groups) {
    for (const [property, value] of Object.entries(group)) {
      node.style.setProperty(property, value);
    }
  }
}

// ---------------------------------------------------------------------------
// Zero specificity (DEC-101)
// ---------------------------------------------------------------------------

type Specificity = readonly [number, number, number];

/** Statements of `css` at one nesting level: a prelude with its block, or one ended by `;`. */
function statements(css: string): {prelude: string; body: string | undefined}[] {
  const found: {prelude: string; body: string | undefined}[] = [];
  let start = 0;
  let round = 0;
  let square = 0;
  for (let index = 0; index < css.length; index += 1) {
    const char = css[index]!;
    if (char === '"' || char === "'") {
      for (index += 1; index < css.length && css[index] !== char; index += 1) if (css[index] === '\\') index += 1;
    } else if (char === '(') round += 1;
    else if (char === ')') round -= 1;
    else if (char === '[') square += 1;
    else if (char === ']') square -= 1;
    else if (round > 0 || square > 0) continue;
    else if (char === ';') {
      const prelude = css.slice(start, index).trim();
      if (prelude) found.push({prelude, body: undefined});
      start = index + 1;
    } else if (char === '{') {
      let depth = 1;
      let end = index + 1;
      for (; end < css.length && depth > 0; end += 1) {
        const inner = css[end]!;
        if (inner === '"' || inner === "'") {
          for (end += 1; end < css.length && css[end] !== inner; end += 1) if (css[end] === '\\') end += 1;
        } else if (inner === '{') depth += 1;
        else if (inner === '}') depth -= 1;
      }
      found.push({prelude: css.slice(start, index).trim(), body: css.slice(index + 1, end - 1)});
      index = end - 1;
      start = end;
    }
  }
  return found;
}

/** `text` split at the commas outside any bracket. */
function selectorList(text: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]!;
    if (char === '"' || char === "'") {
      for (index += 1; index < text.length && text[index] !== char; index += 1) if (text[index] === '\\') index += 1;
    } else if (char === '(' || char === '[') depth += 1;
    else if (char === ')' || char === ']') depth -= 1;
    else if (char === ',' && depth === 0) { parts.push(text.slice(start, index).trim()); start = index + 1; }
  }
  parts.push(text.slice(start).trim());
  return parts.filter(Boolean);
}

/** The index after the bracket that closes the one at `open`. */
function afterBracket(text: string, open: number): number {
  const close = text[open] === '(' ? ')' : ']';
  let depth = 0;
  for (let index = open; index < text.length; index += 1) {
    const char = text[index]!;
    if (char === '"' || char === "'") {
      for (index += 1; index < text.length && text[index] !== char; index += 1) if (text[index] === '\\') index += 1;
    } else if (char === text[open]) depth += 1;
    else if (char === close && (depth -= 1) === 0) return index + 1;
  }
  return text.length;
}

const IDENT = /[\w\\-]/;
const LEGACY_PSEUDO_ELEMENT = /^(?:before|after|first-line|first-letter)$/;
const MATCHES_ANY = /^(?:is|not|has|matches|-webkit-any|-moz-any)$/;

/** The specificity of one complex selector, as the cascade counts it, without its pseudo-elements. */
function specificityOf(selector: string): Specificity {
  let ids = 0;
  let classes = 0;
  let types = 0;
  const skipIdent = (from: number): number => { let at = from; while (at < selector.length && IDENT.test(selector[at]!)) at += selector[at] === '\\' ? 2 : 1; return at; };
  for (let index = 0; index < selector.length;) {
    const char = selector[index]!;
    if (char === '#') { ids += 1; index = skipIdent(index + 1); }
    else if (char === '.') { classes += 1; index = skipIdent(index + 1); }
    else if (char === '[') { classes += 1; index = afterBracket(selector, index); }
    else if (char === ':' && selector[index + 1] === ':') {
      // A pseudo-element counts the same for every rule that can reach it, so it orders nothing.
      index = skipIdent(index + 2);
      if (selector[index] === '(') index = afterBracket(selector, index);
    } else if (char === ':') {
      const end = skipIdent(index + 1);
      const name = selector.slice(index + 1, end);
      index = end;
      let inner: string | undefined;
      if (selector[index] === '(') { const close = afterBracket(selector, index); inner = selector.slice(index + 1, close - 1); index = close; }
      if (name === 'where') continue;
      if (inner !== undefined && MATCHES_ANY.test(name)) {
        const most = selectorList(inner).map(specificityOf).reduce<Specificity>((best, each) => compareSpecificity(each, best) > 0 ? each : best, [0, 0, 0]);
        ids += most[0]; classes += most[1]; types += most[2];
      } else if (!LEGACY_PSEUDO_ELEMENT.test(name)) classes += 1;
    } else if (/[a-zA-Z_\\-]/.test(char)) { types += 1; index = skipIdent(index); }
    else index += 1;
  }
  return [ids, classes, types];
}

function compareSpecificity(a: Specificity, b: Specificity): number {
  return a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
}

/** Where a selector's pseudo-elements begin, which `:where()` cannot hold; its length when it has none. */
function pseudoElementAt(selector: string): number {
  let depth = 0;
  for (let index = 0; index < selector.length; index += 1) {
    const char = selector[index]!;
    if (char === '"' || char === "'") {
      for (index += 1; index < selector.length && selector[index] !== char; index += 1) if (selector[index] === '\\') index += 1;
    } else if (char === '(' || char === '[') depth += 1;
    else if (char === ')' || char === ']') depth -= 1;
    else if (char === ':' && depth === 0) {
      if (selector[index + 1] === ':') return index;
      if (/^:(?:before|after|first-line|first-letter)(?![\w-])/.test(selector.slice(index))) return index;
    }
  }
  return selector.length;
}

/** One complex selector with everything but its pseudo-elements inside `:where()`. */
function flatSelector(selector: string): string {
  const at = pseudoElementAt(selector);
  const head = selector.slice(0, at).trim();
  const tail = selector.slice(at);
  if (!head) return selector;
  // Already nothing but `:where()`: its text is kept as written.
  if (compareSpecificity(specificityOf(head), [0, 0, 0]) === 0 && head.includes(':where(')) return selector;
  return `:where(${head})${tail}`;
}

/** A rule for the shadow host or what it slots: it keeps its text, and competes only with others of its kind. */
const UNFLATTENED = /:host\b|::slotted\b/;
const CONDITIONAL = /^@(?:media|supports|container|layer|scope|starting-style)\b/;

interface FlatRule {
  /** The conditional at-rules it sits in, outermost first. */
  readonly within: readonly string[];
  readonly selector: string;
  readonly body: string;
  readonly specificity: Specificity;
  /** The rule it was written in: a list is put back together only from one rule. */
  readonly source: number;
}

function collect(css: string, within: readonly string[], rules: FlatRule[], fixed: string[], count = {next: 0}): void {
  for (const {prelude, body} of statements(css)) {
    const source = (count.next += 1);
    if (body === undefined) fixed.push(`${prelude};`);
    else if (CONDITIONAL.test(prelude)) collect(body, [...within, prelude], rules, fixed, count);
    else if (prelude.startsWith('@') || UNFLATTENED.test(prelude)) fixed.push(`${within.map((each) => `${each} { `).join('')}${prelude} {${body}}${within.map(() => ' }').join('')}`);
    else for (const selector of selectorList(prelude)) rules.push({within, selector: flatSelector(selector), body, specificity: specificityOf(selector), source});
  }
}

/**
 * `css` with every rule at zero specificity (DEC-101, Visual design): each
 * selector goes inside `:where()`, with only its pseudo-elements left
 * outside, and the rules are put in the order the cascade gave them — lower
 * specificity first, source order within one — so the stylesheet resolves as
 * it did. What changes is everything outside it: any selector a page, a
 * theme rule or a composing presenter writes later now wins, whatever this
 * stylesheet's selector was. Keyframes, other descriptors and rules for the
 * shadow host keep their text and go first. Comments are dropped.
 */
export function zeroSpecificity(css: string): string {
  const rules: FlatRule[] = [];
  const fixed: string[] = [];
  collect(css.replace(/\/\*[\s\S]*?\*\//g, ''), [], rules, fixed);
  const ordered = rules.map((rule, order) => ({rule, order}))
    .sort((a, b) => compareSpecificity(a.rule.specificity, b.rule.specificity) || a.order - b.order)
    .map(({rule}) => rule);
  const text = [...fixed];
  for (let index = 0; index < ordered.length; index += 1) {
    const rule = ordered[index]!;
    const selectors = [rule.selector];
    // A list that was one rule stays one where the cascade left its selectors together. Two rules are never
    // joined: one selector a browser does not know drops the whole list, which is why they were written apart.
    while (index + 1 < ordered.length && ordered[index + 1]!.source === rule.source) {
      index += 1;
      selectors.push(ordered[index]!.selector);
    }
    text.push(`${rule.within.map((each) => `${each} { `).join('')}${selectors.join(', ')} {${rule.body}}${rule.within.map(() => ' }').join('')}`);
  }
  return `${text.join('\n')}\n`;
}
