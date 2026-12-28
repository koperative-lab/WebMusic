// An app's page (DEC-092, DEC-142): boxes inside boxes, each laying out what
// it holds, and text, images and the app's components. Version 2 adds what
// makes a page the surface of software: text that shows values, any node
// pressed, interactions that act, nodes shown while a value is in a state,
// scenes, motion that follows a value, and layouts beyond a row and a column.
//
// A page may come from anyone. Every style a node carries is one of a list
// of CSS properties with a value that cannot leave its declaration or load
// anything; its own style sheet (DEC-155) holds rules over its nodes, their
// classes and its keyframes, kept inside the app and loading nothing; an
// image's address is a web address, a path of the site or a small image kept
// in the document; a component node names a module; and nothing a node
// carries is markup or code.
//
// Pure: plain data in, plain data out. No DOM, no audio.

import {isHalfRead, leavesApp, readCss, SCROLL_MARKER, selectorsOf, trimCss, type CssSheet, type CssStatement} from './css';

/** A value of a module: a parameter a component, the Session or the app publishes. */
export interface AppValueRef { readonly module: string; readonly param: string }
/** A message output of a module: an event a component or the Session sends. */
export interface AppEventRef { readonly module: string; readonly port: string }
/** What the Session is doing, read each time it is asked. */
export type AppSessionReading = 'position' | 'bar' | 'beat' | 'beat-phase' | 'bar-phase' | 'tempo' | 'playing';

/** What a field shows, a condition reads or motion follows (DEC-142). */
export type AppSource =
  | {readonly value: AppValueRef}
  /** A reading can select one atom, then one dictionary field and/or array entry. */
  | {readonly event: AppEventRef & {
      readonly index?: number;
      readonly field?: string;
      readonly item?: number;
      /** Normalize this input range to 0–1, then gate, invert and map to output units. */
      readonly range?: readonly [number, number];
      readonly threshold?: number;
      readonly invert?: boolean;
      readonly to?: readonly [number, number];
      /** Ramp from the previous displayed value to a new reading over this many milliseconds. */
      readonly smoothMs?: number;
    }}
  | {readonly session: AppSessionReading}
  | {readonly scene: true};

/** How a field writes what it shows. */
export interface AppFormat {
  /** Digits after the point for a number. Default 0. */
  readonly decimals?: number;
  /** A word after the number. */
  readonly unit?: string;
  /** `number` (default), `word` (an event's word or an enum's choice), `position` (bar.beat) or `time` (m:ss). */
  readonly as?: 'number' | 'word' | 'position' | 'time';
}
/** One field of a text: `{key}` in its text is replaced by what `from` is now. */
export interface AppField { readonly key: string; readonly from: AppSource; readonly format?: AppFormat }

/** When a node is shown (DEC-142): while its source is equal to, above or below a number, or is a word. */
export interface AppCondition {
  readonly from: AppSource;
  readonly is?: number | string;
  readonly above?: number;
  readonly below?: number;
}

/** A property of a node that follows a source (DEC-142): its position in `range` mapped onto `to`, with a curve. */
export interface AppMotion {
  readonly property: typeof MOTION_PROPERTIES[number] | `--wm-${string}`;
  readonly from: AppSource;
  /** The ends of what comes in. Default 0 to 1. */
  readonly range?: readonly [number, number];
  /** The ends it is mapped onto, in the property's unit (degrees for rotate, pixels for a translation). */
  readonly to: readonly [number, number];
  /** A power above zero; 1 is straight. */
  readonly curve?: number;
}

/** What starts an interaction: a press or release of a node, a key of the computer keyboard, or an event. */
export type AppTrigger =
  | {readonly press: string}
  | {readonly release: string}
  | {readonly key: string}
  | {readonly event: AppEventRef};

/** A filter on what starts an interaction: its word, or one comparison of its first number. */
export interface AppFilter {
  readonly word?: string;
  readonly compare?: {readonly op: '=' | '!=' | '<' | '<=' | '>' | '>='; readonly value: number};
}

/** A Session command an action gives. */
export type AppSessionCommand = 'play' | 'pause' | 'stop' | 'toggle';

/** The grid an action lands on (DEC-143): the next beat, the next bar, or the next line of a note value such as `8n`. */
export type AppGrid = 'beat' | 'bar' | `${number}${'n' | 'nd' | 'nt'}`;
const GRID = /^(beat|bar|\d+(n|nd|nt))$/;
const gridOf = (value: unknown): AppGrid | undefined => typeof value === 'string' && GRID.test(value) ? value as AppGrid : undefined;

/** One action of an interaction, done in order (DEC-142). What stands after a document action waits until that has come about, and is left out when it fails or is cancelled. */
export type AppAction =
  | {readonly send: AppEventRef & {readonly text: string}; readonly at?: AppGrid}
  | {readonly set: AppValueRef; readonly to: number}
  | {readonly step: AppValueRef; readonly by: number}
  | {readonly toggle: AppValueRef}
  | {readonly session: AppSessionCommand; readonly at?: AppGrid}
  | {readonly scene: string}
  | {readonly document: 'save' | 'open' | 'new' | 'export-audio'};

/** When something happens, what the page does (DEC-142). */
export interface AppInteraction {
  readonly id: string;
  readonly on: AppTrigger;
  readonly when?: AppFilter;
  readonly do: readonly AppAction[];
}

/** A node's own style: CSS properties from the lists below, by name, each with its value as text (DEC-155). */
export type NodeStyle = Readonly<Record<string, string>>;
/** The element a text node is written as: a heading of three levels or a paragraph. */
export type TextLevel = 'h1' | 'h2' | 'h3' | 'p';
/** Every text level, in order. */
export const TEXT_LEVELS: readonly TextLevel[] = Object.freeze(['h1', 'h2', 'h3', 'p']);
/** How a box lays out its children: in a column, in a row, on a grid, or stacked on one another. */
export type BoxLayout = 'column' | 'row' | 'grid' | 'stack';
/** Every box layout, in order. */
export const BOX_LAYOUTS: readonly BoxLayout[] = Object.freeze(['column', 'row', 'grid', 'stack']);

interface NodeBase {
  readonly id: string;
  /** Class names its page's style sheet speaks of (DEC-155): up to eight, letters, digits, `_` and `-`. */
  readonly class?: string;
  readonly style?: NodeStyle;
  /** The style a narrow page (640 px or less) adds over `style` (DEC-142). */
  readonly narrow?: NodeStyle;
  /** Shown only while this holds; a hidden node's components keep running. */
  readonly shownWhile?: AppCondition;
  readonly motion?: readonly AppMotion[];
  /** What a pressable node is called to assistive technology; by default the text it shows, as it is just now. */
  readonly label?: string;
}
/** A box of the page: its layout and its children, and, at the first level, a scene. */
export interface BoxNode extends NodeBase {
  readonly type: 'box';
  readonly name?: string;
  /** How it lays out what it holds: a column (default), a row, a grid of `columns`, or a stack of layers. */
  readonly layout?: BoxLayout;
  readonly columns?: number;
  /** Kept at an edge of what scrolls. */
  readonly pin?: 'top' | 'bottom';
  /** A stage of a fixed proportion, scaled to fit the width it is given. */
  readonly stage?: Readonly<{width: number; height: number}>;
  readonly children: readonly PageNode[];
}
/** Text on the page, at a level, with the fields whose sources fill it. A line break in it is one on the page. */
export interface TextNode extends NodeBase { readonly type: 'text'; readonly as: TextLevel; readonly text: string; readonly fields?: readonly AppField[] }
/** An image on the page, from an address or one of the project's image assets. */
export interface ImageNode extends NodeBase {
  readonly type: 'image';
  /** A web address or a path of the site; empty when the picture is one of the project's assets. */
  readonly src: string;
  readonly alt: string;
  /** A picture kept with the app (DEC-142): the ID of one of its project's image assets, in place of `src`. */
  readonly asset?: string;
}
/**
 * A component of the app's project, by the ID of its module. `fit: 'fill'`
 * (DEC-155) stretches its face over the node: an official component draws as
 * large as the node, and the boxes of one made of objects are placed in
 * proportion to it, so a canvas or a view can be the page's background.
 */
export interface ComponentNode extends NodeBase { readonly type: 'component'; readonly module: string; readonly fit?: 'fill' }
/** Any node of a page. */
export type PageNode = BoxNode | TextNode | ImageNode | ComponentNode;

/** The page: its root box, its version, whether its first-level boxes are scenes, its interactions and its style sheet. */
export interface AppPage extends BoxNode {
  /** 1 is DEC-092's page; 2 adds DEC-142. A page without one is 1. */
  readonly version?: 1 | 2;
  readonly scenes?: boolean;
  readonly interactions?: readonly AppInteraction[];
  /**
   * The page's own style sheet (DEC-155): rules over its nodes — by class,
   * by `[data-node="ID"]` or by element — and keyframes, media and container
   * queries, kept inside the app ({@link pageStyleSheet}). It loads nothing
   * and reaches nothing outside the app ({@link pageCssProblem}); one that
   * would is left out.
   */
  readonly css?: string;
}

/**
 * The CSS a node may carry, by what it is for. A box lays out; anything has a
 * size, a place and a face; text is set. DEC-155 adds a page's own layout:
 * a box's display and grid, where a node stands out of the flow or above
 * another, how it is turned, and its effects, transitions and animations.
 */
export const LAYOUT_PROPERTIES = Object.freeze(['display', 'flex-direction', 'flex-wrap', 'gap', 'padding', 'align-items', 'justify-content', 'align-content',
  'place-items', 'place-content', 'grid-template-columns', 'grid-template-rows', 'grid-template-areas', 'grid-auto-flow']);
/** How big a node is and how it sits among its siblings (DEC-155). */
export const SIZE_PROPERTIES = Object.freeze(['width', 'max-width', 'min-width', 'height', 'min-height', 'max-height', 'flex', 'align-self', 'margin', 'aspect-ratio',
  'box-sizing', 'grid-area', 'grid-column', 'grid-row', 'justify-self', 'place-self', 'order']);
/** Where a node stands (DEC-155): out of the flow, over or under others, turned. A fixed node stays inside the app, which contains it. */
export const PLACE_PROPERTIES = Object.freeze(['position', 'inset', 'top', 'right', 'bottom', 'left', 'z-index', 'transform', 'transform-origin', 'translate', 'rotate', 'scale']);
/** What a node looks like: its background, colour, border, shadow, filters, transitions and animations (DEC-155). */
export const FACE_PROPERTIES = Object.freeze(['background', 'color', 'border', 'border-radius', 'opacity', 'overflow', 'box-shadow',
  'filter', 'backdrop-filter', 'mix-blend-mode', 'transition', 'animation', 'pointer-events', 'cursor']);
/** How a node's text is set: its font, spacing, alignment and decoration (DEC-155). */
export const TEXT_PROPERTIES = Object.freeze(['font-family', 'font-size', 'font-weight', 'font-style', 'line-height', 'letter-spacing', 'text-align', 'text-transform',
  'text-shadow', 'text-decoration', 'white-space']);
/** How an image fills its node (DEC-155). */
export const IMAGE_PROPERTIES = Object.freeze(['object-fit', 'object-position']);
const PROPERTIES = new Set([...LAYOUT_PROPERTIES, ...SIZE_PROPERTIES, ...PLACE_PROPERTIES, ...FACE_PROPERTIES, ...TEXT_PROPERTIES, ...IMAGE_PROPERTIES]);
const TOKEN = /^--wm-[a-z0-9-]+$/;
/** What fetches, imports or runs: never in a value or a style sheet. */
const FETCHES = /(?:url|image-set|image|cross-fade|element|paint|expression|src)\s*\(|@import|@namespace|javascript:/i;
/**
 * Nothing that ends the declaration or the rule, and nothing that fetches. A
 * backslash is refused with the rest: an escape spells a function's name
 * without writing it (`u\72l(`), which the check for one that fetches would
 * not see.
 */
const UNSAFE = new RegExp(`[;{}<>\\\\]|${FETCHES.source}`, 'i');

/**
 * True for a property and value a node may carry: a listed property or a
 * `--wm-` token, with a value that stays put, holds no escape and loads
 * nothing. A string, a comment or a bracket it opens it also closes: what
 * a value leaves open runs on into what is written after it.
 */
export function isNodeStyle(name: string, value: unknown): value is string {
  return (PROPERTIES.has(name) || TOKEN.test(name)) && typeof value === 'string' && value.trim() !== '' && value.length <= 256 && !UNSAFE.test(value) && !readCss(value).problem;
}

/** True for an address an image may show: a web address, a path of the site, or an image kept in the document itself. */
export function isImageSource(src: unknown): src is string {
  // An image kept in the document is a small one: a project holds strings of 65 536 characters at most.
  if (typeof src !== 'string' || src.length === 0 || src.length > 60_000) return false;
  if (/^data:image\/(png|jpeg|gif|webp|avif);base64,[A-Za-z0-9+/=]+$/.test(src)) return true;
  return src.length <= 2048 && !/[\s<>"'`\\]/.test(src) && (/^https?:\/\//i.test(src) || /^(\.{0,2}\/)?[\w%~.-]+(\/[\w%~.-]+)*(\?[\w%&=.-]*)?$/.test(src));
}

/** The longest style sheet a page holds. */
export const PAGE_CSS_LIMIT = 32_768;
/**
 * The at-rules a page's style sheet may hold; the first three stand at the
 * top of what is written, the rest inside the app. Keyframes and font faces
 * cannot be nested, and the names they define are the document's: a page
 * names its own, since one that a host also uses would replace the host's.
 */
const HOISTED = ['keyframes', '-webkit-keyframes', 'font-face'];
const NESTED = ['media', 'supports', 'container'];
/** At-rules that are refused because they are the whole document's, each with why. */
const DOCUMENT_WIDE: Readonly<Record<string, string>> = {
  property: 'it registers a custom property for the whole document, which changes what every var() of that name falls back to',
  layer: 'the layers it names, and their order, are the whole document\'s',
  scope: 'it names its own root, which may be anywhere in the document',
};
/** The first at-rule a block holds, however deep. */
const atRuleIn = (block: readonly CssStatement[]): string | undefined => {
  for (const item of block) { const name = item.at ?? (item.block && atRuleIn(item.block)); if (name !== undefined) return name; }
  return undefined;
};
/** What stands before a block and is no selector: a custom property, whose value a block may be, or a property whose value is all block. */
const DECLARES = /^--|:$/;

/**
 * What is wrong with the statements of one block. `within` is the at-rule
 * they stand in, or an empty string at the top, while nothing but at-rules
 * holds them: a declaration there would be the app's own, and a selector is
 * the app's to be read from. It is undefined inside a rule.
 */
function statementsProblem(statements: readonly CssStatement[], within: string | undefined): string | undefined {
  for (const {at, head, block, ended} of statements) {
    const prelude = trimCss(head);
    let problem: string | undefined;
    if (at !== undefined) {
      if (DOCUMENT_WIDE[at]) problem = `A style sheet cannot hold @${at}: ${DOCUMENT_WIDE[at]}.`;
      else if (!HOISTED.includes(at) && !NESTED.includes(at)) problem = `A style sheet cannot hold @${at}.`;
      else if (!block) problem = `@${at} in the style sheet has no { } of its own.`;
      else if (NESTED.includes(at)) problem = statementsProblem(block, within === undefined ? undefined : `@${at}`);
      else if (within === undefined) problem = `@${at} stands inside a rule of the style sheet, where a browser passes over it: write it outside every rule.`;
      else {
        const inner = atRuleIn(block);
        problem = inner !== undefined ? `@${inner} cannot stand inside @${at}.` : statementsProblem(block, undefined);
      }
    } else if (within !== undefined && (!block || DECLARES.test(prelude))) {
      problem = within ? `A declaration in the style sheet stands inside a rule: straight inside ${within} it would style the app itself.`
        : !block && !ended ? 'The style sheet ends outside a rule: a declaration stands inside one.'
          : 'A declaration in the style sheet stands inside a rule: outside every rule it would style the app itself.';
    } else if (block) {
      const selectors = selectorsOf(prelude);
      problem = within !== undefined && selectors.some(selector => /^(?:[+~]|\|\|)/.test(selector))
        ? 'A selector in the style sheet cannot begin with + or ~: it would reach outside the app.'
        : SCROLL_MARKER.test(prelude) ? 'A style sheet cannot style ::scroll-marker: a browser draws one beside the box that scrolls round its element, and that box may stand outside the app.'
          : selectors.some(isHalfRead) ? 'A selector in the style sheet has two of > + ~ in a row, or goes on after a pseudo-element: no browser reads it whole, and one may read the rest as a selector that reaches outside the app.'
            : statementsProblem(block, undefined);
    } else {
      const colon = Math.max(0, prelude.indexOf(':')), property = trimCss(prelude.slice(0, colon)).toLowerCase(), reason = leavesApp(property, trimCss(prelude.slice(colon + 1)));
      if (reason !== undefined) problem = `A style sheet cannot set ${property}: ${reason}.`;
    }
    if (problem) return problem;
  }
  return undefined;
}

/** A page's style sheet as it was read, with what is wrong with it: the one reading its check and what is written of it share. */
function readPageCss(css: string): CssSheet {
  const wrong = (problem: string): CssSheet => ({text: '', statements: [], problem});
  if (css.length > PAGE_CSS_LIMIT) return wrong(`A style sheet holds at most ${PAGE_CSS_LIMIT} characters.`);
  if (/[<\\]/.test(css)) return wrong('A style sheet holds no < and no \\ escape.');
  const sheet = readCss(css);
  const fetches = FETCHES.exec(sheet.text);
  if (fetches) return wrong(`A style sheet loads nothing: ${fetches[0].trim()} is not allowed.`);
  const problem = sheet.problem ?? statementsProblem(sheet.statements, '');
  return problem ? wrong(problem) : sheet;
}

/**
 * What is wrong with a page's style sheet (DEC-155), or undefined when it
 * may be used: it is at most {@link PAGE_CSS_LIMIT} characters; it holds no
 * `<` and no escape, which could hide what follows them; nothing in it fetches
 * or imports (`url()`, `image-set()`, `src()`, `@import` and the like), so a
 * font is one the device has, by `local()`; its strings end on their line, as
 * a browser counts lines, its comments end and every bracket pairs; its
 * at-rules are among keyframes, font faces, media, supports and container,
 * each with a block; and it stays inside the app. The sheet is written
 * nested in the app's root, so what would let a rule out of it is refused:
 * the nesting selector `&`, which stands for that root wherever a selector
 * puts it (`body:has(&)`, `& ~ *`); a selector outside every rule that begins
 * with `+` or `~`, which reaches the root's siblings, and one that fails
 * halfway, of which WebKit reads the rest as such a selector; a declaration
 * outside every rule, in a media query as at the top, which would be the
 * root's own;
 * `@property`, `@layer` and `@scope`, which act on the whole document; a
 * property no root holds back: the name of a view transition, a timeline or a
 * printed page, `scroll-initial-target`, which scrolls the page round the app,
 * `app-region`, which drags its window, and `all` when it is no reset; and
 * `::scroll-marker`, which a browser draws beside the box that scrolls, of the
 * app or of the page round it.
 * Keyframes and font faces stand outside every rule, as a browser wants them.
 * Their names are still the document's, as CSS has them: a page names its own
 * (`flower-rise`, not `fade`), since one a host also uses would replace the
 * host's.
 */
export function pageCssProblem(css: unknown): string | undefined {
  return typeof css === 'string' ? readPageCss(css).problem : 'A style sheet is text.';
}

/**
 * A page's style sheet as it is written into the page (DEC-155): its rules
 * nested inside the app's root, so they reach nothing outside it, and its
 * keyframes and font faces, which cannot be nested, before them, each in the
 * media and supports conditions it stands in. Empty for a page with none, and
 * for a sheet {@link pageCssProblem} refuses.
 */
export function pageStyleSheet(page: Pick<AppPage, 'css'>, scope = '[data-wm-app]'): string {
  const {text, statements} = readPageCss(page.css ?? '');
  /** What stays inside the app: the text, with what is taken out of it to the top. */
  let rest = '', from = 0;
  const lift = (level: readonly CssStatement[]): string[] => level.flatMap(statement => {
    const {at = '', open, block} = statement;
    if (HOISTED.includes(at)) {
      rest += text.slice(from, statement.from).trimEnd();
      from = statement.to;
      return [text.slice(statement.from, statement.to)];
    }
    const lifted = NESTED.includes(at) && block ? lift(block) : [];
    // A container's size says nothing about which names there are, so they stand without it; the other conditions hold for them.
    return !lifted.length || at === 'container' ? lifted : [`${trimCss(text.slice(statement.from, open))} {\n${lifted.join('\n')}\n}`];
  });
  const lifted = lift(statements);
  const nested = trimCss(rest + text.slice(from));
  return [...lifted, ...(nested ? [`${scope} {\n${nested}\n}`] : [])].join('\n');
}

/** Class names a node may carry: up to eight, each a letter then letters, digits, `_` and `-`. */
function readClasses(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const names = [...new Set(value.split(/\s+/).filter(name => /^[A-Za-z_][\w-]{0,63}$/.test(name)))].slice(0, 8);
  return names.length ? names.join(' ') : undefined;
}

const ID = /^[A-Za-z][\w-]{0,63}$/;
const KEY = /^[A-Za-z][\w-]{0,31}$/;
const NAME = (value: unknown, most = 128): value is string => typeof value === 'string' && value.length > 0 && value.length <= most;
/** The longest ID or name a project gives a module, an asset, a parameter or a port, which may hold any character. */
const PROJECT_LENGTH = 256;
/** The longest name a box keeps, which is a scene's name too. */
const BOX_NAME_LENGTH = 80;
const isObject = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const SESSION_READINGS: readonly AppSessionReading[] = ['position', 'bar', 'beat', 'beat-phase', 'bar-phase', 'tempo', 'playing'];
const MOTION_PROPERTIES = ['opacity', 'scale', 'rotate', 'translate-x', 'translate-y', 'hue', 'background-hue', 'width', 'height', 'blur', 'stroke-width', 'clip-inset'] as const;
const LIMITS = Object.freeze({nodes: 2000, depth: 24, interactions: 500, actions: 16, fields: 16, motion: 8});

const cleanStyle = (style: unknown): NodeStyle | undefined => {
  if (!isObject(style)) return undefined;
  const kept = Object.fromEntries(Object.entries(style).filter(([name, value]) => isNodeStyle(name, value)).map(([name, value]) => [name, (value as string).trim()]));
  return Object.keys(kept).length ? kept : undefined;
};

/** Read a value reference, or throw. */
function valueRef(value: unknown, at: string): AppValueRef {
  if (!isObject(value) || !NAME(value.module, PROJECT_LENGTH) || !NAME(value.param, PROJECT_LENGTH)) throw new TypeError(`${at} names a module and a parameter.`);
  return {module: value.module, param: value.param};
}
/** Read an event reference, or throw. */
function eventRef(value: unknown, at: string): AppEventRef {
  if (!isObject(value) || !NAME(value.module, PROJECT_LENGTH) || !NAME(value.port, PROJECT_LENGTH)) throw new TypeError(`${at} names a module and a port.`);
  return {module: value.module, port: value.port};
}
const pair = (item: unknown): readonly [number, number] | undefined => Array.isArray(item) && item.length === 2 && item.every(finite) ? [item[0] as number, item[1] as number] : undefined;
/** Read a source, or throw with what is wrong. */
export function readSource(value: unknown, at = 'A source'): AppSource {
  if (!isObject(value)) throw new TypeError(`${at} is an object.`);
  if (value.value !== undefined) return {value: valueRef(value.value, at)};
  if (value.event !== undefined) {
    const event = eventRef(value.event, at);
    const input = value.event as Record<string, unknown>;
    const {index, field, item, threshold, invert, smoothMs} = input;
    if (index !== undefined && (typeof index !== 'number' || !Number.isSafeInteger(index) || index < 0)) throw new TypeError(`${at} needs a nonnegative safe integer for the event index.`);
    if (field !== undefined && !NAME(field)) throw new TypeError(`${at} needs a field name of 1 to 128 characters.`);
    if (item !== undefined && (typeof item !== 'number' || !Number.isSafeInteger(item) || item < 0)) throw new TypeError(`${at} needs a nonnegative safe integer for an array item.`);
    if (threshold !== undefined && !finite(threshold)) throw new TypeError(`${at} needs a finite threshold.`);
    if (invert !== undefined && typeof invert !== 'boolean') throw new TypeError(`${at} needs a boolean for invert.`);
    if (smoothMs !== undefined && (!finite(smoothMs) || smoothMs < 0 || smoothMs > 60000)) throw new TypeError(`${at} needs smoothMs between 0 and 60000.`);
    const range = pair(input.range), to = pair(input.to);
    if (input.range !== undefined && (!range || range[0] === range[1])) throw new TypeError(`${at} needs two distinct numbers for its range.`);
    if (input.to !== undefined && !to) throw new TypeError(`${at} maps onto two numbers.`);
    return {event: {...event, ...(index !== undefined && {index}), ...(field !== undefined && {field}), ...(item !== undefined && {item}),
      ...(range && {range}), ...(threshold !== undefined && {threshold}), ...(invert !== undefined && {invert}), ...(to && {to}), ...(smoothMs !== undefined && {smoothMs})}};
  }
  if (value.session !== undefined) {
    if (!SESSION_READINGS.includes(value.session as AppSessionReading)) throw new TypeError(`${at} reads the Session's ${SESSION_READINGS.join(', ')}.`);
    return {session: value.session as AppSessionReading};
  }
  if (value.scene === true) return {scene: true};
  throw new TypeError(`${at} is a value, an event, the Session or the scene.`);
}
function readFormat(value: unknown): AppFormat | undefined {
  if (!isObject(value)) return undefined;
  const decimals = finite(value.decimals) ? Math.max(0, Math.min(6, Math.trunc(value.decimals))) : undefined;
  const unit = typeof value.unit === 'string' && value.unit.trim() ? value.unit.trim().slice(0, 16) : undefined;
  const as = ['number', 'word', 'position', 'time'].includes(value.as as string) ? value.as as AppFormat['as'] : undefined;
  const format = {...(decimals !== undefined ? {decimals} : {}), ...(unit ? {unit} : {}), ...(as ? {as} : {})};
  return Object.keys(format).length ? format : undefined;
}
function readCondition(value: unknown): AppCondition {
  if (!isObject(value)) throw new TypeError('A condition is an object.');
  const from = readSource(value.from, 'A condition');
  const is = finite(value.is) || (typeof value.is === 'string' && value.is.length <= BOX_NAME_LENGTH) ? value.is : undefined;
  return {from, ...(is !== undefined ? {is} : {}), ...(finite(value.above) ? {above: value.above} : {}), ...(finite(value.below) ? {below: value.below} : {})};
}
function readMotion(value: unknown): AppMotion {
  if (!isObject(value)) throw new TypeError('A motion is an object.');
  const property = value.property;
  if (typeof property !== 'string' || !(MOTION_PROPERTIES.some(name => name === property) || TOKEN.test(property))) throw new TypeError(`A motion moves ${MOTION_PROPERTIES.join(', ')} or a --wm- token.`);
  const to = pair(value.to);
  if (!to) throw new TypeError('A motion maps onto two numbers.');
  const range = pair(value.range);
  const curve = finite(value.curve) && value.curve > 0 ? value.curve : undefined;
  return {property: property as AppMotion['property'], from: readSource(value.from, 'A motion'), to, ...(range ? {range} : {}), ...(curve ? {curve} : {})};
}
const COMPARE = ['=', '!=', '<', '<=', '>', '>='];
function readAction(value: unknown): AppAction {
  if (!isObject(value)) throw new TypeError('An action is an object.');
  if (value.send !== undefined) {
    const ref = eventRef(value.send, 'A send');
    const text = (value.send as Record<string, unknown>).text;
    if (typeof text !== 'string' || text.length > 400) throw new TypeError('A send carries message text of 400 characters at most.');
    const at = gridOf(value.at);
    return {send: {...ref, text}, ...(at ? {at} : {})};
  }
  if (value.set !== undefined) { if (!finite(value.to)) throw new TypeError('A set gives a number.'); return {set: valueRef(value.set, 'A set'), to: value.to}; }
  if (value.step !== undefined) { if (!finite(value.by)) throw new TypeError('A step gives a number.'); return {step: valueRef(value.step, 'A step'), by: value.by}; }
  if (value.toggle !== undefined) return {toggle: valueRef(value.toggle, 'A toggle')};
  if (value.session !== undefined) {
    if (!['play', 'pause', 'stop', 'toggle'].includes(value.session as string)) throw new TypeError('A Session command is play, pause, stop or toggle.');
    const at = gridOf(value.at);
    return {session: value.session as AppSessionCommand, ...(at ? {at} : {})};
  }
  if (value.scene !== undefined) { if (!NAME(value.scene, BOX_NAME_LENGTH)) throw new TypeError('A scene is named.'); return {scene: value.scene}; }
  if (value.document !== undefined) {
    if (!['save', 'open', 'new', 'export-audio'].includes(value.document as string)) throw new TypeError('A document action is save, open, new or export-audio.');
    return {document: value.document as 'save' | 'open' | 'new' | 'export-audio'};
  }
  throw new TypeError('An action sends, sets, steps, toggles, commands the Session, goes to a scene or acts on the document.');
}
/** Read one interaction from untrusted data; throws with what is wrong. */
export function readInteraction(value: unknown): AppInteraction {
  if (!isObject(value) || typeof value.id !== 'string' || !ID.test(value.id)) throw new TypeError('An interaction needs an ID of its own.');
  const on = value.on;
  if (!isObject(on)) throw new TypeError(`Interaction ${value.id} needs an "on" that says what starts it, such as {"press": "a node"}.`);
  const trigger: AppTrigger = typeof on.press === 'string' && ID.test(on.press) ? {press: on.press}
    : typeof on.release === 'string' && ID.test(on.release) ? {release: on.release}
      : typeof on.key === 'string' && /^[\w ]{1,24}$/.test(on.key) ? {key: on.key}
        : on.event !== undefined ? {event: eventRef(on.event, `Interaction ${value.id}`)} : (() => { throw new TypeError(`The "on" of interaction ${value.id} has a press, a release, a key or an event.`); })();
  let when: AppFilter | undefined;
  if (isObject(value.when)) {
    const word = typeof value.when.word === 'string' && value.when.word.length <= 64 ? value.when.word : undefined;
    const compare = isObject(value.when.compare) && COMPARE.includes(value.when.compare.op as string) && finite(value.when.compare.value)
      ? {op: value.when.compare.op as NonNullable<AppFilter['compare']>['op'], value: value.when.compare.value} : undefined;
    if (word !== undefined || compare) when = {...(word !== undefined ? {word} : {}), ...(compare ? {compare} : {})};
  }
  if (!Array.isArray(value.do)) throw new TypeError(`Interaction ${value.id} needs a "do", the list of its actions.`);
  if (value.do.length > LIMITS.actions) throw new RangeError(`Interaction ${value.id} does at most ${LIMITS.actions} actions.`);
  return {id: value.id, on: trigger, ...(when ? {when} : {}), do: value.do.map(readAction)};
}

/** Read one node from untrusted data, leaving out what it may not hold; throws for a node that is not one. */
function readNode(value: unknown, seen: Set<string>, depth: number): PageNode {
  if (!isObject(value)) throw new TypeError('A page node must be an object.');
  const node = value;
  if (typeof node.id !== 'string' || !ID.test(node.id) || seen.has(node.id)) throw new TypeError('A page node needs an ID of its own.');
  if (depth > LIMITS.depth || seen.size >= LIMITS.nodes) throw new RangeError('The page is nested too deeply or holds too much.');
  seen.add(node.id);
  const style = cleanStyle(node.style), narrow = cleanStyle(node.narrow);
  const shownWhile = node.shownWhile !== undefined ? readCondition(node.shownWhile) : undefined;
  const motion = Array.isArray(node.motion) ? node.motion.slice(0, LIMITS.motion).map(readMotion) : undefined;
  const label = typeof node.label === 'string' && node.label.trim() ? node.label.trim().slice(0, 120) : undefined;
  const classes = readClasses(node.class);
  const base = {id: node.id, ...(classes ? {class: classes} : {}), ...(style ? {style} : {}), ...(narrow ? {narrow} : {}), ...(shownWhile ? {shownWhile} : {}),
    ...(motion?.length ? {motion} : {}), ...(label ? {label} : {})};
  if (node.type === 'box') {
    const children = Array.isArray(node.children) ? node.children.map(child => readNode(child, seen, depth + 1)) : [];
    const layout = BOX_LAYOUTS.includes(node.layout as BoxLayout) ? node.layout as BoxLayout : undefined;
    const columns = finite(node.columns) ? Math.max(1, Math.min(12, Math.trunc(node.columns))) : undefined;
    const pin = node.pin === 'top' || node.pin === 'bottom' ? node.pin : undefined;
    const stage = isObject(node.stage) && finite(node.stage.width) && finite(node.stage.height) && node.stage.width > 0 && node.stage.height > 0
      && node.stage.width <= 16384 && node.stage.height <= 16384 ? {width: node.stage.width, height: node.stage.height} : undefined;
    return {...base, type: 'box', ...(typeof node.name === 'string' && node.name.trim() ? {name: node.name.trim().slice(0, BOX_NAME_LENGTH)} : {}),
      ...(layout ? {layout} : {}), ...(columns ? {columns} : {}), ...(pin ? {pin} : {}), ...(stage ? {stage} : {}), children};
  }
  if (node.type === 'text') {
    const fields = Array.isArray(node.fields) ? node.fields.slice(0, LIMITS.fields).flatMap((field): AppField[] => {
      if (!isObject(field) || typeof field.key !== 'string' || !KEY.test(field.key)) return [];
      const format = readFormat(field.format);
      return [{key: field.key, from: readSource(field.from, `Field ${field.key}`), ...(format ? {format} : {})}];
    }) : undefined;
    return {...base, type: 'text', as: TEXT_LEVELS.includes(node.as as TextLevel) ? node.as as TextLevel : 'p',
      // Every line break is one character, the one the page's markup keeps.
      text: typeof node.text === 'string' ? node.text.replace(/\r\n?/g, '\n').slice(0, 20000) : '', ...(fields?.length ? {fields} : {})};
  }
  if (node.type === 'image') return {...base, type: 'image', src: isImageSource(node.src) ? node.src : '', alt: typeof node.alt === 'string' ? node.alt.slice(0, 500) : '',
    ...(NAME(node.asset, PROJECT_LENGTH) ? {asset: node.asset} : {})};
  if (node.type === 'component' && typeof node.module === 'string' && node.module.length <= PROJECT_LENGTH) return {...base, type: 'component', module: node.module, ...(node.fit === 'fill' ? {fit: 'fill' as const} : {})};
  throw new TypeError(`A page node cannot be of the type ${String(node.type)}.`);
}

/**
 * Read an app's page from untrusted data (DEC-142): a box at the top, every
 * ID once, every style and address checked, every interaction read. A page
 * without a version is DEC-092's and reads unchanged. Throws a `TypeError` or
 * `RangeError` that says what is wrong.
 */
export function parseAppPage(value: unknown): AppPage {
  const node = readNode(value, new Set(), 0);
  if (node.type !== 'box') throw new TypeError('A page is a box.');
  const source = value as Record<string, unknown>;
  const version = source.version === 2 ? 2 : source.version === undefined || source.version === 1 ? undefined : (() => { throw new RangeError(`Page version ${String(source.version)} is not read here.`); })();
  const interactions = Array.isArray(source.interactions) ? source.interactions.slice(0, LIMITS.interactions).map(readInteraction) : undefined;
  if (interactions && new Set(interactions.map(item => item.id)).size !== interactions.length) throw new TypeError('Two interactions have one ID.');
  // A style sheet that would load something or reach outside the app is left out, as a style that would is.
  const css = typeof source.css === 'string' && source.css.trim() && !pageCssProblem(source.css) ? source.css : undefined;
  return {...node, ...(version ? {version} : {}), ...(source.scenes === true ? {scenes: true} : {}), ...(interactions?.length ? {interactions} : {}), ...(css ? {css} : {})};
}

/** Every node of the page, the page itself first, in document order. */
export function pageNodes(page: PageNode): PageNode[] {
  return page.type === 'box' ? [page, ...page.children.flatMap(pageNodes)] : [page];
}

/** The scenes of a page: its first-level boxes when it has scenes, each by its name or ID. */
export function pageScenes(page: AppPage): readonly {readonly name: string; readonly node: BoxNode}[] {
  if (!page.scenes) return [];
  return page.children.flatMap(child => child.type === 'box' ? [{name: child.name ?? child.id, node: child}] : []);
}

/** The text a node is called by: its label, its text, or its type. */
export function nodeLabel(node: PageNode): string {
  if (node.label) return node.label;
  if (node.type === 'text') return node.text.replace(/\{[A-Za-z][\w-]*\}/g, '').trim().slice(0, 80) || 'Text';
  if (node.type === 'image') return node.alt || 'Image';
  if (node.type === 'box') return node.name ?? 'Box';
  return node.module;
}
