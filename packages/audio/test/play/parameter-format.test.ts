import {describe, expect, it} from 'vitest';
import {formatAudioParameter} from '../../src/play/element/internal/parameter-dials';

describe('a panel dial\'s readout', () => {
  it('keeps the places its step reaches, so a compressor\'s attack reads in milliseconds (DEC-150)', () => {
    expect(formatAudioParameter({id: 'attack', label: 'attack', value: 0.003, min: 0, max: 1, step: 0.001, unit: 's'}, 0.003)).toBe('0.003 s');
    expect(formatAudioParameter({id: 'wet', label: 'wet', value: 0.3, min: 0, max: 1, step: 0.01, unit: 'linear-gain'}, 0.3)).toBe('0.30');
    expect(formatAudioParameter({id: 'threshold', label: 'threshold', value: -24, min: -60, max: 0, step: 0.1, unit: 'dB'}, -24)).toBe('-24.0 dB');
    expect(formatAudioParameter({id: 'frequency', label: 'frequency', value: 1000, min: 20, max: 12_000, step: 1, unit: 'Hz'}, 1000)).toBe('1000 Hz');
  });
});
