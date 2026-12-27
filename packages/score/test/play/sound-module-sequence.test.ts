import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {
  ManualMessageClock, ModuleAudioEnvironment, ModuleContext, ModuleProjectRuntime, NoteOutputPort, ProjectPluginRegistry,
  getModulePort, parseMessage, type MessageInputPort, type NoteEvent, type NoteInputPort,
} from '@webmusic/kernel/module';
import {createStructurePlugins} from '@webmusic/kernel/module';
import {createSequence, sequencerPlugin, type Sequence} from '@webmusic/kernel/sequence';
import {SessionTransport, type ModuleSession} from '@webmusic/kernel/session';
import {MidiNoteSink, recordNoteOutput, ScoreRecorderSession, Sound, SoundModule, soundModulePlugin, type MidiOutputLike} from '../../src/play/headless';
import {FakeAudioContext} from '../../../../test/web-audio';

const runtimes: ModuleProjectRuntime[] = [];
afterEach(() => { for (const runtime of runtimes.splice(0)) runtime.dispose(); });

const TYPES = {seq: 'webmusic.sequencer', makenote: 'webmusic.note-maker'};

/** The producer's note is one of `duration` seconds at `at`, or it plays `sequence`; its clock calls `ahead` seconds early. */
async function setup(producer: 'seq' | 'makenote', {at = 0, duration = 1, ahead = 0, sequence}: {at?: number; duration?: number; ahead?: number; sequence?: Sequence} = {}) {
  const audio = new FakeAudioContext();
  const clock = new ManualMessageClock(0);
  const plugins = new ProjectPluginRegistry();
  const errors: unknown[] = [];
  const early = {now: () => clock.now(), schedule: (time: number, call: (time: number) => void) => clock.schedule(time - ahead, () => call(time))};
  const environment = {clock: () => early, onError: (error: unknown) => errors.push(error)};
  for (const factory of [...createStructurePlugins(environment), sequencerPlugin(environment), soundModulePlugin()]) plugins.register(factory);
  const runtime = new ModuleProjectRuntime({audio: new ModuleAudioEnvironment({context: audio.native}), plugins});
  runtimes.push(runtime);
  const config = producer === 'seq' ? {sequence: sequence ?? createSequence({unit: 'seconds', length: 2,
    tracks: [{id: 'lead', kind: 'note', events: [{time: at, duration, value: 60}]}]})} : {velocity: 100, duration: duration * 1000};
  await runtime.restore({schema: 'webmusic.module-project', version: 1, id: 'timed-wave', contexts: [{id: 'root'}], modules: [
    {id: 'producer', contextId: 'root', plugin: {id: TYPES[producer], version: '1.0.0'}, config},
    {id: 'wave', contextId: 'root', plugin: {id: 'webmusic.sound', version: '1.0.0'}, config: {releaseSeconds: 2}},
  ], connections: [{id: 'notes', kind: 'note', from: {moduleId: 'producer', port: 'notes'}, to: {moduleId: 'wave', port: 'notes'}}]});
  const notes = getModulePort(runtime.getModule('producer')!, 'notes', 'note', 'output') as NoteOutputPort;
  const heard: NoteEvent[] = [];
  notes.subscribe(event => heard.push(event));
  const run = (end: number) => {
    for (let time = clock.now(); time < end - 1e-9;) {
      time = Math.min(end, time + 0.005); audio.currentTime = time; clock.advance(time);
    }
  };
  const pitch = (time?: number) => (getModulePort(runtime.getModule('producer')!, 'pitch', 'message', 'input') as MessageInputPort).receive({...parseMessage('60'), ...(time === undefined ? {} : {time})});
  return {audio, clock, runtime, notes, heard, errors, run, pitch};
}

describe('scheduled note producers connected to a sound module', () => {
  it('plays a sequencer at the Session epoch and plays again after seek, cancelling only its retired voice', async () => {
    const {audio, runtime, heard, errors, run} = await setup('seq');
    await runtime.session!.play();
    const epoch = runtime.session!.scheduling.epoch;
    expect(epoch).toBeGreaterThan(0);
    run(runtime.session!.clock.timeAt(0) + 0.1);
    expect(heard.find(event => event.gate === 'on')?.epoch).toBe(epoch);
    expect(audio.createOscillator).toHaveBeenCalledTimes(1);
    const first = audio.createOscillator.mock.results[0].value;
    const at = audio.currentTime;
    await runtime.session!.seek(0);
    expect(first.stop).toHaveBeenLastCalledWith(at);
    const nextEpoch = runtime.session!.scheduling.epoch;
    run(runtime.session!.clock.timeAt(0) + 0.1);
    expect(heard.filter(event => event.gate === 'on').at(-1)?.epoch).toBe(nextEpoch);
    expect(audio.createOscillator).toHaveBeenCalledTimes(2);
    runtime.disconnect('notes');
    expect(audio.createOscillator.mock.results[1].value.stop).toHaveBeenLastCalledWith(audio.currentTime);
    expect(errors).toEqual([]);
  });

  it('plays a note maker after play and seek and retains each attack epoch on its delayed off', async () => {
    const {audio, runtime, notes, heard, errors, run, pitch} = await setup('makenote');
    await runtime.session!.play();
    const epoch = runtime.session!.scheduling.epoch;
    pitch();
    expect(heard[0].epoch).toBe(epoch);
    expect(audio.createOscillator).toHaveBeenCalledTimes(1);
    run(0.1);
    await runtime.session!.seek(2);
    const nextEpoch = runtime.session!.scheduling.epoch;
    pitch();
    expect(heard.filter(event => event.gate === 'on').at(-1)?.epoch).toBe(nextEpoch);
    expect(audio.createOscillator).toHaveBeenCalledTimes(2);
    run(1.15);
    expect(heard.filter(event => event.gate === 'off').map(event => event.epoch)).toEqual([epoch, nextEpoch]);
    // Both note-offs have already been emitted; producer disposal still
    // withdraws the second voice's release tail via the connection callback.
    notes.dispose();
    expect(audio.createOscillator.mock.results[1].value.stop).toHaveBeenLastCalledWith(audio.currentTime);
    expect(errors).toEqual([]);
  });
});

describe.each(['seq', 'makenote'] as const)('a scheduled note of a %s in a MIDI output, which sends each gate as it comes', producer => {
  it.each([
    ['a loop is set', 1.015, (session: ModuleSession) => session.setLoop({startSeconds: 0, endSeconds: 8})],
    ['the rate is changed', 1.015, (session: ModuleSession) => session.setRate(1.01)],
    ['a loop is set', 0.985, (session: ModuleSession) => session.setLoop({startSeconds: 0, endSeconds: 8})],
    ['the rate is changed', 0.985, (session: ModuleSession) => session.setRate(1.01)],
  ])('is struck once when %s at %f s, right beside it', async (_, when, command) => {
    const {runtime, notes, errors, run, pitch} = await setup(producer, {at: 1, duration: 0.2, ahead: 0.05}), sent: string[] = [];
    const sink = new MidiNoteSink({send: data => sent.push(data[0]! >= 0x90 ? 'on' : 'off')});
    sink.notes.connect(notes);
    await runtime.session!.play();
    const start = runtime.session!.clock.timeAt(0);
    run(start + 0.96);
    if (producer === 'makenote') pitch(start + 1);
    run(start + when);
    await command(runtime.session!);
    run(start + 1.1);
    expect([sent, errors]).toEqual([['on'], []]);
    run(start + 1.3);
    expect(sent).toEqual(['on', 'off']);
    sink.dispose();
  });
});

describe('a note given with its end, ahead of its time', () => {
  const note = (gate: NoteEvent['gate'], time: number, more: Partial<NoteEvent> = {}): NoteEvent =>
    ({occurrenceId: 'one', sourceId: 'score', pitch: {midi: 60}, velocity: 0.8, gate, axis: 'audio-context-seconds', time, epoch: 0, ...more});

  /** A page's audio clock with a Session, and an output that notes when each message was sent. */
  function device(playing: (context: ModuleContext, output: MidiOutputLike) => {readonly input: NoteInputPort; dispose(): void}) {
    vi.useFakeTimers();
    const audio = new FakeAudioContext(), begun = performance.now(), sent: string[] = [];
    audio.state = 'running';
    Object.defineProperty(audio.native, 'currentTime', {configurable: true, get: () => (performance.now() - begun) / 1000});
    const session = new SessionTransport(() => audio.native.currentTime, {leadInSeconds: 0.05, driftCheckIntervalMs: 0});
    const context = new ModuleContext({id: 'root', audio: new ModuleAudioEnvironment({context: audio.native}), session});
    const {input, dispose} = playing(context, {send: data => sent.push(`${data[0]! >= 0x90 ? 'on' : 'off'} ${data[1]}@${audio.native.currentTime.toFixed(2)}`)});
    const notes = new NoteOutputPort({id: 'scored'}), lease = input.connect(notes);
    let count = 0;
    /** A note from one clock time to another, as a score commits it. */
    const give = (from: number, to: number, more: Partial<NoteEvent> = {}) => {
      const named = {occurrenceId: `note-${++count}`, epoch: session.scheduling.epoch, ...more};
      notes.emit(note('on', from, named)); notes.emit(note('off', to, named));
    };
    const until = (time: number) => vi.advanceTimersByTimeAsync(Math.round((time - audio.native.currentTime) * 1000));
    return {audio, session, notes, lease, sent, give, until, dispose};
  }
  afterEach(() => { vi.useRealTimers(); });

  const outputs = {
    'a MIDI sink': (context: ModuleContext, output: MidiOutputLike) => { const sink = new MidiNoteSink(output, {context}); return {input: sink.notes, dispose: () => sink.dispose()}; },
    'a sound that plays a MIDI output': (context: ModuleContext, output: MidiOutputLike) => {
      const sound = new SoundModule(Sound.midiOut({output}), {context, soundOwnership: 'owned'});
      sound.prepare();
      return {input: sound.notes, dispose: () => sound.dispose()};
    },
  };
  describe.each(Object.entries(outputs))('reaches a device through %s', (_name, playing) => {
    it('with each gate at its time, and what a command to the Session, a cancel or a release takes back is not sent', async () => {
      const d = device(playing);
      await d.session.play();
      d.give(0.3, 0.8);
      d.give(0.5, 1, {pitch: {midi: 64}});
      await d.until(0.1);
      expect(d.sent).toEqual([]);
      await d.until(1.2);
      expect(d.sent.splice(0)).toEqual(['on 60@0.30', 'on 64@0.50', 'off 60@0.80', 'off 64@1.00']);
      // One sounds and one is to come when the Session pauses.
      d.give(1.25, 3);
      d.give(1.7, 3, {pitch: {midi: 64}});
      await d.until(1.5);
      await d.session.pause();
      expect(d.sent.splice(0)).toEqual(['on 60@1.25', 'off 60@1.50']);
      await d.until(4);
      expect(d.sent).toEqual([]);
      // One of the time before the pause comes too late.
      d.notes.emit(note('on', 4.1, {occurrenceId: 'stale', epoch: d.session.scheduling.epoch - 1}));
      await d.session.play();
      const now = d.audio.native.currentTime;
      d.give(now + 0.2, now + 2);
      d.give(now + 0.4, now + 2, {pitch: {midi: 64}});
      await d.until(now + 0.3);
      d.lease.release();
      await d.until(now + 3);
      expect(d.sent).toEqual([`on 60@${(now + 0.2).toFixed(2)}`, `off 60@${(now + 0.3).toFixed(2)}`]);
      d.dispose();
    });

    it('and lets a key go before it strikes it again at the same moment', async () => {
      const d = device(playing);
      await d.session.play();
      // The second is given first, so its timer is the older one.
      d.give(0.5, 0.9);
      d.give(0.2, 0.5);
      await d.until(1);
      expect(d.sent).toEqual(['on 60@0.20', 'off 60@0.50', 'on 60@0.50', 'off 60@0.90']);
      d.dispose();
    });

    it('and one that follows the Session plays on at another rate, while a live one is sent at once and held through a pause', async () => {
      const d = device(playing);
      await d.session.play();
      d.give(0.3, 1, {follows: true});
      d.notes.emit(note('on', 99, {axis: 'performance-seconds', occurrenceId: 'key', pitch: {midi: 72}}));
      await d.until(0.5);
      await d.session.setRate(2);
      await d.until(1.1);
      await d.session.pause();
      await d.until(2);
      expect(d.sent).toEqual([expect.stringMatching(/^on 72@0\.0/), 'on 60@0.30', 'off 60@1.00']);
      d.dispose();
      expect(d.sent.slice(3)).toEqual(['off 72@2.00']);
      expect(vi.getTimerCount()).toBe(0);
    });
  });
});

describe('a Sound that releases by pitch only, as a SoundFont and a Tone.js instrument do', () => {
  function setup() {
    const audio = new FakeAudioContext(), sent: string[] = [];
    const context = new ModuleContext({id: 'root', audio: new ModuleAudioEnvironment({context: audio.native})});
    const sound = new SoundModule(Sound.custom({
      connect: () => {},
      noteOn: (midi, _velocity, time) => { sent.push(`on ${midi}@${time.toFixed(2)}`); },
      noteOff: (midi, time) => { sent.push(`off ${midi}@${time.toFixed(2)}`); },
    }), {context, soundOwnership: 'owned'});
    const notes = new NoteOutputPort({id: 'keys'}), lease = sound.notes.connect(notes);
    const give = (gate: NoteEvent['gate'], occurrenceId: string, time?: number, midi = 60) => notes.emit({occurrenceId, sourceId: 'keys',
      pitch: {midi}, velocity: 0.8, gate, axis: time === undefined ? 'performance-seconds' : 'audio-context-seconds', time: time ?? 0, epoch: 0});
    const run = (time: number) => {
      while (audio.currentTime < time - 1e-9) { audio.currentTime = Math.min(time, audio.currentTime + 0.025); vi.advanceTimersByTime(25); }
    };
    return {audio, sent, sound, lease, give, run};
  }
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('lets a key go, and what is held as its connection ends', () => {
    const {audio, sent, sound, lease, give} = setup();
    give('on', 'a');
    audio.currentTime = 0.5;
    give('off', 'a');
    give('on', 'b', undefined, 64);
    audio.currentTime = 1;
    lease.release();
    expect(sent).toEqual(['on 60@0.00', 'off 60@0.50', 'on 64@0.50', 'off 64@1.00']);
    sound.dispose();
  });

  it('keeps a pitch while another note holds it', () => {
    const {audio, sent, sound, give} = setup();
    give('on', 'a');
    give('on', 'b');
    audio.currentTime = 0.5;
    give('off', 'a');
    expect(sent.splice(0)).toEqual(['on 60@0.00', 'on 60@0.00']);
    audio.currentTime = 1;
    give('cancel', 'b');
    expect(sent).toEqual(['off 60@1.00']);
    sound.dispose();
  });

  it('lets a note go at its given end, though the same key is struck again then or later', () => {
    const {sent, sound, give, run} = setup();
    give('on', 'a', 1);
    give('off', 'a', 2);
    run(1.5);
    // Its end is kept until it is near, or until the key is struck again: the release comes before the strike.
    expect(sent).toEqual(['on 60@1.00']);
    give('on', 'b', 2);
    give('off', 'b', 3);
    expect(sent).toEqual(['on 60@1.00', 'off 60@2.00', 'on 60@2.00']);
    run(2.85);
    expect(sent).toHaveLength(3);
    run(2.95);
    expect(sent.slice(3)).toEqual(['off 60@3.00']);
    expect(vi.getTimerCount()).toBe(0);
    sound.dispose();
  });

  it('releases a note that sounds once, where it is taken back before its end', () => {
    const {sent, sound, lease, give, run} = setup();
    give('on', 'a', 0);
    give('off', 'a', 4);
    run(1);
    // An instrument may heed the first release alone, so the later one must not have been given.
    lease.release();
    expect(sent).toEqual(['on 60@0.00', 'off 60@1.00']);
    run(5);
    expect(sent).toHaveLength(2);
    sound.dispose();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('gives a render the end of a note with the note', () => {
    const {audio, sent, sound, give} = setup();
    Object.assign(audio.native, {startRendering: () => Promise.resolve()});
    give('on', 'a', 1);
    give('off', 'a', 4);
    expect(sent).toEqual(['on 60@1.00', 'off 60@4.00']);
    sound.dispose();
  });

  it('releases a note it can no longer take back once that has been struck', () => {
    const {sent, sound, lease, give} = setup();
    give('on', 'a', 1);
    give('off', 'a', 2);
    lease.release();
    expect(sent).toEqual(['on 60@1.00', 'off 60@1.01']);
    sound.dispose();
  });
});

describe('a take of a sequence', () => {
  // A pad of four seconds under a melody of quarters, at 120 beats a minute.
  const sequence = createSequence({unit: 'ticks', length: 3840, tracks: [
    {id: 'pad', kind: 'note', events: [{time: 0, duration: 3840, value: 48}]},
    {id: 'lead', kind: 'note', events: Array.from({length: 8}, (_, index) => ({time: index * 480, duration: 240, value: 60 + index}))},
  ]});
  it.each([
    ['another tempo', (runtime: ModuleProjectRuntime) => runtime.updateTempo({bpm: 116}), 4.14],
    ['another rate', (runtime: ModuleProjectRuntime) => runtime.session!.setRate(0.5), 6.54],
    ['a loop', (runtime: ModuleProjectRuntime) => runtime.session!.setLoop({startSeconds: 0, endSeconds: 8}), 4],
  ])('keeps the note that is held where %s comes a moment before another note', async (_, command, end) => {
    const {audio, runtime, notes, heard, errors, run} = await setup('seq', {ahead: 0.05, sequence}), recorder = new ScoreRecorderSession(() => audio.currentTime);
    recordNoteOutput(recorder, notes);
    await runtime.session!.play();
    const start = runtime.session!.clock.timeAt(0);
    recorder.start();
    run(start + 1.455);
    // The note at 1.5 s has been given, and is taken back where the change moves it far.
    expect(heard.filter(event => event.gate === 'on').map(event => event.pitch.midi)).toEqual([48, 60, 61, 62, 63]);
    command(runtime);
    run(start + end);
    const taken = recorder.finish()!, pad = taken.filter(note => note.midi === 48);
    expect(pad).toHaveLength(1);
    expect(pad[0]!.durationSec).toBeCloseTo(end, 1);
    expect(taken.map(note => note.midi).sort()).toEqual([48, 60, 61, 62, 63, 64, 65, 66, 67]);
    expect(errors).toEqual([]);
  });
});
