// The staff of `<score-pitch>`: the notes sounding now, engraved as
// `<score-view>` engraves a score — VexFlow with the Bravura font — on a
// staff only as wide as its clef and the chord need, centred in its frame.

import {Accidental, Dot, ModifierContext, Stave, StaveConnector, StaveNote, Stem, SVGContext, TickContext} from 'vexflow/bravura';

/** One written pitch to engrave. */
export interface PitchStaffNote {
  readonly midi: number;
  /** Letter, `C`…`B`. */
  readonly step: string;
  /** Semitones: -2…2. */
  readonly alter: number;
  readonly octave: number;
  /** Written value as VexFlow names it — `w`, `h`, `q`, `8`, `16`… — from the score; absent draws a whole note. */
  readonly duration?: string;
  readonly dots?: number;
  /** The score's staff, 1 the upper; absent splits a grand staff at middle C. */
  readonly staff?: number;
  /** The score's voice; notes of one voice at one moment form one chord. */
  readonly voice?: string;
  /** Written onset in quarters: a voice's chord takes the value of its latest note. */
  readonly onset?: number;
}

export interface PitchStaffState {
  readonly system: 'grand' | 'treble' | 'bass';
  readonly notes: readonly PitchStaffNote[];
}

export interface PitchStaffBinding {
  snapshot(): PitchStaffState;
  subscribe?(notify: () => void): () => void;
}

export interface PitchStaffHandle {
  readonly element: HTMLElement;
  update(): void;
  destroy(): void;
}

/** Notes at or above middle C go to the treble staff of a grand staff. */
const MIDDLE_C = 60;
/** Engraving units: VexFlow's staff space is ten. */
const STAVE_X = 22;
const GAP_BETWEEN = 90;
/** Room above the top staff and below the bottom one for ledger lines, in engraving units. */
const ABOVE = 30;
const BELOW = 30;
const INK = 'currentColor';

const accidentalCode = (alter: number) => (alter === 2 ? '##' : alter === -2 ? 'bb' : alter > 0 ? '#' : alter < 0 ? 'b' : '');
const keyOf = (note: PitchStaffNote) => `${note.step.toLowerCase()}${accidentalCode(note.alter)}/${note.octave}`;
const nameOf = (note: PitchStaffNote) => `${note.step}${note.alter > 0 ? '#'.repeat(note.alter) : 'b'.repeat(-note.alter)}${note.octave}`;
const LETTERS = 'CDEFGAB';

/** The style the renderer installs once per document, at zero specificity. */
const STYLE = `:where(.webscore-pitch-staff){box-sizing:border-box;display:flex;align-items:center;justify-content:center;
inline-size:100%;min-inline-size:0;block-size:var(--wm-score-pitch-staff-height,9rem);overflow:hidden;
padding:var(--wm-score-pitch-staff-padding,var(--wm-component-padding,.6rem));
background:var(--wm-score-pitch-staff-background,var(--wm-component-background,var(--wm-surface,light-dark(#fff,#111))));
border:var(--wm-score-pitch-staff-border,var(--wm-component-border,var(--wm-line-width, 1px) solid var(--wm-border,light-dark(#d8d8d8,#333))));
border-radius:var(--wm-score-pitch-staff-radius,var(--wm-component-radius,var(--wm-control-radius,0)));
color:var(--wm-score-pitch-staff-ink,var(--wm-foreground,light-dark(#111,#eee)))}
:where(.webscore-pitch-staff__svg){display:block;block-size:100%;inline-size:auto;max-inline-size:100%;overflow:visible}
:where(.webscore-pitch-staff[data-density="compact"]){block-size:var(--wm-score-pitch-staff-height,6.5rem)}
:where(.webscore-pitch-staff[data-scheme="light"]){color-scheme:light}
:where(.webscore-pitch-staff[data-scheme="dark"]){color-scheme:dark}
:where(.webscore-pitch-staff__status){position:absolute;inline-size:1px;block-size:1px;padding:0;margin:-1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap;border:0}`;

/** Once in the host's own root, so a staff inside a shadow root is styled too. */
function installStyle(host: HTMLElement): void {
  const root = host.getRootNode() as Document | ShadowRoot;
  const parent = root instanceof host.ownerDocument.defaultView!.ShadowRoot ? root : host.ownerDocument.head;
  if (parent.querySelector(':scope > style[data-webscore="pitch-staff"]')) return;
  const style = host.ownerDocument.createElement('style');
  style.dataset.webscore = 'pitch-staff';
  style.textContent = STYLE;
  parent.append(style);
}

/**
 * The staff's width and the chord's place on it never change with the notes,
 * so the drawing does not shift as notes come and go: room is kept for up to
 * three accidentals and two voices whatever sounds.
 */
const STAFF_WIDTH = 150;
const HEAD_X = 52;
const DURATIONS = new Set(['w', 'h', 'q', '8', '16', '32', '64']);
const diatonicOf = (note: PitchStaffNote) => note.octave * 7 + LETTERS.indexOf(note.step);

function tagHead(head: Element, note: PitchStaffNote): void {
  head.setAttribute('data-midi', String(note.midi));
  head.setAttribute('data-active', 'true');
  head.setAttribute('data-diatonic', String(diatonicOf(note)));
  head.setAttribute('data-label', nameOf(note));
}

/** One chord per voice on a staff, upper voice first; a third voice joins the second. */
function chordsOf(notes: readonly PitchStaffNote[]): PitchStaffNote[][] {
  const byVoice = new Map<string, PitchStaffNote[]>();
  for (const note of notes) {
    const key = note.voice ?? '';
    let list = byVoice.get(key);
    if (!list) byVoice.set(key, list = []);
    list.push(note);
  }
  const chords = [...byVoice.values()].map((chord) => chord.sort((a, b) => diatonicOf(a) - diatonicOf(b) || a.alter - b.alter))
    .sort((a, b) => diatonicOf(b[b.length - 1]!) - diatonicOf(a[a.length - 1]!));
  return chords.length > 2 ? [chords[0]!, chords.slice(1).flat().sort((a, b) => diatonicOf(a) - diatonicOf(b))] : chords;
}

/** Engrave `state` into `container`, replacing what it held. Returns the drawing's view box. */
export function engravePitchStaff(container: HTMLElement, state: PitchStaffState): {width: number; height: number} {
  container.replaceChildren();
  const context = new SVGContext(container);
  const createElementNS = container.ownerDocument.createElementNS.bind(container.ownerDocument);
  context.create = ((tag: string) => createElementNS('http://www.w3.org/2000/svg', tag)) as SVGContext['create'];
  const clefs = state.system === 'grand' ? ['treble', 'bass'] as const : [state.system] as const;
  const on = (clef: 'treble' | 'bass', index: number) => state.system !== 'grand' ? state.notes
    : state.notes.filter((note) => note.staff !== undefined ? (note.staff <= 1 ? index === 0 : index === 1)
      : (clef === 'treble' ? note.midi >= MIDDLE_C : note.midi < MIDDLE_C));
  const width = STAFF_WIDTH;
  const staves = clefs.map((clef, index) => {
    const stave = new Stave(STAVE_X, ABOVE + index * GAP_BETWEEN - 40, width, {left_bar: false});
    stave.setStyle({fillStyle: INK, strokeStyle: INK});
    stave.addClef(clef).setContext(context);
    return {clef, stave, index};
  });
  const start = Math.max(...staves.map(({stave}) => stave.getNoteStartX()));
  for (const {stave} of staves) {
    stave.setNoteStartX(start);
    stave.draw();
  }
  const first = staves[0]!.stave;
  const last = staves[staves.length - 1]!.stave;
  if (staves.length > 1) {
    new StaveConnector(first, last).setType('brace').setContext(context).setStyle({fillStyle: INK, strokeStyle: INK}).draw();
    new StaveConnector(first, last).setType('singleLeft').setContext(context).setStyle({fillStyle: INK, strokeStyle: INK}).draw();
  }
  for (const {clef, stave, index} of staves) {
    const chords = chordsOf(on(clef, index));
    if (!chords.length) continue;
    const modifiers = new ModifierContext();
    const tick = new TickContext();
    const drawn = chords.map((chord, voice) => {
      // The chord takes the written value of the voice's latest note.
      const lead = chord.reduce((latest, note) => ((note.onset ?? 0) > (latest.onset ?? 0) ? note : latest), chord[0]!);
      const duration = lead.duration && DURATIONS.has(lead.duration) ? lead.duration : 'w';
      const note = new StaveNote({keys: chord.map(keyOf), duration, clef,
        ...(chords.length > 1 ? {stem_direction: voice === 0 ? Stem.UP : Stem.DOWN} : {auto_stem: true})});
      note.setStyle({fillStyle: INK, strokeStyle: INK});
      note.setStave(stave).setContext(context);
      chord.forEach((pitch, key) => {
        const code = accidentalCode(pitch.alter);
        if (code) note.addModifier(new Accidental(code), key);
      });
      for (let dot = 0; dot < (lead.dots ?? 0); dot += 1) Dot.buildAndAttach([note], {all: true});
      note.addToModifierContext(modifiers);
      tick.addTickable(note);
      return {note, chord};
    });
    modifiers.preFormat();
    tick.preFormat();
    // The heads stand at one place: accidentals open to their left, never pushing them.
    tick.setX(HEAD_X);
    for (const {note, chord} of drawn) {
      const before = container.querySelectorAll('.vf-notehead').length;
      note.draw();
      // Each notehead says which note it is: VexFlow draws a chord's heads from the lowest up.
      const heads = [...container.querySelectorAll('.vf-notehead')].slice(before);
      if (heads.length === chord.length) heads.forEach((head, key) => tagHead(head, chord[key]!));
    }
  }
  const height = (staves.length - 1) * GAP_BETWEEN + ABOVE + 40 + BELOW + 10;
  const box = {width: STAVE_X + width + 4, height};
  const svg = container.querySelector('svg');
  if (svg) {
    svg.setAttribute('viewBox', `0 0 ${box.width} ${box.height}`);
    svg.removeAttribute('width');
    svg.removeAttribute('height');
    svg.setAttribute('class', 'webscore-pitch-staff__svg');
    svg.setAttribute('part', 'score-pitch-staff-svg');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('preserveAspectRatio', 'xMidYMid meet');
  }
  return box;
}

/** Mount the staff in `host`; it redraws when its binding notifies. */
export function mountPitchStaff(host: HTMLElement, binding: PitchStaffBinding,
  options: {label?: string; density?: 'comfortable' | 'compact'; scheme?: 'inherit' | 'system' | 'light' | 'dark'} = {}): PitchStaffHandle {
  const document = host.ownerDocument;
  installStyle(host);
  const root = document.createElement('div');
  root.className = 'webscore-pitch-staff';
  root.setAttribute('part', 'score-pitch-staff');
  root.setAttribute('role', 'img');
  root.dataset.density = options.density ?? 'comfortable';
  if (options.scheme && options.scheme !== 'inherit') root.dataset.scheme = options.scheme;
  const canvas = document.createElement('div');
  canvas.style.display = 'contents';
  // Silence is said, not shown: the empty staff is the visible state.
  const status = document.createElement('span');
  status.className = 'webscore-pitch-staff__status';
  status.setAttribute('role', 'status');
  root.append(canvas, status);
  host.append(root);
  let last = '';
  const update = (): void => {
    const state = binding.snapshot();
    const signature = `${state.system}|${state.notes.map((note) => `${keyOf(note)}:${note.duration ?? ''}${note.dots ?? ''}:${note.staff ?? ''}:${note.voice ?? ''}`).sort().join(',')}`;
    if (signature === last) return;
    last = signature;
    engravePitchStaff(canvas, state);
    const names = [...state.notes].sort((a, b) => a.midi - b.midi).map(nameOf);
    root.setAttribute('aria-label', `${options.label ?? 'Staff'}: ${names.length ? names.join(' ') : 'no sounding notes'}`);
    status.textContent = names.length ? '' : 'No sounding notes';
  };
  const unsubscribe = binding.subscribe?.(update);
  update();
  return {
    element: root,
    update,
    destroy(): void {
      unsubscribe?.();
      root.remove();
    },
  };
}
