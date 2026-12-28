// <arrangement-view> — the arrangement as a component (DEC-145): clip tracks
// along the Session it is lent, each a UI Kit timeline over the Session's
// bars and beats. A region is moved by dragging it, trimmed by an edge and
// split by a double click; the toolbar adds a track, places a named buffer
// or a score at the Session's position, splits and removes the selected
// region, undoes and redoes, and turns snapping to the beats on and off.
// In a project, lanes under the tracks draw and edit the project's
// automation of a chosen parameter, which follows the Session at once.
//
// `.module` is its `Arrangement`, which plays the regions: through `output`,
// or with `outputs` set, from one output per track for a desk. `.sequence`
// is what it saves; set it before it connects to start from a saved one.
//
// Ownership: the Element owns its Arrangement, the timelines it mounts and
// its animation frame. Inside a module scope (a graph, a player) it plays in
// that scope's Session; alone it makes a scope of its own, which it closes
// when it disconnects.

import {defineOnce, notifyModuleChange, observeModuleContext, WebMusicElement} from '@webmusic/kernel/element';
import {PROJECT_AUTOMATION, createProviderScope, type ModuleContext, type ProjectAutomationAccess, type ProjectAutomationPoint, type ProviderScope} from '@webmusic/kernel/module';
import {parseSequence, sequenceEnd, type Sequence, type SequenceTrack} from '@webmusic/kernel/sequence';
import {TempoMap, type TempoChange} from '@webmusic/kernel/transport';
import {sharedBuffersFor} from '@webmusic/audio/play/headless';
import type {Score} from '@webmusic/score';
import type {AudioClip} from '@webmusic/audio';
import type {StyleContract} from '@webmusic/ui';
import {focusedIn, mountCurve, mountTimeline, type ControlHandle, type CurvePointState, type TimelineHandle, type TimelineTick} from '@webmusic/ui';
import {Arrangement} from '../arrangement';

let sequence = 0;
/** The selection's track when a tempo change is selected. */
const TEMPO = '\u0000tempo';
/** The region of the tempo at the start, which is no change: it is set, never removed. */
const BASE = 'base';
/** The tempos a change is set to, from the card. */
const TEMPOS = Object.freeze([60, 72, 80, 90, 96, 100, 108, 112, 120, 126, 132, 140, 152, 160, 176, 200]);
/** What ends a press, heard on the window. */
const LIFTS = ['pointerup', 'pointercancel', 'blur'] as const;

/** The events `<arrangement-view>` sends: the sequence after each edit, and what failed. */
export interface ArrangementViewEventMap {
  /** After every edit, with the sequence now. */
  'webmusic:arrangementchange': CustomEvent<{sequence: Sequence}>;
  'webmusic:error': CustomEvent<Error>;
}

const ICONS = {
  track: '<path d="M4 7h16M4 12h10M4 17h10M17 14v6M14 17h6"/>',
  place: '<path d="M3 8h12v8H3zM18 9v6M15 12h6"/>',
  automation: '<path d="M3 17l5-6 4 3 5-8 4 4M3 21h18"/>',
  tempo: '<path d="M9 3h6l4 18H5zM7 15h10M12 15l5-9"/>',
  split: '<path d="M12 3v18M6 8l-3 4 3 4M18 8l3 4-3 4"/>',
  remove: '<path d="M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13"/>',
  undo: '<path d="M9 7L4 12l5 5M4 12h11a5 5 0 0 1 0 10h-3"/>',
  redo: '<path d="M15 7l5 5-5 5M20 12H9a5 5 0 0 0 0 10h3"/>',
  snap: '<path d="M6 4v8a6 6 0 0 0 12 0V4M6 4h4v8a2 2 0 0 0 4 0V4h4"/>',
  mute: '<path d="M4 9h4l5-4v14l-5-4H4zM16 9l5 6M21 9l-5 6"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
} as const;

const svg = (path: string) => `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="square" stroke-linejoin="miter" aria-hidden="true">${path}</svg>`;

const STYLE = `
:host { display: block; position: relative; min-width: 0; font-family: var(--wm-font-family, system-ui, sans-serif); color: var(--wm-foreground, light-dark(#111, #eee));
  background: var(--wm-arrangement-background, var(--wm-surface, light-dark(#fff, #111))); border: var(--wm-component-border, var(--wm-line-width, 1px) solid var(--wm-border, light-dark(#d8d8d8, #333))); border-radius: var(--wm-component-radius, 0); }
:host([hidden]) { display: none; }
:where(.frame) { position: relative; display: flex; flex-direction: column; min-height: 100%; }
:where(.toolbar) { display: flex; flex-wrap: wrap; border-bottom: var(--wm-line-width, 1px) solid var(--wm-border, light-dark(#d8d8d8, #333)); }
:where(.toolbar .divider) { width: 1px; align-self: stretch; background: var(--wm-border, light-dark(#d8d8d8, #333)); }
:where(button.icon) { box-sizing: border-box; width: var(--wm-control-size, 2rem); height: var(--wm-control-size, 2rem); display: inline-grid; place-items: center; padding: 0; margin: 0;
  border: 0; border-radius: var(--wm-control-radius, 0); background: none; color: var(--wm-foreground-muted, light-dark(#777, #aaa)); cursor: pointer; }
:where(button.icon:hover) { color: var(--wm-foreground, light-dark(#111, #eee)); background: var(--wm-surface-muted, light-dark(#f3f3f3, #1c1c1c)); }
:where(button.icon[aria-pressed="true"]) { color: var(--wm-accent-foreground, light-dark(#fff, #111)); background: var(--wm-foreground, light-dark(#111, #eee)); }
:where(button.icon:disabled) { opacity: 0.3; cursor: default; }
:where(button:focus-visible) { outline: var(--wm-focus-ring, 2px solid var(--wm-focus, var(--wm-foreground, light-dark(#111, #eee)))); outline-offset: -2px; }
:where(button[aria-pressed="true"]:focus-visible, button[aria-current="true"]:focus-visible) { outline: var(--wm-focus-ring, 2px solid var(--wm-focus, currentColor)); outline-offset: -4px; }
:where(.tracks) { display: flex; flex-direction: column; flex: 1 1 auto; }
:where(.track) { display: grid; grid-template-columns: var(--wm-control-size, 2rem) minmax(0, 1fr); border-bottom: var(--wm-line-width, 1px) solid var(--wm-border, light-dark(#d8d8d8, #333)); }
:where(.track:last-child) { border-bottom: 0; }
:where(.head) { display: flex; flex-direction: column; border-right: var(--wm-line-width, 1px) solid var(--wm-border, light-dark(#d8d8d8, #333)); }
:where(.head .name) { box-sizing: border-box; width: var(--wm-control-size, 2rem); height: var(--wm-control-size, 2rem); padding: 0; border: 0; background: none; cursor: pointer;
  font: 600 0.625rem/1 var(--wm-font-mono, ui-monospace, monospace); letter-spacing: 0.08em; color: var(--wm-foreground-muted, light-dark(#777, #aaa)); }
:where(.head .name[aria-current="true"]) { color: var(--wm-accent-foreground, light-dark(#fff, #111)); background: var(--wm-foreground, light-dark(#111, #eee)); }
:where(.lane) { min-width: 0; --wm-timeline-surface-padding: 0; --wm-timeline-surface-border: 0; --wm-timeline-surface-background: transparent;
  --wm-timeline-border: transparent; --wm-timeline-radius: 0; --wm-timeline-lane-height: calc(2 * var(--wm-control-size, 2rem)); }
:where(.tempo .lane) { --wm-timeline-lane-height: calc(1.5 * var(--wm-control-size, 2rem)); }
:where(.automation) { display: flex; flex-direction: column; border-top: var(--wm-line-width, 1px) solid var(--wm-border, light-dark(#d8d8d8, #333)); }
:where(.automation:empty) { display: none; }
:where(.tracks > .track:not(:first-child) [part~="timeline-ruler"], .tempo:not([hidden]) ~ .tracks [part~="timeline-ruler"]) { display: none; }
:where(.tracks > .track:not(:first-child) .lane, .tempo:not([hidden]) ~ .tracks .lane) { --wm-timeline-ruler-height: 0px; }
:where(.tracks [part~="timeline-lane"]) { grid-row: 2; }
:where(.tempo) { border-bottom: var(--wm-line-width, 1px) solid var(--wm-border, light-dark(#d8d8d8, #333)); }
:where(.scrim) { position: absolute; inset: 0; z-index: 20; background: var(--wm-arrangement-scrim, var(--wm-scrim, rgb(0 0 0 / 45%))); }
/* A card stays inside the arrangement, under its toolbar: one longer than that scrolls. */
:where(.card) { position: absolute; z-index: 21; top: var(--wm-control-size, 2rem); left: 0; width: min(20rem, 100%); max-height: calc(100% - var(--wm-control-size, 2rem)); overflow: auto; scrollbar-width: none; box-sizing: border-box; background: var(--wm-surface, light-dark(#fff, #111));
  border: var(--wm-line-width, 1px) solid var(--wm-border, light-dark(#d8d8d8, #333)); box-shadow: 0 0.5rem 1.5rem rgb(0 0 0 / 18%); }
:where(.card)::-webkit-scrollbar { display: none; }
:where(.card .head-row) { display: flex; align-items: center; height: var(--wm-control-size, 2rem); border-bottom: var(--wm-line-width, 1px) solid var(--wm-border, light-dark(#d8d8d8, #333)); }
:where(.card .caption) { flex: 1; padding-inline: 0.5rem; font: 600 0.625rem/1 var(--wm-font-mono, ui-monospace, monospace); text-transform: uppercase; letter-spacing: 0.08em; color: var(--wm-foreground-muted, light-dark(#777, #aaa)); }
:where(.card .choices) { display: grid; grid-template-columns: repeat(auto-fill, minmax(6rem, 1fr)); }
:where(.card .choice) { box-sizing: border-box; height: var(--wm-control-size, 2rem); padding: 0 0.5rem; margin: 0; border: 0; border-right: var(--wm-line-width, 1px) solid var(--wm-border, light-dark(#d8d8d8, #333)); border-bottom: var(--wm-line-width, 1px) solid var(--wm-border, light-dark(#d8d8d8, #333));
  border-radius: 0; background: none; color: var(--wm-foreground, light-dark(#111, #eee)); font: 0.75rem/1 var(--wm-font-mono, ui-monospace, monospace); text-align: left; cursor: pointer; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
:where(.card .choice:hover) { background: var(--wm-surface-muted, light-dark(#f3f3f3, #1c1c1c)); }
:where(.visually-hidden) { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
`;

/** What of the Element can be styled (DEC-101). */
export const ARRANGEMENT_VIEW_STYLE_CONTRACT: StyleContract = Object.freeze({
  name: 'arrangement-view',
  uses: Object.freeze(['timeline', 'curve']),
  parts: Object.freeze([
    {name: 'arrangement-frame', kind: 'box', role: 'The frame: the toolbar over the tracks'},
    {name: 'arrangement-toolbar', kind: 'box', role: 'The row of icon buttons'},
    {name: 'arrangement-button', kind: 'box', role: 'One icon button of the toolbar or of a track', states: ['hover', 'focus', 'pressed', 'disabled']},
    {name: 'arrangement-tracks', kind: 'box', role: 'The tracks, one under another'},
    {name: 'arrangement-track', kind: 'box', role: 'One track: its head and its lane'},
    {name: 'arrangement-track-head', kind: 'box', role: 'A track\'s number and mute button'},
    {name: 'arrangement-lane', kind: 'box', role: 'The place of a track\'s timeline'},
    {name: 'arrangement-scrim', kind: 'box', role: 'The scrim behind a card'},
    {name: 'arrangement-card', kind: 'box', role: 'The card that lists what can be placed'},
    {name: 'arrangement-card-head', kind: 'box', role: 'The card\'s header: its caption and close button'},
    {name: 'arrangement-caption', kind: 'text', role: 'The card\'s caption'},
    {name: 'arrangement-choices', kind: 'box', role: 'The grid of what can be placed'},
    {name: 'arrangement-choice', kind: 'text', role: 'One recording or score to place', states: ['hover', 'focus']},
    {name: 'arrangement-divider', kind: 'box', role: 'A line between groups of the toolbar'},
    {name: 'arrangement-automation', kind: 'box', role: 'The automation lanes, under the tracks'},
    {name: 'arrangement-tempo', kind: 'box', role: 'The tempo lane over the tracks: the Session\'s tempo and its changes'},
    {name: 'arrangement-status', kind: 'text', role: 'What was done, for assistive technology'},
  ].map(part => Object.freeze(part))) as StyleContract['parts'],
  states: Object.freeze([{name: 'hover', selector: ':hover', on: 'part'}, {name: 'focus', selector: ':focus-visible', on: 'part'},
    {name: 'pressed', selector: '[aria-pressed="true"]', on: 'part'}, {name: 'disabled', selector: ':disabled', on: 'part'}]) as StyleContract['states'],
  tokens: Object.freeze([
    {name: '--wm-arrangement-background', kind: 'color', role: 'The surface behind the tracks', via: ['--wm-surface'], fallback: 'light-dark(#fff, #111)'},
    {name: '--wm-arrangement-scrim', kind: 'color', role: 'The scrim behind a card', via: ['--wm-scrim'], fallback: 'rgb(0 0 0 / 45%)'},
  ]) as StyleContract['tokens'],
}) as StyleContract;

/** The label of a region's source: a buffer's name, an asset's or a score's ID. */
function sourceLabel(value: unknown): string {
  const source = (value as {source?: Record<string, string>} | null)?.source;
  return source?.buffer ?? source?.asset ?? source?.score ?? '';
}

/** A point of an automation lane, from 0 to 1 each way, and the one of the record it shows: an end that only carries the line to the lane's edge has none. */
interface LanePoint { readonly x: number; readonly y: number; readonly point?: ProjectAutomationPoint }
/** An automation lane as it is drawn: its points, how many seconds long it is, and the values at its bottom and top. */
interface Lane { readonly points: readonly LanePoint[]; readonly length: number; readonly min: number; readonly max: number }

/**
 * The points of a record whose lane was `drawn`, once an edit left it at
 * `next`; undefined when it changed none. One the edit did not touch is the
 * point it was, wherever the lane could show it. The one it touched keeps its
 * time or its value where it was moved in the other alone.
 */
function editedPoints({points: drawn, length, min, max}: Lane, next: readonly CurvePointState[]): ProjectAutomationPoint[] | undefined {
  const same = (a: CurvePointState, b: CurvePointState) => a.x === b.x && a.y === b.y;
  const shared = Math.min(drawn.length, next.length);
  let before = 0, after = 0;
  while (before < shared && same(drawn[before]!, next[before]!)) before++;
  while (after < shared - before && same(drawn[drawn.length - 1 - after]!, next[next.length - 1 - after]!)) after++;
  const from = drawn.slice(before, drawn.length - after), to = next.slice(before, next.length - after);
  if (!from.length && !to.length) return undefined;
  const recorded = (points: readonly LanePoint[]) => points.flatMap(({point}) => point ? [point] : []);
  const head = recorded(drawn.slice(0, before)), tail = recorded(drawn.slice(drawn.length - after));
  const points = [...head];
  to.forEach(({x, y}, index) => {
    // As many as there were: the one it was before.
    const was = from.length === to.length ? from[index] : undefined, point = was?.point;
    const type = point?.type ?? (points.length ? 'linear' : 'set');
    const time = point && was!.x === x ? point.timeSeconds : Math.round(x * length * 1000) / 1000;
    // An exponential ramp starts and ends above zero.
    const least = max > 0 && (type === 'exponential' || tail[0]?.type === 'exponential') ? max / 1000 : -Infinity;
    const value = point && was!.y === y ? point.value : Math.max(least, y <= 0 ? min : y >= 1 ? max : min * (1 - y) + max * y);
    points.push({type, timeSeconds: Math.min(tail[0]?.timeSeconds ?? Infinity, Math.max(points[points.length - 1]?.timeSeconds ?? 0, time)), value});
  });
  const following = tail[0], previous = points[points.length - 1];
  // With the point before it taken out, the next one starts the line, or is reached from another value.
  if (following && !previous) tail[0] = {...following, type: 'set'};
  else if (following?.type === 'exponential' && previous!.value <= 0) tail[0] = {...following, type: 'linear'};
  return [...points, ...tail];
}

/** `<arrangement-view>` (DEC-145): clip tracks along a Session, with a tempo lane and the project's automation lanes, editing its `Arrangement`. */
export class ArrangementViewElement extends WebMusicElement {
  static readonly styleContract = ARRANGEMENT_VIEW_STYLE_CONTRACT;
  static get observedAttributes(): string[] { return ['outputs']; }

  readonly #id = `arrangement-${++sequence}`;
  #scope?: ModuleContext;
  #pending = false;
  #owned?: ProviderScope;
  #arrangement?: Arrangement;
  #initial?: Sequence;
  #scores = new Map<string, Score>();
  #clips = new Map<string, AudioBuffer | AudioClip>();
  /** What a region's source is called on its label: a file's name for a box's media. */
  #labels = new Map<string, string>();
  #buffers = new WeakMap<AudioClip, AudioBuffer>();
  #selected?: {track: string; region?: string};
  #snap = true;
  #frame?: HTMLElement;
  #tracksBox?: HTMLElement;
  #status?: HTMLElement;
  #buttons = new Map<string, HTMLButtonElement>();
  #lanes = new Map<string, {row: HTMLElement; timeline: TimelineHandle; name: HTMLButtonElement; mute: HTMLButtonElement}>();
  #automationBox?: HTMLElement;
  #tempo?: {row: HTMLElement; timeline: TimelineHandle; add: HTMLButtonElement};
  #curves = new Map<string, {row: HTMLElement; curve: ControlHandle; remove: HTMLButtonElement}>();
  #notifies = new Set<() => void>();
  #card?: () => void;
  /** The lanes' length while a pointer is down on one of the automation, and what ends that. */
  #stillLength?: number;
  #still?: () => void;
  #raf = 0;
  #releases: (() => void)[] = [];

  /** Its arrangement, which plays the regions; undefined while disconnected. */
  get module(): Arrangement | undefined { return this.#arrangement; }
  /** The same arrangement. */
  get arrangement(): Arrangement | undefined { return this.#arrangement; }

  /** The sequence it holds: what it saves. Set it to start from a saved one, or to replace what it holds. */
  get sequence(): Sequence | undefined { return this.#arrangement?.sequence ?? this.#initial; }
  set sequence(value: Sequence | unknown | undefined) {
    const parsed = value === undefined || value === null ? undefined : parseSequence(value);
    if (!this.#arrangement) { this.#initial = parsed; return; }
    if (parsed) this.#arrangement.document.commit(parsed);
  }

  /** The scores a score region names, by ID. */
  get scores(): ReadonlyMap<string, Score> { return this.#scores; }
  set scores(value: ReadonlyMap<string, Score> | Readonly<Record<string, Score>> | undefined) {
    this.#scores = new Map(value instanceof Map ? value : Object.entries(value ?? {}));
    if (this.#arrangement) this.#paint();
  }

  /** The score a region names `score`: what the box plays from its asset. Shorthand for that entry of `scores`. */
  get score(): Score | undefined { return this.#scores.get('score'); }
  set score(value: Score | undefined) {
    if (value) this.#scores.set('score', value); else this.#scores.delete('score');
    if (this.#arrangement) this.#paint();
  }

  /** The recordings an asset region names, by ID: an AudioBuffer, or an AudioClip decoded into the context when it plays. */
  get clips(): ReadonlyMap<string, AudioBuffer | AudioClip> { return this.#clips; }
  set clips(value: ReadonlyMap<string, AudioBuffer | AudioClip> | Readonly<Record<string, AudioBuffer | AudioClip>> | undefined) {
    this.#clips = new Map(value instanceof Map ? value : Object.entries(value ?? {}));
    if (this.#arrangement) this.#paint();
  }

  /**
   * The recordings and scores a box holds (DEC-145), each `{id, label, clip}`
   * or `{id, label, score}`: a region names one by its `id` (`media1`, …) as
   * an asset or a score, and shows its label. Replaces those the last
   * assignment gave.
   */
  set media(value: readonly ({readonly id: string; readonly label: string; readonly clip?: AudioClip; readonly score?: Score})[] | undefined) {
    for (const id of this.#media) { this.#clips.delete(id); this.#scores.delete(id); this.#labels.delete(id); }
    this.#media = (value ?? []).map(item => item.id);
    for (const item of value ?? []) {
      if (item.score) this.#scores.set(item.id, item.score); else if (item.clip) this.#clips.set(item.id, item.clip);
      this.#labels.set(item.id, item.label);
    }
    if (this.#arrangement) this.#paint();
  }
  #media: string[] = [];

  /** The track and region selected. */
  get selected(): {readonly track: string; readonly region?: string} | undefined { return this.#selected; }

  attributeChangedCallback(name: string, previous: string | null, next: string | null): void {
    if (name === 'outputs' && previous !== next && this.#arrangement) this.#rebuild();
  }

  protected override onMount(): void {
    const root = this.shadowRoot ?? this.attachShadow({mode: 'open'});
    const document = root.ownerDocument;
    const style = document.createElement('style');
    style.textContent = STYLE;
    const frame = this.#frame = document.createElement('div');
    frame.className = 'frame';
    frame.setAttribute('part', 'arrangement-frame');
    const toolbar = document.createElement('div');
    toolbar.className = 'toolbar';
    toolbar.setAttribute('part', 'arrangement-toolbar');
    toolbar.setAttribute('role', 'toolbar');
    toolbar.setAttribute('aria-label', 'Arrangement');
    const add = (id: keyof typeof ICONS, label: string, run: (button: HTMLButtonElement) => void) => {
      const button = this.#button(document, ICONS[id], label);
      button.addEventListener('click', () => this.#guard(() => run(button)));
      this.#buttons.set(id, button);
      toolbar.append(button);
      return button;
    };
    const divider = () => { const line = document.createElement('span'); line.className = 'divider'; line.setAttribute('part', 'arrangement-divider'); line.setAttribute('aria-hidden', 'true'); toolbar.append(line); };
    add('track', 'Add a track', () => { const id = this.#arrangement?.addTrack(); if (id) this.#select({track: id}); });
    add('place', 'Place a recording or a score', button => this.#openPlace(button)).setAttribute('aria-haspopup', 'dialog');
    add('automation', 'Automate a parameter', button => this.#openAutomate(button)).setAttribute('aria-haspopup', 'dialog');
    add('split', 'Split at the playhead', () => this.#splitAtPlayhead());
    add('remove', 'Remove the region', () => this.#removeSelected());
    divider();
    add('undo', 'Undo', () => this.#arrangement?.undo());
    add('redo', 'Redo', () => this.#arrangement?.redo());
    divider();
    add('snap', 'Snap to the beats', () => { this.#snap = !this.#snap; this.#paint(); });
    const tempo = this.#tempoLane(document);
    const tracks = this.#tracksBox = document.createElement('div');
    tracks.className = 'tracks';
    tracks.setAttribute('part', 'arrangement-tracks');
    const status = this.#status = document.createElement('div');
    status.className = 'visually-hidden';
    status.setAttribute('part', 'arrangement-status');
    status.setAttribute('role', 'status');
    const automation = this.#automationBox = document.createElement('div');
    automation.className = 'automation';
    automation.setAttribute('part', 'arrangement-automation');
    frame.append(toolbar, tempo.row, tracks, automation, status);
    root.replaceChildren(style, frame);
    frame.addEventListener('keydown', event => {
      const within = (...parts: string[]) => (event.target as Element).closest(parts.map(name => `[part~="arrangement-${name}"]`).join()) !== null;
      // A key a control has taken is that control's; so are those of a lane's points and of an open card, taken or not.
      if (event.defaultPrevented || within('automation', 'card')) return;
      if ((event.key === 'Delete' || event.key === 'Backspace') && this.#selected?.region) { event.preventDefault(); this.#guard(() => this.#removeSelected()); }
      // What the tempo lane changes is the project's, and not in this history.
      else if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'z' && !within('tempo')) { event.preventDefault(); this.#guard(() => event.shiftKey ? this.#arrangement?.redo() : this.#arrangement?.undo()); }
    });
    // The lanes keep their length under a pointer that drags a point of one, which would run ahead of it.
    automation.addEventListener('pointerdown', () => {
      const arrangement = this.#arrangement, view = document.defaultView;
      this.#still?.();
      if (!arrangement || !view) return;
      this.#stillLength = this.#length(arrangement, this.#map(arrangement));
      const release = this.#still = () => {
        this.#still = this.#stillLength = undefined;
        for (const type of LIFTS) view.removeEventListener(type, release);
        this.#paint();
      };
      for (const type of LIFTS) view.addEventListener(type, release);
    }, true);
    this.own(observeModuleContext(this, (context, state) => {
      // A scope that has nothing to lend yet is waited for: it is shown empty, and makes no Session of its own meanwhile.
      this.#pending = state === 'pending';
      if (context && context === this.#scope && this.#arrangement) return;
      this.#scope = context;
      this.#rebuild();
    }));
  }

  protected override onUnmount(): void {
    this.#card?.();
    this.#still?.();
    this.#teardown();
    this.#owned?.dispose();
    this.#owned = undefined;
    this.#scope = undefined;
    for (const lane of this.#lanes.values()) lane.timeline.destroy();
    this.#lanes.clear();
    for (const lane of this.#curves.values()) lane.curve.destroy();
    this.#curves.clear();
    this.#tempo?.timeline.destroy();
    this.#tempo = undefined;
    this.#buttons.clear();
  }

  /** A new arrangement in the context it is lent, holding what the old one held. */
  #rebuild(): void {
    const held = this.#arrangement?.sequence ?? this.#initial;
    this.#teardown();
    // A Session of its own is let go once a scope is there to lend one.
    if (this.#scope || this.#pending) { this.#owned?.dispose(); this.#owned = undefined; }
    if (!this.#scope && this.#pending) { this.#paint(); return; }
    const context = this.#scope ?? (this.#owned ??= createProviderScope({id: this.#id, parent: undefined})).context;
    let arrangement: Arrangement;
    try {
      arrangement = new Arrangement({context, id: this.#id, sequence: held, outputs: Number(this.getAttribute('outputs') ?? 0) || 0,
        scores: id => this.#scores.get(id), clips: id => this.#buffer(id, context), onError: error => this.#fail(error)});
    } catch (error) { this.#fail(error); this.#paint(); return; }
    this.#arrangement = arrangement;
    this.#initial = undefined;
    this.#releases.push(arrangement.subscribe(() => {
      this.#paint();
      this.dispatchEvent(new CustomEvent('webmusic:arrangementchange', {detail: {sequence: arrangement.sequence}, bubbles: true, composed: true}));
    }), arrangement.musicalTime.subscribe(() => { this.#paint(); this.#animate(); }));
    const automation = this.#automation();
    if (automation) this.#releases.push(automation.subscribe(() => this.#guard(() => this.#paint())));
    notifyModuleChange(this);
    this.#paint();
    this.#animate();
  }

  /** A recording by its ID as samples in `context`: an AudioClip is decoded once and kept. */
  #buffer(id: string, context: ModuleContext): AudioBuffer | undefined {
    const held = this.#clips.get(id);
    if (!held || !('toAudioBuffer' in held)) return held as AudioBuffer | undefined;
    let buffer = this.#buffers.get(held);
    if (!buffer || buffer.sampleRate !== context.audio.prepare().sampleRate) {
      buffer = held.toAudioBuffer(context.audio.prepare());
      this.#buffers.set(held, buffer);
    }
    return buffer;
  }

  #teardown(): void {
    for (const release of this.#releases.splice(0)) release();
    if (this.#raf) cancelAnimationFrame(this.#raf);
    this.#raf = 0;
    const previous = this.#arrangement;
    this.#arrangement = undefined;
    if (previous) { this.#initial = previous.sequence; previous.dispose(); notifyModuleChange(this); }
  }

  /** Follow the playhead while the Session plays. */
  #animate = (): void => {
    if (this.#raf || typeof requestAnimationFrame !== 'function') return;
    const step = () => {
      this.#raf = 0;
      if (!this.#arrangement?.musicalTime.playing()) { this.#paintLanes(); return; }
      this.#paintLanes();
      this.#raf = requestAnimationFrame(step);
    };
    this.#raf = requestAnimationFrame(step);
  };

  #button(document: Document, icon: string, label: string): HTMLButtonElement {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'icon';
    button.setAttribute('part', 'arrangement-button');
    button.setAttribute('aria-label', label);
    button.title = label;
    button.innerHTML = svg(icon);
    return button;
  }

  /** How long the lanes are: past the last region, tempo change and point of the automation and the playhead, to the next bar. */
  #length(arrangement: Arrangement, map: TempoMap): number {
    if (this.#stillLength !== undefined) return this.#stillLength;
    const points = (this.#automation()?.records() ?? []).map(record => record.points[record.points.length - 1]?.timeSeconds ?? 0);
    const reach = Math.max(16, sequenceEnd(arrangement.sequence) + 4, arrangement.musicalTime.position() + 4, ...(map.toJSON().changes ?? []).map(change => change.at + 4),
      // A point at the end of its lane could not be moved along it.
      ...points.map(at => at + 0.5));
    try { return map.nextLine(reach, 'bar'); } catch { return reach; }
  }

  #map(arrangement: Arrangement): TempoMap {
    return arrangement.musicalTime.map?.() ?? new TempoMap(arrangement.musicalTime.tempo());
  }

  /** Bars with their numbers and the beats between them, from the Session's tempo map. */
  #ticks(map: TempoMap, length: number): TimelineTick[] {
    const ticks: TimelineTick[] = [];
    let at = 0;
    for (let count = 0; count < 4000 && at <= length; count++) {
      const {bar, beat} = map.barsBeatsTicksAt(at);
      const major = beat === 1;
      // Bars are numbered; a beat is a line alone.
      ticks.push({id: `t${count}`, position: at, level: major ? 'major' : 'minor', label: major ? String(bar) : ''});
      const next = map.nextLine(at, 'beat', false);
      if (!(next > at)) break;
      at = next;
    }
    return ticks;
  }

  #paint(): void {
    const arrangement = this.#arrangement;
    const box = this.#tracksBox;
    if (!box) return;
    const document = box.ownerDocument;
    const tracks = arrangement?.tracks ?? [];
    if (this.#selected && !this.#holds(this.#selected, tracks)) this.#selected = undefined;
    // Lanes are made for new tracks and let go for removed ones; the rest are kept and updated.
    for (const [id, lane] of this.#lanes) if (!tracks.some(track => track.id === id)) { lane.timeline.destroy(); lane.row.remove(); this.#lanes.delete(id); }
    tracks.forEach((track, index) => {
      let lane = this.#lanes.get(track.id);
      if (!lane) lane = this.#lane(document, track.id);
      if (box.children[index] !== lane.row) box.insertBefore(lane.row, box.children[index] ?? null);
      lane.name.textContent = String(index + 1);
      lane.name.setAttribute('aria-label', track.label ?? `Track ${index + 1}`);
      lane.name.setAttribute('aria-current', String(this.#selected?.track === track.id));
      lane.mute.setAttribute('aria-pressed', String(track.muted === true));
    });
    const can = (enabled: boolean, id: string) => { const button = this.#buttons.get(id); if (button) button.disabled = !enabled; };
    can(!!arrangement, 'track');
    can(!!arrangement, 'place');
    const change = this.#selected?.track === TEMPO;
    can(!!this.#selected?.region && !change, 'split');
    // The tempo at the start is always there.
    can(!!this.#selected?.region && this.#selected.region !== BASE, 'remove');
    const remove = this.#buttons.get('remove');
    if (remove) { remove.title = change ? 'Remove the tempo change' : 'Remove the region'; remove.setAttribute('aria-label', remove.title); }
    can(!!arrangement?.document.snapshot.canUndo, 'undo');
    can(!!arrangement?.document.snapshot.canRedo, 'redo');
    this.#buttons.get('snap')?.setAttribute('aria-pressed', String(this.#snap));
    // The tempo is the project's: a Session that only lends it to be read has no tempo lane.
    if (this.#tempo) this.#tempo.row.hidden = !arrangement?.musicalTime.setTempo;
    // Automation is the project's: without one to edit, the button is absent.
    const automation = this.#automation();
    const automate = this.#buttons.get('automation');
    if (automate) automate.hidden = !automation;
    this.#paintAutomation(automation);
    this.#paintLanes();
  }

  #paintLanes(): void {
    for (const notify of [...this.#notifies]) notify();
  }

  #lane(document: Document, trackId: string) {
    const row = document.createElement('div');
    row.className = 'track';
    row.setAttribute('part', 'arrangement-track');
    const head = document.createElement('div');
    head.className = 'head';
    head.setAttribute('part', 'arrangement-track-head');
    const name = document.createElement('button');
    name.type = 'button';
    name.className = 'name';
    name.setAttribute('part', 'arrangement-button');
    name.addEventListener('click', () => this.#select({track: trackId}));
    const mute = this.#button(document, ICONS.mute, 'Mute the track');
    mute.addEventListener('click', () => this.#guard(() => {
      const track = this.#arrangement?.tracks.find(item => item.id === trackId);
      if (track) this.#arrangement!.muteTrack(trackId, !track.muted);
    }));
    head.append(name, mute);
    const host = document.createElement('div');
    host.className = 'lane';
    host.setAttribute('part', 'arrangement-lane');
    row.append(head, host);
    const timeline = mountTimeline(host, {
      snapshot: () => {
        const arrangement = this.#arrangement;
        const track: SequenceTrack | undefined = arrangement?.tracks.find(item => item.id === trackId);
        if (!arrangement || !track) return {duration: 16, regions: []};
        const map = this.#map(arrangement);
        const duration = this.#length(arrangement, map);
        const ticks = this.#ticks(map, duration);
        return {
          duration, ticks, playhead: arrangement.musicalTime.position(),
          snap: this.#snap ? ticks.map(tick => tick.position) : [],
          regions: track.events.map(event => ({id: event.id, start: event.time, end: event.time + (event.duration ?? 0), label: this.#label(sourceLabel(event.value)),
            selected: this.#selected?.track === trackId && this.#selected.region === event.id})),
        };
      },
      seek: position => { void this.#arrangement?.context.session?.seek(position); },
      selectRegion: id => this.#select({track: trackId, region: id}),
      moveRegion: (id, start) => this.#guard(() => this.#arrangement?.move(trackId, id, start)),
      trimRegion: (id, start, end) => this.#guard(() => this.#arrangement?.trim(trackId, id, start, end)),
      splitRegion: (id, at) => this.#guard(() => this.#arrangement?.split(trackId, id, at)),
      subscribe: notify => { this.#notifies.add(notify); return () => { this.#notifies.delete(notify); }; },
    }, {label: `Track ${trackId}`, onError: error => this.#fail(error)});
    const lane = {row, timeline, name, mute};
    this.#lanes.set(trackId, lane);
    return lane;
  }

  /** Whether a selection still names something: a clip track, or a tempo the lane shows. */
  #holds({track, region}: {track: string; region?: string}, tracks: readonly SequenceTrack[]): boolean {
    if (track !== TEMPO) return tracks.some(item => item.id === track);
    return region === BASE || this.#changes()[Number(region?.slice(1))]?.bpm !== undefined;
  }

  /** The Session's tempo changes now, in order. */
  #changes(): TempoChange[] {
    const arrangement = this.#arrangement;
    return arrangement ? [...(this.#map(arrangement).toJSON().changes ?? [])].sort((a, b) => a.at - b.at) : [];
  }

  #setChanges(changes: readonly TempoChange[]): void {
    const set = this.#arrangement?.musicalTime.setTempo;
    if (!set) return;
    set({changes: [...changes].sort((a, b) => a.at - b.at)});
    this.#paint();
  }

  /** The tempo lane: the tempo at the start and each change, moved along the Session or added at the playhead. */
  #tempoLane(document: Document) {
    const row = document.createElement('div');
    row.className = 'track tempo';
    row.setAttribute('part', 'arrangement-tempo');
    const head = document.createElement('div');
    head.className = 'head';
    head.setAttribute('part', 'arrangement-track-head');
    const add = this.#button(document, ICONS.tempo, 'Change the tempo at the playhead');
    add.setAttribute('aria-haspopup', 'dialog');
    add.addEventListener('click', () => this.#guard(() => {
      const arrangement = this.#arrangement;
      if (!arrangement) return;
      const at = Math.round(arrangement.musicalTime.position() * 1000) / 1000;
      this.#openCard(add, 'Tempo', TEMPOS.map(bpm => ({label: String(bpm), run: () => {
        if (at <= 0) { arrangement.musicalTime.setTempo?.({bpm}); this.#paint(); return; }
        // A change already there takes the tempo and keeps its meter.
        const changes = this.#changes(), there = changes.find(change => Math.abs(change.at - at) <= 1e-3);
        this.#setChanges([...changes.filter(change => change !== there), {...there, at: there?.at ?? at, bpm}]);
      }})));
    }));
    head.append(add);
    const host = document.createElement('div');
    host.className = 'lane';
    host.setAttribute('part', 'arrangement-lane');
    row.append(head, host);
    const timeline = mountTimeline(host, {
      snapshot: () => {
        const arrangement = this.#arrangement;
        if (!arrangement) return {duration: 16, regions: []};
        const map = this.#map(arrangement);
        const duration = this.#length(arrangement, map);
        const ticks = this.#ticks(map, duration);
        const selected = (id: string) => this.#selected?.track === TEMPO && this.#selected.region === id;
        const changes = this.#changes();
        return {duration, ticks, playhead: arrangement.musicalTime.position(), snap: this.#snap ? ticks.map(tick => tick.position) : [],
          // Each tempo holds from its change to the next, drawn as a span with its number.
          regions: [{at: 0, bpm: map.tempoAt(0).bpm, id: BASE}, ...changes.flatMap((change, index) => change.bpm === undefined ? [] : [{at: change.at, bpm: change.bpm, id: `c${index}`}])]
            .map((item, index, all) => ({id: item.id, start: item.at, end: Math.max(item.at + 1e-3, all[index + 1]?.at ?? duration), label: String(Math.round(item.bpm)), selected: selected(item.id)}))};
      },
      seek: position => { void this.#arrangement?.context.session?.seek(position); },
      selectRegion: id => this.#select({track: TEMPO, region: id}),
      moveRegion: (id, start) => this.#guard(() => {
        if (id === BASE) return;
        const changes = this.#changes(), change = changes[Number(id.slice(1))];
        if (!change) return;
        const moved = {...change, at: Math.max(0, start)}, next = changes.map(item => item === change ? moved : item).sort((a, b) => a.at - b.at);
        const selected = this.#selected?.track === TEMPO ? changes[Number(this.#selected.region?.slice(1))] : undefined;
        this.#setChanges(next);
        // A change is named by its place among them: one that is moved past another stays selected under its new name.
        if (selected) this.#select({track: TEMPO, region: `c${next.indexOf(selected === change ? moved : selected)}`});
      }),
      subscribe: notify => { this.#notifies.add(notify); return () => { this.#notifies.delete(notify); }; },
    }, {label: 'Tempo', onError: error => this.#fail(error)});
    this.#tempo = {row, timeline, add};
    return this.#tempo;
  }

  /** The project's automation, when the Element plays in a project that lends it. */
  #automation(): ProjectAutomationAccess | undefined {
    return this.#arrangement?.context.capabilities.get(PROJECT_AUTOMATION);
  }

  /** One lane for each automation record, in the project's order. */
  #paintAutomation(access: ProjectAutomationAccess | undefined): void {
    const box = this.#automationBox;
    if (!box) return;
    const records = access?.records() ?? [];
    for (const [id, lane] of this.#curves) if (!records.some(record => record.id === id)) { lane.curve.destroy(); lane.row.remove(); this.#curves.delete(id); }
    records.forEach((record, index) => {
      const lane = this.#curves.get(record.id) ?? this.#curveLane(box.ownerDocument, record.id);
      if (box.children[index] !== lane.row) box.insertBefore(lane.row, box.children[index] ?? null);
      const label = access!.parameters().find(item => item.moduleId === record.target.moduleId && item.param === record.target.param)?.label ?? `${record.target.moduleId} ${record.target.param}`;
      lane.remove.setAttribute('aria-label', `Remove the automation of ${label}`);
      lane.remove.title = `Remove the automation of ${label}`;
      lane.curve.update?.();
    });
  }

  #curveLane(document: Document, id: string) {
    const row = document.createElement('div');
    row.className = 'track';
    row.setAttribute('part', 'arrangement-track');
    const head = document.createElement('div');
    head.className = 'head';
    head.setAttribute('part', 'arrangement-track-head');
    const remove = this.#button(document, ICONS.remove, 'Remove the automation');
    remove.addEventListener('click', () => this.#guard(() => {
      const access = this.#automation();
      if (access) access.update(access.records().filter(record => record.id !== id));
    }));
    head.append(remove);
    const host = document.createElement('div');
    host.className = 'lane';
    host.setAttribute('part', 'arrangement-lane');
    row.append(head, host);
    // The lane's x is the Session's position over the lanes' length; its y the parameter's range.
    const frame = () => {
      const access = this.#automation(), arrangement = this.#arrangement;
      const record = access?.records().find(item => item.id === id);
      const target = record && access!.parameters().find(item => item.moduleId === record.target.moduleId && item.param === record.target.param);
      if (!arrangement || !record || !target) return undefined;
      // Native AudioParam limits can span the entire float range. Use the same sweep as the dial.
      const {min, max} = target.displayRange ?? target;
      return {access: access!, record, length: this.#length(arrangement, this.#map(arrangement)), min, max};
    };
    /** The lane as it was drawn last, which is what an edit starts from. */
    let drawn: Lane = {points: [], length: 16, min: 0, max: 1};
    const curve = mountCurve(host, {
      snapshot: () => {
        const at = frame();
        if (!at) return {points: [{x: 0, y: 0}, {x: 1, y: 0}], disabled: true};
        const y = (value: number) => at.max === at.min ? 0 : Math.min(1, Math.max(0, (value - at.min) / (at.max - at.min)));
        const points: LanePoint[] = at.record.points.map(point => ({x: Math.min(1, point.timeSeconds / at.length), y: y(point.value), point}));
        if (!points.length) points.push({x: 0, y: 0});
        if (points[0]!.x > 0) points.unshift({x: 0, y: points[0]!.y});
        const last = points[points.length - 1]!;
        // The last point keeps the end beside it when it is dragged there: with another number of points the curve begins anew.
        if (last.x < 1 || (this.#still && points.length < drawn.points.length)) points.push({x: 1, y: last.y});
        drawn = {points, length: at.length, min: at.min, max: at.max};
        return {points};
      },
      setPoints: next => this.#guard(() => {
        const at = frame(), points = at && editedPoints(drawn, next);
        if (points) at.access.update(at.access.records().map(record => record.id === id ? {...at.record, enabled: true, points} : record));
      }),
      phase: () => {
        const arrangement = this.#arrangement;
        if (!arrangement) return undefined;
        return Math.min(1, arrangement.musicalTime.position() / this.#length(arrangement, this.#map(arrangement)));
      },
      subscribe: notify => { this.#notifies.add(notify); return () => { this.#notifies.delete(notify); }; },
      // As wide as the regions over it, so a point under a bar line is at that bar.
    }, {label: 'Automation', flush: true, onError: error => this.#fail(error)});
    const lane = {row, curve, remove};
    this.#curves.set(id, lane);
    return lane;
  }

  /** The card of the parameters that can be automated: each one not yet automated. */
  #openAutomate(trigger: HTMLButtonElement): void {
    const access = this.#automation();
    if (!access) return;
    const taken = new Set(access.records().map(record => `${record.target.moduleId}\u0000${record.target.param}`));
    const items = access.parameters().filter(item => !taken.has(`${item.moduleId}\u0000${item.param}`)).map(item => ({label: item.label, run: () => {
      const used = new Set(access.records().map(record => record.id));
      let number = 1;
      while (used.has(`lane${number}`)) number++;
      const {min, max} = item.displayRange ?? item;
      const start = Math.min(max, Math.max(min, item.baseValue ?? (min / 2 + max / 2)));
      access.update([...access.records(), {id: `lane${number}`, target: {moduleId: item.moduleId, param: item.param}, points: [{type: 'set', value: start, timeSeconds: 0}]}]);
      this.#announce(`Automating ${item.label}`);
    }}));
    this.#openCard(trigger, 'Automate', items);
  }

  #label(id: string): string { return this.#labels.get(id) ?? id; }

  #select(selected: {track: string; region?: string}): void {
    this.#selected = selected;
    this.#paint();
  }

  /** The card of what can be placed: every named buffer of the context, then the clips and scores given. */
  #openPlace(trigger: HTMLButtonElement): void {
    const arrangement = this.#arrangement;
    if (!arrangement) return;
    const buffers = sharedBuffersFor(arrangement.context.audio.prepare()).names();
    const sources: ({buffer: string} | {asset: string} | {score: string})[] = [...buffers.map(name => ({buffer: name})),
      ...[...this.#clips.keys()].map(id => ({asset: id})), ...[...this.#scores.keys()].map(id => ({score: id}))];
    this.#openCard(trigger, 'Place', sources.map(source => ({label: this.#label(sourceLabel({source})), run: () => this.#place(source)})));
  }

  /** An adjustment card over a scrim (Visual design): a grid of choices, each applied as it is chosen. */
  #openCard(trigger: HTMLButtonElement, title: string, items: readonly {label: string; run: () => void}[]): void {
    const frame = this.#frame;
    if (!frame) return;
    this.#card?.();
    const document = frame.ownerDocument;
    const scrim = document.createElement('div');
    scrim.className = 'scrim';
    scrim.setAttribute('part', 'arrangement-scrim');
    const card = document.createElement('div');
    card.className = 'card';
    card.setAttribute('part', 'arrangement-card');
    card.setAttribute('role', 'dialog');
    card.setAttribute('aria-modal', 'true');
    card.setAttribute('aria-label', title);
    const head = document.createElement('div');
    head.className = 'head-row';
    head.setAttribute('part', 'arrangement-card-head');
    const caption = document.createElement('span');
    caption.className = 'caption';
    caption.setAttribute('part', 'arrangement-caption');
    caption.textContent = title;
    const close = this.#button(document, ICONS.close, 'Close');
    head.append(caption, close);
    const list = document.createElement('div');
    list.className = 'choices';
    list.setAttribute('part', 'arrangement-choices');
    list.setAttribute('role', 'listbox');
    list.setAttribute('aria-label', title);
    const choices = items.map(item => {
      const choice = document.createElement('button');
      choice.type = 'button';
      choice.className = 'choice';
      choice.setAttribute('part', 'arrangement-choice');
      choice.setAttribute('role', 'option');
      choice.textContent = item.label;
      choice.title = item.label;
      choice.addEventListener('click', () => {
        finish();
        this.#guard(item.run);
      });
      return choice;
    });
    list.append(...choices);
    card.append(head, list);
    const finish = () => { scrim.remove(); card.remove(); this.#card = undefined; trigger.setAttribute('aria-expanded', 'false'); trigger.focus(); };
    card.addEventListener('keydown', event => {
      if (event.key === 'Escape') { event.preventDefault(); finish(); return; }
      if (event.key !== 'Tab') return;
      event.preventDefault();
      const focusables = [close, ...choices];
      const at = focusables.indexOf(focusedIn(card) as HTMLButtonElement);
      focusables[(at + (event.shiftKey ? -1 : 1) + focusables.length) % focusables.length]!.focus();
    });
    close.addEventListener('click', finish);
    scrim.addEventListener('pointerdown', finish);
    frame.append(scrim, card);
    trigger.setAttribute('aria-expanded', 'true');
    (choices[0] ?? close).focus();
    this.#card = finish;
  }

  #place(source: {buffer: string} | {asset: string} | {score: string}): void {
    const arrangement = this.#arrangement;
    if (!arrangement) return;
    const selected = this.#selected?.track === TEMPO ? undefined : this.#selected?.track;
    const track = selected ?? arrangement.tracks[0]?.id ?? arrangement.addTrack();
    const start = arrangement.musicalTime.position();
    // A score's length is its own: the region holds all of it.
    const duration = 'score' in source ? Math.max(0.5, this.#scores.get(source.score)?.durationSeconds ?? 8) : undefined;
    const region = arrangement.place(track, {source, start, ...(duration ? {duration} : {})});
    this.#select({track, region});
    this.#announce(`Placed ${this.#label(sourceLabel({source}))}`);
  }

  #splitAtPlayhead(): void {
    const arrangement = this.#arrangement, selected = this.#selected;
    if (!arrangement || !selected?.region || selected.track === TEMPO) return;
    arrangement.split(selected.track, selected.region, arrangement.musicalTime.position());
  }

  #removeSelected(): void {
    const arrangement = this.#arrangement, selected = this.#selected;
    if (!arrangement || !selected?.region) return;
    if (selected.track === TEMPO) {
      if (selected.region === BASE) return;
      const index = Number(selected.region.slice(1));
      this.#selected = undefined;
      // A change of the meter that stands there too stays: only the tempo is taken out.
      this.#setChanges(this.#changes().flatMap((change, at) => {
        if (at !== index) return [change];
        const {bpm: _removed, ...meter} = change;
        return meter.beatsPerBar === undefined && meter.beatUnit === undefined ? [] : [meter];
      }));
      this.#announce('Removed the tempo change');
      return;
    }
    arrangement.remove(selected.track, selected.region);
    this.#selected = {track: selected.track};
    this.#announce('Removed the region');
  }

  #announce(text: string): void { if (this.#status) this.#status.textContent = text; }

  #guard(run: () => unknown): void {
    try { run(); } catch (error) { this.#fail(error); }
  }

  #fail(error: unknown): void {
    const failure = error instanceof Error ? error : new Error(String(error));
    this.#announce(failure.message);
    this.dispatchEvent(new CustomEvent('webmusic:error', {detail: failure, bubbles: true, composed: true}));
  }
}

/** Register `<arrangement-view>` (or a custom tag). Idempotent and SSR-safe. */
export function defineArrangementViewElement(tag = 'arrangement-view'): void {
  defineOnce(tag, ArrangementViewElement);
}
