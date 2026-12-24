import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {Duration, MeasureId, PartId, Pitch, Rational, ScoreBuilder, VoiceId} from '../../src/core';
import {Rack, RackTransportController, ScorePlayer, type HeadlessSynth} from '../../src/play/headless';

/** Quarter notes at 120 BPM: two to a second, the first one C4 or `from`. */
function score(notes: number, from = 60) {
  const builder = new ScoreBuilder(), part = builder.addPart({id: PartId('p'), name: 'Part'});
  builder.addTempo({atQuarters: Rational.ZERO, bpm: 120});
  builder.addMeasure({id: MeasureId('m'), number: 1, onsetQuarters: Rational.ZERO, durationQuarters: new Rational(notes), timeSignature: {numerator: notes, denominator: 4}});
  for (let index = 0; index < notes; index++) {
    builder.addNote(part, {id: builder.newNoteId(), voice: VoiceId('v'), pitch: Pitch.fromMidi(from + index), onsetQuarters: new Rational(index), duration: Duration.quarter()});
  }
  return builder.build();
}

/** A context whose time runs with the page's clock, and synths that write down each note and when it was to sound. */
function stage() {
  let now = 0;
  const parameter = () => ({value: 1, setValueAtTime: vi.fn(), cancelScheduledValues: vi.fn()});
  const node = () => ({context, gain: parameter(), pan: parameter(), connect: vi.fn(), disconnect: vi.fn()});
  const context = {state: 'running', sampleRate: 48000, resume: vi.fn(async () => {}), createGain: node, createStereoPanner: node} as unknown as AudioContext;
  Object.defineProperties(context, {currentTime: {get: () => now}, destination: {value: node()}});
  const heard: [midi: number, at: number][] = [];
  const synth = (): HeadlessSynth => ({connect: () => () => {}, noteOff: () => {}, noteOn: (midi, _velocity, at) => { heard.push([midi, Math.round((at ?? now) * 100) / 100]); return midi; }});
  const run = async (seconds: number) => {
    for (const until = now + seconds; now < until - 1e-9;) { now = Math.min(until, now + 0.01); await vi.advanceTimersByTimeAsync(10); }
  };
  /** The notes since the last look, by name alone. */
  const notes = () => heard.splice(0).map(([midi]) => midi);
  return {context, heard, notes, synth, run, time: () => now};
}

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe('a ScorePlayer at the end of its piece', () => {
  function make(notes = 4) {
    const made = stage(), player = new ScorePlayer(score(notes), {audioContext: made.context, synth: made.synth()}), end = vi.fn();
    player.on('end', end);
    return {...made, player, end};
  }

  it.each([1, 1.3])('begins anew at Play where it was left there, at rate %s', async (rate) => {
    const f = make();
    f.player.setRate(rate);
    await f.player.play(); await f.run(0.3);
    f.player.pause();
    await f.player.seek(f.player.durationSeconds);
    f.notes();
    await f.player.play(); await f.run(3);
    expect([f.notes(), f.end.mock.calls.length, f.player.isPlaying()]).toEqual([[60, 61, 62, 63], 1, false]);
  });

  it('begins there at the time that was asked for, also when it has never played', async () => {
    const f = make();
    await f.player.seekFraction(1);
    await f.player.play(0.5); await f.run(1.2);
    expect(f.heard).toEqual([[60, 0.5], [61, 1]]);
  });

  it('is over where a seek takes it there while it plays, and says so once', async () => {
    const f = make();
    await f.player.seek(f.player.durationSeconds);
    await f.player.play(); await f.run(0.3);
    expect(f.notes()).toEqual([60]);
    await f.player.seek(f.player.durationSeconds); await f.run(0.3);
    expect([f.notes(), f.end.mock.calls.length, f.player.isPlaying()]).toEqual([[], 1, false]);
    await f.player.play(); await f.run(0.3);
    expect([f.notes(), f.end.mock.calls.length]).toEqual([[60], 1]);
  });
});

describe('a Rack with a short and a long part', () => {
  /** One second from C4 on beside three seconds from C5 on. */
  async function make() {
    const made = stage(), rack = new Rack({audioContext: made.context}), told: string[] = [];
    rack.add({id: 'short', score: score(2), sound: made.synth()}); rack.add({id: 'long', score: score(6, 72), sound: made.synth()});
    rack.on('memberEnd', ({id}) => { told.push(id); }); rack.on('end', () => { told.push('over'); });
    await rack.preload();
    return {...made, rack, told, transport: new RackTransportController(rack, {requestFrame: () => 0, cancelFrame: () => {}})};
  }

  it('leaves the one that has ended silent when the others are resumed, and begins with both once all are over', async () => {
    const f = await make();
    await f.rack.play(); await f.run(1.6);
    expect([f.notes(), f.told]).toEqual([[60, 72, 61, 73, 74, 75], ['short']]);
    f.rack.pause(); await f.rack.play(); await f.run(0.6);
    expect(f.notes()).toEqual([75, 76]);
    // Play once more changes nothing for a member that is over.
    await f.rack.play(); await f.run(1.2);
    expect([f.notes(), f.told]).toEqual([[77], ['short', 'long', 'over']]);
    await f.rack.play(); await f.run(0.3);
    expect(f.notes()).toEqual([60, 72]);
    f.rack.dispose();
  });

  it('takes that one along again from a place before its end, and tells of one that a seek leaves behind its end', async () => {
    const f = await make();
    await f.transport.play(); await f.run(1.6);
    f.transport.pause(); f.transport.seek(0.5); f.notes();
    await f.transport.play(); await f.run(0.3);
    expect(f.notes()).toEqual([61, 73]);
    f.transport.pause(); f.transport.seek(2);
    f.told.length = 0;
    await f.transport.play(); await f.run(0.3);
    expect([f.notes(), f.told]).toEqual([[76], ['short']]);
    f.rack.dispose();
  });

  it('begins with both when it was left at the end of the longest', async () => {
    const f = await make();
    await f.transport.play(); await f.run(0.3);
    f.transport.pause(); f.transport.seekFraction(1); f.notes();
    await f.transport.play(); await f.run(0.3);
    expect([f.notes(), f.told, f.transport.playing]).toEqual([[60, 72], [], true]);
    f.rack.dispose();
  });

  it.each(['Rack', 'RackTransportController'] as const)('lets the one that has ended sound again where a seek takes both back while they play, by %s', async (by) => {
    const f = await make();
    await f.transport.play(); await f.run(1.6); f.notes();
    (by === 'Rack' ? f.rack : f.transport).seek(0.2); await f.run(0.6);
    expect([f.notes().sort(), f.told]).toEqual([[60, 61, 72, 73], ['short']]);
    await f.run(2.4);
    expect(f.told).toEqual(['short', 'short', 'long', 'over']);
    f.rack.dispose();
  });
});
