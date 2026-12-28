import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {Duration, PartId, Pitch, Rational, ScoreBuilder, VoiceId} from '../../src/core';
import {InteractivePlayer, type HeadlessSynth} from '../../src/play/headless';

function fixture(options: {lookaheadSeconds?: number; synth?: Partial<HeadlessSynth>} = {}) {
  let time = 0;
  let state: AudioContextState = 'running';
  const context = {
    get currentTime() { return time; }, get state() { return state; },
    destination: {},
    createGain: () => ({context, gain: {value: 1}, connect() {}, disconnect() {}}),
  };
  let nextHandle = 0;
  const release = vi.fn();
  const synth: HeadlessSynth = {connect() {}, noteOn: () => ++nextHandle, noteOffById: release, ...options.synth};
  const player = new InteractivePlayer({audioContext: context as unknown as AudioContext, lookaheadSeconds: options.lookaheadSeconds ?? 0});
  player.addVoice('lead', synth);
  return {player, release, at(seconds: number) { time = seconds; }, suspend() { state = 'suspended'; }, resume() { state = 'running'; }};
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('interactive releases follow their note and audio clock', () => {
  it('does not consume a logical gate while the AudioContext is suspended', () => {
    const f = fixture();
    const off = vi.fn();
    f.player.on('noteOff', off);
    f.player.noteOn('lead', 60, 100, 1);
    f.at(0.25);
    f.suspend();
    vi.advanceTimersByTime(2000);
    expect(f.release).not.toHaveBeenCalled();
    expect(off).not.toHaveBeenCalled();
    f.resume();
    f.at(1);
    vi.advanceTimersByTime(50);
    expect(f.release).toHaveBeenCalledExactlyOnceWith(1, 1);
    expect(off).toHaveBeenCalledExactlyOnceWith({voice: 'lead', midi: 60, time: 1});
    f.player.dispose();
  });

  it('preserves the automatic release of a new note started inside allNotesOff feedback', () => {
    const f = fixture();
    f.player.noteOn('lead', 60, 100, 10);
    f.player.on('noteOff', ({midi}) => { if (midi === 60) f.player.noteOn('lead', 64, 100, 1); });
    f.player.allNotesOff();
    expect(f.release).toHaveBeenCalledExactlyOnceWith(1, 0);
    f.at(1);
    vi.advanceTimersByTime(1000);
    expect(f.release.mock.calls).toEqual([[1, 0], [2, 1]]);
    f.player.dispose();
  });

  it('does not recursively release the same occurrence from a backend callback', () => {
    const f = fixture();
    f.player.noteOn('lead', 60, 100, 1);
    f.player.noteOn('lead', 64, 100, 1);
    f.release.mockImplementation(() => { f.player.allNotesOff(); });
    f.player.allNotesOff();
    expect(f.release.mock.calls).toEqual([[1, 0], [2, 0]]);
    f.player.allNotesOff();
    expect(f.release).toHaveBeenCalledTimes(2);
    f.player.dispose();
  });
});

describe('a recording of an InteractivePlayer', () => {
  /** MIDI note, onset and length of each note, in milliseconds. */
  const take = (player: InteractivePlayer) => player.stopRecording().notes.map(({pitch, performed}) =>
    [pitch.midi, Math.round(performed!.onsetSec * 1000), Math.round(performed!.durationSec * 1000)]);

  it('has each note as long as it was played, in the order of the attacks', () => {
    const f = fixture();
    f.player.record();
    f.player.play([{midi: 72, timeOffsetSeconds: 0.2, durationSeconds: 0.1}, {midi: 60, durationSeconds: 10}, {midi: 64, durationSeconds: 0.25}]);
    f.at(0.5); vi.advanceTimersByTime(500);
    f.player.noteOff('lead', 60);
    f.at(1); f.player.noteOn('lead', 67, 100, 10);
    // Still held at the end of the take.
    f.at(1.75);
    expect(take(f.player)).toEqual([[60, 0, 500], [64, 0, 250], [72, 200, 100], [67, 1000, 750]]);
    f.player.dispose();
  });

  it('has a chord of advanceHold() until it is let go, or until the take ends', () => {
    const f = fixture(), builder = new ScoreBuilder(), part = builder.addPart({id: PartId('p'), name: 'Part'});
    builder.addTempo({atQuarters: Rational.ZERO, bpm: 120});
    for (const [index, midi] of [60, 62, 64].entries()) builder.addNote(part, {id: builder.newNoteId(), voice: VoiceId('v'), pitch: Pitch.fromMidi(midi), onsetQuarters: new Rational(index), duration: Duration.quarter()});
    f.player.addSource('piece', builder.build());
    f.player.record();
    f.player.advanceHold();
    f.at(0.4); f.player.allNotesOff(); f.player.advanceHold();
    f.at(1);
    const score = f.player.stopRecording();
    expect(score.notes.map(note => [note.pitch.midi, note.performed!.onsetSec, note.performed!.durationSec])).toEqual([[60, 0, 0.4], [62, 0.4, 0.6]]);
    expect(score.measures).toHaveLength(1);
    f.player.dispose();
  });

  it('has no note that was taken back before it sounded, and one that a listener let go at once', () => {
    const f = fixture({lookaheadSeconds: 0.03, synth: {supportsScheduledCancellation: true, cancelScheduledNote: vi.fn()}});
    f.player.record();
    f.player.noteOn('lead', 60); f.player.noteOff('lead', 60);
    f.at(0.1); f.player.noteOn('lead', 62, 100, 0.2);
    f.player.on('noteOn', ({midi}) => { f.at(0.25); f.player.noteOff('lead', midi); });
    f.player.noteOn('lead', 64, 100, 0.2);
    expect(take(f.player)).toEqual([[62, 0, 120], [64, 0, 120]]);
    f.player.dispose();
  });

  it('takes any velocity that was played as one of MIDI, and is still there after a conversion that failed', () => {
    const f = fixture();
    f.player.record();
    for (const velocity of [0, 63.5, 200]) f.player.noteOn('lead', 60, velocity, 0.1);
    f.at(0.2);
    expect(() => f.player.stopRecording({bpm: 0})).toThrow(RangeError);
    expect(f.player.isRecording).toBe(true);
    expect(f.player.stopRecording().notes.map(note => note.performed!.velocity)).toEqual([1, 64, 127]);
    expect(f.player.isRecording).toBe(false);
    f.player.dispose();
  });
});
