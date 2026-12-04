import {mountStatus, type StatusHandle, type StatusState} from '@webmusic/ui/status';
import {
  mountKeyboard,
  mountFretboard,
  type KeyboardHandle,
  type FretboardHandle,
  type FretMark,
  type KeyboardDirection,
} from '@webmusic/ui/pitch';
import {
  currentFretFingering,
  type CurrentFretMark,
  parseViewTuning,
  readoutPitch,
  type PitchReadoutSpelling,
} from '../core/pitch-readout';
import {createPitchView} from '../headless/pitch-view';
import {arrangeForGuitar, type GuitarArrangement, type GuitarPosition} from '../core/guitar-arrangement';
import {mountPitchStaff, type PitchStaffHandle, type PitchStaffNote} from '../render/pitch-staff';
import type {Note, Score} from '../../core';

/** Each score's notes by part and ID, for the written value of a sounding note. */
const WRITTEN = new WeakMap<Score, Map<string, Note>>();

/** VexFlow's name for a written value in quarters: whole 4, quarter 1, sixteenth 1/4. */
function durationName(quarters: number): string {
  const value = 4 / quarters;
  const nearest = 2 ** Math.round(Math.log2(Number.isFinite(value) && value > 0 ? value : 1));
  return String(Math.max(1, Math.min(64, nearest))).replace(/^1$/, 'w').replace(/^2$/, 'h').replace(/^4$/, 'q');
}
import type {ModuleHandle} from '@webmusic/kernel/module';
import {bindViewPlayer} from './internal/player-binding';
import {HTMLElementBase, defineOnce, numAttr, boolAttr, upgradeProperty} from './base';
import {SCORE_VIEW_STYLE_CONTRACTS} from './internal/style-contracts';

export type PitchViewType = 'keyboard' | 'staff' | 'fretboard';
export type PitchViewDirection = KeyboardDirection;

const KEYBOARD_GEOMETRY_ATTRIBUTES = ['white-key-width', 'black-key-width', 'white-key-height', 'black-key-height'] as const;
const FRETBOARD_GEOMETRY_ATTRIBUTES = ['fret-width', 'string-spacing', 'string-width'] as const;

/**
 * A passive view of currently sounding pitches. Changing type replaces only
 * the presenter; one tracker and one borrowed player binding keep note identity.
 */
export class PitchViewElement extends HTMLElementBase {
  /** What of this Element can be styled (DEC-101): the presenters it mounts, its own parts and tokens, and its style attributes. */
  static readonly styleContract = SCORE_VIEW_STYLE_CONTRACTS['score-pitch'];
  static get observedAttributes(): string[] {
    return ['type', 'direction', 'input', 'port', 'low', 'high', 'system', 'spelling', 'density', 'scheme', 'tuning', 'first-fret', 'frets', 'follow', 'scroll', 'fit-to-width', ...KEYBOARD_GEOMETRY_ATTRIBUTES, ...FRETBOARD_GEOMETRY_ATTRIBUTES];
  }

  #notes = createPitchView();
  #arrangement?: {score: Score; tuning: string; value: GuitarArrangement};
  /** Where live notes were put, so a note still held stays on its string. */
  #heldFrets: readonly CurrentFretMark[] = [];
  #handle?: KeyboardHandle | PitchStaffHandle | FretboardHandle;
  #unbind?: () => void;
  #hostStyle?: HTMLStyleElement;
  #status?: StatusHandle;
  #statusState: StatusState = {kind: 'waiting', message: 'Waiting for a pitch source…'};

  /** Currently held MIDI notes, ascending, including notes outside the view. */
  get active(): number[] { return [...this.#notes.state.activeMidis]; }

  get type(): PitchViewType {
    const value = this.getAttribute('type');
    return value === 'staff' || value === 'fretboard' ? value : 'keyboard';
  }

  set type(type: PitchViewType) { this.setAttribute('type', type); }

  /** Keyboard key-front direction. Other pitch representations keep their reading orientation. */
  get direction(): PitchViewDirection {
    const value = this.getAttribute('direction');
    return value === 'up' || value === 'left' || value === 'right' ? value : 'down';
  }

  set direction(direction: PitchViewDirection) { this.setAttribute('direction', direction); }

  /** Requested keyboard endpoints. UIKit normalizes the supported MIDI range. */
  get low(): number { return Math.round(numAttr(this, 'low', 48)); }
  get high(): number { return Math.round(numAttr(this, 'high', 71)); }
  /** Requested exact geometry in CSS px; undefined uses the presenter's default. */
  get whiteKeyWidth(): number | undefined { return this.#pixels('white-key-width'); }
  get blackKeyWidth(): number | undefined { return this.#pixels('black-key-width'); }
  get whiteKeyHeight(): number | undefined { return this.#pixels('white-key-height'); }
  get blackKeyHeight(): number | undefined { return this.#pixels('black-key-height'); }
  get fretWidth(): number | undefined { return this.#pixels('fret-width'); }
  get stringSpacing(): number | undefined { return this.#pixels('string-spacing'); }
  get stringWidth(): number | undefined { return this.#pixels('string-width'); }
  /** Newly sounding notes reveal themselves unless a composed surface owns scrolling. */
  get follow(): 'active' | 'none' { return this.getAttribute('follow') === 'none' ? 'none' : 'active'; }
  /** Allow keyboard scrolling. Explicit `scroll` wins over the legacy inverse `fit-to-width`; defaults to false. */
  get scrollable(): boolean {
    if (this.hasAttribute('scroll')) return boolAttr(this, 'scroll');
    return this.hasAttribute('fit-to-width') ? !boolAttr(this, 'fit-to-width') : false;
  }
  /** Effective keyboard pitch-axis fitting, overriding fixed/minimum key widths whenever scrolling is disabled. */
  get fitToWidth(): boolean { return !this.scrollable; }

  #pixels(name: string): number | undefined {
    const value = numAttr(this, name, Number.NaN);
    return Number.isFinite(value) && value > 0 ? value : undefined;
  }

  get system(): 'grand' | 'treble' | 'bass' {
    const value = this.getAttribute('system');
    return value === 'treble' || value === 'bass' ? value : 'grand';
  }

  /** MIDI spelling without an inferred harmonic key or key signature. */
  get spelling(): PitchReadoutSpelling {
    return this.getAttribute('spelling') === 'flat' ? 'flat' : 'sharp';
  }

  get density(): 'comfortable' | 'compact' {
    return this.getAttribute('density') === 'compact' ? 'compact' : 'comfortable';
  }

  get scheme(): 'inherit' | 'system' | 'light' | 'dark' {
    const value = this.getAttribute('scheme');
    return value === 'system' || value === 'light' || value === 'dark' ? value : 'inherit';
  }

  /** Open strings in physical order. Invalid values fall back to standard guitar. */
  get tuning(): readonly number[] { return [...parseViewTuning(this.getAttribute('tuning'))]; }

  /** Lowest fret in view. Defaults to 0, clamped to 0–24. */
  get firstFret(): number { return Math.max(0, Math.min(24, Math.round(numAttr(this, 'first-fret', 0)))); }

  /** Number of fret spaces visible. Defaults to 12, clamped to 1–24. */
  get frets(): number { return Math.max(1, Math.min(24, Math.round(numAttr(this, 'frets', 12)))); }

  #inputModule?: ModuleHandle | null;
  /**
   * Explicit module input (DEC-068): follow this module's `source` port (or
   * the one `port` names). `null` unbinds; `undefined` returns to discovery.
   */
  get inputModule(): ModuleHandle | null | undefined { return this.#inputModule; }
  set inputModule(value: ModuleHandle | null | undefined) {
    if (value === this.#inputModule) return;
    this.#inputModule = value;
    if (this.isConnected) this.#bindPlayer();
  }

  connectedCallback(): void {
    upgradeProperty(this, 'type');
    upgradeProperty(this, 'direction');
    upgradeProperty(this, 'inputModule');
    this.#mountHostStyle();
    this.#status = mountStatus(this, {snapshot: () => this.#statusState}, {parts: {root: 'pitch-status', indicator: 'pitch-status-indicator', message: 'pitch-status-message'}});
    this.#render();
    this.#bindPlayer();
  }

  disconnectedCallback(): void {
    const unbind = this.#unbind;
    this.#unbind = undefined;
    try { unbind?.(); } finally {
      try { this.#handle?.destroy(); } finally {
        this.#handle = undefined;
        this.#status?.destroy();
        this.#status = undefined;
        this.#notes.dispose();
        this.#notes = createPitchView();
        this.#hostStyle?.remove();
        this.#hostStyle = undefined;
      }
    }
  }

  attributeChangedCallback(name?: string): void {
    if (!this.isConnected || !this.#hostStyle) return;
    if (name === 'input' || name === 'port') this.#bindPlayer();
    else if (name === 'type' || name === 'density' || name === 'scheme'
      || (this.type === 'keyboard' && (name === 'direction' || name === 'follow' || name === 'scroll' || name === 'fit-to-width' || KEYBOARD_GEOMETRY_ATTRIBUTES.includes(name as typeof KEYBOARD_GEOMETRY_ATTRIBUTES[number])))
      || (this.type === 'fretboard' && FRETBOARD_GEOMETRY_ATTRIBUTES.includes(name as typeof FRETBOARD_GEOMETRY_ATTRIBUTES[number]))) this.#render();
    else if (name === 'spelling'
      || (this.type === 'keyboard' && (name === 'low' || name === 'high'))
      || (this.type === 'staff' && name === 'system')
      || (this.type === 'fretboard' && (name === 'tuning' || name === 'first-fret' || name === 'frets'))) {
      this.#handle?.update();
    }
  }

  #mountHostStyle(): void {
    if (this.#hostStyle || !(this as {ownerDocument?: Document}).ownerDocument) return;
    const selector = this.localName.replace(/[^a-z0-9-]/gi, (char) => `\\${char.codePointAt(0)!.toString(16)} `);
    const style = this.ownerDocument.createElement('style');
    // Layout belongs to the host; the shared presenters own all visual styles.
    // No inline sizing or display means application CSS and [hidden] still win.
    style.textContent = `:where(${selector}) { position: relative; box-sizing: border-box; inline-size: 100%; min-inline-size: 0; }
:where(${selector} > [data-over]) { position: absolute; inset: 0; pointer-events: none; }
:where(${selector}:not([hidden])) { display: block; }
:where(${selector} > [hidden]) { display: none !important; }`;
    this.append(style);
    this.#hostStyle = style;
  }

  #render(): void {
    const previous = this.#handle?.element;
    const wasVertical = previous?.dataset.direction === 'left' || previous?.dataset.direction === 'right';
    const scrollOffset = previous && (wasVertical ? previous.scrollTop : previous.scrollLeft);
    this.#handle?.destroy();
    this.#handle = undefined;
    if (!(this as {ownerDocument?: Document}).ownerDocument) return;
    const options = {density: this.density, scheme: this.scheme};
    if (this.type === 'keyboard') {
      this.#handle = mountKeyboard(this, {
        snapshot: () => ({
          low: this.low,
          high: this.high,
          marks: this.active.map((midi) => ({midi, label: readoutPitch(midi, this.spelling).toString(), active: true})),
        }),
        subscribe: (notify) => this.#notes.subscribe(notify),
      }, {...options, direction: this.direction, release: 0, trail: false, follow: this.follow, fitToWidth: this.fitToWidth,
        whiteKeyWidth: this.whiteKeyWidth, blackKeyWidth: this.blackKeyWidth,
        whiteKeyHeight: this.whiteKeyHeight, blackKeyHeight: this.blackKeyHeight});
    } else if (this.type === 'staff') {
      // Engraved as <score-view> engraves a score, on a staff as wide as its clef and chord.
      this.#handle = mountPitchStaff(this, {
        snapshot: () => ({
          system: this.system,
          notes: this.#writtenNotes(),
        }),
        subscribe: (notify) => this.#notes.subscribe(notify),
      }, options);
    } else {
      this.#handle = mountFretboard(this, {
        snapshot: () => {
          const tuning = this.tuning;
          const active = this.active;
          const played = this.#playedFrets(tuning);
          return {
            strings: tuning.length,
            stringLabels: tuning.map((midi) => readoutPitch(midi, this.spelling).toString()),
            // The hand's shape decides the window unless the author set one.
            firstFret: played.arranged && !this.hasAttribute('first-fret') ? 'auto' : this.firstFret,
            fretCount: this.frets,
            marks: played.marks,
            inlays: [3, 5, 7, 9, 12, 15, 17, 19, 21, 24],
            emptyLabel: active.length ? 'No sounding pitches in this fret range' : 'No sounding notes',
          };
        },
        subscribe: (notify) => this.#notes.subscribe(notify),
      }, {...options, release: 0, fretWidth: this.fretWidth, stringSpacing: this.stringSpacing, stringWidth: this.stringWidth});
    }
    this.#paintStatus();
    if (this.#handle && scrollOffset !== undefined) {
      const vertical = this.type === 'keyboard' && (this.direction === 'left' || this.direction === 'right');
      this.#handle.element[vertical ? 'scrollTop' : 'scrollLeft'] = this.type === 'keyboard' && this.fitToWidth ? 0 : scrollOffset;
    }
  }

  /**
   * Where a guitarist's hand is now. With a score, the arrangement's shape at
   * the playhead (DEC-129): every note of it held, the ones sounding lit, as
   * a hand holds a chord through an arpeggio. Without one, the notes held,
   * each kept where it was put while it sounds. Strings the hand does not use
   * carry no mark either way.
   */
  #playedFrets(tuning: readonly number[]): {marks: FretMark[]; arranged: boolean} {
    const playback = this.#notes.state.playback;
    const score = playback?.score;
    if (score && playback.activeNotes.length) {
      const cacheKey = tuning.join(',');
      let arrangement = this.#arrangement?.score === score && this.#arrangement.tuning === cacheKey ? this.#arrangement.value : undefined;
      if (!arrangement) {
        arrangement = arrangeForGuitar(score, {tuning});
        this.#arrangement = {score, tuning: cacheKey, value: arrangement};
      }
      const sounding = new Set(playback.activeNotes.map((note) => `${note.partId}/${note.noteId}`));
      const quarters = score.timeMap.secondsToQuarters(Math.max(0, playback.nominalSeconds ?? 0)).toFloat();
      const byString = new Map<number, {position: GuitarPosition; on: boolean}>();
      const place = (position: GuitarPosition, on: boolean) => {
        const held = byString.get(position.string);
        // One finger to a string: the sounding note, else the latest begun by now.
        if (!held || (on && !held.on) || (on === held.on && position.startQuarters <= quarters && position.startQuarters > held.position.startQuarters)) {
          byString.set(position.string, {position, on});
        }
      };
      for (const position of arrangement.shapeAt(quarters)?.positions ?? []) place(position, sounding.has(`${position.partId}/${position.noteId}`));
      for (const key of sounding) {
        const position = arrangement.positions.get(key);
        if (position) place(position, true);
      }
      const marks = [...byString.values()].map(({position, on}) => {
        const pitch = readoutPitch(position.midi, this.spelling);
        return {stringIndex: position.string, fret: position.fret, midi: position.midi, label: pitch.toString(),
          mark: `${pitch.step}${pitch.alter > 0 ? '#' : pitch.alter < 0 ? 'b' : ''}`,
          // Held notes are drawn too, faint; the one being played full.
          active: true, weight: on ? 1 : 0.35,
          id: `fret-${position.string}-${position.fret}`};
      });
      this.#heldFrets = [];
      return {marks, arranged: true};
    }
    const fingering = currentFretFingering(this.active, tuning, this.firstFret, this.frets, this.spelling, {keep: this.#heldFrets});
    this.#heldFrets = fingering.marks;
    return {marks: [...fingering.marks], arranged: false};
  }

  /**
   * The sounding notes as the score writes them — spelling, value, dots,
   * staff and voice — when the followed player says which notes sound; a
   * MIDI-only source keeps the readout spelling and a whole note.
   */
  #writtenNotes(): PitchStaffNote[] {
    const playback = this.#notes.state.playback;
    const score = playback?.score;
    const fromMidi = (midi: number): PitchStaffNote => {
      const pitch = readoutPitch(midi, this.spelling);
      return {midi, step: pitch.step, alter: pitch.alter, octave: pitch.octave};
    };
    if (!score || !playback.activeNotes.length) return this.active.map(fromMidi);
    let index = WRITTEN.get(score);
    if (!index) {
      index = new Map(score.parts.flatMap((part) => part.notes.map((note) => [`${part.id}/${note.id}`, note] as const)));
      WRITTEN.set(score, index);
    }
    const seen = new Set<string>();
    const notes: PitchStaffNote[] = [];
    for (const active of playback.activeNotes) {
      const key = `${active.partId}/${active.noteId}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const note = index.get(key);
      if (!note?.pitch) { notes.push(fromMidi(active.midi)); continue; }
      notes.push({midi: active.midi, step: note.pitch.step, alter: note.pitch.alter, octave: note.pitch.octave,
        duration: durationName(note.duration.base.toFloat()), dots: note.duration.dots,
        ...(note.staff === undefined ? {} : {staff: note.staff}), voice: `${active.partId}/${note.voice}`,
        onset: note.onsetQuarters.toFloat()});
    }
    return notes;
  }

  #paintStatus(): void {
    this.#status?.update();
    const kind = this.#statusState.kind;
    // Waiting, the presenter is drawn with nothing sounding and the indicator
    // over it (DEC-082); loading and failure replace it (DEC-052).
    if (this.#handle) this.#handle.element.hidden = kind !== 'ready' && kind !== 'waiting';
    const status = this.#status?.element;
    if (status) {
      status.toggleAttribute('data-over', kind === 'waiting');
      status.classList.toggle('wui-status--embedded', kind === 'waiting');
    }
  }

  #bindPlayer(): void {
    const unbind = this.#unbind;
    this.#unbind = undefined;
    const clear = (): void => { this.#notes.clear(); };
    try { unbind?.(); } finally { this.#notes.setPlayback(undefined); }
    this.#statusState = {kind: 'waiting', message: 'Waiting for a pitch source…'};
    this.#paintStatus();
    this.#unbind = bindViewPlayer(this, {
      reset: clear,
      end: clear,
      targetChanged: (target) => {
        this.#notes.setPlayback(undefined);
        this.#statusState = target ? {kind: 'ready'} : {kind: 'waiting', message: 'Waiting for a pitch source…'};
        this.#paintStatus();
      },
      playbackSnapshot: (snapshot) => {
        this.#notes.updatePlayback(snapshot);
        this.#statusState = snapshot.readiness === 'loading'
          ? {kind: 'loading', message: 'Loading pitch source…'}
          : snapshot.readiness === 'error'
            ? {kind: 'error', message: snapshot.error instanceof Error ? snapshot.error.message : 'Unable to load pitch source.'}
            : snapshot.readiness === 'empty' || snapshot.readiness === 'disposed'
              ? {kind: 'waiting', message: 'Waiting for a pitch source…'}
              : {kind: 'ready'};
        this.#paintStatus();
      },
      noteOn: ({midi}) => { this.#notes.noteOn(midi); },
      noteOff: ({midi}) => { this.#notes.noteOff(midi); },
    }, this.#inputModule);
  }
}

/** Register <score-pitch> (or a custom tag). Idempotent and SSR-safe. */
export function definePitchViewElement(tag = 'score-pitch'): void {
  defineOnce(tag, PitchViewElement);
}
