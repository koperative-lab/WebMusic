// @vitest-environment jsdom
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {MUSICAL_TIME, ModuleAudioEnvironment, ModuleCapabilities, ModuleContext, type MusicalTimeSource} from '@webmusic/kernel/module';
import {TempoMap, createMusicalTempo, type MusicalTempo} from '@webmusic/kernel/transport';
import {provideModuleContext} from '@webmusic/kernel/element';
import type {TickSource} from '@webmusic/kernel/tick';
import {hiddenDividers, readsItsOwnSetting} from '../../../../test-support/style-contract';
import {FakeAudioContext} from '../../../../test-support/web-audio';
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
