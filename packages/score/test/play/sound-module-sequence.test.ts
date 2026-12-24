import {afterEach, describe, expect, it} from 'vitest';
import {
  ManualMessageClock, ModuleAudioEnvironment, ModuleProjectRuntime, ProjectPluginRegistry,
  getModulePort, parseMessage, type MessageInputPort, type NoteEvent, type NoteOutputPort,
} from '@webmusic/kernel/module';
import {createStructurePlugins} from '@webmusic/kernel/module';
import {createSequence, sequencerPlugin} from '@webmusic/kernel/sequence';
import type {ModuleSession} from '@webmusic/kernel/session';
import {MidiNoteSink, soundModulePlugin} from '../../src/play/headless';
import {FakeAudioContext} from '../../../../test/web-audio';

const runtimes: ModuleProjectRuntime[] = [];
afterEach(() => { for (const runtime of runtimes.splice(0)) runtime.dispose(); });

const TYPES = {seq: 'webmusic.sequencer', makenote: 'webmusic.note-maker'};

/** The producer's note is one of `duration` seconds at `at`; its clock calls `ahead` seconds early. */
async function setup(producer: 'seq' | 'makenote', {at = 0, duration = 1, ahead = 0} = {}) {
  const audio = new FakeAudioContext();
  const clock = new ManualMessageClock(0);
  const plugins = new ProjectPluginRegistry();
  const errors: unknown[] = [];
  const early = {now: () => clock.now(), schedule: (time: number, call: (time: number) => void) => clock.schedule(time - ahead, () => call(time))};
  const environment = {clock: () => early, onError: (error: unknown) => errors.push(error)};
  for (const factory of [...createStructurePlugins(environment), sequencerPlugin(environment), soundModulePlugin()]) plugins.register(factory);
  const runtime = new ModuleProjectRuntime({audio: new ModuleAudioEnvironment({context: audio.native}), plugins});
  runtimes.push(runtime);
  const config = producer === 'seq' ? {sequence: createSequence({unit: 'seconds', length: 2,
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
