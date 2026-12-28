import {afterEach, describe, expect, it, vi} from 'vitest';
import {TimingJudge, SessionControl} from '@webmusic/kernel/message';
import {ManualMessageClock, ModuleAudioEnvironment, ModuleContext, type NoteEvent, AudioMessageClock, parseMessage} from '@webmusic/kernel/module';
import {SessionTransport} from '@webmusic/kernel/session';
import {Duration, NoteId, PartId, Pitch, Rational, ScoreBuilder, VoiceId, type Score, type ScoreDocumentSnapshot, type ScoreDocumentSource} from '../../src/core';
import {ScorePlayer} from '../../src/play/headless/score-player';
import {ScorePlayerModule} from '../../src/play/headless/score-module';
import {Sound, SoundModule} from '../../src/play/headless';
import type {HeadlessSynth} from '../../src/play/headless/audio-contracts';
import {FakeAudioContext} from '../../../../test/web-audio';

function score(notes: Array<{start: number; duration: number; midi?: number; id?: string; velocity?: number}> = [{start: 0, duration: 1}]) {
  const builder = new ScoreBuilder();
  const part = builder.addPart({id: PartId('part'), name: 'Part'});
  builder.addTempo({atQuarters: Rational.ZERO, bpm: 120});
  for (const note of notes) builder.addNote(part, {
    id: note.id ? NoteId(note.id) : builder.newNoteId(), voice: VoiceId('voice'), pitch: Pitch.fromMidi(note.midi ?? 60),
    onsetQuarters: Rational.ZERO, duration: Duration.quarter(),
    performed: {onsetSec: note.start, durationSec: note.duration, velocity: note.velocity ?? 100},
  });
  return builder.build();
}

/** A document source for tests: one content, replaced whole. */
class Document implements ScoreDocumentSource {
  private value: ScoreDocumentSnapshot;
  private readonly listeners = new Set<(snapshot: ScoreDocumentSnapshot) => void>();
  constructor(content: Score) { this.value = Object.freeze({documentId: 'document', documentRevision: 0, contentId: 'content-0', content, status: 'ready'}); }
  getSnapshot(): ScoreDocumentSnapshot { return this.value; }
  subscribe(listener: (snapshot: ScoreDocumentSnapshot) => void): () => void { this.listeners.add(listener); listener(this.value); return () => { this.listeners.delete(listener); }; }
  replace(content: Score): void {
    const revision = this.value.documentRevision + 1;
    this.value = Object.freeze({documentId: 'document', documentRevision: revision, contentId: `content-${revision}`, content, status: 'ready'});
    for (const listener of [...this.listeners]) listener(this.value);
  }
}
const flush = async () => { for (let index = 0; index < 20; index++) await Promise.resolve(); };

function fixture(options: {offset?: number; scale?: number; lookahead?: number; notes?: Parameters<typeof score>[0]; scheduled?: boolean; retiming?: boolean} = {}) {
  let now = 0;
  let state: AudioContextState = 'running';
  const context = {} as AudioContext;
  const param = () => ({value: 1, setValueAtTime() {}, cancelScheduledValues() {}});
  const node = () => ({context, gain: param(), pan: param(), connect(destination: unknown) { return destination; }, disconnect() {}});
  Object.defineProperties(context, {currentTime: {get: () => now}, state: {get: () => state}});
  Object.assign(context, {destination: node(), createGain: node, createStereoPanner: node,
    resume: vi.fn(async () => { state = 'running'; }), close: vi.fn()});
  const ons: Array<{handle: number; midi: number; time: number; duration: number}> = [];
  const cancel = vi.fn(), off = vi.fn(), retime = vi.fn();
  let sequence = 0, tick: (() => void) | undefined;
  const synth: HeadlessSynth = {
    supportsScheduledCancellation: options.scheduled !== false,
    supportsScheduledDuration: options.scheduled !== false,
    supportsScheduledRetiming: options.retiming !== false,
    connect: () => () => {},
    noteOn(midi, _velocity, time, duration) { const handle = ++sequence; ons.push({handle, midi, time, duration}); return handle; },
    noteOffById: off, cancelScheduledNote: cancel, retimeScheduledNote: retime,
  };
  const source = score(options.notes);
  const player = new ScorePlayer(source, {audioContext: context, synth, lookaheadSeconds: options.lookahead ?? 0.25,
    createTickSource: () => ({get running() { return tick !== undefined; }, workerBacked: false, start(callback) { tick = callback; }, stop() { tick = undefined; }, dispose() { tick = undefined; }})});
  const session = new SessionTransport(() => now, {leadInSeconds: 0.1, driftCheckIntervalMs: 0});
  const audio = new ModuleAudioEnvironment({context});
  const scope = new ModuleContext({id: 'test-session', audio, session});
  const module = new ScorePlayerModule(source, {context: scope, player, offsetSeconds: options.offset, positionScale: options.scale});
  const clean = () => { module.dispose(); session.dispose(); player.dispose(); audio.dispose(); };
  cleanups.push(clean);
  return {player, module, session, context, ons, cancel, off, retime,
    at(time: number) { now = time; tick?.(); }, betweenTicks(time: number) { now = time; }, suspend() { state = 'suspended'; },
    resume() { state = 'running'; tick?.(); }};
}

const cleanups: Array<() => void> = [];
afterEach(() => { for (const clean of cleanups.splice(0).reverse()) clean(); vi.useRealTimers(); });

describe('Score consumes one Session scheduling authority', () => {
  it('gives out its notes as a stream: each as it is committed to the synth, with the time it sounds and its gate (DEC-143)', async () => {
    const f = fixture({notes: [{start: 0.1, duration: 0.1, midi: 62}, {start: 0.6, duration: 0.2, midi: 64}], lookahead: 0.4});
    const heard: string[] = [];
    const port = f.module.ports().find(item => item.id === 'scored') as unknown as {subscribe(listener: (event: {gate: string; pitch: {midi: number}; time: number}) => void): () => void};
    port.subscribe(event => heard.push(`${event.gate} ${event.pitch.midi}@${Math.round(event.time * 1000)}`));
    await f.session.play();
    f.at(0.3);
    f.at(0.5);
    // What the stream gives out is what the synth was given, and when.
    const synth = f.ons.map(note => [`on ${note.midi}@${Math.round(note.time * 1000)}`, `off ${note.midi}@${Math.round((note.time + note.duration) * 1000)}`]).flat();
    expect(heard).toEqual(synth);
    expect(heard.slice(0, 2)).toEqual(['on 62@200', 'off 62@300']);
  });

  it('gives the softest note of MIDI its own velocity, not the loudest one', async () => {
    const f = fixture({notes: [1, 2, 127].map((velocity, index) => ({start: index / 10, duration: 0.1, velocity})), lookahead: 0.5});
    const stream: number[] = [], player: number[] = [];
    f.module.scored.subscribe(event => { if (event.gate === 'on') stream.push(event.velocity); });
    f.player.onScheduledNote(note => player.push(note.velocity));
    await f.session.play();
    expect(stream).toEqual([1 / 127, 2 / 127, 1]);
    expect(player).toEqual(stream);
  });

  it('gives each note of the stream the audio clock\'s axis and the epoch it was scheduled in, so a seek tells old notes from new (DEC-192)', async () => {
    const f = fixture({notes: [{start: 0.1, duration: 0.1, midi: 62}, {start: 0.6, duration: 0.2, midi: 64}], lookahead: 0.2});
    const heard: NoteEvent[] = [];
    f.module.scored.subscribe(event => heard.push(event));
    await f.session.play();
    f.at(0.1);
    const first = f.session.scheduling.epoch;
    expect(first).toBeGreaterThan(0);
    expect(heard.map(event => [event.gate, event.pitch.midi, event.axis, event.epoch])).toEqual([
      ['on', 62, 'audio-context-seconds', first], ['off', 62, 'audio-context-seconds', first]]);
    await f.session.seek(0);
    f.at(0.3);
    const second = f.session.scheduling.epoch;
    expect(second).toBeGreaterThan(first);
    const again = heard.slice(2);
    expect(again.map(event => event.pitch.midi)).toContain(62);
    expect(again.every(event => event.epoch === second)).toBe(true);
  });

  it('plays a sound module from the stream, before and after a seek (DEC-192)', async () => {
    const f = fixture({notes: [{start: 0.1, duration: 0.1, midi: 62}], lookahead: 0.2});
    const audio = new FakeAudioContext(), environment = new ModuleAudioEnvironment({context: audio.native});
    const sound = new SoundModule(Sound.wavetable({real: [0, 1], imag: [0, 0]}), {soundOwnership: 'owned', context: new ModuleContext({id: 'sound', audio: environment, session: f.session})});
    cleanups.push(() => { sound.dispose(); environment.dispose(); });
    const failures: unknown[] = [];
    f.module.scored.subscribe(event => { try { sound.notes.accept(event); } catch (error) { failures.push(error); } });
    await f.session.play();
    f.at(0.1);
    expect(audio.createOscillator).toHaveBeenCalledTimes(1);
    await f.session.seek(0);
    f.at(0.3);
    expect(audio.createOscillator).toHaveBeenCalledTimes(2);
    expect(failures).toEqual([]);
  });

  it('says which notes it takes up in their middle: after a pause, a seek, and at each pass of a loop that begins inside one', async () => {
    const f = fixture({notes: [{start: 0, duration: 1, midi: 60}, {start: 0.4, duration: 0.3, midi: 62}], lookahead: 0.05, retiming: false});
    const heard: string[] = [];
    f.module.scored.subscribe(event => { if (event.gate === 'on') heard.push(`${event.pitch.midi}${event.continued ? ' goes on' : ''}`); });
    await f.session.play();
    for (const time of [0.1, 0.3, 0.5]) f.at(time);
    expect(heard).toEqual(['60', '62']);
    f.at(0.52); // 20 ms into the second note, which has as good as only begun
    await f.session.pause();
    f.at(0.7);
    await f.session.play();
    f.at(0.78);
    expect(heard.slice(2)).toEqual(['60 goes on', '62']);
    f.at(0.805);
    await f.session.setRate(0.5);
    expect(heard.slice(4)).toEqual(['60 goes on', '62']);
    await f.session.seek(0.6);
    f.at(0.9);
    expect(heard.slice(6)).toEqual(['60 goes on', '62 goes on']);
    await f.session.setRate(1);
    await f.session.setLoop({startSeconds: 0.2, endSeconds: 0.5});
    f.at(1);
    heard.length = 0;
    for (let time = 1; time < 2.4; time += 0.02) f.at(time);
    expect(heard.length).toBeGreaterThan(6);
    expect(heard).toEqual(heard.map((_, index) => index % 2 ? '62' : '60 goes on'));
  });

  /** A judge that hears what a fixture's score is given out as, on a clock that runs with it. */
  function judging(f: ReturnType<typeof fixture>) {
    const clock = new ManualMessageClock(0), judge = new TimingJudge({clock, session: f.session, match: 'pitch'}), results: string[] = [];
    judge.activate();
    cleanups.push(() => judge.dispose());
    judge.expected.connect(f.module.scored);
    judge.outputs.result.subscribe((value: {selector: string; atoms: readonly {value: unknown}[]}) => results.push(`${value.selector} ${value.atoms[0]!.value}`));
    const run = (from: number, to: number) => { for (let time = from; time < to - 1e-9; time += 0.01) { f.at(time); clock.advance(time); } f.at(to); clock.advance(to); };
    const press = (midi: number, time: number) => judge.played.accept({occurrenceId: `${time}`, sourceId: 'keys', pitch: {midi}, velocity: 1, gate: 'on', axis: 'audio-context-seconds', time, epoch: 0});
    return {clock, judge, results, run, press};
  }

  it('is judged once a note, whether the Session pauses just before one, changes its rate or plays through a loop (DEC-143)', async () => {
    const notes = [{start: 0, duration: 0.9, midi: 60}, {start: 0.5, duration: 0.2, midi: 62}, {start: 1, duration: 0.2, midi: 64}];
    const f = fixture({notes, lookahead: 0.1}), {clock, judge, results, run, press} = judging(f);
    await f.session.play();
    const start = f.session.clock.timeAt(0);
    run(0, start);
    press(60, start);
    run(start, start + 0.48); // the second note is announced, and played already
    press(62, start + 0.48);
    await f.session.pause();
    run(start + 0.48, start + 3);
    expect(results).toEqual(['hit 60', 'hit 62']);
    await f.session.play();
    run(start + 3, f.session.clock.timeAt(0.95)); // the third is announced, and not played
    await f.session.setRate(0.8);
    await f.session.setRate(0.6);
    const third = f.session.clock.timeAt(1);
    run(clock.now(), third);
    press(64, third + 0.02);
    run(third, third + 0.3);
    expect(results).toEqual(['hit 60', 'hit 62', 'hit 64']);
    expect(judge.params.get('accuracy')!.snapshot.baseValue).toBe(1);
    // A loop that begins inside the first note expects the second alone, once a pass.
    results.length = 0;
    await f.session.setRate(1);
    await f.session.seek(0.3);
    await f.session.setLoop({startSeconds: 0.3, endSeconds: 0.8});
    const loop = clock.now();
    run(loop, loop + 1.9);
    expect(results).toEqual(['miss 62', 'miss 62', 'miss 62']);
  });

  it('is judged once a note that had only just begun at a pause and that the score takes up again after it (DEC-143)', async () => {
    const notes = [{id: 'first', start: 0.5, duration: 0.4, midi: 60}, {id: 'second', start: 1, duration: 0.2, midi: 62}];
    for (const played of ['before the pause', 'after it', 'never']) for (const pauses of [[1], [0.04], [0.04, 1]]) {
      const f = fixture({notes, lookahead: 0.1}), {clock, results, run, press} = judging(f), begins: string[] = [];
      f.module.scored.subscribe(event => { if (event.gate === 'on' && !event.continued) begins.push(event.noteId!); });
      await f.session.play();
      run(0, f.session.clock.timeAt(0.505));
      if (played === 'before the pause') press(60, clock.now());
      run(clock.now(), f.session.clock.timeAt(0.51));
      for (const [index, pause] of pauses.entries()) {
        if (index) run(clock.now(), clock.now() + 0.05); // paused again before the music goes on
        await f.session.pause();
        run(clock.now(), clock.now() + pause);
        expect(results).toEqual(played === 'before the pause' ? ['hit 60'] : []); // the music stands still, and the window with it
        await f.session.play();
      }
      const on = f.session.clock.timeAt(0.51);
      run(clock.now(), on + 0.03);
      if (played === 'after it') press(60, on + 0.03);
      run(clock.now(), f.session.clock.timeAt(0.95));
      expect(begins, `${played} ${pauses}`).toEqual(['first', ...pauses.map(() => 'first'), 'second']);
      expect(results, `${played} ${pauses}`).toEqual([played === 'never' ? 'miss 60' : 'hit 60']);
    }
  });

  it('is judged once a note in which the music stands still for a stream beside the score, and that goes on with it (DEC-143)', async () => {
    const notes = [{id: 'first', start: 0.5, duration: 0.4, midi: 60}, {id: 'second', start: 1, duration: 0.2, midi: 62}];
    for (const played of [true, false]) {
      const f = fixture({notes, lookahead: 0.1}), {clock, results, run, press} = judging(f), begins: string[] = [];
      f.module.scored.subscribe(event => { if (event.gate === 'on') begins.push(`${event.noteId}${event.continued ? ' goes on' : ''}`); });
      let from = 0, since = 0, asked = false, waiting = false;
      const heard = () => from + (asked && !waiting ? clock.now() - since : 0), put = (position: number) => { from = position; since = clock.now(); };
      const lease = f.session.register({play: async () => { put(heard()); asked = true; }, pause: () => { put(heard()); asked = false; }, stop: () => { put(0); asked = false; }, seek: put,
        get running() { return asked; }, get waiting() { return waiting; }, get position() { return heard(); }}, {axis: 'stream', durationSeconds: 10, ended: () => false});
      await f.session.play();
      run(0, f.session.clock.timeAt(0.51));
      if (played) press(60, clock.now());
      put(heard()); waiting = true; lease.refresh();
      expect(f.session.snapshot).toMatchObject({paused: true, waiting: true});
      run(clock.now(), clock.now() + 1);
      expect(results).toEqual(played ? ['hit 60'] : []); // the music stands still, and the window with it
      put(from); waiting = false;
      run(clock.now(), clock.now() + 0.05); // it sounds again, and everything goes on with it
      lease.refresh();
      await flush();
      expect(f.session.snapshot).toMatchObject({paused: false, waiting: false});
      run(clock.now(), f.session.clock.timeAt(0.95));
      expect(begins).toEqual(['first', 'first goes on', 'second']);
      expect(results).toEqual([played ? 'hit 60' : 'miss 60']);
    }
  });

  it('is judged once the note a score starts on, where the Session is paused before the music starts (DEC-143)', async () => {
    const f = fixture({notes: [{start: 0, duration: 0.2, midi: 60}], lookahead: 0.1}), {clock, results, run, press} = judging(f);
    await f.session.play();
    run(0, 0.05); // the note is announced for 100 ms after the start was asked for
    await f.session.pause();
    run(clock.now(), clock.now() + 1);
    expect(results).toEqual([]);
    await f.session.play();
    const start = f.session.clock.timeAt(0);
    run(clock.now(), start + 0.02);
    press(60, start + 0.02);
    run(clock.now(), start + 0.5);
    expect(results).toEqual(['hit 60']);
  });

  it('is judged once a note that an edit moves while it plays, for the stream names each by its ID in the score (DEC-143)', async () => {
    const notes = [{id: 'first', start: 0, duration: 0.2, midi: 60}, {id: 'second', start: 0.5, duration: 0.2, midi: 62}, {id: 'third', start: 1.5, duration: 0.2, midi: 62}];
    const f = fixture({notes, lookahead: 0.1}), {clock, results, run, press} = judging(f), document = new Document(score(notes));
    const names: string[] = [];
    f.module.scored.subscribe(event => { if (event.gate === 'on') names.push(event.noteId!); });
    f.module.setDocumentSource(document);
    await flush();
    await f.session.play();
    const start = f.session.clock.timeAt(0);
    run(0, start);
    press(60, start);
    run(start, start + 0.45);
    press(62, start + 0.45); // 50 ms early
    document.replace(score([notes[0]!, {...notes[1]!, start: 0.8, midi: 64}, notes[2]!]));
    await flush();
    expect(f.session.snapshot.paused).toBe(true);
    await f.session.play();
    run(clock.now(), f.session.clock.timeAt(1.8));
    expect(names).toEqual(['first', 'second', 'second', 'third']);
    expect(results).toEqual(['hit 60', 'hit 62', 'miss 62']);
  });

  it('sends a note whose ID is blank as well, without a name', async () => {
    const f = fixture({notes: [{id: ' ', start: 0, duration: 0.2, midi: 60}, {id: 'second', start: 0.1, duration: 0.2, midi: 62}]}), heard: unknown[] = [];
    f.module.scored.subscribe(event => { if (event.gate === 'on') heard.push([event.pitch.midi, event.noteId]); });
    await f.session.play();
    expect(heard).toEqual([[60, undefined], [62, 'second']]);
  });

  it('maps non-unit rate and offset into one shared reference origin and rejects participant writes', async () => {
    const f = fixture({offset: 0.25, scale: 2});
    await f.session.setRate(1.5);
    await f.session.play();
    expect(f.ons).toHaveLength(1);
    expect(f.ons[0].time).toBeCloseTo(0.1);
    expect(f.ons[0].duration).toBeCloseTo(0.25);
    expect(f.player.clock.state.originTime).toBe(f.session.clock.state.originTime);
    expect(f.player.clock.state.originPosition).toBe(0.25);
    expect(f.player.rate).toBe(3);
    f.at(0.2);
    expect(f.player.nominalSeconds).toBeCloseTo(0.55);
    await expect(f.player.play()).rejects.toThrow(/owned by its Session/);
    expect(() => f.player.setRate(2)).toThrow(/owned by its Session/);
    expect(() => f.player.pause()).toThrow(/owned by its Session/);
    expect(f.session.clock.rate).toBe(1.5);
  });

  it('keeps a loop to its notes where its edges are a rounding beside them', async () => {
    const f = fixture({notes: [{start: 0.1, duration: 0.2, midi: 60}, {start: 0.4, duration: 0.2, midi: 62}, {start: 0.6, duration: 0.2, midi: 64}], lookahead: 0.4});
    expect(0.1 + 0.2).toBeGreaterThan(0.3); // where the first note ends
    expect(0.2 * 3).toBeGreaterThan(0.6); // where the last begins
    await f.session.setLoop({startSeconds: 0.3, endSeconds: 0.2 * 3});
    await f.session.seek(0.3);
    const playing = f.session.play();
    f.at(0); await playing;
    for (const time of [0.2, 0.4]) f.at(time);
    expect(new Set(f.ons.map(({midi}) => midi))).toEqual(new Set([62]));
  });

  it('commits the next loop pass before the boundary, clipping and retriggering crossing notes', async () => {
    const f = fixture({lookahead: 0.45});
    await f.session.setLoop({startSeconds: 0, endSeconds: 0.2});
    await f.session.play();
    expect(f.ons.map((note) => note.time)).toEqual([0.1, 0.30000000000000004]);
    for (const note of f.ons) expect(note.duration).toBeCloseTo(0.2);
    const origin = f.session.clock.state.originTime;
    f.at(0.31);
    expect(f.ons.filter((note) => Math.abs(note.time - 0.3) < 1e-9)).toHaveLength(1);
    expect(f.player.nominalSeconds).toBeCloseTo(0.01);
    expect(f.session.clock.state.originTime).toBe(origin);
    expect(f.ons.some((note) => Math.abs(note.time - 0.5) < 1e-9)).toBe(true);
  });

  it('invalidates future occurrences before seek and rebuilds them from the new epoch', async () => {
    const f = fixture({notes: [{start: 0.1, duration: 0.1}, {start: 0.6, duration: 0.2}], lookahead: 0.4});
    await f.session.play();
    expect(f.ons).toHaveLength(1);
    const old = f.ons[0].handle;
    await f.session.seek(0.6);
    expect(f.cancel).toHaveBeenCalledWith(old, 0);
    expect(f.ons).toHaveLength(2);
    expect(f.ons[1].time).toBeCloseTo(f.session.clock.state.originTime);
    expect(f.ons[1].duration).toBeCloseTo(0.2);
    await f.session.pause();
    expect(f.player.isPlaying()).toBe(false);
    const count = f.ons.length;
    f.at(1);
    expect(f.ons).toHaveLength(count);
  });

  it('preserves a sounding native occurrence on rate edits while retracting future work', async () => {
    const f = fixture({notes: [{start: 0, duration: 1}, {start: 0.5, duration: 0.2}], lookahead: 0.8});
    const events = vi.fn(), scored: string[] = [];
    f.player.on('noteOn', events);
    f.module.scored.subscribe(event => scored.push(`${event.gate}${event.continued ? '~' : ''} ${Math.round(event.time * 100) / 100}`));
    await f.session.play();
    const current = f.ons[0].handle, future = f.ons[1].handle;
    f.at(0.2);
    expect(events).toHaveBeenCalledOnce();
    await f.session.setRate(2);
    expect(f.cancel).not.toHaveBeenCalledWith(current, expect.anything());
    expect(f.cancel).toHaveBeenCalledWith(future, 0.2);
    expect(f.retime).toHaveBeenCalledWith(current, 0.65);
    expect(f.ons).toHaveLength(3);
    expect(f.ons[2].time).toBeCloseTo(0.4);
    expect(events).toHaveBeenCalledOnce();
    // An instrument behind the stream has let go of it, and is given what is left of it, with its new end.
    expect(scored).toEqual(['on 0.1', 'off 1.1', 'on 0.6', 'off 0.8', 'on~ 0.2', 'off 0.65', 'on 0.4', 'off 0.5']);
  });

  it('is heard by instruments behind the stream through another rate, and falls silent with a pause', async () => {
    const f = fixture({notes: [{start: 0, duration: 4}], lookahead: 0.1}), audio = new FakeAudioContext();
    const sound = Sound.oscillator({releaseSeconds: 0.1}), environment = new ModuleAudioEnvironment({context: audio.native});
    const instrument = new SoundModule(sound, {context: new ModuleContext({id: 'other', audio: environment, session: f.session})});
    cleanups.push(() => { instrument.dispose(); sound.dispose(); });
    instrument.prepare();
    instrument.notes.connect(f.module.scored);
    const at = (time: number) => { audio.currentTime = time; f.at(time); };
    const ends = () => audio.createOscillator.mock.results.map(({value}) => Math.round(value.stop.mock.lastCall![0] * 100) / 100);
    await f.session.play();
    at(0.05);
    at(1.1);
    await f.session.setRate(2);
    // The one before is released, and the one that takes over sounds to the new end.
    expect(ends()).toEqual([1.2, 2.7]);
    at(2);
    await f.session.pause();
    expect(ends()).toEqual([1.2, 2.1]);
  });

  it('plays on what sounds when a loop is set, moved or let go, to where the loop cuts it, and begins again where that puts playback elsewhere', async () => {
    const f = fixture({notes: [{start: 0, duration: 3, midi: 60}, {start: 0.7, duration: 0.2, midi: 61}], lookahead: 0.1});
    const scored: string[] = [];
    f.module.scored.subscribe(event => scored.push(`${event.gate} ${event.pitch.midi}@${Math.round(event.time * 100) / 100}`));
    await f.session.play();
    f.at(0.05);
    // Half a second in, after a lead-in of a tenth.
    f.at(0.6);
    await f.session.setLoop({startSeconds: 0, endSeconds: 2});
    f.at(0.65);
    await f.session.setLoop(null);
    expect(f.ons.map(({midi, time}) => `${midi}@${time}`)).toEqual(['60@0.1']);
    expect(f.cancel).not.toHaveBeenCalled();
    expect(f.retime.mock.calls.map(([handle, end]) => [handle, Math.round((end as number) * 1e6) / 1e6])).toEqual([[f.ons[0]!.handle, 2.1], [f.ons[0]!.handle, 3.1]]);
    // An instrument behind the stream has let go of the note at each command, and is given it again.
    expect(scored).toEqual(['on 60@0.1', 'off 60@3.1', 'on 60@0.6', 'off 60@2.1', 'on 60@0.65', 'off 60@3.1']);
    // At 0.6 s the loop has playback at its start.
    f.at(0.7);
    await f.session.setLoop({startSeconds: 0, endSeconds: 0.6});
    expect(f.cancel).toHaveBeenLastCalledWith(f.ons[0]!.handle, 0.7);
    expect(f.ons.filter(({midi}) => midi === 60).map(({time}) => time)).toEqual([0.1, 0.7]);
  });

  it('rebuilds active custom-backend gates when precise retiming was not explicitly promised', async () => {
    const f = fixture({retiming: false});
    await f.session.play();
    const old = f.ons[0].handle;
    f.at(0.2);
    await f.session.setRate(2);
    expect(f.cancel).toHaveBeenCalledWith(old, 0.2);
    expect(f.retime).not.toHaveBeenCalled();
    expect(f.ons).toHaveLength(2);
    expect(f.ons[1].time).toBeCloseTo(0.2);
    expect(f.ons[1].duration).toBeCloseTo(0.45);
  });

  it('keeps onset observations on the frozen audio clock and reports callback backends honestly', async () => {
    vi.useFakeTimers();
    const f = fixture({scheduled: false});
    const noteOn = vi.fn();
    f.player.on('noteOn', noteOn);
    await f.session.play();
    expect(f.ons).toHaveLength(0);
    expect(f.player.schedulingCapabilities.attacks).toBe('callback');
    expect(f.player.schedulingCapabilities.releases).toBe('callback');
    expect(f.player.schedulingCapabilities.cancellation).toBe('pitch');
    f.suspend();
    vi.advanceTimersByTime(1000);
    f.at(0.1);
    expect(noteOn).not.toHaveBeenCalled();
    f.resume();
    expect(f.ons).toHaveLength(1);
    expect(noteOn).toHaveBeenCalledOnce();
    f.module.dispose();
    const count = f.ons.length;
    f.at(2);
    expect(f.ons).toHaveLength(count);
    expect(f.context.close).not.toHaveBeenCalled();
  });

  /** What a player tells while its Session goes on in steps of 25 ms. */
  const told = (f: ReturnType<typeof fixture>) => {
    const events: string[] = [];
    f.player.on('noteOn', note => events.push(`on ${note.pitch.midi}`));
    f.player.on('noteOff', note => events.push(`off ${note.pitch.midi}`));
    f.player.on('end', () => events.push('end'));
    let step = 0;
    return {events, until: async (seconds: number) => { while (step * 0.025 < seconds - 1e-9) { f.at(++step * 0.025); await flush(); } }};
  };

  it('strikes a note that began and ended between two ticks at the next one, for its whole length, where the synth plays when it is told to', async () => {
    const f = fixture({scheduled: false, lookahead: 0.1, notes: [{start: 0, duration: 0.2, midi: 60}, {start: 0.055, duration: 0.01, midi: 36}, {start: 0.31, duration: 0.01, midi: 62}]});
    const {events, until} = told(f), scored: string[] = [];
    f.module.scored.subscribe(event => scored.push(`${event.gate} ${event.pitch.midi}@${Math.round(event.time * 1000)}`));
    await f.session.play();
    await until(0.6);
    expect(f.ons.map(({midi, time, duration}) => [midi, Math.round(time * 1000), Math.round(duration * 1000)])).toEqual([[60, 100, 200], [36, 175, 10], [62, 425, 10]]);
    // Let go where its length ends behind the late attack.
    expect(f.off.mock.calls.map(([handle, time]) => [handle, Math.round((time as number) * 1000)])).toEqual([[2, 185], [1, 300], [3, 435]]);
    expect(scored).toEqual(['on 60@100', 'off 60@300', 'on 36@175', 'off 36@185', 'on 62@425', 'off 62@435']);
    // The last one is shorter than a tick, and the end comes behind it, once.
    expect(events).toEqual(['on 60', 'on 36', 'off 36', 'off 60', 'on 62', 'off 62', 'end']);
  });

  it('tells the begin and the end of such a note once where the synth has had it since it was planned', async () => {
    const f = fixture({lookahead: 0.1, notes: [{start: 0, duration: 0.2, midi: 60}, {start: 0.055, duration: 0.01, midi: 36}, {start: 0.31, duration: 0.01, midi: 62}]});
    const {events, until} = told(f);
    await f.session.play();
    await until(0.6);
    expect(f.ons.map(({midi, time}) => [midi, Math.round(time * 1000)])).toEqual([[60, 100], [36, 155], [62, 410]]);
    expect(events).toEqual(['on 60', 'on 36', 'off 36', 'off 60', 'on 62', 'off 62', 'end']);
    expect([f.off.mock.calls.length, f.cancel.mock.calls.length]).toEqual([0, 0]);
  });

  it.each([true, false])('has such a note in every pass of a loop, planned ahead: %s', async (scheduled) => {
    const f = fixture({scheduled, lookahead: 0.1, notes: [{start: 0.03, duration: 0.01, midi: 36}, {start: 0.1, duration: 0.2, midi: 60}]});
    const {events, until} = told(f);
    await f.session.setLoop({startSeconds: 0, endSeconds: 0.2});
    await f.session.play();
    await until(0.7);
    expect(events).toEqual(Array.from({length: 3}, () => ['on 36', 'off 36', 'on 60', 'off 60']).flat());
    expect(f.ons.filter(({midi, time}) => midi === 36 && time < 0.7)).toHaveLength(3);
  });

  it.each(['seek', 'pause', 'loop'] as const)('strikes nothing of what a %s has taken back', async (command) => {
    const f = fixture({scheduled: false, lookahead: 0.1, notes: [{start: 0.055, duration: 0.01, midi: 36}, {start: 1, duration: 0.2, midi: 60}]});
    const {events, until} = told(f);
    await f.session.play();
    await until(0.15);
    // The note has gone by, and no tick has found it.
    f.betweenTicks(0.17);
    if (command === 'seek') await f.session.seek(0.5);
    else if (command === 'pause') f.session.pause();
    else await f.session.setLoop({startSeconds: 0.5, endSeconds: 0.9});
    f.at(0.17);
    expect([f.ons, events]).toEqual([[], []]);
  });

  it('strikes no note long after its time, as where the page stood still', async () => {
    const f = fixture({scheduled: false, lookahead: 0.1, notes: [{start: 0.055, duration: 0.01, midi: 36}, {start: 1, duration: 0.2, midi: 60}]});
    const {events, until} = told(f);
    await f.session.play();
    await until(0.15);
    f.at(1);
    expect([f.ons, events]).toEqual([[], []]);
  });

  it('preload leaves a suspended context alone and play activates it before establishing the origin', async () => {
    const f = fixture();
    f.suspend();
    await f.session.preload();
    expect(f.context.resume).not.toHaveBeenCalled();
    expect(f.ons).toHaveLength(0);
    await f.session.play();
    expect(f.context.resume).toHaveBeenCalledOnce();
    expect(f.ons[0].time).toBeCloseTo(0.1);
  });

  it('applies a document revision to a Session follower: the Session pauses, keeps its position, and plays the new notes from there (DEC-086)', async () => {
    const f = fixture({notes: [{start: 0, duration: 4, midi: 60}]});
    await f.session.play();
    f.at(0.6);
    expect(f.ons.map(note => note.midi)).toEqual([60]);
    expect(f.player.followsSession).toBe(true);
    const origin = f.session.clock.state.originTime;

    // Attaching the document is a revision: the member asks the Session to pause, and the player writes no transport.
    const document = new Document(score([{start: 0, duration: 4, midi: 64}]));
    expect(() => f.module.setDocumentSource(document)).not.toThrow();
    expect((await f.player.waitForDocumentRevision(document.getSnapshot())).status).toBe('applied');
    await flush();
    expect(f.session.snapshot.paused).toBe(true);
    expect(f.cancel).toHaveBeenCalled();
    const position = f.session.position;
    expect(position).toBeCloseTo(0.5);
    expect(f.player.playback.snapshot().score).toBe(document.getSnapshot().content);
    expect(() => f.player.pause()).toThrow(/owned by its Session/);

    // Played again, the Session goes on from where it was, with the document's notes.
    await f.session.play();
    expect(f.ons.map(note => note.midi)).toEqual([60, 64]);
    expect(f.session.position).toBeCloseTo(position);
    expect(f.session.clock.state.originTime).not.toBe(origin);

    // An edit while it plays does the same, and the Session reads the member's new length.
    f.at(1.2);
    document.replace(score([{start: 0, duration: 8, midi: 67}]));
    expect((await f.player.waitForDocumentRevision(document.getSnapshot())).status).toBe('applied');
    await flush();
    expect(f.session.snapshot.paused).toBe(true);
    expect(f.session.snapshot.durationSeconds).toBe(8);
    await f.session.play();
    expect(f.ons.map(note => note.midi)).toEqual([60, 64, 67]);

    // Paused, a revision is adopted without another command.
    await f.session.pause();
    const commits = f.session.snapshot.revision;
    document.replace(score([{start: 0, duration: 8, midi: 72}]));
    expect((await f.player.waitForDocumentRevision(document.getSnapshot())).status).toBe('applied');
    await flush();
    expect(f.session.snapshot.revision).toBe(commits);
    await f.session.play();
    expect(f.ons.at(-1)!.midi).toBe(72);
  });
});

describe('a score under a command that the message of a bar brings', () => {
  /** Eight notes of a quarter of a second, half a second apart, and one that is held under the first six. */
  const notes = [{start: 0, duration: 3, midi: 36}, ...Array.from({length: 8}, (_, index) => ({start: index * 0.5, duration: 0.25, midi: 60 + index}))];

  /**
   * Play them to `end` on the packages' own message clock. A message that says `text` has the time `at` after the start,
   * and is handed over as far ahead as that clock does. Told are what the synth sounds, from when to when, and how far
   * playback went on in each step of seven milliseconds, none of which falls on a beat.
   */
  async function played(text: string, at: number, end: number, loop?: {startSeconds: number; endSeconds: number}) {
    vi.useFakeTimers();
    const f = fixture({notes, lookahead: 0.1});
    const clock = new AudioMessageClock(f.context as unknown as BaseAudioContext), control = new SessionControl({id: 'control', session: f.session, clock});
    cleanups.push(() => { control.dispose(); clock.dispose(); });
    if (loop) await f.session.setLoop(loop);
    await f.session.play();
    const origin = f.session.clock.state.originTime, places: number[] = [];
    let told = false;
    for (let step = 0; step * 0.007 < origin + end; step++) {
      const now = step * 0.007;
      f.at(now);
      if (!told && now >= origin + at - 0.05) { told = true; control.inputs.command.receive({...parseMessage(text), time: origin + at}); }
      clock.tick();
      for (let turn = 0; turn < 24; turn++) await Promise.resolve();
      if (now >= origin) places.push(f.session.position);
    }
    const last = (spy: typeof f.cancel, handle: number) => spy.mock.calls.filter(call => call[0] === handle).map(call => call[1] as number).at(-1);
    const heard = f.ons.map(({handle, midi, time, duration}) => [midi, time - origin,
      Math.min(last(f.cancel, handle) ?? Infinity, last(f.off, handle) ?? Infinity, last(f.retime, handle) ?? time + duration) - origin] as const).filter(([, from, to]) => to > from + 1e-6);
    return {heard, steps: places.slice(1).map((place, index) => place - places[index]!)};
  }
  type Sounded = readonly [midi: number, from: number, to: number];
  const about = (notes: readonly Sounded[]) => notes.map(([midi, from, to]) => [midi, expect.closeTo(from, 1), expect.closeTo(to, 1)]);
  /** Playback went on without a break: it stepped neither back nor on the spot, and only as fast as one of the `rates`, but for the `jumps` of a loop. */
  const goesOn = (steps: readonly number[], jumps: number, rates: readonly number[] = [1]) => {
    expect(steps.filter(step => step < -0.1)).toHaveLength(jumps);
    for (const step of steps) if (step > -0.1) expect(step > 0.007 * Math.min(...rates) - 1e-9 && step < 0.007 * Math.max(...rates) + 1e-9, `a step of ${step} s`).toBe(true);
  };

  it.each<readonly [number, readonly Sounded[]]>([[2, [[63, 1.25, 1.375], [64, 1.5, 1.625]]], [0.5, [[63, 2, 2.5]]]])('goes on at rate %d from the bar, with each note once', async (rate, next) => {
    const {heard, steps} = await played(`rate ${rate}`, 1, 1 + 0.9 / rate);
    // The bar begins on its time and its first note is held to its new end. The rate changes once the bar has come.
    expect(heard).toEqual(about([[36, 0, 1 + 2 / rate], [60, 0, 0.25], [61, 0.5, 0.75], [62, 1, 1 + 0.25 / rate], ...next]));
    expect(heard[3]![1]).toBeCloseTo(1, 9);
    goesOn(steps, 0, [1, rate]);
  });

  it('goes back at the bar that sets a loop up to it, on the beat', async () => {
    const {heard, steps} = await played('loop 0 1', 1, 1.6);
    expect(heard).toEqual(about([[36, 0, 1], [60, 0, 0.25], [61, 0.5, 0.75], [36, 1, 2], [60, 1, 1.25], [61, 1.5, 1.75]]));
    expect(heard.slice(3).map(([, from]) => from)).toEqual([expect.closeTo(1, 9), expect.closeTo(1, 9), expect.closeTo(1.5, 9)]);
    goesOn(steps, 1);
  });

  it('goes on past a loop that is let go as it comes round, in the pass that begins there', async () => {
    const {heard, steps} = await played('loop 0', 1, 2.1, {startSeconds: 0, endSeconds: 1});
    expect(heard).toEqual(about([[36, 0, 1], [60, 0, 0.25], [61, 0.5, 0.75], [36, 1, 4], [60, 1, 1.25], [61, 1.5, 1.75], [62, 2, 2.25]]));
    goesOn(steps, 1);
  });
});
