import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {createOfflineModuleEnvironment, renderModuleGraph, type ModuleContext} from '@webmusic/kernel/module';
import {Duration, PartId, Pitch, Rational, ScoreBuilder, VoiceId} from '../../src/core';
import {renderScoreToBuffer} from '../../src/play';
import {InteractivePlayer, ScorePlayer, ScorePlayerModule, Sound, type HeadlessSynth} from '../../src/play/headless';
import {FakeAudioContext, fakeAudioBuffer} from '../../../../test/web-audio';

/** What the page sends to a SoundFont's worklet, and the questions that worklet has still to answer. */
const worklet = vi.hoisted(() => ({sent: [] as unknown[][], asked: [] as (() => void)[], answers: true}));
vi.mock('spessasynth_lib', () => ({WorkletSynthesizer: class {
  readonly isReady = Promise.resolve();
  readonly soundBankManager = {addSoundBank: async () => {}};
  programChange() {}
  connect(destination: unknown) { return destination; }
  noteOn(...note: unknown[]) { worklet.sent.push(['on', ...note]); }
  noteOff(...note: unknown[]) { worklet.sent.push(['off', ...note]); }
  getSnapshot() { return worklet.answers ? Promise.resolve({}) : new Promise(resolve => { worklet.asked.push(() => resolve({})); }); }
  destroy() {}
}}));

/** Milliseconds the page lives through while the render goes from one step to the next: a slow machine has many. */
let pace = 0;
const pageTakes = (milliseconds: number) => { pace = milliseconds; if (pace) vi.useFakeTimers(); };

/** A render that stands still wherever it was asked to and goes on when it is told. */
class FakeRender extends FakeAudioContext {
  readonly #steps: {at: number; stand: () => void}[] = [];
  #goOn = () => {};
  started = false;
  constructor(readonly length: number, sampleRate: number, stops = true) {
    super({sampleRate});
    Object.assign(this, {resume: async () => { this.#goOn(); },
      suspend: stops ? (at: number) => new Promise<void>(stand => { this.#steps.push({at, stand}); }) : undefined});
  }
  async startRendering() {
    this.started = true;
    for (const {at, stand} of this.#steps) {
      this.currentTime = (this.currentTime + at) / 2;
      if (pace) await vi.advanceTimersByTimeAsync(pace);
      this.currentTime = at;
      const resumed = new Promise<void>(resolve => { this.#goOn = resolve; });
      stand(); await resumed;
    }
    this.currentTime = this.length / this.sampleRate;
    return fakeAudioBuffer(1, this.length, this.sampleRate);
  }
}
// A step of 25 ms is one block of 128 frames at this rate.
const SAMPLE_RATE = 5120, milliseconds = (seconds: number) => Math.round(seconds * 1000);

/** A note every half second for two seconds, each a quarter of a second long, or `seconds`. */
function score(seconds = 0.25) {
  const builder = new ScoreBuilder(), part = builder.addPart({id: PartId('part'), name: 'Part'});
  builder.addTempo({atQuarters: Rational.ZERO, bpm: 120});
  for (let index = 0; index < 4; index++) builder.addNote(part, {id: builder.newNoteId(), voice: VoiceId('voice'), pitch: Pitch.fromMidi(60 + index),
    onsetQuarters: new Rational(index), duration: Duration.eighth(), performed: {onsetSec: index / 2, durationSec: seconds, velocity: 100}});
  return builder.build();
}

/** A synth that plans on the audio clock, or one that starts and ends a note when it is told to. */
function instrument(plans: boolean) {
  const heard: string[] = [];
  let clock: BaseAudioContext | undefined, count = 0;
  const synth: HeadlessSynth = {
    connect(destination) { clock = destination.context; return () => {}; },
    noteOn(midi, _velocity, time, duration) { heard.push(`${midi} at ${milliseconds(Math.max(time, clock!.currentTime))}${plans ? ` for ${milliseconds(duration)}` : ''}`); return ++count; },
    ...(plans ? {supportsScheduledCancellation: true, supportsScheduledDuration: true, cancelScheduledNote() {}, noteOffById(handle: unknown, time: number) { heard.push(`${String(handle)} told to end at ${milliseconds(time)}`); }}
      : {noteOff(midi: number, time: number) { heard.push(`${midi} off at ${milliseconds(Math.max(time, clock!.currentTime))}`); }}),
  };
  return {synth, heard};
}

function render(durationSeconds: number, build: (scope: ModuleContext) => Promise<() => void>, options: {stops?: boolean; onStep?: (seconds: number) => void} = {}) {
  const {stops = true, onStep} = options;
  return renderModuleGraph({sampleRate: SAMPLE_RATE, durationSeconds, build, ...(onStep && {onStep}),
    create: (_channels, length, rate) => new FakeRender(length, rate, stops) as unknown as OfflineAudioContext});
}

beforeEach(() => { worklet.sent.length = worklet.asked.length = pace = 0; worklet.answers = true; });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('a ScorePlayer that a host made itself in an offline render', () => {
  it('plays every note in the Session, planned ahead or at the step where it is due', async () => {
    const play = async (plans: boolean) => {
      const {synth, heard} = instrument(plans);
      await render(3, async (scope) => {
        const player = new ScorePlayer(score(), {audioContext: scope.audio.prepare() as AudioContext, synth});
        const module = new ScorePlayerModule(score(), {id: 'piano', context: scope, player});
        await module.prepare();
        return () => { module.dispose(); player.dispose(); };
      });
      return heard;
    };
    expect(await play(true)).toEqual(['60 at 60 for 250', '61 at 560 for 250', '62 at 1060 for 250', '63 at 1560 for 250']);
    expect(await play(false)).toEqual(['60 at 75', '60 off at 325', '61 at 575', '61 off at 825', '62 at 1075', '62 off at 1325', '63 at 1575', '63 off at 1825']);
  });

  it.each([0, 40])('plays every note by its own transport too, and ends each at its end, with %s ms of the page to a step', async (pageTime) => {
    pageTakes(pageTime);
    const play = async (plans: boolean) => {
      const {synth, heard} = instrument(plans);
      await render(3, async (scope) => {
        const player = new ScorePlayer(score(), {audioContext: scope.audio.prepare() as AudioContext, synth});
        await player.play(0.06);
        return () => player.dispose();
      });
      return heard;
    };
    expect(await play(true)).toEqual(['60 at 60 for 250', '61 at 560 for 250', '62 at 1060 for 250', '63 at 1560 for 250']);
    expect(await play(false)).toEqual(['60 at 75', '60 off at 325', '61 at 575', '61 off at 825', '62 at 1075', '62 off at 1325', '63 at 1575', '63 off at 1825']);
  });

  it.each(['a Session', 'its own transport'])('plays and tells notes that are shorter than a step by %s, the last one too', async (by) => {
    const play = async (plans: boolean) => {
      const {synth, heard} = instrument(plans), told: string[] = [];
      await render(3, async (scope) => {
        const player = new ScorePlayer(score(0.005), {audioContext: scope.audio.prepare() as AudioContext, synth});
        for (const event of ['noteOn', 'noteOff'] as const) player.on(event, note => told.push(`${event} ${note.pitch.midi}`));
        player.on('end', () => told.push('end'));
        const module = by === 'a Session' ? new ScorePlayerModule(score(0.005), {id: 'drums', context: scope, player}) : undefined;
        if (module) await module.prepare(); else await player.play(0.06);
        return () => { module?.dispose(); player.dispose(); };
      });
      expect(told).toEqual([...[60, 61, 62, 63].flatMap(midi => [`noteOn ${midi}`, `noteOff ${midi}`]), 'end']);
      return heard.filter(note => !note.includes('off'));
    };
    expect(await play(true)).toEqual(['60 at 60 for 5', '61 at 560 for 5', '62 at 1060 for 5', '63 at 1560 for 5']);
    expect(await play(false)).toEqual(['60 at 75', '61 at 575', '62 at 1075', '63 at 1575']);
  });

  it.each([[true, 0], [false, 0], [true, 40], [false, 40]])('comes back in every pass of its own loop, planned ahead: %s, with %s ms of the page to a step', async (plans, pageTime) => {
    pageTakes(pageTime);
    const {synth, heard} = instrument(plans);
    await render(2.4, async (scope) => {
      const player = new ScorePlayer(score(), {audioContext: scope.audio.prepare() as AudioContext, synth});
      // Its end falls between two steps.
      player.setLoop(0.5, 0.99);
      await player.play();
      return () => player.dispose();
    });
    expect(heard.filter(note => !note.includes('off')).map(note => Number(/at (\d+)/.exec(note)![1]))).toEqual([0, 500, 1000, 1475, 1975]);
  });

  it.each([true, false])('ends a note at its new end when the rate changes, its synth told of that before: %s', async (retimes) => {
    const {synth, heard} = instrument(true);
    if (retimes) synth.retimeScheduledNote = (handle, time) => { heard.push(`${String(handle)} now ends at ${milliseconds(time)}`); };
    let player!: ScorePlayer;
    await render(0.25, async (scope) => {
      player = new ScorePlayer(score(), {audioContext: scope.audio.prepare() as AudioContext, synth});
      await player.play();
      return () => player.dispose();
    }, {onStep: (seconds) => { if (milliseconds(seconds) === 100) player.setRate(2); }});
    expect(heard).toEqual(['60 at 0 for 250', `1 ${retimes ? 'now ends' : 'told to end'} at 175`, '61 at 300 for 125']);
  });

  it('is refused by a browser that cannot stop the render on its way, instead of falling silent', async () => {
    const {synth} = instrument(true);
    await expect(render(3, async (scope) => {
      const player = new ScorePlayer(score(), {audioContext: scope.audio.prepare() as AudioContext, synth});
      await player.play();
      return () => player.dispose();
    }, {stops: false})).rejects.toThrow('cannot stop an offline render');
  });
});

describe('an InteractivePlayer in an offline render', () => {
  const play = (synth: HeadlessSynth, stops: boolean) => {
    let player!: InteractivePlayer, over = 0;
    const released = vi.fn();
    return render(1.5, async (scope) => {
      player = new InteractivePlayer({audioContext: scope.audio.prepare() as AudioContext, lookaheadSeconds: 0});
      player.addVoice('lead', synth); player.on('noteOff', released);
      await player.preload();
      player.noteOn('lead', 60, 100, 0.51);
      return () => player.dispose();
    }, {stops, ...(stops && {onStep: (seconds: number) => { if (seconds >= 0.8 && !over++) player.noteOn('lead', 62, 100, 0.3); }})}).then(() => released.mock.calls.map(([note]) => `${note.midi} at ${milliseconds(note.time)}`));
  };

  it('ends a note at the first step after its end, where the synth has not done so by itself', async () => {
    const told = instrument(false), itself = instrument(true);
    for (const {synth} of [told, itself]) expect(await play(synth, true)).toEqual(['60 at 510', '62 at 1100']);
    expect(told.heard).toEqual(['60 at 0', '60 off at 525', '62 at 800', '62 off at 1100']);
    expect(itself.heard).toEqual(['60 at 0 for 510', '62 at 800 for 300']);
  });

  it('renders whole in a browser that cannot stop it, unless somebody has still to end a note', async () => {
    const itself = instrument(true), told = instrument(false), over = instrument(false);
    await play(itself.synth, false);
    expect(itself.heard[0]).toBe('60 at 0 for 510');
    await expect(play(told.synth, false)).rejects.toThrow('cannot stop an offline render');
    await render(1.5, async (scope) => {
      const player = new InteractivePlayer({audioContext: scope.audio.prepare() as AudioContext, lookaheadSeconds: 0});
      player.addVoice('lead', over.synth);
      await player.preload();
      player.noteOn('lead', 60, 100, 0.51); player.noteOff('lead', 60);
      return () => player.dispose();
    }, {stops: false});
    expect(over.heard).toEqual(['60 at 0', '60 off at 0']);
  });
});

describe('a SoundFont in an offline render', () => {
  const soundfont = () => Sound.soundfont2(new ArrayBuffer(8), {registerWorklet: () => {}});
  const turns = async () => { for (let turn = 0; turn < 20; turn++) await Promise.resolve(); };

  it('gives its notes to the worklet at once with their time, and the render waits until they are there', async () => {
    worklet.answers = false;
    let audio!: FakeRender;
    const offline = createOfflineModuleEnvironment({sampleRate: SAMPLE_RATE, durationSeconds: 1,
      create: (_channels, length, rate) => (audio = new FakeRender(length, rate)) as unknown as OfflineAudioContext});
    const sound = soundfont(), release = sound.connect(offline.context.destination);
    await sound.preload();
    sound.noteOn(60, 100, 0.5, 0.25); sound.noteOff(60, 0.75);
    expect(worklet.sent).toEqual([['on', 0, 60, 100, {time: 0.5}], ['off', 0, 60, {time: 0.75}]]);
    const answer = async () => { worklet.asked.shift()!(); await turns(); return worklet.asked.length; };
    await turns();
    // One question is enough for all that was sent in one turn.
    expect(worklet.asked).toHaveLength(1);
    expect(await answer()).toBe(0);
    sound.noteOn(62, 100, 0.6, 0.25);
    const rendered = offline.render();
    await turns();
    expect([worklet.asked.length, audio.started]).toEqual([1, false]);
    sound.noteOff(62, 0.85);
    // What was sent in the meantime may still be on its way.
    expect([await answer(), audio.started]).toEqual([1, false]);
    worklet.asked.shift()!();
    await rendered;
    expect(audio.started).toBe(true);
    release();
    sound.dispose();
  });

  it('has every note of a score at its own time in renderScoreToBuffer', async () => {
    vi.stubGlobal('OfflineAudioContext', class extends FakeRender { constructor(_channels: number, length: number, rate: number) { super(length, rate); } });
    await renderScoreToBuffer(score(), {synth: soundfont(), sampleRate: SAMPLE_RATE});
    expect(worklet.sent).toEqual([0, 1, 2, 3].flatMap(index => [
      ['on', 0, 60 + index, 100, {time: index / 2}], ['off', 0, 60 + index, {time: index / 2 + 0.25}]]));
  });

  it('starts and ends its notes at the steps of a Session, the same in every render', async () => {
    await render(3, async (scope) => {
      const player = new ScorePlayerModule(score(), {id: 'strings', context: scope, synth: soundfont()});
      await player.prepare();
      return () => player.dispose();
    });
    expect(worklet.sent.map(([kind, , midi, ...rest]) => `${kind} ${midi} at ${milliseconds((rest.at(-1) as {time: number}).time)}`)).toEqual([
      'on 60 at 75', 'off 60 at 310', 'on 61 at 575', 'off 61 at 810', 'on 62 at 1075', 'off 62 at 1310', 'on 63 at 1575', 'off 63 at 1810']);
  });

  it('is still sent a note of a live context when it is due', async () => {
    vi.useFakeTimers();
    const audio = new FakeAudioContext(), sound = soundfont(), release = sound.connect(audio.destination as unknown as AudioNode);
    await sound.preload();
    sound.noteOn(60, 100, 1, 0.5);
    audio.currentTime = 0.9; vi.advanceTimersByTime(900);
    expect(worklet.sent).toEqual([]);
    audio.currentTime = 1; vi.advanceTimersByTime(100);
    expect(worklet.sent).toEqual([['on', 0, 60, 100]]);
    release();
  });
});
