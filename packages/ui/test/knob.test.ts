// @vitest-environment jsdom

import {describe, expect, it, vi} from 'vitest';
import {createKnob, knobStyle} from '../src/knob';
import {declaredInline} from '../../../test/style-contract';

/** jsdom has no PointerEvent; the kit's own suites synthesize one this way. */
function pointerEvent(type: string, clientX: number, clientY: number, pointerId: number): PointerEvent {
  const event = new MouseEvent(type, {bubbles: true, cancelable: true, clientX, clientY});
  Object.defineProperty(event, 'pointerId', {configurable: true, value: pointerId});
  return event as PointerEvent;
}

/** jsdom reports no layout, so the hit-test needs a rect of its own. */
function withRect(element: HTMLElement, size: number): void {
  element.getBoundingClientRect = () =>
    ({
      x: 0,
      y: 0,
      top: 0,
      left: 0,
      right: size,
      bottom: size,
      width: size,
      height: size,
      toJSON: () => ({}),
    }) as DOMRect;
}

describe('createKnob', () => {
  it('draws a labelled 0…1 dial from SVG, not a native range', () => {
    const knob = createKnob(document, {label: 'Channel volume', value: 0.25});

    expect(knob.element.querySelector('input')).toBeNull();
    expect(knob.element.className).toBe('wui-knob');
    expect(knob.element.getAttribute('role')).toBe('slider');
    expect(knob.element.getAttribute('aria-label')).toBe('Channel volume');
    expect(knob.element.getAttribute('aria-valuenow')).toBe('0.25');
    expect(knob.element.getAttribute('aria-valuetext')).toBe('25%');
    expect(knob.element.tabIndex).toBe(0);
    expect(knob.value).toBe(0.25);

    // What follows the value is an attribute; what is static is in `knobStyle`
    // at zero specificity, so a rule can restyle each part (DEC-101).
    expect(knob.track.getAttribute('d')).toMatch(/^M /);
    expect(knob.arc.getAttribute('d')).toMatch(/^M /);
    expect(knob.element.style.border).toBe('');
    for (const node of [knob.track, knob.arc, knob.pointer]) {
      expect(node.hasAttribute('stroke')).toBe(false);
      expect(node.hasAttribute('style')).toBe(false);
    }
    // The gesture layer claims the pointer; nothing else is written on the control.
    expect(declaredInline(knob.element).sort()).toEqual(['--wui-knob-value', 'touch-action']);
    expect(knobStyle).toContain(
      ':where(.wui-knob__track) { fill: none; stroke: var(--wm-knob-track, var(--wm-control-border, var(--wm-border, light-dark(#d8d8d8, #333))));',
    );
    expect(knobStyle).toContain(
      ':where(.wui-knob__pointer) { stroke: var(--wm-knob-pointer, var(--wm-foreground, light-dark(#111, #eee)));',
    );
    // The pointer is a short bar across the ring (DEC-179): from inside it, 12 from the centre, out to the rim,
    // along the radius at the value; it never reaches the centre, so the dial does not read as a hand.
    const end = (which: 1 | 2) => ({x: Number(knob.pointer.getAttribute(`x${which}`)), y: Number(knob.pointer.getAttribute(`y${which}`))});
    const [inner, tip] = [end(1), end(2)];
    // Two decimals: the ends are written with `toFixed(2)`.
    expect(Math.hypot(inner.x - 18, inner.y - 18)).toBeCloseTo(12, 2);
    expect(Math.hypot(tip.x - 18, tip.y - 18)).toBeCloseTo(18, 2);
    expect(Math.atan2(inner.x - 18, 18 - inner.y)).toBeCloseTo(Math.atan2(tip.x - 18, 18 - tip.y), 2);
    expect(knobStyle).toContain('stroke-width: var(--wm-knob-pointer-width, 6);');
    expect(knob.element.style.getPropertyValue('--wui-knob-value')).toBe('25.0%');

    knob.destroy();
  });

  it('reads a press by its ANGLE from the centre, not its height in the box', () => {
    const onInput = vi.fn();
    const knob = createKnob(document, {label: 'Volume', value: 0, onInput});
    withRect(knob.element, 40);

    // Twelve o'clock is the middle of a 270° sweep.
    knob.element.dispatchEvent(pointerEvent('pointerdown', 20, 0, 1));
    expect(onInput).toHaveBeenLastCalledWith(0.5);

    // Three o'clock is 90° round, five sixths of the way up.
    knob.element.dispatchEvent(pointerEvent('pointermove', 40, 20, 1));
    expect(onInput).toHaveBeenLastCalledWith(expect.closeTo(0.8333, 3));

    // Nine o'clock is the mirror of it.
    knob.element.dispatchEvent(pointerEvent('pointermove', 0, 20, 1));
    expect(onInput).toHaveBeenLastCalledWith(expect.closeTo(0.1667, 3));

    knob.destroy();
  });

  it('holds the nearer end through the bottom dead zone instead of flipping across it', () => {
    const onInput = vi.fn();
    const knob = createKnob(document, {label: 'Volume', value: 0, onInput});
    withRect(knob.element, 40);

    // Three o'clock, then round past the end into the dead zone and across six o'clock.
    knob.element.dispatchEvent(pointerEvent('pointerdown', 40, 20, 1));
    knob.element.dispatchEvent(pointerEvent('pointermove', 30, 40, 1));
    expect(onInput).toHaveBeenLastCalledWith(1);
    knob.element.dispatchEvent(pointerEvent('pointermove', 10, 40, 1));
    expect(onInput).toHaveBeenLastCalledWith(1);
    knob.element.dispatchEvent(pointerEvent('pointerup', 10, 40, 1));

    // From the low end the same zone holds zero.
    knob.paint(0.1);
    knob.element.dispatchEvent(pointerEvent('pointerdown', 10, 40, 2));
    expect(onInput).toHaveBeenLastCalledWith(0);
    knob.destroy();
  });

  it('turns by the distance dragged when asked to, and leaves the value alone on a press', () => {
    const onInput = vi.fn();
    const knob = createKnob(document, {label: 'Cutoff', value: 0.25, gesture: 'drag', dragDistance: 200, onInput});
    withRect(knob.element, 24);

    // A press alone changes nothing, wherever on the dial it lands.
    knob.element.dispatchEvent(pointerEvent('pointerdown', 12, 2, 1));
    knob.element.dispatchEvent(pointerEvent('pointerup', 12, 2, 1));
    expect(onInput).not.toHaveBeenCalled();
    expect(knob.value).toBe(0.25);

    // Fifty pixels up is a quarter of a 200 px range; the pointer may leave the dial.
    knob.element.dispatchEvent(pointerEvent('pointerdown', 12, 12, 2));
    knob.element.dispatchEvent(pointerEvent('pointermove', 12, -38, 2));
    expect(onInput).toHaveBeenLastCalledWith(0.5);
    // Down again past where it began: lower than the start. Right raises as up does.
    knob.element.dispatchEvent(pointerEvent('pointermove', 12, 32, 2));
    expect(onInput).toHaveBeenLastCalledWith(expect.closeTo(0.15, 5));
    knob.element.dispatchEvent(pointerEvent('pointermove', 52, 32, 2));
    expect(onInput).toHaveBeenLastCalledWith(expect.closeTo(0.35, 5));
    // The range ends at its ends.
    knob.element.dispatchEvent(pointerEvent('pointermove', 12, 900, 2));
    expect(onInput).toHaveBeenLastCalledWith(0);
    knob.element.dispatchEvent(pointerEvent('pointerup', 12, 900, 2));
    expect(knob.value).toBe(0);

    // The next drag starts from the value it finds.
    knob.paint(0.5);
    knob.element.dispatchEvent(pointerEvent('pointerdown', 12, 12, 3));
    knob.element.dispatchEvent(pointerEvent('pointermove', 12, -8, 3));
    expect(onInput).toHaveBeenLastCalledWith(0.6);
    knob.destroy();
  });

  it('sizes from the shared control height and focuses inside the dial', () => {
    const knob = createKnob(document, {label: 'Volume'});
    expect(knob.element.style.width).toBe('');
    expect(knobStyle).toContain('width: var(--wm-knob-size, var(--wm-knob-height, var(--wm-control-size, var(--wui-row-h, 2rem))));');
    expect(knobStyle).toContain('height: var(--wm-knob-size, var(--wm-knob-height, var(--wm-control-size, var(--wui-row-h, 2rem))));');
    expect(knobStyle).toContain('outline-offset: -2px');
    expect(knobStyle).toContain('var(--wm-focus-ring, 2px solid var(--wm-focus, var(--wm-foreground, light-dark(#111, #eee))))');
    knob.destroy();
  });

  it('takes the keyboard through the shared slider lifecycle', () => {
    const onInput = vi.fn();
    const knob = createKnob(document, {label: 'Volume', value: 0.5, keyboardStep: 0.1, onInput});

    knob.element.dispatchEvent(new KeyboardEvent('keydown', {key: 'ArrowUp', bubbles: true}));
    expect(onInput).toHaveBeenLastCalledWith(0.6);

    knob.element.dispatchEvent(new KeyboardEvent('keydown', {key: 'Home', bubbles: true}));
    expect(onInput).toHaveBeenLastCalledWith(0);
    expect(knob.element.getAttribute('aria-valuenow')).toBe('0');

    knob.destroy();
  });

  it('repaints from the owner without echoing back through onInput', () => {
    const onInput = vi.fn();
    const knob = createKnob(document, {label: 'Volume', onInput});

    knob.paint(0.6);
    expect(knob.value).toBe(0.6);
    expect(knob.element.getAttribute('aria-valuenow')).toBe('0.6');
    expect(onInput).not.toHaveBeenCalled();

    knob.paint(0.6, true);
    expect(knob.element.getAttribute('aria-disabled')).toBe('true');
    knob.paint(0.6, false);
    expect(knob.element.getAttribute('aria-disabled')).toBe('false');

    knob.destroy();
  });

  it('clamps whatever it is painted with, so a bad level cannot poison the arc', () => {
    const knob = createKnob(document, {label: 'Volume', value: 4});
    expect(knob.value).toBe(1);

    knob.paint(-2);
    expect(knob.value).toBe(0);

    knob.paint(Number.NaN);
    expect(knob.value).toBe(0);

    knob.destroy();
  });

  it('takes compatibility classes and parts on all four nodes', () => {
    const knob = createKnob(document, {
      label: 'Volume',
      disabled: true,
      classNames: {root: 'host-knob', track: 'host-track', arc: 'host-arc', pointer: 'host-ptr'},
      parts: {root: 'volume', track: 'volume-track', arc: 'volume-arc', pointer: 'volume-ptr'},
    });

    expect(knob.element.className).toBe('wui-knob host-knob');
    expect(knob.element.getAttribute('part')).toBe('knob knob-root volume');
    expect(knob.track.getAttribute('part')).toBe('knob-track volume-track');
    expect(knob.arc.getAttribute('part')).toBe('knob-arc volume-arc');
    expect(knob.pointer.getAttribute('part')).toBe('knob-pointer volume-ptr');
    expect(knob.element.getAttribute('aria-disabled')).toBe('true');

    knob.destroy();
  });

  it('releases the slider behaviour on destroy', () => {
    const onInput = vi.fn();
    const knob = createKnob(document, {label: 'Volume', onInput});
    withRect(knob.element, 40);

    knob.destroy();
    knob.element.dispatchEvent(pointerEvent('pointerdown', 40, 20, 2));
    expect(onInput).not.toHaveBeenCalled();
  });

  it('carries only what inline geometry cannot express', () => {
    expect(knobStyle).toContain('.wui-knob:focus-visible');
    expect(knobStyle).toContain("[aria-disabled='true']");
  });
});
