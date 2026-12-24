// @vitest-environment jsdom
// Measurements leave their analyzers (DEC-144, APPS-A11): an analysis
// component's outlets send what it measures, timed on the audio clock, at
// most twenty a second, and nothing after it stops.
import {afterEach, describe, expect, it, vi} from 'vitest';
import {MessageOutputPort, ModuleAudioEnvironment, ModuleProjectRuntime, ProjectPluginRegistry, parseModuleProject, type Message} from '@webmusic/kernel/module';
import {COMPONENT_PLUGIN_VERSION, ComponentSurfaces, componentPorts, createComponentPlugins, findComponentManifest} from '../src/component';
import {mountComponent, type ComponentHandle} from '../src/component/element';
import {MEASURE_INTERVAL_MS, chordMessage, startMeasuring} from '../src/component/measures';
import {FakeAudioContext, FakeAudioNode} from '../../../test/web-audio';

const handles: ComponentHandle[] = [];
afterEach(() => { vi.useRealTimers(); for (const handle of handles.splice(0)) handle.destroy(); document.body.replaceChildren(); });

/** An analyser that hears a steady 440 Hz sine at half scale. */
function sine(hz = 440, fftSize = 2048) {
  const context = {currentTime: 1, sampleRate: 48000};
  const analyser = {
    context, fftSize, frequencyBinCount: fftSize / 2,
    getFloatTimeDomainData(data: Float32Array) { for (let i = 0; i < data.length; i++) data[i] = 0.5 * Math.sin(2 * Math.PI * hz * i / 48000); },
    getByteFrequencyData(data: Uint8Array) { data.fill(0); data[9] = 200; },
  };
  return {analyser: analyser as unknown as AnalyserNode, context};
}

describe('an analyzer\'s outlets (DEC-144, APPS-A11)', () => {
  it('are listed on the analysis components, each a message outlet with its words', () => {
    const ports = (name: string) => componentPorts({plugin: {id: findComponentManifest(name)!.plugin}, config: {}})!.filter(port => port.family === 'message').map(port => port.id);
    expect([ports('meter'), ports('level'), ports('spectrum'), ports('transients'), ports('chords')]).toEqual([['level'], ['level'], ['pitch', 'bands'], ['onset'], ['chord']]);
  });

  it('send timed levels, pitches and bands at a bounded rate, only when they move, and stop', () => {
    vi.useFakeTimers();
    const {analyser, context} = sine();
    const heard: Message[] = [];
    const outlets = new Map(['level', 'pitch', 'bands'].map(kind => [kind as 'level', (value: Message) => heard.push(value)] as const));
    const stop = startMeasuring(analyser, outlets);
    for (let ms = 0; ms < 1000; ms += MEASURE_INTERVAL_MS) { context.currentTime += MEASURE_INTERVAL_MS / 1000; vi.advanceTimersByTime(MEASURE_INTERVAL_MS); }
    // A steady sound: each measure is sent once, as it does not move; every message carries its time.
    expect(heard.map(value => value.selector).sort()).toEqual(['bands', 'level', 'pitch']);
    expect(heard.every(value => typeof value.time === 'number')).toBe(true);
    const level = heard.find(value => value.selector === 'level')!;
    expect(Math.round(Number(level.atoms[0]!.value))).toBe(-9);
    const pitch = heard.find(value => value.selector === 'pitch')!;
    expect(Math.round(Number(pitch.atoms[0]!.value))).toBe(69);
    stop();
    const count = heard.length;
    vi.advanceTimersByTime(500);
    expect(heard).toHaveLength(count);
    // The rate is the contract: no more than twenty a second for any one outlet.
    expect(1000 / MEASURE_INTERVAL_MS).toBeLessThanOrEqual(20);
  });

  it('send no pitch outside the piano\'s range: a period that low is not a note', () => {
    vi.useFakeTimers();
    const {analyser, context} = sine(16, 16384);
    const heard: Message[] = [];
    const stop = startMeasuring(analyser, new Map([['pitch', (value: Message) => heard.push(value)]]));
    for (let ms = 0; ms < 500; ms += MEASURE_INTERVAL_MS) { context.currentTime += MEASURE_INTERVAL_MS / 1000; vi.advanceTimersByTime(MEASURE_INTERVAL_MS); }
    stop();
    expect(heard).toEqual([]);
  });

  it('write a chord as a message, and an analyser that cannot be read starts nothing', () => {
    expect(chordMessage('Cmaj', [60, 64, 67], 2)).toMatchObject({selector: 'chord', atoms: [{value: 'Cmaj'}, {value: 60}, {value: 64}, {value: 67}], time: 2});
    expect(chordMessage(undefined, [])).toMatchObject({selector: 'chord', atoms: [{value: 'none'}]});
    expect(startMeasuring({} as AnalyserNode, new Map([['level', () => {}]]))).toBeTypeOf('function');
  });

  it('reads the frequency ranges a box names from PCM, with its smoothing', () => {
    vi.useFakeTimers();
    const {analyser} = sine();
    const received: Message[] = [];
    const stop = startMeasuring(analyser, new Map([['bands' as const, (value: Message) => received.push(value)]]), {config: {bandRanges: [[300, 500], [1400, 1800]], bandSmoothing: .5}});
    vi.advanceTimersByTime(200);
    stop();
    expect(received).toHaveLength(1);
    const values = received[0]!.atoms.map(atom => Number(atom.value));
    expect(values).toHaveLength(2);
    expect(values[0]).toBeCloseTo(1 - 6.02 / 80, 2);
    expect(values[1]).toBeLessThan(.1);
  });
});

describe('a wrong setting of a spectrum\'s bands', () => {
  const two = [[300, 500], [1400, 1800]];
  // Each is reported once by name, keeps its own default and leaves the other setting as it was written.
  const wrong: [string, Record<string, unknown>, string, number][] = [
    ['ranges that are text', {bandRanges: '0-300', bandSmoothing: .5}, 'bandRanges', 3],
    ['no range', {bandRanges: []}, 'bandRanges', 3],
    ['more ranges than are read', {bandRanges: Array.from({length: 65}, (_, i) => [i * 10, i * 10 + 10])}, 'bandRanges', 3],
    ['a range upside down', {bandRanges: [[25, 180], [300, 100]]}, 'bandRanges', 3],
    ['a range of one edge', {bandRanges: [[300]]}, 'bandRanges', 3],
    ['ranges that are null', {bandRanges: null}, 'bandRanges', 3],
    ['smoothing of 1', {bandRanges: two, bandSmoothing: 1}, 'bandSmoothing', 2],
    ['smoothing of 7', {bandRanges: two, bandSmoothing: 7}, 'bandSmoothing', 2],
    ['smoothing that is text', {bandRanges: two, bandSmoothing: '0.5'}, 'bandSmoothing', 2],
  ];

  it.each(wrong)('is reported and leaves the rest measuring: %s', (_name, config, setting, bands) => {
    vi.useFakeTimers();
    const {analyser} = sine();
    const received: Message[] = [], errors: unknown[] = [];
    const outlets = new Map(['pitch', 'bands'].map(kind => [kind as 'pitch', (value: Message) => received.push(value)] as const));
    const stop = startMeasuring(analyser, outlets, {config: config as never, onError: error => errors.push(error)});
    vi.advanceTimersByTime(200);
    stop();
    expect(errors.map(String)).toEqual([expect.stringContaining(setting)]);
    expect(received.map(value => [value.selector, value.atoms.length])).toEqual([['pitch', 3], ['bands', bands]]);
    expect(vi.getTimerCount()).toBe(0);
  });

  /** A mounted spectrum with `config`, over an analyser that hears the sine, and what its host is told. */
  async function mountSpectrum(config: Record<string, unknown>) {
    const context = new FakeAudioContext();
    const heard = sine().analyser;
    context.createAnalyser.mockImplementation(() => Object.assign(new FakeAudioNode(context), {getFloatTimeDomainData: heard.getFloatTimeDomainData.bind(heard)}));
    const errors: unknown[] = [];
    const host = document.createElement('div');
    document.body.append(host);
    const handle = mountComponent(host, parseModuleProject({schema: 'webmusic.module-project', version: 1, id: 'measured', contexts: [{id: 'root'}],
      modules: [{id: 'bands-view', contextId: 'root', label: 'bands', plugin: {id: findComponentManifest('spectrum')!.plugin, version: COMPONENT_PLUGIN_VERSION}, config}],
      connections: [], layout: {modules: [], presentation: [{moduleId: 'bands-view', x: 0, y: 0}]}}),
    {audio: new ModuleAudioEnvironment({context: context.native}), onError: error => errors.push(error)});
    handles.push(handle);
    await handle.ready;
    return {handle, errors};
  }

  it('reaches the host of a mounted component with the box it belongs to, and the box goes on sending', async () => {
    const {handle, errors} = await mountSpectrum({bandRanges: [[300, 100]], bandSmoothing: 7});
    expect(errors.map(String)).toEqual([expect.stringMatching(/bandRanges.*bands-view/), expect.stringMatching(/bandSmoothing.*bands-view/)]);
    expect(handle.runtime.snapshot().unresolved).toEqual([]);
    const sent = new Set<string>();
    for (const port of handle.runtime.getModule('bands-view')!.ports!()) if (port instanceof MessageOutputPort) port.subscribe(value => sent.add(value.selector));
    await vi.waitFor(() => expect([...sent].sort()).toEqual(['bands', 'pitch']));
    // Right settings are no news.
    expect((await mountSpectrum({bandRanges: two, bandSmoothing: 0})).errors).toEqual([]);
  });

  it('reaches the sink a host with a runtime of its own gives its modules', async () => {
    const told: [string, string][] = [];
    const spectrum = findComponentManifest('spectrum')!.plugin;
    // A sink that fails costs the box nothing.
    const plugins = createComponentPlugins({surfaces: new ComponentSurfaces(), modules: {onError: (error, id) => { told.push([id, String(error)]); throw new Error('no log'); }}});
    const context = new FakeAudioContext();
    const registry = new ProjectPluginRegistry();
    for (const plugin of plugins) registry.register(plugin);
    const runtime = new ModuleProjectRuntime({audio: new ModuleAudioEnvironment({context: context.native}), plugins: registry});
    await runtime.restore(parseModuleProject({schema: 'webmusic.module-project', version: 1, id: 'own-runtime', contexts: [{id: 'root'}],
      modules: [{id: 'spec', contextId: 'root', label: 'spec', plugin: {id: spectrum, version: COMPONENT_PLUGIN_VERSION}, config: {bandSmoothing: 2}}], connections: [], layout: {modules: []}}));
    expect(told).toEqual([['spec', expect.stringContaining('bandSmoothing')]]);
    expect(runtime.snapshot().unresolved).toEqual([]);
    runtime.dispose();
  });
});
