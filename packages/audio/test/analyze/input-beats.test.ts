import {describe, expect, it} from 'vitest';
import {StreamingBeats} from '../../src/analyze/core/streaming-beats';
import {InputBeats} from '../../src/analyze/headless/input-beats';

describe('the beats of an input whose clock has stood still', () => {
  it('goes by the time at which the third beat after the last one heard was played', () => {
    // Half a second apart, with the small liberties of a player. The pause swallows the two beats before the last of these.
    const played = [.5, 1.007, 1.503, 2.005, 2.499, 2.999, 3.495, 3.993, 4.493, 5.008, 5.507, 5.994, 6.498, 6.998, 7.499, 8.007, 8.497, 9.995];
    const beats = new InputBeats(new StreamingBeats(0, Infinity, 128)), from = 8.65, pause = 1.05;
    const hear = (time: number) => { beats.accept({time, strength: 1, bass: .3, broadband: false}); };
    beats.sync(0);
    played.slice(0, -1).forEach(hear);
    beats.suspend(from);
    beats.resume(true, pause, 6, from);
    beats.sync(pause);
    hear(played.at(-1)! - pause);
    const {bpm, nextBeat, grid} = beats.read(9.05);
    expect(grid!.beats.at(-1)! + pause).toBeCloseTo(9.995, 9);
    expect(Math.abs(bpm - 120)).toBeLessThan(1);
    expect(Math.abs(nextBeat! + pause - 10.5)).toBeLessThan(.02);
  });

  it('waits for the third beat after the last one heard although it comes a little late', () => {
    const beats = new InputBeats(new StreamingBeats(0, Infinity, 128)), from = 6.25, pause = 1.6;
    const hear = (time: number) => { beats.accept({time, strength: 1, bass: .3, broadband: false, aboveFloor: 20}); };
    beats.sync(0);
    for (let i = 0; i < 8; i++) hear(.5 + .8 * i);
    beats.suspend(from);
    beats.resume(true, pause, 6, from);
    beats.sync(pause);
    // Due at 8.5. The follower alone gives a pulse up after three periods.
    hear(8.52 - pause);
    const {status, bpm, nextBeat} = beats.read(7.04);
    expect(status).toBe('tracking');
    expect(Math.abs(bpm - 75)).toBeLessThan(1);
    expect(Math.abs(nextBeat! + pause - 9.3)).toBeLessThan(.03);
  });
});
