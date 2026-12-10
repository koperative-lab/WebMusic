import {describe, expect, it} from 'vitest';
import {formatParameter} from '../../src/play/element/internal/synth-ui';

describe('a synth panel dial\'s readout', () => {
  it('keeps the places its step reaches, as Audio\'s panel does (DEC-158)', () => {
    expect(formatParameter({id: 'attack', label: 'attack', value: 0.003, min: 0, max: 1, step: 0.001, unit: 's'}, 0.003)).toBe('0.003 s');
    expect(formatParameter({id: 'wet', label: 'wet', value: 0.3, min: 0, max: 1, step: 0.01, unit: 'linear-gain'}, 0.3)).toBe('0.30');
    expect(formatParameter({id: 'threshold', label: 'threshold', value: -24, min: -60, max: 0, step: 0.1, unit: 'dB'}, -24)).toBe('-24.0 dB');
  });
});
