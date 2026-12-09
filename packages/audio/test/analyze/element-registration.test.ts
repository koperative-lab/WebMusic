// @vitest-environment jsdom

import {describe, expect, it} from 'vitest';
import * as analyze from '../../src/analyze/element/index';

describe('Audio Analyze registration (DEC-154)', () => {
  it('registers the tags that name the domain and the subject, and no alias of the former names', () => {
    analyze.defineAllAudioAnalyzeElements();
    analyze.defineAllAudioAnalyzeElements();
    expect(customElements.get('audio-level')).toBe(analyze.AudioLevelAnalyzerElement);
    expect(customElements.get('audio-spectrum')).toBe(analyze.AudioSpectrumAnalyzerElement);
    expect(customElements.get('audio-transient')).toBe(analyze.AudioTransientAnalyzerElement);
    expect(customElements.get('audio-oscilloscope')).toBe(analyze.AudioOscilloscopeElement);
    expect(customElements.get('audio-meter')).toBe(analyze.AudioMeterElement);
    // The names before DEC-154, which took Score's pattern (DEC-112): no alias stays registered.
    for (const tag of ['audio-level-analyzer', 'audio-spectrum-analyzer', 'audio-transient-analyzer']) {
      expect(customElements.get(tag), tag).toBeUndefined();
    }
  });
});
