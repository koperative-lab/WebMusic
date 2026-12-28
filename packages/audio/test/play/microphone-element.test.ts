// @vitest-environment jsdom
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {ModuleAudioEnvironment, ModuleContext} from '@webmusic/kernel/module';
import {provideModuleContext} from '@webmusic/kernel/element';
import {hiddenDividers, readsItsOwnSetting} from '../../../../test/style-contract';
import {FakeAudioContext} from '../../../../test/web-audio';
import {defineAudioMicrophoneElement, type AudioMicrophoneElement} from '../../src/play/element';
import {defineAudioLevelAnalyzerElement} from '../../src/analyze/element';

/** A context that can take a microphone: the shared fake with a stream source. */
class MicrophoneContext extends FakeAudioContext {
  readonly createMediaStreamSource = vi.fn(() => (this as unknown as {createGain(): AudioNode}).createGain());
}

let getUserMedia = vi.fn<(constraints: MediaStreamConstraints) => Promise<MediaStream>>();
const stopped = vi.fn();

beforeEach(() => {
  getUserMedia = vi.fn(async () => ({getTracks: () => [{stop: stopped}]}) as unknown as MediaStream);
  stopped.mockClear();
  vi.stubGlobal('navigator', {mediaDevices: {getUserMedia}});
  vi.stubGlobal('AudioContext', MicrophoneContext);
  defineAudioMicrophoneElement();
});

afterEach(() => {
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** The toggle object's button in the strip's place for it, and whether the toggle is on. */
const toggleOf = (element: AudioMicrophoneElement) => element.shadowRoot!.querySelector<HTMLButtonElement>('[part~="audio-microphone-toggle"] button')!;
const isOn = (button: HTMLButtonElement) => button.closest('[data-on]')?.getAttribute('data-on');

const mount = (parent: HTMLElement = document.body): AudioMicrophoneElement => {
  const element = document.createElement('audio-microphone') as AudioMicrophoneElement;
  parent.append(element);
  return element;
};

describe('<audio-microphone> is composed of the UI Kit\'s objects (DEC-110, DEC-131)', () => {
  it('holds a toggle and a level in its strip, and makes no control of its own', () => {
    const element = mount();
    const root = element.shadowRoot!;
    expect([root.querySelector('[part~="audio-microphone-toggle"] [part~="toggle-root"]') !== null,
      root.querySelector('[part~="audio-microphone-level"] [part~="level-root"]') !== null]).toEqual([true, true]);
    for (const control of root.querySelectorAll('button, input')) expect(control.closest('[class^="wui-"]')).not.toBeNull();
    // The level is drawn from what the Element reads, scaled so speech reaches the middle.
    expect(parseFloat(root.querySelector<HTMLElement>('[part~="level-fill"]')!.style.width)).toBe(0);
    element.remove();
    expect(root.querySelector('[part~="toggle-root"]')).toBeNull();
  });

  it('divides the toggle from the level with the frame\'s hairline, which no place hides', () => {
    const element = mount();
    const css = [...element.shadowRoot!.querySelectorAll('style')].map((style) => style.textContent).join('\n');
    expect(hiddenDividers(css)).toEqual([]);
    expect(css).toMatch(/:where\(\.wam-strip__meter\)\{[^}]*border-inline-start:var\(--wm-line-width,1px\) solid var\(--wm-border,/);
    element.remove();
  });

  it('keeps the toggle\'s glyph apart from its face while it is on', () => {
    const element = mount();
    const css = [...element.shadowRoot!.querySelectorAll('style')].map((style) => style.textContent).join('\n');
    expect(css).toContain('.wam-strip__toggle > [data-on="true"]){--wm-control-background:var(--wam-strip-ink)');
    expect(readsItsOwnSetting(css)).toEqual([]);
    element.remove();
  });
});

describe('<audio-microphone> (DEC-108)', () => {
  it('opens the microphone from its button and offers it as the audio port of its module', async () => {
    const element = mount();
    const toggle = toggleOf(element);
    expect([element.open, element.module, isOn(toggle), toggle.getAttribute('aria-label')])
      .toEqual([false, undefined, 'false', 'Open the microphone']);
    const changes: boolean[] = [];
    element.addEventListener('webaudio:microphonechange', (event) => changes.push((event as CustomEvent<{open: boolean}>).detail.open));
    toggle.click();
    await vi.waitFor(() => expect(element.open).toBe(true));
    // The microphone is asked for raw: no processing that would change what an analyzer reads.
    expect(getUserMedia).toHaveBeenCalledWith({audio: {echoCancellation: false, noiseSuppression: false, autoGainControl: false}});
    const port = element.module!.getPort!('output');
    expect([port?.family, port?.direction, isOn(toggle), toggle.getAttribute('aria-label')])
      .toEqual(['audio', 'output', 'true', 'Close the microphone']);
    // It follows no default route: nothing plays it through the speakers.
    expect(port?.defaultDestination).toBeUndefined();
    toggle.click();
    expect([element.open, element.module, isOn(toggle)]).toEqual([false, undefined, 'false']);
    expect(stopped).toHaveBeenCalledTimes(1);
    expect(changes).toEqual([true, false]);
  });

  it('shows a refused microphone as an error and reports it', async () => {
    getUserMedia.mockRejectedValueOnce(new Error('Permission denied'));
    const element = mount();
    const errors: unknown[] = [];
    element.addEventListener('webaudio:error', (event) => errors.push((event as CustomEvent).detail));
    await expect(element.start()).rejects.toThrow('Permission denied');
    expect([element.open, (errors[0] as Error).message]).toEqual([false, 'Permission denied']);
    expect(element.shadowRoot!.textContent).toContain('Permission denied');
    // Asking again works once the user allows it.
    await element.start();
    expect(element.open).toBe(true);
  });

  it('closes when the microphone is unplugged, says why, and opens another when asked', async () => {
    const track = Object.assign(new EventTarget(), {stop: vi.fn(), readyState: 'live'});
    getUserMedia.mockResolvedValueOnce({getTracks: () => [track]} as unknown as MediaStream);
    const element = mount(), seen: unknown[] = [];
    element.addEventListener('webaudio:microphonechange', (event) => seen.push((event as CustomEvent<{open: boolean}>).detail.open));
    element.addEventListener('webaudio:error', (event) => seen.push((event as CustomEvent<Error>).detail.message));
    await element.start();
    track.readyState = 'ended';
    track.dispatchEvent(new Event('ended'));
    expect(seen).toEqual([true, false, expect.stringContaining('The microphone ended')]);
    expect([element.open, element.module, element.level, isOn(toggleOf(element))]).toEqual([false, undefined, 0, 'false']);
    expect(element.shadowRoot!.textContent).toContain('The microphone ended');
    await element.start();
    expect([element.open, getUserMedia.mock.calls.length]).toEqual([true, 2]);
    expect(element.shadowRoot!.textContent).not.toContain('The microphone ended');
  });

  it('borrows the audio context of the scope it is in, and closes when it leaves the page', async () => {
    const audio = new MicrophoneContext() as unknown as AudioContext;
    const scope = new ModuleContext({id: 'scope', audio: new ModuleAudioEnvironment({context: audio})});
    const parent = document.createElement('div');
    document.body.append(parent);
    provideModuleContext(parent, () => scope);
    const element = mount(parent);
    await element.start();
    expect((element.module!.getPort!('output') as unknown as {context: BaseAudioContext}).context).toBe(audio);
    element.remove();
    expect([element.open, stopped.mock.calls.length]).toEqual([false, 1]);
  });

  it('counts a broken sample as silence in the level it reads', async () => {
    let next: FrameRequestCallback | undefined;
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => { next = callback; return 1; });
    const element = mount();
    await element.start();
    const context = (element.module!.getPort!('output') as unknown as {context: MicrophoneContext}).context;
    const analyser = context.createAnalyser.mock.results[0]!.value as {getFloatTimeDomainData(samples: Float32Array): void};
    for (const broken of [0.5, NaN, Infinity]) {
      analyser.getFloatTimeDomainData = (samples) => { samples.fill(0.5)[3] = broken; };
      next!(0);
      expect(element.level).toBeCloseTo(0.5, 2);
    }
    element.stop();
    expect(element.level).toBe(0);
  });

  it('is heard by an analyzer that names it as its input', async () => {
    defineAudioLevelAnalyzerElement();
    const element = mount();
    element.id = 'mic';
    const analyzer = document.createElement('audio-level');
    analyzer.setAttribute('input', '#mic');
    document.body.append(analyzer);
    await element.start();
    // The analyzer taps the microphone's port with an analyser of its own, beside the one the level reads.
    const context = (element.module!.getPort!('output') as unknown as {context: {createAnalyser: ReturnType<typeof vi.fn>}}).context;
    await vi.waitFor(() => expect(context.createAnalyser).toHaveBeenCalledTimes(2));
    // Closed, the microphone's module is gone and the analyzer lets go of its tap.
    const released = vi.spyOn(context.createAnalyser.mock.results[1]!.value as {disconnect(): void}, 'disconnect');
    element.stop();
    await vi.waitFor(() => expect(released).toHaveBeenCalled());
  });
});
