// @vitest-environment jsdom
// A slider with two handles and a slider that fills from an origin, as
// controls of a component (DEC-109).
import {afterEach, describe, expect, it} from 'vitest';
import {SpanValue} from '@webmusic/kernel/message';
import type {Message, ModuleControl} from '@webmusic/kernel/module';
import {CONTROL_KINDS, controlKindOf, controlSize} from '../src/component';
import {controlStyleContract, mountModuleControl} from '../src/component/element';

afterEach(() => { document.body.replaceChildren(); });

function shown(kind: string, state: Record<string, unknown>) {
  const sent: Message[] = [];
  const control: ModuleControl = {kind, snapshot: () => state as never, subscribe: () => () => {}, interact: message => { sent.push(message); }};
  return {control, sent};
}
const key = (target: Element, name: string) => target.dispatchEvent(new KeyboardEvent('keydown', {key: name, bubbles: true, cancelable: true}));

describe('the range slider and the bipolar slider as control kinds (DEC-109)', () => {
  it('shows a span as a slider with two handles and writes both ends back', () => {
    expect(CONTROL_KINDS).toContain('range');
    expect([controlKindOf({plugin: {id: SpanValue.type}, config: {}}), controlSize('range')]).toEqual(['range', {width: 128, height: 32}]);
    expect(controlStyleContract('range')!.parts.map(part => part.name)).toEqual(['range-root', 'range-track', 'range-fill', 'range-thumb']);
    const host = document.body.appendChild(document.createElement('div'));
    const span = shown('range', {low: 36, high: 72, min: 0, max: 127, float: false});
    const view = mountModuleControl(host, 'range', {label: 'Keys'});
    view.refresh(span.control);
    const [low, high] = [...host.querySelectorAll<HTMLElement>('[part~="range-thumb"]')] as [HTMLElement, HTMLElement];
    expect([low.getAttribute('aria-valuenow'), high.getAttribute('aria-valuenow'), host.querySelector<HTMLElement>('[part~="range-root"]')!.dataset.fill]).toEqual(['36', '72', 'true']);
    key(high, 'ArrowLeft');
    key(low, 'PageUp');
    expect(span.sent.map(message => [message.selector, message.atoms.map(atom => [atom.type, atom.value])])).toEqual([
      ['list', [['int', 36], ['int', 71]]], ['list', [['int', 46], ['int', 72]]]]);
    view.destroy();
  });

  it('fills a slider from its origin: a number that names one, and the depth of a modulation', () => {
    const host = document.body.appendChild(document.createElement('div'));
    const pan = shown('slider', {value: -0.5, min: -1, max: 1, float: true, origin: 0});
    const view = mountModuleControl(host, 'slider', {label: 'Pan'});
    view.refresh(pan.control);
    const fill = host.querySelector<HTMLElement>('[part~="fader-fill"]')!;
    expect([host.querySelector<HTMLElement>('[part~="slider-root"]')!.dataset.bipolar, fill.style.left, fill.style.width]).toEqual(['true', '25%', '25%']);
    view.destroy();
  });
});
