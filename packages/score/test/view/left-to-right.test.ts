// @vitest-environment jsdom

// A score runs from left to right on every page, one written from right to
// left too: a view counts its scroll from the left, and would open at the end
// of the piece with its clef over other notes.
import {afterEach, beforeEach, describe, expect, it} from 'vitest';
import {resolvedStyle} from '../../../../test/style-contract';
import {Duration, NoteId, PartId, Pitch, Rational, ScoreBuilder, VoiceId} from '../../src/core';
import {createScoreEditor} from '../../src/view/headless';
import {createScoreViewEditing} from '../../src/view/headless/score-editing';
import {mountScoreGrid} from '../../src/view/render/score-grid';
import {mountScoreSheet} from '../../src/view/render/score-sheet';
import {renderScoreVisualizer} from '../../src/view/render/score-visualizer';

const part = PartId('p');
function fixture() {
  const builder = new ScoreBuilder();
  builder.addPart({id: part, name: 'Piano'});
  for (let index = 0; index < 8; index += 1) {
    builder.addNote(part, {id: NoteId(`n${index}`), pitch: Pitch.fromMidi(60 + index), onsetQuarters: new Rational(index), duration: Duration.quarter(), voice: VoiceId('v')});
  }
  return builder.build();
}
function host(): HTMLElement {
  const node = document.createElement('div');
  document.body.append(node);
  return node;
}
beforeEach(() => { document.body.style.direction = 'rtl'; });
afterEach(() => { document.body.replaceChildren(); document.body.style.direction = ''; });

describe('a score on a page written from right to left', () => {
  it.each(['staff', 'tab', 'piano-roll', 'waterfall'] as const)('draws and scrolls a %s view from left to right', (type) => {
    const surface = host();
    const view = renderScoreVisualizer(fixture(), surface, type);
    expect(resolvedStyle(surface.querySelector('svg')!, 'direction')).toBe('ltr');
    view.dispose?.();
  });

  it('draws and scrolls the grid and the sheet from left to right, under a toolbar that follows the page', () => {
    for (const mount of [mountScoreGrid, mountScoreSheet]) {
      const target = host(), editor = createScoreEditor(fixture()), editing = createScoreViewEditing(editor, {editable: true});
      const view = mount(target, {editing});
      expect(resolvedStyle(target.querySelector('[part~="viewport"]')!, 'direction')).toBe('ltr');
      expect(resolvedStyle(target.querySelector('[part~="toolbar"]')!, 'direction')).toBe('rtl');
      view.dispose(); editing.dispose(); editor.dispose();
    }
  });
});
