// @vitest-environment jsdom
// Score's and Audio's Analyze Elements draw in one frame (DEC-168): the same
// box attributes and least height, the same tokens under each tag, the same
// colour roles, and an error event each in its own namespace.

import {afterEach, describe, expect, it} from 'vitest';
import type {StyleContract} from '@webmusic/ui';
import {defineAllScoreAnalyzeElements} from '@webmusic/score/analyze/element';
import {defineAllAudioAnalyzeElements} from '@webmusic/audio/analyze/element';

defineAllScoreAnalyzeElements();
defineAllAudioAnalyzeElements();

const SCORE = ['score-chord', 'score-interval', 'score-scale', 'score-rhythm'];
const AUDIO = ['audio-meter', 'audio-level', 'audio-spectrum', 'audio-oscilloscope', 'audio-transient'];

interface AnalyzeClass {
  styleContract: StyleContract;
  hostFit: {kind: string; least: number};
  observedAttributes: string[];
}

const classOf = (tag: string) => customElements.get(tag) as unknown as AnalyzeClass;

/** A contract's own tokens with the tag taken off, and its parts likewise. */
function shape(tag: string) {
  const contract = classOf(tag).styleContract;
  const prefix = `--wm-${tag}-`;
  return {
    tokens: contract.tokens.map((token) => ({
      name: token.name.startsWith(prefix) ? token.name.slice(prefix.length) : token.name,
      via: token.via,
      fallback: token.fallback,
      part: token.part?.slice(tag.length + 1),
    })),
    parts: contract.parts.map((part) => part.name.slice(tag.length + 1)),
    attributes: contract.attributes,
  };
}

afterEach(() => document.body.replaceChildren());

describe('Score and Audio Analyze Elements are drawn alike (DEC-168)', () => {
  it('declare the same frame and colour tokens, parts and style attributes under each tag', () => {
    const reference = shape('score-chord');
    expect(reference.tokens.map((token) => token.name)).toEqual(expect.arrayContaining(
      ['height', 'min-height', 'background', 'border', 'padding', 'radius',
        'foreground', 'muted', 'line', 'active', 'raised', 'playhead', 'warning', 'danger']));
    for (const tag of [...SCORE, ...AUDIO]) {
      const each = shape(tag);
      expect(each.tokens, tag).toEqual(reference.tokens);
      expect(each.parts, tag).toEqual(['frame', 'palette', 'stage']);
      expect(each.attributes, tag).toEqual(['theme', 'size', 'width', 'height']);
    }
  });

  it('take the same box attributes and the same least height', () => {
    for (const tag of [...SCORE, ...AUDIO]) {
      const type = classOf(tag);
      expect(type.hostFit, tag).toEqual({kind: 'attribute', least: 32});
      for (const attribute of ['input', 'port', 'type', 'theme', 'size', 'width', 'height', 'aria-label']) {
        expect(type.observedAttributes, `${tag} ${attribute}`).toContain(attribute);
      }
    }
    // A live reading can be held; a score is read where the playhead stands.
    for (const tag of AUDIO) expect(classOf(tag).observedAttributes, tag).toContain('frozen');
  });

  it('size a frame the same way for the same attributes', () => {
    const boxes = [...SCORE, ...AUDIO].map((tag) => {
      const element = document.createElement(tag);
      element.setAttribute('size', 'lg');
      element.setAttribute('width', '320');
      document.body.append(element);
      const frame = element.shadowRoot!.querySelector<HTMLElement>('[part~="frame"]')!;
      const box = [element.style.width, frame.style.getPropertyValue('--wui-display-max-height')];
      element.setAttribute('height', '48');
      box.push(frame.style.getPropertyValue('--wui-display-height'), frame.style.getPropertyValue('--wui-display-min-height'));
      return box;
    });
    for (const box of boxes) expect(box).toEqual(['320px', 'var(--wm-surface-lg, 216px)', '48px', '0px']);
  });
});
