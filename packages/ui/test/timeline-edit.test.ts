// @vitest-environment jsdom
// Editing regions on the timeline (DEC-145): a drag of a region's body moves
// it, a drag of its edge trims it, a double click splits it, each snapped to
// the ticks unless Alt is held, and each told to the binding once, on release.
import {afterEach, describe, expect, it} from 'vitest';
import {mountTimeline, type TimelineState} from '../src/timeline';

afterEach(() => { document.body.replaceChildren(); });

function setup() {
  const calls: string[] = [];
  const state: TimelineState = {duration: 10, regions: [{id: 'a', start: 2, end: 6, label: 'Arabesque'}],
    ticks: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(position => ({id: `t${position}`, position}))};
  const host = document.createElement('div');
  document.body.append(host);
  const handle = mountTimeline(host, {snapshot: () => state,
    moveRegion: (id, start) => { calls.push(`move ${id} ${start}`); },
    trimRegion: (id, start, end) => { calls.push(`trim ${id} ${start} ${end}`); },
    splitRegion: (id, at) => { calls.push(`split ${id} ${at}`); },
    addRegion: at => { calls.push(`add ${at}`); }});
  // The lane is 1000 px wide from 0: a tenth of a second is ten pixels.
  handle.lane.getBoundingClientRect = () => ({left: 0, width: 1000, right: 1000, top: 0, bottom: 20, height: 20, x: 0, y: 0, toJSON() {}}) as DOMRect;
  const region = handle.regionElement('a')!;
  region.getBoundingClientRect = () => ({left: 200, width: 400, right: 600, top: 0, bottom: 20, height: 20, x: 200, y: 0, toJSON() {}}) as DOMRect;
  const pointer = (type: string, clientX: number, init: PointerEventInit = {}) => region.dispatchEvent(new PointerEvent(type, {clientX, button: 0, pointerId: 1, bubbles: true, ...init}));
  return {calls, region, pointer, handle};
}

describe('editing regions on the timeline (DEC-145)', () => {
  it('adds a region with a double click where none is, snapped unless Alt is held; a double click on a region splits it', () => {
    const {calls, handle, region} = setup();
    handle.lane.dispatchEvent(new MouseEvent('dblclick', {clientX: 812, bubbles: true}));
    handle.lane.dispatchEvent(new MouseEvent('dblclick', {clientX: 875, altKey: true, bubbles: true}));
    region.dispatchEvent(new MouseEvent('dblclick', {clientX: 412, bubbles: true}));
    expect(calls).toEqual(['add 8', 'add 8.75', 'split a 4']);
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
