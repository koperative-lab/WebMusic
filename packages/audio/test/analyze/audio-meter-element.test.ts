// @vitest-environment jsdom

import {afterEach, beforeAll, beforeEach, describe, expect, it, vi} from 'vitest';
import {
  AudioMeterElement,
  defineAudioMeterElement,
} from '../../src/analyze/element/audio-meter';
import type {
  AudioMeterController,
  AudioMeterControllerOptions,
} from '../../src/analyze/headless/meter';
import type {AudioMeterPainter} from '../../src/analyze/render/meter-display';

/** Records the options the element hands to the controller factory hook. */
class ProbeAudioMeterElement extends AudioMeterElement {
  built: AudioMeterControllerOptions[] = [];

  protected override createMeterController(
    options: AudioMeterControllerOptions,
  ): AudioMeterController {
    this.built.push(options);
    return super.createMeterController(options);
  }
}

beforeAll(() => {
  defineAudioMeterElement('test-audio-meter');
  if (!customElements.get('probe-audio-meter')) {
    customElements.define('probe-audio-meter', ProbeAudioMeterElement);
  }
});

/** A recording 2D context, so the stage's synchronous first paint can run under jsdom. */
function fakeContext(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  const state: Record<string, unknown> = {
    canvas,
    createImageData: (width: number, height: number) => ({width, height, data: new Uint8ClampedArray(width * height * 4)}),
  };
  return new Proxy(state, {
    get(target, key) {
      if (key === 'then') return undefined;
      if (key in target) return target[key as string];
      return () => undefined;
    },
    set(target, key, value) {
      target[key as string] = value;
      return true;
    },
  }) as unknown as CanvasRenderingContext2D;
}

beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
    return fakeContext(this);
  } as never);
});

afterEach(() => {
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function node() {
  return {connect: vi.fn(), disconnect: vi.fn()};
}

type FakeAnalyser = ReturnType<typeof node> & {
  fftSize: number;
  smoothingTimeConstant: number;
  frequencyBinCount: number;
  minDecibels: number;
  maxDecibels: number;
  context: unknown;
  getByteTimeDomainData: ReturnType<typeof vi.fn>;
  getByteFrequencyData: ReturnType<typeof vi.fn>;
  getFloatTimeDomainData: ReturnType<typeof vi.fn>;
  getFloatFrequencyData: ReturnType<typeof vi.fn>;
};

/** A context that can build the owned tap and the stereo branch. */
function ownedContext(sample = 0) {
  const gains: ReturnType<typeof node>[] = [];
  const splitters: ReturnType<typeof node>[] = [];
  const analysers: FakeAnalyser[] = [];
  const context = {
    sampleRate: 48_000,
    createGain: vi.fn(() => {
      const gain = node();
      gains.push(gain);
      return gain;
    }),
    createChannelSplitter: vi.fn(() => {
      const splitter = node();
      splitters.push(splitter);
      return splitter;
    }),
    createAnalyser: vi.fn(() => {
      const analyser: FakeAnalyser = {
        ...node(),
        fftSize: 4,
        smoothingTimeConstant: 0,
        frequencyBinCount: 8,
        minDecibels: -100,
        maxDecibels: -30,
        context,
        getByteTimeDomainData: vi.fn((buffer: Uint8Array) => buffer.fill(128)),
        getByteFrequencyData: vi.fn((buffer: Uint8Array) => buffer.fill(128)),
        getFloatTimeDomainData: vi.fn((buffer: Float32Array) => buffer.fill(sample)),
        getFloatFrequencyData: vi.fn((buffer: Float32Array) => buffer.fill(-60)),
      };
      analysers.push(analyser);
      return analyser;
    }),
  };
  return {context: context as unknown as BaseAudioContext, gains, splitters, analysers};
}

function externalAnalyser(): FakeAnalyser {
  const fixture = ownedContext(0.25);
  const analyser = fixture.context.createAnalyser() as unknown as FakeAnalyser;
  fixture.analysers.length = 0;
  return analyser;
}

/** Keep the presenter's paint loop from running across a test. */
function stubFrames(): void {
  vi.stubGlobal('requestAnimationFrame', vi.fn(() => 3));
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
}

describe('<audio-meter> shared UI composition', () => {
  it('keeps its graph while type, theme and bars change only the display', () => {
    stubFrames();
    const fixture = ownedContext();
    const element = document.createElement('test-audio-meter') as AudioMeterElement;
    element.context = fixture.context;
    const firstInput = element.input;
    document.body.append(element);

    const stage = element.shadowRoot?.querySelector('.wrap');
    expect(stage).not.toBeNull();
    // The stage part is named after the tag, as the Analyze tools' are (DEC-168).
    expect(stage?.getAttribute('part')).toContain('audio-meter-stage');
    expect(stage?.getAttribute('role')).toBe('img');
    expect(element.shadowRoot?.querySelector('canvas')).not.toBeNull();
    expect(element.shadowRoot?.querySelector('.frame')?.getAttribute('part')).toBe('frame audio-meter-frame');
    expect(fixture.context.createAnalyser).toHaveBeenCalledOnce();
    expect(element.type).toBe('vu');
    expect(element.snapshot?.type).toBe('vu');

    element.setAttribute('type', 'rta');
    element.setAttribute('bands', 'octave');
    element.setAttribute('theme', 'color');

    expect(element.input).toBe(firstInput);
    expect(fixture.context.createAnalyser).toHaveBeenCalledOnce();
    expect(element.shadowRoot?.querySelector('.wrap')).toBe(stage);
    expect(element.type).toBe('rta');
    expect(element.theme).toBe('color');
    expect(element.snapshot?.type).toBe('rta');
    expect(element.snapshot?.type === 'rta' && element.snapshot.resolution).toBe('octave');

    element.remove();
    expect(fixture.gains.every((gain) => gain.disconnect.mock.calls.length === 1)).toBe(true);
    expect(element.snapshot).toBeUndefined();
    document.body.append(element);
    expect(element.input).not.toBe(firstInput);
    expect(fixture.context.createAnalyser).toHaveBeenCalledTimes(2);
    expect(element.shadowRoot?.querySelectorAll('.frame')).toHaveLength(1);
    expect(element.shadowRoot?.querySelectorAll('.wrap')).toHaveLength(1);
  });

  it('never disconnects a borrowed analyser', () => {
    stubFrames();
    const external = externalAnalyser();
    const element = document.createElement('test-audio-meter') as AudioMeterElement;
    element.analyser = external as unknown as AnalyserNode;
    document.body.append(element);
    element.remove();

    expect(external.disconnect).not.toHaveBeenCalled();
    expect(element.analyser).toBe(external);
  });

  it('shows waiting feedback without a source and clears it once one arrives', () => {
    stubFrames();
    const painted = vi.fn();
    class PaintingMeter extends AudioMeterElement {
      protected override createMeterPainter(): AudioMeterPainter {
        const painter = super.createMeterPainter();
        return {paint: (...args: Parameters<AudioMeterPainter['paint']>) => { painted(...args); painter.paint(...args); }};
      }
    }
    if (!customElements.get('painting-audio-meter')) customElements.define('painting-audio-meter', PaintingMeter);
    const element = document.createElement('painting-audio-meter') as AudioMeterElement;
    document.body.append(element);
    const status = element.shadowRoot?.querySelector<HTMLElement>('.wui-stage__status');
    expect(status?.hidden).toBe(false);
    expect(status?.querySelector<HTMLElement>('.wui-status')?.dataset.kind).toBe('waiting');
    expect(element.snapshot).toBeUndefined();
    // The meter is drawn at rest under the indicator, not left blank (DEC-082).
    expect(painted).toHaveBeenCalled();
    expect(painted.mock.calls.at(-1)![1]).toMatchObject({type: 'vu', silent: true});

    element.context = ownedContext().context;
    expect(element.shadowRoot?.querySelector<HTMLElement>('.wui-stage__status')?.hidden).toBe(true);
    expect(element.snapshot?.type).toBe('vu');
  });
});

describe('<audio-meter> display frame (DEC-168)', () => {
  /**
   * The element's own style node: the UI Kit's display frame, with the outer
   * surface, the frame height and the token probe the painters read. It never
   * redeclares a public token.
   */
  function bridges(element: AudioMeterElement): HTMLStyleElement[] {
    return [...(element.shadowRoot?.querySelectorAll('style') ?? [])].filter((style) =>
      (style.textContent ?? '').includes('--wm-audio-meter-background'),
    );
  }

  it('reads the tag\'s tokens before the shared roles, and no retired name', () => {
    stubFrames();
    const element = document.createElement('test-audio-meter') as AudioMeterElement;
    element.context = ownedContext().context;
    document.body.append(element);

    const bridge = bridges(element)[0]?.textContent ?? '';
    expect(bridge).toContain('background:var(--wm-audio-meter-background,var(--wm-component-background,var(--wm-surface,');
    expect(bridge).toContain('color:var(--wm-audio-meter-foreground,var(--wm-foreground,');
    expect(bridge).toContain('caret-color:var(--wm-audio-meter-muted,var(--wm-foreground-muted,');
    expect(bridge).toContain('border-top-color:var(--wm-audio-meter-line,var(--wm-border,');
    expect(bridge).toContain('border-bottom-color:var(--wm-audio-meter-warning,var(--wm-warning,');
    expect(bridge).toContain('border-left-color:var(--wm-audio-meter-danger,var(--wm-danger,');
    for (const retired of ['--wameter-', '--wm-meter-', '--wm-audio-meter-surface-', '--wm-analysis-']) expect(bridge).not.toContain(retired);
    expect(bridge).not.toMatch(/--wm-audio-meter-[a-z-]+:/);
    expect(element.shadowRoot?.querySelector('.palette')).not.toBeNull();
  });

  it('keeps exactly one bridge node and one frame across display and source changes', () => {
    stubFrames();
    const element = document.createElement('test-audio-meter') as AudioMeterElement;
    element.context = ownedContext().context;
    document.body.append(element);
    const first = bridges(element)[0];
    const frame = element.shadowRoot?.querySelector('.frame');

    element.setAttribute('type', 'history');
    element.setAttribute('type', 'stereometer');
    element.context = ownedContext().context;
    element.setAttribute('type', 'vu');

    expect(bridges(element)).toEqual([first]);
    expect(element.shadowRoot?.querySelector('.frame')).toBe(frame);
    expect(element.shadowRoot?.querySelectorAll('.wui-stage')).toHaveLength(1);
    expect(element.shadowRoot?.querySelectorAll('.palette')).toHaveLength(1);
  });

  it('sizes the frame adaptively per type and preset until a height token takes over', () => {
    stubFrames();
    const element = document.createElement('test-audio-meter') as AudioMeterElement;
    element.context = ownedContext().context;
    document.body.append(element);
    const frame = element.shadowRoot!.querySelector<HTMLElement>('.frame')!;
    expect(frame.style.getPropertyValue('--wui-display-aspect')).toBe('2.6');
    expect(frame.style.getPropertyValue('--wui-display-max-height')).toBe('var(--wm-surface-md, 144px)');
    expect(frame.style.getPropertyValue('--wui-display-height')).toBe('');
    element.setAttribute('type', 'stereometer');
    // A wide stereometer fills its frame with the stereo field beside the diamond (DEC-164).
    expect(frame.style.getPropertyValue('--wui-display-aspect')).toBe('2.6');
    const bridge = bridges(element)[0]?.textContent ?? '';
    expect(bridge).toContain('aspect-ratio:var(--wui-display-aspect,3)');
    expect(bridge).toContain('height:var(--wm-audio-meter-height,var(--wui-display-height,auto))');
    expect(bridge).toContain('max-height:var(--wm-audio-meter-height,var(--wui-display-max-height,none))');
    expect(bridge).toContain('min-height:var(--wm-audio-meter-min-height,var(--wui-display-min-height,3rem))');
  });
});

describe('<audio-meter> freeze and hold (DEC-168)', () => {
  it('paints its last reading while frozen and reads nothing, and a new source thaws it', () => {
    stubFrames();
    const fixture = ownedContext(0.5);
    const element = document.createElement('test-audio-meter') as AudioMeterElement;
    element.context = fixture.context;
    document.body.append(element);
    const analyser = fixture.analysers[0]!;
    const snapshot = element.snapshot;
    expect(snapshot?.type).toBe('vu');
    const reads = () => analyser.getFloatTimeDomainData.mock.calls.length + analyser.getByteTimeDomainData.mock.calls.length;

    element.frozen = true;
    expect(element.getAttribute('frozen')).toBe('');
    const before = reads();
    element.setAttribute('theme', 'color');
    expect(reads()).toBe(before);
    expect(element.snapshot).toBe(snapshot);

    element.frozen = false;
    element.setAttribute('theme', 'mono');
    expect(reads()).toBeGreaterThan(before);

    element.frozen = true;
    element.context = ownedContext(0.1).context;
    expect(element.frozen).toBe(false);
  });

  it('lets go of its holds from code', () => {
    stubFrames();
    const element = document.createElement('test-audio-meter') as AudioMeterElement;
    element.context = ownedContext(0.5).context;
    document.body.append(element);
    const display = (element as unknown as {display: {resetHolds(): void}}).display;
    const resetHolds = vi.spyOn(display, 'resetHolds');
    element.resetHold();
    expect(resetHolds).toHaveBeenCalledOnce();
    expect(AudioMeterElement.observedAttributes).toContain('frozen');
  });
});

describe('<audio-meter> sizing', () => {
  it('maps size presets onto the surface tiers and reflects the property', () => {
    stubFrames();
    const element = document.createElement('test-audio-meter') as AudioMeterElement;
    element.setAttribute('size', 'sm');
    element.context = ownedContext().context;
    document.body.append(element);
    const frame = element.shadowRoot!.querySelector<HTMLElement>('.frame')!;
    expect(element.size).toBe('sm');
    expect(frame.style.getPropertyValue('--wui-display-max-height')).toBe('var(--wm-surface-sm, 72px)');
    element.size = 'lg';
    expect(element.getAttribute('size')).toBe('lg');
    expect(frame.style.getPropertyValue('--wui-display-max-height')).toBe('var(--wm-surface-lg, 216px)');
    element.setAttribute('size', 'huge');
    expect(element.size).toBe('md');
    expect(frame.style.getPropertyValue('--wui-display-max-height')).toBe('var(--wm-surface-md, 144px)');
  });

  it('fixes the height from the attribute, in pixels for a bare number, and restores the preset when cleared', () => {
    stubFrames();
    const element = document.createElement('test-audio-meter') as AudioMeterElement;
    element.setAttribute('size', 'lg');
    element.context = ownedContext().context;
    document.body.append(element);
    const frame = element.shadowRoot!.querySelector<HTMLElement>('.frame')!;
    element.setAttribute('height', '12rem');
    expect(element.height).toBe('12rem');
    expect(frame.style.getPropertyValue('--wui-display-height')).toBe('12rem');
    expect(frame.style.getPropertyValue('--wui-display-max-height')).toBe('12rem');
    element.height = 96;
    expect(element.getAttribute('height')).toBe('96');
    expect(frame.style.getPropertyValue('--wui-display-height')).toBe('96px');
    expect(frame.style.getPropertyValue('--wui-display-max-height')).toBe('96px');
    // A fixed height is the frame's however small: the 3rem floor gives way,
    // as in every display frame (DEC-167, DEC-168).
    expect(frame.style.getPropertyValue('--wui-display-min-height')).toBe('0px');
    element.height = undefined;
    expect(element.hasAttribute('height')).toBe(false);
    expect(frame.style.getPropertyValue('--wui-display-height')).toBe('');
    expect(frame.style.getPropertyValue('--wui-display-max-height')).toBe('var(--wm-surface-lg, 216px)');
    expect(frame.style.getPropertyValue('--wui-display-min-height')).toBe('');
  });

  it('writes an explicit width onto the host and removes only what it wrote', () => {
    stubFrames();
    const element = document.createElement('test-audio-meter') as AudioMeterElement;
    element.style.setProperty('width', '50%');
    element.context = ownedContext().context;
    document.body.append(element);
    expect(element.style.getPropertyValue('width')).toBe('50%');
    element.setAttribute('width', '320');
    expect(element.width).toBe('320px');
    expect(element.style.getPropertyValue('width')).toBe('320px');
    element.width = '20rem';
    expect(element.style.getPropertyValue('width')).toBe('20rem');
    element.removeAttribute('width');
    expect(element.width).toBeUndefined();
    expect(element.style.getPropertyValue('width')).toBe('');
    const fluid = document.createElement('test-audio-meter') as AudioMeterElement;
    fluid.style.setProperty('width', '40%');
    document.body.append(fluid);
    expect(fluid.style.getPropertyValue('width')).toBe('40%');
  });

  it('keeps the graph and stage while the box changes', () => {
    stubFrames();
    const fixture = ownedContext();
    const element = document.createElement('test-audio-meter') as AudioMeterElement;
    element.context = fixture.context;
    document.body.append(element);
    const stage = element.shadowRoot?.querySelector('.wrap');
    element.setAttribute('size', 'sm');
    element.setAttribute('height', '5rem');
    element.setAttribute('width', '240');
    expect(element.shadowRoot?.querySelector('.wrap')).toBe(stage);
    expect(fixture.context.createAnalyser).toHaveBeenCalledOnce();
    expect(fixture.gains.every((gain) => gain.disconnect.mock.calls.length === 0)).toBe(true);
  });
});

describe('<audio-meter> live attributes', () => {
  it('renames the mounted presenter without destroying it', () => {
    stubFrames();
    const fixture = ownedContext();
    const element = document.createElement('test-audio-meter') as AudioMeterElement;
    element.setAttribute('aria-label', 'Bus A');
    element.context = fixture.context;
    document.body.append(element);
    const presenter = element.shadowRoot?.querySelector('.wrap');
    expect(presenter?.getAttribute('aria-label')).toBe('Bus A');

    element.setAttribute('aria-label', 'Bus B');

    expect(element.shadowRoot?.querySelector('.wrap')).toBe(presenter);
    expect(presenter?.getAttribute('aria-label')).toBe('Bus B');
    expect(fixture.context.createAnalyser).toHaveBeenCalledOnce();
  });

  it('restores the type default name in place when the author name is cleared', () => {
    stubFrames();
    const element = document.createElement('test-audio-meter') as AudioMeterElement;
    element.setAttribute('aria-label', 'Bus A');
    element.context = ownedContext().context;
    document.body.append(element);
    const presenter = element.shadowRoot?.querySelector('.wrap');

    element.removeAttribute('aria-label');

    const renamed = element.shadowRoot?.querySelector('.wrap');
    expect(renamed).toBe(presenter);
    expect(renamed?.getAttribute('aria-label')).toBe('VU meter');
    element.setAttribute('type', 'history');
    expect(renamed?.getAttribute('aria-label')).toBe('Loudness history');
    element.setAttribute('aria-label', 'Bus C');
    element.setAttribute('type', 'tuner');
    expect(renamed?.getAttribute('aria-label')).toBe('Bus C');
  });

  it('passes the tuning attributes to the controller and omits absent ones', () => {
    stubFrames();
    const fixture = ownedContext();
    const element = document.createElement('probe-audio-meter') as ProbeAudioMeterElement;
    element.setAttribute('fft-size', '256');
    element.setAttribute('smoothing-time-constant', '0.25');
    element.setAttribute('level-scale', '3');
    element.setAttribute('peak-decay', '0.05');
    element.context = fixture.context;
    document.body.append(element);

    expect(element.built).toEqual([
      {
        context: fixture.context,
        fftSize: 256,
        smoothingTimeConstant: 0.25,
        levelScale: 3,
        peakDecay: 0.05,
      },
    ]);
    expect(fixture.analysers[0]?.fftSize).toBe(256);
    expect(fixture.analysers[0]?.smoothingTimeConstant).toBe(0.25);

    const plain = document.createElement('probe-audio-meter') as ProbeAudioMeterElement;
    plain.context = fixture.context;
    document.body.append(plain);
    expect(plain.built).toEqual([{context: fixture.context}]);
  });

  it('updates tuning without replacing the controller or its audio ports', () => {
    stubFrames();
    const fixture = ownedContext();
    const element = document.createElement('probe-audio-meter') as ProbeAudioMeterElement;
    element.context = fixture.context;
    document.body.append(element);

    const input = element.input;
    const output = element.output;
    const source = node(); const destination = node();
    source.connect(input); output?.connect(destination as unknown as AudioNode);
    element.setAttribute('fft-size', '512');

    expect(element.built).toEqual([{context: fixture.context}]);
    expect(fixture.analysers.at(-1)?.fftSize).toBe(512);
    expect(fixture.context.createAnalyser).toHaveBeenCalledOnce();
    expect(element.input).toBe(input); expect(element.output).toBe(output);
    expect(fixture.gains.every(gain => gain.disconnect.mock.calls.length === 0)).toBe(true);
    expect(source.connect).toHaveBeenCalledWith(input);
    expect(output?.connect).toHaveBeenCalledWith(destination);
    element.removeAttribute('fft-size');
    expect(fixture.analysers[0]?.fftSize).toBe(1024);
    expect(element.input).toBe(input);
    expect(element.shadowRoot?.querySelector('.wrap')).not.toBeNull();
  });
});

describe('<audio-meter> tuner', () => {
  /** Every analyser of the context hears the same string, each through its own window. */
  function hear(analysers: FakeAnalyser[], hz: number): void {
    for (const analyser of analysers) {
      analyser.getFloatTimeDomainData.mockImplementation((buffer: Float32Array) => {
        for (let i = 0; i < buffer.length; i++) {
          const t = 2 * Math.PI * hz * (i - buffer.length) / 48_000;
          buffer[i] = 0.2 * (Math.sin(t) + 1.3 * Math.sin(2 * t + 1) + 0.5 * Math.sin(3 * t + 2));
        }
      });
    }
  }

  it.each(['context', 'analyser'] as const)('names the strings of a bass with its default settings from .%s, and gives the window back', (route) => {
    stubFrames();
    const fixture = ownedContext(0.25);
    const borrowed = route === 'analyser' ? fixture.context.createAnalyser() as unknown as FakeAnalyser : undefined;
    if (borrowed) borrowed.fftSize = 1_024;
    const element = document.createElement('test-audio-meter') as AudioMeterElement;
    element.setAttribute('type', 'tuner');
    if (borrowed) element.analyser = borrowed as unknown as AnalyserNode;
    else element.context = fixture.context;
    document.body.append(element);
    const [read, branch] = fixture.analysers;
    expect(fixture.analysers).toHaveLength(2);
    expect([read!.fftSize, branch!.fftSize]).toEqual([1_024, 4_096]);
    for (const [hz, note] of [[30.868, 'B0'], [41.203, 'E1'], [55, 'A1'], [73.416, 'D2'], [97.999, 'G2']] as const) {
      hear(fixture.analysers, hz);
      element.resetHold(); // Paints a frame.
      expect(element.snapshot, note).toMatchObject({type: 'tuner', note, live: true});
    }
    element.setAttribute('fft-size', '256'); // The window of the other displays; the tuner keeps its own.
    expect(branch!.fftSize).toBe(4_096);
    element.setAttribute('type', 'vu');
    expect(read!.disconnect.mock.calls).toEqual([[branch]]);
    expect(branch!.disconnect).toHaveBeenCalledOnce();
    element.setAttribute('type', 'tuner');
    expect(fixture.analysers).toHaveLength(3);
    element.remove();
    expect(fixture.analysers[2]!.disconnect).toHaveBeenCalledOnce();
    if (borrowed) expect(borrowed.disconnect.mock.calls.every((call) => call.length === 1)).toBe(true);
  });

  it('reports a long window it cannot build and reads the analyser as it is', () => {
    stubFrames();
    const fixture = ownedContext(0.25);
    const element = document.createElement('test-audio-meter') as AudioMeterElement;
    const errors: unknown[] = [];
    element.addEventListener('webaudio:error', (event) => errors.push((event as CustomEvent).detail));
    element.context = fixture.context;
    document.body.append(element);
    vi.mocked(fixture.context.createAnalyser).mockImplementationOnce(() => { throw new Error('no analyser'); });
    element.setAttribute('type', 'tuner');
    expect(errors).toMatchObject([{message: 'no analyser'}]);
    hear(fixture.analysers, 220);
    element.resetHold();
    expect(element.snapshot).toMatchObject({type: 'tuner', note: 'A3', live: true});
  });
});

describe('<audio-meter> display types', () => {
  it('maps a legacy mode onto a type until type is set, and reflects type and theme properties', () => {
    stubFrames();
    const element = document.createElement('test-audio-meter') as AudioMeterElement;
    // The legacy spectrum mode draws the band levels, the meter's one spectral display (DEC-165).
    element.setAttribute('mode', 'spectrum');
    element.context = ownedContext().context;
    document.body.append(element);
    expect(element.type).toBe('rta');
    expect(element.snapshot?.type).toBe('rta');
    element.setAttribute('mode', 'level');
    expect(element.type).toBe('vu');
    element.type = 'tuner';
    expect(element.getAttribute('type')).toBe('tuner');
    expect(element.type).toBe('tuner');
    element.setAttribute('type', 'bogus');
    expect(element.type).toBe('vu');
    // The displays an Analyze tool owns are no meter type (DEC-165), nor the
    // scrolling histories <audio-live> draws (DEC-167): they read as an unknown word.
    for (const retired of ['spectrum', 'oscilloscope', 'waveform', 'spectrogram']) {
      element.setAttribute('type', retired);
      expect(element.type, retired).toBe('vu');
    }
    expect(element.theme).toBe('mono');
    element.theme = 'color';
    expect(element.getAttribute('theme')).toBe('color');
  });

  it('reads display attributes into the reduction without touching the graph', () => {
    stubFrames();
    const fixture = ownedContext(0.5);
    const element = document.createElement('test-audio-meter') as AudioMeterElement;
    element.setAttribute('type', 'rta');
    element.setAttribute('bands', 'octave');
    element.setAttribute('fft-size', '64');
    element.context = fixture.context;
    document.body.append(element);
    const input = element.input;
    const bands = element.snapshot;
    expect(bands?.type).toBe('rta');
    if (bands?.type !== 'rta') return;
    expect(bands.resolution).toBe('octave');
    expect(bands.centers[0]).toBe(31.5);
    element.setAttribute('bands', 'third');
    const thirds = element.snapshot;
    if (thirds?.type !== 'rta') return;
    expect([thirds.resolution, thirds.centers[0]]).toEqual(['third', 25]);

    element.setAttribute('type', 'loudness');
    element.setAttribute('loudness-mode', 'rms-fast');
    const loud = element.snapshot;
    expect(loud?.type).toBe('loudness');
    if (loud?.type !== 'loudness') return;
    expect(loud.unit).toBe('dB');
    expect(loud.mode).toBe('rms-fast');
    expect(loud.value).toBeCloseTo(20 * Math.log10(0.5), 3);

    element.setAttribute('type', 'vu');
    element.setAttribute('reference-dbfs', '-12');
    const vu = element.snapshot;
    if (vu?.type !== 'vu') return;
    expect(vu.referenceDbfs).toBe(-12);
    // The loudness type attached and released its channel analysers; the owned
    // tap itself was never rebuilt.
    expect(element.input).toBe(input);
    expect(fixture.analysers[0]!.fftSize).toBe(64);
    expect(fixture.gains[0]!.disconnect).not.toHaveBeenCalled();
    expect(fixture.gains[1]!.disconnect).not.toHaveBeenCalled();
  });

  it('attaches the owned stereo branch only for stereometer and loudness and releases it on type change and removal', () => {
    stubFrames();
    const fixture = ownedContext(0.25);
    const element = document.createElement('test-audio-meter') as AudioMeterElement;
    element.context = fixture.context;
    document.body.append(element);
    expect(fixture.context.createChannelSplitter).not.toHaveBeenCalled();

    element.setAttribute('type', 'stereometer');
    expect(fixture.context.createChannelSplitter).toHaveBeenCalledOnce();
    expect(fixture.analysers).toHaveLength(3);
    const [tap, left, right] = fixture.analysers;
    const fanOut = fixture.gains[2]!;
    expect(tap!.connect).toHaveBeenCalledWith(fanOut);
    expect(fixture.splitters[0]!.connect).toHaveBeenCalledWith(left, 0);
    expect(fixture.splitters[0]!.connect).toHaveBeenCalledWith(right, 1);
    const snapshot = element.snapshot;
    expect(snapshot?.type).toBe('stereometer');
    if (snapshot?.type !== 'stereometer') return;
    expect(snapshot.stereo).toBe(true);
    expect(left!.getFloatTimeDomainData).toHaveBeenCalled();

    element.setAttribute('type', 'loudness');
    expect(fixture.context.createChannelSplitter).toHaveBeenCalledOnce();
    expect(element.snapshot?.type === 'loudness' && element.snapshot.stereo).toBe(true);

    element.setAttribute('type', 'vu');
    expect(tap!.disconnect).toHaveBeenCalledTimes(1);
    expect(tap!.disconnect).toHaveBeenCalledWith(fanOut);
    expect(fanOut.disconnect).toHaveBeenCalledOnce();
    expect(left!.disconnect).toHaveBeenCalledOnce();
    expect(right!.disconnect).toHaveBeenCalledOnce();

    element.setAttribute('type', 'stereometer');
    expect(fixture.context.createChannelSplitter).toHaveBeenCalledTimes(2);
    element.remove();
    // The branch is released before the owned tap is disposed: one selective
    // disconnect for the branch edge, then the tap's own full disconnect.
    expect(tap!.disconnect).toHaveBeenCalledTimes(3);
    expect(tap!.disconnect.mock.calls[1]).toEqual([fixture.gains[3]]);
    expect(tap!.disconnect.mock.calls[2]).toEqual([]);
  });

  it('fans a borrowed analyser out for the stereometer and removes only that edge on cleanup', () => {
    stubFrames();
    const external = externalAnalyser();
    const element = document.createElement('test-audio-meter') as AudioMeterElement;
    element.setAttribute('type', 'stereometer');
    element.analyser = external as unknown as AnalyserNode;
    document.body.append(element);
    expect(external.connect).toHaveBeenCalledOnce();
    const fanOut = external.connect.mock.calls[0]![0];
    expect(element.snapshot?.type === 'stereometer' && element.snapshot.stereo).toBe(true);

    element.remove();
    expect(external.disconnect).toHaveBeenCalledOnce();
    expect(external.disconnect).toHaveBeenCalledWith(fanOut);
    document.body.append(element);
    expect(external.connect).toHaveBeenCalledTimes(2);
    element.analyser = undefined;
    expect(external.disconnect).toHaveBeenCalledTimes(2);
    expect(external.disconnect.mock.calls.every((call) => call.length === 1)).toBe(true);
  });

  it('reports a failed stereo branch as an error while keeping the display live', () => {
    stubFrames();
    const fixture = ownedContext(0.25);
    vi.mocked(fixture.context.createChannelSplitter).mockImplementation(() => {
      throw new Error('splitter unavailable');
    });
    const element = document.createElement('test-audio-meter') as AudioMeterElement;
    const errors = vi.fn();
    element.addEventListener('webaudio:error', errors);
    element.context = fixture.context;
    document.body.append(element);
    element.setAttribute('type', 'stereometer');
    expect(errors).toHaveBeenCalledOnce();
    const snapshot = element.snapshot;
    expect(snapshot?.type).toBe('stereometer');
    if (snapshot?.type !== 'stereometer') return;
    expect(snapshot.stereo).toBe(false);
    expect(Array.from(snapshot.right)).toEqual(Array.from(snapshot.left));
  });

  it('paints with a palette resolved from its tokens and falls back to neutral defaults', () => {
    stubFrames();
    const fixture = ownedContext(0.25);
    const element = document.createElement('test-audio-meter') as AudioMeterElement;
    element.context = fixture.context;
    document.body.append(element);
    const probe = element.shadowRoot?.querySelector<HTMLElement>('.palette');
    expect(probe).not.toBeNull();
    expect(() => element.setAttribute('theme', 'color')).not.toThrow();
    expect(() => element.setAttribute('theme', 'mono')).not.toThrow();
    expect(element.snapshot?.type).toBe('vu');
  });
});

describe('<audio-meter> failed changes preserve the current route', () => {
  it('reports invalid tuning while preserving ports, presenter and previous settings', () => {
    stubFrames();
    const fixture = ownedContext();
    const element = document.createElement('test-audio-meter') as AudioMeterElement;
    element.context = fixture.context; document.body.append(element);
    const input = element.input, output = element.output;
    const presenter = element.shadowRoot?.querySelector('.wrap');
    const errors = vi.fn(); element.addEventListener('webaudio:error', errors);
    element.setAttribute('fft-size', '1000');
    expect(errors).toHaveBeenCalledOnce();
    expect(fixture.analysers[0]?.fftSize).toBe(1024);
    expect(element.input).toBe(input); expect(element.output).toBe(output);
    expect(element.shadowRoot?.querySelector('.wrap')).toBe(presenter);
    expect(fixture.gains.every(gain => gain.disconnect.mock.calls.length === 0)).toBe(true);
  });

  it('constructs a candidate before releasing a working source and restores failed source assignment', () => {
    stubFrames();
    const fixture = ownedContext();
    const element = document.createElement('test-audio-meter') as AudioMeterElement;
    element.context = fixture.context; document.body.append(element);
    const input = element.input, output = element.output;
    const invalid = ownedContext();
    vi.mocked(invalid.context.createAnalyser).mockImplementation(() => {throw new Error('unavailable');});
    expect(() => {element.context = invalid.context;}).toThrow('unavailable');
    expect(element.context).toBe(fixture.context);
    expect(element.input).toBe(input); expect(element.output).toBe(output);
    expect(fixture.gains.every(gain => gain.disconnect.mock.calls.length === 0)).toBe(true);
    expect(invalid.gains.every(gain => gain.disconnect.mock.calls.length === 1)).toBe(true);
  });
});


describe('<audio-meter> borrowed player binding', () => {
  function playerFixture() {
    const listeners = new Map<string, Set<() => void>>();
    const analyser = externalAnalyser();
    const player = {
      analyser: analyser as unknown as AnalyserNode | undefined,
      on(event: 'sourcechange' | 'load', listener: () => void) {
        const set = listeners.get(event) ?? new Set<() => void>();
        set.add(listener); listeners.set(event, set);
        return () => {set.delete(listener);};
      },
    };
    return {player, analyser, listeners, emit(event: string) {
      for (const listener of [...listeners.get(event) ?? []]) listener();
    }};
  }

  it('follows initial, replaced and cleared analyser without owning its graph', () => {
    stubFrames();
    const first = playerFixture();
    const element = document.createElement('test-audio-meter') as AudioMeterElement;
    element.player = first.player;
    document.body.append(element);
    expect(element.analyser).toBe(first.analyser);
    expect(element.input).toBeUndefined();
    const next = playerFixture().analyser;
    first.player.analyser = next as unknown as AnalyserNode; first.emit('sourcechange');
    expect(element.analyser).toBe(next);
    expect(first.analyser.disconnect).not.toHaveBeenCalled();
    first.player.analyser = undefined; first.emit('sourcechange');
    expect(element.analyser).toBeUndefined();
    expect(next.disconnect).not.toHaveBeenCalled();
    element.remove();
    expect(first.listeners.get('sourcechange')?.size).toBe(0);
    expect(first.listeners.get('load')?.size).toBe(0);
  });

  it('releases old player subscriptions on rebind and resumes them on reconnect', () => {
    stubFrames();
    const first = playerFixture(), second = playerFixture();
    const element = document.createElement('test-audio-meter') as AudioMeterElement;
    element.player = first.player; document.body.append(element);
    element.player = second.player;
    expect(first.listeners.get('sourcechange')?.size).toBe(0);
    first.emit('load');
    expect(element.analyser).toBe(second.analyser);
    element.remove();
    expect(second.listeners.get('load')?.size).toBe(0);
    document.body.append(element);
    expect(element.analyser).toBe(second.analyser);
    expect(second.listeners.get('load')?.size).toBe(1);
  });

  it('does not retain an obsolete source after a reentrant player replacement', () => {
    stubFrames();
    const second = playerFixture();
    const element = document.createElement('test-audio-meter') as AudioMeterElement;
    const first = {get analyser() {element.player = second.player; return undefined;}};
    element.player = first; document.body.append(element);
    expect(element.player).toBe(second.player);
    expect(element.analyser).toBe(second.analyser);
  });

  it('releases subscriptions registered during a reentrant owner replacement', () => {
    stubFrames();
    const second = playerFixture();
    const element = document.createElement('test-audio-meter') as AudioMeterElement;
    const release = vi.fn();
    const first = {
      analyser: playerFixture().analyser as unknown as AnalyserNode,
      on: vi.fn(() => {element.player = second.player; return release;}),
    };
    element.player = first; document.body.append(element);
    expect(first.on).toHaveBeenCalledOnce();
    expect(release).toHaveBeenCalledOnce();
    expect(element.player).toBe(second.player);
    expect(element.analyser).toBe(second.analyser);
    expect(second.listeners.get('sourcechange')?.size).toBe(1);
    expect(second.listeners.get('load')?.size).toBe(1);
  });


  it('attempts every subscription release even when one fails', () => {
    stubFrames();
    const releases = [vi.fn(() => {throw new Error('release failed');}), vi.fn()];
    const element = document.createElement('test-audio-meter') as AudioMeterElement;
    let index = 0;
    element.player = {analyser: playerFixture().analyser as unknown as AnalyserNode, on: () => releases[index++]!};
    const errors = vi.fn(); element.addEventListener('webaudio:error', errors);
    document.body.append(element); element.remove();
    expect(releases[0]).toHaveBeenCalledOnce();
    expect(releases[1]).toHaveBeenCalledOnce();
    expect(errors).toHaveBeenCalledOnce();
  });

  it('keeps the stereo branch following a replaced player analyser', () => {
    stubFrames();
    const first = playerFixture();
    const element = document.createElement('test-audio-meter') as AudioMeterElement;
    element.setAttribute('type', 'stereometer');
    element.player = first.player;
    document.body.append(element);
    expect(first.analyser.connect).toHaveBeenCalledOnce();
    const replacement = playerFixture().analyser;
    first.player.analyser = replacement as unknown as AnalyserNode;
    first.emit('sourcechange');
    expect(first.analyser.disconnect).toHaveBeenCalledOnce();
    expect(first.analyser.disconnect.mock.calls[0]).toHaveLength(1);
    expect(replacement.connect).toHaveBeenCalledOnce();
    expect(element.snapshot?.type === 'stereometer' && element.snapshot.stereo).toBe(true);
    element.remove();
    expect(replacement.disconnect).toHaveBeenCalledOnce();
    expect(replacement.disconnect.mock.calls[0]).toHaveLength(1);
  });
});

describe('<audio-meter> passive source feedback', () => {
  it('shows capture failures without misreporting readiness, then recovers from the next valid window', () => {
    let nextFrame: FrameRequestCallback | undefined;
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => { nextFrame = callback; return 1; });
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => { nextFrame = undefined; });
    const tap = externalAnalyser();
    tap.getFloatTimeDomainData.mockImplementation(() => { throw new Error('Tap unavailable'); });
    const element = document.createElement('test-audio-meter') as AudioMeterElement;
    element.analyser = tap as unknown as AnalyserNode;
    document.body.append(element);
    const feedback = () => element.shadowRoot!.querySelector<HTMLElement>('.wui-status')!;
    nextFrame?.(100);
    expect(feedback().dataset.kind).toBe('error');
    expect(feedback().textContent).toBe('Tap unavailable');
    expect(element.snapshot).toBeUndefined();
    tap.getFloatTimeDomainData.mockImplementation((data: Float32Array) => data.fill(0));
    nextFrame?.(200);
    nextFrame?.(300);
    expect(feedback().hidden).toBe(true);
    expect(element.snapshot?.silent).toBe(true);
  });

  it.each(['vu', 'ppm', 'peak', 'loudness', 'history', 'rta', 'stereometer', 'tuner'] as const)(
    'keeps %s following owner loading, failure and removal without borrowing its analyser', async (type) => {
      stubFrames();
      const owner = Object.assign(document.createElement('div'), {
        loading: false, loadError: undefined as Error | undefined,
        analyser: undefined as AnalyserNode | undefined,
      });
      owner.id = 'meter-status-owner';
      document.body.append(owner);
      const element = document.createElement('test-audio-meter') as AudioMeterElement;
      element.type = type;
      element.setAttribute('input', '#meter-status-owner');
      document.body.append(element);
      const feedback = () => element.shadowRoot!.querySelector<HTMLElement>('.wui-status')!;
      expect(feedback().dataset.kind).toBe('waiting');
      owner.loading = true;
      owner.dispatchEvent(new CustomEvent('webaudio:loadstatechange'));
      expect(feedback().dataset.kind).toBe('loading');
      owner.loading = false;
      owner.loadError = new Error('Decode failed');
      owner.dispatchEvent(new CustomEvent('webaudio:loadstatechange'));
      expect(feedback().getAttribute('role')).toBe('alert');
      expect(feedback().textContent).toBe('Decode failed');
      // Readiness comes from the owner element; audio comes only from a module
      // port tap (DEC-068), so a bare element never lends its analyser.
      owner.loadError = undefined;
      owner.analyser = ownedContext().context.createAnalyser();
      owner.dispatchEvent(new CustomEvent('webaudio:sourcechange'));
      expect(feedback().dataset.kind).toBe('waiting');
      expect(element.analyser).toBeUndefined();
      owner.loading = true;
      owner.dispatchEvent(new CustomEvent('webaudio:loadstatechange'));
      expect(feedback().dataset.kind).toBe('loading');
      owner.remove();
      await Promise.resolve();
      expect(feedback().dataset.kind).toBe('waiting');
    },
  );

  it.each(['context', 'analyser'] as const)('keeps explicit %s ahead of native owner loading and errors', (source) => {
    stubFrames();
    const owner = Object.assign(document.createElement('div'), {
      loading: true, loadError: new Error('Owner unavailable'),
    });
    owner.id = 'meter-status-owner';
    document.body.append(owner);
    const element = document.createElement('test-audio-meter') as AudioMeterElement;
    element.setAttribute('input', '#meter-status-owner');
    const fixture = ownedContext();
    if (source === 'context') element.context = fixture.context;
    else element.analyser = fixture.context.createAnalyser();
    document.body.append(element);
    const feedback = () => element.shadowRoot!.querySelector<HTMLElement>('.wui-status')!;
    expect(feedback().hidden).toBe(true);
    owner.dispatchEvent(new CustomEvent('webaudio:loadstatechange'));
    expect(feedback().hidden).toBe(true);
    if (source === 'context') element.context = undefined;
    else element.analyser = undefined;
    expect(feedback().dataset.kind).toBe('loading');
    owner.loading = false;
    owner.dispatchEvent(new CustomEvent('webaudio:loadstatechange'));
    expect(feedback().getAttribute('role')).toBe('alert');
    expect(feedback().textContent).toBe('Owner unavailable');
  });
});
