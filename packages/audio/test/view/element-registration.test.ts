// @vitest-environment jsdom

import {describe, expect, it} from 'vitest';
import {
  AudioClipElement,
  AudioLiveElement,
  AudioViewElement,
  defineAllAudioViewElements,
} from '../../src/view/element/index';

describe('Audio View element registration', () => {
  it('registers the retained View tags and leaves retired tags undefined', () => {
    const retained = [
      ['audio-view', AudioViewElement],
      ['audio-live', AudioLiveElement],
      ['audio-clip', AudioClipElement],
    ] as const;
    // The meter is Analyze's alone (DEC-164): View no longer registers it.
    const retired = ['audio-meter', 'audio-clip-thumbnail', 'audio-minimap', 'audio-region-list'] as const;

    for (const [tag] of retained) expect(customElements.get(tag)).toBeUndefined();
    for (const tag of retired) expect(customElements.get(tag)).toBeUndefined();

    defineAllAudioViewElements();

    for (const [tag, element] of retained) expect(customElements.get(tag)).toBe(element);
    for (const tag of retired) expect(customElements.get(tag)).toBeUndefined();

    // Importers may call the explicit registration path more than once.
    expect(() => defineAllAudioViewElements()).not.toThrow();
    for (const [tag, element] of retained) expect(customElements.get(tag)).toBe(element);
  });
});
