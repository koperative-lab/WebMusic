// @vitest-environment jsdom

import {describe, expect, it} from 'vitest';
import * as facade from '../../src/play/element/score-note-input';
import * as api from '../../src/play/api';
import * as model from '../../src/play/core/note-input-model';
import {mountNoteInputSurface, type NoteInputSurfaceState} from '../../src/play/element/internal/note-input-surface';

describe('note-input module boundaries', () => {
  it('keeps the mappings in the API and out of the element facade (DEC-173)', () => {
    expect(api.DEFAULT_CHORDS).toBe(model.DEFAULT_CHORDS);
    expect(api.QWERTY_KEY_MAP).toBe(model.QWERTY_KEY_MAP);
    expect(api.gridKeyboardMidi).toBe(model.gridKeyboardMidi);
    expect(api.parseGridMap).toBe(model.parseGridMap);
    for (const name of ['DEFAULT_CHORDS', 'QWERTY_KEY_MAP', 'gridKeyboardMidi', 'parseGridMap']) {
      expect(name in facade, name).toBe(false);
    }
    expect(typeof facade.defineNoteInputElement).toBe('function');
    expect(model.normalizeNoteInputLayout('unknown')).toBe('piano');
  });

  it('composes piano, grid and chords from the kit\'s objects and rebuilds the board only when its layout changes (DEC-122)', () => {
    const host = document.createElement('div');
    document.body.append(host);
    let state: NoteInputSurfaceState = {
      layout: 'piano', keyboard: true, mapOnly: false, octaveLabel: 'C4 – E5', low: 60, high: 61,
      keyLabels: new Map([[60, 'A']]),
    };
    const notes: Array<[number, boolean]> = [];
    const handle = mountNoteInputSurface(host, {
      snapshot: () => state,
      setNote: (midi, on) => notes.push([midi, on]),
      midiForKey: () => null,
      canShiftOctave: () => true,
      requestOctaveShift: () => undefined,
    });
    expect(handle.element.querySelector('[part~="keyboard-key"][data-midi="60"]')?.textContent).toBe('A');
    const root = handle.element;
    state = {...state, octaveLabel: 'C5 – E6'};
    handle.update();
    expect(handle.element.querySelector('[part~="score-note-input-octave"]')?.textContent).toBe('C5 – E6');
    state = {...state, layout: 'grid', pads: [{midi: 36, code: 'KeyZ', ref: 'z1'}]};
    handle.update();
    expect(handle.element).toBe(root);
    expect(handle.element.querySelector('[part~="score-note-input-pad"] [part~="button-text"]')?.textContent).toBe('z1');
    state = {...state, layout: 'chords', chords: [{label: 'C', index: 0, midis: [60, 64]}]};
    handle.update();
    expect(handle.element.querySelector('[part~="score-note-input-chord"] [part~="button-cell"]')?.getAttribute('aria-label')).toBe('C');
    handle.destroy();
    expect(host.childElementCount).toBe(0);
    expect(notes).toEqual([]);
  });
});
