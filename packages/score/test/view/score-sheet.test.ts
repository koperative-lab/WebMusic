// @vitest-environment jsdom
import {afterEach, describe, expect, it, vi} from 'vitest';
import {declaredStyle} from '../../../../test/declared-style';
import {Duration, MeasureId, NoteId, PartId, Pitch, Rational, ScoreBuilder, VoiceId, type Score} from '../../src/core';
import {scoreToNoteSequence} from '../../src/view/core/note-sequence';
import {projectStaffNotation} from '../../src/view/core/staff-notation';
import {StaffSVGVisualizer} from '../../src/view/render/renderers/staff';
import {mountScoreSheet, sheetPitch, type ScoreSheetHandle} from '../../src/view/render/score-sheet';
import {createScoreEditor} from '../../src/view/headless';
import {createScoreViewEditing} from '../../src/view/headless/score-editing';

/** A button of the kit whose `destroy()` throws once asked to: the sheet must let go of everything else regardless. */
const controlsFault = vi.hoisted(() => ({fail: false}));
vi.mock('@webmusic/ui/controls', async (original) => {
  const actual = await original<typeof import('@webmusic/ui/controls')>();
  return {
    ...actual,
    mountButton: (...args: Parameters<typeof actual.mountButton>) => {
      const handle = actual.mountButton(...args);
      const destroy = handle.destroy.bind(handle);
      handle.destroy = () => { destroy(); if (controlsFault.fail) throw new Error('A button would not let go.'); };
      return handle;
    },
  };
});

const p = PartId('p'); const v = VoiceId('1');
/** Eight 4/4 measures of quarter notes in E major, two staves. */
function fixture(measures = 8): Score {
  const builder = new ScoreBuilder();
  builder.addPart({id: p, name: 'Piano', staves: 2});
  const pitches = ['E4', 'F#4', 'G#4', 'B4'];
  for (let m = 0; m < measures; m += 1) {
    builder.addMeasure({id: MeasureId(`m${m}`), number: m + 1, onsetQuarters: new Rational(m * 4), durationQuarters: new Rational(4),
      ...(m === 0 ? {timeSignature: {numerator: 4, denominator: 4}, keySignature: {fifths: 4}} : {})});
    for (let beat = 0; beat < 4; beat += 1) {
      builder.addNote(p, {id: NoteId(`n${m}-${beat}`), pitch: Pitch.parse(pitches[beat]), onsetQuarters: new Rational(m * 4 + beat),
        duration: Duration.quarter(), voice: v, staff: 1});
    }
    builder.addNote(p, {id: NoteId(`b${m}`), pitch: Pitch.parse('E3'), onsetQuarters: new Rational(m * 4), duration: Duration.whole(), voice: VoiceId('5'), staff: 2});
  }
  return builder.build();
}

function system(score: Score, start: number, end: number, width?: number) {
  const projection = projectStaffNotation(score, {});
  return new StaffSVGVisualizer(scoreToNoteSequence(score), document.createElement('div'), {noteHeight: 10, showAnnotations: false}, score,
    {start, end, projection, ...(width === undefined ? {} : {width})});
}

describe('staff systems', () => {
  it('justifies a system to the requested width and keeps the natural width otherwise', () => {
    const score = fixture();
    const natural = system(score, 0, 2).systemMetrics.width;
    const justified = system(score, 0, 2, natural + 300).systemMetrics.width;
    expect(justified).toBeGreaterThan(natural + 290);
    expect(justified).toBeLessThan(natural + 310);
    expect(system(score, 2, 4, 900).measureWidths()).toHaveLength(2);
  });

  it('measures natural widths without drawing', () => {
    const score = fixture();
    const projection = projectStaffNotation(score, {});
    const container = document.createElement('div');
    const widths = new StaffSVGVisualizer(scoreToNoteSequence(score), container, {noteHeight: 10}, score,
      {start: 0, end: projection.measures.length, measureOnly: true, projection}).measureWidths();
    expect(widths).toHaveLength(8);
    expect(widths.every((width) => width > 50)).toBe(true);
    expect(container.childElementCount).toBe(0);
  });

  it('restates the clef and key at every system start', () => {
    const score = fixture();
    const later = system(score, 3, 5);
    const host = (later as unknown as {container: HTMLElement}).container;
    expect(host.querySelector('[data-webscore-system-start]')).not.toBeNull();
    const first = later.measureWidths()[0];
    const plain = system(score, 2, 5).measureWidths()[1];
    // The opening measure carries a clef and four sharps; the same measure mid-system does not.
    expect(first).toBeGreaterThan(plain + 30);
  });
});

describe('pitch helpers', () => {
  it('spells in the key, then naturals, then by direction', () => {
    expect(sheetPitch.spellPitch(66, 4, 1)).toEqual({step: 'F', alter: 1, octave: 4});
    expect(sheetPitch.spellPitch(65, 4, 1)).toEqual({step: 'F', alter: 0, octave: 4});
    expect(sheetPitch.spellPitch(70, 0, 1)).toEqual({step: 'A', alter: 1, octave: 4});
    expect(sheetPitch.spellPitch(70, 0, -1)).toEqual({step: 'B', alter: -1, octave: 4});
    expect(sheetPitch.spellPitch(70, -2, 1)).toEqual({step: 'B', alter: -1, octave: 4});
  });

  it('maps staff positions through the clef', () => {
    const treble = sheetPitch.topLineIndex({sign: 'G', line: 2});
    const bass = sheetPitch.topLineIndex({sign: 'F', line: 4});
    expect(sheetPitch.fromDiatonic(treble, 0)).toEqual({step: 'F', alter: 0, octave: 5});
    expect(sheetPitch.fromDiatonic(treble - 8, 0)).toEqual({step: 'E', alter: 0, octave: 4});
    expect(sheetPitch.fromDiatonic(bass, 0)).toEqual({step: 'A', alter: 0, octave: 3});
    expect(sheetPitch.fromDiatonic(sheetPitch.diatonicIndex({step: 'F', octave: 4}), 4)).toEqual({step: 'F', alter: 1, octave: 4});
  });
});

describe('mountScoreSheet', () => {
  let handle: ScoreSheetHandle | undefined;
  afterEach(() => { handle?.dispose(); handle = undefined; document.body.replaceChildren(); Reflect.deleteProperty(Element.prototype, 'setPointerCapture'); });

  function mount(score: Score, options: Parameters<typeof mountScoreSheet>[2] = {}, editable = false) {
    const host = document.createElement('div');
    document.body.append(host);
    if (!editable) return {host, handle: handle = mountScoreSheet(host, {score}, options)};
    const editor = createScoreEditor(score);
    const editing = createScoreViewEditing(editor, {editable: true});
    handle = mountScoreSheet(host, {editing}, options);
    return {host, handle, editor, editing};
  }
  const key = (host: HTMLElement, value: string, init: KeyboardEventInit = {}) =>
    host.querySelector('[part~="viewport"]')!.dispatchEvent(new KeyboardEvent('keydown', {key: value, bubbles: true, ...init}));

  it('engraves pages of systems and hides the toolbar for a fixed score', () => {
    const {host} = mount(fixture(), {layout: 'page'});
    expect(handle!.layoutInfo.systems).toBeGreaterThan(1);
    expect(host.querySelectorAll('[part~="page"]').length).toBe(handle!.layoutInfo.pages);
    expect((host.querySelector('[part~="toolbar"]') as HTMLElement).hidden).toBe(true);
    expect(host.querySelector('[part~="viewport"]')!.hasAttribute('tabindex')).toBe(false);
  });

  it('switches to the flow layout without pages', () => {
    const {host} = mount(fixture(), {layout: 'flow'});
    expect(host.querySelector('[data-score-sheet]')!.getAttribute('data-layout')).toBe('flow');
    expect(handle!.layoutInfo.pages).toBe(1);
    handle!.configure({layout: 'page'});
    expect(host.querySelector('[data-score-sheet]')!.getAttribute('data-layout')).toBe('page');
  });

  it('shows the offered toolbar groups and takes focus while editable', () => {
    const {host} = mount(fixture(), {features: ['pitch', 'history']}, true);
    expect((host.querySelector('[part~="toolbar"]') as HTMLElement).hidden).toBe(false);
    expect((host.querySelector('[data-sheet-action="undo"]')!.closest('[part~="toolbar-group"]') as HTMLElement).hidden).toBe(false);
    expect((host.querySelector('[data-sheet-action="input"]')!.closest('[part~="toolbar-group"]') as HTMLElement).hidden).toBe(true);
    expect(host.querySelector('[part~="viewport"]')!.getAttribute('tabindex')).toBe('0');
  });

  it('outlines a toolbar too long for its place while it has the focus itself', () => {
    const {host} = mount(fixture(), {}, true);
    const toolbar = host.querySelector<HTMLElement>('[part~="toolbar"]')!;
    expect(declaredStyle(toolbar, 'outline')).toBeUndefined();
    // Some browsers let the keyboard reach whatever scrolls. This one has to be told.
    toolbar.tabIndex = 0;
    document.dispatchEvent(new KeyboardEvent('keydown', {key: 'Tab'}));
    toolbar.focus();
    expect(declaredStyle(toolbar, 'outline')).toMatch(/^var\(--wm-focus-ring, 2px solid var\(--wm-focus, .+\)\)$/);
    expect(declaredStyle(toolbar, 'outline-offset')).toBe('-2px');
  });

  it('makes every control of its toolbar from the UI Kit\'s objects, the note value a menu of glyphs (DEC-110, DEC-135)', () => {
    const {host, editing} = mount(fixture(), {}, true);
    const sheet = host.querySelector<HTMLElement>('[data-score-sheet]')!;
    const control = (name: string) => host.querySelector<HTMLButtonElement>(`[data-sheet-action="${name}"] button`)!;
    const controls = [...host.querySelectorAll('button, input, select, textarea')];
    expect(controls.length).toBeGreaterThan(15);
    for (const node of controls) expect(node.closest('.wui-control, [class^="wui-"]'), node.outerHTML.slice(0, 80)).not.toBeNull();
    for (const icon of host.querySelectorAll('svg[data-icon]')) expect(icon.closest('.wui-control, [class^="wui-"]')).not.toBeNull();
    // Tools that are on say so; tools that need a selection wait for one.
    expect([control('select').getAttribute('aria-pressed'), control('input').getAttribute('aria-pressed'), control('page').getAttribute('aria-pressed')]).toEqual(['true', 'false', 'true']);
    expect([control('flat').disabled, control('delete').disabled, control('undo').disabled]).toEqual([true, true, true]);
    editing!.select([NoteId('n0-0')]);
    expect([control('flat').disabled, control('delete').disabled]).toEqual([false, false]);
    control('input').click();
    expect([handle!.settings.inputMode, control('input').getAttribute('aria-pressed'), control('select').getAttribute('aria-pressed')]).toEqual([true, 'true', 'false']);
    control('dot').click();
    expect([handle!.settings.dotted, control('dot').getAttribute('aria-pressed')]).toEqual([true, 'true']);
    // The note value shows its glyph and opens its values as the kit's card over the sheet.
    const duration = control('duration');
    expect(duration.getAttribute('aria-label')).toBe('Note value: Quarter note');
    expect(duration.querySelector('[part~="menu-glyph"]')).not.toBeNull();
    duration.click();
    const choices = [...sheet.querySelectorAll<HTMLButtonElement>('[part~="menu-choice"]')];
    expect(choices.map((choice) => choice.textContent)).toEqual(['Whole note', 'Half note', 'Quarter note', 'Eighth note', 'Sixteenth note', 'Thirty-second note', 'Sixty-fourth note']);
    expect(choices.every((choice) => choice.querySelector('[part~="menu-glyph"]'))).toBe(true);
    expect(choices[2]!.getAttribute('aria-selected')).toBe('true');
    choices[3]!.click();
    expect([handle!.settings.duration, duration.getAttribute('aria-label'), sheet.querySelector('[part~="menu-card"]')]).toEqual(['eighth', 'Note value: Eighth note', null]);
    control('flow').click();
    expect([handle!.settings.layout, control('flow').getAttribute('aria-pressed'), control('page').getAttribute('aria-pressed')]).toEqual(['flow', 'true', 'false']);
  });

  it('writes and moves notes of a transposing part in the key that the part shows', () => {
    const clarinet = PartId('clarinet');
    const builder = new ScoreBuilder();
    builder.addPart({id: p, name: 'Piano'});
    builder.addPart({id: clarinet, name: 'Clarinet', transpose: {chromatic: -2, diatonic: -1}, keyChanges: [{onsetQuarters: Rational.ZERO, keySignature: {fifths: 2}}]});
    builder.addMeasure({id: MeasureId('m0'), number: 1, onsetQuarters: Rational.ZERO, durationQuarters: new Rational(4), keySignature: {fifths: 0}});
    for (const [part, id] of [[p, 'piano'], [clarinet, 'reed']] as const) {
      builder.addNote(part, {id: NoteId(id), pitch: Pitch.parse('E4'), onsetQuarters: Rational.ZERO, duration: Duration.quarter(), voice: v});
      builder.addNote(part, {id: NoteId(`${id}-rest`), rest: true, onsetQuarters: Rational.ONE, duration: Duration.quarter(), voice: v});
    }
    const {host, editor, editing} = mount(builder.build(), {}, true);
    const pitches = () => editor!.score.parts.map((part) => part.notes.map((note) => note.pitch?.toString() ?? 'rest').join(' '));
    for (const id of ['piano', 'reed']) { editing!.select([NoteId(id)]); key(host, 'ArrowUp', {altKey: true, shiftKey: true}); }
    expect(pitches()).toEqual(['F4 rest', 'F#4 rest']);
    editing!.select([NoteId('reed-rest')]);
    key(host, 'n'); key(host, 'c');
    expect(pitches()[1]).toMatch(/C#[45]/);
  });

  it('moves pitch with arrows, octave with the command key and diatonically with Alt+Shift', () => {
    const {host, editor, editing} = mount(fixture(), {}, true);
    editing!.select([NoteId('n0-0')]);
    key(host, 'ArrowUp');
    expect(editor!.score.getNote(NoteId('n0-0'))!.pitch.toString()).toBe('F4');
    key(host, 'ArrowUp');
    expect(editor!.score.getNote(NoteId('n0-0'))!.pitch.toString()).toBe('F#4');
    key(host, 'ArrowUp', {ctrlKey: true});
    expect(editor!.score.getNote(NoteId('n0-0'))!.pitch.toString()).toBe('F#5');
    key(host, 'ArrowDown', {altKey: true, shiftKey: true});
    expect(editor!.score.getNote(NoteId('n0-0'))!.pitch.toString()).toBe('E5');
    key(host, 'z', {ctrlKey: true});
    expect(editor!.score.getNote(NoteId('n0-0'))!.pitch.toString()).toBe('F#5');
  });

  it('drags a notehead with the finger that pressed it, though the head is engraved anew with each step', () => {
    /** Pointer capture, which jsdom has not: what each finger is held by. */
    const capture = new Map<number, Element>();
    Object.assign(Element.prototype, {setPointerCapture(this: Element, id: number) { capture.set(id, this); }});
    const {host, editor} = mount(fixture(), {}, true);
    const head = (id: string) => host.querySelector(`[data-note-id="${id}"]`)!, pages = host.querySelector('[part~="pages"]')!;
    const finger = (target: Element, type: string, clientY: number, pointerId = 1) => {
      const event = new MouseEvent(type, {bubbles: true, cancelable: true, clientY, button: 0});
      Object.defineProperties(event, {pointerId: {value: pointerId}, isPrimary: {value: pointerId === 1}});
      target.dispatchEvent(event);
    };
    /** Whether the browser may scroll the pages with what touches them now. */
    const scrolls = () => pages.dispatchEvent(new Event('touchstart', {cancelable: true}));
    finger(pages, 'pointerdown', 100);
    expect(scrolls()).toBe(true);
    finger(pages, 'pointerup', 100);
    // Two places of a staff that is drawn at seven tenths of its size.
    finger(head('n0-0'), 'pointerdown', 100);
    expect(scrolls()).toBe(false);
    finger(pages, 'pointermove', 93);
    const holder = capture.get(1)!;
    expect(holder.isConnected).toBe(true);
    finger(head('n0-2'), 'pointerdown', 100, 2); finger(pages, 'pointermove', 80, 2); finger(pages, 'pointerup', 80, 2);
    finger(holder, 'pointerup', 93);
    expect(['n0-0', 'n0-2'].map((id) => editor!.score.getNote(NoteId(id))!.pitch.toString())).toEqual(['G#4', 'G#4']);
  });

  it('gives a drag up on Escape, when the score changes under it and when the sheet is disposed', () => {
    const {host, editor, editing} = mount(fixture(), {}, true);
    const pages = host.querySelector('[part~="pages"]')!;
    const pointer = (target: Element, type: string, clientY: number) => {
      const event = new MouseEvent(type, {bubbles: true, cancelable: true, clientY, button: 0});
      Object.defineProperties(event, {pointerId: {value: 1}, isPrimary: {value: true}});
      target.dispatchEvent(event);
    };
    const drag = () => {
      pointer(host.querySelector('[data-note-id="n0-0"]')!, 'pointerdown', 100);
      pointer(pages, 'pointermove', 93);
      expect(editing!.state.interaction.draft).toBeDefined();
    };
    const pitches = () => ['n0-0', 'n0-1'].map((id) => editor!.score.getNote(NoteId(id))!.pitch.toString());
    const [first, second] = pitches();
    drag();
    key(host, 'Escape');
    expect([editing!.state.interaction.draft, editing!.state.interaction.selectedNoteIds]).toEqual([undefined, ['n0-0']]);
    pointer(pages, 'pointermove', 80);
    pointer(pages, 'pointerup', 80);
    expect(pitches()).toEqual([first, second]);
    drag();
    editing!.execute('From elsewhere', [{type: 'set-pitches', changes: [{noteId: NoteId('n0-1'), pitch: {step: 'C', alter: 0, octave: 5}}]}]);
    pointer(pages, 'pointermove', 80);
    pointer(pages, 'pointerup', 80);
    expect(pitches()).toEqual([first, 'C5']);
    drag();
    handle!.dispose();
    expect(editing!.state.interaction.draft).toBeUndefined();
  });

  it('walks between events with Left and Right', () => {
    const {host, editing} = mount(fixture(), {}, true);
    editing!.select([NoteId('n0-1')]);
    key(host, 'ArrowRight');
    expect(editing!.state.interaction.selectedNoteIds).toEqual([NoteId('n0-2')]);
    key(host, 'ArrowLeft'); key(host, 'ArrowLeft');
    expect(editing!.state.interaction.selectedNoteIds).toEqual([NoteId('n0-0')]);
  });

  it('turns selected notes into rests with Delete', () => {
    const {host, editor, editing} = mount(fixture(), {}, true);
    editing!.select([NoteId('n1-2')]);
    key(host, 'Delete');
    expect(editor!.score.getNote(NoteId('n1-2'))!.rest).toBe(true);
  });

  it('changes the selected duration with the number keys', () => {
    const {host, editor, editing} = mount(fixture(), {}, true);
    editing!.select([NoteId('n2-0')]);
    key(host, '6');
    const note = editor!.score.getNote(NoteId('n2-0'))!;
    expect(note.duration.quarters.toString()).toBe('2');
    expect(editor!.score.getNote(NoteId('n2-1'))).toBeUndefined();
    expect(handle!.settings.duration).toBe('half');
  });

  it('writes notes in input mode at an advancing cursor', () => {
    const onSettingsChange = vi.fn();
    const {host, editor, editing} = mount(fixture(), {onSettingsChange}, true);
    editing!.select([NoteId('n3-0')]);
    key(host, 'n');
    expect(handle!.settings.inputMode).toBe(true);
    expect(onSettingsChange).toHaveBeenCalledWith(expect.objectContaining({inputMode: true}), 'inputMode');
    key(host, '4');
    key(host, 'a'); key(host, 'c');
    const lane = editor!.score.parts[0].notes.filter((note) => note.voice === v && note.onsetQuarters.gte(new Rational(12)) && note.onsetQuarters.lt(new Rational(13)));
    expect(lane.map((note) => `${note.pitch.toString()}@${note.onsetQuarters}`)).toEqual(['A4@12', 'C#5@25/2']);
    key(host, '0');
    expect(editor!.score.parts[0].notes.find((note) => note.onsetQuarters.eq(new Rational(13)) && note.voice === v)!.rest).toBe(true);
    key(host, 'Escape');
    expect(handle!.settings.inputMode).toBe(false);
  });

  it('zooms a page by scaling the engraved pages, without re-engraving, and follows a pinch', async () => {
    const onSettingsChange = vi.fn();
    const {host} = mount(fixture(), {layout: 'page', zoom: 1, onSettingsChange}, true);
    const pages = host.querySelector<HTMLElement>('[part~="pages"]')!;
    const drawings = () => [...host.querySelectorAll('[part~="system"] svg')];
    const before = drawings();
    // The toolbar zoom is one step, shown at once and reported at once.
    host.querySelector<HTMLButtonElement>('[data-sheet-action="zoom-in"] button')!.click();
    expect(handle!.settings.zoom).toBe(1.2);
    expect(pages.style.zoom).toBe('1.2');
    expect(drawings()).toEqual(before);
    expect(onSettingsChange).toHaveBeenLastCalledWith(expect.objectContaining({zoom: 1.2}), 'zoom');
    // A pinch: Chromium deltas of −100 × ln(scale), applied once per frame, reported when it settles.
    const viewport = host.querySelector('[part~="viewport"]')!;
    for (let index = 0; index < 4; index += 1) {
      viewport.dispatchEvent(new WheelEvent('wheel', {deltaY: -100 * Math.log(1.5) / 4, ctrlKey: true, bubbles: true, cancelable: true}));
    }
    await new Promise((resolve) => requestAnimationFrame(resolve));
    expect(handle!.settings.zoom).toBeCloseTo(1.8, 2);
    // While it moves, the pinch is a compositor transform over the laid-out pages.
    expect(pages.style.zoom).toBe('1.2');
    expect(pages.style.transform).toMatch(/^scale\(1\.5/);
    expect(drawings()).toEqual(before);
    expect(onSettingsChange).toHaveBeenCalledTimes(1);
    await new Promise((resolve) => setTimeout(resolve, 200));
    // Settled: laid out once at the new zoom, still not re-engraved.
    expect(Number(pages.style.zoom)).toBeCloseTo(1.8, 2);
    expect(pages.style.transform).toBe('');
    expect(drawings()).toEqual(before);
    expect(onSettingsChange).toHaveBeenCalledTimes(2);
  });

  it('re-breaks flow lines once a zoom settles', async () => {
    const {host} = mount(fixture(), {layout: 'flow', zoom: 1}, true);
    const pages = host.querySelector<HTMLElement>('[part~="pages"]')!;
    const first = host.querySelector('[part~="system"] svg');
    handle!.configure({zoom: 1.5});
    expect(pages.style.zoom).toBe('1.5');
    expect(host.querySelector('[part~="system"] svg')).toBe(first);
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(pages.style.zoom).toBe('');
    expect(host.querySelector('[part~="system"] svg')).not.toBe(first);
  });

  it('re-engraves only the system an edit touches', () => {
    const {host, editing} = mount(fixture(), {layout: 'flow', zoom: 1}, true);
    const drawings = () => [...host.querySelectorAll('[part~="system"]')].map((system) => system.querySelector('svg'));
    const before = drawings();
    expect(before.length).toBeGreaterThan(1);
    editing!.select([NoteId('n0-0')]);
    key(host, 'ArrowUp');
    const after = drawings();
    expect(after[0]).not.toBe(before[0]);
    expect(after.slice(1)).toEqual(before.slice(1));
  });

  it('reports what the score cannot take without changing it', () => {
    const onError = vi.fn();
    const {host, editor, editing} = mount(fixture(), {onError}, true);
    const before = editor!.score;
    editing!.select([NoteId('n0-3')]);
    key(host, '7');
    expect(editor!.score).toBe(before);
    expect(onError).toHaveBeenCalled();
    expect(host.querySelector('[part~="message"]')!.textContent).toMatch(/barline/);
  });

  it('withholds features that are not offered', () => {
    const {host, editor, editing} = mount(fixture(), {features: ['history']}, true);
    editing!.select([NoteId('n0-0')]);
    key(host, 'ArrowUp'); key(host, 'Delete'); key(host, '6');
    expect(editor!.score.getNote(NoteId('n0-0'))!.pitch.toString()).toBe('E4');
    expect(editor!.score.getNote(NoteId('n0-0'))!.duration.quarters.toString()).toBe('1');
  });

  it('rejects invalid settings before changing anything', () => {
    mount(fixture());
    expect(() => handle!.configure({layout: 'scroll' as never})).toThrow(RangeError);
    expect(() => handle!.configure({zoom: -1})).toThrow(RangeError);
    expect(handle!.settings.layout).toBe('page');
  });

  it('releases its DOM on dispose', () => {
    const {host} = mount(fixture());
    handle!.dispose();
    expect(host.querySelector('[data-score-sheet]')).toBeNull();
    handle = undefined;
  });

  it('lets go of every object and its DOM even when one object fails to, and reports it', () => {
    const onError = vi.fn();
    const {host} = mount(fixture(), {onError});
    controlsFault.fail = true;
    try {
      expect(() => handle!.dispose()).not.toThrow();
    } finally {
      controlsFault.fail = false;
    }
    expect(host.querySelector('[data-score-sheet]')).toBeNull();
    expect(onError).toHaveBeenCalled();
    handle = undefined;
  });
});
