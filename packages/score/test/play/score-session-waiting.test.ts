// @vitest-environment jsdom
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {ModuleAudioEnvironment, ModuleContext, type NoteEvent, type NoteInputPort} from '@webmusic/kernel/module';
import {provideModuleContext} from '@webmusic/kernel/element';
import {SessionTransport, type ModuleSession} from '@webmusic/kernel/session';
import {Duration, PartId, Pitch, Rational, ScoreBuilder, VoiceId, type Score} from '../../src/core';
import {InteractivePlayer, Rack, SCORE_NOTE_INPUT, ScorePlayer, ScorePlayerModule, type HeadlessSynth} from '../../src/play/headless';
import {RackTransportController} from '../../src/play/headless/rack-transport';
import {mountModuleTransport} from '../../src/play/element/internal/module-transport';
import {mountPresetPlayer, mountRackPlayer} from '../../src/play/element/internal/preset-player';
import {defineScorePlayerElement, type ScorePlayerElement} from '../../src/play/element/score-player';
import {defineRackControlElement, type RackControlElement} from '../../src/play/element/score-rack-control';
import {defineRackPartElement, type RackPartElement} from '../../src/play/element/score-rack-part';
import {defineScoreRecorderElement, type ScoreRecorderElement} from '../../src/play/element/score-recorder';
import {FakeAudioContext} from '../../../../test/web-audio';

const {loads} = vi.hoisted(() => ({loads: [] as Array<{resolve(score: Score): void; reject(error: unknown): void}>}));
vi.mock('../../src/io/load', () => ({loadScoreFromUrl: vi.fn(() => new Promise<Score>((resolve, reject) => { loads.push({resolve, reject}); }))}));

const TICK = 0.025;
/** A context whose time the test moves, on a page that grants sound only when `allowed`. */
class PageContext extends FakeAudioContext {
  allowed = true;
  private readonly changed = new Set<() => void>();
  override readonly resume = vi.fn(() => this.allowed ? Promise.resolve().then(() => { this.to('running'); }) : new Promise<void>(() => {}));
  addEventListener = (_type: string, listener: () => void): void => { this.changed.add(listener); };
  removeEventListener = (_type: string, listener: () => void): void => { this.changed.delete(listener); };
  to(state: AudioContextState): void { this.state = state; for (const listener of [...this.changed]) listener(); }
}

/** Notes as `[start, seconds]`. */
function piece(notes: number[][] = [[0, 1]]): Score {
  const builder = new ScoreBuilder(), part = builder.addPart({id: PartId('part'), name: 'Part'});
  builder.addTempo({atQuarters: Rational.ZERO, bpm: 120});
  for (const [onsetSec, durationSec] of notes) builder.addNote(part, {
    id: builder.newNoteId(), voice: VoiceId('voice'), pitch: Pitch.fromMidi(60), onsetQuarters: Rational.ZERO, duration: Duration.quarter(),
    performed: {onsetSec: onsetSec!, durationSec: durationSec!, velocity: 100},
  });
  return builder.build();
}

/** A synth that writes down when each note begins, and what is taken back. */
function instrument(preload?: () => Promise<void>) {
  const begun: number[] = [], cancelled: unknown[] = [];
  let handle = 0;
  const synth: HeadlessSynth & {preload?: () => Promise<void>} = {
    supportsScheduledCancellation: true, supportsScheduledDuration: true, supportsScheduledRetiming: true,
    connect: () => () => {}, noteOn: (_midi, _velocity, time) => { begun.push(Math.round(time * 1000) / 1000); return ++handle; },
    noteOffById: () => {}, cancelScheduledNote: (id) => { cancelled.push(id); }, retimeScheduledNote: () => {},
    ...(preload ? {preload} : {}),
  };
  return {synth, begun, cancelled};
}

const cleanups: Array<() => void> = [];
/** A score in a Session. With `silentTicks` its own scheduler never wakes, so only the Session and its commands can find an end. */
function world(options: {notes?: number[][]; preload?: () => Promise<void>; suspended?: boolean; silentTicks?: boolean} = {}) {
  const context = new PageContext();
  if (options.suspended) context.state = 'suspended';
  const audio = new ModuleAudioEnvironment({context: context.native});
  const session = new SessionTransport(() => context.currentTime);
  const scope = new ModuleContext({id: 'test', audio, session});
  const {synth, begun, cancelled} = instrument(options.preload);
  const score = piece(options.notes), player = new ScorePlayer(score, {audioContext: context.native, synth,
    ...(options.silentTicks ? {createTickSource: () => ({running: false, workerBacked: false, start() {}, stop() {}, dispose() {}})} : {})});
  const module = new ScorePlayerModule(score, {context: scope, player});
  const told: string[] = [];
  player.on('end', () => told.push('end'));
  player.on('operationError', ({error}) => told.push(`error ${(error as Error).message}`));
  cleanups.push(() => { module.dispose(); session.dispose(); player.dispose(); audio.dispose(); });
  const settle = () => vi.advanceTimersByTimeAsync(0);
  const advance = async (seconds: number) => {
    for (let ticks = Math.round(seconds / TICK); ticks > 0; ticks--) { context.currentTime += TICK; await vi.advanceTimersByTimeAsync(TICK * 1000); }
  };
  /** Another member, ten seconds long. */
  const beside = () => session.register({play: async () => {}, pause() {}, stop() {}, seek: async () => {}, position: 0}, {
    axis: 'other', durationSeconds: 10, endPolicy: 'position', attachScheduling: () => ({active: true, release() {}}) as never});
  return {context, session, scope, player, module, begun, cancelled, told, settle, advance, beside};
}
const later = () => { let done!: () => void; const promise = new Promise<void>((resolve) => { done = resolve; }); return {promise, done}; };

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => {
  document.body.replaceChildren();
  for (const clean of cleanups.splice(0).reverse()) clean();
  loads.length = 0;
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('a Score between a press and its first note', () => {
  it('asks for sound inside the press, and begins when its samples have come', async () => {
    const samples = later();
    const w = world({suspended: true, preload: () => samples.promise});
    const start = w.session.play();
    expect([w.context.resume.mock.calls.length, w.session.snapshot.waiting]).toEqual([1, true]);
    // What the browser grants is granted now, however long the samples take.
    await w.advance(8);
    w.context.allowed = false;
    expect([w.session.snapshot.waiting, w.session.position, w.begun]).toEqual([true, 0, []]);
    samples.done();
    await start;
    await w.advance(0.1);
    expect([w.session.snapshot.waiting, w.player.isPlaying(), w.begun.length]).toEqual([false, true, 1]);
  });

  it('asks for sound inside the press for a note that is played while the samples load', async () => {
    const samples = later();
    const w = world({suspended: true, preload: () => samples.promise});
    const target = w.module.capabilities.get(SCORE_NOTE_INPUT)!;
    const ready = target.prepare();
    expect(w.context.resume).toHaveBeenCalledTimes(1);
    samples.done();
    await ready;
    expect(w.context.state).toBe('running');
    // The same for a note that comes through its port.
    const second = world({suspended: true, preload: () => new Promise(() => {})});
    const note: NoteEvent = {occurrenceId: '1', sourceId: 'keys', pitch: {midi: 60}, velocity: 1, gate: 'on', axis: 'performance-seconds', time: 0, epoch: 0};
    (second.module.ports().find(port => port.id === 'notes') as NoteInputPort).accept(note);
    expect(second.context.resume).toHaveBeenCalledTimes(1);
  });

  it('sounds with the next press where the browser did not grant the first, in a Session and in every player of its own', async () => {
    const w = world({suspended: true});
    w.context.allowed = false;
    void w.session.play();
    await w.advance(3);
    expect([w.session.snapshot.waiting, w.begun]).toEqual([true, []]);
    w.context.allowed = true;
    void w.session.play();
    await w.advance(0.2);
    expect([w.session.snapshot.waiting, w.begun.length]).toEqual([false, 1]);

    const context = () => { const page = new PageContext(); page.state = 'suspended'; page.allowed = false; return page; };
    const owners = {
      player: (page: PageContext, synth: HeadlessSynth) => {
        const player = new ScorePlayer(piece(), {audioContext: page.native, synth});
        return {play: () => player.play(), dispose: () => player.dispose()};
      },
      rack: (page: PageContext, synth: HeadlessSynth) => {
        const rack = new Rack({audioContext: page.native});
        rack.add({score: piece(), sound: synth});
        return {play: () => rack.play(), dispose: () => rack.dispose()};
      },
      desk: (page: PageContext, synth: HeadlessSynth) => {
        const rack = new Rack({audioContext: page.native});
        rack.add({score: piece(), sound: synth});
        const desk = new RackTransportController(rack);
        return {play: () => desk.play(), dispose: () => { desk.destroy(); rack.dispose(); }};
      },
      instrument: (page: PageContext, synth: HeadlessSynth) => {
        const player = new InteractivePlayer({audioContext: page.native});
        player.addVoice('a', synth);
        return {play: () => player.preload(), dispose: () => player.dispose()};
      },
    };
    for (const [name, make] of Object.entries(owners)) {
      const page = context(), owner = make(page, instrument().synth);
      const settled: string[] = [];
      void owner.play().then(() => settled.push('first'));
      await vi.advanceTimersByTimeAsync(3000);
      expect([name, settled, page.state]).toEqual([name, [], 'suspended']);
      page.allowed = true;
      page.resume.mockClear();
      void owner.play().then(() => settled.push('second'));
      expect([name, page.resume.mock.calls.length]).toEqual([name, 1]);
      await vi.advanceTimersByTimeAsync(0);
      expect([name, settled.sort(), page.state]).toEqual([name, ['first', 'second'], 'running']);
      owner.dispose();
    }
  });
});

describe('the end of a Score in a Session', () => {
  it('is told once by whoever finds it first, and lets the last note ring', async () => {
    // Its own scheduler, then the Session, which stands at the end from there on.
    const own = world();
    await own.session.play();
    await own.advance(2);
    expect([own.told, own.cancelled, own.session.snapshot.ended, own.session.position]).toEqual([['end'], [], true, 1]);
    expect(own.player.playback.snapshot().state).toBe('ended');

    // The Session, while the scheduler has not woken yet.
    const session = world({silentTicks: true});
    await session.session.play();
    await session.advance(2);
    expect([session.told, session.cancelled, session.session.snapshot.ended]).toEqual([['end'], [], true]);

    // A command that comes before both.
    const command = world({silentTicks: true});
    command.beside();
    await command.session.play();
    command.context.currentTime += 1.5;
    await command.session.pause();
    expect(command.told).toEqual(['end']);
    await command.session.play();
    await command.advance(1);
    expect([command.told, command.player.isPlaying()]).toEqual([['end'], false]);
  });

  it('is not told again, and nothing is started, by a move, a speed or a resume behind it', async () => {
    const w = world();
    w.beside();
    await w.session.play();
    await w.advance(1.5);
    expect([w.told, w.begun.length, w.player.isPlaying(), w.session.snapshot.paused]).toEqual([['end'], 1, false, false]);
    await w.session.seek(4);
    await w.advance(0.5);
    await w.session.setRate(2);
    await w.advance(0.5);
    await w.session.pause();
    await w.session.play();
    await w.advance(0.5);
    expect([w.told, w.begun.length, w.player.isPlaying(), w.player.playback.snapshot().state]).toEqual([['end'], 1, false, 'ended']);
    // Before its end again, it plays and ends again.
    await w.session.seek(0.5);
    await w.advance(0.1);
    expect([w.begun.length, w.player.isPlaying(), w.player.playback.snapshot().state]).toEqual([2, true, 'playing']);
    await w.advance(0.5);
    expect(w.told).toEqual(['end', 'end']);
    // Moved behind its end while it plays, it is over with that.
    await w.session.seek(0.2);
    await w.advance(0.1);
    await w.session.seek(6);
    await w.advance(0.1);
    expect([w.told.length, w.player.isPlaying()]).toEqual([3, false]);
  });

  it('comes in a loop that lies behind the piece, and never in one that has a part of it', async () => {
    const w = world();
    w.beside();
    await w.session.play();
    await w.advance(0.2);
    await w.session.setLoop({startSeconds: 0.5, endSeconds: 2});
    await w.advance(5);
    expect([w.told, w.player.isPlaying()]).toEqual([[], true]);
    // It plays on from where it is and never comes back.
    await w.session.setLoop({startSeconds: 3, endSeconds: 4});
    await w.advance(2.5);
    const begun = w.begun.length;
    await w.advance(5);
    expect([w.told, w.player.isPlaying(), w.begun.length]).toEqual([['end'], false, begun]);
  });

  it('is followed by a start from the beginning, and by no end where a piece begins behind its own', async () => {
    const alone = world();
    await alone.session.play();
    await alone.advance(1.5);
    await alone.session.play();
    await alone.advance(0.2);
    expect([alone.begun.length, alone.player.isPlaying(), alone.session.position < 0.3]).toEqual([2, true, true]);

    const w = world();
    w.beside();
    await w.session.seek(5);
    await w.session.play();
    await w.advance(1);
    expect([w.told, w.begun, w.player.isPlaying(), w.session.snapshot.paused]).toEqual([[], [], false, false]);
  });

  it('is no end when its context closes: the Session pauses, or goes on with the others', async () => {
    const alone = world({notes: [[0, 5]]});
    await alone.session.play();
    await alone.advance(0.5);
    alone.context.state = 'closed';
    await vi.advanceTimersByTimeAsync(1000);
    expect([alone.told, alone.player.isPlaying(), alone.session.snapshot.paused, alone.session.snapshot.ended]).toEqual([['error The AudioContext is closed.'], false, true, false]);
    await expect(alone.session.play()).rejects.toThrow(/live prepared AudioContext/);
  });
});

describe('the Score Elements between a press and the first note', () => {
  const session = (context: PageContext): {session: ModuleSession; root: HTMLElement} => {
    const audio = new ModuleAudioEnvironment({context: context.native}), session = new SessionTransport(() => context.currentTime);
    const scope = new ModuleContext({id: 'page', audio, session}), root = document.createElement('div');
    const release = provideModuleContext(root, () => scope);
    document.body.append(root);
    cleanups.push(() => { release(); session.dispose(); audio.dispose(); });
    return {session, root};
  };

  it('ask for sound inside the press while a score still loads, show Pause at once and give the start up with a pause', async () => {
    defineScorePlayerElement();
    const context = new PageContext();
    context.state = 'suspended';
    const element = document.createElement('score-player') as ScorePlayerElement;
    element.audioContext = context.native;
    element.sound = instrument().synth;
    element.setAttribute('src', '/piece.mid');
    document.body.append(element);
    await vi.advanceTimersByTimeAsync(0);
    void element.play();
    expect(context.resume).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => expect(loads).toHaveLength(1));
    loads[0]!.resolve(piece([[0, 5]]));
    await vi.advanceTimersByTimeAsync(100);
    const button = () => element.querySelector<HTMLButtonElement>('button')!;
    expect(button().getAttribute('aria-label')).toBe('Pause');
    button().click();
    await vi.advanceTimersByTimeAsync(0);
    expect(button().getAttribute('aria-label')).toBe('Play');

    // A start that somebody else asked for shows in the same way.
    const own = element.sessionTransport!;
    context.state = 'suspended';
    context.allowed = false;
    void own.play();
    await vi.advanceTimersByTimeAsync(0);
    expect([own.snapshot.waiting, own.snapshot.paused, button().getAttribute('aria-label')]).toEqual([true, true, 'Pause']);
    element.pause();
    await vi.advanceTimersByTimeAsync(0);
    expect([own.snapshot.waiting, button().getAttribute('aria-label')]).toEqual([false, 'Play']);
  });

  it('ask the browser again when they are asked to play while a start still waits, and tell of one start', async () => {
    const players = {
      score: (page: PageContext, onPlay: () => void, container: HTMLElement) => mountPresetPlayer(piece(), container, {audioContext: page.native, synth: instrument().synth, onPlay}),
      rack: (page: PageContext, onPlay: () => void, container: HTMLElement) => {
        const rack = new Rack({audioContext: page.native});
        rack.add({score: piece(), sound: instrument().synth});
        return mountRackPlayer(rack, container, {onPlay});
      },
    };
    for (const [name, mount] of Object.entries(players)) {
      const page = new PageContext(), container = document.createElement('div'), onPlay = vi.fn();
      page.state = 'suspended';
      page.allowed = false;
      document.body.append(container);
      const handle = mount(page, onPlay, container), first = handle.play();
      await vi.advanceTimersByTimeAsync(1000);
      page.allowed = true;
      page.resume.mockClear();
      const second = handle.play();
      expect([name, page.resume.mock.calls.length]).toEqual([name, 1]);
      await Promise.all([first, second]);
      // Asked once more while it plays, it goes on.
      await handle.play();
      expect([name, onPlay.mock.calls.length, handle.isPlaying(), container.querySelector('button')!.getAttribute('aria-label')]).toEqual([name, 1, true, 'Pause']);
      handle.destroy();
    }
    // A player in a Session asks that again, and so its members.
    defineScorePlayerElement();
    const context = new PageContext(), element = document.createElement('score-player') as ScorePlayerElement;
    context.state = 'suspended';
    context.allowed = false;
    element.audioContext = context.native;
    element.sound = instrument().synth;
    element.score = piece();
    document.body.append(element);
    await vi.advanceTimersByTimeAsync(0);
    void element.play();
    await vi.advanceTimersByTimeAsync(1000);
    context.allowed = true;
    context.resume.mockClear();
    const again = element.play();
    expect(context.resume).toHaveBeenCalledTimes(1);
    await again;
    expect(element.sessionTransport!.snapshot).toMatchObject({paused: false, waiting: false});
  });

  it('ask for sound inside the press while a part of a desk still loads', async () => {
    defineRackControlElement();
    defineRackPartElement();
    const context = new PageContext();
    context.state = 'suspended';
    const {session: conductor, root} = session(context);
    const desk = document.createElement('score-rack-control') as RackControlElement, part = document.createElement('score-rack-part') as RackPartElement;
    part.setAttribute('src', '/part.mid');
    desk.append(part);
    root.append(desk);
    await vi.waitFor(() => expect(conductor.snapshot.pendingSourceCount).toBe(1));
    void conductor.play();
    expect(context.resume).toHaveBeenCalledTimes(1);
    expect(conductor.snapshot.waiting).toBe(true);
    await conductor.pause();
  });

  it('show a Session that waits as playing, and give its start up with the button', async () => {
    const container = document.createElement('div'), given = later();
    document.body.append(container);
    const conductor = new SessionTransport(() => 0);
    conductor.register({play: async () => {}, pause() {}, stop() {}, seek: async () => {}, position: 0}, {axis: 'a', durationSeconds: 5, prepare: () => given.promise});
    const strip = mountModuleTransport(container, conductor, undefined, {
      visible: true, time: 'simple', volume: 'off', getVolume: () => 1, onVolumeChange: () => {}, onError: (error) => { throw error; }});
    const button = () => container.querySelector('button')!;
    button().click();
    await vi.advanceTimersByTimeAsync(0);
    expect([conductor.snapshot.waiting, button().getAttribute('aria-label')]).toEqual([true, 'Pause']);
    button().click();
    await vi.advanceTimersByTimeAsync(0);
    expect([conductor.snapshot.waiting, button().getAttribute('aria-label')]).toEqual([false, 'Play']);
    given.done();
    await vi.advanceTimersByTimeAsync(100);
    expect(conductor.snapshot.paused).toBe(true);
    strip.destroy();
    conductor.dispose();
  });

  it('ask for sound inside the press that plays a take back', async () => {
    defineScoreRecorderElement();
    const context = new PageContext();
    context.state = 'suspended';
    const {root} = session(context), samples = later();
    const recorder = document.createElement('score-recorder') as ScoreRecorderElement;
    recorder.sound = instrument(() => samples.promise).synth;
    root.append(recorder);
    recorder.record();
    for (const type of ['webscore:noteon', 'webscore:noteoff']) recorder.dispatchEvent(new CustomEvent(type, {detail: {midi: 60, velocity: 100}, bubbles: true}));
    recorder.stop();
    context.resume.mockClear();
    context.state = 'suspended';
    recorder.playTake();
    expect(context.resume).toHaveBeenCalledTimes(1);
    recorder.stopPlayback();
  });
});
