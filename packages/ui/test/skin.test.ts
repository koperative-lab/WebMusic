// @vitest-environment jsdom
// Skins (DEC-101): the port a control gives its drawing to, and layered skins
// made of data. Acceptance STYLE-A6 and A7 of dev/design/STYLING.md.

import {afterEach, describe, expect, it, vi} from 'vitest';
import {
  SKIN_LAYER_KINDS, STYLE_CONTRACTS, createLayeredSkin, mountButton, mountDial, mountMenu, mountMessage, mountNumber, mountSlider, mountToggle, normalizeLayeredSkin,
  type ControlSkin, type SkinFrame,
} from '../src';
import {createFader} from '../src/fader';
import {createKnob} from '../src/knob';
import {authored, declaredInline} from '../../../test-support/style-contract';
import {SKIN} from './style-renders';

afterEach(() => { vi.useRealTimers(); document.body.replaceChildren(); });

const ASSETS = {plate: 'plate.png', strip: 'strip.png', cap: 'cap.png'};
const host = (): HTMLElement => { const element = document.createElement('div'); document.body.append(element); return element; };
const layer = (root: ParentNode, name: string): Element => root.querySelector(`[part~="skin-layer-${name}"]`)!;
const frame = (value: number, more: Partial<SkinFrame> = {}): SkinFrame => ({value, on: value > 0, disabled: false, ...more});

/** A skin written in code: it records what it is asked to paint. */
function recorder(size?: {width: number; height: number}) {
  const frames: SkinFrame[] = [];
  let mounted = 0, destroyed = 0;
  const skin: ControlSkin = {
    ...(size ? {size} : {}),
    mount(element) {
      mounted += 1;
      const mark = element.ownerDocument.createElement('i');
      mark.dataset.mark = '';
      element.append(mark);
      return {paint: next => { frames.push(next); }, destroy: () => { destroyed += 1; mark.remove(); }};
    },
  };
  return {skin, frames, last: () => frames.at(-1)!, counts: () => ({mounted, destroyed})};
}

describe('a layered skin as data (DEC-101)', () => {
  it('lists the kinds of layer', () => {
    expect(SKIN_LAYER_KINDS).toEqual(['image', 'strip', 'rotate', 'slide', 'fill', 'arc', 'shape', 'text']);
    expect(Object.isFrozen(SKIN_LAYER_KINDS)).toBe(true);
    expect(normalizeLayeredSkin(SKIN)!.layers.map(item => item.kind)).toEqual([...SKIN_LAYER_KINDS].sort((a, b) => SKIN.layers.findIndex(l => l.kind === a) - SKIN.layers.findIndex(l => l.kind === b)));
  });

  it('keeps what is well formed, frozen, and nothing else', () => {
    const skin = normalizeLayeredSkin({
      width: 48, height: 96, extra: true,
      layers: [
        {kind: 'image', asset: 'plate', name: 'plate', onclick: 'alert(1)'},
        {kind: 'strip', asset: 'strip', frames: 31.4, axis: 'horizontal'},
        {kind: 'rotate', path: 'M0 0h4', from: -135, to: 135, origin: [.5, 1], stroke: 'white', strokeWidth: 2},
        {kind: 'slide', asset: 'cap', from: [0, 80], to: [0, 0]},
        {kind: 'fill', color: 'teal', direction: 'right', opacity: 2},
        {kind: 'shape', path: 'M0 0h4v4z', show: 'on'},
        {kind: 'text', size: 9, align: 'end', name: 'Bad Name'},
      ],
    })!;
    expect(skin).toEqual({
      width: 48, height: 96,
      layers: [
        {kind: 'image', asset: 'plate', name: 'plate'},
        {kind: 'strip', asset: 'strip', frames: 31, axis: 'horizontal'},
        {kind: 'rotate', path: 'M0 0h4', from: -135, to: 135, origin: [.5, 1], stroke: 'white', strokeWidth: 2},
        {kind: 'slide', asset: 'cap', from: [0, 80], to: [0, 0]},
        {kind: 'fill', color: 'teal', direction: 'right', opacity: 1},
        {kind: 'shape', path: 'M0 0h4v4z', show: 'on'},
        {kind: 'text', size: 9, align: 'end'},
      ],
    });
    expect(Object.isFrozen(skin)).toBe(true);
    expect(Object.isFrozen(skin.layers[2])).toBe(true);
  });

  it('leaves out a layer that is not one, and is undefined for what is no skin', () => {
    const layers = [
      {kind: 'image'}, {kind: 'strip', asset: 'strip'}, {kind: 'strip', asset: 'strip', frames: 0, name: 'one'}, {kind: 'rotate', asset: 'cap', from: 0},
      {kind: 'slide', path: 'M0 0', from: [0], to: [0, 0]}, {kind: 'fill'}, {kind: 'shape'}, {kind: 'canvas', asset: 'x'}, 'image', null, [], {kind: 'text'},
    ];
    // A strip of no frames is given one; the rest that lack what their kind needs are left out.
    expect(normalizeLayeredSkin({width: 10, height: 10, layers})!.layers).toEqual([{kind: 'strip', asset: 'strip', frames: 1, name: 'one'}, {kind: 'text'}]);
    for (const value of [undefined, null, 'skin', [], {}, {width: 10, height: 10}, {width: 'wide', height: 10, layers: []}, {width: 10, height: Number.NaN, layers: []}]) {
      expect(normalizeLayeredSkin(value), JSON.stringify(value)).toBeUndefined();
    }
    // Sizes and counts stay within bounds whatever the data says.
    const bounded = normalizeLayeredSkin({width: 1e9, height: -5, layers: Array.from({length: 200}, () => ({kind: 'text'}))})!;
    expect([bounded.width, bounded.height, bounded.layers.length]).toEqual([4096, 1, 64]);
    expect(normalizeLayeredSkin({width: 10, height: 10, layers: [{kind: 'strip', asset: 'a', frames: 1e9}]})!.layers[0]).toMatchObject({frames: 1024});
  });
});

describe('a layered skin drawn (DEC-101)', () => {
  it('is one SVG at its design size that scales to its box and keeps its proportions (STYLE-A7)', () => {
    const skin = createLayeredSkin(SKIN, ASSETS);
    expect(skin.size).toEqual({width: 64, height: 64});
    const root = host();
    const view = skin.mount(root);
    const svg = root.querySelector('svg')!;
    expect(root.children).toHaveLength(1);
    expect(svg.getAttribute('viewBox')).toBe('0 0 64 64');
    expect(svg.getAttribute('preserveAspectRatio')).toBe('xMidYMid meet');
    expect([svg.getAttribute('width'), svg.getAttribute('height')]).toEqual(['100%', '100%']);
    expect(svg.getAttribute('part')).toBe('skin-root');
    expect(svg.getAttribute('pointer-events')).toBe('none');
    expect(svg.getAttribute('aria-hidden')).toBe('true');
    // One node for each layer, back to front, each a part with its own name beside it.
    expect([...svg.children].map(node => node.getAttribute('part'))).toEqual(SKIN.layers.map(item => `skin-layer skin-layer-${item.name}`));
    expect([...svg.children].map(node => node.getAttribute('data-kind'))).toEqual(SKIN.layers.map(item => item.kind));
    view.destroy();
    expect(root.children).toHaveLength(0);
  });

  it('draws an arc that grows with the value (DEC-103)', () => {
    const definition = {width: 48, height: 48, layers: [
      {kind: 'arc', name: 'ring', radius: 20, from: -135, to: 135, stroke: 'teal', strokeWidth: 3, linecap: 'round'},
      {kind: 'arc', name: 'back', radius: 10, from: 90, to: -90, origin: [0, 1]},
      // Not arcs: no radius, no sweep.
      {kind: 'arc', from: 0, to: 90}, {kind: 'arc', radius: 0, from: 0, to: 90}, {kind: 'arc', radius: 5, from: 30, to: 30},
    ]};
    expect(normalizeLayeredSkin(definition)!.layers).toEqual([
      {kind: 'arc', name: 'ring', radius: 20, from: -135, to: 135, stroke: 'teal', strokeWidth: 3, linecap: 'round'},
      {kind: 'arc', name: 'back', radius: 10, from: 90, to: -90, origin: [0, 1]},
    ]);
    const root = host();
    const view = createLayeredSkin(definition).mount(root);
    const ring = layer(root, 'ring'), back = layer(root, 'back');
    // One path of length 1 from the first angle to the last, clockwise from twelve o'clock, painted as a stroke on the part itself.
    expect(ring.localName).toBe('path');
    expect(ring.getAttribute('d')).toBe('M9.858 38.142A20 20 0 1 1 38.142 38.142');
    expect(['pathLength', 'fill', 'stroke', 'stroke-width', 'stroke-linecap'].map(name => ring.getAttribute(name))).toEqual(['1', 'none', 'teal', '3', 'round']);
    // Round its own origin, the other way, with the default paint.
    expect(back.getAttribute('d')).toBe('M10 48A10 10 0 0 0 -10 48');
    expect([back.getAttribute('stroke'), back.getAttribute('stroke-width'), back.getAttribute('stroke-linecap')]).toEqual(['currentColor', '2', null]);
    view.paint(frame(0));
    expect([ring.getAttribute('stroke-dasharray'), ring.getAttribute('visibility')]).toEqual(['0 1', 'hidden']);
    view.paint(frame(.25));
    expect([ring.getAttribute('stroke-dasharray'), ring.getAttribute('visibility')]).toEqual(['0.25 1', null]);
    view.paint(frame(2));
    expect(ring.getAttribute('stroke-dasharray')).toBe('1 1');
    for (const node of root.querySelectorAll('svg *')) expect(declaredInline(node), node.localName).toEqual([]);
    view.destroy();
  });

  it('writes what follows the value as attributes, and nothing inline', () => {
    const root = host();
    const view = createLayeredSkin(SKIN, ASSETS).mount(root);
    view.paint(frame(.5, {text: '64'}));
    for (const node of [root.querySelector('svg')!, ...root.querySelectorAll('svg *')]) expect(declaredInline(node), node.localName).toEqual([]);
    // A paint is a presentation attribute, which any rule for the part overrides.
    // It is on the part's own node, so the rule's value is the one its content inherits: a moved shape's on its
    // group, a fill's colour on its viewport, and a text's own colour as the colour its fill follows.
    expect([layer(root, 'thumb').getAttribute('fill'), layer(root, 'thumb').querySelector('path')!.getAttribute('fill')]).toEqual(['white', null]);
    expect(layer(root, 'lamp').getAttribute('fill')).toBe('red');
    expect([layer(root, 'level').getAttribute('fill'), layer(root, 'level').querySelector('rect')!.getAttribute('fill')]).toEqual([SKIN.layers.find(item => item.name === 'level')!.color, null]);
    expect([layer(root, 'value').getAttribute('fill'), layer(root, 'value').getAttribute('color')]).toEqual(['currentColor', null]);
    const coloured = host();
    const other = createLayeredSkin({width: 10, height: 10, layers: [{kind: 'text', name: 'value', color: 'navy'}, {kind: 'rotate', name: 'cap', asset: 'cap', from: 0, to: 90}]}, ASSETS).mount(coloured);
    expect([layer(coloured, 'value').getAttribute('fill'), layer(coloured, 'value').getAttribute('color'), layer(coloured, 'cap').getAttribute('fill')]).toEqual(['currentColor', 'navy', null]);
    other.destroy();
    view.destroy();
  });

  it('turns, slides, fills, steps and writes with the value (STYLE-A6)', () => {
    const root = host();
    const view = createLayeredSkin(SKIN, ASSETS).mount(root);
    const read = () => ({
      film: layer(root, 'film').querySelector('image')!.getAttribute('y'),
      cap: layer(root, 'cap').getAttribute('transform'),
      thumb: layer(root, 'thumb').getAttribute('transform'),
      level: ['x', 'y', 'width', 'height'].map(name => layer(root, 'level').getAttribute(name)).join(' '),
      text: layer(root, 'value').textContent,
    });
    view.paint(frame(0));
    expect(read()).toEqual({film: '0', cap: 'rotate(-135 32 32)', thumb: 'translate(28 56)', level: '4 60 8 0', text: ''});
    view.paint(frame(.5, {text: '64'}));
    // Five frames: half way is the third, two frames up the strip.
    expect(read()).toEqual({film: '-128', cap: 'rotate(0 32 32)', thumb: 'translate(28 30)', level: '4 32 8 28', text: '64'});
    view.paint(frame(1, {text: '127'}));
    expect(read()).toEqual({film: '-256', cap: 'rotate(135 32 32)', thumb: 'translate(28 4)', level: '4 4 8 56', text: '127'});
    // A value outside the range is drawn at the nearest end; a frame with no text leaves the text layer empty.
    view.paint(frame(7));
    expect(read().text).toBe('');
    expect(read().film).toBe('-256');
    expect(read().level).toBe('4 4 8 56');
    view.destroy();
  });

  it('grows a fill towards its direction, with its content held still', () => {
    for (const [direction, at] of [['up', '0 30 20 10'], ['down', '0 0 20 10'], ['right', '0 0 5 40'], ['left', '15 0 5 40']] as const) {
      const root = host();
      const view = createLayeredSkin({width: 20, height: 40, layers: [{kind: 'fill', name: 'f', color: 'teal', direction}]}).mount(root);
      view.paint(frame(.25));
      const node = layer(root, 'f');
      expect(['x', 'y', 'width', 'height'].map(name => node.getAttribute(name)).join(' '), direction).toBe(at);
      // The content is as large as the whole layer and moved back by what the viewport skipped.
      const content = node.querySelector('rect')!;
      expect([content.getAttribute('width'), content.getAttribute('height')]).toEqual(['20', '40']);
      expect(content.getAttribute(direction === 'left' ? 'x' : 'y'), direction).toBe(direction === 'up' ? '-30' : direction === 'left' ? '-15' : '0');
      view.destroy();
    }
  });

  it('shows a layer only while on, or only while off, and says both states on its root', () => {
    const root = host();
    const view = createLayeredSkin({width: 10, height: 10, layers: [
      {kind: 'shape', name: 'lit', path: 'M0 0h1', show: 'on'}, {kind: 'shape', name: 'dark', path: 'M0 0h1', show: 'off'}, {kind: 'shape', name: 'both', path: 'M0 0h1'},
    ]}).mount(root);
    const shown = () => ['lit', 'dark', 'both'].map(name => layer(root, name).getAttribute('display') !== 'none');
    view.paint({value: 1, on: true, disabled: true});
    expect(shown()).toEqual([true, false, true]);
    expect(root.querySelector('svg')!.dataset).toMatchObject({on: 'true', disabled: 'true'});
    view.paint({value: 0, on: false, disabled: false});
    expect(shown()).toEqual([false, true, true]);
    expect(root.querySelector('svg')!.dataset).toMatchObject({on: 'false', disabled: 'false'});
    view.destroy();
  });

  it('draws an asset only where the host gives its address, and never takes the name for one', () => {
    const definition = {width: 10, height: 10, layers: [
      {kind: 'image', name: 'known', asset: 'plate'}, {kind: 'image', name: 'unknown', asset: 'https://example.com/a.png'},
      {kind: 'strip', name: 'film', asset: 'toString', frames: 4}, {kind: 'rotate', name: 'cap', asset: 'missing', from: 0, to: 90},
    ]};
    const none = host();
    createLayeredSkin(definition).mount(none);
    expect(none.querySelectorAll('image')).toHaveLength(0);
    expect(none.querySelectorAll('[part~="skin-layer"]')).toHaveLength(0);
    const some = host();
    createLayeredSkin(definition, ASSETS).mount(some);
    expect([...some.querySelectorAll('image')].map(node => node.getAttribute('href'))).toEqual(['plate.png']);
    // A function resolves as a record does.
    const called: string[] = [];
    const by = host();
    createLayeredSkin(definition, name => { called.push(name); return name === 'missing' ? 'cap.png' : undefined; }).mount(by);
    expect(called).toEqual(['plate', 'https://example.com/a.png', 'toString', 'missing']);
    expect([...by.querySelectorAll('image')].map(node => node.getAttribute('href'))).toEqual(['cap.png']);
  });

  it('draws nothing for what is no skin, and still mounts', () => {
    const root = host();
    const skin = createLayeredSkin('nonsense');
    const view = skin.mount(root);
    expect(() => view.paint(frame(.5))).not.toThrow();
    expect(root.querySelector('svg')!.children).toHaveLength(0);
    view.destroy();
  });

  it('has a style contract of its own, which no presenter is made of', () => {
    const skin = STYLE_CONTRACTS.find(item => item.name === 'skin')!;
    expect(skin.parts.map(part => part.name)).toEqual(['skin-root', 'skin-layer']);
    expect(STYLE_CONTRACTS.filter(item => item.uses?.includes('skin'))).toEqual([]);
    // Every presenter that names a skin kind takes the option.
    expect(STYLE_CONTRACTS.filter(item => item.skin).map(item => `${item.name}:${item.skin}`).sort())
      .toEqual(['button:trigger', 'dial:range', 'fader:range', 'knob:range', 'message:trigger', 'slider:range', 'toggle:switch']);
  });
});

describe('a control with a skin (DEC-101, STYLE-A6)', () => {
  it('keeps a knob\'s role, name, value, keyboard and focus, and paints the level', () => {
    const {skin, frames, last, counts} = recorder({width: 64, height: 80});
    const input = vi.fn();
    const knob = createKnob(document, {label: 'Cutoff', value: .25, skin, onInput: input, formatValue: value => `${Math.round(value * 127)}`});
    host().append(knob.element);
    const root = knob.element;
    expect(root.getAttribute('role')).toBe('slider');
    expect(root.getAttribute('aria-label')).toBe('Cutoff');
    expect(root.getAttribute('aria-valuenow')).toBe('0.25');
    expect(root.tabIndex).toBe(0);
    expect(root.getAttribute('part')).toBe('knob knob-root');
    // The skin draws in the knob's root; the default drawing is not in the document.
    expect(root.dataset.skinned).toBe('true');
    expect(root.querySelector('[data-mark]')).not.toBeNull();
    expect(root.querySelector('svg')).toBeNull();
    expect(knob.arc.isConnected).toBe(false);
    expect(last()).toEqual({value: .25, on: true, disabled: false, text: '32'});
    // The skin's size is the knob's natural one, for the stylesheet to read.
    expect(root.dataset.skinSize).toBe('true');
    expect([root.style.getPropertyValue('--wui-skin-width'), root.style.getPropertyValue('--wui-skin-height')]).toEqual(['64px', '80px']);

    root.dispatchEvent(new KeyboardEvent('keydown', {key: 'ArrowUp', bubbles: true}));
    expect(input).toHaveBeenLastCalledWith(expect.closeTo(.3, 5));
    expect(last().value).toBeCloseTo(.3, 5);
    knob.paint(0, true);
    expect(last()).toEqual({value: 0, on: false, disabled: true, text: '0'});
    expect(root.getAttribute('aria-disabled')).toBe('true');

    const painted = frames.length;
    knob.destroy();
    expect(counts()).toEqual({mounted: 1, destroyed: 1});
    expect(root.querySelector('[data-mark]')).toBeNull();
    expect(root.dataset.skinned).toBeUndefined();
    expect(root.style.getPropertyValue('--wui-skin-width')).toBe('');
    expect(frames).toHaveLength(painted);
  });

  it('keeps a fader\'s, and leaves its box alone when the skin has no size', () => {
    const {skin, last} = recorder();
    const fader = createFader(document, {label: 'Level', value: .5, orientation: 'horizontal', skin});
    host().append(fader.element);
    expect(fader.element.getAttribute('role')).toBe('slider');
    expect(fader.element.getAttribute('aria-orientation')).toBe('horizontal');
    expect(fader.element.dataset.skinned).toBe('true');
    expect(fader.element.dataset.skinSize).toBeUndefined();
    expect(fader.fill.isConnected).toBe(false);
    expect(fader.thumb.isConnected).toBe(false);
    expect(last()).toEqual({value: .5, on: true, disabled: false, text: '50%'});
    fader.element.dispatchEvent(new KeyboardEvent('keydown', {key: 'End', bubbles: true}));
    expect(last().value).toBe(1);
    fader.destroy();
  });

  it('takes a skin\'s size as its natural one, under the tokens that size it in a filled box', () => {
    const sized = {width: 32, height: 120};
    const slider = mountSlider(host(), {snapshot: () => ({value: 1, min: 0, max: 2}), setValue: vi.fn()}, {skin: recorder(sized).skin, orientation: 'vertical'});
    const upright = slider.element.querySelector('[part~="fader-root"]')!;
    expect([authored(upright, 'width'), authored(upright, 'height')]).toEqual(['var(--wm-fader-width, var(--wui-skin-width))', 'var(--wm-fader-height, var(--wui-skin-height))']);
    expect(authored(upright, 'border')).toBe('0px');
    const flat = mountSlider(host(), {snapshot: () => ({value: 1, min: 0, max: 2}), setValue: vi.fn()}, {skin: recorder(sized).skin});
    const level = flat.element.querySelector('[part~="fader-root"]')!;
    expect([authored(level, 'width'), authored(level, 'height')]).toEqual(['var(--wm-fader-length, var(--wui-skin-width))', 'var(--wm-fader-thickness, var(--wui-skin-height))']);
    const dial = mountDial(host(), {snapshot: () => ({value: 1, min: 0, max: 2}), setValue: vi.fn()}, {skin: recorder(sized).skin});
    const knob = dial.element.querySelector('[part~="knob-root"]')!;
    expect([authored(knob, 'width'), authored(knob, 'height')]).toEqual(['var(--wm-knob-size, var(--wui-skin-width))', 'var(--wm-knob-size, var(--wui-skin-height))']);
    // A skin with no size leaves the control the size it has always had.
    const unsized = mountDial(host(), {snapshot: () => ({value: 1, min: 0, max: 2}), setValue: vi.fn()}, {skin: recorder().skin});
    expect(authored(unsized.element.querySelector('[part~="knob-root"]')!, 'width')).not.toContain('--wui-skin-width');
    for (const handle of [slider, flat, dial, unsized]) handle.destroy();
  });

  it('draws a knob as it always has without one, and again when it is mounted without (STYLE-A6)', () => {
    const plain = createKnob(document, {label: 'Cutoff'});
    expect(plain.element.dataset.skinned).toBeUndefined();
    expect(plain.element.querySelector('svg [part~="knob-arc"]')).toBe(plain.arc);
    plain.destroy();
    const fader = createFader(document, {label: 'Level'});
    // Its fill and its handle, and what shows a modulation, hidden while there is none (DEC-104).
    expect([...fader.element.children]).toEqual([fader.fill, fader.thumb, fader.modulation, fader.modulated]);
    expect([fader.modulation.hidden, fader.modulated.hidden]).toEqual([true, true]);
    fader.destroy();
  });

  it('tells a skin how far the value is modulated and where it is, and layers may follow either (DEC-104)', () => {
    const seen = recorder();
    const knob = createKnob(document, {label: 'Cutoff', value: 0.5, skin: seen.skin});
    expect('modulation' in seen.last()).toBe(false);
    knob.modulate({from: 0.25, to: 0.75, at: 0.6});
    expect(seen.last()).toMatchObject({value: 0.5, modulation: {from: 0.25, to: 0.75}, modulated: 0.6});
    // The same again writes nothing: a control asks on every frame.
    const frames = seen.frames.length;
    knob.modulate({from: 0.25, to: 0.75, at: 0.6});
    expect(seen.frames).toHaveLength(frames);
    knob.modulate({from: 0.25, to: 0.75});
    expect('modulated' in seen.last()).toBe(false);
    knob.modulate();
    expect('modulation' in seen.last()).toBe(false);
    knob.destroy();

    // A layered skin: a layer that moves with the value may move with the modulated one, and an arc may be the reach.
    const definition = {width: 48, height: 48, layers: [
      {kind: 'arc', name: 'reach', radius: 20, from: -135, to: 135, follows: 'modulation'},
      {kind: 'arc', name: 'ring', radius: 20, from: -135, to: 135},
      {kind: 'rotate', name: 'dot', path: 'M23 2h2v4h-2z', from: -135, to: 135, follows: 'modulated'},
      {kind: 'rotate', name: 'hand', path: 'M23 8h2v12h-2z', from: -135, to: 135},
      // Only an arc can be a reach.
      {kind: 'rotate', name: 'not', path: 'M0 0h1', from: 0, to: 90, follows: 'modulation'},
    ]};
    expect(normalizeLayeredSkin(definition)!.layers.map(item => item.follows)).toEqual(['modulation', undefined, 'modulated', undefined, undefined]);
    const root = host();
    const view = createLayeredSkin(definition).mount(root);
    view.paint(frame(0.5));
    // With nothing modulating it: no reach, and what follows the modulated value shows the value.
    expect(layer(root, 'reach').getAttribute('visibility')).toBe('hidden');
    expect(layer(root, 'dot').getAttribute('transform')).toBe(layer(root, 'hand').getAttribute('transform'));
    view.paint(frame(0.5, {modulation: {from: 0.25, to: 0.75}, modulated: 0.7}));
    expect([layer(root, 'reach').getAttribute('stroke-dasharray'), layer(root, 'reach').getAttribute('stroke-dashoffset'), layer(root, 'reach').getAttribute('visibility')]).toEqual(['0.5 1', '-0.25', null]);
    expect(layer(root, 'ring').getAttribute('stroke-dasharray')).toBe('0.5 1');
    expect(layer(root, 'dot').getAttribute('transform')).toBe('rotate(54 24 24)');
    expect(layer(root, 'hand').getAttribute('transform')).toBe('rotate(0 24 24)');
    view.destroy();
  });

  it('passes a skin through the slider and the dial, which shows no readout of its own', () => {
    const range = {snapshot: () => ({value: 64, min: 0, max: 127}), setValue: vi.fn()};
    const slider = recorder();
    const sliderHandle = mountSlider(host(), range, {skin: slider.skin});
    expect(sliderHandle.element.querySelector('[part~="fader-root"]')!.getAttribute('data-skinned')).toBe('true');
    expect(slider.last()).toMatchObject({value: 64 / 127, on: true, text: '64'});
    const dial = recorder();
    const dialHandle = mountDial(host(), range, {skin: dial.skin});
    expect(dialHandle.element.querySelector('[part~="knob-root"]')!.getAttribute('data-skinned')).toBe('true');
    expect(dialHandle.element.querySelector('[part~="dial-readout"]')).toBeNull();
    expect(dial.last()).toMatchObject({value: 64 / 127, text: '64'});
    sliderHandle.destroy(); dialHandle.destroy();
    expect([slider.counts(), dial.counts()]).toEqual([{mounted: 1, destroyed: 1}, {mounted: 1, destroyed: 1}]);
    // Without a skin the dial has its readout.
    const plain = mountDial(host(), range);
    expect(plain.element.querySelector('[part~="dial-readout"]')!.textContent).toBe('64');
    plain.destroy();
  });

  it('paints a toggle on and off and keeps its pressed state for assistive technology', () => {
    let on = false;
    const set = vi.fn((next: boolean) => { on = next; });
    const {skin, last, counts} = recorder({width: 40, height: 24});
    const handle = mountToggle(host(), {snapshot: () => ({on}), setOn: set}, {skin});
    const button = handle.element.querySelector('button')!;
    expect(button.getAttribute('aria-pressed')).toBe('false');
    expect(button.dataset.skinned).toBe('true');
    expect(last()).toEqual({value: 0, on: false, disabled: false});
    button.click();
    expect(set).toHaveBeenCalledWith(true);
    handle.update();
    expect(button.getAttribute('aria-pressed')).toBe('true');
    expect(last()).toEqual({value: 1, on: true, disabled: false});
    // The cross the toggle draws by itself is not drawn over the skin.
    expect(button.querySelector('svg')).toBeNull();
    handle.destroy();
    expect(counts().destroyed).toBe(1);
  });

  it('paints a button\'s press for as long as it flashes', () => {
    vi.useFakeTimers();
    const press = vi.fn();
    const {skin, frames} = recorder();
    const handle = mountButton(host(), {snapshot: () => ({}), press}, {skin, flashMs: 100});
    const button = handle.element.querySelector('button')!;
    expect(frames.at(-1)).toEqual({value: 0, on: false, disabled: false});
    button.click();
    expect(press).toHaveBeenCalledTimes(1);
    expect(frames.at(-1)).toEqual({value: 1, on: true, disabled: false});
    vi.advanceTimersByTime(100);
    expect(frames.at(-1)).toEqual({value: 0, on: false, disabled: false});
    handle.flash();
    expect(frames.at(-1)!.on).toBe(true);
    handle.destroy();
  });

  it('gives a message\'s skin its text, and keeps the name and the title', () => {
    const {skin, last} = recorder();
    const handle = mountMessage(host(), {snapshot: () => ({text: 'bang 1'}), press: vi.fn()}, {skin});
    const button = handle.element.querySelector('button')!;
    expect(last()).toEqual({value: 0, on: false, disabled: false, text: 'bang 1'});
    expect(button.getAttribute('aria-label')).toBe('Message bang 1');
    expect(button.title).toBe('bang 1');
    // The skin's nodes are the button's only content: the text is the skin's to draw.
    expect(button.textContent).toBe('');
    expect(button.querySelector('[data-mark]')).not.toBeNull();
    handle.destroy();
  });

  it('is ignored by a control that has no skin kind', () => {
    const {skin, counts} = recorder();
    const handle = mountNumber(host(), {snapshot: () => ({value: 3}), setValue: vi.fn()}, {skin});
    expect(counts().mounted).toBe(0);
    expect(handle.element.querySelector('input')).not.toBeNull();
    handle.destroy();
  });

  it('leaves a skin\'s own drawing alone: the cell\'s icon rules reach neither its viewports nor its paints', () => {
    for (const fill of [false, true]) {
      const handle = mountToggle(host(), {snapshot: () => ({on: true}), setOn: vi.fn()}, {skin: createLayeredSkin(SKIN, ASSETS), fill});
      const root = handle.element.querySelector('[part~="skin-root"]')!;
      // The skin fills the cell, and its paints start from SVG's own defaults, not the icon's stroke.
      expect(['position', 'width', 'height', 'fill', 'stroke'].map(name => authored(root, name)), String(fill)).toEqual(['static', '100%', '100%', 'initial', 'initial']);
      // A strip or a fill is a viewport inside the skin: no rule of the kit sizes or places it.
      const viewports = [...root.querySelectorAll('svg')];
      expect(viewports.length).toBeGreaterThan(1);
      for (const node of viewports) expect(['position', 'inset', 'width', 'height', 'fill', 'stroke'].map(name => authored(node, name)), String(fill)).toEqual(['', '', '', '', '', '']);
      handle.destroy();
    }
    // The icons the controls draw themselves keep their rule, the menu's chevron in its span included.
    const plain = mountToggle(host(), {snapshot: () => ({on: true}), setOn: vi.fn()});
    expect(authored(plain.element.querySelector('svg')!, 'width')).toBe('16px');
    const menu = mountMenu(host(), {snapshot: () => ({index: 0, items: ['a', 'b']}), select: vi.fn()});
    expect(authored(menu.element.querySelector('[part~="menu-icon"] svg')!, 'width')).toBe('16px');
    plain.destroy(); menu.destroy();
  });

  it('draws a dial from a layered skin end to end', () => {
    let value = 0;
    const handle = mountDial(host(), {snapshot: () => ({value, min: 0, max: 127}), setValue: (next: number) => { value = next; }}, {skin: createLayeredSkin(SKIN, ASSETS)});
    const knob = handle.element.querySelector<HTMLElement>('[part~="knob-root"]')!;
    expect(knob.querySelector('[part~="skin-root"]')).not.toBeNull();
    expect(layer(knob, 'cap').getAttribute('transform')).toBe('rotate(-135 32 32)');
    expect(layer(knob, 'value').textContent).toBe('0');
    value = 127;
    handle.update();
    expect(layer(knob, 'cap').getAttribute('transform')).toBe('rotate(135 32 32)');
    expect(layer(knob, 'value').textContent).toBe('127');
    expect(knob.getAttribute('aria-valuetext')).toBe('127');
    handle.destroy();
    expect(knob.querySelector('[part~="skin-root"]')).toBeNull();
  });
});
