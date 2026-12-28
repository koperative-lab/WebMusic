import {describe, expect, it} from 'vitest';
import {playBufferRegion, type BufferRegionPlay} from '../../src/play/headless/regions';
import {FakeAudioContext, type FakeAudioNode} from '../../../../test/web-audio';

const BUFFER_SECONDS = 60;

/** Plays a region, and reads the level its automation gives at a clock time. */
function play(region: Partial<BufferRegionPlay>) {
  const context = new FakeAudioContext();
  playBufferRegion(context.native, context.destination as unknown as AudioNode, {duration: BUFFER_SECONDS} as AudioBuffer,
    {when: 0, from: 0, duration: 10, offset: 0, gain: 1, fadeIn: 0, fadeOut: 0, ...region});
  const [source, {gain}] = context.nodes as [FakeAudioNode, FakeAudioNode];
  const events = [gain.setValueAtTime, gain.linearRampToValueAtTime].flatMap(({mock}, ramp) => mock.calls.map((call, index) => {
    const [value, time] = call as unknown as [number, number];
    return {value, time, ramp: ramp === 1, order: mock.invocationCallOrder[index]!};
  })).sort((a, b) => a.time - b.time || a.order - b.order);
  const level = (time: number) => {
    const next = events.findIndex((event) => event.time > time), before = events[(next < 0 ? events.length : next) - 1]!, after = events[next];
    return after?.ramp ? before.value + (after.value - before.value) * (time - before.time) / (after.time - before.time) : before.value;
  };
  const [when, start, seconds] = source.start.mock.calls[0] as [number, number, number];
  return {level, when, start, seconds};
}

describe('playBufferRegion', () => {
  it('starts where the fade-out had got to when it is joined inside it', () => {
    const joined = play({fadeOut: 4, from: 8});
    expect([joined.level(0), joined.level(1), joined.level(2)]).toEqual([0.5, 0.25, 0]);
    expect(play({fadeOut: 4, from: 9, gain: 0.8, when: 5}).level(5)).toBeCloseTo(0.2);
  });

  it('takes the lower of two fades that overlap, without a jump', () => {
    const {level} = play({fadeIn: 8, fadeOut: 8});
    expect([0, 2, 4, 5, 6, 8, 10].map(level)).toEqual([0, 0.25, 0.5, 0.625, 0.5, 0.25, 0]);
  });

  it('gives a region joined part-way the level it has there when it plays from its start', () => {
    for (const fades of [{}, {fadeIn: 3}, {fadeOut: 4}, {fadeIn: 3, fadeOut: 4}, {fadeIn: 6, fadeOut: 4}, {fadeIn: 8, fadeOut: 8}, {fadeIn: 2, fadeOut: 9}, {fadeIn: 20}, {fadeOut: 20}]) {
      // The recording ends before the region with the later offset, which then fades out where it ends.
      for (const [offset, end] of [[0, 10], [BUFFER_SECONDS - 7, 7]] as const) {
        const whole = play({...fades, offset, gain: 2});
        expect(whole.seconds).toBe(end);
        for (const rate of [0.5, 1, 2]) {
          for (let from = 0; from < end; from += 0.5) {
            const joined = play({...fades, offset, from, rate, gain: 2, when: 100});
            expect([joined.when, joined.start, joined.seconds]).toEqual([100, offset + from, end - from]);
            for (let place = from; place < end; place += 0.25) expect(joined.level(100 + (place - from) / rate)).toBeCloseTo(whole.level(place), 9);
            if ('fadeOut' in fades) expect(joined.level(100 + (end - from) / rate)).toBe(0);
          }
        }
      }
    }
  });
});
