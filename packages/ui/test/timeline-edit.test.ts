// @vitest-environment jsdom
// Editing regions on the timeline (DEC-145): a drag of a region's body moves
// it, a drag of its edge trims it, a double click splits it, each snapped to
// the ticks unless Alt is held, and each told to the binding once, on release.
import {afterEach, describe, expect, it, vi} from 'vitest';
import {declaredStyle} from '../../../test/declared-style';
import {mountTimeline, type TimelineOptions, type TimelineState} from '../src/timeline';

afterEach(() => { document.body.replaceChildren(); });

function setup(options?: TimelineOptions) {
  const calls: string[] = [];
  const state: TimelineState = {duration: 10, regions: [{id: 'a', start: 2, end: 6, label: 'Arabesque'}],
    ticks: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(position => ({id: `t${position}`, position}))};
  const host = document.createElement('div');
  document.body.append(host);
  const handle = mountTimeline(host, {snapshot: () => state,
    seek: at => { calls.push(`seek ${at}`); },
    selectRegion: id => { calls.push(`select ${id}`); },
    moveRegion: (id, start) => { calls.push(`move ${id} ${start}`); },
    trimRegion: (id, start, end) => { calls.push(`trim ${id} ${start} ${end}`); },
    splitRegion: (id, at) => { calls.push(`split ${id} ${at}`); },
    addRegion: at => { calls.push(`add ${at}`); }}, options);
  // The lane is 1000 px wide from 0: a tenth of a second is ten pixels.
  handle.lane.getBoundingClientRect = () => ({left: 0, width: 1000, right: 1000, top: 0, bottom: 20, height: 20, x: 0, y: 0, toJSON() {}}) as DOMRect;
  const region = handle.regionElement('a')!;
  region.getBoundingClientRect = () => ({left: 200, width: 400, right: 600, top: 0, bottom: 20, height: 20, x: 200, y: 0, toJSON() {}}) as DOMRect;
  const pointer = (type: string, clientX: number, init: PointerEventInit = {}) => region.dispatchEvent(new PointerEvent(type, {clientX, button: 0, pointerId: 1, bubbles: true, ...init}));
  return {calls, region, pointer, handle, state};
}

describe('editing regions on the timeline (DEC-145)', () => {
  it('adds a region with a double click where none is, snapped unless Alt is held; a double click on a region splits it', () => {
    const {calls, handle, region} = setup();
    handle.lane.dispatchEvent(new MouseEvent('dblclick', {clientX: 812, bubbles: true}));
    handle.lane.dispatchEvent(new MouseEvent('dblclick', {clientX: 875, altKey: true, bubbles: true}));
    region.dispatchEvent(new MouseEvent('dblclick', {clientX: 412, bubbles: true}));
    expect(calls).toEqual(['add 8', 'add 8.75', 'split a 4']);
  });

  it('gives a region that is pressed the focus, which Safari leaves a clicked button without: a key pressed next is the region\'s', () => {
    const {calls, region} = setup();
    region.dispatchEvent(new MouseEvent('click', {clientX: 412, bubbles: true}));
    expect([calls, document.activeElement]).toEqual([['select a'], region]);
  });

  it('moves a region by its body, snapped to the ticks, and tells the binding once', () => {
    const {calls, pointer, region} = setup();
    expect(region.disabled).toBe(false);
    pointer('pointerdown', 300);
    pointer('pointermove', 410);
    pointer('pointermove', 420);
    pointer('pointerup', 420);
    expect(calls).toEqual(['move a 3']);
  });

  it('draws a region where the binding has it once its drag is taken away or its move changed nothing', () => {
    const {calls, pointer, handle} = setup();
    const left = () => handle.regionElement('a')!.style.left;
    pointer('pointerdown', 300);
    pointer('pointermove', 420);
    expect(left()).toBe('30%');
    pointer('pointercancel', 420);
    expect([left(), calls]).toEqual(['20%', []]);
    handle.regionElement('a')!.getBoundingClientRect = () => ({left: 200, width: 400, right: 600}) as DOMRect;
    for (const [type, clientX] of [['pointerdown', 300], ['pointermove', 420], ['pointerup', 420]] as const)
      handle.regionElement('a')!.dispatchEvent(new PointerEvent(type, {clientX, button: 0, pointerId: 1, bubbles: true}));
    handle.update();
    expect([left(), calls]).toEqual(['20%', ['move a 3']]);
  });

  it('goes on with a drag while the regions round it change, and gives it up when its own is gone or disabled', () => {
    const {calls, pointer, handle, state, region} = setup();
    const [own] = state.regions;
    pointer('pointerdown', 300);
    pointer('pointermove', 420);
    // Another finger selects another region meanwhile, or somebody else adds one before it.
    state.regions = [{id: 'b', start: 0, end: 1}, own!, {id: 'c', start: 7, end: 8, selected: true}];
    handle.update();
    expect([handle.regionElement('a') === region, region.style.left]).toEqual([true, '30%']);
    pointer('pointermove', 520);
    pointer('pointerup', 520);
    expect(calls.splice(0)).toEqual(['move a 4']);
    for (const regions of [[{...own!, disabled: true}], []]) {
      state.regions = [own!];
      handle.update();
      handle.regionElement('a')!.getBoundingClientRect = region.getBoundingClientRect;
      const on = handle.regionElement('a')!, send = (type: string, clientX: number) => on.dispatchEvent(new PointerEvent(type, {clientX, button: 0, pointerId: 1, bubbles: true}));
      send('pointerdown', 300);
      send('pointermove', 420);
      state.regions = regions;
      handle.update();
      (on.isConnected ? on : document.body).dispatchEvent(new PointerEvent('pointerup', {clientX: 420, pointerId: 1, bubbles: true}));
      expect([calls, on.style.left]).toEqual([[], '20%']);
    }
  });

  it('tells a click from a drag: one that trembles moves nothing, and the one that ends a drag selects nothing and does not seek', () => {
    vi.useFakeTimers();
    const {calls, handle, pointer, region} = setup();
    const click = (on: Element) => on.dispatchEvent(new MouseEvent('click', {clientX: 100, detail: 1, bubbles: true}));
    pointer('pointerdown', 300);
    pointer('pointermove', 420);
    pointer('pointerup', 420);
    // Safari sends it to the lane when the pointer has left the region, and a finger's drag ends with none.
    click(handle.lane);
    expect(calls).toEqual(['move a 3']);
    vi.runAllTimers();
    // A hand trembles a little on a click, which is no drag.
    pointer('pointerdown', 300);
    pointer('pointermove', 302);
    pointer('pointerup', 302);
    click(region);
    expect(calls).toEqual(['move a 3', 'select a']);
    vi.useRealTimers();
  });

  it('is dragged across by a finger, which still scrolls the page up and down', () => {
    const {handle, state} = setup();
    expect(declaredStyle(handle.regionElement('a')!, 'touch-action')).toBe('pan-y');
    state.regions = [...state.regions, {id: 'marker', start: 8}];
    handle.update();
    expect(declaredStyle(handle.regionElement('marker')!, 'touch-action')).toBeUndefined();
  });

  it('keeps the focus on a region that a key moves, for the next key', () => {
    const {calls, handle, state} = setup();
    handle.regionElement('a')!.focus();
    for (const start of [2.3125, 2.625]) {
      document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', {key: 'ArrowRight', altKey: true, bubbles: true}));
      state.regions = [{id: 'a', start, end: start + 4, label: 'Arabesque'}];
      handle.update();
    }
    expect(calls).toEqual(['move a 2.3125', 'move a 2.625']);
  });

  it.each([[0.5, 'move a 2.5', '0.5'], [0, 'move a 2.3125', '0.25'], [NaN, 'move a 2.3125', '0.25']])(
    'steps a region and the playhead by a keyboardStep of %s, or by the defaults if it is not above zero', (keyboardStep, move, playhead) => {
      const {calls, handle, region} = setup({keyboardStep, majorStep: 1});
      region.dispatchEvent(new KeyboardEvent('keydown', {key: 'ArrowRight', altKey: true, bubbles: true}));
      expect([calls, handle.element.querySelector<HTMLInputElement>('input[type="range"]')!.step]).toEqual([[move], playhead]);
    });

  it('trims by an edge, freely with Alt, and splits with a double click', () => {
    const {calls, pointer, region} = setup();
    pointer('pointerdown', 597);
    pointer('pointermove', 452, {altKey: true});
    pointer('pointerup', 452, {altKey: true});
    expect(calls[0]).toMatch(/^trim a 2 4\.5/);
    region.dispatchEvent(new MouseEvent('dblclick', {clientX: 410, bubbles: true}));
    expect(calls[1]).toBe('split a 4');
  });
});
