// The names a project's fonts go by on a page (DEC-101). A document has one
// list of font faces: a face a project calls `Inter` would be drawn wherever
// the page that shows the project sets a text in `Inter`, its own web font's
// or the device's. So a theme's faces are added under names no page writes
// (`loadStyleFonts`), and what the project styles is drawn from a copy in
// which its styles say those names: this makes that copy.
//
// A style names a font in `font-family` and `font`, in a skin's text, and in
// a token that carries one: a token a style contract declares as a font, and
// one that any of these reads through `var()`. A value anywhere else is left
// as it is, whatever it says: a theme may hold a font called `Black` and
// paint in `black`.
//
// Pure: plain data in, plain data out.

import type {ModuleProject} from '@webmusic/kernel/module';
import {styleFonts} from './style-assets';

/** What becomes of one declaration's value. */
type Change = (property: string, value: string) => string;

/** What an unquoted name in a list of fonts is before it is a family: a generic one, or a keyword every property takes. */
const KEYWORD = /^(?:serif|sans-serif|monospace|cursive|fantasy|system-ui|math|emoji|fangsong|ui-serif|ui-sans-serif|ui-monospace|ui-rounded|inherit|initial|unset|revert|revert-layer|default)$/i;
/** A word before the family in `font`: a weight or a size in figures, a line height, or the slash between those two. */
const FIGURES = /^[-+]?[\d.]|\//;
/** A size in `font` that is a word; the family follows it. */
const SIZE = /^(?:xx-small|x-small|small|medium|large|x-large|xx-large|xxx-large|smaller|larger|math)$/i;

/**
 * `value` with each family that `to` has another name for under that name. A
 * family is whole: a string, or what stands between commas and brackets, in
 * `font` after the size.
 */
function withFamilies(value: string, to: (family: string) => string | undefined): string {
  return value.replace(/"((?:[^"\\]+|\\[^])*)"?|'((?:[^'\\]+|\\[^])*)'?|![^]*|[^,()"'!]+\(?/g, (text: string, double?: string, single?: string) => {
    const quoted = double ?? single;
    if (quoted !== undefined) return to(quoted) ?? text;
    if (text.startsWith('!') || text.endsWith('(')) return text;     // `!important`, or a function's name
    const words = text.trim().split(/\s+/);
    let from = words.length;
    while (from > 0 && !FIGURES.test(words[from - 1]!)) from--;
    const named = (start: number) => words.length - start === 1 && KEYWORD.test(words[start]!) ? undefined : to(words.slice(start).join(' '));
    let name = named(from);
    if (name === undefined) {
      from = words.findIndex((word, index) => index >= from && SIZE.test(word)) + 1;
      if (!from || (name = named(from)) === undefined) return text;
    }
    // The space round it stays: a string or a bracket may stand on either side.
    return text.slice(0, text.length - text.trimStart().length) + [...words.slice(0, from), name].join(' ') + text.slice(text.trimEnd().length);
  });
}

// --- where a project keeps its styles --------------------------------------------------------

type Fields = Readonly<Record<string, unknown>>;
const isFields = (value: unknown): value is Fields => value !== null && typeof value === 'object' && !Array.isArray(value);
/** `value` with each field that `change` names, and `value` has, changed. */
const withFields = <T>(value: T, change: Readonly<Record<string, (item: unknown) => unknown>>): T =>
  isFields(value) ? {...value, ...Object.fromEntries(Object.entries(change).flatMap(([key, to]) => key in value ? [[key, to(value[key])]] : []))} : value;
const each = (change: (item: unknown) => unknown) => (value: unknown) => Array.isArray(value) ? value.map(change) : value;

/**
 * What stands between the names of a sheet: a comment, a string, an address
 * without quotation marks, an escape, and what ends a statement. A string
 * that is not closed ends with its line, and each of them with the text; so
 * none is looked for twice, and a text is read in time that grows with it.
 */
const PARTS = /\/\*(?:[^]*?\*\/|[^]*$)|"(?:[^"\\\n\r\f]+|\\[^])*"?|'(?:[^'\\\n\r\f]+|\\[^])*'?|\burl\((?:[^"'()\\]+|\\[^])*\)?|\\[^]|[;{}]/gi;

/** A style sheet's text with each declaration's value changed. Its selectors, at-rules and strings stay; a comment is a space, as a browser reads it. */
function inSheet(css: string, change: Change): string {
  let out = '', statement = '', from = 0;
  // A property of an author's own is told from another by its case, and is spelt in any letters.
  const declaration = () => statement.replace(/^(\s*([^\s:]+)\s*:)([^]*)$/, (_all, head: string, property: string, value: string) => head + change(property.startsWith('--') ? property : property.toLowerCase(), value));
  for (const {0: token, index = 0} of css.matchAll(PARTS)) {
    statement += css.slice(from, index);
    from = index + token.length;
    if (token.startsWith('/*')) statement += ' ';
    else if (!';{}'.includes(token)) statement += token;
    else { out += (token === '{' ? statement : declaration()) + token; statement = ''; }
  }
  statement += css.slice(from);
  return out + declaration();
}

/** `project` with the value of every declaration in its styles changed: its theme, rules, skins and decorations, each box's own, and an app's page. */
function inStyles(project: ModuleProject, change: Change): ModuleProject {
  const style = (value: unknown) => isFields(value) ? Object.fromEntries(Object.entries(value).map(([name, item]) => [name, typeof item === 'string' ? change(name, item) : item])) : value;
  const rules = each(rule => withFields(rule, {declarations: style}));
  const skin = (value: unknown) => withFields(value, {layers: each(layer => withFields(layer, {font: item => typeof item === 'string' ? change('font-family', item) : item}))});
  const node = (value: unknown): unknown => withFields(value, {style, narrow: style, css: item => typeof item === 'string' ? inSheet(item, change) : item, children: each(node)});
  return {
    ...project,
    modules: project.modules.map(record => withFields(record, {config: config => withFields(config, {style, rules, skin})})),
    layout: withFields(project.layout, {
      style, rules, page: node, decorations: each(item => withFields(item, {rules})),
      skins: value => isFields(value) ? Object.fromEntries(Object.entries(value).map(([kind, item]) => [kind, skin(item)])) : value,
    }),
  };
}

const isFont = (property: string) => property === 'font-family' || property === 'font';

/** The tokens that carry a font: those `known` to, and each that one of these, `font-family` or `font` reads in a declaration `inEach` shows. */
function carriersOf(known: Iterable<string>, inEach: (look: Change) => unknown): ReadonlySet<string> {
  const carriers = new Set(known), reads = new Map<string, Set<string>>();
  inEach((property, value) => {
    for (const [, token] of value.matchAll(/var\(\s*(--[^\s,()]+)/gi)) {
      if (isFont(property)) carriers.add(token!);
      else reads.set(property, (reads.get(property) ?? new Set()).add(token!));
    }
    return value;
  });
  // Reading a set goes on to what is added to it meanwhile, so a token a carrier reads is asked what it reads in turn.
  for (const token of carriers) for (const read of reads.get(token) ?? []) carriers.add(read);
  return carriers;
}

/** A project as a page draws it, and what the page's own text says to be drawn with one of its fonts. */
export interface FontNames {
  readonly project: ModuleProject;
  /** A style sheet, or the declarations of a `style`, with the project's fonts by the names they have on the page: also in a token of its own that it reads for a font. */
  css(text: string): string;
}

/**
 * The names of `project`'s fonts ({@link styleFonts}), each `name(family)`,
 * written where its styles name one; its list of fonts keeps their own.
 * `tokens` are those a style contract declares as fonts. A project without
 * fonts is given as it is.
 */
export function fontNames(project: ModuleProject, name: (family: string) => string, tokens: Iterable<string>): FontNames {
  // A browser compares families without regard to case.
  const families = new Map(styleFonts(project.layout.fonts, project.assets).map(({family}) => [family.toLowerCase(), name(family)]));
  if (!families.size) return {project, css: text => text};
  const named = (carriers: ReadonlySet<string>): Change => (property, value) => isFont(property) || carriers.has(property) ? withFamilies(value, family => families.get(family.toLowerCase())) : value;
  const carriers = carriersOf(tokens, look => inStyles(project, look));
  return {project: inStyles(project, named(carriers)), css: text => inSheet(text, named(carriersOf(carriers, look => inSheet(text, look))))};
}
