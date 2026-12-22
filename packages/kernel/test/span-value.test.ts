import {describe, expect, it, vi} from 'vitest';
import {NumberValue, SpanValue} from '../src/message';
import {MODULE_CONTROL, checkModuleConformance, controlValueParameter, parseMessage, type Message} from '../src/module';

const values = (message: Message) => message.atoms.map(atom => atom.value);

describe('two ends of a part of a range (DEC-109)', () => {
  it('meets the module contract', async () => {
    const report = await checkModuleConformance(() => { const module = new SpanValue({id: 'keys'}); return {module, dispose: () => module.dispose()}; }, {expectedId: 'keys'});
    expect(report.failures).toEqual([]);
  });

  it('holds a lower and an upper end that never cross, and sends each and the pair', () => {
    const span = new SpanValue({min: 0, max: 127, low: 36, high: 72});
    expect([SpanValue.type, span.kind, span.capabilities.get(MODULE_CONTROL)!.snapshot()]).toEqual(['webmusic.span', 'range', {low: 36, high: 72, min: 0, max: 127, float: false}]);
    const order: unknown[] = [];
    span.outputs.span.subscribe(message => order.push(['span', values(message)]));
    span.outputs.low.subscribe(message => order.push(['low', values(message)]));
    span.outputs.high.subscribe(message => order.push(['high', values(message)]));
    // Two numbers are both ends; the single ends are sent first, right to left, then the pair.
    span.inputs.span.receive(parseMessage('48 60.4'));
    expect(order).toEqual([['high', [60]], ['low', [48]], ['span', [48, 60]]]);
    // Given the wrong way round they are taken the right way; past the range they stop at its ends.
    span.set({low: 200, high: -5});
    expect([span.low, span.high]).toEqual([0, 127]);
    // One end alone stops at the other.
    span.set({low: 50, high: 60});
    span.inputs.span.receive(parseMessage('low 90'));
    expect([span.low, span.high]).toEqual([60, 60]);
    span.inputs.span.receive(parseMessage('high 20'));
    expect([span.low, span.high]).toEqual([60, 60]);
    span.inputs.span.receive(parseMessage('high 100'));
    expect([span.low, span.high]).toEqual([60, 100]);
    // `set` stores without sending; a bang sends what is held.
    order.length = 0;
    span.inputs.span.receive(parseMessage('set 10 20'));
    span.inputs.span.receive(parseMessage('set low 12'));
    expect([order.length, span.low, span.high]).toEqual([0, 12, 20]);
    span.inputs.span.receive(parseMessage('bang'));
    expect(order.at(-1)).toEqual(['span', [12, 20]]);
    // It saves its ends, and holds no single value for a device to write.
    expect(span.exportOptions()).toEqual({min: 0, max: 127, float: false, low: 12, high: 20});
    expect(controlValueParameter(span)).toBeUndefined();
    span.dispose();
  });

  it('defaults to the whole of 0 to 127, and holds fractions when it is told to', () => {
    const whole = new SpanValue();
    expect([whole.low, whole.high]).toEqual([0, 127]);
    const fine = new SpanValue({min: 1, max: 0, float: true, low: 0.25, high: 0.75});
    const sent = vi.fn();
    fine.outputs.span.subscribe(sent);
    fine.set({high: 0.5});
    expect([fine.min, fine.max, values(sent.mock.calls[0]![0])]).toEqual([0, 1, [0.25, 0.5]]);
    whole.dispose(); fine.dispose();
  });
});

describe('a slider that fills from an origin (DEC-109)', () => {
  it('keeps where its fill starts, inside its range, and says so to its presenter', () => {
    const pan = new NumberValue({control: 'slider', min: -1, max: 1, float: true, origin: 0});
    expect(pan.capabilities.get(MODULE_CONTROL)!.snapshot()).toEqual({value: 0, min: -1, max: 1, float: true, origin: 0});
    expect(pan.exportOptions()).toMatchObject({origin: 0});
    expect(new NumberValue({control: 'slider', min: 0, max: 10, origin: 99}).origin).toBe(10);
    const plain = new NumberValue({control: 'slider'});
    expect(['origin' in (plain.snapshot() as object), 'origin' in plain.exportOptions()]).toEqual([false, false]);
    expect(() => new NumberValue({origin: 'middle' as never})).toThrow('origin is a number');
    pan.dispose(); plain.dispose();
  });
});
