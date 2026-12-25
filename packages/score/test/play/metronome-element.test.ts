// @vitest-environment jsdom
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {MUSICAL_TIME, ModuleAudioEnvironment, ModuleCapabilities, ModuleContext, createMusicalTimeSource, messageClockFor, type MusicalTimeSource} from '@webmusic/kernel/module';
import {SessionTransport} from '@webmusic/kernel/session';
import {TempoMap, createMusicalTempo, type MusicalTempo, type TempoMapInit} from '@webmusic/kernel/transport';
import {provideModuleContext} from '@webmusic/kernel/element';
import type {TickSource} from '@webmusic/kernel/tick';
import {hiddenDividers, readsItsOwnSetting} from '../../../../test/style-contract';
import {FakeAudioContext} from '../../../../test/web-audio';
import {defineScoreMetronomeElement, type ScoreMetronomeElement, type ScoreMetronomeBeatDetail} from '../../src/play/element';

/** A tick source the test drives by hand. */
function manualTicks() {
  let tick: (() => void) | undefined;
  const source: TickSource = {start: (onTick: () => void) => { tick = onTick; }, stop: () => { tick = undefined; }, dispose: () => { tick = undefined; }, running: false, worker: false} as unknown as TickSource;
  return {source, fire: () => tick?.()};
}

let audio: FakeAudioContext;
let ticks: ReturnType<typeof manualTicks>;

beforeEach(() => {
  audio = new FakeAudioContext();
  ticks = manualTicks();
  defineScoreMetronomeElement();
});
afterEach(() => { document.body.replaceChildren(); vi.restoreAllMocks(); });

/** A metronome inside a scope over the fake context, which lends musical time when given one. */
function mount(musical?: MusicalTimeSource, attributes: Record<string, string> = {}): ScoreMetronomeElement {
  const capabilities = musical ? new ModuleCapabilities().with(MUSICAL_TIME, musical) : undefined;
  const environment = new ModuleAudioEnvironment({context: audio.native, createTickSource: () => ticks.source});
  const scope = new ModuleContext({id: 'scope', audio: environment, ...(capabilities ? {capabilities} : {})});
  const parent = document.createElement('div');
  document.body.append(parent);
  provideModuleContext(parent, () => scope);
  const element = document.createElement('score-metronome') as ScoreMetronomeElement;
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
  parent.append(element);
  return element;
}

/** The objects in the strip's places: the toggle's button, the tap's button and the beat steps. */
const toggleOf = (element: ScoreMetronomeElement) => element.shadowRoot!.querySelector<HTMLButtonElement>('[part~="score-metronome-toggle"] button')!;
const tapOf = (element: ScoreMetronomeElement) => element.shadowRoot!.querySelector<HTMLButtonElement>('[part~="score-metronome-tap"] button')!;
const stepsOf = (element: ScoreMetronomeElement) => [...element.shadowRoot!.querySelectorAll<HTMLElement>('[part~="score-metronome-beats"] [part~="steps-step"]')];
const isOn = (button: HTMLButtonElement) => button.closest('[data-on]')?.getAttribute('data-on');

const clicks = () => audio.nodes.filter((node) => node.type === 'sine' && node.start.mock.calls.length > 0)
  .map((node) => ({time: node.start.mock.calls[0]![0] as number, frequency: node.frequency.value}));

describe('<score-metronome> strip', () => {
  it('divides the beats, the tempo and the tap with the frame\'s hairline, which none of them hides', () => {
    const element = mount();
    const css = [...element.shadowRoot!.querySelectorAll('style')].map((style) => style.textContent).join('\n');
    // The tempo and the tap turn their objects' frame off; their dividers must not go with it.
    expect(hiddenDividers(css)).toEqual([]);
    for (const place of ['.wsm-strip__beats', '.wsm-strip__tempo', '.wsm-strip__tap']) {
      expect(css, place).toMatch(new RegExp(`:where\\([^)]*\\${place}[^)]*\\)\\{border-inline-start:`));
    }
    element.remove();
  });

  it('keeps the toggle\'s glyph apart from its face while it is on', () => {
    const element = mount();
    const css = [...element.shadowRoot!.querySelectorAll('style')].map((style) => style.textContent).join('\n');
    expect(css).toContain('.wsm-strip__toggle > [data-on="true"]){--wm-control-background:var(--wsm-strip-ink)');
    expect(readsItsOwnSetting(css)).toEqual([]);
    element.remove();
  });
});

describe('<score-metronome> on its own tempo (DEC-108)', () => {
  it('clicks on every beat ahead of time, higher on the first of each bar, and shows the beat that has sounded', () => {
    const element = mount(undefined, {bpm: '120', beats: '3'});
    const beats: ScoreMetronomeBeatDetail[] = [];
    element.addEventListener('webscore:beat', (event) => beats.push((event as CustomEvent<ScoreMetronomeBeatDetail>).detail));
    const toggle = toggleOf(element);
    expect([element.running, toggle.getAttribute('aria-label'), isOn(toggle), stepsOf(element).length]).toEqual([false, 'Start the metronome', 'false', 3]);
    toggle.click();
    expect([element.running, isOn(toggle), toggle.getAttribute('aria-label')]).toEqual([true, 'true', 'Stop the metronome']);
    // Only what falls in the lookahead is scheduled: the first click, 50 ms from now.
    expect(clicks()).toEqual([{time: 0.05, frequency: 1760}]);
    for (let step = 1; step <= 60; step += 1) { audio.currentTime = step * 0.025; ticks.fire(); }
    // Half a second a beat at 120 bpm; the first of every three is the accent.
    expect(clicks().map((click) => click.time)).toEqual([0.05, 0.55, 1.05, 1.55]);
    expect(clicks().map((click) => click.frequency)).toEqual([1760, 880, 880, 1760]);
    expect(beats.map((beat) => [beat.bar, beat.beat])).toEqual([[1, 1], [1, 2], [1, 3]]);
    expect(stepsOf(element).map((cell) => cell.hasAttribute('data-current'))).toEqual([false, false, true]);
    expect(stepsOf(element).map((cell) => cell.hasAttribute('data-accent'))).toEqual([true, false, false]);
  });

  it('silences what it scheduled ahead when it stops', () => {
    const element = mount();
    element.start();
    const first = audio.nodes.find((node) => node.type === 'sine')!;
    element.stop();
    // Stopped once for its own length and once more because it had not yet sounded.
    expect(first.stop.mock.calls.length).toBe(2);
    expect(element.shadowRoot!.querySelector('[data-current]')).toBeNull();
  });

  it('takes its tempo from two taps or more, and from its field', () => {
    const element = mount();
    const changes: number[] = [];
    element.addEventListener('webscore:tempochange', (event) => changes.push((event as CustomEvent<{bpm: number}>).detail.bpm));
    element.tap(10);
    element.tap(10.4);
    expect([element.bpm, element.getAttribute('bpm')]).toEqual([150, '150']);
    // A tap long after the last starts again.
    element.tap(20);
    expect(element.bpm).toBe(150);
    const field = element.shadowRoot!.querySelector<HTMLInputElement>('input')!;
    field.value = '96';
    field.dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter'}));
    expect([element.bpm, changes]).toEqual([96, [150, 96]]);
    element.bpm = 1000;
    expect(element.bpm).toBe(300);
  });
});

describe('<score-metronome> in a Session (DEC-108)', () => {
  /** Musical time over a Session the test plays: 60 bpm, so a beat is a second. */
  function session(tempo: MusicalTempo = {bpm: 60, beatsPerBar: 4, beatUnit: 4}) {
    const listeners = new Set<() => void>();
    const state = {playing: false, position: 0, tempo};
    const source: MusicalTimeSource = {
      tempo: () => state.tempo,
      playing: () => state.playing,
      position: () => state.position,
      barsBeatsTicks: () => ({bars: 1, beats: 1, ticks: 0}) as never,
      timeAt: (position) => state.playing ? position + 100 - state.position : undefined,
      subscribe: (listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
      setTempo: vi.fn((next: Partial<MusicalTempo>) => { state.tempo = {...state.tempo, ...next}; for (const listener of [...listeners]) listener(); }),
    };
    return {source, state, notify: () => { for (const listener of [...listeners]) listener(); }};
  }

  it('follows the Session: its tempo and meter, and clicks only while it plays, on its beats', () => {
    const {source, state, notify} = session({bpm: 60, beatsPerBar: 3, beatUnit: 4});
    audio.currentTime = 100;
    const element = mount(source, {bpm: '200', beats: '7'});
    expect([element.followsSession, element.bpm, element.beats, stepsOf(element).length]).toEqual([true, 60, 3, 3]);
    element.start();
    ticks.fire();
    expect(clicks()).toEqual([]);
    state.playing = true;
    state.position = 0.95;
    notify();
    ticks.fire();
    // The Session's beat 1 falls at position 1, which is 50 ms from now.
    expect(clicks().map((click) => click.time)).toEqual([100.05]);
    expect(clicks()[0]!.frequency).toBe(880);
  });

  it('counts the beats of a tempo with changes through its map: each beat sounds, is shown and is told in its bar (DEC-143)', () => {
    // 60 bpm in 4/4, twice as fast from the third bar: a map with a change, whose beats are its own lines.
    const map = new TempoMap(createMusicalTempo({bpm: 60}), {changes: [{at: 8, bpm: 120}]});
    const state = {position: 0};
    const source: MusicalTimeSource = {
      tempo: () => map.tempoAt(state.position),
      playing: () => true,
      position: () => state.position,
      barsBeatsTicks: () => map.barsBeatsTicksAt(state.position),
      timeAt: (position) => 100 + position,
      subscribe: () => () => {},
      map: () => map,
    };
    audio.currentTime = 100;
    const element = mount(source);
    const beats: ScoreMetronomeBeatDetail[] = [];
    element.addEventListener('webscore:beat', (event) => beats.push((event as CustomEvent<ScoreMetronomeBeatDetail>).detail));
    element.start();
    const shown: number[] = [];
    for (let step = 0; step <= 236; step += 1) {
      state.position = step * 0.025;
      audio.currentTime = 100 + state.position;
      ticks.fire();
      const current = stepsOf(element).findIndex((cell) => cell.hasAttribute('data-current'));
      if (current !== shown[shown.length - 1]) shown.push(current);
    }
    // Five beats and a little more: the four of bar 1 and the first two of bar 2, each told once.
    expect(beats.map((beat) => [beat.bar, beat.beat])).toEqual([[1, 1], [1, 2], [1, 3], [1, 4], [2, 1], [2, 2]]);
    expect(shown).toEqual([0, 1, 2, 3, 0, 1]);
    // The first of each bar is the accent, and no other.
    expect(clicks().slice(0, 6).map((click) => click.frequency)).toEqual([1760, 880, 880, 880, 1760, 880]);
  });

  it('makes a tempo typed or tapped into it the Session\'s', () => {
    const {source} = session();
    const element = mount(source);
    element.tap(1);
    element.tap(1.5);
    expect(source.setTempo).toHaveBeenCalledWith({bpm: 120});
    expect(element.bpm).toBe(120);
    expect(element.getAttribute('bpm')).toBeNull();
  });

  it('only reads a tempo a Session does not let it change', () => {
    const {source} = session();
    const readOnly = {...source};
    delete readOnly.setTempo;
    const element = mount(readOnly);
    element.bpm = 90;
    expect(element.bpm).toBe(60);
    expect(tapOf(element).disabled).toBe(true);
    expect(element.shadowRoot!.querySelector<HTMLInputElement>('[part~="score-metronome-tempo"] input')!.disabled).toBe(true);
  });
});

describe('<score-metronome> on a Session that loops', () => {
  const sessions: SessionTransport[] = [];
  afterEach(() => { for (const session of sessions.splice(0)) session.dispose(); });
  const round = (value: number) => Math.round(value * 1000) / 1000 || 0;

  /** A metronome on a real Session at 120, four beats a bar, or on a tempo map: its clicks are looked at every 25 ms, as in a page. */
  async function follow({loop, tempo, options = {}, leadIn = 0}: {loop?: {startSeconds: number; endSeconds: number}; tempo?: Partial<MusicalTempo>; options?: TempoMapInit; leadIn?: number} = {}) {
    const session = new SessionTransport(() => audio.currentTime, {leadInSeconds: leadIn, driftCheckIntervalMs: 0, tick: {createWorker: () => null}});
    sessions.push(session);
    const state = {map: new TempoMap(createMusicalTempo({bpm: 120, ...tempo}), options)};
    const source = createMusicalTimeSource(session, () => state.map.tempo, undefined, () => state.map);
    const element = mount(source), told: string[] = [];
    let start = 0;
    element.addEventListener('webscore:beat', event => { const {bar, beat} = (event as CustomEvent<ScoreMetronomeBeatDetail>).detail; told.push(`${bar}.${beat}`); });
    if (loop) await session.setLoop(loop);
    const heard = new Set<unknown>();
    return {
      element, session, told,
      async play() { await session.play(); start = session.scheduling.snapshot.originTime; },
      /** Let time go on to so many seconds after the start, a look at the clicks every 25 ms or so. */
      async run(to: number, by = 0.025) { while (audio.currentTime < start + to - 1e-9) { audio.currentTime = Math.min(start + to, audio.currentTime + by); ticks.fire(); await Promise.resolve(); } },
      setTempo(next: Partial<MusicalTempo>) { state.map = new TempoMap(createMusicalTempo({...state.map.tempo, ...next}), options); source.notify(); },
      now: () => round(audio.currentTime - start),
      /** The clicks made since the last call that were left to sound, with an accent's marked. */
      clicks: () => audio.nodes.filter(node => node.type === 'sine' && node.start.mock.calls.length && !heard.has(node)).flatMap(node => {
        heard.add(node);
        const [time] = node.start.mock.calls[0]! as [number];
        // Taken back before it sounded: stopped once for its length, and once more at once.
        return node.stop.mock.calls.length > 1 ? [] : [`${round(time - start)}${node.frequency.value === 1760 ? '!' : ''}`];
      }),
    };
  }

  it('clicks on every beat of every pass, and nothing past the loop\'s end', async () => {
    const it = await follow({loop: {startSeconds: 0, endSeconds: 2}});
    it.element.start();
    await it.play();
    await it.run(6.2);
    expect(it.clicks()).toEqual(['0!', '0.5', '1', '1.5', '2!', '2.5', '3', '3.5', '4!', '4.5', '5', '5.5', '6!']);
    expect(it.told).toEqual(['1.1', '1.2', '1.3', '1.4', '1.1', '1.2', '1.3', '1.4', '1.1', '1.2', '1.3', '1.4', '1.1']);
    // Ten passes on, it still does.
    await it.run(24);
    it.clicks();
    await it.run(26);
    expect(it.clicks()).toEqual(['24.5', '25', '25.5', '26!']);
  });

  it('clicks from where it is switched on, in whatever pass that is', async () => {
    const it = await follow({loop: {startSeconds: 0, endSeconds: 2}});
    await it.play();
    await it.run(5.2);
    it.element.start();
    await it.run(7.1);
    expect(it.clicks()).toEqual(['5.5', '6!', '6.5', '7']);
  });

  it('keeps to the beats of a loop that begins and ends beside them', async () => {
    // Bars of two seconds, a loop of 1.35 s from 0.3 s: beats at 0.5, 1 and 1.5, 0.2 s after each pass begins.
    const it = await follow({loop: {startSeconds: 0.3, endSeconds: 1.65}});
    it.element.start();
    await it.play();
    await it.run(4.3);
    expect(it.clicks()).toEqual(['0!', '0.5', '1', '1.5', '1.85', '2.35', '2.85', '3.2', '3.7', '4.2']);
    // The loop's end in between, and no click for a line that lies past it.
    expect(it.told.slice(3)).toEqual(['1.4', '1.2', '1.3', '1.4', '1.2', '1.3', '1.4']);
  });

  it('follows a tempo and a meter that change inside the loop', async () => {
    // Two beats a bar, 60 from the downbeat at 2 s: the loop from 1 to 4 s has beats at 1, 1.5, 2 and 3.
    const it = await follow({loop: {startSeconds: 1, endSeconds: 4}, tempo: {beatsPerBar: 2}, options: {changes: [{at: 2, bpm: 60, beatsPerBar: 3}]}});
    it.element.start();
    await it.play();
    await it.run(8.2);
    expect(it.clicks()).toEqual(['0!', '0.5', '1!', '1.5', '2!', '3', '4!', '4.5', '5!', '6', '7!', '7.5', '8!']);
    expect(it.told.slice(-4)).toEqual(['3.2', '2.1', '2.2', '3.1']);
  });

  it.each([true, false])('shows the tempo and the meter in force as playback comes to them, and sets the first tempo alone: clicking %s', async (running) => {
    const it = await follow({loop: {startSeconds: 0, endSeconds: 4}, options: {changes: [{at: 2, bpm: 60, beatsPerBar: 3}]}});
    const input = it.element.shadowRoot!.querySelector<HTMLInputElement>('[part~="score-metronome-tempo"] input')!;
    const shown = () => [input.value, stepsOf(it.element).length];
    const run = async (to: number) => { while (it.now() < to) { await it.run(Math.min(to, it.now() + 0.025)); messageClockFor(audio.native).tick(); } };
    if (running) it.element.start();
    expect(shown()).toEqual(['120', 4]);
    await it.play();
    await run(1.95);
    expect(shown()).toEqual(['120', 4]);
    await run(2.05);
    expect(shown()).toEqual(['60', 3]);
    await run(4.05); // the loop's jump
    expect(shown()).toEqual(['120', 4]);
    await run(6.05);
    expect(shown()).toEqual(['60', 3]);
    it.setTempo({bpm: 100});
    expect(shown()).toEqual(['60', 3]);
    await run(8.05);
    expect(shown()).toEqual(['100', 4]);
    // Nothing waits on the clock of an element that is gone.
    it.element.remove();
    expect(messageClockFor(audio.native).next).toBe(Infinity);
  });

  it('goes on in the pass now playing when the tempo, the rate or the loop change there, and after a seek and a pause', async () => {
    const it = await follow({loop: {startSeconds: 0, endSeconds: 2}});
    it.element.start();
    await it.play();
    await it.run(4.3);
    it.clicks();
    // In the third pass, 0.3 s into it: beats a second apart from here on, on whole seconds.
    it.setTempo({bpm: 60});
    await it.run(6.2);
    expect(it.clicks()).toEqual(['5', '6!']);
    // Twice as fast from 0.2 s into the fourth: 0.8 s of the loop in 0.4 s.
    await it.session.setRate(2);
    await it.run(7.7);
    expect(it.clicks()).toEqual(['6.6', '7.1!', '7.6']);
    await it.session.setRate(1);
    await it.session.setLoop({startSeconds: 1, endSeconds: 3});
    await it.run(9.7);
    const looped = it.clicks();
    expect(looped).toHaveLength(2);
    await it.session.seek(1.5);
    await it.run(it.now() + 0.6);
    expect(it.clicks()).toHaveLength(1);
    // Paused, nothing sounds; and going on, the beat ahead does, once.
    await it.session.pause();
    await it.run(it.now() + 3);
    expect(it.clicks()).toEqual([]);
    await it.session.play();
    await it.run(it.now() + 0.95);
    expect(it.clicks()).toHaveLength(1);
  });

  it('clicks once on a beat that a command finds a moment ahead', async () => {
    for (const [name, command] of [
      ['a tempo', (it: Awaited<ReturnType<typeof follow>>) => it.setTempo({bpm: 121})],
      ['a rate', (it: Awaited<ReturnType<typeof follow>>) => it.session.setRate(1.01)],
      ['a loop', (it: Awaited<ReturnType<typeof follow>>) => it.session.setLoop({startSeconds: 0, endSeconds: 4})],
    ] as const) {
      const it = await follow({loop: {startSeconds: 0, endSeconds: 2}, leadIn: 0.06});
      it.element.start();
      await it.play();
      // Ten milliseconds before the beat at 2.5 s, whose click is on its way.
      await it.run(2.49);
      const made = () => audio.nodes.filter(node => node.type === 'sine').length, before = made();
      await command(it);
      await it.run(2.6);
      // So close to its time it is not taken back and made again: its first milliseconds would be heard all the same.
      expect([it.clicks().map(Number.parseFloat).filter(time => time > 2.3), made() - before], name).toEqual([[2.5], 0]);
      it.element.stop();
    }
  });

  it('clicks on the bar the rate changes at, and on the bar that paused it when it plays on', async () => {
    const it = await follow();
    it.element.start();
    await it.play();
    const start = it.session.scheduling.snapshot.originTime;
    await it.run(2);
    await it.session.setRate(2);
    // Told a moment before the bar.
    await it.run(2.975);
    await it.session.pause(start + 3);
    await it.run(3.5);
    // The click of the bar it stands on, scheduled by then, is taken back.
    expect([it.clicks(), it.session.position]).toEqual([['0!', '0.5', '1', '1.5', '2!', '2.25', '2.5', '2.75'], expect.closeTo(4, 9)]);
    await it.session.play();
    const again = it.session.scheduling.snapshot.originTime - start;
    await it.run(again + 0.3);
    expect(it.clicks()).toEqual([`${round(again)}!`, `${round(again + 0.25)}`]);
  });

  it('clicks on a beat that lies just before the time a pause is for, as it would have', async () => {
    const it = await follow();
    it.element.start();
    await it.play();
    const start = it.session.scheduling.snapshot.originTime, made = () => audio.nodes.filter(node => node.type === 'sine').length;
    await it.run(1.02);
    await it.session.setRate(2);
    // At that rate the first beat of bar 2 comes at 1.51 s. The pause is told 50 ms before its time, with that click scheduled.
    await it.run(1.48);
    const before = made();
    await it.session.pause(start + 1.53);
    expect(made() - before).toBe(0);
    await it.run(2);
    expect([it.clicks(), it.told, it.session.position]).toEqual([['0!', '0.5', '1', '1.26', '1.51!'], ['1.1', '1.2', '1.3', '1.4', '2.1'], expect.closeTo(2.04, 9)]);
    // Nothing is lit while it stands, and it goes on with the next beat.
    expect(it.element.shadowRoot!.querySelector('[data-current]')).toBeNull();
    await it.session.play();
    const again = it.session.scheduling.snapshot.originTime - start;
    await it.run(again + 0.3);
    expect(it.clicks()).toEqual([`${round(again + 0.23)}`]);
  });

  it('clicks each beat once while the tempo is dragged, also one that a faster tempo passes over', async () => {
    const it = await follow({loop: {startSeconds: 0, endSeconds: 4}});
    it.element.start();
    await it.play();
    // 30 ms before the beat at 2 s, whose click is scheduled. At 124 that beat lies 35 ms behind: it sounds now.
    await it.run(1.97);
    it.setTempo({bpm: 124});
    await it.run(2.25);
    expect(it.clicks()).toEqual(['0!', '0.5', '1', '1.5', '1.97!']);
    // A step in every frame, down to 90 and up to 150, through the end of the loop.
    for (const [to, step] of [[90, -1], [150, 1]] as const) for (let bpm = to === 90 ? 122 : 91; bpm !== to + step; bpm += step) {
      it.setTempo({bpm});
      await it.run(it.now() + 0.016, 0.016);
    }
    await it.run(5);
    const beats = it.told.map(beat => { const [bar, of] = beat.split('.').map(Number) as [number, number]; return (bar - 1) * 4 + of - 1; });
    // One after another, and after the last of the pass the first.
    expect(beats.filter((beat, index) => index && beat !== beats[index - 1]! + 1)).toEqual([0]);
    expect(it.clicks()).toHaveLength(beats.length - 5);
  });

  it('is silent for the beats it slept through, and goes on with the next', async () => {
    const it = await follow({loop: {startSeconds: 0, endSeconds: 2}});
    it.element.start();
    await it.play();
    await it.run(1.2);
    it.clicks();
    // Woken once in 1.4 s, in the next pass.
    await it.run(2.6, 1.4);
    await it.run(4.1);
    expect(it.clicks()).toEqual(['3', '3.5', '4!']);
  });

  it('sleeps through beats of its own tempo as well, and does not click them late', () => {
    const element = mount(undefined, {bpm: '120'});
    element.start();
    audio.currentTime = 3;
    ticks.fire();
    audio.currentTime = 3.02;
    ticks.fire();
    expect(clicks().map(click => round(click.time))).toEqual([0.05, 3.05]);
  });
});

describe('<score-metronome> is composed of the UI Kit\'s objects (DEC-110, DEC-131)', () => {
  it('holds a toggle, the steps of the bar, a number and a button in its strip, and makes no control of its own', () => {
    const element = mount(undefined, {beats: '4'});
    const root = element.shadowRoot!;
    const objects = [['toggle', 'toggle'], ['beats', 'steps'], ['tempo', 'number'], ['tap', 'button']]
      .map(([place, object]) => root.querySelector(`[part~="score-metronome-${place}"] [part~="${object}-root"]`) !== null);
    expect(objects).toEqual([true, true, true, true]);
    // Every button and field in the strip belongs to an object.
    for (const control of root.querySelectorAll('button, input')) expect(control.closest('[class^="wui-"]')).not.toBeNull();
    expect(tapOf(element).getAttribute('aria-label')).toBe('Tap the tempo');
    // Its button taps on the page's clock: two taps 0.4 s apart are 150 beats a minute (DEC-175).
    let clock = 1000;
    const now = vi.spyOn(performance, 'now').mockImplementation(() => clock);
    tapOf(element).click();
    clock = 1400;
    tapOf(element).click();
    now.mockRestore();
    expect(element.bpm).toBe(150);
    element.remove();
    expect(root.querySelector('[part~="toggle-root"]')).toBeNull();
  });
});
