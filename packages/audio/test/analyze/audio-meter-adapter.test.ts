// @vitest-environment jsdom
import {describe, expect, it} from 'vitest';
import {
  AudioMeterElement as AnalyzeAudioMeterElement,
  defineAudioMeterElement as defineAnalyzeAudioMeterElement,
} from '../../src/analyze/element/audio-meter';
import {
  AudioMeterElement as ViewAudioMeterElement,
  defineAudioMeterElement as defineViewAudioMeterElement,
} from '../../src/view/element/audio-meter';
import * as analyzeHeadless from '../../src/analyze/headless';
import * as analyzeRender from '../../src/analyze/render';
import * as viewHeadless from '../../src/view/headless';
import * as viewRender from '../../src/view/render';

describe('audio-meter View compatibility entries (DEC-159)', () => {
  it('uses one Element class and idempotent registration across both entries', () => {
    expect(ViewAudioMeterElement).toBe(AnalyzeAudioMeterElement);
    expect(defineViewAudioMeterElement).toBe(defineAnalyzeAudioMeterElement);

    defineViewAudioMeterElement();
    expect(customElements.get('audio-meter')).toBe(AnalyzeAudioMeterElement);
    expect(() => defineAnalyzeAudioMeterElement()).not.toThrow();
    expect(document.createElement('audio-meter')).toBeInstanceOf(ViewAudioMeterElement);
  });

  it('gives View\'s Headless and render entries the very values Analyze owns', () => {
    for (const name of ['AudioMeterController', 'createAudioMeterController', 'AudioMeterDisplay', 'createAudioMeterDisplay',
      'AUDIO_METER_DISPLAY_TYPES', 'calculateLevelMeter', 'bandLevels', 'stereoField'] as const) {
      expect(viewHeadless[name], name).toBe(analyzeHeadless[name]);
    }
    for (const name of ['createAudioMeterPainter', 'paintAudioMeterDisplay', 'paintVuMeter', 'paintTuner',
      'defaultAudioMeterPalette', 'meterHueColor', 'parseCssColor', 'VU_SCALE_MARKS', 'vuDialLayout'] as const) {
      expect(viewRender[name], name).toBe(analyzeRender[name]);
    }
    // The retired displays left with nothing to alias.
    expect(analyzeHeadless.AUDIO_METER_DISPLAY_TYPES).not.toContain('waveform');
    expect(analyzeHeadless.AUDIO_METER_DISPLAY_TYPES).not.toContain('spectrogram');
    expect('paintWaveformHistory' in viewRender).toBe(false);
    expect('meterRampColor' in analyzeRender).toBe(false);
  });
});
