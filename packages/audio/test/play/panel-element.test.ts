// @vitest-environment jsdom
import {afterEach, describe, expect, it, vi} from 'vitest';
import {ModuleAudioEnvironment, ModuleContext, ParamHandle, ParamSurface, type ModuleHandle} from '@webmusic/kernel/module';
import {provideModuleContext} from '@webmusic/kernel/element';
import {resolvedStyle} from '../../../../test/style-contract';
import {FakeAudioContext} from '../../../../test/web-audio';
import {defineAudioPanelElement, type AudioPanelElement} from '../../src/play/element';

const handle = (id: string, label: string, min: number, max: number, value: number, unit = 'gain') =>
  new ParamHandle({id, label, unit, range: {min, max}, defaultValue: value});

/** A track with a volume, and a chain of inserts a test can change. */
function track() {
  const volume = handle('volume', 'Volume', 0, 1, 0.8);
  const cutoff = handle('frequency', 'Frequency', 20, 20000, 900, 'hz');
  const listeners = new Set<() => void>();
  const chain = {
    disposed: false,
    instances: [{id: 'i1', slotId: 's1', recipe: {label: 'filter'}, params: new ParamSurface([cutoff])}] as unknown[],
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
  };
  const target = {id: 'track', label: 'Track', params: new ParamSurface([volume]), inserts: chain} as unknown as ModuleHandle;
  return {target, volume, cutoff, chain, changed: () => { for (const listener of [...listeners]) listener(); }};
}

const mount = (parent: HTMLElement = document.body): AudioPanelElement => {
  defineAudioPanelElement();
  const element = document.createElement('audio-panel') as AudioPanelElement;
  parent.append(element);
  return element;
};

afterEach(() => { document.body.replaceChildren(); vi.restoreAllMocks(); });

describe('<audio-panel> (DEC-108)', () => {
  it('shows the target\'s parameters and each insert\'s, one group each, as dials that write the handles', () => {
    const {target, volume, cutoff} = track();
    const element = mount();
    element.moduleTarget = target;
    expect(element.groups).toEqual([{label: 'Track', parameters: ['volume']}, {label: 'filter', parameters: ['frequency']}]);
    // Each parameter is a dial of the UI Kit (DEC-124), named and captioned by its label, under its group's name.
    const root = element.shadowRoot!;
    const dials = [...root.querySelectorAll<HTMLElement>('[part~="audio-panel-dial"] [role="slider"]')];
    expect(dials.map((dial) => dial.getAttribute('aria-label'))).toEqual(['Volume', 'Frequency']);
    expect([...root.querySelectorAll('[part~="audio-panel-group-label"]')].map((label) => label.textContent)).toEqual(['Track', 'filter']);
    expect(dials[1]!.getAttribute('aria-valuetext')).toBe('900 hz');
    // Turning a dial writes the exact handle: the panel keeps no copy.
    dials[1]!.dispatchEvent(new KeyboardEvent('keydown', {key: 'End', bubbles: true, cancelable: true}));
    expect(cutoff.snapshot.baseValue).toBe(20000);
    // A change made elsewhere shows on its dial.
    volume.setBaseValue(0.25);
    expect(Number(dials[0]!.getAttribute('aria-valuenow'))).toBeCloseTo(0.25);
    expect(dials[0]!.getAttribute('aria-valuetext')).toBe('0.25');
  });

  it('writes the values and their names each in the colour of its token, and both muted without one', () => {
    const element = mount();
    element.moduleTarget = track().target;
    const colours = () => ['readout', 'caption'].map((name) => resolvedStyle(element.shadowRoot!.querySelector(`[part~="dial-${name}"]`)!, 'color'));
    element.style.setProperty('--wm-foreground-muted', 'silver');
    expect(colours()).toEqual(['silver', 'silver']);
    element.style.setProperty('--wm-parameter-label', 'olive');
    expect(colours()).toEqual(['silver', 'olive']);
    element.style.setProperty('--wm-parameter-foreground', 'navy');
    expect(colours()).toEqual(['navy', 'olive']);
  });

  it('follows the chain when an insert is added or removed', () => {
    const {target, chain, changed} = track();
    const element = mount();
    element.moduleTarget = target;
    chain.instances.push({id: 'i2', slotId: 's2', recipe: {label: 'delay'}, params: new ParamSurface([handle('time', 'Time', 0, 2, 0.25, 's')])});
    changed();
    expect(element.groups.map((group) => group.label)).toEqual(['Track', 'filter', 'delay']);
    chain.instances.splice(0, 2);
    changed();
    expect(element.groups.map((group) => group.label)).toEqual(['Track']);
  });

  it('finds its target by containment, and shows nothing without one', () => {
    const {target} = track();
    const scope = new ModuleContext({id: 'scope', audio: new ModuleAudioEnvironment({context: new FakeAudioContext() as unknown as BaseAudioContext}), target});
    const parent = document.createElement('div');
    document.body.append(parent);
    provideModuleContext(parent, () => scope);
    const element = mount(parent);
    expect(element.target).toBe(target);
    element.moduleTarget = null;
    expect([element.target, element.groups]).toEqual([undefined, []]);
    expect(element.shadowRoot!.textContent).toContain('No parameters');
  });

  it('lets go of every subscription when it leaves the page', () => {
    const {target, volume, chain} = track();
    const released: string[] = [];
    // Wrap each source's subscribe so its release is recorded.
    const watch = (name: string, source: {subscribe(listener: () => void): () => void}) => {
      const subscribe = source.subscribe.bind(source);
      source.subscribe = (listener: () => void) => { const stop = subscribe(listener); return () => { released.push(name); stop(); }; };
    };
    watch('volume', volume as unknown as {subscribe(listener: () => void): () => void});
    watch('chain', chain);
    const element = mount();
    element.moduleTarget = target;
    element.remove();
    expect(released.sort()).toEqual(['chain', 'volume']);
    expect(element.groups).toEqual([]);
  });
});
