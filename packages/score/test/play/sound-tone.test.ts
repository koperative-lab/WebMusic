// @vitest-environment node
// Sound.tone (DEC-233) with the instruments of Tone.js itself, over a stand-in
// Web Audio graph. Tone.js looks for the browser's classes on `window` as it is
// imported, and makes no context of its own there while `self` is missing.
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {ModuleAudioEnvironment, ModuleContext, NoteOutputPort, type NoteEvent} from '@webmusic/kernel/module';
import {Duration, MeasureId, PartId, Pitch, Rational, ScoreBuilder, VoiceId} from '../../src/core';
import {playScoreRegion} from '../../src/play/headless/regions';
import {ScorePlayer} from '../../src/play/headless/score-player';
import {LiveNotes} from '../../src/play/headless/internal/live-notes';
import {renderScoreToBuffer} from '../../src/play/headless/render';
import {Sound} from '../../src/play/headless/sound';
import {SoundModule} from '../../src/play/headless/sound-module';
import {FakeAudioContext, FakeAudioNode, FakeAudioParam, fakeAudioBuffer} from '../../../../test/web-audio';

/** What Tone.js reads of a node beyond what the shared stand-in has. */
const complete = <T extends object>(node: T): T => Object.assign(node, {
  numberOfInputs: 1, numberOfOutputs: 1, channelCount: 2, channelCountMode: 'max', channelInterpretation: 'speakers', maxChannelCount: 2,
  addEventListener: () => {}, removeEventListener: () => {},
});

/** Whether the params of new nodes can hold a value, which Firefox's cannot. */
let holds = true;

class ToneAudioContext extends FakeAudioContext {
  /** A worklet that never arrives: a PluckSynth takes its calls all the same. */
  readonly audioWorklet = {addModule: () => new Promise<void>(() => {})};
  readonly listener = Object.fromEntries(['positionX', 'positionY', 'positionZ', 'forwardX', 'forwardY', 'forwardZ', 'upX', 'upY', 'upZ']
    .map(name => [name, new FakeAudioParam()]));
  constructor() {
    super();
    complete(this.destination);
    const make = () => {
      const node = complete(new FakeAudioNode(this));
      if (!holds) for (const param of Object.values(node)) if (param instanceof FakeAudioParam) delete (param as {cancelAndHoldAtTime?: unknown}).cancelAndHoldAtTime;
      return node;
    };
    for (const kind of ['Gain', 'Analyser', 'ConstantSource', 'Oscillator', 'BiquadFilter', 'Delay', 'Convolver', 'WaveShaper', 'StereoPanner',
      'DynamicsCompressor', 'BufferSource', 'ChannelMerger', 'ChannelSplitter', 'Panner', 'IIRFilter']) Object.assign(this, {[`create${kind}`]: make});
  }
}
class ToneOfflineContext extends ToneAudioContext { readonly length = 48_000; startRendering() {} }
vi.stubGlobal('window', {
  AudioContext: ToneAudioContext, BaseAudioContext: ToneAudioContext, OfflineAudioContext: ToneOfflineContext, AudioNode: FakeAudioNode,
  AudioParam: FakeAudioParam, AudioBuffer: class {},
});
const Tone = await import('tone');
type ToneContext = InstanceType<typeof Tone.Context>;

const MONOPHONIC = ['Synth', 'AMSynth', 'FMSynth', 'MonoSynth', 'DuoSynth', 'MembraneSynth', 'MetalSynth', 'PluckSynth'] as const;

let audio: ToneAudioContext, context: ToneContext;
beforeEach(() => {
  vi.useFakeTimers();
  audio = new ToneAudioContext();
  context = new Tone.Context({context: audio.native, clockSource: 'timeout'});
  Tone.setContext(context);
});
afterEach(() => { context.dispose(); vi.useRealTimers(); });

/** Lets time pass, the audio's and the page's together. */
const until = (seconds: number) => {
  while (audio.currentTime < seconds - 1e-9) {
    audio.currentTime = Math.min(seconds, Math.round((audio.currentTime + 0.01) * 1e6) / 1e6);
    vi.advanceTimersByTime(10);
  }
};
interface Triggers { triggerAttack(...values: never[]): unknown; triggerRelease(...values: never[]): unknown }
/** What the instrument is given: `+pitch@time` and `-pitch@time`, or `-@time` where a release names no pitch. */
function listen(instrument: Triggers): string[] {
  const calls: string[] = [];
  const pitch = (frequency: number) => Number((69 + 12 * Math.log2(frequency / 440)).toFixed(2));
  const at = (time: number) => Number(time.toFixed(4));
  const attack = instrument.triggerAttack.bind(instrument) as (...values: unknown[]) => unknown;
  const release = instrument.triggerRelease.bind(instrument) as (...values: unknown[]) => unknown;
  Object.assign(instrument, {
    triggerAttack: (frequency: number, time: number, velocity: number) => { calls.push(`+${pitch(frequency)}@${at(time)}`); return attack(frequency, time, velocity); },
    triggerRelease: (...values: number[]) => {
      calls.push(values.length > 1 ? `-${pitch(values[0]!)}@${at(values[1]!)}` : `-@${at(values[0]!)}`);
      return release(...values);
    },
  });
  return calls;
}
const mono = () => {
  const synth = new Tone.Synth({context}), sound = Sound.tone(synth, {kind: 'monophonic'}), calls = listen(synth);
  const disconnect = sound.connect(audio.createGain() as unknown as AudioNode);
  return {synth, sound, calls, disconnect, level: () => synth.getLevelAtTime(audio.currentTime)};
};
const poly = () => {
  const synth = new Tone.PolySynth({context}), sound = Sound.tone(synth, {kind: 'polyphonic'}), calls = listen(synth);
  const voices = () => (synth as unknown as {_activeVoices: {released: boolean}[]})._activeVoices.filter(voice => !voice.released).length;
  const disconnect = sound.connect(audio.createGain() as unknown as AudioNode);
  return {synth, sound, calls, disconnect, voices};
};
const buffer = () => new Tone.ToneAudioBuffer().set(fakeAudioBuffer(1, 480_000, 48_000) as unknown as AudioBuffer);
const sampler = () => {
  const instrument = new Tone.Sampler({context, urls: {C4: buffer()}}), sound = Sound.tone(instrument, {kind: 'sampler'}), calls = listen(instrument);
  const sources = (key = 60) => (instrument as unknown as {_activeSources: Map<number, unknown[]>})._activeSources.get(key)?.length ?? 0;
  const disconnect = sound.connect(audio.createGain() as unknown as AudioNode);
  return {instrument, sound, calls, disconnect, sources};
};
/** Two voices on one C4 at 120 beats a minute, a quarter and a half long, and a D4 after them. */
const unison = () => {
  const builder = new ScoreBuilder(), part = builder.addPart({id: PartId('p'), name: 'Part'});
  builder.addTempo({atQuarters: Rational.ZERO, bpm: 120});
  builder.addMeasure({id: MeasureId('m'), number: 1, onsetQuarters: Rational.ZERO, durationQuarters: new Rational(4), timeSignature: {numerator: 4, denominator: 4}});
  for (const [voice, midi, onset, length] of [['a', 60, 0, 1], ['b', 60, 0, 2], ['a', 62, 2, 1]] as const) {
    builder.addNote(part, {id: builder.newNoteId(), voice: VoiceId(voice), pitch: Pitch.fromMidi(midi), onsetQuarters: new Rational(onset),
      duration: length === 1 ? Duration.quarter() : Duration.half()});
  }
  return builder.build();
};
const out = () => audio.createGain() as unknown as AudioNode;

describe('a monophonic instrument of Tone.js', () => {
  it.each(MONOPHONIC)('lets a note of a %s go by its time, where Sound.from hands it a name', name => {
    const synth = new Tone[name]({context} as never) as InstanceType<typeof Tone.Synth>, calls = listen(synth);
    const sound = Sound.tone(synth, {kind: 'monophonic'});
    sound.connect(out());
    const note = sound.noteOn(60, 127, 0, 1);
    until(1);
    sound.noteOffById(note, 1);
    expect(calls).toEqual(['+60@0', '-@1']);

    const named = Sound.from(new Tone[name]({context} as never) as never);
    named.connect(out());
    named.noteOn(60, 127, 1, 1);
    expect(() => named.noteOff(60, 2)).toThrow();
  });

  it.each(MONOPHONIC)('takes chords, repeated keys and late keys on a %s without an error', name => {
    const synth = new Tone[name]({context} as never) as InstanceType<typeof Tone.Synth>, calls = listen(synth);
    const sound = Sound.tone(synth, {kind: 'monophonic'});
    sound.connect(out());
    const chord = [60, 64, 67].map(midi => sound.noteOn(midi, 100, 0.1, 1));
    until(0.2);
    expect(calls.splice(0)).toEqual(['+60@0.1']);
    // Struck, let go and struck again at one moment.
    for (const note of chord) sound.noteOffById(note, 0.2);
    sound.noteOffById(sound.noteOn(62, 100, 0.2, 1), 0.2);
    sound.noteOn(62, 100, 0.2, 1);
    until(0.96);
    // A key pressed as a note for a moment later has already been given.
    sound.noteOn(65, 100, 1, 1);
    sound.noteOn(72, 100, 0.96, 1);
    until(1.5);
    sound.dispose();
    expect(calls.filter(call => call.startsWith('+'))).toEqual(['+62@0.2', '+62@0.201', '+65@1', '+72@1.001']);
  });

  it('gives a chord the first of its notes, and lets it go with that one', () => {
    const {sound, calls, level} = mono();
    const [first, second] = [60, 64].map(midi => sound.noteOn(midi, 100, 0, 1));
    until(0.5);
    sound.noteOffById(second, 0.5);
    until(0.6);
    expect(calls).toEqual(['+60@0']);
    expect(level()).toBeGreaterThan(0.1);
    sound.noteOffById(first, 0.6);
    until(2);
    expect(calls).toEqual(['+60@0', '-@0.6']);
    expect(level()).toBeLessThan(0.001);
  });

  it('keeps the later of two notes when the earlier is let go', () => {
    const {sound, calls} = mono();
    const early = sound.noteOn(60, 100, 0, 1);
    until(0.3);
    const late = sound.noteOn(64, 100, 0.3, 1);
    until(0.5);
    sound.noteOffById(early, 0.5);
    expect(calls).toEqual(['+60@0', '+64@0.3']);
    until(0.8);
    sound.noteOffById(late, 0.8);
    expect(calls.slice(2)).toEqual(['-@0.8']);
  });

  it('lets the note that sounds go though the next was given, and gives that again', () => {
    const {sound, calls, level} = mono();
    const first = sound.noteOn(60, 100, 0.1, 1), next = sound.noteOn(62, 100, 0.5, 1);
    until(0.47);
    expect(calls).toEqual(['+60@0.1', '+62@0.5']);
    sound.noteOffById(first, 0.47);
    until(0.9);
    expect(calls.slice(2)).toEqual(['-@0.47', '+62@0.501']);
    expect(level()).toBeGreaterThan(0.1);
    sound.noteOffById(next, 0.9);
    until(2.5);
    expect(level()).toBeLessThan(0.001);
  });

  it.each([0.3, 0.47])('is silent after a pause at %s s with several notes given ahead', pause => {
    const {sound, calls, level} = mono();
    const notes = [0.1, 0.5, 0.9].map((time, index) => sound.noteOn(60 + index, 100, time, 0.3));
    until(pause);
    expect(level()).toBeGreaterThan(0.1);
    for (const note of notes) sound.noteOffById(note, pause);
    until(1.8);
    expect(calls.filter(call => call.startsWith('+') && call !== '+61@0.5')).toEqual(['+60@0.1']);
    expect(level()).toBeLessThan(0.001);
    expect(vi.getTimerCount()).toBeLessThanOrEqual(1); // Tone's own.
  });

  it('strikes nothing whose whole length passed while the page stood still', () => {
    const {sound, calls} = mono();
    for (const index of [0, 1, 2]) sound.noteOn(60 + index, 100, 0.2 + index * 0.1, 0.08);
    sound.noteOn(72, 100, 0.5, Infinity);
    audio.currentTime = 1;
    vi.advanceTimersByTime(1000);
    expect(calls).toEqual(['+72@1']);
  });

  it('fades a note out at its own pitch when the next, already given, is withdrawn', () => {
    const {synth, sound} = mono();
    sound.noteOn(60, 100, 0.1, 0.35);
    sound.noteOn(72, 100, 0.5, 0.35);
    until(0.47);
    expect(synth.frequency.getValueAtTime(0.51)).toBeCloseTo(523.25, 1);
    for (const midi of [60, 72]) sound.noteOff(midi, 0.47);
    until(0.6);
    expect(synth.frequency.getValueAtTime(0.51)).toBeCloseTo(261.63, 1);
  });

  it('sends velocity as 0 to 1, and a time of 0 as 0', () => {
    const synth = new Tone.Synth({context}), attack = vi.spyOn(synth, 'triggerAttack'), sound = Sound.tone(synth, {kind: 'monophonic'});
    sound.connect(out());
    for (const velocity of [127, 64, 0, 200, -1]) sound.noteOffById(sound.noteOn(69, velocity, 0, 1), 0);
    expect(attack.mock.calls.map(call => call[2])).toEqual([1, 64 / 127, 0, 1, 0]);
    expect(attack.mock.calls[0]).toEqual([440, 0, 1]);
  });
});

describe('a PolySynth', () => {
  it.each([[0, 1], [1, 0]])('lets two equal pitches go one by one, in either order', (...order) => {
    const {sound, voices} = poly();
    const notes = [sound.noteOn(60, 100, 0, 1), sound.noteOn(60, 100, 0, 1)];
    expect(notes[0]).not.toBe(notes[1]);
    until(0.5);
    expect(voices()).toBe(2);
    sound.noteOffById(notes[order[0]!], 0.5);
    expect(voices()).toBe(1);
    until(1);
    sound.noteOffById(notes[order[1]!], 1);
    expect(voices()).toBe(0);
  });

  it('is silent after a pause with several notes given ahead', () => {
    const {sound, calls, voices} = poly();
    const notes = [0.1, 0.5, 0.9].map((time, index) => sound.noteOn(60 + index, 100, time, 0.3));
    until(0.3);
    for (const note of notes) sound.noteOffById(note, 0.3);
    until(1.5);
    expect(calls).toEqual(['+60@0.1', '-60@0.3']);
    expect(voices()).toBe(0);
  });

  it('ends a note withdrawn in the moment between its handing over and its onset', () => {
    const {sound, calls, voices} = poly();
    const note = sound.noteOn(60, 100, 0.5, 1);
    until(0.47);
    sound.noteOffById(note, 0.47);
    expect(calls).toEqual(['+60@0.5', '-60@0.501']);
    until(1);
    expect(voices()).toBe(0);
  });

  it('leaves no voice behind where Tone.js looks no time ahead', () => {
    context.lookAhead = 0;
    const {sound, voices} = poly(), notes = [0.1, 0.5].map(time => sound.noteOn(60, 100, time, 0.3));
    until(0.47);
    for (const note of notes) sound.noteOffById(note, 0.47);
    until(1);
    expect(voices()).toBe(0);
  });

  it('serves live notes', () => {
    const {sound, voices} = poly(), live = new LiveNotes(() => ({context: audio.native, synth: sound}));
    live.noteOn({id: 'a', midi: 60, velocity: 100} as never);
    live.noteOn({id: 'b', midi: 60, velocity: 100} as never);
    expect(voices()).toBe(2);
    live.noteOff('a');
    expect(voices()).toBe(1);
    live.dispose();
    expect(voices()).toBe(0);
  });
});

describe('a Sampler', () => {
  it('sounds a key until its last note is let go', () => {
    const {sound, calls, sources} = sampler();
    const notes = [sound.noteOn(60, 100, 0, 1), sound.noteOn(60, 100, 0, 1), sound.noteOn(62, 100, 0, 1)];
    until(0.5);
    sound.noteOffById(notes[0], 0.5);
    sound.noteOffById(notes[2], 0.5);
    expect([sources(60), sources(62)]).toEqual([2, 0]);
    until(1);
    sound.noteOffById(notes[1], 1);
    expect(sources(60)).toBe(0);
    expect(calls).toEqual(['+60@0', '+60@0', '+62@0', '-62@0.5', '-60@1']);
  });

  it('strikes a repeated key after the end of the note before, which leaves the later one alone', () => {
    const {sound, calls, sources} = sampler();
    sound.noteOffById(sound.noteOn(60, 100, 0, 0.5), 0.5);
    sound.noteOffById(sound.noteOn(60, 100, 0.5, 0.5), 1);
    until(0.7);
    expect(calls).toEqual(['+60@0', '-60@0.5', '+60@0.5']);
    expect(sources()).toBe(1);
    until(1);
    expect(calls.slice(3)).toEqual(['-60@1']);
  });

  it('lets a key go that has had its length as it is struck again, though its release comes a moment later', () => {
    const {sound, calls, sources} = sampler();
    const first = sound.noteOn(60, 100, 0, 0.5);
    until(0.5);
    sound.noteOn(60, 100, 0.5, 0.5);
    sound.noteOffById(first, 0.5);
    expect(calls).toEqual(['+60@0', '-60@0.5', '+60@0.5']);
    expect(sources()).toBe(1);
  });

  it('gives a note for later again where a release takes it with it', () => {
    const {sound, calls, sources} = sampler();
    const first = sound.noteOn(60, 100, 0, 1);
    sound.noteOn(60, 100, 0.5, 1);
    until(0.47);
    sound.noteOffById(first, 0.47);
    until(0.6);
    expect(calls).toEqual(['+60@0', '+60@0.5', '-60@0.47', '+60@0.5']);
    expect(sources()).toBe(1);
  });

  it('tells no note from another of its key, and says so', () => {
    const {sound} = sampler(), live = new LiveNotes(() => ({context: audio.native, synth: sound}));
    expect(sound.supportsNoteOccurrences).toBe(false);
    expect(() => live.noteOn({id: 'a', midi: 60, velocity: 100} as never)).toThrow('does not support independent note occurrences');
  });
});

describe.each([['monophonic', mono, '-@'], ['polyphonic', poly, '-60@'], ['sampler', sampler, '-60@']] as const)('any instrument of Tone.js, here %s', (kind, setup, off) => {
  it('takes back a note that was given with its end', () => {
    const {sound, calls} = setup();
    const note = sound.noteOn(60, 100, 0, 4);
    sound.noteOffById(note, 4);
    until(1);
    sound.noteOffById(note, 1);
    sound.noteOffById(note, 3);
    until(5);
    expect(calls).toEqual(['+60@0', `${off}1`]);
  });

  it('never strikes a note that is withdrawn before its time, or whose end has passed', () => {
    const {sound, calls} = setup();
    sound.noteOffById(sound.noteOn(60, 100, 1, 1), 0);
    sound.noteOffById(sound.noteOn(60, 100, 2, 1), 2);
    const late = sound.noteOn(60, 100, 3, 0.1);
    sound.noteOffById(late, 3.1);
    audio.currentTime = 4; // The page's timers stood still.
    vi.advanceTimersByTime(4000);
    expect(calls).toEqual([]);
  });

  it('hands each note over shortly before its time, and once', () => {
    const {sound, calls} = setup();
    sound.noteOffById(sound.noteOn(60, 100, 1, 1), 2);
    until(0.94);
    expect(calls).toEqual([]);
    until(0.96);
    expect(calls).toEqual(['+60@1']);
    until(1.94);
    expect(calls).toHaveLength(1);
    until(3);
    expect(calls).toEqual(['+60@1', `${off}2`]);
  });

  it('attacks and lets go a pitch between two keys at its own frequency', () => {
    const {sound, calls} = setup();
    sound.noteOffById(sound.noteOn(60.5, 100, 0, 1), 1);
    until(1);
    expect(calls).toEqual(['+60.5@0', `${kind === 'monophonic' ? off : '-60.5@'}1`]);
  });

  it('lets every note of a pitch go by its pitch', () => {
    const {sound, calls} = setup();
    sound.noteOn(60, 100, 0, 1);
    sound.noteOn(60, 100, 0.5, 1);
    until(0.6);
    sound.noteOff(61, 0.6);
    expect(calls).toHaveLength(2);
    sound.noteOff(60, 0.6);
    expect(calls.slice(2)).toEqual(kind === 'polyphonic' ? ['-60@0.6', '-60@0.6'] : [`${off}0.6`]);
  });

  it('waits while the context stands still, and lets go meanwhile what sounds', () => {
    const {sound, calls} = setup();
    const held = sound.noteOn(60, 100, 0, 1);
    until(0.2);
    audio.state = 'suspended';
    sound.noteOn(60, 100, 0.2, 1);
    sound.noteOffById(sound.noteOn(60, 100, 0.2, 1), 0.2);
    sound.noteOffById(held, 0.2);
    vi.advanceTimersByTime(500);
    expect(calls).toEqual(['+60@0', `${off}0.2`]);
    audio.state = 'running';
    vi.advanceTimersByTime(50);
    expect(calls.slice(2)).toEqual(['+60@0.2']);
  });

  it('ends its notes and its own edge with the connection, keeps the instrument, and connects again', () => {
    const {sound, calls, disconnect} = setup();
    sound.noteOn(60, 100, 0, 1);
    sound.noteOn(60, 100, 1, 1);
    until(0.5);
    disconnect();
    until(1.5);
    expect(calls).toEqual(['+60@0', `${off}0.5`]);
    sound.connect(out());
    sound.noteOn(60, 100, 1.5, 1);
    expect(calls.slice(2)).toEqual(['+60@1.5']);
    sound.dispose();
    expect(calls.slice(3)).toEqual([`${off}1.501`]);
  });

  it('claims nothing about what it cannot do ahead of time', () => {
    const {sound} = setup();
    expect(sound.supportsNoteOccurrences).toBe(kind !== 'sampler');
    expect([sound.supportsScheduledCancellation, sound.supportsScheduledDuration, sound.supportsScheduledRetiming]).toEqual([false, false, false]);
  });
});

describe('who owns an instrument of Tone.js', () => {
  it('leaves a given instrument and its other connections as they were', () => {
    const {synth, sound} = mono();
    const disconnect = vi.spyOn(synth, 'disconnect'), dispose = vi.spyOn(synth, 'dispose');
    sound.dispose();
    expect(disconnect).toHaveBeenCalledOnce();
    expect(disconnect.mock.calls[0]![0]).toBeInstanceOf(FakeAudioNode);
    expect(dispose).not.toHaveBeenCalled();
    expect(synth.disposed).toBe(false);
  });

  it('makes an instrument for each connection and disposes it with that', () => {
    const made: InstanceType<typeof Tone.PolySynth>[] = [], contexts: unknown[] = [];
    const sound = Sound.tone(native => {
      contexts.push(native);
      made.push(new Tone.PolySynth({context}));
      return made.at(-1)!;
    }, {kind: 'polyphonic'});
    sound.connect(out())();
    expect(made.map(synth => synth.disposed)).toEqual([true]);
    sound.connect(out());
    sound.noteOn(60, 100, 0, 1);
    sound.dispose();
    expect(made.map(synth => synth.disposed)).toEqual([true, true]);
    expect(contexts).toEqual([audio, audio]);
  });

  it('says nothing where the application disposed the instrument first', () => {
    const {synth, sound} = poly();
    sound.noteOn(60, 100, 0, 1);
    synth.dispose();
    expect(() => sound.dispose()).not.toThrow();
    expect(() => sound.connect(out())).toThrow('has been disposed');
  });

  it('refuses an instrument of another AudioContext, and can connect afterwards', () => {
    const other = new Tone.Context({context: new ToneAudioContext().native, clockSource: 'timeout'});
    const given = new Tone.Synth({context: other}), made = new Tone.Synth({context: other}), right = new Tone.Synth({context});
    const sound = Sound.tone(given, {kind: 'monophonic'});
    expect(() => sound.connect(out())).toThrow(/another AudioContext.*Pass a function that makes it in the context/);
    expect(given.disposed).toBe(false);
    const queue = [made, right], factory = Sound.tone(() => queue.shift()!, {kind: 'monophonic'});
    expect(() => factory.connect(out())).toThrow('another AudioContext');
    expect(made.disposed).toBe(true);
    expect(() => factory.connect(out())).not.toThrow();
    other.dispose();
  });

  it('undoes a connection that fails', () => {
    const given = new Tone.Synth({context}), made = new Tone.Synth({context});
    for (const synth of [given, made]) vi.spyOn(synth, 'connect').mockImplementationOnce(() => { throw new Error('no edge'); });
    expect(() => Sound.tone(given, {kind: 'monophonic'}).connect(out())).toThrow('no edge');
    expect(() => Sound.tone(() => made, {kind: 'monophonic'}).connect(out())).toThrow('no edge');
    expect([given.disposed, made.disposed]).toEqual([false, true]);
  });

  it('strikes a given instrument again at the moment it was let go through another connection', () => {
    const {synth, sound, calls} = mono();
    sound.noteOn(60, 100, 0, 1);
    sound.dispose();
    const again = Sound.tone(synth, {kind: 'monophonic'});
    again.connect(out());
    again.noteOn(62, 100, 0, 1);
    expect(calls).toEqual(['+60@0', '-@0.001', '+62@0.001']);
  });
});

describe('the kind of an instrument', () => {
  it.each([
    [() => new Tone.PolySynth({context}), 'monophonic', 'polyphonic'],
    [() => new Tone.Sampler({context}), 'polyphonic', 'sampler'],
    [() => new Tone.PolySynth({context}), 'sampler', 'polyphonic'],
    [() => new Tone.FMSynth({context}), 'polyphonic', 'monophonic'],
  ])('is refused by name where it is wrong', (make, kind, actual) => {
    const message = `this instrument is ${actual}, not ${kind}`;
    expect(() => Sound.tone(make() as never, {kind: kind as never})).toThrow(message);
    let made: {disposed: boolean} | undefined;
    const sound = Sound.tone(() => (made = make()) as never, {kind: kind as never});
    expect(() => sound.connect(out())).toThrow(message);
    expect(made!.disposed).toBe(true);
  });

  it('refuses a NoiseSynth, what is no instrument, and a kind it does not know', () => {
    expect(() => Sound.tone(new Tone.NoiseSynth({context}) as never, {kind: 'monophonic'})).toThrow(/Sound\.noise\(\).*Sound\.custom\(\)/);
    expect(() => Sound.tone({} as never, {kind: 'monophonic'})).toThrow(TypeError);
    expect(() => Sound.tone(() => undefined as never, {kind: 'monophonic'}).connect(out())).toThrow('not a Tone.js instrument');
    expect(() => Sound.tone(() => new Tone.Synth({context}), {} as never)).toThrow("'monophonic', 'polyphonic' or 'sampler'");
  });

  // Never run: the type checker reads it.
  void (() => {
    Sound.tone(new Tone.Synth(), {kind: 'monophonic'}); Sound.tone(new Tone.AMSynth(), {kind: 'monophonic'});
    Sound.tone(new Tone.FMSynth(), {kind: 'monophonic'}); Sound.tone(new Tone.MonoSynth(), {kind: 'monophonic'});
    Sound.tone(new Tone.DuoSynth(), {kind: 'monophonic'}); Sound.tone(new Tone.MembraneSynth(), {kind: 'monophonic'});
    Sound.tone(new Tone.MetalSynth(), {kind: 'monophonic'});
    Sound.tone(new Tone.PluckSynth(), {kind: 'monophonic', ready: async pluck => pluck.dampening});
    Sound.tone(new Tone.PolySynth(Tone.FMSynth), {kind: 'polyphonic', gain: 0.5});
    Sound.tone(new Tone.Sampler({C4: 'c4.mp3'}), {kind: 'sampler', ready: () => Tone.loaded()});
    Sound.tone(of => new Tone.PolySynth({context: new Tone.Context(of), voice: Tone.AMSynth}), {kind: 'polyphonic'});
    Sound.tone(of => new Tone.PluckSynth({context: new Tone.Context(of)}), {kind: 'monophonic', ready: async pluck => pluck.dampening});
    // @ts-expect-error A PolySynth has several voices.
    Sound.tone(new Tone.PolySynth(), {kind: 'monophonic'});
    // @ts-expect-error A Sampler lets go by key.
    Sound.tone(new Tone.Sampler(), {kind: 'monophonic'});
    // @ts-expect-error A Sampler is no PolySynth.
    Sound.tone(new Tone.Sampler(), {kind: 'polyphonic'});
    // @ts-expect-error A PolySynth is no Sampler.
    Sound.tone(new Tone.PolySynth(), {kind: 'sampler'});
    // @ts-expect-error A Synth has one voice.
    Sound.tone(new Tone.Synth(), {kind: 'polyphonic'});
    // @ts-expect-error A NoiseSynth plays no pitch.
    Sound.tone(new Tone.NoiseSynth(), {kind: 'monophonic'});
    // @ts-expect-error The same holds for what a function makes.
    Sound.tone(() => new Tone.PolySynth(), {kind: 'monophonic'});
    // @ts-expect-error The kind is always said.
    Sound.tone(new Tone.Synth(), {});
  });
});

describe('getting ready, and rendering', () => {
  it('reports a note that fails when its time comes, and goes on with the others', () => {
    const {instrument, sound, calls} = sampler(), warned = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(instrument, 'triggerAttack').mockImplementationOnce(() => { throw new Error('not loaded'); });
    sound.noteOffById(sound.noteOn(60, 100, 0.5, 0.2), 0.7);
    sound.noteOffById(sound.noteOn(62, 100, 0.5, 0.2), 0.7);
    until(1);
    expect(calls).toEqual(['+62@0.5', '-62@0.7']);
    expect(JSON.stringify(warned.mock.calls)).toContain('Sound.tone');
    warned.mockRestore();
    // One that fails at once is the caller's to hear of.
    vi.spyOn(instrument, 'triggerAttack').mockImplementationOnce(() => { throw new Error('not loaded'); });
    expect(() => sound.noteOn(60, 100, 1, 1)).toThrow('not loaded');
    expect(vi.getTimerCount()).toBeLessThanOrEqual(2);
  });

  it('waits for `ready` with the instrument it was made for, and asks again after a failure', async () => {
    const ready = vi.fn(async (_synth: unknown) => {}).mockRejectedValueOnce(new Error('not loaded'));
    const made = new Tone.Synth({context}), sound = Sound.tone(() => made, {kind: 'monophonic', ready});
    sound.connect(out());
    await expect(sound.ready).rejects.toThrow('not loaded');
    await expect(sound.preload()).resolves.toBeUndefined();
    expect(ready.mock.calls).toEqual([[made], [made]]);
  });

  it('refuses a PolySynth in an offline context', async () => {
    const offline = new ToneOfflineContext(), own = new Tone.Context({context: offline.native, clockSource: 'timeout'});
    const sound = Sound.tone(() => new Tone.PolySynth({context: own}), {kind: 'polyphonic'});
    expect(() => sound.connect(offline.destination as unknown as AudioNode)).toThrow('cannot be rendered offline');
    own.dispose();
    vi.stubGlobal('OfflineAudioContext', ToneOfflineContext);
    const contexts: ToneContext[] = [];
    await expect(renderScoreToBuffer(unison(), {synth: Sound.tone(native => {
      contexts.push(new Tone.Context({context: native, clockSource: 'timeout'}));
      return new Tone.PolySynth({context: contexts[0]!});
    }, {kind: 'polyphonic'})})).rejects.toThrow('cannot be rendered offline');
  });

  it.each([['monophonic', 'Synth'], ['sampler', 'Sampler']] as const)('gives a %s instrument all its notes at once offline', (kind, name) => {
    const offline = new ToneOfflineContext(), own = new Tone.Context({context: offline.native, clockSource: 'timeout'});
    const instrument = name === 'Synth' ? new Tone.Synth({context: own}) : new Tone.Sampler({context: own, urls: {C4: buffer()}});
    const calls = listen(instrument), sound = Sound.tone(instrument as never, {kind});
    sound.connect(offline.destination as unknown as AudioNode);
    const notes = [0, 1, 2].map(time => sound.noteOn(60, 100, time, 1));
    notes.forEach((note, index) => sound.noteOffById(note, index + 0.5));
    // The later notes were there when the earlier were let go, and are given again.
    expect(calls).toEqual(kind === 'monophonic'
      ? ['+60@0', '+60@1', '+60@2', '-@0.5', '+60@1.001', '+60@2', '-@1.5', '+60@2.001', '-@2.5']
      : ['+60@0', '+60@1', '+60@2', '-60@0.5', '+60@1', '+60@2', '-60@1.5', '+60@2', '-60@2.5']);
    own.dispose();
  });
});

// Firefox: Tone.js calls the method where a note starts or ends exactly at the end of a curve, and at 0.
describe('in a browser whose AudioParam has no cancelAndHoldAtTime', () => {
  beforeEach(() => { holds = false; vi.stubGlobal('AudioParam', class {}); });
  afterEach(() => { holds = true; vi.stubGlobal('AudioParam', undefined); });

  // An envelope of 0.25 s to its sustain and 0.5 s to silence, and notes of 0.25 s with 0.5 s between them.
  const envelope = {attack: 0.05, decay: 0.2, sustain: 0.5, release: 0.5};
  const play = (sound: Sound, times: readonly number[]) => {
    for (const time of times) sound.noteOffById(sound.noteOn(60, 100, time, 0.25), time + 0.25);
  };

  it.each([
    ['monophonic', () => new Tone.Synth({context, envelope})],
    ['monophonic', () => new Tone.FMSynth({context, envelope, modulationEnvelope: envelope})],
    ['monophonic', () => new Tone.MonoSynth({context, envelope, filterEnvelope: envelope})],
    ['polyphonic', () => new Tone.PolySynth({context, options: {envelope}} as never)],
  ] as const)('plays every note live that meets the end of a curve: %s', (kind, make) => {
    const instrument = make(), failed = vi.fn(), calls = listen(instrument), sound = Sound.tone(instrument as never, {kind});
    sound.connect(out());
    const report = vi.spyOn(console, 'error').mockImplementation(failed);
    play(sound, [0, 0.75, 1.5, 2.25]);
    expect(() => until(4)).not.toThrow();
    const pitch = kind === 'polyphonic' ? '60' : '';
    expect(calls).toEqual([0, 0.75, 1.5, 2.25].flatMap(time => [`+60@${time}`, `-${pitch}@${time + 0.25}`]));
    expect(failed).not.toHaveBeenCalled();
    if (kind === 'polyphonic') expect((instrument as unknown as {activeVoices: number}).activeVoices).toBe(0);
    report.mockRestore();
  });

  it('glides from note to note without an error', () => {
    const offline = new ToneOfflineContext(), own = new Tone.Context({context: offline.native, clockSource: 'timeout'});
    const synth = new Tone.Synth({context: own, portamento: 0.25}), sound = Sound.tone(synth, {kind: 'monophonic'});
    sound.connect(offline.destination as unknown as AudioNode);
    expect(() => { for (const [index, midi] of [60, 64, 67, 72].entries()) sound.noteOn(midi, 100, 0.1 + index * 0.25, 1); }).not.toThrow();
    own.dispose();
  });

  it('plays every triad on the beat, where the voices of a PolySynth take turns', () => {
    const synth = new Tone.PolySynth({context, voice: Tone.MonoSynth, options: {envelope: {sustain: 0}}} as never);
    const attack = vi.spyOn(Tone.MonoSynth.prototype, 'triggerAttack');
    const sound = Sound.tone(synth, {kind: 'polyphonic'});
    sound.connect(out());
    const beats = [0, 0.5, 1, 1.5, 2, 2.5];
    for (const time of beats) for (const midi of [60, 64, 67]) sound.noteOffById(sound.noteOn(midi, 100, time, 0.5), time + 0.5);
    until(4);
    const results = attack.mock.results.map(result => result.type);
    attack.mockRestore();
    expect(results).toEqual(Array(18).fill('return'));
  });

  it.each([
    ['Synth', () => new Tone.Synth({context, envelope: {attack: 0.25, decay: 0.25, sustain: 0.8, release: 0.5}}), 127],
    ['MonoSynth', () => new Tone.MonoSynth({context, filterEnvelope: {attack: 0.25, decay: 0.25, sustain: 0.8}}), 80],
  ] as const)('plays legato notes as far apart as the attack and the decay are long: %s', (_, make, velocity) => {
    const synth = make(), attack = vi.spyOn(synth, 'triggerAttack'), sound = Sound.tone(synth, {kind: 'monophonic'});
    sound.connect(out());
    for (const time of [0, 0.25, 0.5]) sound.noteOffById(sound.noteOn(60, velocity, time, 1), time + 1);
    until(3);
    expect(attack.mock.results.map(result => result.type)).toEqual(['return', 'return', 'return']);
  });

  it('keeps the notes of two Sounds of one instrument apart', () => {
    const synth = new Tone.Synth({context, envelope}), attack = vi.spyOn(synth, 'triggerAttack');
    const [first, second] = [0, 1].map(() => Sound.tone(synth, {kind: 'monophonic'}));
    first!.connect(out());
    second!.connect(out());
    first!.noteOffById(first!.noteOn(60, 100, 0.5, 1), 1.5);
    second!.noteOffById(second!.noteOn(64, 100, 0.75, 0.75), 1.5);
    until(3);
    expect(attack.mock.results.map(result => result.type)).toEqual(['return', 'return']);
  });

  it('renders offline from the first moment on', () => {
    const offline = new ToneOfflineContext(), own = new Tone.Context({context: offline.native, clockSource: 'timeout'});
    const synth = new Tone.Synth({context: own, envelope}), sound = Sound.tone(synth, {kind: 'monophonic'}), attack = vi.spyOn(synth, 'triggerAttack');
    sound.connect(offline.destination as unknown as AudioNode);
    expect(() => play(sound, [0, 0.75, 1.5])).not.toThrow();
    // Less than a sample of 48 kHz late.
    for (const [index, time] of [0, 0.75, 1.5].entries()) {
      const given = attack.mock.calls[index]![1] as number - time;
      expect(given).toBeGreaterThan(0);
      expect(given).toBeLessThan(1 / 48_000);
    }
    own.dispose();
  });
});

describe('played by the project', () => {
  it.each([
    ['polyphonic', poly, ['+60@0', '+60@0', '-60@0.5', '-60@1', '+62@1', '-62@1.5']],
    ['sampler', sampler, ['+60@0', '+60@0', '-60@1', '+62@1', '-62@1.5']],
    ['monophonic', mono, ['+60@0', '-@0.5', '+62@1', '-@1.5']],
  ] as const)('ends every note of a score, two equal ones among them: %s', async (_, setup, expected) => {
    const {sound, calls, disconnect} = setup();
    disconnect();
    const failed = vi.fn(), player = new ScorePlayer(unison(), {audioContext: audio.native, synth: sound});
    player.on('operationError', failed);
    await player.play();
    const start = audio.currentTime;
    while (audio.currentTime < start + 2.2) {
      audio.currentTime += 0.01;
      await vi.advanceTimersByTimeAsync(10);
    }
    // The player gives a note when its time comes: to the nearest step of this clock, and what falls together in any order.
    expect(calls.map(call => call.replace(/@(.*)/, (_all, time) => `@${Math.round(Number(time) * 10) / 10}`)).sort()).toEqual([...expected].sort());
    expect(failed).not.toHaveBeenCalled();
    player.dispose();
  });

  it('keeps the first note of a chord while a listener takes its time', async () => {
    const {sound, calls, disconnect} = mono();
    disconnect();
    const player = new ScorePlayer(unison(), {audioContext: audio.native, synth: sound});
    player.on('noteOn', () => { audio.currentTime += 0.003; });
    await player.play();
    for (let step = 0; step < 60; step++) { audio.currentTime += 0.01; await vi.advanceTimersByTimeAsync(10); }
    expect(calls.filter(call => call.startsWith('+'))).toHaveLength(1);
    player.dispose();
  });

  it('ends the notes of a region at their length and at its end, at the velocity of the score', () => {
    const {synth, sound, voices, calls} = poly(), attack = vi.spyOn(synth, 'triggerAttack');
    playScoreRegion(sound, unison(), {when: 0.1, from: 0, offset: 0, duration: 0.8, gain: 0.5});
    until(2);
    expect(calls).toEqual(['+60@0.1', '+60@0.1', '-60@0.6', '-60@0.9']);
    expect(attack.mock.calls[0]![2]).toBeCloseTo(80 * 0.5 / 127, 5);
    expect(voices()).toBe(0);
  });

  it('stops a region: before its start nothing sounds, and after it all is let go', () => {
    const {sound, voices, calls} = poly(), region = {from: 0, offset: 0, duration: 2, gain: 1};
    playScoreRegion(sound, unison(), {when: 0.5, ...region})();
    until(1);
    expect(calls).toEqual([]);
    const stop = playScoreRegion(sound, unison(), {when: 1.1, ...region});
    until(1.3);
    stop();
    until(4);
    expect(calls).toEqual(['+60@1.1', '+60@1.1', '-60@1.3', '-60@1.3']);
    expect(voices()).toBe(0);
  });

  it('ends a region on a synth that knows its notes only by pitch', () => {
    const calls: string[] = [], synth = {
      noteOn: (midi: number, _velocity: number, time: number) => { calls.push(`+${midi}@${time}`); },
      noteOff: (midi: number, time: number) => { calls.push(`-${midi}@${time}`); },
    };
    const stop = playScoreRegion(synth, unison(), {when: 1, from: 0, offset: 1, duration: 0.25, gain: 1});
    expect(calls).toEqual(['+62@1', '-62@1.25']);
    stop();
    expect(calls.slice(2)).toEqual(['-62@0', '-62@1']);
  });

  it.each([['monophonic', mono], ['polyphonic', poly], ['sampler', sampler]] as const)('is silenced by a disconnected producer with notes ahead: %s', (_, setup) => {
    const {sound, calls} = setup();
    sound.dispose();
    const root = new ModuleContext({id: 'root', audio: new ModuleAudioEnvironment({context: audio.native})});
    const module = new SoundModule(sound, {context: root}), notes = new NoteOutputPort({id: 'keys'}), lease = module.notes.connect(notes);
    const give = (gate: NoteEvent['gate'], occurrenceId: string, time: number) => notes.emit({
      occurrenceId, sourceId: 'keys', pitch: {midi: 60}, velocity: 0.8, gate, axis: 'audio-context-seconds', time, epoch: 0,
    });
    for (const [index, id] of ['a', 'b', 'c'].entries()) { give('on', id, 0.1 + index * 0.4); give('off', id, 0.4 + index * 0.4); }
    until(0.3);
    lease.release();
    until(2);
    expect(calls).toEqual(['+60@0.1', expect.stringMatching(/^-(60)?@0\.3$/)]);
    module.dispose();
  });
});
