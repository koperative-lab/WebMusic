// The note input's surface, composed from UI Kit objects (DEC-110, DEC-122):
// a played keyboard for the piano, a grid of held buttons for the pads and a
// row of held buttons for the chords, under a toolbar with a toggle for
// musical typing and the octave it plays. Typing, the octave shift and the
// count of what holds each note are this package's own; the objects are the
// kit's.
import {mountButton, mountToggle, type ControlHandle} from '@webmusic/ui/controls';
import {mountKeyboard, type KeyboardHandle} from '@webmusic/ui/keyboard';
import {QWERTY_GRID_COLS} from '../../core/note-input-model';

export type NoteInputSurfaceLayout = 'piano' | 'grid' | 'chords';

/** One pad of the grid: the physical key that types it, its address, its own name and the note it plays, if any. */
export interface NoteInputPadCell {
  code: string;
  ref: string;
  /** What the pad plays, such as a sound's name in a SoundFont, shown above its address (DEC-107). */
  label?: string;
  midi?: number;
}

/** One chord: its name and the notes it holds. */
export interface NoteInputChordCell {
  label: string;
  index: number;
  midis: readonly number[];
}

/** What the surface shows, read again on each update. */
export interface NoteInputSurfaceState {
  layout: NoteInputSurfaceLayout;
  /** Musical typing: the computer keyboard plays, and Z and X shift the octave. */
  keyboard: boolean;
  /** A grid played only through its map, whose Z and X play pads instead of shifting the octave. */
  mapOnly: boolean;
  /** The range typing plays, in words, shown in the toolbar. */
  octaveLabel: string;
  /** The piano's lowest and highest notes. */
  low: number;
  high: number;
  /** The letter printed on each piano key that typing plays. */
  keyLabels?: ReadonlyMap<number, string>;
  pads?: readonly NoteInputPadCell[];
  chords?: readonly NoteInputChordCell[];
}

/** The surface's port: what it reads and what it asks for. It sounds nothing itself. */
export interface NoteInputSurfaceBinding {
  snapshot(): NoteInputSurfaceState;
  /** Sound or release a note; each note is sounded once however many things hold it. */
  setNote(midi: number, on: boolean): void;
  /** The note a physical key (`KeyboardEvent.code`) plays, or null. */
  midiForKey(code: string): number | null;
  canShiftOctave(delta: -1 | 1): boolean;
  requestOctaveShift(delta: -1 | 1): void;
}

export interface NoteInputSurfaceOptions {
  /** A key's accessible name. */
  keyName?: (midi: number) => string;
  onError?: (error: unknown) => void;
}

export interface NoteInputSurfaceHandle {
  element: HTMLElement;
  /** Let go every note: typed, under a pointer, on a pad or in a chord. Idempotent. */
  releaseAll(): void;
  /** Read the state again and repaint, rebuilding the board when its layout changed. */
  update(): void;
  destroy(): void;
}

const LINE = 'var(--wsni-line)';
const INSET = 'var(--wm-note-surface-padding,var(--wm-component-padding,.6rem))';

/**
 * The surface's look: the frame `<score-note-input>` documents, the toolbar
 * running edge to edge across it, and the hairline grid of pads and chords.
 * Each object is recoloured only through its tokens, from the `--wm-note-*`
 * token the surface read before it was built from objects (DEC-122). Every
 * rule is inside `:where()`, so any rule a page writes wins.
 */
export const noteInputSurfaceStyle = [
  ':where([part~="score-note-input-root"]){position:relative;display:block;box-sizing:border-box;min-width:0;max-width:100%;' +
    'background:var(--wm-note-surface-background,var(--wm-component-background,var(--wm-note-background,var(--wm-surface,light-dark(#fff,#111)))));' +
    'color:var(--wm-note-foreground,var(--wm-foreground,light-dark(#444,#ccc)));' +
    'border:var(--wm-note-surface-border,var(--wm-component-border,var(--wm-line-width, 1px) solid var(--wm-border,light-dark(#d8d8d8,#333))));' +
    'border-radius:var(--wm-note-surface-radius,var(--wm-component-radius,var(--wm-control-radius,0)));' +
    `padding:${INSET};` +
    // Read here, before the parts hand the shared roles over to the objects in them.
    '--wsni-line:var(--wm-note-border,var(--wm-control-border,var(--wm-border,light-dark(#d8d8d8, #333))));' +
    '--wsni-muted:var(--wm-note-label,var(--wm-foreground-muted,var(--wm-foreground,light-dark(#666, #aaa))));' +
    '--wsni-active:var(--wm-note-active,var(--wm-foreground,light-dark(#111,#eee)));' +
    '--wsni-on:var(--wm-note-label-active,var(--wm-accent-foreground,light-dark(#fff,#111)));' +
    '--wsni-face:var(--wm-note-surface,var(--wm-surface,light-dark(#fff,#111)))}',
  ':where([part~="score-note-input-root"] *){box-sizing:border-box}',
  // A toolbar (Visual design → Toolbars) edge to edge across the surface.
  ':where([part~="score-note-input-bar"]){display:flex;flex-wrap:wrap;align-items:stretch;min-width:0;' +
    `margin:calc(-1 * ${INSET}) calc(-1 * ${INSET}) ${INSET};border-bottom:var(--wm-line-width, 1px) solid ${LINE};` +
    '--wm-control-height:var(--wm-note-control-height,var(--wm-control-size,2rem))}',
  // The toggle is a toolbar's: no face and no frame until it is hovered or on.
  ':where([part~="score-note-input-typing"]){display:flex;--wm-control-background:transparent;--wm-control-border:transparent}',
  ':where([part~="score-note-input-octave"]){display:flex;align-items:center;flex:none;padding:0 .5rem;' +
    `border-inline-start:var(--wm-line-width, 1px) solid ${LINE};white-space:nowrap;color:var(--wsni-muted);` +
    'font:500 .6875rem/1 var(--wm-font-mono,ui-monospace,SFMono-Regular,Menlo,monospace);font-variant-numeric:tabular-nums;text-transform:uppercase;letter-spacing:.06em}',
  ':where([part~="score-note-input-octave"]:empty){display:none}',
  // Instructions are for assistive technology only (Visual design → Type).
  ':where([part~="score-note-input-hint"]){position:absolute;width:1px;height:1px;margin:-1px;padding:0;overflow:hidden;clip-path:inset(50%);white-space:nowrap;border:0}',
  ':where([part~="score-note-input-piano"]){display:block;min-width:0;' +
    '--wm-keyboard-height:var(--wm-note-height,var(--wm-surface-md,144px));--wm-pitch-key-held:var(--wsni-active)}',
  // Pads and chords sit in a hairline grid: the gap is the line.
  `:where([part~="score-note-input-grid"]){display:grid;grid-template-columns:repeat(${QWERTY_GRID_COLS},minmax(var(--wm-note-cell-min-width,0px),1fr));` +
    `gap:var(--wm-note-gap,1px);background:${LINE};border:var(--wm-line-width, 1px) solid ${LINE};-webkit-user-select:none;user-select:none;touch-action:none}`,
  ':where([part~="score-note-input-chords"]){display:flex;flex-wrap:wrap;' +
    `gap:var(--wm-note-gap,1px);background:${LINE};border:var(--wm-line-width, 1px) solid ${LINE};-webkit-user-select:none;user-select:none;touch-action:none}`,
  // Unfilled until held; a held pad or chord is the one place colour may appear.
  ':where([part~="score-note-input-pad"],[part~="score-note-input-chord"]){display:flex;min-width:0;height:var(--wm-note-cell-height,42px);' +
    '--wm-control-background:var(--wsni-face);--wm-control-border:transparent;--wm-foreground:var(--wsni-active);--wm-accent-foreground:var(--wsni-on)}',
  ':where([part~="score-note-input-chord"]){flex:1 1 5rem;height:calc(var(--wm-note-cell-height,42px) * 1.5)}',
  // A pad's name is shown whole, as its source spells it, over its address: wrapped anywhere rather than cut off.
  ':where([part~="score-note-input-pad"] [part~="button-text"]){white-space:pre-line;overflow-wrap:anywhere;text-align:center;line-height:1.15}',
].join('\n');

const HINT = 'Type to play · Z / X octave · Esc stop';
const MAP_HINT = 'Type to play · Esc stop';

/** What changes the board's objects, as opposed to what only repaints them. */
function structureOf(state: NoteInputSurfaceState): string {
  return JSON.stringify([
    state.layout, state.keyboard, state.mapOnly,
    state.layout === 'grid' ? (state.pads ?? []).map(({code, ref, label}) => [code, ref, label ?? null]) : undefined,
    state.layout === 'chords' ? (state.chords ?? []).map(({index, label}) => [index, label]) : undefined,
  ]);
}

/**
 * Mount the surface at the end of `host`. The binding stays the one owner of
 * the notes, their range and the octave; the surface counts what holds each
 * note, so a note typed and held under a pointer sounds once and is let go
 * once the last of them lets go.
 */
export function mountNoteInputSurface(
  host: HTMLElement | ShadowRoot,
  binding: NoteInputSurfaceBinding,
  options: NoteInputSurfaceOptions = {},
): NoteInputSurfaceHandle {
  const document = host.ownerDocument;
  const report = (error: unknown): void => {
    try { options.onError?.(error); } catch { /* The error boundary is not a second error source. */ }
  };
  const command = (work: () => void): void => {
    try { work(); } catch (error) { report(error); }
  };
  const node = <K extends keyof HTMLElementTagNameMap>(tag: K, part: string): HTMLElementTagNameMap[K] => {
    const element = document.createElement(tag);
    element.setAttribute('part', part);
    return element;
  };

  let state: NoteInputSurfaceState = {layout: 'piano', keyboard: false, mapOnly: false, octaveLabel: '', low: 48, high: 71};
  const read = (): NoteInputSurfaceState => {
    try { return binding.snapshot(); } catch (error) { report(error); return state; }
  };
  state = read();

  let destroyed = false;
  /** Bumped by every release of everything, so a press interrupted by one stops. */
  let revision = 0;
  /** Whether focus is in the surface with typing on: what the toggle shows. */
  let typing = false;
  /** How many things hold each sounding note. */
  const counts = new Map<number, number>();
  /** Typed notes, by physical key. */
  const typed = new Map<string, number>();
  /** Held pads, by index, with the note each sounded. */
  const pads = new Map<number, number>();
  /** Held chords, by index, with the notes each sounded. */
  const chords = new Map<number, readonly number[]>();

  const sound = (midi: number, on: boolean): void => {
    const count = counts.get(midi) ?? 0;
    if (on) {
      counts.set(midi, count + 1);
      if (count === 0) command(() => binding.setNote(midi, true));
      return;
    }
    if (count === 0) return;
    if (count > 1) {
      counts.set(midi, count - 1);
      return;
    }
    counts.delete(midi);
    command(() => binding.setNote(midi, false));
  };

  const root = node('div', 'score-note-input-root');
  root.setAttribute('role', 'group');
  root.setAttribute('aria-label', 'Note input');
  // Attached before any object mounts, so the controls share one stylesheet in this root.
  host.append(root);

  let bar: HTMLElement | undefined;
  let typingSlot: HTMLElement | undefined;
  let octave: HTMLElement | undefined;
  let chordRow: HTMLElement | undefined;
  let toggle: ControlHandle | undefined;
  let keyboard: KeyboardHandle | undefined;
  const controls: ControlHandle[] = [];
  let structure = '';

  const paint = (): void => {
    if (destroyed) return;
    if (octave && octave.textContent !== state.octaveLabel) octave.textContent = state.octaveLabel;
    toggle?.update();
    keyboard?.update();
    for (const control of controls) control.update();
  };

  const releaseTyped = (): void => {
    const held = [...typed.values()];
    typed.clear();
    for (const midi of held) sound(midi, false);
  };

  const releaseAll = (): void => {
    revision += 1;
    const sounding = [...counts.keys()];
    counts.clear();
    typed.clear();
    pads.clear();
    chords.clear();
    // The keyboard lets go of its keys; their releases find nothing left to count.
    keyboard?.release();
    for (const midi of sounding) command(() => binding.setNote(midi, false));
    paint();
  };

  /** The element in this surface that has focus, if any. */
  const focused = (): HTMLElement | undefined => {
    const active = (root.getRootNode() as Document | ShadowRoot).activeElement as HTMLElement | null;
    return active && root.contains(active) ? active : undefined;
  };

  const setTyping = (on: boolean): void => {
    if (on) {
      // Focus is where typing is heard: on the toggle's own cell, a part of its style contract.
      typingSlot?.querySelector<HTMLElement>('[part~="toggle-cell"]')?.focus();
    } else {
      focused()?.blur();
    }
  };

  const pressPad = (index: number): void => {
    const midi = state.pads?.[index]?.midi;
    if (midi === undefined || !Number.isFinite(midi) || pads.has(index)) return;
    pads.set(index, midi);
    sound(midi, true);
    paint();
  };
  const releasePad = (index: number): void => {
    const midi = pads.get(index);
    if (midi === undefined) return;
    pads.delete(index);
    sound(midi, false);
    paint();
  };
  const pressChord = (index: number): void => {
    const chord = state.chords?.find((candidate) => candidate.index === index);
    if (!chord || chords.has(index)) return;
    const midis = chord.midis.filter((midi) => Number.isFinite(midi));
    chords.set(index, midis);
    const at = revision;
    for (const midi of midis) {
      // A note's listener may let everything go, or take the surface away.
      if (at !== revision || destroyed) return;
      sound(midi, true);
    }
  };
  const releaseChord = (index: number): void => {
    const midis = chords.get(index);
    if (!midis) return;
    chords.delete(index);
    const at = revision;
    for (const midi of midis) {
      if (at !== revision || destroyed) return;
      sound(midi, false);
    }
  };

  const keepFocus = (event: Event): void => {
    // The toggle must not take focus before its click decides what focus does.
    event.preventDefault();
  };

  const build = (): void => {
    structure = structureOf(state);
    const common = {stylesheet: 'shared' as const, onError: report};
    if (state.keyboard) {
      bar = root.appendChild(node('div', 'score-note-input-bar'));
      typingSlot = bar.appendChild(node('span', 'score-note-input-typing'));
      typingSlot.addEventListener('pointerdown', keepFocus);
      typingSlot.addEventListener('mousedown', keepFocus);
      octave = bar.appendChild(node('span', 'score-note-input-octave'));
      const hint = bar.appendChild(node('span', 'score-note-input-hint'));
      hint.textContent = state.layout === 'grid' && state.mapOnly ? MAP_HINT : HINT;
      toggle = mountToggle(typingSlot, {snapshot: () => ({on: typing}), setOn: setTyping}, {
        ...common, label: 'Musical typing', glyph: {off: 'keyboard', on: 'keyboard'},
      });
    }
    if (state.layout === 'piano') {
      const place = root.appendChild(node('div', 'score-note-input-piano'));
      keyboard = mountKeyboard(place, {
        snapshot: () => ({
          low: state.low,
          high: state.high,
          marks: [],
          labels: 'none',
          keyLabels: state.keyboard ? state.keyLabels : undefined,
          held: [...typed.values()],
        }),
        setNote: (midi, on) => sound(midi, on),
      }, {label: 'Note keyboard', fitToWidth: true, surface: 'none', keyName: options.keyName, onError: report});
    } else if (state.layout === 'grid') {
      const grid = root.appendChild(node('div', 'score-note-input-grid'));
      grid.setAttribute('role', 'group');
      grid.setAttribute('aria-label', 'Note grid');
      (state.pads ?? []).forEach((pad, index) => {
        const place = grid.appendChild(node('div', 'score-note-input-pad'));
        controls.push(mountButton(place, {
          snapshot: () => {
            const cell = state.pads?.[index];
            const midi = cell?.midi;
            return {active: cell !== undefined && typed.has(cell.code), disabled: midi === undefined || !Number.isFinite(midi)};
          },
          press: () => pressPad(index),
          release: () => releasePad(index),
        }, {...common, label: pad.label ? `Pad ${pad.ref}, ${pad.label}` : `Pad ${pad.ref}`, text: pad.label ? `${pad.label}\n${pad.ref}` : pad.ref, fill: true}));
      });
    } else {
      chordRow = root.appendChild(node('div', 'score-note-input-chords'));
      chordRow.setAttribute('role', 'group');
      chordRow.setAttribute('aria-label', 'Chords');
      for (const chord of state.chords ?? []) {
        const place = chordRow.appendChild(node('div', 'score-note-input-chord'));
        controls.push(mountButton(place, {
          snapshot: () => ({}),
          press: () => pressChord(chord.index),
          release: () => releaseChord(chord.index),
        }, {...common, label: chord.label, text: chord.label, fill: true}));
      }
    }
  };

  const unbuild = (): void => {
    toggle?.destroy();
    keyboard?.destroy();
    for (const control of controls.splice(0)) control.destroy();
    typingSlot?.removeEventListener('pointerdown', keepFocus);
    typingSlot?.removeEventListener('mousedown', keepFocus);
    toggle = keyboard = undefined;
    bar = typingSlot = octave = chordRow = undefined;
    root.replaceChildren();
  };

  const onKeyDown = (event: KeyboardEvent): void => {
    if (!state.keyboard || event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
    const code = event.code;
    if (code === 'Escape') {
      focused()?.blur();
      return;
    }
    if ((code === 'KeyZ' || code === 'KeyX') && !(state.layout === 'grid' && state.mapOnly)) {
      event.preventDefault();
      const delta = code === 'KeyX' ? 1 : -1;
      if (event.repeat) return;
      let allowed = false;
      try { allowed = binding.canShiftOctave(delta); } catch (error) { report(error); }
      if (!allowed || destroyed) return;
      releaseAll();
      if (destroyed) return;
      command(() => binding.requestOctaveShift(delta));
      return;
    }
    // A chord's button takes Space and Enter; letters typed on it play nothing.
    if (state.layout === 'chords' && chordRow?.contains(event.target as Node | null)) return;
    const at = revision;
    let midi: number | null = null;
    try { midi = binding.midiForKey(code); } catch (error) { report(error); }
    if (at !== revision || destroyed || midi === null || !Number.isFinite(midi)) return;
    event.preventDefault();
    if (event.repeat || typed.has(code)) return;
    typed.set(code, midi);
    sound(midi, true);
    paint();
  };
  const onKeyUp = (event: KeyboardEvent): void => {
    const midi = typed.get(event.code);
    if (midi === undefined) return;
    event.preventDefault();
    typed.delete(event.code);
    sound(midi, false);
    paint();
  };
  const onFocusIn = (): void => {
    if (!state.keyboard || typing) return;
    typing = true;
    toggle?.update();
  };
  const onFocusOut = (event: FocusEvent): void => {
    const next = event.relatedTarget as Node | null;
    if (next && root.contains(next)) return;
    typing = false;
    releaseTyped();
    paint();
  };
  root.addEventListener('keydown', onKeyDown);
  root.addEventListener('keyup', onKeyUp);
  root.addEventListener('focusin', onFocusIn);
  root.addEventListener('focusout', onFocusOut);

  let style: HTMLStyleElement | undefined;
  try {
    build();
    // After the objects' stylesheets, so its zero-specificity rules win by order.
    style = document.createElement('style');
    style.dataset.scoreNoteInput = '';
    style.textContent = noteInputSurfaceStyle;
    host.append(style);
    paint();
  } catch (error) {
    // A failed mount leaves nothing behind.
    destroyed = true;
    unbuild();
    root.remove();
    style?.remove();
    throw error;
  }

  return {
    element: root,
    releaseAll(): void {
      if (!destroyed) releaseAll();
    },
    update(): void {
      if (destroyed) return;
      const next = read();
      if (destroyed) return;
      if (structureOf(next) === structure) {
        state = next;
        paint();
        return;
      }
      // A new board: what the old one held is let go under the old mapping first.
      const hadFocus = focused() !== undefined;
      releaseAll();
      if (destroyed) return;
      state = next;
      unbuild();
      build();
      paint();
      if (hadFocus && state.keyboard) setTyping(true);
    },
    destroy(): void {
      if (destroyed) return;
      releaseAll();
      destroyed = true;
      root.removeEventListener('keydown', onKeyDown);
      root.removeEventListener('keyup', onKeyUp);
      root.removeEventListener('focusin', onFocusIn);
      root.removeEventListener('focusout', onFocusOut);
      unbuild();
      root.remove();
      style?.remove();
    },
  };
}
