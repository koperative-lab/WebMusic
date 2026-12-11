// @vitest-environment jsdom

import {afterEach, describe, expect, it} from 'vitest';
import {mountNoteInputSurface} from '../../src/play/element/internal/note-input-surface';

const PAYLOAD = '<img src=x onerror="globalThis.__webscoreXss=true">';


function expectSafeHost(host: HTMLElement): void {
  expect(host.querySelector('img')).toBeNull();
  expect(host.textContent).toContain(PAYLOAD);
}

describe('note input surface escaping', () => {
  afterEach(() => {
    document.body.replaceChildren();
    delete (globalThis as Record<string, unknown>).__webscoreXss;
  });

  it('keeps the note input\'s octave and chord labels as text', () => {
    const noteHost = document.createElement('div');
    mountNoteInputSurface(noteHost, {
      snapshot: () => ({layout: 'chords', keyboard: false, mapOnly: false, octaveLabel: PAYLOAD, low: 60, high: 72, chords: [{label: PAYLOAD, index: 0, midis: [60]}]}),
      setNote: () => undefined, midiForKey: () => null, canShiftOctave: () => false, requestOctaveShift: () => undefined,
    });
    expectSafeHost(noteHost);

  });



});
