// A page's style sheet, read as a browser reads it (DEC-155, CSS Syntax): where
// its strings and comments end, which bracket closes which, and which
// statement stands in which block. The check of a sheet and what is written of
// it come from this one reading, so they cannot differ, and a sheet whose
// brackets do not pair is not read at all: what one leaves open would swallow
// the end of the rule the sheet is nested in, and all that follows it.
//
// `strayRule` is the second lock: it looks at the rules a browser made of what
// was written. No DOM of its own, no audio.

/** One statement of a sheet or of a block: an at-rule, a rule or a declaration. */
export interface CssStatement {
  /** An at-rule's name in lower case; undefined for a rule and a declaration. */
  readonly at?: string;
  /** What stands before its block, or before its end: each comment is a space, each string is empty, and an at-rule's name is left out. */
  readonly head: string;
  /** Where it begins in the text, where its block opens, and where it ends, its `}` or `;` included. */
  readonly from: number;
  readonly open?: number;
  readonly to: number;
  /** What its block holds; undefined when it has none. */
  readonly block?: readonly CssStatement[];
  /** Whether a `;` ends it; a rule needs none, and the last declaration of a block may leave it out. */
  readonly ended: boolean;
}

/** A sheet as it was read: its text as a browser takes it, its statements, and what is wrong with it when it does not read. */
export interface CssSheet { readonly text: string; readonly statements: readonly CssStatement[]; readonly problem?: string }

/** How deep a sheet nests its blocks: more than any page writes, and less than a reader that calls itself can take. */
const DEPTH = 32;
const NAME = /[\w\-\u0080-\uffff]+/y;
/** What CSS counts as a space once line breaks are one character; a no-break space is a letter there, and stands in names. */
const isBlank = (character: string | undefined) => character === ' ' || character === '\t' || character === '\n';

/** Text without the CSS spaces round it. */
export function trimCss(text: string): string {
  let from = 0, to = text.length;
  while (from < to && isBlank(text[from])) from++;
  while (to > from && isBlank(text[to - 1])) to--;
  return text.slice(from, to);
}

/**
 * Read `source`: a sheet, or a declaration's value. Backslashes are its
 * caller's to refuse: an escape may end nothing, and this reader knows none.
 */
export function readCss(source: string): CssSheet {
  // What a browser does before it reads: every line break is one character, and what is no character is U+FFFD.
  const text = source.replace(/\r\n?|\f/g, '\n').replace(/\0|[\ud800-\udfff]/gu, '\ufffd');
  let index = 0, problem: string | undefined;
  const stop = (reason: string): readonly CssStatement[] => { problem ??= reason; index = text.length; return []; };
  /** The statements from here to the `}` that closes them, or to the end of the sheet. */
  const read = (depth: number): readonly CssStatement[] => {
    const statements: CssStatement[] = [];
    const brackets: string[] = [];
    let at: string | undefined, head = '', begun = false, from = index;
    const end = (ended: boolean, open?: number, block?: readonly CssStatement[]) => {
      if (begun || block) statements.push({...(at !== undefined ? {at} : {}), head, from, to: index, ended, ...(block ? {open, block} : {})});
      at = undefined; head = ''; begun = false;
    };
    const unclosed = () => stop(`A ${brackets[brackets.length - 1] === ')' ? '(' : '['} in the style sheet is not closed.`);
    while (index < text.length) {
      const character = text[index]!;
      if (character === '/' && text[index + 1] === '*') {
        const close = text.indexOf('*/', index + 2);
        if (close < 0) return stop('A comment in the style sheet does not end.');
        index = close + 2;
        head += ' ';
        continue;
      }
      if (!begun) { from = index; begun = !isBlank(character) && !'{};'.includes(character); }
      if (character === '"' || character === "'") {
        // A line break ends a string as well, and what follows is read as rules again: such a string is refused.
        let close = index + 1;
        while (close < text.length && text[close] !== character && text[close] !== '\n') close++;
        if (text[close] !== character) return stop('A string in the style sheet does not end on its line.');
        index = close + 1;
        head += '""';
        continue;
      }
      if (character === '&') return stop('A style sheet holds no & nesting selector: it stands for the app itself, and a rule could leave the app through it.');
      if (character === '@') {
        NAME.lastIndex = index + 1;
        const name = NAME.exec(text)?.[0].toLowerCase();
        if (name === undefined) return stop('An @ in the style sheet names no rule.');
        if (index !== from) return stop(`@${name} in the style sheet begins a statement of its own: end what stands before it with a ;.`);
        at = name;
        index = NAME.lastIndex;
        continue;
      }
      if (character === '{') {
        if (brackets.length) return unclosed();
        if (depth === DEPTH) return stop('The style sheet nests its rules too deep.');
        const open = index++;
        const block = read(depth + 1);
        if (problem) return [];
        end(false, open, block);
        continue;
      }
      if (character === '}') {
        if (brackets.length) return unclosed();
        if (!depth) return stop('A } in the style sheet closes nothing.');
        end(false);
        index++;
        return statements;
      }
      index++;
      if (character === ';' && !brackets.length) { end(true); continue; }
      if (character === '(' || character === '[') brackets.push(character === '(' ? ')' : ']');
      else if ((character === ')' || character === ']') && brackets.pop() !== character) return stop(`A ${character} in the style sheet closes nothing.`);
      head += character;
    }
    if (problem) return [];
    if (brackets.length) return unclosed();
    if (depth) return stop('A { in the style sheet is not closed.');
    end(false);
    return statements;
  };
  const statements = read(0);
  return {text, statements: problem ? [] : statements, ...(problem ? {problem} : {})};
}

/** The selectors of a list, parted at the commas that stand outside brackets. */
export function selectorsOf(list: string): readonly string[] {
  const selectors: string[] = [];
  let depth = 0, from = 0;
  for (let index = 0; index < list.length; index++) {
    const character = list[index]!;
    if (character === '(' || character === '[') depth++;
    else if (character === ')' || character === ']') depth--;
    else if (character === ',' && depth === 0) { selectors.push(list.slice(from, index)); from = index + 1; }
  }
  selectors.push(list.slice(from));
  return selectors.map(trimCss);
}

/** The pseudo-elements whose names may take one colon. */
const OLDER = /(?:before|after|first-line|first-letter)(?![\w\-\u0080-\uffff])/iy;
/**
 * Whether a selector fails halfway: two combinators in a row, or anything but
 * a state after a pseudo-element. Browsers pass over its rule, but WebKit
 * reads on from there, as from the rule round it: `.a + ~ p` as `& ~ p`,
 * `::before p + b` as `& + b`, which are the app's siblings. What stands in
 * brackets is read apart, and a comment may stand before any name.
 */
export function isHalfRead(selector: string): boolean {
  // One pass: a sheet may be one selector of thousands of names, and is read again as it is written.
  let depth = 0, combined = false, element = false, ended = false;
  for (let index = 0; index < selector.length; index++) {
    const character = selector[index]!;
    if (character === '(' || character === '[') {
      if (!depth++ && ended) return true;
      combined = false;
    } else if (character === ')' || character === ']') depth--;
    else if (depth) continue;
    else if (isBlank(character) || '>+~'.includes(character)) {
      if (!isBlank(character)) { if (combined) return true; combined = true; }
      ended ||= element;
    } else {
      if (ended) return true;
      combined = false;
      if (character !== ':' || element) continue;
      let next = index + 1;
      while (isBlank(selector[next])) next++;
      OLDER.lastIndex = next;
      if (selector[next] === ':') { do next++; while (isBlank(selector[next])); } else if (!OLDER.test(selector)) continue;
      element = true;
      index = next - 1;
    }
  }
  return false;
}

/**
 * Properties whose effect no root keeps inside its app, each with why. An
 * anchor's name is the document's too, and is not among them: the app's root
 * keeps it, by `anchor-scope`.
 */
const LEAVING: readonly (readonly [RegExp, string])[] = [
  [/^view-transition-/, 'its names are the whole document\'s, and a name that is there twice, or is root, stops the transitions of the page that holds the app'],
  [/^(?:(?:scroll|view)-timeline|(?:timeline|event)-trigger)(?:-name)?$/, 'its name is the whole document\'s, and may be one the page that holds the app uses: an animation follows scroll() or view() without a name'],
  [/^scroll-initial-target$/, 'it scrolls the page that holds the app'],
  [/^page$/, 'its names are the whole document\'s, and in print the page that holds the app would break round the app'],
  [/^(?:-webkit-)?app-region$/, 'it says where the window that holds the app is dragged by'],
];
/** What puts a property back to its start, where none of them does anything. */
const RESET = /^(?:initial|unset|revert|revert-layer)(?:\s*!\s*important)?$/i;
/** Why a page's style sheet cannot set a property to a value; undefined for what it can. */
export const leavesApp = (property: string, value: string): string | undefined => property !== 'all' ? LEAVING.find(([names]) => names.test(property))?.[1]
  : RESET.test(value) ? undefined : 'but for initial, unset, revert and revert-layer it takes over what the page that holds the app gave the app\'s root, its names included';
/**
 * The one pseudo-element no root keeps inside its app: a browser draws a
 * scroll marker beside the box that scrolls round its element, among that
 * box's own, and that box may stand outside the app. A comment may stand
 * between the colons and the name.
 */
export const SCROLL_MARKER = /:\s*:\s*scroll-marker(?![\w\-\u0080-\uffff])/i;

/** What this module looks at in a rule a browser read; a rule of another kind has none of it. */
interface ReadRule { readonly selectorText?: string; readonly style?: ArrayLike<string> & {getPropertyValue?(name: string): string}; readonly cssRules?: ArrayLike<object> }
/** A rule's kind by the name every engine gives it, whichever window it comes from. */
const kindOf = (rule: object) => Object.prototype.toString.call(rule).slice(8, -1);
const CONDITIONS = ['CSSMediaRule', 'CSSSupportsRule', 'CSSContainerRule'];
/** One node of the page, as the rules for a narrow page name it after the app's root. */
const NODE = /^ \[data-node="[\w-]+"\]$/;
/**
 * Whether every selector of a nested rule names what is inside the app, as
 * engines write one: from `&`, which stands for the rule round it, or without
 * it. Straight inside the app's own rule that is the app, whose siblings it
 * cannot name; deeper it is a node, whose siblings are the app's too.
 */
const staysInside = (list: string, deep: boolean) => selectorsOf(list.replace(/\\[^]/g, '').replace(/"[^"]*"|'[^']*'/g, '""'))
  .every(selector => (deep ? /^&?[^&]*$/ : /^(?:& )?[ \t\n]*(?![+~& \t\n]|\|\|)[^&]+$/).test(selector) && !SCROLL_MARKER.test(selector));

/**
 * The first property these rules set, however deep, that an app does not keep
 * to itself. One put back to its start is none: for `all: unset` some engines
 * list every property there is.
 */
const strayProperty = (rules: ArrayLike<object>): string | undefined => {
  for (const {style, cssRules = []} of Array.from(rules) as ReadRule[]) {
    const name = Array.from(style ?? []).find(property => {
      const value = style?.getPropertyValue?.(property) ?? '';
      return !RESET.test(value) && leavesApp(property, value) !== undefined;
    }) ?? strayProperty(cssRules);
    if (name !== undefined) return name;
  }
  return undefined;
};

/**
 * What stands in a browser's own reading of an app's rules and leaves the
 * app, as the browser names it; undefined when nothing does. At the top stand
 * the one rule for `root`, which gives the app itself no style, the rules for
 * its nodes on a narrow page, keyframes and font faces, and the conditions
 * round them.
 */
export function strayRule(rules: ArrayLike<object>, root: string): string | undefined {
  let own = 0;
  /** `depth` counts the style rules round the list: 0 at the top, 1 in the app's own rule. */
  const look = (list: ArrayLike<object>, depth: number): string | undefined => {
    for (const rule of Array.from(list)) {
      const kind = kindOf(rule), {selectorText: selector = '', style, cssRules = []} = rule as ReadRule;
      let stray: string | undefined;
      if (CONDITIONS.includes(kind)) stray = look(cssRules, depth);
      else if (kind === 'CSSStyleRule' && !depth && selector === root) stray = own++ || style?.length ? selector : look(cssRules, 1);
      else if (kind === 'CSSStyleRule') stray = (depth ? staysInside(selector, depth > 1) : selector.startsWith(root) && NODE.test(selector.slice(root.length))) ? look(cssRules, depth + 1) : selector;
      else if (depth ? kind !== 'CSSNestedDeclarations' || depth === 1 : kind !== 'CSSKeyframesRule' && kind !== 'CSSFontFaceRule') stray = kind;
      if (stray !== undefined) return stray;
    }
    return undefined;
  };
  return look(rules, 0) ?? strayProperty(rules);
}
