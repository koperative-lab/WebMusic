// ============================================================================
// <score-note-input> — discrete-note performance surface.
//
// The custom element owns host lifecycle, headless mapping and event dispatch.
// Its surface is composed from UI Kit objects (DEC-110, DEC-122) in
// internal/note-input-surface: a played keyboard, held buttons for pads and
// chords, and a toggle for musical typing. Every layout emits
// `webscore:noteon` / `webscore:noteoff` with `{id, midi, velocity, routed}`.
// ============================================================================

import {numAttr} from './internal/base';
import {HTMLElementBase, upgradeProperties} from './internal/base';
import {observeModuleContext, observeModuleTarget} from '@webmusic/kernel/element';
import {NoteOutputPort, type ModuleHandle, type ModulePort} from '@webmusic/kernel/module';
import {gestureTime} from '@webmusic/kernel/transport';
import {NoteInputController, SCORE_NOTE_INPUT} from '../headless/note-input';
import {
  mountNoteInputSurface,
  type NoteInputPadCell,
  type NoteInputSurfaceHandle,
  type NoteInputSurfaceState,
} from './internal/note-input-surface';
import {
  DEFAULT_CHORDS,
  gridIndexToRef,
  gridPadIndex,
  gridPadMidi,
  gridQwertyCellMidi,
  gridKeyboardMidi,
  normalizeNoteInputLayout,
  parseGridMap,
  qwertyLabelMap,
  qwertyMidi,
  QWERTY_GRID_COLS,
  QWERTY_GRID_KEYS,
  QWERTY_GRID_ROWS,
  QWERTY_SPAN,
  type NoteInputChord,
  type NoteInputDetail,
  type NoteInputLayout,
  type NoteInputPad,
  type NoteInputTarget,
} from '../core/note-input-model';
import {noteName} from './internal/note-names';
import {SCORE_PLAY_STYLE_CONTRACTS} from './internal/style-contracts';

export type {
  NoteInputChord,
  NoteInputDetail,
  NoteInputLayout,
  NoteInputPad,
} from '../core/note-input-model';

// Capture inherited UIKit values at the host, then apply legacy overrides at
// the presenter's root. Defining --wm-* defaults on :host would mask the app's
// inherited theme; referring to the same property on the root would cycle.
const NOTE_INPUT_THEME = [
  ['background', 'bg', 'var(--wm-surface,light-dark(#fff,#111))'],
  // Pads and chord cells are unfilled until pressed (Visual design → Controls).
  ['surface', 'surface', 'var(--wm-surface,light-dark(#fff,#111))'],
  ['key', 'key', 'var(--wm-surface,light-dark(#fff,#111))'],
  ['key-alt', 'key-alt', 'var(--wm-surface-inverse,light-dark(#222,#ddd))'],
  // A sounding key, pad or chord is the one place colour may appear.
  ['active', 'active', 'var(--wm-accent,light-dark(#444,#bbb))'],
  ['border', 'border', 'var(--wm-control-border,var(--wm-border,light-dark(#d8d8d8,#333)))'],
  ['label', 'label', 'var(--wm-foreground-muted,light-dark(#777,#aaa))'],
  ['label-active', 'label-active', 'var(--wm-accent-foreground,light-dark(#fff,#111))'],
  ['height', 'height', '120px'],
  ['cell-height', 'cell-height', '42px'],
  // Pads and chords sit in a hairline grid: the gap is the line.
  ['gap', 'gap', '1px'],
  ['radius', 'radius', 'var(--wm-control-radius,0)'],
  ['focus', 'focus', 'var(--wm-focus,light-dark(#444,#ccc))'],
  ['overlay', 'overlay', 'light-dark(rgb(255 255 255 / .82),rgb(17 17 17 / .82))'],
  ['accent', 'accent', 'var(--wm-accent,light-dark(#111,#eee))'],
  ['accent-foreground', 'accent-color', 'var(--wm-accent-foreground,light-dark(#fff,#111))'],
];
const NOTE_INPUT_COMPATIBILITY_STYLE = `
:host{min-width:0;max-width:100%;box-sizing:border-box;${NOTE_INPUT_THEME.map(([name, , fallback]) => `--wui-note-host-${name}:var(--wm-note-${name},${fallback});`).join('')}}
:host(:not([hidden])){display:block}
:host([hidden]){display:none}
:where([part~="score-note-input-root"]){${NOTE_INPUT_THEME.map(([name, legacy]) => `--wm-note-${name}:var(--note-input-${legacy},var(--wui-note-host-${name}));`).join('')}}
`;

export class NoteInputElement extends HTMLElementBase {
  /** What of this Element can be styled (DEC-101): the presenters it mounts, its own parts and tokens, and its style attributes. */
  static readonly styleContract = SCORE_PLAY_STYLE_CONTRACTS['score-note-input'];
  static get observedAttributes(): string[] {
    return ['layout', 'start', 'end', 'octaves', 'velocity', 'row-interval', 'keyboard', 'map', 'target', 'routing'];
  }

  /** Optional callback fired on every press/release. */
  onNote?: (midi: number, velocity: number, on: boolean) => void;
  #chords: NoteInputChord[] = DEFAULT_CHORDS;
  #pads?: NoteInputPad[];
  /** Override the chord set (layout="chords"). Setting it repaints the surface. */
  get chords(): NoteInputChord[] { return this.#chords; }
  set chords(chords: NoteInputChord[]) { this.#chords = chords; this.handle?.update(); }
  /**
   * Override the grid pad map (`layout="grid"`): `{midi, label}` per cell,
   * bottom-left first. A label other than the cell's address is drawn as the
   * cell's name, such as a SoundFont's sound. Setting it repaints the surface.
   */
  get pads(): NoteInputPad[] | undefined { return this.#pads; }
  set pads(pads: NoteInputPad[] | undefined) { this.#pads = pads; this.handle?.update(); }

  private root?: ShadowRoot;
  private handle?: NoteInputSurfaceHandle;
  private compatibilityStyle?: HTMLStyleElement;
  private octaveShift = 0;
  private renderRevision = 0;
  private dispatching = false;
  /** The gesture under way: a note is as old as what played it, however late the page came to that. */
  private gesture?: Event;
  private readonly noteQueue: Array<{detail: NoteInputDetail & {id: string}; on: boolean}> = [];
  private readonly held = new Map<number, NoteInputDetail & {id: string}>();
  private readonly controller = new NoteInputController({onError: error => this.reportError(error)});
  private explicitModuleTarget?: ModuleHandle | null;
  private resolutionRelease?: () => void;
  private targetRelease?: () => void;
  private noteTarget?: NoteInputTarget;
  private bindingGeneration = 0;
  private static nextModuleId = 0;
  private readonly moduleId = `score-note-input-${++NoteInputElement.nextModuleId}`;
  /** Every press and release, as note events on the module's `notes` output port. */
  private readonly noteOutput = new NoteOutputPort({id: 'notes'});
  private readonly noteModule: ModuleHandle = createModuleFacade(() => this.id || this.moduleId, Object.freeze([this.noteOutput]));

  /**
   * This surface as a note **Source** module (DEC-068): its `notes` output
   * port carries every press and release, so a recorder, a MIDI sink or a
   * project edge can consume it without DOM events.
   */
  get module(): ModuleHandle { return this.noteModule; }

  /** Explicit borrowed module; null deliberately disables automatic routing. */
  get moduleTarget(): ModuleHandle | null | undefined { return this.explicitModuleTarget; }
  set moduleTarget(target: ModuleHandle | null | undefined) {
    if (target === this.explicitModuleTarget) return;
    this.explicitModuleTarget = target;
    if (this.isConnected) this.bind();
  }

  /** `manual` keeps events/callbacks while disabling the automatic instrument route. */
  get routing(): 'auto' | 'manual' { return this.getAttribute('routing') === 'manual' ? 'manual' : 'auto'; }
  set routing(value: 'auto' | 'manual') { this.setAttribute('routing', value); }

  connectedCallback(): void {
    upgradeProperties(this, ['onNote', 'chords', 'pads', 'moduleTarget', 'routing']);
    if (!this.root) {
      this.root = this.attachShadow({mode: 'open'});
      const hear = (event: Event): void => { this.gesture = event; };
      for (const type of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel', 'keydown', 'keyup', 'focusout']) this.root.addEventListener(type, hear, true);
    }
    this.render();
    this.bind();
  }

  disconnectedCallback(): void {
    this.renderRevision += 1;
    const handle = this.handle;
    this.handle = undefined;
    try { handle?.destroy(); } finally {
      this.releaseBinding();
      this.controller.releaseAll();
    }
  }

  attributeChangedCallback(name: string): void {
    if (!this.isConnected) return;
    if (name === 'target' || name === 'routing') this.bind();
    else this.render();
  }

  /** Release every held note and forget pointer, chord, and keyboard state. */
  releaseHeld(): void {
    this.handle?.releaseAll();
  }

  private releaseBinding(): void {
    this.bindingGeneration += 1;
    const releases = [this.resolutionRelease, this.targetRelease];
    this.resolutionRelease = this.targetRelease = undefined;
    this.noteTarget = undefined;
    this.controller.setTarget(undefined);
    for (const release of releases) {
      try { release?.(); } catch (error) { this.reportError(error); }
    }
  }

  private bind(): void {
    this.releaseHeld();
    this.releaseBinding();
    if (!this.isConnected || this.routing === 'manual') return;
    const generation = this.bindingGeneration;
    let previous: ModuleHandle | undefined;
    const bind = (target: ModuleHandle | undefined): void => {
      if (generation !== this.bindingGeneration || !this.isConnected) return;
      if (target !== previous) this.releaseHeld();
      previous = target;
      this.targetRelease?.();
      this.targetRelease = undefined;
      const refresh = (): void => {
        if (generation !== this.bindingGeneration || !this.isConnected) return;
        const next = target?.capabilities?.get(SCORE_NOTE_INPUT);
        if (next !== this.noteTarget) this.releaseHeld();
        if (generation !== this.bindingGeneration || !this.isConnected) return;
        this.noteTarget = next;
        this.controller.setTarget(next);
      };
      refresh();
      const release = target?.subscribe?.(refresh);
      if (generation === this.bindingGeneration && this.isConnected) this.targetRelease = release;
      else release?.();
    };
    let release: (() => void) | undefined;
    try {
      if (this.explicitModuleTarget !== undefined) bind(this.explicitModuleTarget ?? undefined);
      else if (this.hasAttribute('target')) {
        release = observeModuleTarget(this, this.getAttribute('target') ?? '', bind);
      } else {
        release = observeModuleContext(this, context => bind(context?.target));
      }
      if (generation === this.bindingGeneration && this.isConnected) this.resolutionRelease = release;
      else release?.();
    } catch (error) { this.reportError(error); }
  }

  private reportError(error: unknown): void {
    this.dispatchEvent(new CustomEvent('webscore:error', {
      detail: {operation: 'score-note-input', error}, bubbles: true, composed: true,
    }));
  }

  get layout(): NoteInputLayout {
    return normalizeNoteInputLayout(this.getAttribute('layout'));
  }
  set layout(value: NoteInputLayout) {
    this.setAttribute('layout', value);
  }

  private get startMidi(): number {
    return numAttr(this, 'start', this.layout === 'piano' ? 48 : 60);
  }
  private get endMidi(): number {
    // The keyboard includes both endpoints. Keep the authored end for a return to a custom span.
    const octaves = numAttr(this, 'octaves', 0);
    if (this.layout === 'piano' && Number.isInteger(octaves) && octaves >= 1 && octaves <= 7) {
      return Math.min(127, Math.max(0, this.startMidi) + 12 * octaves - 1);
    }
    return numAttr(this, 'end', this.layout === 'piano' ? 71 : 72);
  }
  private get velocity(): number {
    return numAttr(this, 'velocity', this.layout === 'grid' ? 110 : 100, 1, 127);
  }
  private get rowInterval(): number {
    return numAttr(this, 'row-interval', 5);
  }
  private get qwertyEnabled(): boolean {
    return this.hasAttribute('keyboard');
  }

  get map(): string | null {
    return this.getAttribute('map');
  }
  set map(value: string | null) {
    if (value == null || value === '') this.removeAttribute('map');
    else this.setAttribute('map', value);
  }

  private resolveGridPads(): readonly (NoteInputPad | undefined)[] | undefined {
    if (this.pads != null) return this.pads;
    const raw = this.map;
    return raw?.trim() ? parseGridMap(raw) : undefined;
  }

  private gridUsesMapOnly(): boolean {
    return this.pads == null && Boolean(this.map?.trim());
  }

  /** MIDI note played by A at the current octave shift. */
  private get baseC(): number {
    const anchor = this.layout === 'grid' ? numAttr(this, 'start', 48) : this.startMidi;
    return anchor + this.octaveShift * 12;
  }

  private render(): void {
    if (!this.root) return;
    const revision = ++this.renderRevision;
    const previous = this.handle;
    this.handle = undefined;
    previous?.destroy();
    if (revision !== this.renderRevision || !this.isConnected) return;
    this.octaveShift = 0;
    const ownerDocument = (this.root as unknown as {ownerDocument?: Document}).ownerDocument;
    if (!ownerDocument) return;
    const handle = mountNoteInputSurface(this.root, {
      snapshot: () => this.noteSurfaceState(),
      setNote: (midi, on) => this.fire(midi, on),
      midiForKey: (code) => this.qwertyMidiForCode(code),
      canShiftOctave: (delta) => this.canShiftOctave(delta),
      requestOctaveShift: (delta) => this.shiftOctave(delta),
    }, {keyName: noteName, onError: (error) => this.reportError(error)});
    if (revision !== this.renderRevision || !this.isConnected) {
      handle.destroy();
      return;
    }
    this.handle = handle;
    if (!this.compatibilityStyle) {
      this.compatibilityStyle = ownerDocument.createElement('style');
      this.compatibilityStyle.textContent = NOTE_INPUT_COMPATIBILITY_STYLE;
    }
    this.root.append(this.compatibilityStyle);
  }

  private noteSurfaceState(): NoteInputSurfaceState {
    const layout = this.layout;
    const keyboard = this.qwertyEnabled;
    const start = this.startMidi, end = this.endMidi;
    return {
      layout,
      keyboard,
      mapOnly: this.gridUsesMapOnly(),
      octaveLabel: `${noteName(this.baseC)} – ${noteName(this.baseC + QWERTY_SPAN)}`,
      // Typing plays the octave and a half from A; without it the range is the attributes'.
      low: keyboard ? this.baseC : Math.min(start, end),
      high: keyboard ? this.baseC + QWERTY_SPAN : Math.max(start, end),
      keyLabels: keyboard && layout === 'piano' ? qwertyLabelMap(this.baseC) : undefined,
      pads: layout === 'grid' ? this.gridCells() : undefined,
      chords: layout === 'chords'
        ? this.chords.map((chord, index) => ({label: chord.label, index, midis: chord.notes}))
        : undefined,
    };
  }

  private gridCells(): NoteInputPadCell[] {
    const pads = this.resolveGridPads();
    const mapOnly = this.gridUsesMapOnly();
    const cells: NoteInputPadCell[] = [];
    for (let row = 0; row < QWERTY_GRID_ROWS; row += 1) {
      for (let column = 0; column < QWERTY_GRID_COLS; column += 1) {
        const code = QWERTY_GRID_KEYS[row][column].code;
        const index = gridPadIndex(QWERTY_GRID_ROWS, QWERTY_GRID_COLS, row, column);
        const pad = pads?.[index];
        const ref = gridIndexToRef(row, column);
        cells.push({
          code,
          ref,
          // A pad's own name, such as a SoundFont's sound; a map gives each pad its address, which `ref` already shows.
          ...(pad?.label && pad.label !== ref && pad.midi != null ? {label: pad.label} : {}),
          midi: this.qwertyEnabled
            ? gridQwertyCellMidi(this.baseC, index, code, pad, mapOnly) ?? undefined
            : gridPadMidi(index, pad) ?? undefined,
        });
      }
    }
    return cells;
  }

  private qwertyMidiForCode(code: string): number | null {
    if (this.layout === 'grid') {
      return gridKeyboardMidi(this.baseC, code, this.resolveGridPads(), this.gridUsesMapOnly());
    }
    return qwertyMidi(code, this.baseC);
  }

  private shiftOctave(delta: number): void {
    const next = Math.max(-3, Math.min(4, this.octaveShift + delta));
    if (next === this.octaveShift) return;
    this.releaseHeld();
    this.octaveShift = next;
    this.handle?.update();
  }

  private canShiftOctave(delta: number): boolean {
    const next = Math.max(-3, Math.min(4, this.octaveShift + delta));
    return next !== this.octaveShift;
  }

  private emitNote(detail: NoteInputDetail & {id: string}, on: boolean): void {
    const time = gestureTime(this.gesture?.eventPhase ? this.gesture : {}) / 1000;
    this.noteOutput.emit({
      occurrenceId: detail.id, sourceId: this.noteModule.id, pitch: {midi: detail.midi},
      velocity: Math.max(0, Math.min(1, detail.velocity / 127)), gate: on ? 'on' : 'off',
      axis: 'performance-seconds', time, epoch: 0,
    });
  }

  private fire(midi: number, on: boolean): void {
    const revision = this.renderRevision;
    let detail: NoteInputDetail & {id: string};
    if (on) {
      if (this.held.has(midi)) return;
      const routed = this.controller.connected;
      detail = {...this.controller.press(midi, this.velocity), routed};
      // Event consumers may decorate their payload; never expose the record
      // whose identity determines which borrowed instrument gate we release.
      this.held.set(midi, {...detail});
    } else {
      const held = this.held.get(midi);
      if (!held) return;
      this.held.delete(midi);
      this.controller.release(held.id);
      detail = {...held, velocity: this.velocity};
    }
    this.noteQueue.push({detail, on});
    // A target's preparation or error observer can synchronously remove this
    // surface before press() returns its id. Publish that attack/release pair
    // in order and do not leave a phantom hold behind on reconnect.
    if (on && (revision !== this.renderRevision || !this.isConnected)) {
      this.fire(midi, false);
      return;
    }
    if (this.dispatching) return;
    this.dispatching = true;
    let failed = false;
    let failure: unknown;
    try {
      // A listener can replace this layout or remove the host, causing a
      // synchronous release. Finish both attack outputs before that release.
      for (let index = 0; index < this.noteQueue.length; index += 1) {
        const next = this.noteQueue[index];
        try {
          this.emitNote(next.detail, next.on);
          this.dispatchEvent(new CustomEvent(next.on ? 'webscore:noteon' : 'webscore:noteoff', {
            detail: next.detail, bubbles: true, composed: true,
          }));
          this.onNote?.(next.detail.midi, next.detail.velocity, next.on);
        } catch (error) {
          if (!failed) failure = error;
          failed = true;
        }
      }
    } finally {
      this.noteQueue.length = 0;
      this.dispatching = false;
    }
    if (failed) throw failure;
  }
}

/** Register `<score-note-input>`. Call once in the browser. */
export function defineNoteInputElement(tag = 'score-note-input'): void {
  if (typeof customElements !== 'undefined' && !customElements.get(tag)) {
    customElements.define(tag, NoteInputElement);
  }
}

/** A frozen module handle whose ID follows the element's DOM id (DEC-068). */
function createModuleFacade(id: () => string, ports: readonly ModulePort[]): ModuleHandle {
  return Object.freeze({
    get id() { return id(); },
    ports: () => ports,
  });
}
