// @vitest-environment jsdom
// <audio-meter> is Analyze's alone (DEC-167, DEC-172): View's entries no longer
// carry its names, and its arithmetic is the Analyze API's.
import {describe, expect, it} from 'vitest';
import * as analyzeApi from '../../src/analyze/api';
import * as analyzeHeadless from '../../src/analyze/headless';
import * as analyzeRender from '../../src/analyze/render';
import * as viewApi from '../../src/view/api';
import * as viewElement from '../../src/view/element';
import * as viewHeadless from '../../src/view/headless';
import * as viewRender from '../../src/view/render';

describe('<audio-meter> belongs to Analyze (DEC-172)', () => {
  it('is absent from every View entry, and View registers no meter', () => {
    for (const name of ['AudioMeterController', 'createAudioMeterController', 'AudioMeterDisplay', 'createAudioMeterDisplay',
      'AUDIO_METER_DISPLAY_TYPES', 'calculateLevelMeter', 'bandLevels', 'stereoField']) {
      expect(name in viewHeadless, name).toBe(false);
      expect(name in viewApi, name).toBe(false);
    }
    for (const name of ['createAudioMeterPainter', 'paintAudioMeterDisplay', 'paintVuMeter', 'vuDialLayout']) {
      expect(name in viewRender, name).toBe(false);
    }
    expect('AudioMeterElement' in viewElement).toBe(false);
    viewElement.defineAllAudioViewElements();
    expect(customElements.get('audio-meter')).toBeUndefined();
  });

  it('keeps the meter\'s objects Headless and its arithmetic in the API', () => {
    for (const name of ['AudioMeterController', 'createAudioMeterController', 'AudioMeterDisplay', 'createAudioMeterDisplay', 'LoudnessEstimator']) {
      expect(name in analyzeHeadless, name).toBe(true);
    }
    for (const name of ['AUDIO_METER_DISPLAY_TYPES', 'PPM_MARKS', 'calculateLevelMeter', 'calculateSpectrumBars', 'bandLevels',
      'stereoField', 'vuDeflection', 'decibelsFromLinear']) {
      expect(name in analyzeApi, name).toBe(true);
      expect(name in analyzeHeadless, name).toBe(false);
    }
    expect(analyzeApi.AUDIO_METER_DISPLAY_TYPES).not.toContain('waveform');
    expect(analyzeApi.AUDIO_METER_DISPLAY_TYPES).not.toContain('spectrogram');
    expect('meterRampColor' in analyzeRender).toBe(false);
  });
});
