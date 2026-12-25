// A region of a score played on a synth (DEC-145): its notes sound at the
// velocity of the score, end at their length or at the region's end, and are
// all let go when it is stopped, whatever the synth can do ahead of time.
import {describe, expect, it, vi} from 'vitest';
import {Duration, NoteId, PartId, Pitch, Rational, ScoreBuilder, VoiceId} from '../../src/core';
import type {HeadlessSynth} from '../../src/play/headless/audio-contracts';
import {playScoreRegion} from '../../src/play/headless/regions';

/** Two quarters at 120, C4 then D4, at the default velocity of 80. */
function score() {
  const part = PartId('p'), builder = new ScoreBuilder();
  builder.addPart({id: part, name: 'Piano'});
  for (const [index, midi] of [60, 62].entries()) {
    builder.addNote(part, {id: NoteId(`n${index}`), pitch: Pitch.fromMidi(midi), onsetQuarters: new Rational(index), duration: Duration.quarter(), voice: VoiceId('v')});
  }
  return builder.build();
}
const whole = {when: 1, from: 0, offset: 0, duration: 1, gain: 1};

describe('a region of a score', () => {
  it('plays at the velocity of the score, times the gain of the region', () => {
    const noteOn = vi.fn((_midi: number, _velocity: number, _time: number, _duration: number) => ({})), synth = {noteOn, supportsScheduledDuration: true} as unknown as HeadlessSynth;
    playScoreRegion(synth, score(), whole);
    playScoreRegion(synth, score(), {...whole, gain: 0.5});
    playScoreRegion(synth, score(), {...whole, gain: 4});
    expect(noteOn.mock.calls.map(call => call[1])).toEqual([80, 80, 40, 40, 127, 127]);
    expect(noteOn.mock.calls.slice(0, 2).map(([midi, , time, duration]) => [midi, time, duration])).toEqual([[60, 1, 0.5], [62, 1.5, 0.5]]);
  });

  it('ends its notes on a synth that does not end them by their length', () => {
    const calls: string[] = [], synth = {
      noteOn: (midi: number, _velocity: number, time: number) => { calls.push(`+${midi}@${time}`); },
      noteOff: (midi: number, time: number) => { calls.push(`-${midi}@${time}`); },
    } as unknown as HeadlessSynth;
    const stop = playScoreRegion(synth, score(), {...whole, duration: 0.75});
    // The second note is cut at the end of the region.
    expect(calls).toEqual(['+60@1', '-60@1.5', '+62@1.5', '-62@1.75']);
    calls.length = 0;
    stop();
    expect(calls).toEqual(['-60@0', '-60@1', '-62@0', '-62@1.5']);
    stop();
    expect(calls).toHaveLength(4);
  });

  it('is stopped by handle, and withdraws what is to come where the synth can', () => {
    const calls: string[] = [], base = {
      noteOn: (midi: number) => midi, supportsScheduledDuration: true,
      noteOffById: (handle: unknown, time: number) => { calls.push(`off ${String(handle)}@${time}`); },
      cancelScheduledNote: (handle: unknown, time: number) => { calls.push(`cancel ${String(handle)}@${time}`); },
    };
    playScoreRegion({...base, supportsScheduledCancellation: true} as unknown as HeadlessSynth, score(), whole)();
    playScoreRegion(base as unknown as HeadlessSynth, score(), whole)();
    expect(calls).toEqual(['cancel 60@0', 'cancel 62@0', 'off 60@0', 'off 62@0']);
  });
});
