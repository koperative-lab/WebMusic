// ============================================================================
// The shared shell of the four Score Analyze Elements (DEC-113).
//
// Each tag is one musical question — chord, interval, scale, rhythm — and
// `type` chooses how it is drawn, as `audio-meter` chooses among its meters
// (DEC-051). This shell owns what every display needs and none of them draws:
// the score it reads (`src`, `.score`, or the followed player's), the player
// it follows and the playhead predicted between its cursors, the notes that
// player holds, the frame and its palette, the canvas stage, seeking and the
// accessible reading. A display paints one frame from one state.
// ============================================================================

import type {ModuleHandle} from '@webmusic/kernel/module';
import {mountCanvasStage, mountSurfaceSlider, type CanvasStageFrame, type CanvasStageHandle, type SurfaceSliderHandle} from '@webmusic/ui/stage';
import type {StatusState} from '@webmusic/ui/status';
import {Rational, type Score} from '../../../../core';
import {createTransportClock, rateFromDurations, type TransportClock} from '../../../headless/transport-clock';
import {HTMLElementBase, upgradeProperties} from '../../base';
import {
  bindAnalysisPlayer, readAnalysisPlayerScore, seekAnalysisPlayer,
  type AnalysisPlayerOwner, type AnalysisTimeUpdate,
} from '../player-binding';
import {createScoreSource} from '../score-source';
import {defaultPalette, readPalette, type AnalysisPalette, type AnalysisTheme} from './palette';
import type {AnalysisDisplay, DisplayState} from './types';

/** Detail of the `webscore:seek` a display dispatches when it moves the playhead. */
export interface AnalysisSeekDetail {
  quarters: number;
  seconds: number;
}

/** Attributes every Analyze Element observes; each tag adds its own musical ones. */
export const DISPLAY_ATTRIBUTES: readonly string[] = ['src', 'format', 'input', 'port', 'type', 'theme', 'height', 'aria-label'];

/** How long a resolved palette is trusted before the tokens are read again. */
const PALETTE_REFRESH_MS = 500;

/** Problems already reported, so a frame loop says each once. */
const REPORTED = new Set<string>();

/** The frame's CSS, for the tag whose tokens it reads. */
function frameCss(tag: string): string {
  return `:host{display:block;box-sizing:border-box;inline-size:100%;min-inline-size:0;max-inline-size:100%}
:host([hidden]){display:none}
:where(.frame){box-sizing:border-box;position:relative;display:block;inline-size:100%;min-inline-size:0;overflow:hidden;
aspect-ratio:var(--wui-analysis-aspect,2);
block-size:var(--wm-${tag}-height,var(--wui-analysis-height,auto));
max-block-size:var(--wm-${tag}-height,var(--wui-analysis-max-height,var(--wm-surface-lg,216px)));
min-block-size:var(--wm-${tag}-min-height,var(--wui-analysis-min,4rem));
background:var(--wm-${tag}-background,var(--wm-component-background,var(--wm-surface,light-dark(#fff,#111))));
border:var(--wm-${tag}-border,var(--wm-component-border,var(--wm-line-width, 1px) solid var(--wm-border,light-dark(#d8d8d8,#333))));
padding:var(--wm-${tag}-padding,var(--wm-component-padding,.6rem));
border-radius:var(--wm-${tag}-radius,var(--wm-component-radius,var(--wm-control-radius,0)));
font-family:var(--wm-font-family,system-ui,sans-serif);
--wm-stage-surface-background:transparent;--wm-stage-surface-border:0;--wm-stage-surface-padding:0;--wm-stage-surface-radius:0;
--wm-stage-background:transparent;--wm-stage-border:0;--wm-stage-radius:0}
:where(.frame:focus-visible){outline:var(--wm-focus-ring,2px solid var(--wm-foreground,light-dark(#111,#eee)));outline-offset:-2px}
:where(.frame[data-seeks]){cursor:pointer}
:where(.palette){position:absolute;inset:0 auto auto 0;inline-size:0;block-size:0;overflow:hidden;visibility:hidden;pointer-events:none;
color:var(--wm-${tag}-foreground,var(--wm-foreground,light-dark(#111, #eee)));
column-rule-color:var(--wm-${tag}-active,var(--wm-accent,var(--wm-foreground,light-dark(#111, #eee))));
caret-color:var(--wm-${tag}-muted,var(--wm-foreground-muted,light-dark(#777, #aaa)));
border-color:var(--wm-${tag}-line,var(--wm-border,light-dark(#d8d8d8, #333)));
text-decoration-color:var(--wm-${tag}-raised,var(--wm-surface-muted,light-dark(#f3f3f3, #1c1c1c)));
outline-color:var(--wm-${tag}-playhead,var(--wm-playhead,#c0392b));
font-family:var(--wm-font-mono,ui-monospace,monospace)}`;
}

/** Shared shell; each tag names its displays and builds them. */
export abstract class AnalysisDisplayElement extends HTMLElementBase {
  /** How a host makes it as tall as a box (DEC-094): its `height` attribute is the frame's. */
  static readonly hostFit = Object.freeze({kind: 'attribute', least: 48} as const);

  /** The tag whose tokens and parts this class draws with, whatever it is registered as. */
  protected abstract readonly displayTag: string;
  /** The values of `type`, the first being the default. */
  protected abstract readonly displayTypes: readonly string[];
  /** Build one display. Called again when `type` changes. */
  protected abstract createDisplay(type: string): AnalysisDisplay;
  /** Whether this Element reads the notes held instead of a score (the chord tool's live mode). */
  protected get readsHeldNotes(): boolean { return false; }

  #shadow?: ShadowRoot;
  #frame?: HTMLElement;
  #probe?: HTMLElement;
  #stage?: CanvasStageHandle;
  #display?: AnalysisDisplay;
  #displayType?: string;
  #label = '';
  #slider?: SurfaceSliderHandle;

  #source = createScoreSource(this);
  #score?: Score;
  #loading = false;
  #error?: string;
  #player?: AnalysisPlayerOwner;
  #unbind?: () => void;
  #inputModule?: ModuleHandle | null;
  #bindRevision = 0;
  #loadRevision = 0;

  #clock: TransportClock = createTransportClock();
  #clockDuration = 0;
  #playing = false;
  #rate = 1;
  #seekRequest = 0;

  #held = new Map<number, number>();
  #heldList: readonly number[] = [];
  #heldAt = -Infinity;

  #revision = 0;
  #palette: AnalysisPalette = defaultPalette();
  #paletteAt = -Infinity;
  #paletteDirty = true;
  #frameId?: number;
  #lastFrame = {width: 0, height: 0};

  /**
   * Explicit module input (DEC-068): follow this module's `source` port (or
   * the one `port` names) instead of the `input` selector or the enclosing
   * scope. `null` unbinds; `undefined` returns to discovery.
   */
  get inputModule(): ModuleHandle | null | undefined { return this.#inputModule; }
  set inputModule(value: ModuleHandle | null | undefined) {
    if (value === this.#inputModule) return;
    this.#inputModule = value;
    if (!this.isConnected) return;
    this.#bindPlayer();
    void this.#refresh();
  }

  /** Assign a pre-loaded score programmatically (overrides `src`). */
  get score(): Score | undefined { return this.#source.score; }
  set score(score: Score | undefined) {
    this.#source.score = score;
    if (this.isConnected) void this.#refresh();
  }

  /** The display in use; reflects `type`, and an unknown value reads as the default. */
  get type(): string {
    const raw = this.getAttribute('type')?.trim().toLowerCase();
    return raw && this.displayTypes.includes(raw) ? raw : this.displayTypes[0]!;
  }
  set type(value: string) { this.setAttribute('type', value); }

  /** `mono` (default) draws in the neutral roles; `color` adds a hue per pitch class. */
  get theme(): AnalysisTheme { return this.getAttribute('theme') === 'color' ? 'color' : 'mono'; }
  set theme(value: AnalysisTheme) { this.setAttribute('theme', value); }

  /** The frame's fixed height as a CSS length, or `undefined` to follow the width. */
  get height(): string | undefined {
    const raw = this.getAttribute('height')?.trim();
    if (!raw) return undefined;
    return /^\d+(\.\d+)?$/.test(raw) ? `${raw}px` : raw;
  }
  set height(value: string | number | undefined) {
    if (value === undefined || value === '') this.removeAttribute('height');
    else this.setAttribute('height', String(value));
  }

  /** The score the display reads now, once loaded. */
  protected get loadedScore(): Score | undefined { return this.#score; }

  connectedCallback(): void {
    upgradeProperties(this, ['inputModule', 'score', 'type', 'theme', 'height', ...this.upgradedProperties()]);
    this.#mount();
    this.#bindPlayer();
    void this.#refresh();
  }

  disconnectedCallback(): void {
    this.#loadRevision += 1;
    this.#bindRevision += 1;
    this.#source.cancel();
    this.#unbind?.();
    this.#unbind = undefined;
    this.#player = undefined;
    this.#resetPlayer();
    this.#stopFrames();
    this.#slider?.destroy();
    this.#slider = undefined;
    this.#stage?.destroy();
    this.#stage = undefined;
    this.#display = undefined;
    this.#displayType = undefined;
  }

  attributeChangedCallback(name?: string, previous?: string | null, next?: string | null): void {
    if (!this.isConnected || previous === next) return;
    switch (name) {
      case 'src':
      case 'format':
        void this.#refresh();
        return;
      case 'input':
      case 'port':
        this.#bindPlayer();
        void this.#refresh();
        return;
      case 'type':
        this.#mountDisplay();
        return;
      case 'theme':
        this.#paletteDirty = true;
        this.redraw();
        return;
      case 'height':
        this.#applySize();
        this.redraw();
        return;
      case 'aria-label':
        this.#label = '';
        if (this.#display?.seeks) this.#mountDisplay(true);
        this.redraw();
        return;
      default:
        this.invalidate();
    }
  }

  /** Follow the player and read the score again, as after a change of mode. */
  protected reload(): void {
    if (!this.isConnected) return;
    this.#bindPlayer();
    void this.#refresh();
  }

  /** Properties a subclass reflects and wants upgraded from before definition. */
  protected upgradedProperties(): string[] { return []; }

  /** A musical setting changed: displays recompute what they memoised. */
  protected invalidate(): void {
    this.#revision += 1;
    this.redraw();
  }

  /** Paint one frame now, and keep painting while something moves. */
  protected redraw(): void {
    this.#paint();
    this.#schedule();
  }

  /** The notes the followed player holds changed. */
  protected heldNotesChanged(_held: readonly number[]): void {}

  /** The followed player or its score was replaced: what was held belongs to the old one. */
  protected playerReset(): void {}

  /** After each frame is painted, with the state it showed: what follows the playhead says what changed. */
  protected painted(_state: DisplayState): void {}

  /** Say a problem once, however many frames meet it. */
  protected warn(message: string): void {
    if (REPORTED.has(message)) return;
    REPORTED.add(message);
    console.warn(`<${this.localName || this.displayTag}>: ${message}`);
  }

  /** The state a display paints from, at the frame clock's `now`. */
  protected stateAt(now: number): DisplayState {
    const reading = this.#clock.readAt(now);
    const score = this.readsHeldNotes ? undefined : this.#score;
    const seconds = Math.max(0, reading.seconds);
    const quarters = score ? score.timeMap.secondsToQuarters(seconds).toFloat() : 0;
    return {
      score, revision: this.#revision, quarters, seconds,
      playing: this.#playing && !reading.held,
      sounding: this.#heldList, soundingAt: this.#heldAt, now, palette: this.#palette,
    };
  }

  /** Move the followed player to `quarters` and say so with `webscore:seek`. */
  protected seekTo(quarters: number): void {
    const score = this.#score;
    if (!score || !Number.isFinite(quarters) || this.readsHeldNotes) return;
    const end = score.durationQuarters.toFloat();
    const at = Math.max(0, Math.min(end, quarters));
    const seconds = Math.min(score.durationSeconds, Math.max(0, score.timeMap.quartersToSeconds(Rational.from(at))));
    const origin = this.#clock.readAt(this.#now()).seconds;
    // The display stands where it was sent at once, so a second key pressed
    // before the player answers steps on from here rather than from before.
    const place = () => {
      const now = this.#now();
      if (this.#playing) this.#clock.sample({nominalSeconds: seconds, rate: this.#rate, atMs: now});
      else this.#clock.stop(now, seconds);
    };
    place();
    const player = this.#player;
    const request = ++this.#seekRequest;
    const bound = this.#bindRevision;
    const current = () => this.#seekRequest === request && this.#bindRevision === bound && this.#player === player && this.isConnected;
    this.dispatchEvent(new CustomEvent<AnalysisSeekDetail>('webscore:seek', {detail: {quarters: at, seconds}, bubbles: true, composed: true}));
    const failed = (error: unknown) => {
      if (!current()) return;
      this.#clock.stop(this.#now(), origin);
      this.redraw();
      this.#report(error);
    };
    try {
      const pending = current() ? seekAnalysisPlayer(player, seconds, score, this.#rate, current) : undefined;
      if (pending) void Promise.resolve(pending).catch(failed);
    } catch (error) {
      failed(error);
    } finally {
      if (current()) {
        // A listener of the seek may have moved the player again; the request stands.
        place();
        this.redraw();
      }
    }
  }

  // -------------------------------------------------------------------------
  // Frame, stage and display.
  // -------------------------------------------------------------------------

  #mount(): void {
    const document = this.ownerDocument as Document | undefined;
    if (typeof document?.createElement !== 'function') return;
    if (!this.#shadow) {
      this.#shadow = this.shadowRoot ?? this.attachShadow({mode: 'open'});
      const style = document.createElement('style');
      style.textContent = frameCss(this.displayTag);
      const frame = document.createElement('div');
      frame.className = 'frame';
      frame.setAttribute('part', `frame ${this.localName}-frame`);
      const probe = document.createElement('span');
      probe.className = 'palette';
      probe.setAttribute('part', `${this.localName}-palette`);
      probe.setAttribute('aria-hidden', 'true');
      frame.append(probe);
      this.#shadow.append(style, frame);
      this.#frame = frame;
      this.#probe = probe;
    }
    this.#mountDisplay();
  }

  #mountDisplay(force = false): void {
    const frame = this.#frame;
    if (!frame) return;
    const raw = this.getAttribute('type');
    if (raw !== null && !this.displayTypes.includes(raw.trim().toLowerCase())) {
      this.warn(`type="${raw}" is not one of ${this.displayTypes.join(' / ')} — using ${this.displayTypes[0]}.`);
    }
    const type = this.type;
    if (!force && this.#stage && type === this.#displayType) return;
    this.#stage?.destroy();
    this.#display = this.createDisplay(type);
    this.#displayType = type;
    this.#label = '';
    frame.dataset.type = type;
    this.#slider?.destroy();
    this.#slider = undefined;
    if (this.#display.seeks) {
      // A display with a time axis is the playhead's slider: the UI Kit's
      // surface slider owns its focus, keys and value, the display its axis.
      frame.dataset.seeks = '';
      this.#slider = mountSurfaceSlider(frame, {
        snapshot: () => {
          const score = this.#score;
          const state = this.stateAt(this.#now());
          return {minimum: 0, maximum: score?.durationSeconds ?? 0, value: score ? state.seconds : 0, disabled: !score};
        },
        valueAt: (point) => this.#secondsAt(point.clientX, point.clientY) ?? this.stateAt(this.#now()).seconds,
        commit: (seconds) => this.#seekSeconds(seconds),
      }, {
        label: this.getAttribute('aria-label') ?? this.#display.label,
        pointerMode: 'click',
        keyboardStep: () => this.#beatSeconds(),
        formatValue: () => this.#display?.describe(this.stateAt(this.#now())) || undefined,
        onError: (error) => this.#report(error),
      });
    } else {
      delete frame.dataset.seeks;
    }
    this.#applySize();
    this.#paletteDirty = true;
    this.#stage = mountCanvasStage(frame, {
      draw: (stageFrame) => this.#draw(stageFrame),
      status: () => this.#status(),
    }, {
      label: this.#display.label,
      fallbackWidth: 320,
      fallbackHeight: 160,
      parts: {root: `${this.localName}-stage`},
      onError: (error) => this.#report(error),
    });
  }

  #applySize(): void {
    const frame = this.#frame;
    if (!frame) return;
    frame.style.setProperty('--wui-analysis-aspect', String(this.#display?.aspect ?? 2));
    const height = this.height;
    if (height) {
      // A height the host fixed is the frame's, small or not: it shows all of itself in it (DEC-099).
      frame.style.setProperty('--wui-analysis-height', height);
      frame.style.setProperty('--wui-analysis-max-height', height);
      frame.style.setProperty('--wui-analysis-min', '0px');
    } else {
      frame.style.removeProperty('--wui-analysis-height');
      frame.style.removeProperty('--wui-analysis-max-height');
      frame.style.setProperty('--wui-analysis-min', `${this.#display?.minHeight ?? 64}px`);
    }
  }

  #draw(frame: CanvasStageFrame): void {
    const display = this.#display;
    if (!display) return;
    if (this.#paletteDirty || frame.time - this.#paletteAt > PALETTE_REFRESH_MS) {
      this.#paletteDirty = false;
      this.#paletteAt = frame.time;
      this.#palette = readPalette(this.theme, this.#probe, this.#frame);
    }
    this.#lastFrame = {width: frame.width, height: frame.height};
    display.paint(frame, this.stateAt(frame.time));
  }

  /** Paint and say: the accessible reading follows the state even where no canvas paints. */
  #paint(): void {
    const display = this.#display;
    if (!display) return;
    const state = this.stateAt(this.#now());
    const reading = display.describe(state);
    const label = `${this.getAttribute('aria-label') ?? display.label}${reading ? `: ${reading}` : ''}`;
    if (label !== this.#label) {
      this.#label = label;
      this.#stage?.element.setAttribute('aria-label', label);
    }
    this.#slider?.update();
    this.#stage?.redraw();
    this.painted(state);
  }

  #status(): StatusState {
    if (this.#error) return {kind: 'error', message: this.#error};
    const native = this.#player?.playback?.snapshot();
    if (native?.readiness === 'error') {
      return {kind: 'error', message: native.error instanceof Error ? native.error.message : 'Could not load playback source.'};
    }
    if (this.#loading || (!this.#score && native?.readiness === 'loading')) return {kind: 'loading', message: 'Loading score…'};
    if (this.readsHeldNotes) {
      return !this.#player || native?.readiness === 'empty' || native?.readiness === 'disposed'
        ? {kind: 'waiting', message: 'Waiting for notes — set input or nest in a player.'} : {kind: 'ready'};
    }
    return this.#score ? {kind: 'ready'} : {kind: 'waiting', message: 'Waiting for a score — set input, src or .score.'};
  }

  /** Keep painting frames while the playhead moves or a display fades. */
  #schedule(): void {
    if (this.#frameId !== undefined || !this.#stage) return;
    const view = this.ownerDocument?.defaultView;
    if (!view?.requestAnimationFrame) return;
    const now = this.#now();
    const state = this.stateAt(now);
    if (!state.playing && !this.#display?.animating?.(state)) return;
    this.#frameId = view.requestAnimationFrame(() => {
      this.#frameId = undefined;
      this.#paint();
      this.#schedule();
    });
  }

  #stopFrames(): void {
    if (this.#frameId !== undefined) this.ownerDocument?.defaultView?.cancelAnimationFrame?.(this.#frameId);
    this.#frameId = undefined;
  }

  #now(): number {
    const view = this.ownerDocument?.defaultView;
    return view?.performance?.now?.() ?? Date.now();
  }

  /** The nominal seconds under a client point of the canvas, for a display that seeks. */
  #secondsAt(clientX: number, clientY: number): number | undefined {
    const display = this.#display;
    const canvas = this.#stage?.canvas;
    const score = this.#score;
    if (!display?.hit || !canvas || !score) return undefined;
    const box = canvas.getBoundingClientRect();
    const quarters = display.hit(clientX - box.left, clientY - box.top,
      {width: box.width || this.#lastFrame.width, height: box.height || this.#lastFrame.height}, this.stateAt(this.#now()));
    if (quarters === undefined) return undefined;
    const at = Math.max(0, Math.min(score.durationQuarters.toFloat(), quarters));
    return score.timeMap.quartersToSeconds(Rational.from(at));
  }

  /** One beat at the playhead, in nominal seconds: the arrow keys' step. */
  #beatSeconds(): number {
    const score = this.#score;
    if (!score) return 1;
    const quarters = this.stateAt(this.#now()).quarters;
    const from = Math.floor(quarters + 1e-9);
    const step = score.timeMap.quartersToSeconds(Rational.from(from + 1)) - score.timeMap.quartersToSeconds(Rational.from(from));
    return step > 0 ? step : 0.5;
  }

  #seekSeconds(seconds: number): void {
    const score = this.#score;
    if (!score) return;
    this.seekTo(score.timeMap.secondsToQuarters(Math.max(0, Math.min(score.durationSeconds, seconds))).toFloat());
  }

  #report(error: unknown): void {
    this.warn(error instanceof Error ? error.message : String(error));
  }

  // -------------------------------------------------------------------------
  // Score and player.
  // -------------------------------------------------------------------------

  async #refresh(): Promise<void> {
    const revision = ++this.#loadRevision;
    if (this.readsHeldNotes) {
      this.#source.cancel();
      this.#loading = false;
      this.#error = undefined;
      this.redraw();
      return;
    }
    this.#loading = !this.#source.score && Boolean(this.getAttribute('src'));
    this.#error = undefined;
    this.redraw();
    if (!this.#source.score && !this.getAttribute('src')) this.#source.borrowed = this.#player ? readAnalysisPlayerScore(this.#player) : undefined;
    const {score, stale, error} = await this.#source.load();
    if (stale || !this.isConnected || revision !== this.#loadRevision) return;
    this.#loading = false;
    this.#error = error;
    if (score !== this.#score) this.playerReset();
    this.#score = score;
    const native = this.#player?.playback?.snapshot();
    if (native && native.readiness !== 'unavailable' && native.score && score && score !== native.score) {
      this.#resetPlayer();
      this.setAttribute('data-player-state', 'mismatched');
    }
    const duration = score?.durationSeconds ?? 0;
    if (duration !== this.#clockDuration) {
      this.#clockDuration = duration;
      this.#clock = createTransportClock(duration > 0 ? {durationSeconds: duration} : {});
    }
    this.invalidate();
  }

  #bindPlayer(): void {
    const bound = ++this.#bindRevision;
    this.#unbind?.();
    this.#unbind = undefined;
    this.#player = undefined;
    this.#resetPlayer();
    const current = () => this.#bindRevision === bound && this.isConnected;
    this.#unbind = bindAnalysisPlayer(this, {
      score: () => this.readsHeldNotes ? undefined : this.#source.score ?? (this.getAttribute('src') ? this.#score : undefined),
      isCurrent: current,
      targetChanged: (target) => {
        if (!current()) return;
        this.#resetPlayer();
        this.#player = target;
        this.redraw();
      },
      dataChanged: () => {
        if (current() && !this.#source.score && !this.getAttribute('src')) void this.#refresh();
      },
      snapshot: () => { if (current()) this.redraw(); },
      reset: () => {
        if (!current()) return;
        this.#resetPlayer();
        this.redraw();
      },
      noteOn: (midi) => { if (current()) this.#hold(midi, 1); },
      noteOff: (midi) => { if (current()) this.#hold(midi, -1); },
      timeUpdate: (_seconds, update) => { if (current()) this.#follow(update); },
      end: () => {
        if (!current()) return;
        this.#playing = false;
        this.#clock.stop(this.#now(), this.#score?.durationSeconds);
        this.#releaseHeld();
        this.redraw();
      },
    }, this.#inputModule);
  }

  #follow(update: AnalysisTimeUpdate): void {
    this.#playing = update.playing ?? true;
    this.#rate = update.rate ?? rateFromDurations(this.#score?.durationSeconds ?? 0, update.transportDurationSeconds);
    if (this.#playing) this.#clock.sample({nominalSeconds: update.nominalSeconds, rate: this.#rate, atMs: this.#now()});
    else this.#clock.stop(this.#now(), update.nominalSeconds);
    this.redraw();
  }

  #hold(midi: number, delta: 1 | -1): void {
    const count = (this.#held.get(midi) ?? 0) + delta;
    if (count > 0) this.#held.set(midi, count);
    else this.#held.delete(midi);
    const list = [...this.#held.keys()].sort((a, b) => a - b);
    if (list.join() === this.#heldList.join()) return;
    this.#heldList = list;
    this.#heldAt = this.#now();
    this.heldNotesChanged(list);
    this.redraw();
  }

  #releaseHeld(): void {
    if (this.#held.size === 0) return;
    this.#held.clear();
    this.#heldList = [];
    this.#heldAt = this.#now();
    this.heldNotesChanged([]);
  }

  #resetPlayer(): void {
    this.#seekRequest += 1;
    this.#playing = false;
    this.#rate = 1;
    this.#releaseHeld();
    this.playerReset();
    this.#clockDuration = this.#score?.durationSeconds ?? 0;
    this.#clock = createTransportClock(this.#clockDuration > 0 ? {durationSeconds: this.#clockDuration} : {});
  }
}

/** One value of a fixed set, or `undefined` for absent; a misspelling is said once. */
export function pickWord<T extends string>(raw: string | null, allowed: readonly T[], attribute: string,
  warn: (message: string) => void): T | undefined {
  if (raw === null) return undefined;
  const value = raw.trim().toLowerCase();
  if ((allowed as readonly string[]).includes(value)) return value as T;
  warn(`${attribute}="${raw}" is not one of ${allowed.join(' / ')} — using ${allowed[0]}.`);
  return undefined;
}
