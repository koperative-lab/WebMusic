import {describe, expect, it, vi} from 'vitest';
import {MODULE_CONTROL, ModuleAudioEnvironment, ModuleContext, ModulationDepth, ParamHandle, ParamSurface, ParameterControl, checkModuleConformance, controlValueParameter,
  floatMessage, parseMessage, type ControlSignal, type ModuleHandle} from '../src/module';

class Parameter { value = 0; automationRate: AutomationRate = 'a-rate'; readonly minValue = -3.4e38; readonly maxValue = 3.4e38;
  cancelScheduledValues() {} setValueAtTime(value: number) { this.value = value; } linearRampToValueAtTime() {} exponentialRampToValueAtTime() {} }
class Node { readonly gain = new Parameter(); readonly offset = new Parameter(); readonly edges = new Set<unknown>();
  constructor(readonly context: Context) {} connect(target: unknown) { this.edges.add(target); } disconnect() { this.edges.clear(); } start() {} stop() {} }
class Context { currentTime = 0; state = 'running'; readonly nodes: Node[] = [];
  createGain() { const node = new Node(this); this.nodes.push(node); return node; }
  createConstantSource() { const node = new Node(this); this.nodes.push(node); return node; }
  get native() { return this as unknown as AudioContext; } }
const signal = (context: Context): ControlSignal => ({output: context.createGain() as unknown as AudioNode, rate: 'a-rate', range: {min: -1, max: 1}});

function scope() {
  const audio = new Context();
  const context = new ModuleContext({id: 'root', audio: new ModuleAudioEnvironment({context: audio.native})});
  const cutoff = new ParamHandle({id: 'cutoff', label: 'Cutoff', unit: 'hertz', range: {min: 0, max: 10000}, displayRange: {min: 0, max: 4000}, defaultValue: 1000, modulation: 'audio-rate'});
  const synth: ModuleHandle = {id: 'synth', params: new ParamSurface([cutoff])};
  const lease = context.registry.register(synth);
  return {audio, context, cutoff, lease};
}
const state = (control: ModulationDepth) => control.capabilities.get(MODULE_CONTROL)!.snapshot() as Record<string, unknown>;

describe('a control of how far a modulation carries a parameter (DEC-104)', () => {
  it('meets the module contract', async () => {
    const report = await checkModuleConformance(() => {
      const {context} = scope();
      const module = new ModulationDepth({id: 'd', module: 'synth', parameter: 'cutoff', context});
      return {module, dispose: () => module.dispose()};
    }, {expectedId: 'd'});
    expect(report.failures).toEqual([]);
  });

  it('shows the depth of the modulation it names, writes it, and follows a write made elsewhere', () => {
    const {audio, context, cutoff} = scope();
    const control = new ModulationDepth({module: 'synth', parameter: 'cutoff', modulation: 'sweep', context});
    const sent = vi.fn(), changed = vi.fn();
    control.outputs.value.subscribe(sent);
    control.capabilities.get(MODULE_CONTROL)!.subscribe(changed);
    // Nothing modulates the parameter yet: there is no depth to show.
    expect(state(control)).toMatchObject({disabled: true, value: 0, target: {module: 'synth', parameter: 'cutoff', modulation: 'sweep'}});
    expect([control.value, control.set(200)]).toEqual([undefined, false]);

    // Two signals on the one parameter; the control is the second one's, by its name.
    const other = cutoff.connectModulation(signal(audio), {depth: 50, id: 'wobble'});
    const sweep = cutoff.connectModulation(signal(audio), {depth: 300, id: 'sweep'});
    expect(cutoff.modulations.map(mapping => [mapping.id, mapping.depth])).toEqual([['wobble', 50], ['sweep', 300]]);
    // It runs over the span a control of the parameter shows, both ways: below zero the signal is turned over.
    expect(state(control)).toEqual({value: 300, min: -4000, max: 4000, origin: 0, float: true, label: 'Cutoff depth', unit: 'hertz', scale: 'linear', disabled: false,
      target: {module: 'synth', parameter: 'cutoff', modulation: 'sweep'}});
    expect(changed).toHaveBeenCalled();
    expect(sent).toHaveBeenLastCalledWith(floatMessage(300));

    // A write goes to the mapping, and the parameter's reach follows it.
    sent.mockClear();
    expect(control.set(-800)).toBe(true);
    expect([sweep.depth, other.depth, control.value]).toEqual([-800, 50, -800]);
    expect(cutoff.snapshot.modulationRange).toEqual({min: 150, max: 1850});
    expect(sent).toHaveBeenCalledTimes(1);
    expect(sent).toHaveBeenLastCalledWith(floatMessage(-800));
    // Past the span it stops at its end; `set` writes without sending; a bang sends what it is.
    control.set(99999);
    expect(sweep.depth).toBe(4000);
    sent.mockClear();
    control.inputs.value.receive(parseMessage('set 120'));
    expect([sweep.depth, sent.mock.calls.length]).toEqual([120, 0]);
    control.inputs.value.receive(parseMessage('bang'));
    expect(sent).toHaveBeenLastCalledWith(floatMessage(120));
    control.inputs.value.receive(floatMessage(640));
    expect(sweep.depth).toBe(640);

    // A depth set anywhere else — an editor's field, another control — is shown and sent on.
    sent.mockClear();
    sweep.setDepth(77);
    expect(state(control).value).toBe(77);
    expect(sent).toHaveBeenLastCalledWith(floatMessage(77));
    // The other signal's depth is not this control's.
    sent.mockClear();
    other.setDepth(10);
    expect(sent).not.toHaveBeenCalled();

    // Its modulation gone, it is disabled again; the parameter and the other signal are untouched.
    sweep.release();
    expect(state(control)).toMatchObject({disabled: true});
    expect(cutoff.modulations.map(mapping => mapping.id)).toEqual(['wobble']);
    control.dispose();
    expect(cutoff.snapshot.disposed).toBe(false);
    other.release();
  });

  it('takes the first modulation when it names none, saves only its target, and refuses what is no control', () => {
    const {audio, context, cutoff} = scope();
    const first = cutoff.connectModulation(signal(audio), {depth: 25});
    const control = new ModulationDepth({module: 'synth', parameter: 'cutoff', control: 'slider', context});
    expect([control.kind, control.value]).toEqual(['slider', 25]);
    control.set(60);
    expect(first.depth).toBe(60);
    expect(control.exportOptions()).toEqual({module: 'synth', parameter: 'cutoff', control: 'slider'});
    expect(new ModulationDepth({module: 'synth', parameter: 'cutoff', modulation: 'm1', context}).exportOptions()).toEqual({module: 'synth', parameter: 'cutoff', modulation: 'm1', control: 'dial'});
    // A span of its own, for a parameter whose range is wider than a modulation usefully sweeps.
    const narrow = new ModulationDepth({module: 'synth', parameter: 'cutoff', span: 500, context});
    expect(state(narrow)).toMatchObject({value: 60, min: -500, max: 500});
    narrow.set(900);
    expect(first.depth).toBe(500);
    expect(narrow.exportOptions()).toEqual({module: 'synth', parameter: 'cutoff', span: 500, control: 'dial'});
    narrow.dispose();
    expect(() => new ModulationDepth({span: 0})).toThrow('above zero');
    expect(() => new ModulationDepth({control: 'menu' as never})).toThrow('dial, slider or number');
    expect(() => cutoff.connectModulation(signal(audio), {depth: 1, id: ''})).toThrow('name');
    control.dispose();
    first.release();
  });

  it('is driven by a device mapped onto it, as a control that holds a value is: the depth is no parameter', () => {
    const {audio, context, cutoff} = scope();
    const control = new ModulationDepth({module: 'synth', parameter: 'cutoff', modulation: 'sweep', context});
    // No modulation yet: there is nothing for a device to drive.
    expect(controlValueParameter(control)).toBeUndefined();
    const sweep = cutoff.connectModulation(signal(audio), {depth: 300, id: 'sweep'});
    const sent = vi.fn();
    control.outputs.value.subscribe(sent);
    // A mapping writes over the span the control shows, both ways, and the depth is sent on as when a user turns the dial.
    const mapped = controlValueParameter(control)!;
    expect(mapped.descriptor.range).toEqual({min: -4000, max: 4000});
    mapped.setBaseValue(-1250.5);
    expect([sweep.depth, control.value]).toEqual([-1250.5, -1250.5]);
    expect(sent).toHaveBeenLastCalledWith(floatMessage(-1250.5));
    // A control of the parameter itself holds no value: a device that drives it is a binding of the parameter.
    const dial = new ParameterControl({module: 'synth', parameter: 'cutoff', context});
    expect(controlValueParameter(dial)).toBeUndefined();
    dial.dispose();
    sweep.release();
    expect(controlValueParameter(control)).toBeUndefined();
    control.dispose();
  });
});
