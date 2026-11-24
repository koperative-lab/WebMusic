import {afterEach, describe, expect, it} from 'vitest';
import {
  ManualMessageClock, ModuleAudioEnvironment, ModuleProjectRuntime, NoteInputPort, NoteOutputPort, ProjectPluginRegistry,
  parseMessage, parseModuleProject,
  type Message, type NoteEvent,
} from '../src/module';
import {Sequencer, createSequence, insertEvents, parseSequence, sequenceDocumentOf} from '../src/sequence';
import {moduleRecord, portOf} from '../../../test-support/module-text';
import {createKernelPlugins} from './kernel-plugins';
import {FakeContext} from './processor-fakes';

const runtimes: ModuleProjectRuntime[] = [];
afterEach(() => { for (const runtime of runtimes.splice(0)) runtime.dispose(); });

function setup() {
  const audio = new FakeContext();
  audio.state = 'running';
  audio.currentTime = 0;
  const clock = new ManualMessageClock(0);
  const printed: string[] = [];
  const errors: string[] = [];
  const plugins = new ProjectPluginRegistry();
  for (const plugin of createKernelPlugins({
    clock: () => clock, print: (name, text) => printed.push(`${name}: ${text}`), onError: error => errors.push((error as Error).message),
  })) plugins.register(plugin);
  const runtime = new ModuleProjectRuntime({audio: new ModuleAudioEnvironment({context: audio as unknown as BaseAudioContext}), plugins});
  runtimes.push(runtime);
  const port = <T>(id: string, name: string) => runtime.getModule(id)!.ports!().find(item => item.id === name) as T;
  const send = (id: string, text: string) => port<{receive(value: Message): void}>(id, 'control').receive(parseMessage(text));
  /** Advance audio time and the message clock together, in 5 ms steps. */
  const run = (to: number) => {
    for (let at = clock.now(); at < to - 1e-9;) { at = Math.min(to, at + 0.005); audio.currentTime = at; clock.advance(at); }
  };
  return {runtime, printed, errors, port, send, run};
}

const lead = createSequence({length: 960, tracks: [
  {id: 'lead', kind: 'note', events: [{time: 0, duration: 240, value: {pitch: 60, velocity: 0.5}}, {time: 480, duration: 240, value: 64}]},
  {id: 'fx', kind: 'message', events: [{time: 240, value: 'cutoff 800'}]},
]});

const project = (config: object, extra: object[] = [], connections: object[] = []) => parseModuleProject({
  schema: 'webmusic.module-project', version: 1, id: 'p', contexts: [{id: 'root'}],
  session: {positionSeconds: 0, rate: 1, tempo: {bpm: 120, beatsPerBar: 4, beatUnit: 4}},
  modules: [{id: 's', contextId: 'root', plugin: {id: Sequencer.type, version: '1.0.0'}, config}, ...extra],
  connections,
});
const print = (id: string) => moduleRecord(id, `print ${id}`);
const cord = (id: string, port: string, to: string) => ({id, kind: 'message', from: {moduleId: 's', port}, to: {moduleId: to, port: portOf(to, 'in0')}});

describe('sequencer', () => {
  it('is a class a program constructs, with its document and typed ports (FORM-A2)', () => {
    const clock = new ManualMessageClock(0);
    const time = {tempo: () => ({bpm: 120, beatsPerBar: 4, beatUnit: 4}), playing: () => false, position: () => 0,
      barsBeatsTicks: () => ({bar: 1, beat: 1, tick: 0}), timeAt: () => undefined, subscribe: () => () => {}};
    const sequencer = new Sequencer({sequence: lead, loop: true, clock, musicalTime: time as never});
    expect(sequencer.describePorts().map(port => `${port.kind}/${port.direction}/${port.id}`)).toEqual(
      ['message/input/control', 'note/output/notes', 'message/output/events', 'message/output/done']);
    expect(sequencer.document.snapshot.sequence.tracks.map(track => track.id)).toEqual(['lead', 'fx']);
    expect(sequenceDocumentOf(sequencer)).toBe(sequencer.document);
    expect(sequencer.exportOptions()).toMatchObject({running: true, loop: true});
    sequencer.dispose();
    sequencer.dispose();
    expect(() => new Sequencer({clock})).toThrow(/needs the musical time of a Session/);
  });

  it('plays its note and message tracks on the Session and bangs at the end', async () => {
    const {runtime, printed, port, run} = setup();
    await runtime.restore(project({sequence: lead}, [print('events'), print('done')], [cord('a', 'events', 'events'), cord('b', 'done', 'done')]));
    const heard: NoteEvent[] = [];
    new NoteInputPort({accept: event => heard.push(event)}).connect(port<NoteOutputPort>('s', 'notes'));
    run(0.2);
    expect(heard).toEqual([]);
    await runtime.session!.play();
    const start = runtime.session!.clock.timeAt(0);
    run(start + 1.2);
    const at = (event: NoteEvent) => Number((event.time - start).toFixed(3));
    expect(heard.map(event => [event.gate, event.pitch.midi, at(event), event.velocity])).toEqual([
      ['on', 60, 0, 0.5], ['off', 60, 0.25, 0], ['on', 64, 0.5, 0.8], ['off', 64, 0.75, 0],
    ]);
    expect(heard.every(event => event.sourceId === 's')).toBe(true);
    expect(printed).toEqual(['events: fx cutoff 800', 'done: bang']);
  });

  it('loops, stops on a message and releases a held note when the Session pauses', async () => {
    const {runtime, port, send, run} = setup();
    await runtime.restore(project({loop: true, sequence: lead}));
    const heard: NoteEvent[] = [];
    new NoteInputPort({accept: event => heard.push(event)}).connect(port<NoteOutputPort>('s', 'notes'));
    await runtime.session!.play();
    const start = runtime.session!.clock.timeAt(0);
    run(start + 1.1);
    expect(heard.filter(event => event.gate === 'on').map(event => event.pitch.midi)).toEqual([60, 64, 60]);
    await runtime.session!.pause();
    expect(heard.at(-1)).toMatchObject({gate: 'off', pitch: {midi: 60}});
    expect(port<NoteOutputPort>('s', 'notes').held).toEqual([]);
    heard.length = 0;
    send('s', 'stop');
    await runtime.session!.play();
    run(start + 3);
    expect(heard).toEqual([]);
    expect(runtime.exportProject().modules[0]!.config).toMatchObject({running: false, loop: true});
  });

  it('builds a sequence from messages, lends its document and saves both in the project', async () => {
    const {runtime, send, errors} = setup();
    await runtime.restore(project({}));
    send('s', 'note lead 0 240 60 127');
    send('s', 'note lead 480 240 62');
    send('s', 'event fx 240 cutoff 800');
    send('s', 'length 960');
    send('s', 'note fx 0 1 60');
    send('s', 'tempo 90');
    expect(errors).toEqual(['Track fx holds message events, not note.', 'A sequencer does not understand tempo.']);
    const document = sequenceDocumentOf(runtime.getModule('s'))!;
    document.commit(current => insertEvents(current, 'lead', [{time: 720, duration: 120, value: 67}]));
    const saved = parseSequence(runtime.exportProject().modules[0]!.config.sequence);
    expect(saved.length).toBe(960);
    expect(saved.tracks.map(track => [track.id, track.kind, track.events.map(event => event.value)])).toEqual([
      ['lead', 'note', [{pitch: 60, velocity: 1}, {pitch: 62}, 67]],
      ['fx', 'message', ['cutoff 800']],
    ]);
    send('s', 'clear');
    expect(document.snapshot.sequence.tracks.map(track => track.events.length)).toEqual([0, 0]);
    expect(document.undo()).toBe(true);
    expect(document.snapshot.sequence.tracks[0]!.events).toHaveLength(3);
  });

  it('stays unresolved with the reason when its saved sequence does not read', async () => {
    const {runtime} = setup();
    const result = await runtime.restore(project({sequence: {schema: 'webmusic.sequence', version: 9, unit: 'ticks', tracks: []}}));
    expect(result.snapshot.unresolved.map(item => item.reason).join(' ')).toMatch(/version 9 is not supported/);
    expect(runtime.exportProject().modules[0]!.config.sequence).toMatchObject({version: 9});
  });
});
