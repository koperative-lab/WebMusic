import {describe, expect, it} from 'vitest';
import {TempoLatency} from '../../src/analyze/headless/tempo-latency';
import {StretchClock} from '../../src/play/core/stretch-clock';

function fixture() {
  const device = {
    state: 'running', currentTime: 0, sinkId: 'first', baseLatency: .01, outputLatency: .01,
    stamp: .47,
    getOutputTimestamp() { return {contextTime: this.stamp, performanceTime: 197}; },
  };
  const context = device as unknown as AudioContext;
  const clock = new StretchClock(context, 10);
  clock.commit({time: 0, position: 0, rate: 1, playing: true, loop: null});
  device.currentTime = .5;
  return {device, clock, context};
}

describe('device output timing', () => {
  it('shares a frozen output delay with later observers without stalling or changing transport', () => {
    const {device, clock, context} = fixture();
    expect(clock.latencySeconds).toBeCloseTo(.03);
    device.currentTime = 2.5;
    const latency = new TempoLatency(context, {} as MediaStreamTrack, {});
    latency.update(device.currentTime);
    expect(latency.output.at(device.currentTime)).toBeCloseTo(.03);
    expect(clock.latencySeconds).toBeCloseTo(.03);
    expect(clock.audibleSeconds).toBeCloseTo(2.47);
    clock.commit({time: 2.5, position: 6, rate: 2, playing: true, loop: null});
    device.currentTime = 2.51;
    expect(clock.audibleSeconds).toBeCloseTo(2.48);
    device.stamp = .44;
    device.currentTime = 2.6;
    expect(clock.audibleSeconds).toBeCloseTo(6.14);
    expect(clock.currentTime).toBeCloseTo(6.2);
  });

  it('uses audio time through suspension and accepts fresh output even within one render quantum', () => {
    const {device, clock} = fixture();
    device.state = 'suspended';
    for (let i = 0; i < 10; i++) expect(clock.audibleSeconds).toBeCloseTo(.47);
    device.state = 'running';
    device.currentTime = .75;
    expect(clock.audibleSeconds).toBeCloseTo(.72);
    device.stamp = .71;
    expect(clock.latencySeconds).toBeCloseTo(.04);
    device.stamp = .74;
    expect(clock.audibleSeconds).toBeCloseTo(.74);
  });

  it('discards the previous sink delay on route reset and waits for a fresh timestamp', () => {
    const {device, clock, context} = fixture();
    const latency = new TempoLatency(context, {} as MediaStreamTrack, {});
    latency.update(device.currentTime);
    device.currentTime = 1;
    device.sinkId = 'second';
    device.outputLatency = .06;
    latency.reset();
    expect(latency.output.at(1)).toBeCloseTo(.07);
    expect(clock.latencySeconds).toBeCloseTo(.07);
    device.sinkId = 'first';
    expect(clock.latencySeconds).toBeCloseTo(.07);
    device.stamp = .92;
    expect(clock.latencySeconds).toBeCloseTo(.08);
    expect(fixture().clock.latencySeconds).toBeCloseTo(.03);
  });

  it('keeps fixed and calibrated compensation local to its input', () => {
    const {device, clock, context} = fixture();
    const latency = new TempoLatency(context, {} as MediaStreamTrack, {inputLatencySeconds: .01});
    latency.apply({roundTripSeconds: .10, measurements: 5, confidence: 1});
    expect(latency.output.at(.5)).toBeCloseTo(.09);
    device.currentTime = 1.5;
    expect(clock.latencySeconds).toBeCloseTo(.03);
    latency.reset();
    expect(latency.output.at(1.5)).toBeCloseTo(.03);
    const fixed = new TempoLatency(context, {} as MediaStreamTrack, {outputLatencySeconds: 0});
    fixed.update(device.currentTime);
    expect(fixed.output.at(1.5)).toBe(0);
    expect(clock.latencySeconds).toBeCloseTo(.03);
  });

  // As each browser gives them for a context at 5 s: the pair, what it reports, and what is heard behind what is rendered.
  it.each([
    ['chromium', {baseLatency: .0053, outputLatency: .032, contextTime: 4.9666, ago: .0037}, .0334],
    ['firefox', {baseLatency: 0, outputLatency: .0227, contextTime: 4.9773, ago: .0227}, .0227],
    // What it has just rendered: the output latency is still to come, and was left out of a take's place and of a readout.
    ['webkit', {baseLatency: .0027, outputLatency: .0158, contextTime: 4.9973, ago: .001}, .0185],
  ])('hears a player as late as the output plays it, as %s reports it', (_, output, delay) => {
    const device = {
      state: 'running', currentTime: 0, sinkId: '', baseLatency: output.baseLatency, outputLatency: output.outputLatency,
      getOutputTimestamp() { return this.currentTime ? {contextTime: output.contextTime, performanceTime: performance.now() - output.ago * 1000} : {contextTime: 0, performanceTime: 0}; },
    };
    const context = device as unknown as AudioContext;
    const clock = new StretchClock(context, 10);
    clock.commit({time: 0, position: 0, rate: 1, playing: true, loop: null});
    device.currentTime = 5;
    expect(clock.latencySeconds).toBeCloseTo(delay, 4);
    expect(clock.audibleSeconds).toBeCloseTo(5 - delay, 4);
    const tracker = new TempoLatency(context, {} as MediaStreamTrack, {});
    tracker.update(5);
    expect(tracker.output.at(5)).toBeCloseTo(delay, 4);
  });

  it('rejects an old first stamp and recovers once the output catches up', () => {
    const {device, clock} = fixture();
    device.currentTime = 5;
    device.stamp = .49;
    expect(clock.latencySeconds).toBeCloseTo(.02);
    device.stamp = 4.92;
    expect(clock.audibleSeconds).toBeCloseTo(4.92);
  });
});
