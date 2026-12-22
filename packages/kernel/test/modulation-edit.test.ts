import {describe, expect, it, vi} from 'vitest';
import {MODULE_CONTROL, ModuleAudioEnvironment, ModuleContext, ModulationEdit, ParamHandle, ParamSurface, ParameterControl, checkModuleConformance, floatMessage, intMessage,
  modulationEditOf, parseMessage, type ControlSignal, type ModuleHandle} from '../src/module';

class Parameter { value = 0; automationRate: AutomationRate = 'a-rate'; readonly minValue = -3.4e38; readonly maxValue = 3.4e38;
  cancelScheduledValues() {} setValueAtTime(value: number) { this.value = value; } linearRampToValueAtTime() {} exponentialRampToValueAtTime() {} }
class Node { readonly gain = new Parameter(); readonly offset = new Parameter(); readonly edges = new Set<unknown>();
  constructor(readonly context: Context) {} connect(target: unknown) { this.edges.add(target); } disconnect() { this.edges.clear(); } start() {} stop() {} }
class Context { currentTime = 0; state = 'running';
  createGain() { return new Node(this); }
  createConstantSource() { return new Node(this); }
  get native() { return this as unknown as AudioContext; } }
const signal = (context: Context): ControlSignal => ({output: context.createGain() as unknown as AudioNode, rate: 'a-rate', range: {min: -1, max: 1}});

function scope() {
  const audio = new Context();
  const context = new ModuleContext({id: 'root', audio: new ModuleAudioEnvironment({context: audio.native})});
  const cutoff = new ParamHandle({id: 'cutoff', label: 'Cutoff', unit: 'hertz', range: {min: 0, max: 4000}, defaultValue: 1000, modulation: 'audio-rate'});
  const level = new ParamHandle({id: 'level', unit: 'ratio', range: {min: 0, max: 1}, defaultValue: 0.5, modulation: 'audio-rate'});
  const synth: ModuleHandle = {id: 'synth', params: new ParamSurface([cutoff, level])};
  context.registry.register(synth);
  return {audio, context, cutoff, level};
}
const shown = (module: ModulationEdit | ParameterControl) => module.capabilities.get(MODULE_CONTROL)!.snapshot() as Record<string, unknown>;

describe('setting a modulation\'s depth on the control of what it moves (DEC-104)', () => {
  it('meets the module contract', async () => {
    const report = await checkModuleConformance(() => {
      const {context} = scope();
      const module = new ModulationEdit({id: 'e', source: 'lfo', context});
      return {module, dispose: () => module.dispose()};
    }, {expectedId: 'e'});
    expect(report.failures).toEqual([]);
  });

  it('is a switch that chooses one source in its context at a time, and takes its choice back', () => {
    const {context} = scope();
    const lfo = new ModulationEdit({source: 'lfo', context}), env = new ModulationEdit({source: 'env', context});
    const sent = vi.fn();
    lfo.outputs.value.subscribe(sent);
    const state = modulationEditOf(context)!;
    expect([lfo.kind, shown(lfo), state.source]).toEqual(['toggle', {on: false, source: 'lfo', disabled: false}, undefined]);
    lfo.inputs.value.receive(intMessage(1));
    expect([lfo.on, env.on, state.source]).toEqual([true, false, 'lfo']);
    expect(sent).toHaveBeenLastCalledWith(intMessage(1));
    // The other switch takes the choice, and this one goes off.
    env.set(true);
    expect([lfo.on, env.on, state.source]).toEqual([false, true, 'env']);
    expect(sent).toHaveBeenLastCalledWith(intMessage(0));
    // A switch that is off lets go of nothing; a bang flips it.
    lfo.set(false);
    expect(state.source).toBe('env');
    lfo.inputs.value.receive(parseMessage('bang'));
    expect(state.source).toBe('lfo');
    // It saves its source and not that it is on; disposed while on, it lets go.
    expect(lfo.exportOptions()).toEqual({source: 'lfo'});
    lfo.dispose();
    expect(state.source).toBeUndefined();
    // Without a source it is disabled and chooses nothing.
    const none = new ModulationEdit({context});
    expect([shown(none).disabled, none.set(true), state.source]).toEqual([true, false, undefined]);
    for (const module of [env, none]) module.dispose();
  });

  it('turns a control of a parameter the chosen source modulates into a control of that modulation\'s depth', () => {
    const {audio, context, cutoff} = scope();
    const dial = new ParameterControl({module: 'synth', parameter: 'cutoff', context}), other = new ParameterControl({module: 'synth', parameter: 'level', context});
    const changed = vi.fn(), sent = vi.fn();
    dial.capabilities.get(MODULE_CONTROL)!.subscribe(changed);
    dial.outputs.value.subscribe(sent);
    const sweep = cutoff.connectModulation(signal(audio), {depth: 500, id: 'm1', source: 'lfo'});
    const wobble = cutoff.connectModulation(signal(audio), {depth: 100, id: 'm2', source: 'env'});
    // No source chosen: the control shows the reach of everything on it and sets its value.
    expect(shown(dial).modulation).toEqual({min: 400, max: 1600});
    expect([dial.editedModulation, dial.setDepth(900)]).toEqual([undefined, false]);
    const edit = new ModulationEdit({source: 'lfo', context});
    changed.mockClear();
    edit.set(true);
    // The source's own modulation of this parameter is the one being set, and the control says so.
    expect(changed).toHaveBeenCalled();
    expect(dial.editedModulation).toBe(sweep);
    expect(shown(dial).modulation).toEqual({min: 400, max: 1600, depth: 500, editing: true});
    // A parameter the source does not modulate is a control of its value as before.
    expect([other.editedModulation, shown(other).modulation]).toEqual([undefined, undefined]);
    // `depth` writes the modulation and leaves the value; nothing is sent, since the value did not change.
    sent.mockClear();
    dial.inputs.value.receive(parseMessage('depth 1200.'));
    expect([sweep.depth, wobble.depth, cutoff.snapshot.baseValue]).toEqual([1200, 100, 1000]);
    expect(shown(dial).modulation).toEqual({min: 0, max: 2300, depth: 1200, editing: true});
    expect(sent).not.toHaveBeenCalled();
    // Turned over it reaches as far, and is still told as a change; past the control's span it stops at its end.
    changed.mockClear();
    expect(dial.setDepth(-1200)).toBe(true);
    expect(changed).toHaveBeenCalled();
    expect((shown(dial).modulation as {depth: number}).depth).toBe(-1200);
    dial.setDepth(99999);
    expect(sweep.depth).toBe(4000);
    // Brought to nothing it is still being set, and the control still says so.
    wobble.release();
    dial.setDepth(0);
    expect(shown(dial).modulation).toEqual({min: 1000, max: 1000, depth: 0, editing: true});
    // A number still sets the value while a source is chosen.
    dial.inputs.value.receive(floatMessage(2000));
    expect([cutoff.snapshot.baseValue, sweep.depth]).toEqual([2000, 0]);
    // Let go, the control is a control of its value alone again.
    edit.set(false);
    expect([dial.editedModulation, shown(dial).modulation]).toEqual([undefined, undefined]);
    for (const module of [dial, other, edit]) module.dispose();
    sweep.release();
  });
});
