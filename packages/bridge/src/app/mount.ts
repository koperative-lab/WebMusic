// mountApp (DEC-142): an app's page, live. It draws the page's boxes, text and
// images, mounts the app's project through `mountComponent` with each
// component in its place, and runs what the page says: text that shows
// values and events, nodes that are pressed, keys, interactions whose actions
// send, set, step and toggle, command the Session and change scene, nodes
// shown while a value is in a state, scenes, and motion that follows a value
// each frame. A page written out by `appPageSource` is adopted where it
// stands, so an exported page is the same page before and after its script.
//
// What its user makes is the app's document (DEC-146): `document()` gives the
// project as it stands with the takes recorded into its named buffers,
// `load()` mounts one in place, a store keeps one, and `exportAudio()` plays
// the app from a position in real time and gives what it played as WAV bytes.
//
// Ownership: the handle owns the elements it made, the component it mounted,
// every subscription and listener and its frame loop, and releases them in
// `destroy()`, which is repeatable; the host then has what stood in it before,
// an exported page's markup included. It owns the audio environment unless
// the host lent one, and the node the app's output passes through, which it
// taps while it exports.

import {GridWait, TimedCommands, playsBy} from '@webmusic/kernel/message';
import {resumeAudioContext} from '@webmusic/kernel/audio-context';
import {isTyping} from '@webmusic/kernel/element';
import {letTabLeave} from '@webmusic/ui/stage';
import {inputClockFor} from '@webmusic/kernel/transport';
import {MUSICAL_TIME, ModuleAudioEnvironment, messageClockFor, parseMessage, type Message, type ModuleProject, type MusicalTimeSource, type ParamHandle, type ProjectAssetReference, type ProjectModuleRecord, parseModuleProject} from '@webmusic/kernel/module';
import {sequenceEnd, type Sequence} from '@webmusic/kernel/sequence';
import {parseWav, serializeWav} from '@webmusic/audio/io';
import {sharedBuffersFor, type SharedBuffers} from '@webmusic/audio/play/headless';
import {TempoMap, barsBeatsTicksAt, ticksPerBar, ticksPerBeat, type BarsBeatsTicks, type MusicalTempo} from '@webmusic/kernel/transport';
import {componentPorts} from '../component/manifest';
import {readComponentProject} from '../component/saved-form';
import {adoptStyleRules} from '../component/rules';
import {createStyleAssets} from '../component/style-assets';
import {mountComponent, pressComponent, type ComponentHandle, type MountComponentOptions} from '../component/mount';
import {
  isImageSource, isNodeStyle, nodeLabel, pageCssProblem, pageNodes, pageScenes, pageStyleSheet, parseAppPage, readSource,
  type AppAction, type AppCondition, type AppFormat, type AppGrid, type AppInteraction, type AppMotion, type AppPage, type AppSessionCommand, type AppSource, type BoxNode, type ImageNode, type PageNode,
} from './page';
import {strayRule} from './css';
import {APP_DOCUMENT_SCHEMA, APP_DOCUMENT_VERSION, AppDocumentError, base64ToBytes, bytesToBase64, downloadFile, fileName, fromJson, parseAppDocument, reasonOf, type AppDocument, type AppDocumentStore} from './document';

/** What holds a page in its app's root (DEC-155): its layout and its paint, and the names of its anchors. */
const HOLDS = Object.entries({contain: 'layout paint style', 'anchor-scope': 'all'});
/**
 * The rules every app page needs, in an editor and in an exported page alike.
 * An app holds what it lays out (DEC-155): a box placed `fixed` or `absolute`
 * is placed in the app and drawn inside it, as `contain` has it, and the
 * names of its anchors are its own. `mountApp` writes that on the root itself
 * as well, so a page that is nothing but the app lifts it with
 * `[data-wm-app] { contain: none !important; }`, and `fixed` is then the
 * window's. The app's own text and ground follow the theme its components do;
 * without one they are those of what holds the app. The rule for both has no
 * weight of its own, so a host's wins over it. The rule for a hidden node has
 * the weight of an ID, which no node carries: a `display` the page sets with
 * `!important`, as its style for a narrow page is written, shows none.
 */
export const APP_PAGE_CSS = `[data-wm-app] { container-type: inline-size; width: 100%; }
:where([data-wm-app]) { ${HOLDS.map(([name, value]) => `${name}: ${value};`).join(' ')} background-color: var(--wm-surface, transparent); color: var(--wm-foreground, inherit); font-family: var(--wm-font-family, inherit); }
[data-wm-box] { display: flex; flex-direction: column; box-sizing: border-box; min-width: 0; }
[data-wm-box][data-layout="row"] { flex-direction: row; }
[data-wm-box][data-layout="grid"] { display: grid; grid-template-columns: repeat(var(--wm-app-columns, 2), minmax(0, 1fr)); }
[data-wm-box][data-layout="stack"] { display: grid; }
[data-wm-box][data-layout="stack"] > * { grid-area: 1 / 1; }
[data-wm-box][data-pin="top"] { position: sticky; top: 0; z-index: 1; }
[data-wm-box][data-pin="bottom"] { position: sticky; bottom: 0; z-index: 1; }
[data-wm-box][data-stage] { display: grid; aspect-ratio: var(--wm-app-stage); overflow: hidden; }
[data-wm-box][data-stage] > * { grid-area: 1 / 1; width: var(--wm-app-stage-width); height: var(--wm-app-stage-height); transform-origin: 0 0; scale: var(--wm-app-stage-scale, 1); }
[data-wm-box] > * { min-width: 0; }
[data-wm-box] :is(h1, h2, h3, p) { margin: 0; }
[data-wm-box] img { display: block; max-width: 100%; }
[data-wm-component] { box-sizing: border-box; min-width: 0; }
[data-wm-component][data-fit="fill"] { position: relative; }
[data-node][role="button"] { cursor: pointer; }
[data-node][role="button"]:not([data-wm-component]) { -webkit-user-select: none; user-select: none; }
[data-node][role="button"] [data-wm-component] { -webkit-user-select: text; user-select: text; }
[data-node][role="button"]:focus-visible { outline: var(--wm-focus-ring, 2px solid var(--wm-focus, var(--wm-foreground, currentColor))); outline-offset: -2px; }
[data-wm-app] [hidden]:not(#wm-shown) { display: none !important; }`;

/** The element a node is, the same in markup and in the DOM `mountApp` makes. */
const nodeTag = (node: PageNode) => node.type === 'text' ? node.as : node.type === 'image' ? 'img' : 'div';

/** A page as plain markup: what `appPageSource` writes and `mountApp` adopts. Text fields are written as their keys until the script runs. */
export function appPageMarkup(page: AppPage): string {
  const text = (value: string) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const attribute = (value: string) => text(value).replace(/"/g, '&quot;');
  const write = (node: PageNode, depth: number): string => {
    const pad = '  '.repeat(depth), tag = nodeTag(node);
    const open = `${pad}<${tag}${Object.entries(nodeAttributes(node)).map(([name, value]) => ` ${name}="${attribute(value)}"`).join('')}>`;
    if (node.type === 'image') return open;
    const inner = node.type === 'text' ? text(node.text).replace(/\n/g, '<br>')
      : node.type === 'box' && node.children.length ? `\n${node.children.map(child => write(child, depth + 1)).join('\n')}\n${pad}` : '';
    return `${open}${inner}</${tag}>`;
  };
  return `<div data-wm-app>\n${write(page, 1)}\n</div>`;
}

/** A page's elements, as its markup writes them. */
function pageElement(node: PageNode, document: Document): HTMLElement {
  const element = document.createElement(nodeTag(node));
  for (const [name, value] of Object.entries(nodeAttributes(node))) element.setAttribute(name, value);
  if (node.type === 'text') writeText(element, node.text);
  if (node.type === 'box') element.append(...node.children.map(child => pageElement(child, document)));
  return element;
}

/** Write a text with its line breaks, as the page's markup has them. */
function writeText(element: HTMLElement, text: string): void {
  element.replaceChildren(...text.split('\n').flatMap((line, index) => index ? [element.ownerDocument.createElement('br'), line] : [line]));
}

/** Whether written markup is what `made` is: the same elements, attributes and text. The space between the nodes of a box is the markup's own. */
function isWrittenAs(written: Element, made: Element): boolean {
  if (written.localName !== made.localName || written.attributes.length !== made.attributes.length || written.childElementCount !== made.childElementCount) return false;
  if (Array.from(made.attributes).some(({name, value}) => written.getAttribute(name) !== value)) return false;
  if (!made.hasAttribute('data-wm-box')) return written.innerHTML === made.innerHTML;
  return Array.from(written.childNodes).every(node => node.nodeType === 1 || !node.nodeValue?.trim())
    && Array.from(made.children).every((child, index) => isWrittenAs(written.children[index]!, child));
}

/** The attributes that say what a node is and how it looks, the same in markup and in the DOM `mountApp` makes. */
function nodeAttributes(node: PageNode): Record<string, string> {
  const attributes: Record<string, string> = {};
  if (node.type === 'image') {
    // A picture kept as an asset is given its address when the script runs.
    if (isImageSource(node.src)) attributes.src = node.src;
    attributes.alt = node.alt;
    if (node.asset) attributes['data-asset'] = node.asset;
  }
  attributes['data-node'] = node.id;
  if (node.class) attributes.class = node.class;
  if (node.type === 'box') {
    attributes['data-wm-box'] = '';
    if (node.layout) attributes['data-layout'] = node.layout;
    if (node.pin) attributes['data-pin'] = node.pin;
    if (node.stage) attributes['data-stage'] = '';
  }
  if (node.type === 'component') {
    attributes['data-wm-component'] = node.module;
    if (node.fit) attributes['data-fit'] = node.fit;
  }
  const style = styleText(node);
  if (style) attributes.style = style;
  return attributes;
}

/** A node's `display` as its inline style takes it: an important one there would show a hidden node, and beside no other is worth more than a plain one. */
const plain = (name: string, value: string) => name === 'display' ? value.replace(/\/\*[^]*?\*\//g, ' ').replace(/\s*!\s*important\s*$/i, '').trim() : value;
/** A node's inline style: what it carries, and the custom properties its layout reads. */
function styleText(node: PageNode): string {
  const declarations = Object.entries(node.style ?? {}).filter(([name, value]) => isNodeStyle(name, value)).map(([name, value]) => `${name}: ${plain(name, value)}`);
  if (node.type === 'box' && node.layout === 'grid') declarations.push(`--wm-app-columns: ${node.columns ?? 2}`);
  if (node.type === 'box' && node.stage) declarations.push(`--wm-app-stage: ${node.stage.width} / ${node.stage.height}`, `--wm-app-stage-width: ${node.stage.width}px`, `--wm-app-stage-height: ${node.stage.height}px`);
  return declarations.join('; ');
}

/** The rules a page's own nodes add: the style each takes on a narrow page (DEC-142). */
function narrowRules(page: AppPage, scope: string): string {
  const rules = pageNodes(page).flatMap(node => {
    const entries = Object.entries(node.narrow ?? {}).filter(([name, value]) => isNodeStyle(name, value));
    return entries.length ? [`${scope} [data-node="${node.id}"] { ${entries.map(([name, value]) => `${name}: ${value} !important`).join('; ')} }`] : [];
  });
  return rules.length ? `@container (max-width: 640px) {\n${rules.join('\n')}\n}` : '';
}

/** The rules a page brings itself, for the app whose root `scope` selects: its nodes' styles on a narrow page and its style sheet, last, so its rules win (DEC-155). */
export const pageRules = (page: AppPage, scope: string): string => [narrowRules(page, scope), pageStyleSheet(page, scope)].filter(Boolean).join('\n');

/**
 * `pageRules` as the browser reads them, once before they are used, in a
 * sheet that is on no page: a rule that would leave the app leaves all of
 * them out, and is reported.
 */
function checkedRules(page: AppPage, scope: string, report: (error: unknown) => void): string {
  const rules = pageRules(page, scope);
  const Sheet = (globalThis as {CSSStyleSheet?: typeof CSSStyleSheet}).CSSStyleSheet;
  // A browser that makes no sheet of its own reads no nested rules either: it takes none of the page's.
  if (!rules || typeof Sheet?.prototype.replaceSync !== 'function') return rules;
  const sheet = new Sheet();
  sheet.replaceSync(rules);
  const stray = strayRule(sheet.cssRules, scope);
  if (stray === undefined) return rules;
  report(new Error(`The page's style sheet was left out: the browser reads ${stray} in it, which would leave the app.`));
  return '';
}

/** The selector of a page as an export wrote it, whose `data-wm-app` is empty: no script has mounted it yet. */
export const WRITTEN_PAGE = '[data-wm-app=""]';
/** How many apps were mounted here: each root carries a name of its own, and its page's rules speak of that one alone. */
let appCount = 0;

/** Where a page is drawn: the app's root in its host, the selector that names it, and how the host gets back what stood there. */
interface PageRoot { readonly root: HTMLElement; readonly scope: string; leave(): void }
/**
 * Put a page into its host. Markup an export wrote there is adopted where it
 * stands when `adopt` is set and it is this very page; another page's gives
 * its place to this one's. Either way the host gets it back from `leave`, as
 * it was found.
 */
function placePage(host: HTMLElement, page: AppPage, adopt: boolean, before: Node | null): PageRoot {
  const document = host.ownerDocument;
  const made = pageElement(page, document);
  const written = host.querySelector<HTMLElement>(`:scope > ${WRITTEN_PAGE}`);
  const adopted = adopt && written?.childElementCount === 1 && isWrittenAs(written.firstElementChild!, made);
  const root = adopted ? written! : document.createElement('div');
  const found = adopted ? root.cloneNode(true) as HTMLElement : written;
  let scope: string;
  // Another copy of this library counts its own: what is in the page, and in the host's own tree, is looked at.
  do { appCount += 1; scope = `[data-wm-app="a${appCount}"]`; } while ([document, host.getRootNode() as ParentNode].some(tree => tree.querySelector(scope)));
  root.setAttribute('data-wm-app', `a${appCount}`);
  // On the root itself, by script: no policy of the site refuses it, and it stays wherever the root is moved.
  for (const [name, value] of HOLDS) root.style.setProperty(name, value);
  if (!adopted) {
    root.append(made);
    if (written) written.replaceWith(root); else host.insertBefore(root, before);
  }
  return {root, scope, leave() { if (found) root.replaceWith(found); else root.remove(); }};
}

/**
 * Write a number, a word, a position or a time as a field's format says. A
 * position counts bars through `tempo`: one tempo and meter from position 0,
 * or a tempo map, whose changes move the bars (DEC-143).
 */
export function formatAppValue(value: number | string | undefined, format: AppFormat = {}, tempo?: MusicalTempo | {barsBeatsTicksAt(seconds: number): BarsBeatsTicks}): string {
  if (value === undefined) return '—';
  if (typeof value === 'string' || format.as === 'word') return String(value);
  if (format.as === 'time') {
    const seconds = Math.max(0, value);
    return `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;
  }
  if (format.as === 'position') {
    const seconds = Math.max(0, value);
    const position = tempo && 'barsBeatsTicksAt' in tempo ? tempo.barsBeatsTicksAt(seconds) : barsBeatsTicksAt(seconds, tempo ?? {bpm: 120, beatsPerBar: 4, beatUnit: 4});
    return `${position.bar}.${position.beat}`;
  }
  const decimals = format.decimals ?? 0;
  return `${value.toFixed(decimals)}${format.unit ? ` ${format.unit}` : ''}`;
}

/** Whether a message passes an interaction's filter: its word, or one comparison of its first number. */
export function passesFilter(message: Message | undefined, filter: AppInteraction['when']): boolean {
  if (!filter) return true;
  const word = message ? message.selector === 'symbol' || message.selector === 'list' ? (message.atoms[0]?.type === 'symbol' ? String(message.atoms[0].value) : undefined) : message.selector : undefined;
  if (filter.word !== undefined && word !== filter.word) return false;
  if (filter.compare) {
    const first = message?.atoms.find(atom => atom.type === 'int' || atom.type === 'float');
    const number = typeof first?.value === 'number' ? first.value : undefined;
    if (number === undefined) return false;
    const {op, value} = filter.compare;
    const ok = op === '=' ? number === value : op === '!=' ? number !== value : op === '<' ? number < value : op === '<=' ? number <= value : op === '>' ? number > value : number >= value;
    if (!ok) return false;
  }
  return true;
}

/** Options of `mountApp`: how its project is mounted, the scene it starts on and whether the address follows it, who does the page's document actions or the store that keeps its document and the name it is kept under, and where errors go. */
export interface MountAppOptions {
  /**
   * How the app's project is mounted (its assets, audio, plugins); `place` is
   * the app's own. An audio environment lent here stays the host's: `destroy()`
   * leaves it open, and the takes in its buffers.
   */
  readonly component?: Omit<MountComponentOptions, 'place'>;
  /**
   * Start on the scene the address fragment names (`#scene=name`), go to one
   * it names later, and write each change of scene there. Default true; an
   * address has one scene, so `false` for a second app on the page.
   */
  readonly address?: boolean;
  /** The scene to start on; the first scene, or the address's, by default. */
  readonly scene?: string;
  /**
   * A document action the page asks for (DEC-146): the host saves, opens,
   * starts anew or renders. What follows it in the page's list of actions
   * waits for the promise this gives, and is left out when that rejects.
   * Without it, the app does them itself with `store`.
   */
  readonly document?: (action: 'save' | 'open' | 'new' | 'export-audio', app: AppHandle) => unknown;
  /** Where the page's `save` keeps the document and `open` finds one (DEC-146); without it and `document`, those actions fail. */
  readonly store?: AppDocumentStore;
  /** The name a saved document and an exported recording are given; the project's ID by default. */
  readonly name?: string;
  /**
   * Where errors go; the console by default. What is wrong with a page is
   * told once the page stands, so that a host which hears of it may end the
   * app or open another document at once. A document action the app does
   * itself and cannot is an {@link AppDocumentError}, whose message is
   * written for the person who asked for it: show it to them.
   */
  readonly onError?: (error: unknown) => void;
}

/** How `exportAudio` plays the app. */
export interface AppExportOptions {
  /** The Session position it plays from, in seconds. Default 0. */
  readonly from?: number;
  /** How long it plays, in seconds: by default to the end of its longest arrangement, or 30 s. */
  readonly seconds?: number;
  /** Told how far it has got, in seconds. */
  readonly onProgress?: (seconds: number) => void;
  /** Stops it early; what was played until then is kept. */
  readonly signal?: AbortSignal;
}

/** What became of a document `load()` was given: `committed` once it is mounted and ready, `superseded` when a newer one, or `destroy()`, came before that. */
export interface AppLoadResult { readonly status: 'committed' | 'superseded' }

/** A running app: its mounted component, its page and scene, presses and actions, what a source reads, its project and document saved and loaded, its output as audio, and `destroy`. */
export interface AppHandle {
  /** The app's project, mounted. */
  readonly component: ComponentHandle;
  /** Settles when the project is restored and the page is wired to it, and when the app is destroyed before that. */
  readonly ready: Promise<void>;
  /** The page as read. */
  readonly page: AppPage;
  /** The scene shown, when the page has scenes. */
  readonly scene: string | undefined;
  setScene(name: string): void;
  /** Press or release a node as a person would, with the keyboard or a pointer. */
  press(nodeId: string): void;
  release(nodeId: string): void;
  /** Run one action as an interaction would. */
  act(action: AppAction): void;
  /**
   * What a source reads now, as the page's texts, conditions and motions read
   * it: a value (a choice as its word), the last event an outlet the page
   * watches sent (its selected atom, or by default its first number or word),
   * the scene, or a Session reading counted through its tempo map. Undefined
   * for absent values and for atoms that are arrays or dictionaries.
   */
  read(source: AppSource): number | string | undefined;
  /** The project as it stands, with its page. */
  save(): Promise<ModuleProject>;
  /** What its user made (DEC-146): the project as it stands and the takes recorded into its named buffers. */
  document(): Promise<AppDocument>;
  /**
   * Mount a document, a project, or the JSON text of either, in place of what
   * is mounted: its page, its project and its takes. It is read whole first,
   * so one that does not read rejects and leaves the app as it was, its sound
   * and what was made in it included. One that reads and does not become
   * ready rejects too, and the app that stood before it comes back. Of two
   * loads at once the newer one stands. What `save()` or `document()` was
   * asked for before is read first, of the app it was asked of.
   */
  load(document: AppDocument | unknown): Promise<AppLoadResult>;
  /**
   * Play the app from a position in real time and give what it played (DEC-146):
   * its whole output — players, arrangements, a microphone as it was heard —
   * as 16-bit WAV bytes. The file begins at the frame the app played at that
   * position: each frame stands where it sounded, however late the browser
   * hands it over. One whose app goes meanwhile, with `destroy()` or for
   * another document, keeps what was played until then. Rejects while another
   * export is under way.
   */
  exportAudio(options?: AppExportOptions): Promise<ArrayBuffer>;
  /** End the app and give its host back what stood there before. Repeatable. */
  destroy(): void;
}

/** What one mounted page is; the handle keeps the one mounted now. */
type MountedApp = Omit<AppHandle, 'document' | 'load' | 'exportAudio'> & {readonly project: ModuleProject; readonly root: HTMLElement};
/** The options a page is mounted with: `mountApp`'s, with a place for its errors, and what does a list of its actions from the first document action on. */
type PageOptions = Omit<MountAppOptions, 'document'> & {readonly onError: (error: unknown) => void; readonly inTurn: (actions: readonly AppAction[]) => void};
/** Where a page goes in its host: whether it may adopt markup that stands there, and the node it is put before when there is none. */
interface PagePlace { readonly adopt: boolean; readonly before: Node | null }

/** A message as a person reads it: its words and numbers, without a selector that only says what kind it is. */
const eventText = (message: Message | undefined): string => {
  if (!message) return '—';
  const atoms = message.atoms.map(atom => String(atom.value));
  return (['int', 'float', 'list', 'symbol'].includes(message.selector) ? atoms : [message.selector, ...atoms]).join(' ') || message.selector;
};
/** The controls a component may hold, which keep a press on them to themselves. */
const CONTROLS = ['button, a[href], summary, label', ...['button', 'checkbox', 'combobox', 'link', 'menuitem', 'menuitemcheckbox', 'menuitemradio', 'option',
  'radio', 'scrollbar', 'searchbox', 'slider', 'spinbutton', 'switch', 'tab', 'textbox', 'treeitem'].map(role => `[role="${role}"]`)].join();
const isEditable = (target: EventTarget | null) => target instanceof HTMLElement && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName));
const keyMatches = (key: string, event: KeyboardEvent) => key === event.code || key.toLowerCase() === event.key.toLowerCase() || (key === 'Space' && event.key === ' ');
const numberOf = (message: Message | undefined) => {
  const atom = message?.atoms.find(item => item.type === 'int' || item.type === 'float');
  return typeof atom?.value === 'number' ? atom.value : undefined;
};
const wordOf = (message: Message | undefined) => message === undefined ? undefined
  : message.atoms[0]?.type === 'symbol' && (message.selector === 'symbol' || message.selector === 'list') ? String(message.atoms[0].value) : message.selector;

type Reading = Extract<AppSource, {event: unknown}>['event'];
const wholeEvent = (event: Reading) => event.index === undefined && event.field === undefined && event.item === undefined &&
  !event.range && event.threshold === undefined && !event.invert && !event.to && !event.smoothMs;
function eventValue(event: Reading, message?: Message): number | string | undefined {
  const {index, field, item, range, threshold, invert, to} = event;
  let value: unknown = index === undefined && !field && item === undefined
    ? numberOf(message) ?? wordOf(message) : message?.atoms[index ?? 0]?.value;
  if (field) {
    if (!value || typeof value !== 'object' || Array.isArray(value) || !Object.prototype.hasOwnProperty.call(value, field)) return undefined;
    value = (value as Record<string, unknown>)[field];
  }
  if (item !== undefined) value = Array.isArray(value) ? value[item] : undefined;
  if (typeof value === 'boolean') value = Number(value);
  if (typeof value === 'string') return value;
  if (typeof value !== 'number' || !Number.isFinite(value)) return undefined;
  let n = value;
  if (range) n = Math.min(1, Math.max(0, (n - range[0]) / (range[1] - range[0])));
  if (threshold !== undefined) n = n >= threshold ? 1 : 0;
  if (invert) n = 1 - n;
  if (to) n = to[0] + Math.min(1, Math.max(0, n)) * (to[1] - to[0]);
  return Number.isFinite(n) ? n : undefined;
}

const motionProperty = ({property}: AppMotion) => {
  switch (property) {
    case 'translate-x': case 'translate-y': return 'translate';
    case 'hue': return 'color';
    case 'background-hue': return 'background-color';
    case 'blur': return 'filter';
    case 'clip-inset': return 'clip-path';
    default: return property;
  }
};

/**
 * Mount an app (DEC-142): `input` is its project, whose `layout.page` is the
 * page. A project with no page, or one that does not read, is shown as a
 * column of its components; a page that does not read, or whose style sheet
 * cannot be used, is reported. What it adds, listens to and mounts it says in
 * `releases` as it does so, so the caller of one that throws can undo it.
 */
function mountPage(host: HTMLElement, input: unknown, options: PageOptions, outer: AppHandle, place: PagePlace, releases: (() => void)[]): MountedApp {
  const document = host.ownerDocument;
  const project = readComponentProject(input);
  const report = options.onError;
  const given = (project as {layout?: {page?: unknown}}).layout?.page;
  /** The page a saved project holds: the one it was given, or the column shown in its place, so that what was saved reads again. */
  let kept = given;
  let page: AppPage, left: string | undefined;
  try {
    page = parseAppPage(given);
    const {css} = given as {css?: unknown}, problem = css === undefined ? undefined : pageCssProblem(css);
    if (problem) left = `The page's style sheet was left out. ${problem}`;
  } catch (error) {
    // No page: the app's components in a column (DEC-092), as an editor makes a first page.
    const modules = ((project as {modules?: readonly ProjectModuleRecord[]}).modules ?? []).filter(record => componentPorts(record) !== undefined).map(record => record.id);
    kept = page = {id: 'page', type: 'box', children: modules.map((module, index) => ({id: `c-${index + 1}`, type: 'component' as const, module}))};
    if (given !== undefined) left = `The project's page does not read, and its components stand in a column. ${reasonOf(error)}`;
  }
  // What a page loses it would else lose without a word: a style sheet is refused whole.
  if (left) report(new Error(left));

  const {root, scope, leave} = placePage(host, page, place.adopt, place.before);
  releases.push(leave);
  const style = document.createElement('style');
  style.textContent = [APP_PAGE_CSS, checkedRules(page, scope, report)].filter(Boolean).join('\n');
  root.prepend(style);
  // A site's policy may take no style element: the rules then stand in a sheet its script makes, as a component's do.
  // An element that is on no page yet has no sheet either, and whether it will be taken nobody can say.
  const tree = [root.getRootNode(), document].find((item): item is Document | ShadowRoot => 'adoptedStyleSheets' in item);
  const placed = !style.sheet && tree ? adoptStyleRules(tree, root, style.textContent) : undefined;
  if (placed) releases.push(() => placed.remove());
  const elements = new Map(pageNodes(page).map(node => [node.id, root.querySelector<HTMLElement>(`[data-node="${node.id}"]`)!] as const));
  const places = new Map(pageNodes(page).flatMap(node => node.type === 'component' ? [[node.module, elements.get(node.id)!] as const] : []));
  // Every component of the app runs on its Session (DEC-155): one the page does not show still plays and
  // computes, in a holder that is not shown. The page chooses what is seen, not what runs.
  const unplaced = document.createElement('div');
  unplaced.hidden = true;
  unplaced.setAttribute('data-wm-unplaced', '');
  root.append(unplaced);
  const component = mountComponent(root, project, {...options.component, place: record => places.get(record.id) ?? unplaced, onError: options.component?.onError ?? report});
  releases.push(() => component.destroy());
  // A project's fonts go by names of the component's own on a page (DEC-101): what this page sets in one says that name.
  if (project.layout?.fonts?.length) {
    style.textContent = component.withFonts(style.textContent!);
    placed?.update(style.textContent);
    for (const element of elements.values()) {
      const written = element.getAttribute('style'), named = written && component.withFonts(written);
      if (!named || named === written) continue;
      element.setAttribute('style', named);
      // Adopted markup stays when this app goes, and the next one names its fonts anew: it has to find the author's words.
      releases.push(() => element.setAttribute('style', written));
    }
  }
  // Pictures kept as the project's assets, resolved as a style's pictures are (DEC-101), revoked with the page.
  const pictures = pageNodes(page).filter((node): node is ImageNode => node.type === 'image' && !!node.asset);
  const showPictures = () => {
    for (const node of pictures) {
      const address = assets.address(node.asset!, 'image');
      const image = elements.get(node.id) as HTMLImageElement | undefined;
      if (address && image && image.getAttribute('src') !== address) { image.src = address; image.alt = node.alt; }
    }
  };
  const assets = createStyleAssets({
    assets: (project as {assets?: readonly ProjectAssetReference[]}).assets ?? [],
    ...(options.component?.resolveAsset ? {resolve: options.component.resolveAsset} : {}),
    ...(options.component?.base !== undefined ? {base: options.component.base} : {}),
    ...(options.component?.embedded ? {embedded: options.component.embedded} : {}),
    onChange: showPictures, onError: report,
  });
  releases.push(() => assets.release());
  showPictures();

  let destroyed = false;
  const runtime = component.runtime;
  const interactions = page.interactions ?? [];

  // --- sources ------------------------------------------------------------------------------
  const lastEvents = new Map<string, Message>();
  const eventKey = (module: string, port: string) => `${module}\u0000${port}`;
  // One ramp per declared reading. Wall time only interpolates the display.
  // Seeking the Session does not advance that interpolation or issue a transport action.
  const ramps = new Map<string, {from: number; to: number; start: number}>();
  const smooth = (event: Reading, now: number) => {
    const ramp = ramps.get(JSON.stringify(event));
    if (!ramp) return undefined;
    const fraction = Math.max(0, Math.min(1, (now - ramp.start) / event.smoothMs!));
    return ramp.from + fraction * (ramp.to - ramp.from);
  };
  const param = (module: string, id: string): ParamHandle | undefined => runtime.getModule(module)?.params?.get(id);
  const musical = () => runtime.context?.capabilities.get(MUSICAL_TIME);
  const tempo = () => musical()?.tempo() ?? {bpm: 120, beatsPerBar: 4, beatUnit: 4};
  // Bars and beats count through the Session's tempo map, as the Session bar and its bar events count them.
  const timeline = () => musical()?.map?.() ?? new TempoMap(tempo());
  /** Whether the project has started, and what its modules sent as they did has been heard. Until then a press on Play waits for it, and `early` remembers the press. */
  let started = false, early = false;
  /** Whether the Session plays, or was asked to and waits until it can be heard: from the press on a page shows it as playing. */
  const asked = () => { const {paused = true, waiting} = runtime.session?.snapshot ?? {}; return early || !paused || waiting === true; };
  /** A source now: a number, a word, or undefined while it has said nothing. */
  const read = (source: AppSource): number | string | undefined => {
    if ('value' in source) {
      const handle = param(source.value.module, source.value.param);
      if (!handle) return undefined;
      const value = handle.snapshot.baseValue;
      return handle.descriptor.type === 'enum' ? handle.descriptor.choices?.[value] ?? value : value;
    }
    if ('event' in source) {
      const message = lastEvents.get(eventKey(source.event.module, source.event.port));
      if (source.event.smoothMs) return smooth(source.event, performance.now()) ?? eventValue(source.event, message);
      return eventValue(source.event, message);
    }
    if ('scene' in source) return currentScene;
    const session = runtime.session;
    if (source.session === 'playing' && (session || early)) return asked() ? 1 : 0;
    if (!session) return undefined;
    const position = session.position;
    if (source.session === 'position') return position;
    const map = timeline();
    const meter = map.tempoAt(position);
    const at = map.barsBeatsTicksAt(position);
    switch (source.session) {
      case 'tempo': return meter.bpm;
      case 'bar': return at.bar;
      case 'beat': return at.beat;
      case 'beat-phase': return Math.min(1, at.tick / ticksPerBeat(meter));
      case 'bar-phase': return Math.min(1, ((at.beat - 1) * ticksPerBeat(meter) + at.tick) / ticksPerBar(meter));
    }
  };
  const holds = (condition: AppCondition): boolean => {
    const value = read(condition.from);
    if (condition.is !== undefined && value !== condition.is && !(typeof value === 'number' && typeof condition.is === 'number' && Math.abs(value - condition.is) < 1e-9)) return false;
    if (condition.above !== undefined && !(typeof value === 'number' && value > condition.above)) return false;
    if (condition.below !== undefined && !(typeof value === 'number' && value < condition.below)) return false;
    return condition.is !== undefined || condition.above !== undefined || condition.below !== undefined ? true : !!value;
  };

  // --- drawing what follows a source ------------------------------------------------------------
  const nodes = pageNodes(page);
  const texts = nodes.filter((node): node is Extract<PageNode, {type: 'text'}> => node.type === 'text' && !!node.fields?.length);
  const conditioned = nodes.filter(node => node.shownWhile);
  const moving = nodes.filter(node => node.motion?.length).map(node => {
    const element = elements.get(node.id)!;
    // Restore authored styles on adopted markup too, when an event loses
    // an argument or the user turns on reduced motion.
    const originals = new Map<string, {value: string; priority: string; active: boolean}>();
    for (const motion of node.motion!) {
      const property = motionProperty(motion);
      originals.set(property, {value: element.style.getPropertyValue(property), priority: element.style.getPropertyPriority(property), active: false});
    }
    return {node, element, originals};
  });
  /** What each text shows. */
  const drawn = new Map<string, string>();
  const drawTexts = () => {
    for (const node of texts) {
      // At once, so that a message that reads like another field's place is left as it came.
      const value = node.text.replace(/\{([A-Za-z][\w-]*)\}/g, (place, key: string) => {
        const field = node.fields!.find(item => item.key === key);
        if (!field) return place;
        // Without an index, an event written as a word is the whole message.
        return 'event' in field.from && wholeEvent(field.from.event) && field.format?.as === 'word'
          ? eventText(lastEvents.get(eventKey(field.from.event.module, field.from.event.port))) : formatAppValue(read(field.from), field.format, timeline());
      });
      if (drawn.get(node.id) === value) continue;
      drawn.set(node.id, value);
      writeText(elements.get(node.id)!, value);
    }
  };
  const scenes = pageScenes(page);
  /** Show or hide a node: a scene while it is the one shown, and either while its condition holds. */
  const drawShown = (node: PageNode) => {
    const element = elements.get(node.id)!, scene = scenes.find(item => item.node === node);
    const shown = (!scene || scene.name === currentScene) && (!node.shownWhile || holds(node.shownWhile));
    if (element.hidden === shown) element.hidden = !shown;
  };
  const drawConditions = () => conditioned.forEach(drawShown);
  const motionValue = (motion: AppMotion): number | undefined => {
    const value = read(motion.from);
    if (typeof value !== 'number') return undefined;
    const [low, high] = motion.range ?? [0, 1];
    const position = high === low ? 0 : Math.min(1, Math.max(0, (value - low) / (high - low)));
    const curved = position ** (motion.curve ?? 1);
    return motion.to[0] + (motion.to[1] - motion.to[0]) * curved;
  };
  const driven = new Set<string>();
  const drawMotion = (enabled: boolean) => {
    for (const {node, element, originals} of moving) {
      driven.clear();
      let translate: [number, number] | undefined, scale: number | undefined, rotate: number | undefined;
      for (const motion of enabled ? node.motion! : []) {
        const value = motionValue(motion);
        if (value === undefined || !Number.isFinite(value)) continue;
        if (originals.size) driven.add(motionProperty(motion));
        if (motion.property === 'opacity') element.style.opacity = String(Math.min(1, Math.max(0, value)));
        else if (motion.property === 'scale') scale = value;
        else if (motion.property === 'rotate') rotate = value;
        else if (motion.property === 'translate-x') translate = [value, translate?.[1] ?? 0];
        else if (motion.property === 'translate-y') translate = [translate?.[0] ?? 0, value];
        else if (motion.property === 'hue' || motion.property === 'background-hue') element.style.setProperty(motionProperty(motion), `hsl(${value}deg 75% 50%)`);
        else if (motion.property === 'width' || motion.property === 'height' || motion.property === 'stroke-width') element.style.setProperty(motion.property, `${Math.max(0, value)}px`);
        else if (motion.property === 'blur') element.style.filter = `blur(${Math.min(256, Math.max(0, value))}px)`;
        else if (motion.property === 'clip-inset') element.style.clipPath = `inset(${Math.min(50, Math.max(0, value))}%)`;
        else element.style.setProperty(motion.property, String(value));
      }
      if (scale !== undefined) element.style.scale = String(scale);
      if (rotate !== undefined) element.style.rotate = `${rotate}deg`;
      // Written whenever a value moves it, at rest too: a node that comes back to 0 is put back.
      if (translate) element.style.translate = `${translate[0]}px ${translate[1]}px`;
      for (const [property, original] of originals) {
        const active = driven.has(property);
        if (original.active && !active) element.style.setProperty(property, original.value, original.priority);
        original.active = active;
      }
    }
  };
  const sources: AppSource[] = [...texts.flatMap(node => node.fields!.map(field => field.from)), ...conditioned.map(node => node.shownWhile!.from), ...moving.flatMap(({node}) => node.motion!.map(motion => motion.from))];
  const smoothed = new Map<string, Map<string, Reading>>();
  for (const source of sources) if ('event' in source && source.event.smoothMs) {
    const key = eventKey(source.event.module, source.event.port);
    if (!smoothed.has(key)) smoothed.set(key, new Map());
    smoothed.get(key)!.set(JSON.stringify(source.event), source.event);
  }
  const everyFrame = sources.some(source => 'session' in source) || smoothed.size > 0 || moving.length > 0;
  const reduced = document.defaultView?.matchMedia?.('(prefers-reduced-motion: reduce)');
  const draw = () => { drawTexts(); drawConditions(); if (!reduced?.matches) drawMotion(true); };
  if (moving.length && reduced?.addEventListener) {
    const change = () => drawMotion(!reduced.matches);
    reduced.addEventListener('change', change);
    releases.push(() => reduced.removeEventListener('change', change));
  }

  // --- scenes -------------------------------------------------------------------------------------
  const fromAddress = () => {
    if (options.address === false || typeof location === 'undefined') return undefined;
    const match = /(?:^#|&)scene=([^&]+)/.exec(location.hash);
    // An address that does not read names no scene: the page starts on its first.
    try { return match ? decodeURIComponent(match[1]!) : undefined; } catch { return undefined; }
  };
  let currentScene: string | undefined = scenes.find(scene => scene.name === (options.scene ?? fromAddress()))?.name ?? scenes[0]?.name;
  const showScene = () => { for (const {node} of scenes) drawShown(node); };
  const setScene = (name: string) => {
    if (!scenes.some(scene => scene.name === name) || name === currentScene) return;
    currentScene = name;
    showScene();
    draw();
    if (options.address === false || typeof history === 'undefined' || typeof location === 'undefined') return;
    // The page's own address with another fragment: a fragment alone is read from the site's `<base>`, which may be another page.
    // A browser may take none, as Firefox does in a frame given as text (`srcdoc`), where no visitor sees one either.
    // What else the fragment holds by name is the site's, and stays; the anchor of a place does not.
    const [address, fragment = ''] = location.href.split(/#(.*)/s);
    const kept = fragment.split('&').filter(part => part.includes('=') && !part.startsWith('scene='));
    try { history.replaceState(history.state, '', `${address}#${[...kept, `scene=${encodeURIComponent(name)}`].join('&')}`); } catch { /* The scene is shown all the same. */ }
  };
  for (const scene of scenes) elements.get(scene.node.id)!.dataset.scene = scene.name;
  showScene();
  if (scenes.length && options.address !== false && typeof addEventListener === 'function') {
    // A link to a scene, or an address somebody edits. What `setScene` writes there is no such change.
    const follow = () => { const name = fromAddress(); if (name !== undefined) setScene(name); };
    addEventListener('hashchange', follow);
    releases.push(() => removeEventListener('hashchange', follow));
  }

  // A stage keeps its proportion and scales what it holds to the width it is given (DEC-142).
  const stages = nodes.filter((node): node is BoxNode => node.type === 'box' && !!node.stage);
  if (stages.length && typeof ResizeObserver === 'function') {
    const observer = new ResizeObserver(entries => {
      for (const entry of entries) {
        const node = stages.find(item => elements.get(item.id) === entry.target);
        if (node) (entry.target as HTMLElement).style.setProperty('--wm-app-stage-scale', String(entry.contentRect.width / node.stage!.width));
      }
    });
    for (const node of stages) observer.observe(elements.get(node.id)!);
    releases.push(() => observer.disconnect());
  }

  // --- actions ------------------------------------------------------------------------------------
  /** Whether `command` asks the Session to play. A toggle pauses one that was asked to already, unless that start waits for the browser's permission alone: it gets that with this press. */
  const asksToPlay = (command: AppSessionCommand): boolean => {
    const refused = runtime.session?.snapshot.waiting === true && (runtime.context?.audio.peek() as AudioContext | undefined)?.state !== 'running';
    return command === 'play' || command === 'toggle' && (!asked() || refused);
  };
  /** Command the Session: a start no earlier than clock time `time`, and none where it plays by then; a pause at the place playback has at `time`, a moment ahead or ago. */
  const sessionCommand = (command: AppSessionCommand, time?: number) => {
    const play = asksToPlay(command);
    if (!started) {
      early = play;
      draw();
      // Why an app never stands, `ready` has told already.
      void (play ? component.play() : command === 'stop' ? component.stop() : component.pause()).catch(error => component.ready.then(() => report(error), () => {}));
      return;
    }
    const session = runtime.session;
    if (!session) return;
    if (play && time !== undefined && playsBy(session, time)) return;
    // Asked for in the press itself, before anything is awaited: a browser forgets it while the Session gets ready.
    const context = play ? audioContext() : undefined;
    if (context) resumeAudioContext(context).catch(() => {});
    void (play ? session.play(time) : command === 'stop' ? session.stop() : session.pause(time)).catch(report);
  };
  const clamp = (handle: ParamHandle, value: number) => Math.min(handle.descriptor.range.max, Math.max(handle.descriptor.range.min, value));
  // --- time (DEC-143): a gesture's time on the audio clock, and an action landed on the grid ----------
  const audioContext = (): BaseAudioContext | undefined => { try { return runtime.context?.audio.prepare(); } catch { return undefined; } };
  const audioTimeOfGesture = (event?: Event): number | undefined => {
    const context = event ? audioContext() : undefined;
    return context && event ? inputClockFor(context).timeOfEvent(event) : undefined;
  };
  /**
   * What waits: an action with `at`, for the next line of the Session's grid, wherever the Session is moved until then,
   * and a Session command that a message brought, for the message's time, which it is delivered a little ahead of.
   */
  let waits: {readonly time: MusicalTimeSource; readonly grid: GridWait; readonly commands: TimedCommands} | undefined;
  const letGo = () => { waits?.grid.clear(); waits?.commands.clear(); waits = undefined; };
  releases.push(letGo);
  const waiting = () => {
    const context = audioContext(), time = musical();
    if (waits && waits.time === time) return waits;
    // Another Session took its place, with its project: nothing of the old one waits.
    letGo();
    if (!context || !time) return undefined;
    const clock = messageClockFor(context);
    return waits = {time, grid: new GridWait(time, clock), commands: new TimedCommands(clock)};
  };
  /**
   * Do `work` on the next line of `at`, there or after clock time `from`, with the line's time: a little ahead of it, so
   * that sound can be scheduled, or, for a command to the Session, a hair before it, so that nothing of that line sounds
   * first. False where nothing is to be waited for: without `at`, while the Session does not play, and in a loop without
   * such a line.
   */
  const lands = (at: AppGrid | undefined, from: number | undefined, due: boolean, work: (time: number) => void): boolean => {
    const wait = at && waiting(), now = wait ? audioContext()!.currentTime : 0;
    return !!wait && !!wait.grid.add(at, time => { if (!destroyed) { try { work(time); } catch (error) { report(error); } } }, {from: Math.max(from ?? now, now), due});
  };
  // A browser opens a file dialog, and starts sound, for a gesture, and a finger's counts as it lifts, since its start
  // may be a scroll's: a document action asked for by one that has only gone down waits for that.
  const fingers = new Set<number>(), lifted: (() => void)[] = [];
  const whenLifted = (work: () => void) => {
    if (fingers.size && !document.defaultView?.navigator.userActivation?.isActive) lifted.push(work); else work();
  };
  if (interactions.some(item => item.do.some(action => 'document' in action))) {
    const touched = (event: PointerEvent) => {
      if (event.type === 'pointerdown') { if (event.pointerType === 'touch' || event.pointerType === 'pen') fingers.add(event.pointerId); return; }
      if (!fingers.delete(event.pointerId)) return;
      if (event.type === 'pointerup') for (const work of lifted.splice(0)) work();
      else if (!fingers.size) lifted.length = 0;
    };
    for (const type of ['pointerdown', 'pointerup', 'pointercancel'] as const) {
      document.addEventListener(type, touched, true);
      releases.push(() => document.removeEventListener(type, touched, true));
    }
  }
  /** Do an action, for clock time `time`: a gesture's, or, with `told`, the one of the message that asked for it. */
  const act = (action: AppAction, time?: number, told = false): void => {
    try {
      if ('send' in action) {
        const port = runtime.getModule(action.send.module)?.ports?.().find(item => item.id === action.send.port) as unknown as {receive?(value: Message): void} | undefined;
        if (!port?.receive) throw new Error(`${action.send.module} has no inlet ${action.send.port}.`);
        const parsed = parseMessage(action.send.text);
        // What a gesture sends carries the gesture's time; one landed on the grid, the grid line's.
        if (!lands(action.at, time, false, line => port.receive!({...parsed, time: line}))) port.receive(time !== undefined ? {...parsed, time} : parsed);
      } else if ('set' in action) {
        const handle = param(action.set.module, action.set.param);
        if (handle) handle.setBaseValue(clamp(handle, action.to));
      } else if ('step' in action) {
        const handle = param(action.step.module, action.step.param);
        if (handle) handle.setBaseValue(clamp(handle, handle.snapshot.baseValue + action.by));
      } else if ('toggle' in action) {
        const handle = param(action.toggle.module, action.toggle.param);
        if (handle) {
          const {min, max} = handle.descriptor.displayRange ?? handle.descriptor.range;
          handle.setBaseValue(handle.snapshot.baseValue > min ? min : max);
        }
      } else if ('session' in action) {
        const {session: command, at} = action, session = runtime.session;
        // What waits is for the Session it was asked of, not for one that takes its place.
        const run = (when?: number) => { if (runtime.session === session) sessionCommand(command, when); };
        if (lands(at, time, true, run)) return;
        // Whether a toggle starts or pauses is the Session's state when it acts.
        const start = asksToPlay(command), wait = told ? waiting() : undefined;
        if (wait) wait.commands.run({start, run}, time); else run();
      } else if ('scene' in action) setScene(action.scene);
      else if ('document' in action) whenLifted(() => options.inTurn([action]));
    } catch (error) { report(error); }
  };
  const run = (interaction: AppInteraction, message?: Message, time?: number) => {
    if (!passesFilter(message, interaction.when)) return;
    const at = time ?? message?.time, told = time === undefined && message?.time !== undefined, asks = interaction.do.findIndex(action => 'document' in action);
    for (const action of asks < 0 ? interaction.do : interaction.do.slice(0, asks)) act(action, at, told);
    if (asks < 0) return;
    const rest = interaction.do.slice(asks), ask = () => whenLifted(() => options.inTurn(rest));
    // What a project sends by itself as it starts, the project it opens would send again. An event that comes later
    // leaves the browser its turn, for the same reason.
    if (!message) ask();
    else if (started) setTimeout(() => { if (!destroyed) ask(); });
    else report(new Error(`The interaction ${interaction.id} asks for a document as the project starts, and that was left out: a project opened so would ask for the next one, without end. A press, a key or a later event can ask for it.`));
  };

  // --- gestures and keys --------------------------------------------------------------------------
  const pressable = new Set(interactions.flatMap(item => 'press' in item.on ? [item.on.press] : 'release' in item.on ? [item.on.release] : []));
  const press = (id: string, time?: number) => { for (const item of interactions) if ('press' in item.on && item.on.press === id) run(item, undefined, time); };
  const release = (id: string, time?: number) => { for (const item of interactions) if ('release' in item.on && item.on.release === id) run(item, undefined, time); };
  /** Whether a node shows text, or a picture with a description: a button is called by that, its values as they are included. */
  const speaks = (node: PageNode) => pageNodes(node).some(item => item.type === 'text' ? !!item.text.trim() : item.type === 'image' && !!item.alt);
  for (const id of pressable) {
    const element = elements.get(id);
    const node = nodes.find(item => item.id === id);
    if (!element || !node) continue;
    element.setAttribute('role', 'button');
    element.tabIndex = 0;
    if (node.label || !speaks(node)) element.setAttribute('aria-label', nodeLabel(node));
    // The pointers and the key that went down on the node and have not come up: each press has its release.
    const pointers = new Set<number>();
    let keyHeld = false;
    /** What an event passed inside the node, the node last. */
    const within = (event: Event) => { const path = event.composedPath(); return path.slice(0, path.indexOf(element) + 1).filter((target): target is Element => target instanceof Element); };
    // Leave a component's own controls (including ones in a shadow tree) in charge.
    const ofControl = (inside: readonly Element[]) => inside.some(target => target !== element && (isEditable(target) || target.matches(CONTROLS)));
    const down = (event: PointerEvent) => {
      if (event.button !== 0 || event.defaultPrevented) return;
      const inside = within(event);
      if (ofControl(inside)) return;
      pointers.add(event.pointerId);
      // The pointer is the node's until it comes up, over a frame of the page too, whose own page would hear that in its
      // place. A component follows the pointers on its face itself.
      if (!inside.some(target => target.hasAttribute('data-wm-component'))) { try { inside[0]?.setPointerCapture?.(event.pointerId); } catch { /* It has gone, or a script made it. */ } }
      press(id, audioTimeOfGesture(event));
    };
    const up = (event: PointerEvent) => { if (event.button === 0 && pointers.delete(event.pointerId)) release(id, audioTimeOfGesture(event)); };
    // A pointer let go off the node, or taken by the browser for a scroll, releases what it pressed.
    const away = (event: PointerEvent) => { if (pointers.delete(event.pointerId)) release(id, audioTimeOfGesture(event)); };
    // A press that moves on a picture would become a drag of it, for which the browser takes the pointer, WebKit without a
    // word of it. What a component offers to be dragged may be, and the press ends there.
    const dragged = (event: DragEvent) => {
      if (!pointers.size || event.defaultPrevented) return;
      if (!within(event).some(target => target.getAttribute('draggable') === 'true')) { event.preventDefault(); return; }
      for (const pointer of [...pointers]) if (pointers.delete(pointer)) release(id, audioTimeOfGesture(event));
    };
    const keyDown = (event: KeyboardEvent) => {
      if (event.composedPath()[0] !== element || event.key !== 'Enter' && event.key !== ' ' || event.altKey || event.ctrlKey || event.metaKey) return;
      // Each repeat of a held key as well, which would scroll the page: a button's does not.
      event.preventDefault();
      if (event.repeat) return;
      keyHeld = true;
      press(id, audioTimeOfGesture(event));
    };
    const keyUp = (event: KeyboardEvent) => { if (keyHeld && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); keyHeld = false; release(id, audioTimeOfGesture(event)); } };
    // A click no pointer made, as a screen reader and voice control make one, is a whole press.
    const click = (event: MouseEvent) => {
      if (event.detail !== 0 || event.defaultPrevented || pointers.size || keyHeld || ofControl(within(event))) return;
      const time = audioTimeOfGesture(event);
      press(id, time); release(id, time);
    };
    // A node that loses the focus with its key down hears no key come up.
    const blur = (event: FocusEvent) => { if (keyHeld) { keyHeld = false; release(id, audioTimeOfGesture(event)); } };
    element.addEventListener('pointerdown', down); element.addEventListener('pointerup', up);
    document.addEventListener('pointerup', away); document.addEventListener('pointercancel', away);
    element.addEventListener('dragstart', dragged); element.addEventListener('click', click);
    element.addEventListener('keydown', keyDown); element.addEventListener('keyup', keyUp); element.addEventListener('blur', blur);
    const stopTab = letTabLeave(element, true);
    releases.push(() => {
      stopTab();
      element.removeEventListener('pointerdown', down); element.removeEventListener('pointerup', up);
      document.removeEventListener('pointerup', away); document.removeEventListener('pointercancel', away);
      element.removeEventListener('dragstart', dragged); element.removeEventListener('click', click);
      element.removeEventListener('keydown', keyDown); element.removeEventListener('keyup', keyUp); element.removeEventListener('blur', blur);
      for (const name of ['role', 'tabindex', 'aria-label']) element.removeAttribute(name);
    });
  }
  const keyed = interactions.filter(item => 'key' in item.on);
  if (keyed.length) {
    const onKey = (event: KeyboardEvent) => {
      // A key held with Command, Control or Alt is the browser's or the system's shortcut, not the page's.
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || isTyping(event)) return;
      const matched = keyed.filter(item => keyMatches((item.on as {key: string}).key, event));
      if (!matched.length) return;
      event.preventDefault();
      // What a held key repeats does nothing, the browser's own scrolling included.
      if (event.repeat) return;
      const time = audioTimeOfGesture(event);
      // Without the focus in the app its component hears no key, and this one may be the first press on the page.
      pressComponent(component);
      for (const item of matched) run(item, undefined, time);
    };
    document.addEventListener('keydown', onKey);
    releases.push(() => document.removeEventListener('keydown', onKey));
  }

  // --- wiring to the running project --------------------------------------------------------------
  // A binding may update a parameter while its message is still being
  // delivered. Removing a pending listener then loses that very message.
  // The page's sources are fixed. Rebind only when their handles change.
  const wired = new Map<string, {source: object; stop: () => void}>();
  function follow<T extends object>(key: string, source: T | undefined, listen: (source: T) => (() => void) | undefined): void {
    const previous = wired.get(key);
    if (previous?.source === source) return;
    if (previous) {
      wired.delete(key);
      previous.stop();
    }
    if (source) {
      const stop = listen(source);
      if (stop) wired.set(key, {source, stop});
    }
  }
  const wire = () => {
    const watch = (module: string, port: string) => {
      const key = eventKey(module, port);
      const output = runtime.getModule(module)?.ports?.().find(item => item.id === port) as unknown as {subscribe?(listener: (value: Message) => void): () => void} | undefined;
      follow(`event:${key}`, output, outlet => outlet.subscribe?.(message => {
        lastEvents.set(key, message);
        const readings = smoothed.get(key);
        if (readings) {
          const now = performance.now();
          for (const [id, event] of readings) {
            const to = eventValue(event, message);
            if (typeof to !== 'number') ramps.delete(id);
            else if (ramps.get(id)?.to !== to) ramps.set(id, {from: smooth(event, now) ?? to, to, start: now});
          }
        }
        for (const item of interactions) if ('event' in item.on && item.on.event.module === module && item.on.event.port === port) run(item, message);
        draw();
      }));
    };
    for (const item of interactions) if ('event' in item.on) watch(item.on.event.module, item.on.event.port);
    for (const source of sources) {
      if ('event' in source) watch(source.event.module, source.event.port);
      if ('value' in source) {
        const {module, param: id} = source.value;
        follow(`value:${eventKey(module, id)}`, param(module, id), handle => handle.subscribe(draw));
      }
    }
    draw();
  };
  let frame = 0;
  const loop = () => { if (destroyed) return; draw(); frame = requestAnimationFrame(loop); };
  // The runtime tells of a restored project before anything in it acts, so what its load bangs send is heard here too.
  releases.push(runtime.subscribe(() => { if (!destroyed && runtime.session) wire(); }));
  const ready = component.ready.then(() => {
    if (destroyed) return;
    started = true; early = false;
    wire();
    if (everyFrame && typeof requestAnimationFrame === 'function') frame = requestAnimationFrame(loop);
  });
  // Of a project that is not ready its component has told already, and here unless the host gave its errors a place of their own.
  ready.catch(error => component.ready.then(() => report(error), () => { if (options.component?.onError) report(error); }));

  const handle: MountedApp = {
    component, ready, page, project, root,
    get scene() { return currentScene; },
    setScene, press, release, act, read,
    async save() {
      const saved = await component.save();
      return {...saved, layout: {...saved.layout, page: kept as never}};
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      if (frame && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(frame);
      for (const {stop} of [...wired.values()]) { try { stop(); } catch (error) { report(error); } }
      wired.clear();
      undo(releases, report);
    },
  };
  return handle;
}

type Takes = ReadonlyMap<string, AudioBuffer>;
/** What an app is mounted from: a project and its takes. One that comes back has the scene it was on, and its Session stands where it stood. */
interface Mounting { readonly project: unknown; readonly takes: Takes; readonly scene?: string; readonly back?: boolean }

type DocumentAction = Extract<AppAction, {document: unknown}>['document'];
/** What a document action that fails is told as, before the reason. */
const DOCUMENT_FAILS: Readonly<Record<DocumentAction, string>> = {
  save: 'The document cannot be saved', open: 'The document cannot be opened', new: 'A new document cannot be started', 'export-audio': 'The app cannot be exported as audio',
};

/** Undo what was done, the last of it first. */
function undo(releases: (() => void)[], report: (error: unknown) => void): void {
  for (const release of releases.splice(0).reverse()) { try { release(); } catch (error) { report(error); } }
}

/** The frames an export's tap is handed at a time. */
const EXPORT_BLOCK = 4096;
/** How long an export waits, past its end, for the frames a tap still holds, in seconds. */
const EXPORT_GRACE = 1;

/** How long an export plays by default: to the end of the longest arrangement in seconds the project holds, or 30 s. */
function exportLength(project: ModuleProject): number {
  let longest = 0;
  for (const module of project.modules) {
    const sequence = (module.config as {sequence?: Sequence}).sequence;
    if (!sequence || sequence.unit !== 'seconds' || !Array.isArray(sequence.tracks)) continue;
    try { longest = Math.max(longest, sequenceEnd(sequence)); } catch { /* A sequence that does not read sets no length. */ }
  }
  return longest > 0 ? longest : 30;
}

/**
 * Mount an app's page over its project (DEC-092, DEC-142) and keep what its
 * user makes (DEC-146): see {@link AppHandle}. `project` is the project or
 * its JSON text, its page in `layout.page`; without one its components stand
 * in a column.
 *
 * Mount only projects you trust. The page and its style sheet are read as
 * untrusted data, but the project's scripts, drawings and processors are code,
 * which runs with the rights of your site. Show a stranger's in a sandboxed
 * frame of another origin.
 */
export function mountApp(host: HTMLElement, project: unknown, options: MountAppOptions = {}): AppHandle {
  /** The app as it was given: what a new document is, and what comes back while none has been ready. */
  const given: Mounting = {project: fromJson(project), takes: new Map()};
  // One audio environment for every document mounted here: takes stay valid, and no new context waits for a gesture.
  const lent = options.component?.audio;
  const audio = lent ?? new ModuleAudioEnvironment();
  // Everything the app plays passes this node, which an export taps.
  let master: GainNode | undefined;
  const destination = () => {
    const context = audio.prepare();
    if (!master) { master = context.createGain(); master.connect(options.component?.destination?.() ?? context.destination); }
    return master;
  };
  /** Let go of the audio: the node the app's output passed, and the environment when it is the app's own. */
  const leaveAudio = () => { master?.disconnect(); if (!lent) audio.dispose(); };
  let current!: MountedApp;
  let exporting = false;
  let destroyed = false;
  /** How many pages are being put in their place just now. */
  let placing = 0;
  /**
   * `tell`, for what goes wrong while a page is put in its place, once that
   * is done: a host that hears of it has the app by then, and may end it or
   * open another document there and then.
   */
  const later = (tell: (error: unknown) => void) => (error: unknown) => {
    if (placing) queueMicrotask(() => { if (!destroyed) tell(error); }); else tell(error);
  };
  const report = later(error => { if (options.onError) options.onError(error); else console.error(error); });

  // --- takes ----------------------------------------------------------------------------------------
  // A take no module declares is the document's it was written under (DEC-146): what was written since a document was
  // mounted goes when another takes its place, and what was there before the app — a host's own buffers — stays.
  let found = new Map<string, {readonly revision: number; readonly own?: AudioBuffer}>();
  /** The names of the takes the document brought, each of which `keeper` has over what was there. */
  let brought: readonly string[] = [];
  const keeper = {};
  const takeStore = () => { const context = audio.peek(); return context ? sharedBuffersFor(context) : undefined; };
  /** The names written since the document was mounted: its takes. */
  const takenNames = (store: SharedBuffers) => store.names().filter(item => store.edited(item) && store.revision(item) > (found.get(item)?.revision ?? 0));
  const markTakes = () => { const store = takeStore(); found = new Map((store?.names() ?? []).map(item => [item, {revision: store!.revision(item), own: store!.declared(item) ? undefined : store!.get(item)}])); };
  const forgetTakes = () => {
    const store = takeStore();
    if (!store) return;
    for (const item of brought) store.release(item, keeper);
    brought = [];
    for (const item of takenNames(store)) {
      const own = found.get(item)?.own;
      // What another app or a component declares is that one's, with what was recorded into it.
      if (own && !store.declared(item)) store.set(item, own); else store.forget(item);
    }
  };
  /** Ends the watch over the takes of the document that is being mounted, once that stands or has been given up. */
  let settleTakes = (_stands: boolean) => {};
  /**
   * Put a document's takes into their buffers before its project is built.
   * A module that declares one makes samples of its own as it is created, so
   * the take is put there as well, and is there before anything acts.
   */
  const putTakes = (takes: Takes) => {
    if (!takes.size) return;
    const store = sharedBuffersFor(audio.prepare());
    brought = [...takes.keys()];
    const stops = [...takes].map(([item, buffer]) => {
      store.cover(item, keeper, buffer);
      return store.subscribe(item, () => { if (store.get(item) && !store.edited(item)) store.set(item, buffer); });
    });
    settleTakes = stands => {
      settleTakes = () => {};
      for (const stop of stops) stop();
      // The take of a name a module declares is in that module's buffer by now, and goes with it.
      for (const item of takes.keys()) if (!stands || store.declared(item)) store.release(item, keeper);
    };
  };

  const nameOf = (project: ModuleProject) => options.name ?? project.id ?? 'app';
  // Without a host's own handling, the page's document actions are the app's (DEC-146). Each gives whether it came
  // about: a choice may be cancelled, and a document overtaken by a newer one.
  const runDocument = async (action: DocumentAction): Promise<boolean> => {
    // As the app was given, a page that does not read included.
    if (action === 'new') return (await open(() => given)).status === 'committed';
    if (action === 'export-audio') {
      // Named for the app it plays, which another document may have replaced by the time it ends.
      let name!: string;
      const played = await exportAudio({}, app => { name = nameOf(app.project); });
      if (!destroyed) downloadFile(played, `${fileName(name)}.wav`, 'audio/wav', host.ownerDocument);
      return true;
    }
    if (!options.store) throw new Error(`The page asks to ${action} a document, and the app was given no store.`);
    if (action === 'save') {
      const saved = await outer.document();
      await options.store.save(saved, nameOf(saved.project));
      return true;
    }
    const opened = await options.store.open();
    return opened !== undefined && !destroyed && (await outer.load(opened)).status === 'committed';
  };
  // One that fails says so in words for the person who asked for it; once the app has ended there is nobody to tell.
  const handleDocument = async (action: DocumentAction): Promise<boolean> => {
    try { return await runDocument(action); } catch (error) {
      if (destroyed) return false;
      throw error instanceof AppDocumentError ? error : new AppDocumentError(`${DOCUMENT_FAILS[action]}. ${reasonOf(error)}`, {cause: error});
    }
  };
  /**
   * Do what a page's list asks for from its first document action on, each
   * action once the one before it has ended, after a document it opened to
   * that one. An action that fails, or does not come about, ends the list,
   * so that what is to be kept is kept before it goes; and so does a document
   * that somebody else mounts meanwhile, which the list is not for.
   */
  const inTurn = (actions: readonly AppAction[]) => {
    (async () => {
      let app = current;
      for (const action of actions) {
        if (destroyed || app !== current) return;
        if (!('document' in action)) { app.act(action); continue; }
        if (options.document) await options.document(action.document, outer);
        else if (!await handleDocument(action.document)) return;
        if (action.document === 'open' || action.document === 'new') app = current;
      }
    })().catch(report);
  };
  const settings: PageOptions = {...options, onError: report, inTurn,
    component: {...options.component, audio, destination, ...(options.component?.onError ? {onError: later(options.component.onError)} : {})}};

  /** Export what the app plays; `begins` is told which app that is. */
  const exportAudio = async (choice: AppExportOptions = {}, begins: (app: MountedApp) => void = () => {}): Promise<ArrayBuffer> => {
    if (exporting) throw new Error('An export is already under way.');
    exporting = true;
    try {
      // Asked for in the press itself: a browser forgets it while the app is still being made ready.
      const context = audio.prepare() as AudioContext, running = resumeAudioContext(context);
      running.catch(() => {});
      let app: MountedApp;
      do { app = await standingApp(); await app.ready; await running; } while (app !== current);
      if (destroyed) throw new Error('The app is destroyed.');
      begins(app);
      /** Whether the app that plays has gone, with the page or for another document: what it played until then is kept. */
      const gone = () => destroyed || current !== app;
      const session = app.component.runtime.session;
      if (!session) throw new Error('The app has no Session to play.');
      const from = Math.max(0, choice.from ?? 0);
      const seconds = Math.max(0.05, choice.seconds ?? exportLength(app.component.runtime.exportProject()));
      const frames = Math.max(1, Math.round(seconds * context.sampleRate));
      const channels = [new Float32Array(frames), new Float32Array(frames)];
      const rate = context.sampleRate;
      let written = 0;
      // A tap on the app's output. Its blocks follow one another without a gap, but a tap hands each over late, by
      // how much is the browser's: so the tap also hears a mark that starts at a known time, on a channel of its
      // own, and where the mark begins in what the tap heard says when each of its frames sounded.
      const tap = context.createScriptProcessor(EXPORT_BLOCK, 3, 2);
      const silent = context.createGain();
      silent.gain.value = 0;
      // As the speakers hear it: an app that plays one channel is heard in both.
      const stereo = context.createGain();
      stereo.channelCount = 2;
      stereo.channelCountMode = 'explicit';
      stereo.channelInterpretation = 'speakers';
      const split = context.createChannelSplitter(2);
      const join = context.createChannelMerger(3);
      const mark = context.createConstantSource();
      const markAt = context.currentTime + 0.1;
      /** Frames the tap has handed over, the frame among them where the mark begins, and the one the export begins at. */
      let heard = 0, markFrame: number | undefined, origin: number | undefined;
      let start: number | undefined, firstPlayback: number | undefined;
      /** Blocks heard before it was known where the export begins among them. */
      const held: {at: number; left: Float32Array; right: Float32Array}[] = [];
      const keep = (at: number, left: Float32Array, right: Float32Array) => {
        const from = at - origin!;
        for (let index = Math.max(0, -from); index < left.length && from + index < frames; index++) {
          channels[0]![from + index] = left[index]!;
          channels[1]![from + index] = right[index]!;
        }
        written = Math.max(written, Math.min(frames, from + left.length));
      };
      /** Once the mark was heard and the Session has started, the export's first frame is known: place what was held. */
      const settle = (): void => {
        if (origin !== undefined || start === undefined) return;
        if (markFrame !== undefined) origin = markFrame + Math.round((start - markAt) * rate);
        // No mark within a second of when it was due: a tap that cannot carry one. Its blocks are then placed by
        // when it says they play, two blocks after they sounded, as the browsers that say so hand them over.
        else if (firstPlayback !== undefined && heard > Math.round((markAt - firstPlayback + 1) * rate) + 2 * EXPORT_BLOCK) {
          origin = Math.round((start - firstPlayback) * rate) + 2 * EXPORT_BLOCK;
        }
        if (origin === undefined) return;
        for (const block of held.splice(0)) keep(block.at, block.left, block.right);
      };
      tap.onaudioprocess = event => {
        const block = event.inputBuffer;
        firstPlayback ??= event.playbackTime;
        const left = block.getChannelData(0), right = block.getChannelData(Math.min(1, block.numberOfChannels - 1));
        if (markFrame === undefined && block.numberOfChannels > 2) {
          const sign = block.getChannelData(2);
          for (let index = 0; index < sign.length; index++) if (sign[index]! > 0.5) { markFrame = heard + index; break; }
        }
        const at = heard;
        heard += block.length;
        settle();
        if (origin !== undefined) keep(at, left, right);
        // The tap's buffers are its own to use again: what is held is a copy.
        else held.push({at, left: left.slice(), right: right.slice()});
      };
      const node = destination();
      node.connect(stereo);
      stereo.connect(split);
      split.connect(join, 0, 0);
      split.connect(join, 1, 1);
      mark.connect(join, 0, 2);
      join.connect(tap);
      tap.connect(silent).connect(context.destination);
      mark.start(markAt);
      try {
        // One that goes takes its Session along: what is still asked of it then fails, and ends the export as well.
        await session.pause();
        await session.seek(from);
        await session.play();
        // Where playback begins on the clock is the Session's to say: a position in a loop comes again and again.
        start = session.snapshot.paused ? context.currentTime : session.scheduling.snapshot.originTime;
        settle();
        await new Promise<void>(resolve => {
          const check = () => {
            const done = context.currentTime - start!;
            choice.onProgress?.(Math.min(seconds, Math.max(0, done)));
            // Done once every frame has been handed over; a tap that stopped handing them over is not waited for.
            if (gone() || choice.signal?.aborted || (written >= frames && done >= seconds) || done >= seconds + EXPORT_GRACE) resolve();
            else setTimeout(check, 100);
          };
          check();
        });
        await session.pause();
      } catch (error) {
        if (!gone()) throw error;
      } finally {
        tap.onaudioprocess = null;
        try { mark.stop(); } catch { /* Never started. */ }
        for (const [source, target] of [[node, stereo], [stereo, split], [split, join], [mark, join], [join, tap]] as const) {
          try { source.disconnect(target); } catch { /* Already apart. */ }
        }
        tap.disconnect();
        silent.disconnect();
      }
      const kept = choice.signal?.aborted || gone() ? Math.max(1, written) : frames;
      return serializeWav(channels.map(channel => channel.subarray(0, kept)), context.sampleRate);
    } finally { exporting = false; }
  };

  // --- what is mounted, and what takes its place ------------------------------------------------------
  /** The node after the app in its host, before which the next page goes. */
  let following: ChildNode | null = null;
  /** Counts what was mounted: what is called in the middle of it, a plugin or a listener of the host's, may end the app or mount another. */
  let turns = 0;
  /** Mount `next` in place of what is mounted. One that throws leaves nothing of itself. */
  const mount = (next: Mounting) => {
    const first = !current, turn = ++turns;
    /** Whether that has happened meanwhile. */
    const passed = () => destroyed || turn !== turns;
    const releases: (() => void)[] = [];
    placing++;
    try {
      if (current) {
        if (current.root.parentNode === host) following = current.root.nextSibling;
        current.destroy();
        if (passed()) return;
        // The buffers its modules declared went with them; the takes nobody declares go here, so none is heard in, or
        // saved with, the document that takes its place.
        settleTakes(false);
        forgetTakes();
      }
      markTakes();
      putTakes(next.takes);
      const made = mountPage(host, next.project, next.back ? {...settings, scene: next.scene ?? settings.scene, component: {...settings.component, keepPosition: true}} : settings,
        outer, {adopt: first, before: following?.parentNode === host ? following : null}, releases);
      if (passed()) made.destroy(); else current = made;
    } catch (error) {
      undo(releases, report);
      if (!passed()) settleTakes(false);
      throw error;
    } finally { placing--; }
  };
  /** Read a document, or a project, whole: its project, its page and every take decoded. Throws what is wrong with it, before anything is let go. */
  const readWhole = (input: unknown): Mounting => {
    const next = fromJson(input);
    const document = (next as {schema?: unknown} | null | undefined)?.schema === APP_DOCUMENT_SCHEMA ? parseAppDocument(next) : undefined;
    let project: ModuleProject;
    try {
      project = document?.project ?? parseModuleProject(next);
      if (project.layout.page !== undefined) parseAppPage(project.layout.page);
    } catch (error) { throw new AppDocumentError(`${document ? 'The document\'s page' : 'The project'} does not read: ${reasonOf(error)}`, {cause: error}); }
    const takes = new Map((document?.takes ?? []).map(take => {
      try {
        const {channelData, sampleRate} = parseWav(base64ToBytes(take.wav).buffer);
        const buffer = audio.prepare().createBuffer(Math.max(1, channelData.length), Math.max(1, channelData[0]?.length ?? 1), sampleRate);
        channelData.forEach((data, channel) => buffer.copyToChannel(new Float32Array(data), channel));
        return [take.name, buffer] as const;
      } catch (error) { throw new AppDocumentError(`The recording ${take.name} in the document does not read: ${reasonOf(error)}`, {cause: error}); }
    }));
    return {project, takes};
  };
  /** Ends the load under way as superseded: a newer one, or `destroy()`, has come. */
  let overtake = () => {};
  /** Settles, and never rejects, once the load under way has ended; there is none otherwise. */
  let loading: Promise<void> | undefined;
  /** What is being read of the app that stands, none of which rejects: the app is let go once it has been. */
  const reads = new Set<Promise<void>>();
  /** Whether `current` became ready, so that it is what comes back when the document that takes its place does not. */
  let stands = false;
  /** The last app that was ready, as it stood when another took its place. It and its takes are kept until one is ready again. */
  let standing = given;
  /** `current` is ready, and what is asked of the app from here on is asked of it. */
  const stand = () => { settleTakes(true); standing = given; stands = true; loading = undefined; };
  /** The app as it stands. One whose state cannot be saved comes back as it was given. */
  const asItStands = async (): Promise<Mounting> => {
    const app = current;
    const project = await app.save().catch(() => app.project);
    const store = takeStore();
    return {project, takes: new Map(store ? takenNames(store).map(item => [item, store.get(item)!] as const) : []), scene: app.scene, back: true};
  };
  const replace = async (next: Mounting): Promise<AppLoadResult> => {
    overtake();
    let late = false;
    const overtaken = new Promise<undefined>(resolve => { overtake = () => { late = true; resolve(undefined); }; });
    const superseded: AppLoadResult = Object.freeze({status: 'superseded'});
    if (stands) {
      // What was asked of the app before is answered by it: that is read first.
      const state = await Promise.race([Promise.all(reads).then(asItStands), overtaken]);
      if (late || !state) return superseded;
      standing = state;
      stands = false;
    }
    try {
      mount(next);
      await Promise.race([current.ready, overtaken]);
    } catch (error) {
      if (late) return superseded;
      // It read, and did not become ready: the last app that was comes back. When that does not either, its page says so.
      try { mount(standing); } catch (failure) { report(failure); throw error; }
      const back = await Promise.race([current.ready.then(() => true, () => false), overtaken]);
      if (back && !late) stand();
      throw error;
    }
    if (late) return superseded;
    stand();
    return Object.freeze({status: 'committed'});
  };
  /** Do `work`, which makes an app ready. Whoever asks for the app that stands waits until it has ended. */
  const underWay = async <T>(work: () => Promise<T>): Promise<T> => {
    let end!: () => void;
    // Before the work: a load made in the middle of it is the one to wait for.
    const own = loading = new Promise<void>(resolve => { end = resolve; });
    try { return await work(); } finally {
      if (loading === own) loading = undefined;
      end();
    }
  };
  /** Open what `next` gives in place of the app. */
  const open = async (next: () => Mounting): Promise<AppLoadResult> => {
    if (destroyed) throw new Error('The app is destroyed.');
    const made = next();
    return underWay(() => replace(made));
  };
  /** The app that stands, once no load is under way. */
  const standingApp = async (): Promise<MountedApp> => {
    while (loading) await loading;
    if (destroyed) throw new Error('The app is destroyed.');
    return current;
  };
  /**
   * `read` given the project of the app that stands, so that what it reads
   * beside the project is of the same app. That is the app it was asked of:
   * a load that comes afterwards waits for it.
   */
  const ofStanding = async <T>(read: (project: ModuleProject) => T): Promise<T> => {
    while (loading) await loading;
    if (destroyed) throw new Error('The app is destroyed.');
    let end!: () => void;
    const reading = new Promise<void>(resolve => { end = resolve; });
    reads.add(reading);
    try {
      const project = await current.save();
      if (!destroyed) return read(project);
    } catch (error) { if (!destroyed) throw error; } finally { reads.delete(reading); end(); }
    throw new Error('The app is destroyed.');
  };

  const outer: AppHandle = {
    get component() { return current.component; },
    get ready() { return current.ready; },
    get page() { return current.page; },
    get scene() { return current.scene; },
    setScene: scene => current.setScene(scene),
    press: node => current.press(node),
    release: node => current.release(node),
    act: action => current.act(action),
    read: source => current.read('event' in source ? readSource(source) : source),
    save: () => ofStanding(project => project),
    document: () => ofStanding(project => {
      // A take is a named buffer recorded or written since it was made; one loaded from an asset is in the project
      // already, and one that was there before the app is the host's.
      const store = takeStore();
      const takes = store ? takenNames(store).map(item => {
        const buffer = store.get(item)!;
        const data = Array.from({length: buffer.numberOfChannels}, (_, channel) => buffer.getChannelData(channel));
        return {name: item, wav: bytesToBase64(serializeWav(data, buffer.sampleRate))};
      }) : [];
      return parseAppDocument({schema: APP_DOCUMENT_SCHEMA, version: APP_DOCUMENT_VERSION, project, takes});
    }),
    load: next => open(() => readWhole(next)),
    exportAudio: choice => exportAudio(choice),
    destroy() {
      if (destroyed) return;
      destroyed = true;
      overtake();
      standing = given;
      current.destroy();
      settleTakes(false);
      leaveAudio();
    },
  };
  try { mount(standing); } catch (error) { destroyed = true; leaveAudio(); throw error; }
  // The first app is under way as a document is: until it is ready, or another takes its place.
  const first = current;
  underWay(() => Promise.race([first.ready.then(() => { if (first === current) stand(); }), new Promise<void>(resolve => { overtake = resolve; })])).catch(() => { /* Reported by the page. */ });
  return outer;
}
