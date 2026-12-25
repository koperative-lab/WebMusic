import {describe, expect, it, vi} from 'vitest';
import * as soundFacade from '../../src/play/headless/sound';
import {midiToNoteName, toneAdapter} from '../../src/play/headless/sounds/adapters';
import {RangeSampler} from '../../src/play/headless/sounds/range-sampler';
import * as playApi from '../../src/play';
import {chooseZone, playbackRateFor} from '../../src/play/core/sample-zones';

describe('Sound module boundaries', () => {
  it('keeps the sampler on the Sound facade and its zone choice in the API (DEC-173)', () => {
    expect(soundFacade.RangeSampler).toBe(RangeSampler);
    expect(playApi.chooseZone).toBe(chooseZone);
    expect(playApi.playbackRateFor).toBe(playbackRateFor);
    expect('chooseZone' in soundFacade).toBe(false);
    expect('playbackRateFor' in soundFacade).toBe(false);
  });

  it('isolates Tone note-name conversion and lifecycle delegation', () => {
    const triggerAttack = vi.fn();
    const triggerRelease = vi.fn();
    const dispose = vi.fn();
    const adapter = toneAdapter({triggerAttack, triggerRelease, dispose});

    adapter.noteOn(69, 64, 1.25, 0.5);
    adapter.noteOff?.(69, 1.75);
    adapter.dispose?.();

    expect(midiToNoteName(69)).toBe('A4');
    expect(triggerAttack).toHaveBeenCalledWith('A4', 1.25, 64 / 127);
    expect(triggerRelease).toHaveBeenCalledWith('A4', 1.75);
    expect(dispose).toHaveBeenCalledTimes(1);
  });

  it('names the nearest key of a pitch between two, for its attack and its release', () => {
    const triggerAttack = vi.fn(), triggerRelease = vi.fn(), adapter = toneAdapter({triggerAttack, triggerRelease});
    adapter.noteOn(60.4, 127, 0, 1);
    adapter.noteOff?.(60.4, 1);
    expect([triggerAttack.mock.calls, triggerRelease.mock.calls]).toEqual([[['C4', 0, 1]], [['C4', 1]]]);
    expect([60.5, 59.7, -0.6].map(midiToNoteName)).toEqual(['C#4', 'C4', 'B-2']);
  });
});
