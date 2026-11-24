import {afterEach, describe, expect, it} from 'vitest';
import {
  ManualMessageClock, ModuleAudioEnvironment, ModuleProjectRuntime, ProjectPluginRegistry,
  getModulePort, parseMessage, type MessageInputPort, type NoteEvent, type NoteOutputPort,
} from '@webmusic/kernel/module';
import {createStructurePlugins} from '@webmusic/kernel/module';
import {createSequence, sequencerPlugin} from '@webmusic/kernel/sequence';
import {soundModulePlugin} from '../../src/play/headless';
import {FakeAudioContext} from '../../../../test-support/web-audio';

const runtimes: ModuleProjectRuntime[] = [];
afterEach(() => { for (const runtime of runtimes.splice(0)) runtime.dispose(); });

const TYPES = {seq: 'webmusic.sequencer', makenote: 'webmusic.note-maker'};

async function setup(producer: 'seq' | 'makenote') {
  const audio = new FakeAudioContext();
  const clock = new ManualMessageClock(0);
  const plugins = new ProjectPluginRegistry();
  const errors: unknown[] = [];
  const environment = {clock: () => clock, onError: (error: unknown) => errors.push(error)};
  for (const factory of [...createStructurePlugins(environment), sequencerPlugin(environment), soundModulePlugin()]) plugins.register(factory);
  const runtime = new ModuleProjectRuntime({audio: new ModuleAudioEnvironment({context: audio.native}), plugins});
  runtimes.push(runtime);
  const config = producer === 'seq' ? {sequence: createSequence({unit: 'seconds', length: 2,
    tracks: [{id: 'lead', kind: 'note', events: [{time: 0, duration: 1, value: 60}]}]})} : {velocity: 100, duration: 1000};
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
  const pitch = () => (getModulePort(runtime.getModule('producer')!, 'pitch', 'message', 'input') as MessageInputPort).receive(parseMessage('60'));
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
