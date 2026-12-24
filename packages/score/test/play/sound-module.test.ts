import {afterEach, describe, expect, it, vi} from 'vitest';
import {
  ModuleAudioEnvironment, ModuleContext, ModuleProjectRuntime, ProjectPluginRegistry,
  NoteOutputPort, getModulePort, createConnectionLease,
  type NoteEvent, type NoteInputPort, type ProjectFactoryRequest, type ProjectJsonObject, type ProjectModuleInstance,
} from '@webmusic/kernel/module';
import {KeySource} from '@webmusic/kernel/message';
import {SessionTransport} from '@webmusic/kernel/session';
import {Sound, SoundModule, soundModulePlugin} from '../../src/play/headless';
import {FakeAudioContext} from '../../../../test/web-audio';

const cleanups: Array<() => void> = [];
afterEach(() => { for (const dispose of cleanups.splice(0).reverse()) dispose(); vi.restoreAllMocks(); });
const plugin = {id: 'webmusic.sound', version: '1.0.0'};
function setup(config: ProjectJsonObject = {}, amend?: (audio: FakeAudioContext) => Partial<ConstructorParameters<typeof ModuleContext>[0]>) {
  const audio = new FakeAudioContext();
  const environment = new ModuleAudioEnvironment({context: audio.native});
  const session = new SessionTransport(() => audio.currentTime);
  cleanups.push(() => session.dispose());
  const context = new ModuleContext({id: 'root', audio: environment, session, ...amend?.(audio)});
  const factory = soundModulePlugin();
  expect(factory.id).toBe(plugin.id);
  const request: ProjectFactoryRequest = {record: {id: 'wave', contextId: 'root', plugin, config}, context,
    signal: new AbortController().signal, asset: () => undefined, resolveAsset: async () => undefined};
  return {audio, environment, context, session, factory, request};
}
async function instrument(config: ProjectJsonObject = {}) {
  const fixture = setup(config);
  const instance = await fixture.factory.create(fixture.request);
  cleanups.push(() => instance.dispose());
  await instance.module.prepare!();
  const notes = getModulePort(instance.module, 'notes', 'note', 'input') as NoteInputPort;
  return {...fixture, instance, notes};
}
function note(id: string, changes: Partial<NoteEvent> = {}): NoteEvent {
  return {occurrenceId: id, sourceId: 'keys', pitch: {midi: 69}, velocity: 1,
    gate: 'on', axis: 'performance-seconds', time: 500, epoch: 0, ...changes};
}

describe('SoundModule', () => {
  it('is constructed around any Sound, borrows it by default and registers in its context (FORM-A2)', () => {
    const audio = new FakeAudioContext();
    const context = new ModuleContext({id: 'root', audio: new ModuleAudioEnvironment({context: audio.native})});
    const sound = Sound.wavetable({real: [0, 1, 0.5], imag: [0, 0, 0]});
    const voice = new SoundModule(sound, {context, id: 'voice'});
    expect(voice.params).toBe(sound.params);
    expect(context.registry.get('voice')).toBe(voice);
    expect(voice.ports().map(port => `${port.family}/${port.direction}/${port.id}`)).toEqual(['note/input/notes']);
    voice.prepare();
    expect(voice.ports().map(port => `${port.family}/${port.direction}/${port.id}`)).toEqual(['note/input/notes', 'audio/output/output']);
    expect(voice.getPort('output')).toBe(voice.ports()[1]);
    voice.notes.accept(note('a'));
    expect(audio.createOscillator).toHaveBeenCalledTimes(1);
    voice.dispose(); voice.dispose();
    expect(context.registry.get('voice')).toBeUndefined();
    // A borrowed Sound is disconnected, not disposed: it can be connected again.
    const again = new SoundModule(sound, {context, id: 'again', soundOwnership: 'owned'});
    again.prepare();
    again.dispose();
    expect(audio.nodes.every(node => node.edges.size === 0)).toBe(true);
    expect(() => new SoundModule({} as never, {context})).toThrow(/plays a Sound/);
  });

  it('refuses a record that carries argument text and restores an oscillator by name', async () => {
    const {factory, request, context} = setup();
    await expect(async () => factory.create({...request, record: {...request.record, config: {args: '0 1'}}})).rejects.toThrow(/argument text/);
    const instance = await factory.create({...request, record: {...request.record, config: {sound: 'oscillator', waveform: 'square'}}});
    cleanups.push(() => instance.dispose());
    expect(instance.exportConfig!()).toEqual({sound: 'oscillator', waveform: 'square'});
    expect(context.registry.get('wave')).toBe(instance.module);
    await expect(async () => factory.create({...request, record: {...request.record, config: {sound: 'piano'}}})).rejects.toThrow(/wavetable or an oscillator/);
  });
});

describe('a wavetable sound module in a project', () => {
  it('restores coefficients, gain and ADSR through the standard project registry', async () => {
    const audio = new FakeAudioContext();
    const plugins = new ProjectPluginRegistry();
    plugins.register(soundModulePlugin());
    const runtime = new ModuleProjectRuntime({audio: new ModuleAudioEnvironment({context: audio.native}), plugins});
    cleanups.push(() => runtime.dispose());
    await runtime.restore({schema: 'webmusic.module-project', version: 1, id: 'test', contexts: [{id: 'root'}], modules: [
      {id: 'wave', contextId: 'root', plugin, config: {real: [0, 0, 0.25], imag: [0, 1, 0], gain: 0.7, attackSeconds: 0.02},
        params: {busGain: 0.4, releaseSeconds: 0.5}},
    ]});
    const module = runtime.getModule('wave');
    expect(module).toBeDefined();
    expect(module?.params?.get('busGain')?.snapshot.baseValue).toBe(0.4);
    expect(module?.params?.get('attackSeconds')?.snapshot.baseValue).toBe(0.02);
    expect(audio.createPeriodicWave).toHaveBeenCalledWith(Float32Array.from([0, 0, 0.25]), Float32Array.from([0, 1, 0]));
    module!.params!.get('releaseSeconds')!.setBaseValue(0.9);
    const saved = runtime.exportProject();
    expect(saved.modules[0].config.real).toEqual([0, 0, 0.25]);
    expect(saved.modules[0].params?.releaseSeconds).toBe(0.9);
    await runtime.restore(saved);
    expect(runtime.getModule('wave')?.params?.get('releaseSeconds')?.snapshot.baseValue).toBe(0.9);
    runtime.dispose();
    expect(audio.close).not.toHaveBeenCalled();
    expect(audio.nodes.every(node => node.edges.size === 0)).toBe(true);
  });

  it('creates lazily, borrows the Session, and cancels only the disconnected source', async () => {
    const fixture = setup({imag: [0, 1], releaseSeconds: 2});
    const instance = await fixture.factory.create(fixture.request);
    cleanups.push(() => instance.dispose());
    expect(fixture.audio.createGain).not.toHaveBeenCalled();
    expect(fixture.session.participantCount).toBe(0);
    await instance.module.prepare!();
    const {audio} = fixture;
    expect(audio.createPeriodicWave).toHaveBeenCalledWith(Float32Array.from([0, 0]), Float32Array.from([0, 1]));
    const notes = getModulePort(instance.module, 'notes', 'note', 'input') as NoteInputPort;
    const one = new NoteOutputPort(), two = new NoteOutputPort();
    const lease = notes.connect(one); notes.connect(two);
    // Distinct producer connections own occurrences even when their labels
    // happen to be identical (for example two copies of one component).
    one.emit(note('same', {sourceId: 'keys', pitch: {midi: 69, cents: 100}}));
    two.emit(note('same', {sourceId: 'keys'}));
    const voices = audio.createOscillator.mock.results.map(result => result.value);
    expect(voices).toHaveLength(2);
    expect(voices[0].frequency.value).toBeCloseTo(440 * 2 ** (1 / 12));
    expect(voices[0].start).toHaveBeenCalledWith(0);
    audio.currentTime = 1;
    lease.release();
    expect(voices[0].stop).toHaveBeenLastCalledWith(1);
    expect(voices[1].stop).not.toHaveBeenCalled();
    instance.dispose(); instance.dispose();
    expect(voices[1].stop).toHaveBeenLastCalledWith(1);
    expect(fixture.context.registry.get('wave')).toBeUndefined();
    expect(audio.nodes.every(node => node.edges.size === 0)).toBe(true);
    expect(audio.close).not.toHaveBeenCalled();
  });

  it('routes through a single managed output and replaces its default when cabled', async () => {
    const {audio, instance} = await instrument();
    const output = instance.module.getPort!('output')!;
    const sink = audio.createGain();
    const speakers = () => audio.nodes.filter(node => node.edges.has(audio.destination));
    expect(speakers()).toHaveLength(1);
    const cable = output.replace(sink as unknown as AudioNode);
    expect(speakers()).toHaveLength(0);
    cable.release();
    expect(speakers()).toHaveLength(1);
  });

  it('holds a computer key\'s note for as long as the key is down, whatever the Session does, as it holds a MIDI key\'s (DEC-192)', async () => {
    const {audio, context, notes, session} = await instrument();
    const target = new EventTarget(), keys = new KeySource({context, target});
    keys.activate();
    cleanups.push(() => keys.dispose());
    notes.connect(keys.notes);
    const press = (type: string) => target.dispatchEvent(Object.assign(new Event(type), {code: 'KeyD', key: 'd'}));
    await session.play();
    press('keydown');
    const [voice] = audio.createOscillator.mock.results.map(result => result.value);
    await session.seek(4);
    await session.setRate(0.9);
    await session.setLoop({startSeconds: 0, endSeconds: 2});
    await session.pause();
    await session.play();
    expect(voice.stop).not.toHaveBeenCalled();
    audio.currentTime = 1;
    press('keyup');
    expect(voice.stop).toHaveBeenCalledTimes(1);
    expect(audio.createOscillator).toHaveBeenCalledTimes(1);
  });

  it('uses audio times and withdraws scheduled voices on Session invalidation while retaining live input', async () => {
    const {audio, notes, session} = await instrument({releaseSeconds: 3});
    notes.accept(note('live'));
    const epoch = session.scheduling.epoch;
    notes.accept(note('future', {axis: 'audio-context-seconds', time: 10, epoch}));
    notes.accept(note('future', {axis: 'audio-context-seconds', time: 11, epoch, gate: 'off'}));
    const voices = audio.createOscillator.mock.results.map(result => result.value);
    expect(voices[1].start).toHaveBeenCalledWith(10);
    audio.currentTime = 1;
    await session.seek(2);
    expect(voices[0].stop).not.toHaveBeenCalled();
    expect(voices[1].stop).toHaveBeenLastCalledWith(1);
    notes.accept(note('stale', {axis: 'audio-context-seconds', time: 12, epoch}));
    expect(audio.createOscillator).toHaveBeenCalledTimes(2);
    expect(() => notes.accept(note('unknown', {axis: 'beats'}))).toThrow('axis');
  });

  it('plays notes placed on the audio clock whether or not the Session plays, until its next command', async () => {
    const {audio, notes, session} = await instrument();
    const place = (id: string, time: number) => notes.accept(note(id, {axis: 'audio-context-seconds', time, epoch: session.scheduling.epoch}));
    place('stopped', 2);
    const [{value: stopped}] = audio.createOscillator.mock.results;
    expect(stopped.stop).not.toHaveBeenCalled();
    await session.play(3);
    expect(stopped.stop).toHaveBeenCalled();
    place('playing', 4);
    await session.pause();
    place('paused', 5);
    expect(audio.createOscillator.mock.results.map(({value}) => value.start.mock.calls[0][0])).toEqual([2, 4, 5]);
  });

  it.each(['disconnect', 'dispose'])('cancels a future note already sent its off when its producer %s occurs', async action => {
    const {audio, notes, session} = await instrument({releaseSeconds: 3});
    const producer = new NoteOutputPort();
    const connection = notes.connect(producer);
    const epoch = session.scheduling.epoch;
    producer.emit(note('future', {axis: 'audio-context-seconds', time: 10, epoch}));
    producer.emit(note('future', {axis: 'audio-context-seconds', time: 11, epoch, gate: 'off'}));
    audio.currentTime = 1;
    if (action === 'disconnect') connection.release(); else producer.dispose();
    const voice = audio.createOscillator.mock.results[0].value;
    expect(voice.stop).toHaveBeenLastCalledWith(1);
    expect(voice.edges.size).toBe(0);
  });

  it('leaves a note whose source follows the Session to that where playback goes on, and withdraws it at a pause', async () => {
    const {audio, session, notes} = await instrument();
    audio.currentTime = 5;
    await session.play();
    const {epoch} = session.scheduling, scheduled = {axis: 'audio-context-seconds', epoch} as const;
    notes.accept(note('given', {...scheduled, time: 6}));
    notes.accept(note('following', {...scheduled, time: 6, follows: true}));
    notes.accept(note('held', {...scheduled, time: 6, follows: true}));
    const [given, following, held] = audio.createOscillator.mock.results.map(({value}) => value);
    await session.setRate(1.25);
    await session.setLoop({startSeconds: 0, endSeconds: 8});
    expect(given.stop).toHaveBeenLastCalledWith(5);
    expect([following, held].map(({stop}) => stop.mock.calls.length)).toEqual([0, 0]);
    // Its source lets go of it in the epoch it began in, and a new note of that epoch is none any more.
    notes.accept(note('following', {...scheduled, time: 7, gate: 'off'}));
    expect(following.stop.mock.calls.at(-1)![0]).toBeGreaterThanOrEqual(7);
    notes.accept(note('late', {...scheduled, time: 7, follows: true}));
    expect(audio.createOscillator).toHaveBeenCalledTimes(3);
    await session.pause();
    expect(held.stop).toHaveBeenLastCalledWith(5);
    // One it does not hold is not let go, and is no reason to make a sound.
    notes.accept(note('held', {...scheduled, time: 7, gate: 'off'}));
    expect(audio.createOscillator).toHaveBeenCalledTimes(3);
  });

  it('maps unwrapped Session seconds through rate and future origin, and ignores paused and stale epochs', async () => {
    const {audio, notes, session} = await instrument();
    notes.accept(note('paused', {axis: 'session-seconds', time: 8, epoch: session.scheduling.epoch}));
    expect(audio.createOscillator).not.toHaveBeenCalled();
    audio.currentTime = 5;
    await session.seek(4);
    await session.setRate(2);
    await session.play(6);
    const epoch = session.scheduling.epoch;
    notes.accept(note('session', {axis: 'session-seconds', time: 8, epoch}));
    const voice = audio.createOscillator.mock.results[0].value;
    expect(voice.start).toHaveBeenCalledWith(8);
    notes.accept(note('old', {axis: 'session-seconds', time: 10, epoch: epoch - 1}));
    expect(audio.createOscillator).toHaveBeenCalledTimes(1);
    await session.pause();
    expect(voice.stop).toHaveBeenLastCalledWith(5);
    notes.accept(note('paused-again', {axis: 'session-seconds', time: 8, epoch: session.scheduling.epoch}));
    expect(audio.createOscillator).toHaveBeenCalledTimes(1);
  });

  it.each<ProjectJsonObject>([
    {real: [0]}, {real: [0, 1], imag: [0, 1, 2]}, {real: [0, 1e40]}, {real: [0, '1']},
    {real: Array(4097).fill(0)}, {real: Array(2)}, {gain: -1}, {attackSeconds: -1}, {sustainLevel: 2},
  ])('rejects invalid configuration before registering or allocating: %o', async config => {
    const {audio, context, factory, request} = setup(config);
    await expect(async () => factory.create(request)).rejects.toThrow();
    expect(context.registry.snapshot()).toHaveLength(0);
    expect(audio.createGain).not.toHaveBeenCalled();
  });

  it('rolls back reentrant disposal during default route admission', async () => {
    const released = vi.fn();
    const {audio, context, factory, request} = setup({}, audio => ({admit: (_module, port) => {
      instance.dispose(); port.setDefault(audio.destination as unknown as AudioNode);
      return createConnectionLease(() => { port.setDefault(undefined); released(); });
    }}));
    const instance: ProjectModuleInstance = await factory.create(request);
    expect(() => instance.module.prepare!()).toThrow('cancelled');
    expect(released).toHaveBeenCalledOnce();
    expect(context.registry.get('wave')).toBeUndefined();
    expect(audio.nodes.every(node => node.edges.size === 0)).toBe(true);
  });
});
