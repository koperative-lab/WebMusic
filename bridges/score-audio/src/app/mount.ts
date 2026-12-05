// mountApp (DEC-142): an app's page, live. It draws the page's boxes, text and
// images, mounts the app's project through `mountComponent` with each
// component in its place, and runs what the page says: text that shows
// values and events, nodes that are pressed, keys, interactions whose actions
// send, set, step and toggle, command the Session and change scene, nodes
// shown while a value is in a state, scenes, and motion that follows a value
// each frame. A page written out by `appPageSource` is adopted where it
// stands, so an exported page is the same page before and after its script.
//
// Ownership: the handle owns the elements it made, the component it mounted,
// every subscription and listener and its frame loop, and releases them in
// `destroy()`, which is repeatable. Markup it adopted is left in place.

import {gridSeconds, nextGridLine} from '@webmusic/kernel/message';
import {inputClockFor} from '@webmusic/kernel/transport';
import {MUSICAL_TIME, messageClockFor, parseMessage, type Message, type ModuleProject, type ParamHandle, type ProjectAssetReference, type ProjectModuleRecord} from '@webmusic/kernel/module';
import {barsBeatsTicksAt} from '@webmusic/kernel/transport';
import {componentPorts} from '../component/manifest';
import {createStyleAssets} from '../component/style-assets';
import {mountComponent, type ComponentHandle, type MountComponentOptions} from '../component/mount';
import {
  isImageSource, isNodeStyle, nodeLabel, pageNodes, pageScenes, parseAppPage,
  type AppAction, type AppCondition, type AppFormat, type AppGrid, type AppInteraction, type AppMotion, type AppPage, type AppSource, type BoxNode, type ImageNode, type PageNode,
} from './page';

/** The rules every app page needs, in an editor and in an exported page alike. */
export const APP_PAGE_CSS = `[data-wm-app] { container-type: inline-size; }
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
[data-node][role="button"] { cursor: pointer; }
[data-node][role="button"]:focus-visible { outline: 2px solid var(--wm-foreground, currentColor); outline-offset: 2px; }
[data-wm-app] [hidden] { display: none !important; }`;

/** A page as plain markup: what `appPageSource` writes and `mountApp` adopts. Text fields are written as their keys until the script runs. */
export function appPageMarkup(page: AppPage): string {
  const text = (value: string) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const attribute = (value: string) => text(value).replace(/"/g, '&quot;');
  const write = (node: PageNode, depth: number): string => {
    const pad = '  '.repeat(depth);
    const attributes = Object.entries(nodeAttributes(node)).map(([name, value]) => ` ${name}="${attribute(value)}"`).join('');
    const style = styleText(node);
    const styled = style ? ` style="${attribute(style)}"` : '';
    if (node.type === 'text') return `${pad}<${node.as}${attributes}${styled}>${text(node.text).replace(/\n/g, '<br>')}</${node.as}>`;
    // A picture kept as an asset is given its address when the script runs.
    if (node.type === 'image') return node.asset ? `${pad}<img alt="${attribute(node.alt)}" data-asset="${attribute(node.asset)}"${attributes}${styled}>`
      : isImageSource(node.src) ? `${pad}<img src="${attribute(node.src)}" alt="${attribute(node.alt)}"${attributes}${styled}>` : '';
    if (node.type === 'component') return `${pad}<div${attributes}${styled}></div>`;
    const children = node.children.map(child => write(child, depth + 1)).filter(Boolean);
    return children.length ? `${pad}<div${attributes}${styled}>\n${children.join('\n')}\n${pad}</div>` : `${pad}<div${attributes}${styled}></div>`;
  };
  return `<div data-wm-app>\n${write(page, 1)}\n</div>`;
}

/** The attributes that say what a node is, the same in markup and in the DOM `mountApp` makes. */
function nodeAttributes(node: PageNode): Record<string, string> {
  const attributes: Record<string, string> = {'data-node': node.id};
  if (node.type === 'box') {
    attributes['data-wm-box'] = '';
    if (node.layout) attributes['data-layout'] = node.layout;
    if (node.pin) attributes['data-pin'] = node.pin;
    if (node.stage) attributes['data-stage'] = '';
  }
  if (node.type === 'component') attributes['data-wm-component'] = node.module;
  return attributes;
}

/** A node's inline style: what it carries, and the custom properties its layout reads. */
function styleText(node: PageNode): string {
  const declarations = Object.entries(node.style ?? {}).filter(([name, value]) => isNodeStyle(name, value)).map(([name, value]) => `${name}: ${value}`);
  if (node.type === 'box' && node.layout === 'grid') declarations.push(`--wm-app-columns: ${node.columns ?? 2}`);
  if (node.type === 'box' && node.stage) declarations.push(`--wm-app-stage: ${node.stage.width} / ${node.stage.height}`, `--wm-app-stage-width: ${node.stage.width}px`, `--wm-app-stage-height: ${node.stage.height}px`);
  return declarations.join('; ');
}

/** The rules a page's own nodes add: the style each takes on a narrow page (DEC-142). */
function narrowRules(page: AppPage): string {
  const rules = pageNodes(page).flatMap(node => {
    const entries = Object.entries(node.narrow ?? {}).filter(([name, value]) => isNodeStyle(name, value));
    return entries.length ? [`[data-wm-app] [data-node="${node.id}"] { ${entries.map(([name, value]) => `${name}: ${value} !important`).join('; ')} }`] : [];
  });
  return rules.length ? `@container (max-width: 640px) {\n${rules.join('\n')}\n}` : '';
}

/** Write a number, a word, a position or a time as a field's format says. */
export function formatAppValue(value: number | string | undefined, format: AppFormat = {}, tempo?: {bpm: number; beatsPerBar: number; beatUnit: number}): string {
  if (value === undefined) return '—';
  if (typeof value === 'string' || format.as === 'word') return String(value);
  if (format.as === 'time') {
    const seconds = Math.max(0, value);
    return `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;
  }
  if (format.as === 'position') {
    const position = barsBeatsTicksAt(Math.max(0, value), tempo ?? {bpm: 120, beatsPerBar: 4, beatUnit: 4});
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

export interface MountAppOptions {
  /** How the app's project is mounted (its assets, audio, plugins); `place` is the app's own. */
  readonly component?: Omit<MountComponentOptions, 'place'>;
  /** Follow and write the scene in the address fragment (`#scene=name`). Default true. */
  readonly address?: boolean;
  /** The scene to start on; the first scene, or the address's, by default. */
  readonly scene?: string;
  /** A document action the page asks for (DEC-146): the host saves, opens, starts anew or renders. */
  readonly document?: (action: 'save' | 'open' | 'new' | 'export-audio', app: AppHandle) => unknown;
  readonly onError?: (error: unknown) => void;
}

export interface AppHandle {
  /** The app's project, mounted. */
  readonly component: ComponentHandle;
  /** Settles when the project is restored and the page is wired to it. */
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
  /** The project as it stands, with its page. */
  save(): Promise<ModuleProject>;
  destroy(): void;
}

/** A message as a person reads it: its words and numbers, without a selector that only says what kind it is. */
const eventText = (message: Message | undefined): string => {
  if (!message) return '—';
  const atoms = message.atoms.map(atom => String(atom.value));
  return (['int', 'float', 'list', 'symbol'].includes(message.selector) ? atoms : [message.selector, ...atoms]).join(' ') || message.selector;
};
const isEditable = (target: EventTarget | null) => target instanceof HTMLElement && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName));
const keyMatches = (key: string, event: KeyboardEvent) => key === event.code || key.toLowerCase() === event.key.toLowerCase() || (key === 'Space' && event.key === ' ');
const numberOf = (message: Message | undefined) => {
  const atom = message?.atoms.find(item => item.type === 'int' || item.type === 'float');
  return typeof atom?.value === 'number' ? atom.value : undefined;
};
const wordOf = (message: Message | undefined) => message === undefined ? undefined
  : message.atoms[0]?.type === 'symbol' && (message.selector === 'symbol' || message.selector === 'list') ? String(message.atoms[0].value) : message.selector;

/**
 * Mount an app (DEC-142): `input` is its project, whose `layout.page` is the
 * page. A project with no page, or one that does not read, is shown as a
 * column of its components.
 */
export function mountApp(host: HTMLElement, input: unknown, options: MountAppOptions = {}): AppHandle {
  const document = host.ownerDocument;
  const project = input as ModuleProject;
  const report = (error: unknown) => { if (options.onError) options.onError(error); else console.error(error); };
  let page: AppPage;
  try { page = parseAppPage((project as {layout?: {page?: unknown}}).layout?.page); } catch {
    // No page: the app's components in a column (DEC-092), as an editor makes a first page.
    const modules = ((project as {modules?: readonly ProjectModuleRecord[]}).modules ?? []).filter(record => componentPorts(record) !== undefined).map(record => record.id);
    page = {id: 'page', type: 'box', children: modules.map(module => ({id: `c-${module.replace(/[^\w-]/g, '-')}`, type: 'component' as const, module}))};
  }

  // The page: adopted when its markup is already here, made otherwise.
  const adopted = host.querySelector<HTMLElement>(':scope > [data-wm-app]');
  const root = adopted ?? document.createElement('div');
  if (!adopted) { root.setAttribute('data-wm-app', ''); host.append(root); }
  const style = document.createElement('style');
  style.textContent = `${APP_PAGE_CSS}\n${narrowRules(page)}`;
  root.prepend(style);
  const elements = new Map<string, HTMLElement>();
  const made: HTMLElement[] = [];
  const build = (node: PageNode, parent: HTMLElement): void => {
    let element = root.querySelector<HTMLElement>(`[data-node="${node.id}"]`);
    if (!element) {
      element = document.createElement(node.type === 'text' ? node.as : node.type === 'image' ? 'img' : 'div');
      for (const [name, value] of Object.entries(nodeAttributes(node))) element.setAttribute(name, value);
      const text = styleText(node);
      if (text) element.setAttribute('style', text);
      if (node.type === 'text') element.textContent = node.text;
      if (node.type === 'image' && isImageSource(node.src)) { (element as HTMLImageElement).src = node.src; (element as HTMLImageElement).alt = node.alt; }
      parent.append(element);
      made.push(element);
    }
    elements.set(node.id, element);
    if (node.type === 'box') for (const child of node.children) build(child, element);
  };
  build(page, root);
  const places = new Map(pageNodes(page).flatMap(node => node.type === 'component' ? [[node.module, elements.get(node.id)!] as const] : []));
  const component = mountComponent(root, project, {...options.component, place: record => places.get(record.id), onError: options.component?.onError ?? report});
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
  showPictures();

  const releases: (() => void)[] = [];
  let destroyed = false;
  const runtime = component.runtime;
  const interactions = page.interactions ?? [];

  // --- sources ------------------------------------------------------------------------------
  const lastEvents = new Map<string, Message>();
  const eventKey = (module: string, port: string) => `${module}\u0000${port}`;
  const param = (module: string, id: string): ParamHandle | undefined => runtime.getModule(module)?.params?.get(id);
  const musical = () => runtime.context?.capabilities.get(MUSICAL_TIME);
  const tempo = () => musical()?.tempo() ?? {bpm: 120, beatsPerBar: 4, beatUnit: 4};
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
      return numberOf(message) ?? wordOf(message);
    }
    if ('scene' in source) return currentScene;
    const session = runtime.session;
    if (!session) return undefined;
    const position = session.position;
    const meter = tempo();
    const beat = 60 / meter.bpm * 4 / meter.beatUnit;
    switch (source.session) {
      case 'position': return position;
      case 'tempo': return meter.bpm;
      case 'playing': return session.snapshot.paused ? 0 : 1;
      case 'bar': return barsBeatsTicksAt(position, meter).bar;
      case 'beat': return barsBeatsTicksAt(position, meter).beat;
      case 'beat-phase': { const phase = position / beat; return phase - Math.floor(phase); }
      case 'bar-phase': { const phase = position / beat / meter.beatsPerBar; return phase - Math.floor(phase); }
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
  const moving = nodes.filter(node => node.motion?.length);
  const drawTexts = () => {
    for (const node of texts) {
      const element = elements.get(node.id)!;
      let value = node.text;
      // An event written as a word is the whole message: `hit 2 -12 perfect`, not its first number.
      for (const field of node.fields ?? []) value = value.split(`{${field.key}}`).join('event' in field.from && field.format?.as === 'word'
        ? eventText(lastEvents.get(eventKey(field.from.event.module, field.from.event.port))) : formatAppValue(read(field.from), field.format, tempo()));
      if (element.textContent !== value) element.textContent = value;
    }
  };
  const drawConditions = () => {
    for (const node of conditioned) {
      const element = elements.get(node.id)!;
      const shown = holds(node.shownWhile!);
      if (element.hidden === shown) element.hidden = !shown;
    }
  };
  const motionValue = (motion: AppMotion): number | undefined => {
    const value = read(motion.from);
    if (typeof value !== 'number') return undefined;
    const [low, high] = motion.range ?? [0, 1];
    const position = high === low ? 0 : Math.min(1, Math.max(0, (value - low) / (high - low)));
    const curved = position ** (motion.curve ?? 1);
    return motion.to[0] + (motion.to[1] - motion.to[0]) * curved;
  };
  const drawMotion = () => {
    for (const node of moving) {
      const element = elements.get(node.id)!;
      let translate = [0, 0], scale: number | undefined, rotate: number | undefined;
      for (const motion of node.motion!) {
        const value = motionValue(motion);
        if (value === undefined) continue;
        if (motion.property === 'opacity') element.style.opacity = String(Math.min(1, Math.max(0, value)));
        else if (motion.property === 'scale') scale = value;
        else if (motion.property === 'rotate') rotate = value;
        else if (motion.property === 'translate-x') translate = [value, translate[1]!];
        else if (motion.property === 'translate-y') translate = [translate[0]!, value];
        else element.style.setProperty(motion.property, String(value));
      }
      if (scale !== undefined) element.style.scale = String(scale);
      if (rotate !== undefined) element.style.rotate = `${rotate}deg`;
      if (translate[0] || translate[1]) element.style.translate = `${translate[0]}px ${translate[1]}px`;
    }
  };
  const usesSession = (source: AppSource) => 'session' in source;
  const everyFrame = texts.some(node => node.fields!.some(field => usesSession(field.from))) || conditioned.some(node => usesSession(node.shownWhile!.from)) || moving.length > 0;
  const reduced = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  const draw = () => { drawTexts(); drawConditions(); if (!reduced) drawMotion(); };

  // --- scenes -------------------------------------------------------------------------------------
  const scenes = pageScenes(page);
  const fromAddress = () => {
    if (options.address === false || typeof location === 'undefined') return undefined;
    const match = /(?:^#|&)scene=([^&]+)/.exec(location.hash);
    return match ? decodeURIComponent(match[1]!) : undefined;
  };
  let currentScene: string | undefined = scenes.find(scene => scene.name === (options.scene ?? fromAddress()))?.name ?? scenes[0]?.name;
  const showScene = () => {
    for (const scene of scenes) {
      const element = elements.get(scene.node.id)!;
      const shown = scene.name === currentScene;
      element.dataset.scene = scene.name;
      if (!scene.node.shownWhile && element.hidden === shown) element.hidden = !shown;
    }
  };
  const setScene = (name: string) => {
    if (!scenes.some(scene => scene.name === name) || name === currentScene) return;
    currentScene = name;
    showScene();
    draw();
    if (options.address !== false && typeof history !== 'undefined' && typeof location !== 'undefined') {
      history.replaceState(history.state, '', `#scene=${encodeURIComponent(name)}`);
    }
  };
  showScene();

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
  const sessionCommand = (command: 'play' | 'pause' | 'stop' | 'toggle') => {
    const session = runtime.session;
    if (!session) return;
    const run = command === 'toggle' ? (session.snapshot.paused ? 'play' : 'pause') : command;
    const done = run === 'play' ? (session.snapshot.ended ? session.seek(0).then(() => session.play()) : session.play())
      : run === 'pause' ? session.pause() : session.pause().then(() => session.seek(0));
    void Promise.resolve(done).catch(report);
  };
  const clamp = (handle: ParamHandle, value: number) => Math.min(handle.descriptor.range.max, Math.max(handle.descriptor.range.min, value));
  // --- time (DEC-143): a gesture's time on the audio clock, and an action landed on the grid ----------
  const audioContext = (): BaseAudioContext | undefined => { try { return runtime.context?.audio.prepare(); } catch { return undefined; } };
  const gestureTime = (event?: Event): number | undefined => {
    const context = event ? audioContext() : undefined;
    return context && event ? inputClockFor(context).timeOfEvent(event) : undefined;
  };
  /** Where an action with `at` lands: the Session's next grid line after `time`; undefined while it does not play. */
  const landing = (at: AppGrid | undefined, time?: number): number | undefined => {
    const session = runtime.session, context = audioContext();
    if (!at || !session || session.snapshot.paused || !context) return undefined;
    const from = Math.max(time ?? context.currentTime, context.currentTime);
    const musical = runtime.context?.capabilities.get(MUSICAL_TIME);
    const grid = gridSeconds(at, musical?.tempo());
    // Through the tempo map's changes when the Session has one (DEC-143).
    const map = musical?.map?.();
    return nextGridLine(session.scheduling.segments(from, from + grid * 4 + 1), from, map && !map.simple ? (position: number) => map.nextLine(position, at) : grid)?.time;
  };
  /** Do `work` when the audio clock reaches `time`, or now without one. */
  const when = (time: number | undefined, work: () => void) => {
    const context = audioContext();
    if (time === undefined || !context) { work(); return; }
    const cancel = messageClockFor(context).schedule(time, () => { if (!destroyed) { try { work(); } catch (error) { report(error); } } });
    releases.push(cancel);
  };
  const act = (action: AppAction, time?: number): void => {
    try {
      if ('send' in action) {
        const port = runtime.getModule(action.send.module)?.ports?.().find(item => item.id === action.send.port) as unknown as {receive?(value: Message): void} | undefined;
        if (!port?.receive) throw new Error(`${action.send.module} has no inlet ${action.send.port}.`);
        const parsed = parseMessage(action.send.text);
        // What a gesture sends carries the gesture's time; one landed on the grid, the grid line's.
        const at = landing(action.at, time);
        if (at !== undefined) when(at - 0.05, () => port.receive!({...parsed, time: at}));
        else port.receive(time !== undefined ? {...parsed, time} : parsed);
      } else if ('set' in action) {
        const handle = param(action.set.module, action.set.param);
        if (handle) handle.setBaseValue(clamp(handle, action.to));
      } else if ('step' in action) {
        const handle = param(action.step.module, action.step.param);
        if (handle) handle.setBaseValue(clamp(handle, handle.snapshot.baseValue + action.by));
      } else if ('toggle' in action) {
        const handle = param(action.toggle.module, action.toggle.param);
        if (handle) handle.setBaseValue(handle.snapshot.baseValue > handle.descriptor.range.min ? handle.descriptor.range.min : handle.descriptor.range.max);
      } else if ('session' in action) when(landing(action.at, time), () => sessionCommand(action.session));
      else if ('scene' in action) setScene(action.scene);
      else if ('document' in action) void Promise.resolve(options.document?.(action.document, handle)).catch(report);
    } catch (error) { report(error); }
  };
  const run = (interaction: AppInteraction, message?: Message, time?: number) => {
    if (!passesFilter(message, interaction.when)) return;
    const at = time ?? message?.time;
    for (const action of interaction.do) act(action, at);
  };

  // --- gestures and keys --------------------------------------------------------------------------
  const pressable = new Set(interactions.flatMap(item => 'press' in item.on ? [item.on.press] : 'release' in item.on ? [item.on.release] : []));
  const press = (id: string, time?: number) => { for (const item of interactions) if ('press' in item.on && item.on.press === id) run(item, undefined, time); };
  const release = (id: string, time?: number) => { for (const item of interactions) if ('release' in item.on && item.on.release === id) run(item, undefined, time); };
  for (const id of pressable) {
    const element = elements.get(id);
    const node = nodes.find(item => item.id === id);
    if (!element || !node || node.type === 'component') continue;
    element.setAttribute('role', 'button');
    element.tabIndex = 0;
    element.setAttribute('aria-label', nodeLabel(node));
    const down = (event: PointerEvent) => { if (event.button === 0) press(id, gestureTime(event)); };
    const up = (event: PointerEvent) => { if (event.button === 0) release(id, gestureTime(event)); };
    const keyDown = (event: KeyboardEvent) => { if ((event.key === 'Enter' || event.key === ' ') && !event.repeat) { event.preventDefault(); press(id, gestureTime(event)); } };
    const keyUp = (event: KeyboardEvent) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); release(id, gestureTime(event)); } };
    element.addEventListener('pointerdown', down); element.addEventListener('pointerup', up);
    element.addEventListener('keydown', keyDown); element.addEventListener('keyup', keyUp);
    releases.push(() => {
      element.removeEventListener('pointerdown', down); element.removeEventListener('pointerup', up);
      element.removeEventListener('keydown', keyDown); element.removeEventListener('keyup', keyUp);
      element.removeAttribute('role'); element.removeAttribute('tabindex');
    });
  }
  const keyed = interactions.filter(item => 'key' in item.on);
  if (keyed.length) {
    const onKey = (event: KeyboardEvent) => {
      if (event.repeat || isEditable(event.target) || (event.target instanceof HTMLElement && event.target.closest('[role="button"]'))) return;
      const matched = keyed.filter(item => keyMatches((item.on as {key: string}).key, event));
      if (!matched.length) return;
      event.preventDefault();
      const time = gestureTime(event);
      for (const item of matched) run(item, undefined, time);
    };
    document.addEventListener('keydown', onKey);
    releases.push(() => document.removeEventListener('keydown', onKey));
  }

  // --- wiring to the running project --------------------------------------------------------------
  const wired: (() => void)[] = [];
  const wire = () => {
    for (const release of wired.splice(0)) release();
    const watchedEvents = new Set<string>();
    const watch = (module: string, port: string) => {
      const key = eventKey(module, port);
      if (watchedEvents.has(key)) return;
      watchedEvents.add(key);
      const output = runtime.getModule(module)?.ports?.().find(item => item.id === port) as unknown as {subscribe?(listener: (value: Message) => void): () => void} | undefined;
      const stop = output?.subscribe?.(message => {
        lastEvents.set(key, message);
        for (const item of interactions) if ('event' in item.on && item.on.event.module === module && item.on.event.port === port) run(item, message);
        draw();
      });
      if (stop) wired.push(stop);
    };
    const sources: AppSource[] = [...texts.flatMap(node => node.fields!.map(field => field.from)), ...conditioned.map(node => node.shownWhile!.from), ...moving.flatMap(node => node.motion!.map(motion => motion.from))];
    for (const item of interactions) if ('event' in item.on) watch(item.on.event.module, item.on.event.port);
    for (const source of sources) {
      if ('event' in source) watch(source.event.module, source.event.port);
      if ('value' in source) {
        const stop = param(source.value.module, source.value.param)?.subscribe(() => draw());
        if (stop) wired.push(stop);
      }
    }
    draw();
  };
  let frame = 0;
  const loop = () => { if (destroyed) return; draw(); frame = requestAnimationFrame(loop); };
  const ready = component.ready.then(() => {
    if (destroyed) return;
    wire();
    releases.push(runtime.subscribe(() => { if (!destroyed) wire(); }));
    if (everyFrame && typeof requestAnimationFrame === 'function') frame = requestAnimationFrame(loop);
  });
  ready.catch(report);

  const handle: AppHandle = {
    component, ready, page,
    get scene() { return currentScene; },
    setScene, press, release, act,
    async save() {
      const saved = await component.save();
      return {...saved, layout: {...saved.layout, page: project.layout.page ?? (page as never)}};
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      if (frame && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(frame);
      for (const release of [...wired.splice(0), ...releases.splice(0)]) { try { release(); } catch (error) { report(error); } }
      component.destroy();
      assets.release();
      style.remove();
      for (const element of made.reverse()) element.remove();
      if (!adopted) root.remove();
    },
  };
  return handle;
}
