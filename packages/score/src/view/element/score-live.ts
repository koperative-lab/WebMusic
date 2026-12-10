// ============================================================================
// <score-live> — the notes heard in the last seconds, scrolling as they are
// played (DEC-170). Score's counterpart of <audio-live>.
//
// <score-view> draws a score that already exists, ahead of and behind its
// playhead; this draws what has sounded, as it sounds: a note appears when it
// begins, grows while it is held and slides away once released. It follows
// what <score-pitch> follows — a player, a note source such as
// <score-note-input>, a Rack part, or a module's source port — and owns no
// clock: each note is stamped with this window's clock when it arrives.
//
// Live notes have no rhythm yet, so only the drawings whose time axis is
// continuous apply: `piano-roll` and `waterfall`. Notation of what was played
// is <score-recorder>'s take drawn by <score-view>.
//
// Attributes: type input port window-seconds width height min-pitch max-pitch
//             note-color active-note-color
// Properties: .inputModule .active
// ============================================================================

import type {ModuleHandle} from '@webmusic/kernel/module';
import {mountCanvasStage, type CanvasStageHandle} from '@webmusic/ui/stage';
import type {StatusState} from '@webmusic/ui/status';
import {createLiveNoteView, type LiveNoteView} from '../headless/live-notes';
import {paintLiveNotes, type LiveNotesType} from '../render/live-notes';
import {bindViewPlayer, type ViewPlayerOwner} from './internal/player-binding';
import {HTMLElementBase, cssSizeAttr, defineOnce, numAttr, upgradeProperties} from './base';
import {SCORE_VIEW_STYLE_CONTRACTS} from './internal/style-contracts';

/** The two drawings of `<score-live>`. */
export type ScoreLiveType = LiveNotesType;

const TYPES: ReadonlySet<string> = new Set(['piano-roll', 'waterfall'] satisfies ScoreLiveType[]);
const WAITING: StatusState = {kind: 'waiting', message: 'Waiting for a note source'};

/**
 * `<score-live>` — draw what is being played right now.
 *
 * ```html
 * <score-note-input id="keys"></score-note-input>
 * <score-live input="#keys" window-seconds="6"></score-live>
 * <score-live input="#player" type="waterfall" min-pitch="36" max-pitch="96"></score-live>
 * ```
 *
 * Point `input` at a player, a Rack part or any element dispatching
 * `webscore:noteon` / `webscore:noteoff`, or assign `.inputModule`; with
 * `port`, it follows that module's source port, as `<score-pitch>` does. A
 * stop or a seek ends the notes held; a new source starts an empty window.
 */
export class ScoreLiveElement extends HTMLElementBase {
  /** What of this Element can be styled (DEC-101): the presenters it mounts, its own parts and tokens, and its style attributes. */
  static readonly styleContract = SCORE_VIEW_STYLE_CONTRACTS['score-live'];
  /** How a host makes it as tall as a box (DEC-094), applied by Kernel `fitElementHeight`. Its `height` attribute is the drawing's. */
  static readonly hostFit = Object.freeze({kind: 'attribute', least: 32} as const);
  static get observedAttributes(): string[] {
    return ['type', 'input', 'port', 'window-seconds', 'width', 'height', 'min-pitch', 'max-pitch', 'note-color', 'active-note-color'];
  }

  #notes: LiveNoteView = createLiveNoteView();
  #stage?: CanvasStageHandle;
  #hostStyle?: HTMLStyleElement;
  #unbind?: () => void;
  #target?: ViewPlayerOwner;
  #status: StatusState = WAITING;
  #inputModule?: ModuleHandle | null;
  #frame?: number;
  /** Whether the last frame had notes in its window, which keep it scrolling. */
  #moving = false;
  #ownedSizes = new Map<string, string>();
  #frameError?: Error;

  /** Which drawing: `piano-roll` (default) or `waterfall`. */
  get type(): ScoreLiveType {
    const raw = this.getAttribute('type');
    return raw !== null && TYPES.has(raw) ? raw as ScoreLiveType : 'piano-roll';
  }

  set type(type: ScoreLiveType) { this.setAttribute('type', type); }

  /** Seconds of history drawn. Defaults to 5; at least 0.5. */
  get windowSeconds(): number { return Math.max(0.5, numAttr(this, 'window-seconds', 5)); }

  /**
   * Explicit module input (DEC-068): follow this module's `source` port (or
   * the one `port` names). `null` follows nothing; `undefined` returns to the
   * `input` selector, then the enclosing player.
   */
  get inputModule(): ModuleHandle | null | undefined { return this.#inputModule; }
  set inputModule(value: ModuleHandle | null | undefined) {
    if (value === this.#inputModule) return;
    this.#inputModule = value;
    if (this.isConnected) this.#bind();
  }

  /** MIDI pitches held now, ascending, one entry per occurrence. */
  get active(): number[] { return [...this.#notes.snapshot(this.#now()).held]; }

  connectedCallback(): void {
    upgradeProperties(this, ['type', 'inputModule']);
    this.#notes.setWindowSeconds(this.windowSeconds);
    this.#mountHostStyle();
    this.#applySize();
    this.#mount();
    this.#bind();
  }

  disconnectedCallback(): void {
    const unbind = this.#unbind;
    this.#unbind = undefined;
    try { unbind?.(); } finally {
      this.#cancelFrame();
      this.#stage?.destroy();
      this.#stage = undefined;
      this.#hostStyle?.remove();
      this.#hostStyle = undefined;
      this.#target = undefined;
      this.#notes.clear();
      this.#status = WAITING;
      this.#frameError = undefined;
    }
  }

  attributeChangedCallback(name?: string, previous?: string | null, next?: string | null): void {
    if (!this.isConnected || !this.#stage || previous === next) return;
    if (name === 'input' || name === 'port') this.#bind();
    else if (name === 'window-seconds') {
      this.#notes.setWindowSeconds(this.windowSeconds);
      this.#redraw();
    } else if (name === 'width' || name === 'height') {
      this.#applySize();
      this.#stage.update();
    } else this.#redraw();
  }

  /** This window's clock, in seconds: the one each note is stamped with and each frame is drawn at. */
  #now(): number {
    const clock = this.ownerDocument?.defaultView?.performance ?? globalThis.performance;
    return (clock?.now() ?? Date.now()) / 1000;
  }

  #bind(): void {
    const unbind = this.#unbind;
    this.#unbind = undefined;
    try { unbind?.(); } finally {
      this.#target = undefined;
      this.#notes.clear();
      this.#setStatus(WAITING);
    }
    this.#unbind = bindViewPlayer(this, {
      // A stop, a seek or a new score ends what was held; what was played stays until it scrolls away.
      reset: () => { this.#notes.releaseAll(this.#now()); this.#redraw(); },
      end: () => { this.#notes.releaseAll(this.#now()); this.#redraw(); },
      targetChanged: (target) => {
        if (target !== this.#target) this.#notes.clear();
        this.#target = target;
        this.#setStatus(target ? {kind: 'ready'} : WAITING);
      },
      readinessChanged: (snapshot) => {
        this.#setStatus(snapshot.readiness === 'loading' ? {kind: 'loading', message: 'Loading note source'}
          : snapshot.readiness === 'error'
            ? {kind: 'error', message: snapshot.error instanceof Error ? snapshot.error.message : 'Unable to load note source.'}
            : snapshot.readiness === 'disposed' ? WAITING : {kind: 'ready'});
      },
      noteOn: ({midi}) => { this.#notes.noteOn(midi, this.#now()); this.#schedule(); },
      noteOff: ({midi}) => { this.#notes.noteOff(midi, this.#now()); this.#schedule(); },
    }, this.#inputModule);
  }

  #setStatus(status: StatusState): void {
    if (status.kind === this.#status.kind && status.message === this.#status.message) return;
    this.#status = status;
    this.#redraw();
  }

  #mountHostStyle(): void {
    if (this.#hostStyle || !this.ownerDocument) return;
    const style = this.ownerDocument.createElement('style');
    const selector = this.localName.replace(/[^a-z0-9-]/gi, (char) => `\\${char.codePointAt(0)!.toString(16)} `);
    style.textContent = `:where(${selector}) { position: relative; box-sizing: border-box; min-width: 0; max-width: 100%; }
:where(${selector}:not([hidden])) { display: block; }`;
    this.#hostStyle = style;
    this.prepend(style);
  }

  /** `width` and `height` are defaults, like an <img>'s: only a size this element wrote is ever removed. */
  #applySize(): void {
    const style = (this as {style?: CSSStyleDeclaration}).style;
    if (!style) return;
    const apply = (property: string, value: string | undefined): void => {
      if (value) {
        style.setProperty(property, value);
        this.#ownedSizes.set(property, value);
      } else if (this.#ownedSizes.has(property)) {
        if (style.getPropertyValue(property) === this.#ownedSizes.get(property)) style.removeProperty(property);
        this.#ownedSizes.delete(property);
      }
    };
    apply('width', cssSizeAttr(this, 'width'));
    apply('height', cssSizeAttr(this, 'height') ?? '10rem');
  }

  #mount(): void {
    this.#stage?.destroy();
    this.#stage = mountCanvasStage(this, {
      draw: (frame) => {
        const snapshot = this.#notes.snapshot(frame.time / 1000);
        paintLiveNotes(frame, snapshot, this.type, {
          minPitch: this.#pitchAttribute('min-pitch'),
          maxPitch: this.#pitchAttribute('max-pitch'),
          noteColor: this.getAttribute('note-color') || undefined,
          activeNoteColor: this.getAttribute('active-note-color') || undefined,
        });
        this.#moving = snapshot.notes.length > 0;
        this.#frameError = undefined;
      },
      status: () => this.#frameError ? {kind: 'error', message: this.#frameError.message} : this.#status,
    }, {
      label: this.getAttribute('aria-label') ?? 'Live notes',
      fallbackWidth: 320,
      fallbackHeight: 160,
      onError: (error) => {
        this.#frameError = error instanceof Error ? error : new Error(String(error));
        this.dispatchEvent(new CustomEvent('webscore:error', {detail: {error: this.#frameError}, bubbles: true, composed: true}));
      },
    });
    // Theme the public stage handle as <score-view> does, without shadowing inherited presenter tokens.
    this.#stage.element.style.background = 'var(--wm-score-view-background, var(--wm-stage-background, var(--wm-stage-surface-background, var(--wm-component-background, var(--wm-surface, light-dark(#fff, #111))))))';
  }

  #pitchAttribute(name: string): number | undefined {
    const value = numAttr(this, name, Number.NaN);
    return Number.isFinite(value) ? value : undefined;
  }

  #redraw(): void {
    this.#stage?.redraw();
    if (this.#moving) this.#schedule();
  }

  /** Draw every frame while notes are in the window; a silent, empty window costs nothing. */
  #schedule(): void {
    const view = this.ownerDocument?.defaultView;
    if (this.#frame !== undefined || !this.#stage || !view?.requestAnimationFrame) return;
    this.#frame = view.requestAnimationFrame(() => {
      this.#frame = undefined;
      this.#stage?.redraw();
      if (this.#moving) this.#schedule();
    });
  }

  #cancelFrame(): void {
    if (this.#frame !== undefined) this.ownerDocument?.defaultView?.cancelAnimationFrame?.(this.#frame);
    this.#frame = undefined;
    this.#moving = false;
  }
}

/** Register `<score-live>` (or a custom tag). Idempotent and SSR-safe. */
export function defineScoreLiveElement(tag = 'score-live'): void {
  defineOnce(tag, ScoreLiveElement);
}
