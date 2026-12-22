import {describe, expect, it} from 'vitest';
import {StreamingTempoOnsets, type Pulse} from '../../src/analyze/core/tempo-onsets';
import {clickTrain, silence, sine, whiteNoise} from './signals';

function stream(channels: Float32Array[], rate: number, sizes: number[]) {
  const pulses: Pulse[] = [];
  const detector = new StreamingTempoOnsets(rate, channels.length, pulse => pulses.push(pulse));
  for (let i = 0, block = 0; i < channels[0].length; block++) {
    const end = i + sizes[block % sizes.length];
    detector.push(channels.map(channel => channel.subarray(i, end)));
    i = end;
  }
  detector.flush();
  return pulses;
}

describe('streaming tempo onsets', () => {
  it.each([8000, 16000, 44100, 48000, 96000])('matches one push across block boundaries at %i Hz', rate => {
    const input = clickTrain(137, 3, rate);
    const stereo = [input, input.map(sample => -sample)];
    const pulses = stream(stereo, rate, [1, 128, 37, 1023, 2048]);
    expect(pulses).toEqual(stream(stereo, rate, [input.length]));
    expect(pulses).toHaveLength(7);
    for (const [i, pulse] of pulses.entries()) {
      expect(pulse.time).toBeCloseTo(i * 60 / 137, 2);
      expect(pulse.strength).toBeGreaterThan(0);
      expect(pulse.bass).toBeGreaterThanOrEqual(0);
      expect(pulse.bass).toBeLessThanOrEqual(1);
    }
  });

  it('publishes before the next attack and drains a final partial hop exactly once', () => {
    const rate = 48000, chunk = new Float32Array(128);
    let end = 0;
    const pulses: Pulse[] = [];
    const detector = new StreamingTempoOnsets(rate, 1, pulse => {
      expect(end / rate - pulse.time).toBeLessThan(.09);
      pulses.push(pulse);
    });
    for (let block = 0; block < 200; block++) {
      chunk.fill(0);
      if (block % 50 === 0) chunk[11] = 1;
      end += chunk.length;
      detector.push([chunk]);
    }
    expect(pulses).toHaveLength(4);
    const finalTime = end / rate;
    end++;
    detector.push([Float32Array.of(1)]);
    detector.flush();
    detector.flush();
    expect(pulses).toHaveLength(5);
    expect(pulses[4].time).toBe(finalTime);
  });

  it('keeps the stronger attack in a burst, including after a long silence', () => {
    const rate = 16000;
    const pcm = silence(5, rate);
    pcm[0] = 1;
    pcm[4 * rate] = .1;
    pcm[4 * rate + 480] = .5;
    const pulses = stream([pcm], rate, [128]);
    expect(pulses.map(p => p.time)).toEqual([0, 4.03]);
    expect(pulses[0].strength).toBeGreaterThan(pulses[1].strength);
  });

  it('does not generate recurring attacks on silence, sustained tones or uniform noise', () => {
    const rate = 16000;
    expect(stream([silence(1, rate)], rate, [128])).toEqual([]);
    const sustained = stream([sine(220, 4, rate)], rate, [128]);
    expect(sustained).toHaveLength(1);
    expect(sustained[0].time).toBeCloseTo(0, 2);
    for (const sr of [1000, 2000, rate, 44100, 48000, 96000]) {
      expect(stream([whiteNoise(4, sr)], sr, [128]).length).toBeLessThan(3);
      expect(stream([clickTrain(120, 4, sr)], sr, [128])).toHaveLength(8);
    }
  });

  it('distinguishes sustained sub-bass from repeated bass attacks below the first FFT bin', () => {
    const rate = 48000;
    const tone = sine(32, 3, rate);
    const hits = tone.map((sample, i) => sample * Math.exp(-15 * ((i / rate) % .5)));
    expect(stream([tone], rate, [128])).toHaveLength(1);
    const pulses = stream([hits], rate, [128]);
    expect(pulses).toHaveLength(6);
    pulses.forEach((pulse, i) => expect(Math.abs(pulse.time - i / 2)).toBeLessThan(.02));
  });
});
