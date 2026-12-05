// @vitest-environment jsdom
// A chart is a score (DEC-143): a waterfall draws a score's notes in equal
// lanes — a note's lane its pitch modulo their count, as a judge matches by
// lane — and marks what was played where it was played.
import {afterEach, describe, expect, it} from 'vitest';
import {Duration, Rational, ScoreBuilder, VoiceId, midiToPitch} from '../../src/core';
import {ScoreViewElement} from '../../src/view/element/score-view';

customElements.define('lanes-score-view', class extends ScoreViewElement {});
afterEach(() => { document.body.replaceChildren(); });

function chart() {
  const builder = new ScoreBuilder();
  const part = builder.newPartId();
  builder.addPart({id: part, name: 'Chart'});
  [60, 61, 62, 63, 64].forEach((midi, index) => builder.addNote(part, {
    id: builder.newNoteId(), pitch: midiToPitch(midi), onsetQuarters: new Rational(index, 1), duration: Duration.quarter(), voice: VoiceId('chart'),
  }));
  return builder.build();
}

describe('a waterfall in lanes (DEC-143)', () => {
  it('draws each note in the lane of its pitch, equal lanes side by side, and marks a play', async () => {
    const view = document.createElement('lanes-score-view') as ScoreViewElement;
    for (const [key, value] of Object.entries({type: 'waterfall', lanes: 4, 'white-note-width': 20, 'pixels-per-second': 60, 'note-spacing': 0})) view.setAttribute(key, String(value));
    view.score = chart();
    document.body.append(view);
    await new Promise(resolve => setTimeout(resolve, 0));
    const rects = [...view.querySelectorAll<SVGRectElement>('svg.waterfall-notes rect[data-index]')].length
      ? [...view.querySelectorAll<SVGRectElement>('svg.waterfall-notes rect[data-index]')]
      : [...(view.shadowRoot ?? view).querySelectorAll<SVGRectElement>('svg rect')].filter(rect => !rect.classList.contains('played-mark'));
    const xs = rects.map(rect => Number(rect.getAttribute('x')));
    // Pitches 60–64 over four lanes: 60 and 64 share lane 0; each lane is two columns (40 px) wide.
    expect(new Set(xs).size).toBe(4);
    expect(xs.every(x => [1, 41, 81, 121].includes(x))).toBe(true);
    const take = view.markPlayed(1, 61);
    const marks = () => (view.shadowRoot ?? view).querySelectorAll('rect.played-mark');
    expect(marks()).toHaveLength(1);
    take();
    expect(marks()).toHaveLength(0);
  });
});
