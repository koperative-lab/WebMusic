// A project played on a real Session with a stand-in audio context: what its
// sequence, its note-value timer and the Session's own module send, each with
// the time it is for. The clock is the packages' own, which calls everything a
// little ahead, or one that calls when the time has come. Work done in one
// step of time is counted and capped, so that something which schedules itself
// without end is found, and does not hang the test.
import {vi} from 'vitest';
import {
  AudioMessageClock, ManualMessageClock, ModuleAudioEnvironment, ModuleProjectRuntime, NoteInputPort, ProjectPluginRegistry,
  parseMessage, parseModuleProject, staysScheduled, type Message, type NoteEvent, type NoteOutputPort, type ProjectPluginFactory,
} from '../src/module';
import type {ModuleSession} from '../src/session';
import {SessionControl} from '../src/message';
import {createSequence, type SequenceTrackInit} from '../src/sequence';
import {createKernelPlugins} from './kernel-plugins';
import {FakeContext} from './processor-fakes';

/** Quarter notes `q0`, `q1`… of a message track, 480 ticks apart. */
export const quarters = (count: number): SequenceTrackInit => ({id: 'fx', kind: 'message', events: Array.from({length: count}, (_, index) => ({time: index * 480, value: `q${index}`}))});

export interface SessionRigOptions {
  /** `ahead`: the audio clock, 50 ms early and at most every 15 ms. `due`: called when the time has come. */
  readonly clock?: 'ahead' | 'due';
  readonly tempo?: object;
  readonly tracks?: readonly SequenceTrackInit[];
  readonly length?: number;
  readonly sequence?: {readonly running?: boolean; readonly loop?: boolean};
  readonly metro?: {readonly interval?: string; readonly running?: boolean};
  /** Modules and cords beside the Session (`session`), the sequence (`seq`) and the timer (`metro`). */
  readonly modules?: readonly object[];
  readonly connections?: readonly object[];
  /** Plugins of those modules that the Kernel's own do not have. */
  readonly plugins?: readonly ProjectPluginFactory[];
  /** The most the clock is asked to schedule in one step of time. */
  readonly cap?: number;
  /** How far ahead of the page's clock, in seconds, the instrument has sounded already: what is taken back begins at least that much later, or is heard for a moment. Default 0. */
  readonly sounded?: number;
}

type Port<T> = {subscribe(listener: (value: T) => void): () => void};

/** What an instrument sounds of one note, on the clock: from when, and until when; and whether the note's source follows the Session. */
interface Voice { readonly midi: number; readonly from: number; to: number; readonly follows: boolean }

/**
 * An instrument as the packages' own are: it schedules a note for its time, or
 * at once where that has passed, takes only notes of the Session's generation
 * now, and lets go of all it has at a command to the Session, but at a rate
 * and a loop for the notes whose source follows it. What it has sounded by
 * `now` it cannot take back.
 */
function instrument(session: ModuleSession, now: () => number) {
  const voices: Voice[] = [], sounding = new Map<string, Voice>();
  const end = (id: string, at: number) => { const voice = sounding.get(id); if (voice) voice.to = Math.max(voice.from, at); sounding.delete(id); };
  session.scheduling.subscribe(event => {
    if (event.type !== 'invalidate') return;
    const goes = (voice: Voice) => !staysScheduled(voice, event.cause);
    // Also what is to end later is scheduled, and goes.
    for (const voice of voices) if (goes(voice) && voice.to > now()) voice.to = Math.max(voice.from, now());
    for (const [id, voice] of sounding) if (goes(voice)) sounding.delete(id);
  });
  const input = new NoteInputPort({accept: (event: NoteEvent) => {
    const at = Math.max(now(), event.time);
    if (event.gate !== 'on') { end(event.occurrenceId, event.gate === 'cancel' ? now() : at); return; }
    if (event.epoch !== session.scheduling.epoch) return;
    const voice = {midi: event.pitch.midi, from: at, to: Infinity, follows: event.follows === true};
    voices.push(voice); sounding.set(event.occurrenceId, voice);
  }});
  return {input, voices};
}
const round = (value: number) => Math.round(value * 1000) / 1000 || 0;
/** A time as it is heard: a clock that calls when due calls up to a step late. */
export const hundredths = (value: number) => Math.round(value * 100) / 100 || 0;
const rigs: (() => void)[] = [];
/** End every rig made since the last call: for `afterEach`. */
export function endRigs(): void { for (const end of rigs.splice(0)) end(); vi.useRealTimers(); }

/** Make the project; nothing plays yet. */
export async function sessionRig(options: SessionRigOptions = {}) {
  vi.useFakeTimers();
  const audio = new FakeContext();
  audio.state = 'running';
  audio.currentTime = 0;
  const errors: string[] = [];
  const clock = options.clock === 'due' ? new ManualMessageClock(0, error => errors.push(String(error)))
    : new AudioMessageClock(audio as unknown as BaseAudioContext, {onError: error => errors.push(String(error))});
  const cap = options.cap ?? 200;
  const work = {inStep: 0, most: 0, spun: false};
  const schedule = clock.schedule.bind(clock);
  clock.schedule = (time, callback) => {
    work.most = Math.max(work.most, ++work.inStep);
    if (work.inStep > cap) { work.spun = true; throw new Error('Scheduled without end.'); }
    return schedule(time, callback);
  };
  const plugins = new ProjectPluginRegistry();
  for (const plugin of createKernelPlugins({clock: () => clock, onError: error => errors.push(error instanceof Error ? error.message : String(error))})) plugins.register(plugin);
  for (const plugin of options.plugins ?? []) plugins.register(plugin);
  const runtime = new ModuleProjectRuntime({audio: new ModuleAudioEnvironment({context: audio as unknown as BaseAudioContext}), plugins});
  rigs.push(() => { runtime.dispose(); if (clock instanceof AudioMessageClock) clock.dispose(); });
  await runtime.restore(parseModuleProject({schema: 'webmusic.module-project', version: 1, id: 'rig', contexts: [{id: 'root'}],
    session: {positionSeconds: 0, rate: 1, tempo: {bpm: 120, beatsPerBar: 4, beatUnit: 4, ...options.tempo}},
    modules: [
      {id: 'session', contextId: 'root', plugin: {id: SessionControl.type, version: '1.0.0'}, config: {}},
      {id: 'seq', contextId: 'root', plugin: {id: 'webmusic.sequencer', version: '1.0.0'}, config: {...options.sequence,
        sequence: createSequence({tracks: options.tracks ?? [quarters(8)], ...(options.length === undefined ? {} : {length: options.length})})}},
      {id: 'metro', contextId: 'root', plugin: {id: 'webmusic.metro', version: '1.0.0'}, config: {interval: '4n', running: true, ...options.metro}},
      ...options.modules ?? [],
    ], connections: options.connections ?? []}));
  const session = runtime.session!;
  /** An output of a module, by its ID. */
  const port = <T>(module: string, id: string) => runtime.getModule(module)!.ports!().find(item => item.id === id && item.direction !== 'input') as unknown as T;
  /** Each output's log: what was sent, and the clock time it is for. */
  const logs = new Map<string, {text: string; time: number; at: number}[]>();
  const listen = (module: string, id: string, name = id) => {
    const entries: {text: string; time: number; at: number}[] = [];
    logs.set(name, entries);
    port<Port<Message>>(module, id).subscribe(value => entries.push({text: String(value.atoms.at(-1)?.value ?? value.selector), time: value.time!, at: audio.currentTime}));
  };
  listen('seq', 'events', 'fx'); listen('seq', 'done'); listen('metro', 'ticks');
  for (const name of ['bar', 'beat', 'start', 'stop', 'loop']) listen('session', name);
  const notes: {text: string; time: number; at: number}[] = [];
  logs.set('notes', notes);
  new NoteInputPort({accept: (event: NoteEvent) => { notes.push({text: `${event.gate} ${event.pitch.midi}`, time: event.time, at: audio.currentTime}); }}).connect(port<NoteOutputPort>('seq', 'notes'));
  const synth = instrument(session, () => audio.currentTime + (options.sounded ?? 0));
  synth.input.connect(port<NoteOutputPort>('seq', 'notes'));
  let origin = 0;
  /** Move time on by `seconds`, as the clock sees it. */
  const step = async (seconds: number) => {
    work.inStep = 0;
    audio.currentTime += seconds;
    if (clock instanceof ManualMessageClock) clock.advance(audio.currentTime); else clock.tick();
    // A command to the Session is done by the time the clock goes on, however many turns its promises take.
    for (let turn = 0; turn < 16; turn++) await Promise.resolve();
  };
  return {
    audio, clock, runtime, session, errors, work, port, listen, step,
    /** Start, and count the times of the logs from here: position 0, or where it starts, is at 0. */
    async play() { await session.play(); origin = session.scheduling.snapshot.originTime; },
    /** Let time go on until `to` seconds after the start, in steps of 5 ms unless told otherwise. */
    async run(to: number, by = 0.005) { while (audio.currentTime < origin + to - 1e-9 && !work.spun) await step(Math.min(by, origin + to - audio.currentTime)); },
    /** The time now, from the start. */
    now: () => audio.currentTime - origin,
    /** When it started, on the clock. */
    started: () => origin,
    async send(module: string, text: string, time?: number) {
      const input = runtime.getModule(module)!.ports!().find(item => item.direction === 'input') as unknown as {receive(value: Message): void};
      input.receive(time === undefined ? parseMessage(text) : {...parseMessage(text), time: origin + time});
      for (let turn = 0; turn < 8; turn++) await Promise.resolve();
    },
    /** What was sent since the last call, as `text@time`, or only the times. */
    log: (name: string) => logs.get(name)!.splice(0).map(entry => `${entry.text}@${round(entry.time - origin)}`),
    times: (name: string) => logs.get(name)!.splice(0).map(entry => round(entry.time - origin)),
    /** The largest distance, in seconds, between when something was sent and the time it is for. */
    lateness: (name: string) => Math.max(0, ...logs.get(name)!.map(entry => entry.at - entry.time)),
    exact: (name: string) => logs.get(name)!.map(entry => entry.time - origin),
    /** What was sent, with the clock time it is for and the one it was sent at. */
    raw: (name: string) => logs.get(name)!,
    /** Let the instrument play what another module sends. */
    hear: (module: string, id = 'notes') => { synth.input.connect(port<NoteOutputPort>(module, id)); },
    /** What an instrument sounds of the notes, as `pitch@from-to` in hundredths of a second: nothing of one that was taken back before it began. */
    heard: () => synth.voices.filter(voice => voice.to > voice.from + 1e-6).map(voice => `${voice.midi}@${hundredths(voice.from - origin)}-${hundredths(voice.to - origin)}`),
  };
}
