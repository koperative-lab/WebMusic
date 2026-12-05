import {describe, expect, it} from 'vitest';
import {createTransientDetector} from '../../src/analyze/headless/transient';

function input(time: number, value: number, rms = 0.2) {
  return {time, rms, frequencyData: new Uint8Array(16).fill(value)};
}

describe('createTransientDetector', () => {
  it('uses a baseline frame, fires on a rising attack and reports a later interval', () => {
    const detector = createTransientDetector();
    expect(detector.observe(input(0, 20)).hit).toBe(false);
    const first = detector.observe(input(50, 100));
    expect(first.hit).toBe(true);
    expect(first.strength).toBeGreaterThan(first.threshold);
    expect(detector.observe(input(100, 100)).hit).toBe(false);
    expect(detector.observe(input(150, 10)).hit).toBe(false);
    const second = detector.observe(input(250, 100));
    expect(second.hit).toBe(true);
    expect(second.intervalMs).toBe(200);
  });

  it('gates silence, respects refractory time and resets source history', () => {
    const detector = createTransientDetector();
    detector.observe(input(0, 10));
    expect(detector.observe(input(50, 200, 0)).hit).toBe(false);
    detector.observe(input(100, 10, 0));
    expect(detector.observe(input(150, 200)).hit).toBe(true);
    detector.observe(input(200, 10));
    expect(detector.observe(input(250, 200)).hit).toBe(false);
    detector.reset();
    expect(detector.observe(input(300, 200)).hit).toBe(false);
  });

  it('watches one band: a rise elsewhere in the spectrum is not its hit', () => {
    // 16 bins over 0–8 kHz: 500 Hz each. Low = bins 1–2, high = bins 12–15.
    const sampleRate = 16000;
    const frame = (time: number, low: number, high: number) => {
      const frequencyData = new Uint8Array(16).fill(10);
      frequencyData.fill(low, 1, 3);
      frequencyData.fill(high, 12, 16);
      return {time, rms: 0.2, frequencyData};
    };
    const low = createTransientDetector({maxFreq: 1000, sampleRate});
    const high = createTransientDetector({minFreq: 6000, sampleRate});
    const whole = createTransientDetector();
    for (const detector of [low, high, whole]) detector.observe(frame(0, 10, 10));
    // The highs jump.
    const hat = frame(50, 10, 200);
    expect(high.observe(hat).hit).toBe(true);
    expect(low.observe(hat)).toMatchObject({hit: false, strength: 0});
    expect(whole.observe(hat).hit).toBe(true);
    for (const detector of [low, high, whole]) detector.observe(frame(150, 10, 10));
    // The lows jump, and the full-band RMS with them: still not the high band's hit.
    const kick = {...frame(350, 220, 10), rms: 0.6};
    expect(low.observe(kick).hit).toBe(true);
    expect(high.observe(kick)).toMatchObject({hit: false, strength: 0});
  });

  it('needs a sample rate to place a band and a band that is one', () => {
    expect(() => createTransientDetector({maxFreq: 150})).toThrow(TypeError);
    expect(() => createTransientDetector({minFreq: 500, maxFreq: 100, sampleRate: 44100})).toThrow(RangeError);
    expect(() => createTransientDetector({minFreq: -1, sampleRate: 44100})).toThrow(RangeError);
    // A band above the analyser's range holds no bin: no strength, no hit, no error.
    const detector = createTransientDetector({minFreq: 20000, sampleRate: 16000});
    detector.observe(input(0, 10));
    expect(detector.observe(input(50, 200))).toMatchObject({hit: false, strength: 0});
  });

  it('rejects unusable frames instead of presenting fake zeroes', () => {
    const detector = createTransientDetector();
    expect(() => detector.observe({time: Number.NaN, rms: 0, frequencyData: new Uint8Array(1)})).toThrow(TypeError);
    expect(() => detector.observe({time: 0, rms: 0, frequencyData: new Uint8Array()})).toThrow(TypeError);
    expect(() => detector.observe(input(0, 10, -1))).toThrow(TypeError);
    expect(() => detector.observe(input(0, 10), Number.NaN)).toThrow(TypeError);
    expect(() => detector.observe(input(0, 10), .5, Number.POSITIVE_INFINITY)).toThrow(TypeError);
  });
});
