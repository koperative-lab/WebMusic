// An app's page (DEC-092, DEC-142): boxes inside boxes, each laying out what
// it holds, and text, images and the app's components. Version 2 adds what
// makes a page the surface of software: text that shows values, any node
// pressed, interactions that act, nodes shown while a value is in a state,
// scenes, motion that follows a value, and layouts beyond a row and a column.
//
// A page may come from anyone. Every style a node carries is one of a short
// list of CSS properties with a value that cannot leave its declaration or
// load anything; an image's address is a web address, a path of the site or
// a small image kept in the document; a component node names a module; and
// nothing a node carries is markup or code.
//
// Pure: plain data in, plain data out. No DOM, no audio.

/** A value of a module: a parameter a component, the Session or the app publishes. */
export interface AppValueRef { readonly module: string; readonly param: string }
/** A message output of a module: an event a component or the Session sends. */
export interface AppEventRef { readonly module: string; readonly port: string }
/** What the Session is doing, read each time it is asked. */
export type AppSessionReading = 'position' | 'bar' | 'beat' | 'beat-phase' | 'bar-phase' | 'tempo' | 'playing';

/** What a field shows, a condition reads or motion follows (DEC-142). */
export type AppSource =
  | {readonly value: AppValueRef}
  | {readonly event: AppEventRef}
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
  readonly property: 'opacity' | 'scale' | 'rotate' | 'translate-x' | 'translate-y' | `--wm-${string}`;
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

/** One action of an interaction, done in order (DEC-142). */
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

export type NodeStyle = Readonly<Record<string, string>>;
export type TextLevel = 'h1' | 'h2' | 'h3' | 'p';
export const TEXT_LEVELS: readonly TextLevel[] = Object.freeze(['h1', 'h2', 'h3', 'p']);
export type BoxLayout = 'column' | 'row' | 'grid' | 'stack';
export const BOX_LAYOUTS: readonly BoxLayout[] = Object.freeze(['column', 'row', 'grid', 'stack']);

interface NodeBase {
  readonly id: string;
  readonly style?: NodeStyle;
  /** The style a narrow page (640 px or less) adds over `style` (DEC-142). */
  readonly narrow?: NodeStyle;
  /** Shown only while this holds; a hidden node's components keep running. */
  readonly shownWhile?: AppCondition;
  readonly motion?: readonly AppMotion[];
  /** What a pressable node is called to assistive technology; its text by default. */
  readonly label?: string;
}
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
export interface TextNode extends NodeBase { readonly type: 'text'; readonly as: TextLevel; readonly text: string; readonly fields?: readonly AppField[] }
export interface ImageNode extends NodeBase {
  readonly type: 'image';
  /** A web address or a path of the site; empty when the picture is one of the project's assets. */
  readonly src: string;
  readonly alt: string;
  /** A picture kept with the app (DEC-142): the ID of one of its project's image assets, in place of `src`. */
  readonly asset?: string;
}
/** A component of the app's project, by the ID of its module. */
export interface ComponentNode extends NodeBase { readonly type: 'component'; readonly module: string }
export type PageNode = BoxNode | TextNode | ImageNode | ComponentNode;

/** The page: its root box, its version, whether its first-level boxes are scenes, and its interactions. */
export interface AppPage extends BoxNode {
  /** 1 is DEC-092's page; 2 adds DEC-142. A page without one is 1. */
  readonly version?: 1 | 2;
  readonly scenes?: boolean;
  readonly interactions?: readonly AppInteraction[];
}

/** The CSS a node may carry, by what it is for. A box lays out; text is set; anything has a size and a face. */
export const LAYOUT_PROPERTIES = Object.freeze(['flex-direction', 'flex-wrap', 'gap', 'padding', 'align-items', 'justify-content']);
export const SIZE_PROPERTIES = Object.freeze(['width', 'max-width', 'min-width', 'height', 'min-height', 'max-height', 'flex', 'align-self', 'margin', 'aspect-ratio']);
export const FACE_PROPERTIES = Object.freeze(['background', 'color', 'border', 'border-radius', 'opacity', 'overflow', 'box-shadow']);
export const TEXT_PROPERTIES = Object.freeze(['font-family', 'font-size', 'font-weight', 'font-style', 'line-height', 'letter-spacing', 'text-align', 'text-transform']);
export const IMAGE_PROPERTIES = Object.freeze(['object-fit', 'object-position']);
const PROPERTIES = new Set([...LAYOUT_PROPERTIES, ...SIZE_PROPERTIES, ...FACE_PROPERTIES, ...TEXT_PROPERTIES, ...IMAGE_PROPERTIES]);
const TOKEN = /^--wm-[a-z0-9-]+$/;
/** Nothing that ends the declaration or the rule, and nothing that fetches. */
const UNSAFE = /[;{}<>]|(?:url|image-set|image|cross-fade|element|paint|expression)\s*\(|@import|javascript:/i;

/** True for a property and value a node may carry: a listed property or a `--wm-` token, with a value that stays put and loads nothing. */
export function isNodeStyle(name: string, value: unknown): value is string {
  return (PROPERTIES.has(name) || TOKEN.test(name)) && typeof value === 'string' && value.trim() !== '' && value.length <= 256 && !UNSAFE.test(value);
}

/** True for an address an image may show: a web address, a path of the site, or an image kept in the document itself. */
export function isImageSource(src: unknown): src is string {
  // An image kept in the document is a small one: a project holds strings of 65 536 characters at most.
  if (typeof src !== 'string' || src.length === 0 || src.length > 60_000) return false;
  if (/^data:image\/(png|jpeg|gif|webp|avif);base64,[A-Za-z0-9+/=]+$/.test(src)) return true;
  return src.length <= 2048 && !/[\s<>"'`\\]/.test(src) && (/^https?:\/\//i.test(src) || /^(\.{0,2}\/)?[\w%~.-]+(\/[\w%~.-]+)*(\?[\w%&=.-]*)?$/.test(src));
}

const ID = /^[A-Za-z][\w-]{0,63}$/;
const KEY = /^[A-Za-z][\w-]{0,31}$/;
const NAME = (value: unknown, most = 128): value is string => typeof value === 'string' && value.length > 0 && value.length <= most;
const isObject = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const SESSION_READINGS: readonly AppSessionReading[] = ['position', 'bar', 'beat', 'beat-phase', 'bar-phase', 'tempo', 'playing'];
const MOTION_PROPERTIES = ['opacity', 'scale', 'rotate', 'translate-x', 'translate-y'];
const LIMITS = Object.freeze({nodes: 2000, depth: 24, interactions: 500, actions: 16, fields: 16, motion: 8});

const cleanStyle = (style: unknown): NodeStyle | undefined => {
  if (!isObject(style)) return undefined;
  const kept = Object.fromEntries(Object.entries(style).filter(([name, value]) => isNodeStyle(name, value)).map(([name, value]) => [name, (value as string).trim()]));
  return Object.keys(kept).length ? kept : undefined;
};

/** Read a value reference, or throw. */
function valueRef(value: unknown, at: string): AppValueRef {
  if (!isObject(value) || !NAME(value.module) || !NAME(value.param)) throw new TypeError(`${at} names a module and a parameter.`);
  return {module: value.module, param: value.param};
}
/** Read an event reference, or throw. */
function eventRef(value: unknown, at: string): AppEventRef {
  if (!isObject(value) || !NAME(value.module) || !NAME(value.port)) throw new TypeError(`${at} names a module and a port.`);
  return {module: value.module, port: value.port};
}
/** Read a source, or throw with what is wrong. */
export function readSource(value: unknown, at = 'A source'): AppSource {
  if (!isObject(value)) throw new TypeError(`${at} is an object.`);
  if (value.value !== undefined) return {value: valueRef(value.value, at)};
  if (value.event !== undefined) return {event: eventRef(value.event, at)};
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
  const is = finite(value.is) || (typeof value.is === 'string' && value.is.length <= 64) ? value.is : undefined;
  return {from, ...(is !== undefined ? {is} : {}), ...(finite(value.above) ? {above: value.above} : {}), ...(finite(value.below) ? {below: value.below} : {})};
}
function readMotion(value: unknown): AppMotion {
  if (!isObject(value)) throw new TypeError('A motion is an object.');
  const property = value.property;
  if (typeof property !== 'string' || !(MOTION_PROPERTIES.includes(property) || TOKEN.test(property))) throw new TypeError(`A motion moves ${MOTION_PROPERTIES.join(', ')} or a --wm- token.`);
  const pair = (item: unknown): readonly [number, number] | undefined => Array.isArray(item) && item.length === 2 && item.every(finite) ? [item[0] as number, item[1] as number] : undefined;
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
  if (value.scene !== undefined) { if (!NAME(value.scene, 64)) throw new TypeError('A scene is named.'); return {scene: value.scene}; }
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
  if (!isObject(on)) throw new TypeError(`Interaction ${value.id} says what starts it.`);
  const trigger: AppTrigger = typeof on.press === 'string' && ID.test(on.press) ? {press: on.press}
    : typeof on.release === 'string' && ID.test(on.release) ? {release: on.release}
      : typeof on.key === 'string' && /^[\w ]{1,24}$/.test(on.key) ? {key: on.key}
        : on.event !== undefined ? {event: eventRef(on.event, `Interaction ${value.id}`)} : (() => { throw new TypeError(`Interaction ${value.id} starts on a press, a release, a key or an event.`); })();
  let when: AppFilter | undefined;
  if (isObject(value.when)) {
    const word = typeof value.when.word === 'string' && value.when.word.length <= 64 ? value.when.word : undefined;
    const compare = isObject(value.when.compare) && COMPARE.includes(value.when.compare.op as string) && finite(value.when.compare.value)
      ? {op: value.when.compare.op as NonNullable<AppFilter['compare']>['op'], value: value.when.compare.value} : undefined;
    if (word !== undefined || compare) when = {...(word !== undefined ? {word} : {}), ...(compare ? {compare} : {})};
  }
  if (!Array.isArray(value.do) || value.do.length > LIMITS.actions) throw new RangeError(`Interaction ${value.id} does at most ${LIMITS.actions} actions.`);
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
  const base = {id: node.id, ...(style ? {style} : {}), ...(narrow ? {narrow} : {}), ...(shownWhile ? {shownWhile} : {}),
    ...(motion?.length ? {motion} : {}), ...(label ? {label} : {})};
  if (node.type === 'box') {
    const children = Array.isArray(node.children) ? node.children.map(child => readNode(child, seen, depth + 1)) : [];
    const layout = BOX_LAYOUTS.includes(node.layout as BoxLayout) ? node.layout as BoxLayout : undefined;
    const columns = finite(node.columns) ? Math.max(1, Math.min(12, Math.trunc(node.columns))) : undefined;
    const pin = node.pin === 'top' || node.pin === 'bottom' ? node.pin : undefined;
    const stage = isObject(node.stage) && finite(node.stage.width) && finite(node.stage.height) && node.stage.width > 0 && node.stage.height > 0
      && node.stage.width <= 16384 && node.stage.height <= 16384 ? {width: node.stage.width, height: node.stage.height} : undefined;
    return {...base, type: 'box', ...(typeof node.name === 'string' && node.name.trim() ? {name: node.name.trim().slice(0, 80)} : {}),
      ...(layout ? {layout} : {}), ...(columns ? {columns} : {}), ...(pin ? {pin} : {}), ...(stage ? {stage} : {}), children};
  }
  if (node.type === 'text') {
    const fields = Array.isArray(node.fields) ? node.fields.slice(0, LIMITS.fields).flatMap((field): AppField[] => {
      if (!isObject(field) || typeof field.key !== 'string' || !KEY.test(field.key)) return [];
      const format = readFormat(field.format);
      return [{key: field.key, from: readSource(field.from, `Field ${field.key}`), ...(format ? {format} : {})}];
    }) : undefined;
    return {...base, type: 'text', as: TEXT_LEVELS.includes(node.as as TextLevel) ? node.as as TextLevel : 'p',
      text: typeof node.text === 'string' ? node.text.slice(0, 20000) : '', ...(fields?.length ? {fields} : {})};
  }
  if (node.type === 'image') return {...base, type: 'image', src: isImageSource(node.src) ? node.src : '', alt: typeof node.alt === 'string' ? node.alt.slice(0, 500) : '',
    ...(typeof node.asset === 'string' && ID.test(node.asset) ? {asset: node.asset} : {})};
  if (node.type === 'component' && typeof node.module === 'string' && node.module.length <= 128) return {...base, type: 'component', module: node.module};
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
  return {...node, ...(version ? {version} : {}), ...(source.scenes === true ? {scenes: true} : {}), ...(interactions?.length ? {interactions} : {})};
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
