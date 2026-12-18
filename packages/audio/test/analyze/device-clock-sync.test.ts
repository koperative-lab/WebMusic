import {describe, expect, it, vi} from 'vitest';
import {TransportClock} from '@webmusic/kernel/transport';
import {BeatGrid} from '../../src/core/time/BeatGrid';
import {StretchClock} from '../../src/play/core/stretch-clock';
import {createDeviceClockSync} from '../../src/analyze/headless/device-clock-sync';
import type {MicrophoneTempoTrackerSnapshot} from '../../src/analyze/headless';

function device(time: number, output = 0, sampleRate = 48000) {
  const audio = Object.assign(new EventTarget(), {
    currentTime: time, state: 'running', baseLatency: 0, outputLatency: output, sampleRate,
    close: vi.fn(), resume: vi.fn(), suspend: vi.fn(),
    getOutputTimestamp: () => ({contextTime: 0, performanceTime: 0}),
  });
  return {audio, context: audio as unknown as AudioContext};
}

function pulse(time: number, next = time + .25): MicrophoneTempoTrackerSnapshot {
  const grid = new BeatGrid({bpm: 120, beats: [time - 1.25, time - .75, time - .25], downbeats: [time - 1.25]});
  return {
    seconds: 2.5, bpm: 120, status: 'tracking', confidence: .8, nextBeat: 2.75,
    timing: {
      contextTime: time, capturedAt: time - .075, reportAgeSeconds: .015, inputLatencySeconds: .06,
      bpm: 120, driftPpm: 0, outputLatencySeconds: .125, contextGrid: grid, nextBeatTime: next,
      scheduleTime: next - .125,
    },
  };
}

describe('device clock synchronization', () => {
  it('projects the same audible deadline independently, with one device delay per output', () => {
    const ref = device(100), a = device(3, .04, 44100), b = device(75, .15, 96000);
    b.audio.getOutputTimestamp = () => ({contextTime: 74.9, performanceTime: 50});
    const sync = createDeviceClockSync(ref.context);
    const local = new TransportClock();
    local.start(1, 7);
    local.setRate(2, 1);
    sync.connect('headphones', {context: a.context, playbackClock: local, outputLatencySeconds: .025});
    sync.connect('speakers', {context: b.context});
    const source = pulse(100);
    const left = sync.project('headphones', source)!;
    const right = sync.project('speakers', source)!;
    expect(left.timing!.nextBeatTime).toBe(3.25);
    expect(left.timing!.scheduleTime).toBeCloseTo(3.225);
    expect(left.timing!.nextBeatPosition).toBeCloseTo(local.positionAt(3.225));
    expect(left.timing!.capturedAt).toBeCloseTo(2.925);
    expect(left.timing!.contextGrid?.beats).toEqual([1.75, 2.25, 2.75]);
    expect(left.timing!.playbackGrid?.downbeats?.[0]).toBeCloseTo(local.positionAt(1.725));
    expect(left.timing!.playbackGrid?.bpm).toBe(60);
    expect(right.timing!.nextBeatTime).toBe(75.25);
    expect(right.timing!.scheduleTime).toBeCloseTo(75.15);
    expect(right.timing!.nextBeatPosition).toBeUndefined();
    expect(left.seconds).toBe(source.seconds);
    expect(left.nextBeat).toBe(source.nextBeat);
    expect(source.timing!.scheduleTime).toBe(100.125);
    expect(Object.isFrozen(left.timing)).toBe(true);
    expect(Object.isFrozen(sync.estimate('speakers'))).toBe(true);
    expect(sync.estimate('headphones')?.offsetSeconds).toBe(-97);
    expect(sync.estimate('speakers')?.offsetSeconds).toBe(-25);
    sync.dispose();
  });

  it('holds two independent offsets and opposite skews through paired-clock jitter and outliers', () => {
    const origin = 350000;
    const ref = device(origin), a = device(5), b = device(25);
    const sync = createDeviceClockSync(ref.context);
    sync.connect('a', {context: a.context});
    sync.connect('b', {context: b.context});
    let worst = 0;
    for (let i = 1; i <= 7200; i++) {
      const elapsed = i * .5;
      ref.audio.currentTime = origin + elapsed;
      a.audio.currentTime = 5 + 1.0002 * elapsed + .001 * Math.sin(i * 2.5) + (i % 137 === 0 ? .09 : 0);
      b.audio.currentTime = 25 + .99985 * elapsed;
      const frame = pulse(ref.audio.currentTime);
      const ta = sync.project('a', frame)?.timing;
      const tb = sync.project('b', frame)!.timing!;
      if (i < 100) continue;
      if (i % 137 === 0) expect(ta?.scheduleTime).toBeUndefined();
      else worst = Math.max(worst, Math.abs(ta!.scheduleTime! - (5 + (elapsed + .25) * 1.0002)));
      expect(tb.scheduleTime).toBeCloseTo(25 + (elapsed + .25) * .99985, 6);
    }
    expect(worst).toBeLessThan(.002);
    expect(sync.estimate('a')!.driftPpm).toBeCloseTo(200, -1);
    expect(sync.estimate('b')!.driftPpm).toBeCloseTo(-150, 4);
    expect(sync.estimate('a')!.samples).toBeLessThan(100);
    sync.dispose();
  });

  it('keeps the reference calibration and handles disconnection inside a playback getter', () => {
    const ref = device(100);
    const sync = createDeviceClockSync(ref.context);
    sync.connect('same', {context: ref.context});
    expect(sync.project('same', pulse(100))!.timing!.scheduleTime).toBe(100.125);
    sync.connect('gone', {context: ref.context, playbackClock() {
      sync.disconnect('gone');
      return new TransportClock();
    }});
    expect(sync.project('gone', pulse(100))).toBeUndefined();
    expect(sync.estimate('gone')).toBeUndefined();
    sync.dispose();
  });

  it('reanchors a persistent jump without pulling pre-jump markers onto the new segment', () => {
    const ref = device(100), out = device(20);
    const sync = createDeviceClockSync(ref.context);
    sync.connect('out', {context: out.context});
    ref.audio.currentTime = 101;
    out.audio.currentTime = 21.12;
    expect(sync.project('out', pulse(101))).toBeUndefined();
    ref.audio.currentTime = 101.5;
    out.audio.currentTime = 21.62;
    const timing = sync.project('out', pulse(101.5))!.timing!;
    expect(timing.nextBeatTime).toBeCloseTo(21.87);
    expect(timing.contextGrid!.beats).toHaveLength(1);
    expect(timing.contextGrid!.beats[0]).toBeCloseTo(21.37);
    expect(sync.estimate('out')!.driftPpm).toBe(0);
    sync.dispose();
  });

  it('keeps historical markers fixed as delay and clock estimates change', () => {
    const ref = device(100), out = device(20, .01);
    const clock = new TransportClock();
    clock.start(10, 0);
    const sync = createDeviceClockSync(ref.context);
    sync.connect('out', {context: out.context, playbackClock: clock});
    const before = sync.project('out', pulse(100))!.timing!;
    ref.audio.currentTime += .5;
    out.audio.currentTime += .504;
    out.audio.outputLatency = .04;
    const after = sync.project('out', pulse(100.5))!.timing!;
    expect(after.contextGrid!.beats.slice(0, 2)).toEqual(before.contextGrid!.beats.slice(1));
    expect(after.playbackGrid!.beats.slice(0, 2)).toEqual(before.playbackGrid!.beats.slice(1));
    expect(after.playbackGrid!.beats[2]).toBeCloseTo(10.212);
    expect(after.scheduleTime).toBeCloseTo(20.712);
    sync.dispose();
  });

  it('is idempotent, suppresses overdue beats and maps only the running anchor of a borrowed loop', () => {
    const ref = device(10), out = device(3);
    const clock = new StretchClock(out.context, 10, new BeatGrid({bpm: 120, beats: [0, .25, 1, 1.5, 2]}));
    const anchor = {time: 0, position: 0, playing: true, rate: 1, loop: {start: 0, end: 2}};
    clock.commit(anchor);
    const sync = createDeviceClockSync(ref.context);
    sync.connect('out', {context: out.context, playbackClock: () => clock.reader, lookaheadSeconds: .05});
    const first = sync.project('out', pulse(10))!.timing!;
    expect(first.nextBeatPosition).toBe(clock.reader.positionAt(3.25));
    expect(first.playbackGrid!.beats).toEqual([1.75, 2.125, 2.625]);
    expect(sync.project('out', pulse(10))?.timing).toEqual(first);
    ref.audio.currentTime = 10.5;
    out.audio.currentTime = 3.5;
    expect(sync.project('out', pulse(10.5, 10.54))?.timing?.scheduleTime).toBeUndefined();
    clock.commit({...anchor, playing: false, time: 3.5});
    expect(sync.project('out', pulse(10.5))?.timing?.nextBeatPosition).toBeUndefined();
    clock.commit({...anchor, time: 3.6});
    expect(sync.project('out', pulse(10.5))?.timing?.nextBeatPosition).toBeUndefined();
    ref.audio.currentTime = 10.625;
    out.audio.currentTime = 3.625;
    const after = sync.project('out', pulse(10.625, 10.75))!.timing!;
    expect(after.playbackGrid).toBeUndefined();
    expect(after.nextBeatPosition).toBeCloseTo(clock.reader.positionAt(3.75));
    sync.dispose();
  });

  it('uses four timestamp exchanges separately from local sampling and rejects stale or delayed packets', () => {
    const out = device(20.05), ref = device(100);
    const sync = createDeviceClockSync();
    sync.connect('remote', {context: out.context});
    const exchange = (t: number) => ({
      referenceSent: 100 + t, deviceReceived: 20 + t * 1.00015 + .01, deviceSent: 20 + t * 1.00015 + .02,
      referenceReceived: 100 + t + .03,
    });
    const local = createDeviceClockSync(ref.context);
    local.connect('device', {context: out.context});
    expect(local.observe('device', exchange(0))).toBe(false);
    expect(sync.project('remote', pulse(100))).toBeUndefined();
    expect(sync.observe('remote', {...exchange(0), referenceReceived: 99})).toBe(false);
    expect(sync.observe('remote', {...exchange(0), deviceSent: NaN})).toBe(false);
    for (let i = 0; i < 30; i++) {
      out.audio.currentTime = 20.05 + i * 1.00015;
      expect(sync.observe('remote', exchange(i))).toBe(true);
    }
    expect(sync.observe('remote', exchange(25))).toBe(false);
    out.audio.currentTime = 50.2;
    expect(sync.observe('remote', {...exchange(30), referenceReceived: 130.22})).toBe(false);
    expect(sync.estimate('remote')!.driftPpm).toBeCloseTo(150, 4);
    const frame = sync.project('remote', pulse(130.15))!;
    expect(frame.timing!.scheduleTime).toBeCloseTo(20 + 30.4 * 1.00015, 5);
    expect(frame.timing!.bpm).toBeCloseTo(120 / 1.00015, 5);
    out.audio.dispatchEvent(new Event('sinkchange'));
    expect(sync.estimate('remote')).toBeUndefined();
    expect(sync.observe('remote', exchange(29))).toBe(false);
    out.audio.currentTime = 51.1;
    expect(sync.observe('remote', exchange(31))).toBe(true);
    expect(sync.project('remote', pulse(130.95))).toBeUndefined();
    out.audio.currentTime += 12;
    expect(sync.estimate('remote')).toBeUndefined();
    expect(sync.project('remote', pulse(142))).toBeUndefined();
    local.dispose();
    sync.dispose();
  });

  it('rejects isolated RTT spikes but keeps a locked clock through a persistent network path change', () => {
    const out = device(10);
    const sync = createDeviceClockSync();
    sync.connect('peer', {context: out.context});
    let index = 0;
    function probe(forward: number, reverse: number) {
      const elapsed = index++ * .6;
      const reference = 100 + elapsed;
      const at = (after: number) => 10 + (elapsed + after) * 1.00015;
      out.audio.currentTime = at(forward + reverse + forward);
      const accepted = sync.observe('peer', {referenceSent: reference, referenceReceived: reference + forward + reverse,
        deviceReceived: at(forward), deviceSent: at(forward)});
      if (elapsed > 30) {
        const target = sync.project('peer', pulse(reference, reference + .5))!;
        expect(target.timing?.scheduleTime).toBeCloseTo(at(.5), 4);
        expect(sync.estimate('peer')!.driftPpm).toBeCloseTo(150, 0);
      }
      return accepted;
    }
    for (let i = 0; i < 60; i++) probe(.015, .015);
    expect(probe(.1, .015)).toBe(false);
    expect(probe(.015, .015)).toBe(true);
    for (const [forward, reverse] of [[.105, .015], [.065, .015], [.015, .015], [.05, .05], [.015, .015]]) {
      for (let i = 0; i < 60; i++) {
        const accepted = probe(forward, reverse);
        if (i >= 2) expect(accepted).toBe(true);
      }
    }
    sync.dispose();
  });

  it('reanchors a real remote clock jump even when round-trip time also increases', () => {
    const sync = createDeviceClockSync(), out = device(30);
    sync.connect('peer', {context: out.context});
    const probe = (t: number, step: number, delay: number) => {
      out.audio.currentTime = 30 + t + step + 3 * delay;
      return sync.observe('peer', {
        referenceSent: 100 + t, referenceReceived: 100 + t + 2 * delay,
        deviceReceived: 30 + t + step + delay, deviceSent: 30 + t + step + delay,
      });
    };
    for (let t = 0; t < 15; t++) probe(t, 0, .015);
    for (let t = 15; t < 22; t++) probe(t, .12, .04);
    expect(sync.estimate('peer')?.offsetSeconds).toBeCloseTo(-69.88, 6);
    expect(sync.project('peer', pulse(114))).toBeUndefined();
    expect(sync.project('peer', pulse(121))?.timing?.scheduleTime).toBeCloseTo(51.37, 6);
    sync.dispose();
  });

  it('keeps phase and rate stable through two hours of unequal jitter, clock drift, and short packet bursts', () => {
    const sync = createDeviceClockSync(), out = device(50);
    sync.connect('peer', {context: out.context});
    let seed = 1234;
    const jitter = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296 - .5) * .01;
    const at = (elapsed: number) => 50 + elapsed + Math.min(elapsed, 3600) * .00016 - Math.max(0, elapsed - 3600) * .00007;
    const rates: number[] = [], errors: number[] = [];
    let previous = 0, worstStep = 0, maxGap = 0, lastAccepted = 0;
    for (let i = 0; i <= 12000; i++) {
      const elapsed = i * .6;
      const reference = 350000 + elapsed;
      const forward = .02 + jitter() + (i % 173 >= 171 ? .075 : 0), reverse = .02 + jitter();
      out.audio.currentTime = at(elapsed + forward + reverse + .02);
      if (sync.observe('peer', {referenceSent: reference, referenceReceived: reference + forward + reverse,
        deviceReceived: at(elapsed + forward), deviceSent: at(elapsed + forward)})) {
        maxGap = Math.max(maxGap, elapsed - lastAccepted);
        lastAccepted = elapsed;
      }
      const projected = sync.project('peer', pulse(reference, reference + .5))!;
      const error = projected.timing!.scheduleTime! - at(elapsed + .5);
      if (elapsed >= 60) {
        errors.push(Math.abs(error));
        rates.push(Math.abs(sync.estimate('peer')!.driftPpm - (elapsed < 3600 ? 160 : -70)));
        worstStep = Math.max(worstStep, Math.abs(error - previous));
      }
      previous = error;
    }
    const p95 = (values: number[]) => values.sort((a, b) => a - b)[Math.floor(.95 * values.length)];
    expect(p95(rates)).toBeLessThan(60);
    expect(p95(errors)).toBeLessThan(.002);
    expect(Math.max(...errors)).toBeLessThan(.006);
    expect(worstStep).toBeLessThan(.0015);
    expect(maxGap).toBeLessThan(2);
    expect(sync.estimate('peer')!.samples).toBeLessThanOrEqual(49);
    sync.dispose();
  });

  it('invalidates stale anchors and detaches listeners without changing borrowed resources', () => {
    const ref = device(100), out = device(20);
    const remove = vi.spyOn(out.audio, 'removeEventListener');
    const sync = createDeviceClockSync(ref.context);
    expect(() => sync.connect(' ', {context: out.context})).toThrow();
    expect(() => sync.connect('bad', {context: out.context, outputLatencySeconds: -1})).toThrow();
    sync.connect('output', {context: out.context});
    expect(() => sync.connect('output', {context: ref.context})).toThrow();
    out.audio.state = 'suspended';
    out.audio.dispatchEvent(new Event('statechange'));
    expect(sync.estimate('output')).toBeUndefined();
    expect(sync.project('output', pulse(100))).toBeUndefined();
    ref.audio.currentTime = 103;
    out.audio.state = 'running';
    out.audio.dispatchEvent(new Event('statechange'));
    expect(sync.project('output', pulse(103))!.timing!.scheduleTime).toBe(20.25);
    ref.audio.dispatchEvent(new Event('sinkchange'));
    expect(sync.estimate('output')).toBeUndefined();
    out.audio.currentTime += 1;
    ref.audio.currentTime += 1;
    expect(sync.project('output', pulse(104))!.timing!.scheduleTime).toBe(21.25);
    out.audio.state = 'closed';
    out.audio.dispatchEvent(new Event('statechange'));
    expect(sync.project('output', pulse(104))).toBeUndefined();
    sync.disconnect('output');
    sync.disconnect('output');
    sync.dispose();
    sync.dispose();
    expect(() => sync.connect('new', {context: ref.context})).toThrow();
    expect(remove).toHaveBeenCalledTimes(2);
    expect(out.audio.close).not.toHaveBeenCalled();
    expect(ref.audio.suspend).not.toHaveBeenCalled();
  });
});
