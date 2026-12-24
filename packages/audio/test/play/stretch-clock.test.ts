import {describe, expect, it} from 'vitest';
import {BeatGrid} from '../../src/core/time/BeatGrid';
import {
  StretchClock, stretchPosition, wrapStretchPosition, type StretchAnchor,
} from '../../src/play/core/stretch-clock';

const grid = new BeatGrid({bpm: 120, beats: [.25, .75, 1.5, 1.75, 2.25], downbeats: [.75]});
const start: StretchAnchor = {time: 3, position: 0, rate: 1, playing: true, loop: null};

function fixture(beatGrid?: BeatGrid) {
  const audio = {currentTime: 0, baseLatency: 0, outputLatency: 0,
    getOutputTimestamp: (): AudioTimestamp => ({contextTime: 0, performanceTime: 0})};
  const clock = new StretchClock(audio as AudioContext, 8, beatGrid);
  return {audio, clock};
}

describe('live stretch timing', () => {
  it.each([2, 3, 5, 7, 12])('counts bars of %i beats across loop boundaries', (meter) => {
    const beats = Array.from({length: 2 * meter + 1}, (_, i) => i / 4);
    const {clock} = fixture(new BeatGrid({beats, bpm: 240, downbeats: [0, meter / 4, meter / 2]}));
    clock.commit({...start, loop: {start: 0, end: meter / 4}});
    for (let bar = 1; bar <= 4; bar++) {
      const t = start.time + bar * meter / 4;
      expect(clock.tempoClock!.positionAt(t - .25)).toMatchObject({bar: bar - 1, beatInBar: meter - 1});
      expect(clock.tempoClock!.positionAt(t)).toMatchObject({bar, beatInBar: 0});
    }
  });

  it('keeps the four-beat default when no constant supported meter can be inferred', () => {
    const beats = Array.from({length: 70}, (_, i) => i);
    for (const downbeats of [undefined, [], [1], [0, 3, 7], [0, 65]]) {
      const {clock} = fixture(new BeatGrid({beats, bpm: 60, downbeats}));
      expect(clock.tempoClock!.grid.beatsPerBar).toBe(4);
    }
  });

  it('holds the scheduled position, freezes on pause and clamps only the displayed position', () => {
    const {audio, clock} = fixture();
    const reader = clock.reader;
    expect(clock.tempoClock).toBeUndefined();
    clock.commit({...start, position: 2, rate: 1.5});
    expect(reader.positionAt(1)).toBe(2);
    expect(reader.timeAt(2)).toBe(3);
    expect(() => reader.timeAt(1)).toThrow(RangeError);
    audio.currentTime = 9;
    expect(reader.positionAt(9)).toBe(11);
    expect(clock.currentTime).toBe(8);
    clock.commit({...start, time: 9, position: 4, playing: false});
    expect(reader.paused).toBe(true);
    expect(reader.positionAt(99)).toBe(4);
    expect(() => reader.timeAt(4)).toThrow(RangeError);
  });

  it('maps actual markers, including a pickup and fractional loop boundaries on each pass', () => {
    const {clock} = fixture(grid);
    const loop = {start: .5, end: 1.625}; // source beats 0.5 to 2.5, lasting 1 s on the output clock
    const anchor = {...start, loop};
    const tempo = clock.tempoClock!;
    clock.commit(anchor);
    const pass = loop.end - loop.start;
    for (const [t, raw, folded] of [
      [2, 0, 0], [3.25, .25, .25], [3.75, .75, .75], [4.25, 1.5, 1.5],
      [4.5, 1.625, .5], [4.75, .75 + pass, .75], [5.25, 1.5 + pass, 1.5],
      [1004.75, .75 + 1001 * pass, .75],
    ]) {
      expect(stretchPosition(anchor, t, grid)).toBeCloseTo(raw, 9);
      expect(clock.reader.positionAt(t)).toBeCloseTo(raw, 9);
      expect(wrapStretchPosition(raw, loop)).toBeCloseTo(folded, 9);
      expect(clock.reader.timeAt(raw)).toBeCloseTo(Math.max(3, t), 9);
    }
    expect(tempo.beatAt(3.75)).toBe(0);
    expect(tempo.timeAtBeat(3)).toBe(5.25);
    clock.commit({...anchor, time: 5.25, position: 1.5 + pass, rate: 2});
    expect(clock.reader.positionAt(5.5)).toBe(.75 + 2 * pass);
    expect(tempo.effectiveBpm).toBe(240);
    expect(tempo.nextGridTime(5.25)).toBe(5.5);
    expect(tempo.beatAt(5.5)).toBe(4);
  });

  it('wraps at the intended sample when a short loop starts late in the context', () => {
    const loop = {start: .2, end: .3};
    const anchor = {...start, time: 128, position: .2, loop};
    const single = new BeatGrid({beats: [.17], bpm: 126});
    for (const map of [undefined, single]) {
      const at = (t: number) => wrapStretchPosition(stretchPosition(anchor, t, map), loop);
      expect(at(128.1 - 1 / 48000)).toBeCloseTo(.3 - 1 / 48000, 10);
      expect(at(128.1)).toBeCloseTo(.2, 10);
    }
  });

  it('uses the audible anchor across rapid rate changes, a seek and a pause', () => {
    const {audio, clock} = fixture();
    let audible = 0;
    audio.baseLatency = .01;
    audio.outputLatency = .02;
    audio.getOutputTimestamp = () => ({contextTime: audible});
    clock.commit({...start, time: 0});
    audio.currentTime = 1;
    clock.commit({...start, time: 1, position: 1, rate: 2});
    audio.currentTime = 1.02;
    clock.commit({...start, time: 1.02, position: 6});
    audio.currentTime = 1.04;
    clock.commit({...start, time: 1.04, position: 6.02, playing: false});
    audible = .98;
    expect(clock.currentTime).toBe(6.02);
    expect(clock.latencySeconds).toBeCloseTo(.06);
    expect(clock.audibleSeconds).toBeCloseTo(.98);
    audible = 1.01;
    expect(clock.audibleSeconds).toBeCloseTo(1.02);
    audible = 1.03;
    expect(clock.audibleSeconds).toBeCloseTo(6.01);
    // The pause is heard when the output has come to it, and the position stands from there.
    audio.currentTime = 1.07;
    audible = 1.04;
    expect(clock.audibleSeconds).toBeCloseTo(6.02);
    audio.currentTime = 1.2;
    audible = 1.17;
    expect(clock.audibleSeconds).toBeCloseTo(6.02);
  });

  it('projects device latency through the beat map before wrapping and ignores unusable timestamps', () => {
    const {audio, clock} = fixture(grid);
    audio.baseLatency = .02;
    audio.outputLatency = .03;
    clock.commit({...start, loop: {start: .5, end: 1.625}});
    audio.currentTime = 4.52;
    expect(clock.currentTime).toBeCloseTo(.52);
    expect(clock.latencySeconds).toBeCloseTo(.05);
    // At t=4.47 the last interval advances by 0.25 source seconds per beat.
    expect(clock.audibleSeconds).toBeCloseTo(1.61);
    audio.getOutputTimestamp = () => ({contextTime: 9});
    expect(clock.audibleSeconds).toBeCloseTo(1.61);
    audio.getOutputTimestamp = () => { throw new Error('unavailable'); };
    audio.outputLatency = NaN;
    expect(clock.latencySeconds).toBeCloseTo(.02);
  });
});
