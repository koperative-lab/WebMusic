// A timed message to a parameter's control: what it asks of the parameter
// waits for its time, as at the parameter's own inlet, while what the control
// sends for it goes ahead and carries that time, as every timed message does.
import {afterEach, describe, expect, it, vi} from 'vitest';
import {
  ManualMessageClock, MessageOutputPort, ModuleAudioEnvironment, ModuleContext, ModulationDepth, ModulationMatrix, ParamHandle, ParamSurface,
  ParameterBindings, ParameterControl, ParameterEnvelope, ParameterPad, ParameterWavetable, PresetModule, PublishedParameter,
  floatMessage, formatMessage, parseMessage, type ControlSignal, type Message, type ParamType,
} from '../src/module';
import {NumberValue} from '../src/message';

class Parameter { value = 0; automationRate: AutomationRate = 'a-rate'; readonly minValue = -3.4e38; readonly maxValue = 3.4e38;
  cancelScheduledValues() {} setValueAtTime(value: number) { this.value = value; } }
class Node { readonly gain = new Parameter(); readonly offset = new Parameter();
  constructor(readonly context: Context) {} connect() {} disconnect() {} start() {} stop() {} }
class Context { currentTime = 0; state = 'running'; createGain() { return new Node(this); } createConstantSource() { return new Node(this); } }

const disposables: {dispose(): void}[] = [];
afterEach(() => { for (const item of disposables.splice(0)) item.dispose(); });

function scope() {
  const audio = new Context(), clock = new ManualMessageClock();
  const context = new ModuleContext({id: 'root', audio: new ModuleAudioEnvironment({context: audio as unknown as AudioContext})});
  const param = (id: string, type?: ParamType, max = 100) => new ParamHandle({id, unit: 'value', range: {min: 0, max}, defaultValue: type === 'trigger' ? 0 : 10, ...(type ? {type} : {modulation: 'audio-rate' as const})});
  const params = new ParamSurface([param('a'), param('b'), param('c'), param('d'), param('count', 'integer'), param('fire', 'trigger', 1)]);
  context.registry.register({id: 'voice', params});
  const value = (id: string) => params.get(id)!.snapshot.baseValue;
  const signal: ControlSignal = {output: audio.createGain() as unknown as AudioNode, rate: 'a-rate', range: {min: -1, max: 1}};
  const heard = (output: MessageOutputPort) => { const all: string[] = []; output.subscribe(sent => all.push(`${formatMessage(sent)}${sent.time === undefined ? '' : ` @${sent.time}`}`)); return all; };
  const keep = <T extends {dispose(): void; activate(): void}>(module: T): T => { disposables.push(module); module.activate(); return module; };
  return {context, clock, params, value, signal, heard, keep, base: {context, clock}};
}
const at = (text: string, time: number): Message => ({...parseMessage(text), time});

describe('a timed message to a control of parameters', () => {
  it('sets a published parameter and its targets at its time, and sends the value ahead', () => {
    const {base, clock, value, heard, keep} = scope();
    const module = keep(new PublishedParameter({name: 'p', max: 100, value: 10, targets: [{module: 'voice', parameter: 'a'}], ...base}));
    const sent = heard(module.outputs.value);
    module.inputs.value.receive(floatMessage(40, 1));
    module.inputs.value.receive(floatMessage(60, 2));
    expect([module.value, value('a'), sent]).toEqual([10, 10, ['40. @1', '60. @2']]);
    clock.advance(1);
    expect([module.value, value('a')]).toEqual([40, 40]);
    // Turned by hand meanwhile: that counts until the next value is due.
    module.set(5);
    expect(value('a')).toBe(5);
    clock.advance(2);
    expect([module.value, value('a'), sent]).toEqual([60, 60, ['40. @1', '60. @2', '5.']]);
    // A time that has come is now; `set` sends nothing; the value it has already is no change.
    module.inputs.value.receive(floatMessage(70, 2));
    module.inputs.value.receive(at('set 80', 3));
    module.inputs.value.receive(floatMessage(80, 4));
    expect(module.value).toBe(70);
    clock.advance(3);
    expect([value('a'), sent.slice(3)]).toEqual([80, ['70. @2']]);
  });

  it('does what waits for no module that is gone, and for one without a clock at once', () => {
    const {base, clock, value, keep} = scope();
    const gone = keep(new PublishedParameter({name: 'p', max: 100, value: 10, targets: [{module: 'voice', parameter: 'a'}], ...base}));
    gone.set(50, {time: 1});
    gone.dispose();
    clock.advance(1);
    expect(value('a')).toBe(10);
    const alone = keep(new PublishedParameter({name: 'p', max: 100}));
    alone.set(50, {time: 9});
    expect(alone.value).toBe(50);
  });

  it('waits on the audio clock, which a hidden page\'s timers do not hold back', () => {
    vi.useFakeTimers();
    try {
      const {context, value, keep} = scope(), audio = context.audio.prepare() as unknown as Context;
      const module = keep(new PublishedParameter({name: 'p', max: 100, value: 10, targets: [{module: 'voice', parameter: 'a'}], context}));
      const pass = (ms: number) => { audio.currentTime += ms / 1000; vi.advanceTimersByTime(ms); };
      module.set(40, {time: 0.05});
      pass(45);
      expect(value('a')).toBe(10);
      pass(10);
      expect(value('a')).toBe(40);
      module.set(60, {time: 0.1});
      module.dispose();
      pass(100);
      expect(value('a')).toBe(40);
    } finally { vi.useRealTimers(); }
  });

  it('turns a dial, a counter and a trigger at its time', () => {
    const {base, clock, params, value, heard, keep} = scope();
    const dial = keep(new ParameterControl({module: 'voice', parameter: 'a', ...base})), sent = heard(dial.outputs.value);
    dial.inputs.value.receive(floatMessage(400, 1));
    expect([value('a'), sent]).toEqual([10, ['100. @1']]);
    clock.advance(1);
    expect([value('a'), sent.length]).toEqual([100, 1]);
    const count = keep(new ParameterControl({id: 'count', module: 'voice', parameter: 'count', ...base})), counted = heard(count.outputs.value);
    count.inputs.value.receive(floatMessage(3.6, 2));
    clock.advance(2);
    expect([value('count'), counted]).toEqual([4, ['4. @2']]);
    const fire = keep(new ParameterControl({id: 'fire', module: 'voice', parameter: 'fire', control: 'button', ...base})), fired = heard(fire.outputs.value);
    const seen: number[] = [];
    params.get('fire')!.subscribe(snapshot => seen.push(snapshot.baseValue));
    fire.inputs.value.receive(at('bang', 3));
    fire.inputs.value.receive(at('bang', 4));
    expect([seen, fired]).toEqual([[], ['1. @3', '0. @3', '1. @4', '0. @4']]);
    clock.advance(3);
    expect(seen).toEqual([1, 0]);
    clock.advance(4);
    expect([seen, fired.length]).toEqual([[1, 0, 1, 0], 4]);
  });

  it('moves a pad, an envelope and a wavetable at its time, each sending once and whole', () => {
    const {base, clock, value, heard, keep} = scope();
    const pad = keep(new ParameterPad({module: 'voice', x: 'a', y: 'b', ...base})), pairs = heard(pad.outputs.value);
    pad.inputs.value.receive(at('x 20', 1));
    pad.inputs.value.receive(at('y 30', 2));
    expect([value('a'), value('b'), pairs]).toEqual([10, 10, ['20. 10. @1', '20. 30. @2']]);
    clock.advance(1);
    expect([value('a'), value('b')]).toEqual([20, 10]);
    clock.advance(2);
    expect([value('a'), value('b'), pairs.length]).toEqual([20, 30, 2]);
    const envelope = keep(new ParameterEnvelope({module: 'voice', attack: 'a', decay: 'b', sustain: 'c', release: 'd', ...base})), shapes = heard(envelope.outputs.value);
    envelope.inputs.value.receive(at('1 2 3 4', 3));
    expect([value('d'), shapes]).toEqual([10, ['1. 2. 3. 4. @3']]);
    clock.advance(3);
    expect([['a', 'b', 'c', 'd'].map(value), shapes.length]).toEqual([[1, 2, 3, 4], 1]);
    const table = keep(new ParameterWavetable({module: 'voice', parameter: 'a', ...base})), places = heard(table.outputs.value);
    table.inputs.value.receive(floatMessage(50, 4));
    expect([value('a'), places]).toEqual([1, ['50. @4']]);
    clock.advance(4);
    expect([value('a'), places.length]).toEqual([50, 1]);
  });

  it('sets the depth of a modulation at its time', () => {
    const {base, clock, params, signal, heard, keep} = scope();
    const mapping = params.get('a')!.connectModulation(signal, {depth: 5, id: 'm', source: 'lfo'});
    base.context.registry.register({id: 'lfo'});
    const depth = keep(new ModulationDepth({module: 'voice', parameter: 'a', ...base})), depths = heard(depth.outputs.value);
    depth.inputs.value.receive(floatMessage(20, 1));
    expect([mapping.depth, depths]).toEqual([5, ['20. @1']]);
    clock.advance(1);
    expect([mapping.depth, depths.length]).toEqual([20, 1]);
    const matrix = keep(new ModulationMatrix({sources: ['lfo'], targets: [{module: 'voice', parameter: 'a'}], ...base})), cells = heard(matrix.outputs.cell);
    cells.length = 0;
    matrix.inputs.cell.receive(at('0 0 30', 2));
    expect([mapping.depth, cells]).toEqual([20, ['0 0 30. @2']]);
    clock.advance(2);
    expect([mapping.depth, cells.length]).toEqual([30, 1]);
  });

  it('recalls a preset at its time: the parameters then, the values of controls ahead', () => {
    const {base, clock, value, heard, keep} = scope();
    const number = keep(new NumberValue({value: 1, ...base}));
    base.context.registry.register(number);
    const preset = keep(new PresetModule({slots: {1: {'voice.a': 20, 'number#value': 7}, 2: {'voice.a': 40, 'number#value': 9}}, ...base}));
    const numbers = heard(number.outputs.value), slots = heard(preset.outputs.slot);
    preset.inputs.control.receive(at('1', 1));
    preset.inputs.control.receive(at('interp 1 2 0.5', 2));
    expect([value('a'), numbers, slots]).toEqual([10, ['7 @1', '8 @2'], ['1 @1']]);
    clock.advance(1);
    expect(value('a')).toBe(20);
    clock.advance(2);
    expect(value('a')).toBe(30);
  });

  it('applies a binding of a message output at its time', () => {
    const {clock, params, value} = scope();
    const port = new MessageOutputPort({id: 'value'});
    const waiting: (() => void)[] = [];
    const bindings = new ParameterBindings({
      parameter: endpoint => params.get(endpoint.param), output: () => port,
      later: (time, action) => { const cancel = clock.schedule(time, action); waiting.push(cancel); return cancel; },
    }, [{id: 'm', source: {kind: 'message', moduleId: 'dial', port: 'value'}, target: {moduleId: 'voice', param: 'a'}}]);
    port.send(floatMessage(40, 1));
    port.send(floatMessage(60, 2));
    expect([value('a'), waiting.length]).toEqual([10, 2]);
    clock.advance(1);
    expect(value('a')).toBe(40);
    // Bindings given anew keep what waits; none is applied after they are disposed of.
    bindings.set([...bindings.bindings]);
    clock.advance(2);
    expect(value('a')).toBe(60);
    port.send(floatMessage(80, 3));
    bindings.dispose();
    clock.advance(3);
    expect(value('a')).toBe(60);
  });
});
