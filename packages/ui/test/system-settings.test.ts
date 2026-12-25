// @vitest-environment jsdom

// What a page or its system may set round the kit: forced colours, which take
// away every ground an author gives, and a page written from right to left.
import {afterEach, describe, expect, it} from 'vitest';
import {authored, resolvedStyle} from '../../../test/style-contract';
import {
  controlsStyle, mountButton, mountList, mountMatrix, mountModulationMatrix, mountMultislider, mountPad, mountPresetGrid, mountRangeSlider, mountSlider, mountTabs, mountToggle,
} from '../src/controls';
import {mountFretboard} from '../src/fretboard';
import {mountKeyboard} from '../src/keyboard';
import {mountStaff} from '../src/pitch';
import {mountHistory, mountSpectroscope, mountSteps, mountTrace} from '../src/signal';
import {displayFrameStyle, mountDisplayFrame, stylePlayhead, DISPLAY_ROLES} from '../src/stage';
import {mountTimeline} from '../src/timeline';

afterEach(() => document.body.replaceChildren());

function host(): HTMLElement {
  const node = document.createElement('div');
  document.body.append(node);
  return node;
}
const nothing = () => {};
const forced = (element: Element, property: string) => authored(element, property, {forcedColors: true}).toLowerCase();
const all = (target: ParentNode, selector: string) => {
  const found = [...target.querySelectorAll<HTMLElement>(selector)];
  expect(found.length, selector).toBeGreaterThan(0);
  return found;
};

describe('forced colours', () => {
  it('show what is chosen in the system\'s selection colours', () => {
    const items = ['One', 'Two', 'Three'];
    const chosen: [string, (target: HTMLElement) => unknown][] = [
      ['[aria-checked="true"]', (target) => mountTabs(target, {snapshot: () => ({items, index: 1}), select: nothing})],
      ['[aria-selected="true"]', (target) => mountList(target, {snapshot: () => ({items, index: 1}), select: nothing})],
      ['[aria-pressed="true"]', (target) => mountButton(target, {snapshot: () => ({active: true}), press: nothing})],
      ['[aria-pressed="true"]', (target) => mountToggle(target, {snapshot: () => ({on: true}), setOn: nothing})],
      ['[aria-pressed="true"]', (target) => mountPresetGrid(target, {snapshot: () => ({count: 3, stored: [1], current: 1}), recall: nothing, store: nothing})],
    ];
    for (const [selector, mount] of chosen) {
      const target = host();
      mount(target);
      for (const cell of all(target, selector)) {
        // `none` keeps the browser from painting its own ground behind the words.
        expect(['background', 'color', 'forced-color-adjust'].map((property) => forced(cell, property))).toEqual(['highlight', 'highlighttext', 'none']);
        expect(authored(cell, 'background')).toMatch(/^var\(/);
      }
    }
  });

  it('show how far a value runs', () => {
    const drawn: [string, string, (target: HTMLElement) => unknown][] = [
      ['.wui-fader__fill', 'highlight', (target) => mountSlider(target, {snapshot: () => ({value: 5, min: 0, max: 10}), setValue: nothing})],
      ['.wui-fader__thumb', 'canvastext', (target) => mountSlider(target, {snapshot: () => ({value: 5, min: 0, max: 10}), setValue: nothing})],
      ['.wui-control__span-fill', 'highlight', (target) => mountRangeSlider(target, {snapshot: () => ({low: 2, high: 5, min: 0, max: 10}), setSpan: nothing})],
      ['.wui-control__span-end', 'canvastext', (target) => mountRangeSlider(target, {snapshot: () => ({low: 2, high: 5, min: 0, max: 10}), setSpan: nothing})],
      ['.wui-control__depth-fill', 'canvastext', (target) => mountModulationMatrix(target, {snapshot: () => ({rows: [{label: 'LFO'}], columns: [{label: 'Cutoff'}], depths: [[.5]]}), setDepth: nothing})],
      ['[data-dot="puck"]', 'canvastext', (target) => mountPad(target, {snapshot: () => ({x: {value: 5, min: 0, max: 10}, y: {value: 5, min: 0, max: 10}}), setValue: nothing})],
      ['.wui-timeline__playhead', 'highlight', (target) => mountTimeline(target, {snapshot: () => ({duration: 10, currentTime: 2, regions: []}), seek: nothing})],
    ];
    for (const [selector, ground, mount] of drawn) {
      const target = host();
      mount(target);
      for (const mark of all(target, selector)) expect(forced(mark, 'background'), selector).toBe(ground);
    }
    // A matrix cell keeps the open grid round the square that says it is on.
    const target = host();
    mountMatrix(target, {snapshot: () => ({columns: 2, rows: 1, cells: [1, 0]}), setCell: nothing});
    expect(forced(all(target, '[aria-pressed="true"]')[0]!, 'background')).toBe('canvas');
    expect(controlsStyle).toMatch(/@media \(forced-colors: active\) \{ :where\(\.wui-control--matrix \.wui-control__cell\[aria-pressed="true"\]\)::after \{\s*background: Highlight;/);
  });

  it('tell the black keys from the white and a held or sounding key from both', () => {
    const handle = mountKeyboard(host(), {snapshot: () => ({low: 60, high: 65, marks: [{midi: 62}], held: [63]}), setNote: nothing});
    const ground = (midi: number) => forced(handle.key(midi)!, 'background-color');
    expect(ground(61)).toBe('canvastext');
    expect([ground(62), ground(63)]).toEqual(['highlight', 'highlight']);
    expect(ground(60)).toMatch(/^var\(/);
  });

  it('keep the playhead a drawing is followed with', () => {
    const line = host();
    stylePlayhead(line, 'red');
    expect((line.style as unknown as {forcedColorAdjust?: string}).forcedColorAdjust).toBe('none');
  });

  it('give a canvas the system\'s own colours, in every property it reads', () => {
    const css = displayFrameStyle({tag: 'score-chord'});
    const rule = /@media \(forced-colors:active\)\{:where\(\.palette\)\{([^}]*)\}\}/.exec(css)?.[1] ?? '';
    const values = rule.split(';').filter(Boolean).map((declaration) => declaration.split(':')[1]);
    expect(values).toHaveLength(DISPLAY_ROLES.length + 2);
    for (const value of values) expect(['none', 'Canvas', 'CanvasText', 'GrayText', 'Highlight', 'ButtonFace']).toContain(value);
  });
});

describe('a page written from right to left', () => {
  it.each([true, false])('leaves what runs from left to right as it is (stylesheet: %s)', (stylesheet) => {
    document.body.style.direction = 'rtl';
    const mounted = [
      mountKeyboard(host(), {snapshot: () => ({low: 60, high: 72, marks: []})}, {stylesheet}).element,
      mountStaff(host(), {snapshot: () => ({chords: []})} as never, {stylesheet}).element,
      mountFretboard(host(), {snapshot: () => ({tuning: [40, 45], marks: []})} as never, {stylesheet}).element,
    ];
    for (const element of mounted) expect(resolvedStyle(element, 'direction')).toBe('ltr');
    document.body.style.direction = '';
  });

  it('leaves the values of a multislider, the steps, the plots and the displays from left to right', () => {
    document.body.style.direction = 'rtl';
    const read = () => ({count: 4, current: 0}), empty = {read: () => undefined} as never;
    const drawn = [
      mountMultislider(host(), {snapshot: () => ({values: [1, 2], min: 0, max: 3}), setValues: nothing}).element,
      mountSteps(host(), {read}).element,
      ...[mountTrace(host(), empty), mountSpectroscope(host(), empty), mountHistory(host(), empty)].map((each) => each.element.querySelector('canvas')!),
    ];
    for (const element of drawn) expect(resolvedStyle(element, 'direction'), element.className).toBe('ltr');
    const outer = host(), {frame} = mountDisplayFrame(outer.attachShadow({mode: 'open'}), {tag: 'score-chord'});
    expect(resolvedStyle(frame, 'direction')).toBe('ltr');
    // A list of names follows the page.
    const list = mountTabs(host(), {snapshot: () => ({items: ['One', 'Two'], index: 0}), select: nothing}).element;
    expect(resolvedStyle(list, 'direction')).toBe('rtl');
    document.body.style.direction = '';
  });
});
