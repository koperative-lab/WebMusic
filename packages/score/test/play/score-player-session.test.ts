// @vitest-environment jsdom
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import type {ModuleSession, SessionParticipantOptions} from '@webmusic/kernel/session';
import {Duration, MeasureId, PartId, Pitch, Rational, ScoreBuilder, VoiceId} from '../../src/core';
import type {HeadlessSynth} from '../../src/play/headless';
import {defineScorePlayerElement, type ScorePlayerElement} from '../../src/play/element/score-player';
import {createScoreEditor} from '../../src/view/headless';

defineScorePlayerElement();

/** One measure of 4/4 at 120 BPM: two seconds. */
function score() {
  const builder = new ScoreBuilder();
  const part = builder.addPart({id: PartId('p'), name: 'Part'});
  builder.addTempo({atQuarters: Rational.ZERO, bpm: 120});
  builder.addMeasure({id: MeasureId('m'), number: 1, onsetQuarters: Rational.ZERO,
    durationQuarters: new Rational(4), timeSignature: {numerator: 4, denominator: 4}});
  builder.addNote(part, {id: builder.newNoteId(), voice: VoiceId('v'), pitch: Pitch.parse('C4'),
    onsetQuarters: Rational.ZERO, duration: Duration.whole()});
  return builder.build();
}

function audioContext() {
  const context = {} as AudioContext;
  const parameter = () => ({value: 1, defaultValue: 1, minValue: -100, maxValue: 100, setValueAtTime: vi.fn(), cancelScheduledValues: vi.fn()});
  const node = () => ({context, gain: parameter(), pan: parameter(), connect: vi.fn((to: AudioNode) => to), disconnect: vi.fn()});
  return Object.assign(context, {state: 'running', currentTime: 0, sampleRate: 48000, destination: node(),
    createGain: vi.fn(node), createStereoPanner: vi.fn(node), resume: vi.fn(async () => {}), close: vi.fn(async () => {})});
}

let clock: {currentTime: number};
const settle = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); };
/** Let the audio clock and the timers run to `seconds`. */
const runTo = async (seconds: number) => {
  while (clock.currentTime < seconds - 1e-9) {
    clock.currentTime = Math.min(seconds, clock.currentTime + 0.05);
    await vi.advanceTimersByTimeAsync(50);
  }
};
/** The strip a player draws for itself. */
const strip = (player: HTMLElement) => {
  const root = player.querySelector<HTMLElement>(':scope > [data-rack-transport] > .webscore-strip')!;
  const button = root.querySelector<HTMLButtonElement>('button')!, bar = root.querySelector('[role="slider"]')!;
  return {
    press: async () => { button.click(); await settle(); },
    get button() { return button.getAttribute('aria-label'); },
    get bar() { return Number(bar.getAttribute('aria-valuenow')); },
    get clock() { return root.querySelector('[part~="score-player-elapsed"]')!.textContent; },
  };
};
/** Another member of the Session, such as a nested recording of six seconds; returns the places it was started at. */
const join = (session: ModuleSession, options: Partial<SessionParticipantOptions> = {}) => {
  const starts: number[] = [];
  let running = false, at = 0;
  session.register({
    play: async () => { running = true; starts.push(at); }, pause: () => { running = false; }, stop: () => { running = false; }, seek: (position) => { at = position; },
    get running() { return running; }, get position() { return session.position; },
  }, {axis: 'recording-seconds', durationSeconds: () => 6, endPolicy: 'position', ...options});
  return starts;
};
async function player(setup?: (element: ScorePlayerElement) => void) {
  const element = document.createElement('score-player') as ScorePlayerElement;
  const context = audioContext(), synth: HeadlessSynth = {connect: vi.fn(() => vi.fn()), noteOn: vi.fn(), noteOff: vi.fn(), dispose: vi.fn()};
  clock = context;
  element.audioContext = context;
  element.sound = synth;
  setup?.(element);
  document.body.append(element);
  await settle();
  return element;
}

beforeEach(() => { vi.useFakeTimers(); });
afterEach(async () => {
  document.body.replaceChildren();
  await settle();
  vi.useRealTimers();
});

describe('the strip of a <score-player> that conducts a longer Session', () => {
  it('pauses and resumes the Session by its button and by pause() when its own piece has ended', async () => {
    const element = await player((element) => { element.score = score(); });
    const session = element.sessionTransport!, shown = strip(element);
    join(session);
    await shown.press();
    await runTo(1);
    expect([shown.button, session.snapshot.paused]).toEqual(['Pause', false]);
    await runTo(3);
    expect(element.getPlaybackSnapshot()!.playing).toBe(false);
    expect([shown.button, session.snapshot.paused]).toEqual(['Pause', false]);
    await shown.press();
    expect([shown.button, session.snapshot.paused]).toEqual(['Play', true]);
    await shown.press();
    await runTo(3.5);
    expect([shown.button, session.snapshot.paused]).toEqual(['Pause', false]);
    element.pause();
    await settle();
    expect([shown.button, session.snapshot.paused]).toEqual(['Play', true]);
  });

  it('keeps the bar at the end of its piece while the others play on, and starts over with them', async () => {
    const element = await player((element) => { element.score = score(); });
    const session = element.sessionTransport!, shown = strip(element);
    join(session);
    await shown.press();
    await runTo(3);
    expect([shown.bar, shown.clock]).toEqual([1, '0:02']);
    await runTo(7);
    expect([shown.button, session.snapshot.paused, shown.bar, shown.clock]).toEqual(['Play', true, 1, '0:02']);
    await shown.press();
    await runTo(8.5);
    expect([shown.button, shown.clock]).toEqual(['Pause', '0:01']);
    expect(session.position).toBeLessThan(1.5);
  });

  it('follows what others command: their start, their pause and their stop', async () => {
    const element = await player((element) => { element.score = score(); });
    const session = element.sessionTransport!, shown = strip(element);
    join(session);
    await session.play();
    await runTo(3);
    await session.pause();
    expect(shown.button).toBe('Play');
    await session.play();
    await runTo(3.5);
    expect(shown.button).toBe('Pause');
    await session.stop();
    expect([shown.button, shown.bar, shown.clock]).toEqual(['Play', 0, '0:00']);
  });

  it.each(['its own', 'another'])('shows %s start while the Session prepares it, and gives it up at a second press', async (who) => {
    const element = await player((element) => { element.score = score(); });
    const session = element.sessionTransport!, shown = strip(element);
    let ready!: () => void;
    join(session, {prepare: () => new Promise<void>((resolve) => { ready = resolve; })});
    if (who === 'its own') void shown.press(); else void session.play();
    await settle();
    expect([shown.button, session.snapshot.paused]).toEqual(['Pause', true]);
    await shown.press();
    expect(shown.button).toBe('Play');
    ready();
    await runTo(1);
    expect([shown.button, session.snapshot.paused]).toEqual(['Play', true]);
  });

  it('shows at once that somebody else gave its start up', async () => {
    const element = await player((element) => { element.score = score(); });
    const session = element.sessionTransport!, shown = strip(element);
    join(session, {prepare: () => new Promise<void>(() => {})});
    await shown.press();
    expect(shown.button).toBe('Pause');
    void session.pause();
    await settle();
    expect(shown.button).toBe('Play');
  });

  it.each([[1, 'pauses it when its piece still sounds', true], [4, 'leaves it running when its piece has ended', false]])(
    'at %s s, a document that cannot be played any more %s', async (seconds, _what, paused) => {
      const element = await player((element) => { element.editor = createScoreEditor(score()); });
      const session = element.sessionTransport!;
      join(session);
      await strip(element).press();
      await runTo(seconds);
      expect([element.getPlaybackSnapshot()!.playing, session.snapshot.paused]).toEqual([paused, false]);
      const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
      element.setAttribute('src', 'another.mid');
      await settle();
      expect(session.snapshot.paused).toBe(paused);
      errors.mockRestore();
    });
});

describe('the strip of a <score-player> without a score of its own', () => {
  it('shows a start while the Session prepares it, and gives it up at a second press', async () => {
    const element = await player((element) => { element.setAttribute('session', 'conduct'); });
    const session = element.sessionTransport!, shown = strip(element);
    let ready!: () => void;
    join(session, {prepare: () => new Promise<void>((resolve) => { ready = resolve; })});
    void shown.press();
    await settle();
    expect([shown.button, session.snapshot.paused]).toEqual(['Pause', true]);
    await shown.press();
    expect(shown.button).toBe('Play');
    ready();
    await runTo(1);
    expect([shown.button, session.snapshot.paused]).toEqual(['Play', true]);
  });

  it('goes on as it is when it is asked to play while it runs, and begins anew when it is asked in its last moment', async () => {
    const element = await player((element) => { element.setAttribute('session', 'conduct'); });
    const session = element.sessionTransport!, starts = join(session);
    await element.play();
    for (const seconds of [2, 4]) {
      await runTo(seconds);
      await element.play();
      expect([session.position, starts]).toEqual([expect.closeTo(seconds - 0.06, 6), [0]]);
    }
    await runTo(5.9);
    const again = element.play();
    await runTo(7);
    await again;
    expect([starts, session.snapshot.paused]).toEqual([[0, 0], false]);
    expect(session.position).toBeLessThan(1);
  });
});

describe('a <score-player> whose bar is taken to the end of its piece', () => {
  it('starts over at the next Play, at the first press', async () => {
    const element = await player((element) => { element.score = score(); });
    const session = element.sessionTransport!, shown = strip(element), noteOn = vi.mocked((element.sound as HeadlessSynth).noteOn!);
    // Before it has ever played, and once more from a pause.
    for (const starts of [1, 3]) {
      await element.seek(2); await settle();
      expect([shown.button, shown.bar]).toEqual(['Play', 1]);
      await shown.press();
      const from = clock.currentTime;
      await runTo(from + 0.5);
      expect([shown.button, noteOn.mock.calls.length]).toEqual(['Pause', starts]);
      expect(session.position).toBeCloseTo(0.4, 1);
      element.pause(); await settle();
      await element.play(); await runTo(clock.currentTime + 0.2); element.pause(); await settle();
    }
  });

  it('is over where the bar is taken there while it plays, and starts over after that as well', async () => {
    const element = await player((element) => { element.score = score(); });
    const session = element.sessionTransport!, shown = strip(element), ends = vi.fn();
    element.addEventListener('webscore:end', ends);
    await shown.press(); await runTo(0.5);
    await element.seek(2); await runTo(1.2);
    expect([shown.button, session.snapshot.ended, ends.mock.calls.length]).toEqual(['Play', true, 1]);
    await shown.press(); await runTo(1.7);
    expect([shown.button, ends.mock.calls.length]).toEqual(['Pause', 1]);
    expect(session.position).toBeCloseTo(0.4, 1);
  });
});

describe('a <score-player> that its end event asks to play again', () => {
  /** A score of two seconds that repeats from its end event, three times in all, beside a member of `seconds`. */
  const repeating = async (seconds: number, ask: (element: ScorePlayerElement) => void = (element) => { void element.play(); }) => {
    const element = await player((element) => { element.score = score(); });
    const starts = join(element.sessionTransport!, {durationSeconds: () => seconds}), ends: number[] = [], noteOn = vi.mocked((element.sound as HeadlessSynth).noteOn!);
    element.addEventListener('webscore:end', () => { ends.push(noteOn.mock.calls.length); if (ends.length < 3) ask(element); });
    await strip(element).press();
    return {element, session: element.sessionTransport!, starts, ends};
  };

  it('is over with its Session by then when nothing else goes on', async () => {
    const element = await player((element) => { element.score = score(); });
    const session = element.sessionTransport!, told: unknown[] = [];
    element.addEventListener('webscore:end', () => { told.push([strip(element).button, session.snapshot.paused, session.snapshot.ended, session.position]); });
    await strip(element).press();
    await runTo(3);
    expect(told).toEqual([['Play', true, true, 2]]);
  });

  it.each([1, 2, 2.004, 2.03, 2.2])('begins anew with a member of %s s once both are over', async (seconds) => {
    const {element, session, starts, ends} = await repeating(seconds);
    await runTo(8);
    expect([ends, starts, strip(element).button, session.snapshot.ended]).toEqual([[1, 2, 3], [0, 0, 0], 'Play', true]);
  });

  it('leaves the Session alone where that plays on', async () => {
    const {session, starts, ends} = await repeating(6);
    await runTo(4);
    expect(session.position).toBeCloseTo(3.9, 1);
    expect([ends, starts]).toEqual([[1], [0]]);
  });

  it.each([
    ['paused', (session: ModuleSession) => { void session.pause(); }, [true, 2]],
    ['taken back', (session: ModuleSession) => { void session.seek(0.5); }, [false, 1]],
    ['taken to another place of that moment', (session: ModuleSession) => { void session.seek(2.1); }, [true, 2.2]],
  ] as const)('does not when the Session is %s in its last moment', async (_what, command, [paused, position]) => {
    let asked = false;
    const {session, starts} = await repeating(2.2, (element) => {
      if (asked) return;
      asked = true;
      void element.play();
      command(element.sessionTransport!);
    });
    await runTo(2.7);
    expect([starts.filter((start) => start === 0).length, session.snapshot.paused]).toEqual([1, paused]);
    expect(session.position).toBeCloseTo(position, 1);
  });
});
