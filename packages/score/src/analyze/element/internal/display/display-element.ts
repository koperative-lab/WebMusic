// ============================================================================
// The shared shell of the four Score Analyze Elements (DEC-113).
//
// Each tag is one musical question — chord, interval, scale, rhythm — and
// `type` chooses how it is drawn, as `audio-meter` chooses among its meters
// (DEC-051). This shell owns what every display needs and none of them draws:
// the score it reads (`src`, `.score`, or the followed player's), the player
// it follows and the playhead predicted between its cursors, the notes that
// player holds, the frame and its palette, the canvas stage, seeking and the
// accessible reading. A display paints one frame from one state. The frame,
// its box and palette are the UI Kit's display frame, as Audio's Analyze
// Elements draw in (DEC-168).
// ============================================================================

import type {ModuleHandle} from '@webmusic/kernel/module';
import {
  DISPLAY_FRAME_LEAST, mountCanvasStage, mountDisplayFrame, mountSurfaceSlider,
  type CanvasStageFrame, type CanvasStageHandle, type DisplayFrameHandle, type DisplaySize, type SurfaceSliderHandle,
} from '@webmusic/ui/stage';
import type {StatusState} from '@webmusic/ui/status';
import {Rational, type Score} from '../../../../core';
import {createTransportClock, type TransportClock} from '../../../headless/transport-clock';
import {rateFromDurations} from '../../../core/transport-rate';
import {HTMLElementBase, cssSizeAttr, upgradeProperties} from '../../base';
import {
  bindAnalysisPlayer, readAnalysisPlayerScore, seekAnalysisPlayer,
  type AnalysisPlayerOwner, type AnalysisTimeUpdate,
} from '../player-binding';
import {createScoreSource} from '../score-source';
import {defaultDisplayPalette as defaultPalette} from '@webmusic/ui/stage';
import type {AnalysisPalette, AnalysisTheme} from '../../../render/palette';
import type {AnalysisDisplay, DisplayState} from '../../../render/types';

/** Detail of the `webscore:error` a display dispatches when it cannot load, draw or seek. */
export interface AnalysisErrorDetail {
  /** The tag that failed, such as `score-chord`. */
  operation: string;
  error: Error;
}

/** Detail of the `webscore:seek` a display dispatches when it moves the playhead. */
export interface AnalysisSeekDetail {
  quarters: number;
  seconds: number;
}

/** Attributes every Analyze Element observes; each tag adds its own musical ones. */
export const DISPLAY_ATTRIBUTES: readonly string[] = ['src', 'format', 'input', 'port', 'type', 'theme', 'size', 'width', 'height', 'aria-label'];

/** Problems already reported, so a frame loop says each once. */
const REPORTED = new Set<string>();

/** Shared shell; each tag names its displays and builds them. */
export abstract class AnalysisDisplayElement extends HTMLElementBase {
  /** How a host makes it as tall as a box (DEC-094): its `height` attribute is the frame's. */
  static readonly hostFit = Object.freeze({kind: 'attribute', least: DISPLAY_FRAME_LEAST} as const);

  /** The tag whose tokens and parts this class draws with, whatever it is registered as. */
  protected abstract readonly displayTag: string;
  /** The values of `type`, the first being the default. */
  protected abstract readonly displayTypes: readonly string[];
  /** Build one display. Called again when `type` changes. */
  protected abstract createDisplay(type: string): AnalysisDisplay;
  /** Whether this Element reads the notes held instead of a score (the chord tool's live mode). */
  protected get readsHeldNotes(): boolean { return false; }

  #shadow?: ShadowRoot;
  #frame?: DisplayFrameHandle;
  #stage?: CanvasStageHandle;
  #display?: AnalysisDisplay;
  #displayType?: string;
  #label = '';
  #slider?: SurfaceSliderHandle;
  #unwatch?: () => void;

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

  /** Size preset capping the adaptive height; reflects `size`. Unknown values read as `md`. */
  get size(): DisplaySize {
    const raw = this.getAttribute('size');
    return raw === 'sm' || raw === 'lg' ? raw : 'md';
  }
  set size(value: DisplaySize) { this.setAttribute('size', value); }

  /** Explicit host width as a CSS length (a bare number is pixels); `undefined` is fluid. */
  get width(): string | undefined { return cssSizeAttr(this, 'width'); }
  set width(value: string | number | undefined) {
    if (value === undefined || value === null || value === '') this.removeAttribute('width');
    else this.setAttribute('width', String(value));
  }

  /** The frame's fixed height as a CSS length (a bare number is pixels), or `undefined` to follow the width. */
  get height(): string | undefined { return cssSizeAttr(this, 'height'); }
  set height(value: string | number | undefined) {
    if (value === undefined || value === null || value === '') this.removeAttribute('height');
    else this.setAttribute('height', String(value));
  }

  /** The score the display reads now, once loaded. */
  protected get loadedScore(): Score | undefined { return this.#score; }

  connectedCallback(): void {
    upgradeProperties(this, ['inputModule', 'score', 'type', 'theme', 'size', 'width', 'height', ...this.upgradedProperties()]);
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
    this.#unwatch?.();
    this.#unwatch = undefined;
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
        this.#frame?.invalidatePalette();
        this.redraw();
        return;
      case 'size':
      case 'width':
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

  /** Say a problem once for each tag, however many frames meet it: two tools may have the same one. */
  protected warn(message: string): void {
    const text = `<${this.localName || this.displayTag}>: ${message}`;
    if (REPORTED.has(text)) return;
    REPORTED.add(text);
    console.warn(text);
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
      this.#frame = mountDisplayFrame(this.#shadow, {tag: this.displayTag});
    }
    // The frame outlives a connection and its watch does not: what it listens to belongs to the page.
    this.#unwatch?.();
    this.#unwatch = this.#frame?.watch(() => this.#stage?.redraw());
    this.#mountDisplay();
  }

  #mountDisplay(force = false): void {
    const frame = this.#frame?.frame;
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
    this.#frame!.invalidatePalette();
    this.#stage = mountCanvasStage(frame, {
      draw: (stageFrame) => this.#draw(stageFrame),
      status: () => this.#status(),
    }, {
      label: this.#display.label,
      fallbackWidth: 320,
      fallbackHeight: 160,
      parts: {root: `${this.displayTag}-stage`},
      onError: (error) => this.#report(error),
    });
  }

  /** Write the box the attributes ask for: the display's aspect and floor, the preset's cap or the fixed height, and the width. */
  #applySize(): void {
    this.#frame?.setBox({
      aspect: this.#display?.aspect ?? 2,
      size: this.size,
      height: this.height,
      width: this.width,
      minHeight: this.#display?.minHeight,
    });
  }

  #draw(frame: CanvasStageFrame): void {
    const display = this.#display;
    if (!display) return;
    this.#palette = this.#frame?.palette(frame.time, this.theme) ?? this.#palette;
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

  /** Say a failure of drawing or seeking once on the console, and each time as `webscore:error`. */
  #report(error: unknown): void {
    const failure = error instanceof Error ? error : new Error(String(error));
    this.warn(failure.message);
    this.#emitError(failure);
  }

  #emitError(error: Error): void {
    this.dispatchEvent(new CustomEvent<AnalysisErrorDetail>('webscore:error', {
      detail: {operation: this.displayTag, error}, bubbles: true, composed: true,
    }));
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
    // The source has said it on the console; the page hears it as an event.
    if (error) this.#emitError(new Error(error));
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
