// @vitest-environment jsdom
import {describe, expect, it} from 'vitest';
import * as elements from '../../src/view/element';
import {createScoreMap} from '../../src/view/core/map';
import {renderScoreThumbnail} from '../../src/view/render/thumbnail';

describe('consolidated View families', () => {
  it('registers three families without duplicate legacy tags', () => {
    elements.defineAllScoreViewElements();
    elements.defineAllScoreViewElements();
    expect(customElements.get('score-view')).toBe(elements.ScoreViewElement);
    expect(customElements.get('score-pitch')).toBe(elements.PitchViewElement);
    expect(customElements.get('score-sheet')).toBe(elements.SheetViewElement);
    expect(customElements.get('score-grid')).toBe(elements.ScoreGridViewElement);
    // The names before DEC-128, which took Play's pattern: no alias stays registered.
    for (const tag of ['score-grid-view', 'score-pitch-view', 'score-sheet-view']) expect(customElements.get(tag)).toBeUndefined();
    expect(customElements.get('pitch-view')).toBeUndefined();
    expect(customElements.get('sheet-view')).toBeUndefined();
    expect(customElements.get('score-document')).toBeUndefined();
    for (const tag of ['keyboard-view', 'staff-view', 'fretboard-view', 'score-map', 'score-thumbnail']) {
      expect(customElements.get(tag)).toBeUndefined();
    }
  });

  it('removes redundant Element exports while preserving low-level helpers', () => {
    for (const name of ['KeyboardViewElement', 'StaffViewElement', 'FretboardViewElement',
      'ScoreMapElement', 'ScoreThumbnailElement', 'defineKeyboardViewElement', 'defineStaffViewElement',
      'defineFretboardViewElement', 'defineScoreMapElement', 'defineScoreThumbnailElement',
      'ScoreDocumentElement', 'defineScoreDocumentElement']) {
      expect(elements).not.toHaveProperty(name);
    }
    expect(createScoreMap).toBeTypeOf('function');
    expect(renderScoreThumbnail).toBeTypeOf('function');
  });
});
