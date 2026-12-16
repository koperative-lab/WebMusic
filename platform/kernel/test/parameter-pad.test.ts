// ParameterPad and ParameterWavetable (DEC-105): controls of the parameters of a
// module beside them, drawn as a point on a surface and as a wave.
import {afterEach, describe, expect, it, vi} from 'vitest';
import {
  CONTROL_VALUE, MODULE_CONTROL, ModuleAudioEnvironment, ModuleContext, PAD_RESPONSES, ParamHandle, ParamSurface, ParameterPad, ParameterWavetable, checkModuleConformance, controlValueParameter, formatMessage,
  parseMessage, wavetableAt, type Message, type ModuleHandle,
} from '../src/module';
import {FakeContext} from './processor-fakes';

const audio = () => new ModuleAudioEnvironment({context: new FakeContext() as unknown as BaseAudioContext});
const disposables: {dispose(): void}[] = [];
afterEach(() => { for (const item of disposables.splice(0)) item.dispose(); });

const filter = () => [
  new ParamHandle({id: 'cutoff', label: 'Cutoff', unit: 'hertz', range: {min: 20, max: 18000}, defaultValue: 1800, scale: 'logarithmic'}),
  new ParamHandle({id: 'reso', label: 'Resonance', unit: 'ratio', range: {min: 0, max: 0.97}, defaultValue: 0.3}),
  new ParamHandle({id: 'type', unit: 'choice', type: 'enum', choices: ['Low', 'Band', 'High'], range: {min: 0, max: 2}, defaultValue: 0}),
  new ParamHandle({id: 'pos', label: 'Position', unit: 'ratio', range: {min: 0, max: 1}, defaultValue: 0.25}),
  new ParamHandle({id: 'table', unit: 'choice', type: 'enum', choices: ['A', 'B'], range: {min: 0, max: 1}, defaultValue: 0}),
];
function scope(handles = filter()) {
  const context = new ModuleContext({id: 'root', audio: audio()});
  const synth: ModuleHandle = {id: 'synth', params: new ParamSurface(handles)};
  const lease = context.registry.register(synth);
  disposables.push({dispose: () => { lease.release(); for (const handle of handles) handle.dispose(); }});
  const value = (name: string) => handles.find(handle => handle.descriptor.id === name)!.snapshot.baseValue;
  const param = (name: string) => handles.find(handle => handle.descriptor.id === name)!;
  return {context, handles, value, param, lease};
}
const lists = (output: {subscribe(listener: (value: Message) => void): unknown}) => { const sent: number[][] = []; output.subscribe(value => sent.push(value.atoms.map(atom => atom.value as number))); return sent; };

describe('ParameterPad (DEC-105)', () => {
  const pad = (context: ModuleContext, options: ConstructorParameters<typeof ParameterPad>[0] = {}) => {
    const control = new ParameterPad({module: 'synth', x: 'cutoff', y: 'reso', context, ...options});
    disposables.push(control);
    return control;
  };

  it('shows two parameters of a module beside it, each with its own range, unit, scale and label', () => {
    const {context} = scope();
    const control = pad(context);
    expect([ParameterPad.type, control.kind, control.ofParameter, PAD_RESPONSES]).toEqual(['webmusic.parameter-pad', 'pad', true, ['lowpass', 'bandpass', 'highpass', 'notch']]);
    expect(control.value).toEqual({x: 1800, y: 0.3});
    expect(control.snapshot()).toEqual({
      x: {value: 1800, min: 20, max: 18000, unit: 'hertz', scale: 'logarithmic', label: 'Cutoff'},
      y: {value: 0.3, min: 0, max: 0.97, unit: 'ratio', scale: 'linear', label: 'Resonance'},
      disabled: false, target: {module: 'synth', x: 'cutoff', y: 'reso'},
    });
    expect(control.exportOptions()).toEqual({module: 'synth', x: 'cutoff', y: 'reso'});
    // It holds no value of its own, so nothing is mapped onto it: its parameters are the targets.
    expect(controlValueParameter(control)).toBeUndefined();
    void CONTROL_VALUE;
  });

  it('says when it is pressed and let go, once each, and saves nothing of it (DEC-188)', () => {
    const {context} = scope();
    const control = pad(context), sent: string[] = [], pairs = lists(control.outputs.value);
    control.outputs.press.subscribe(value => sent.push(formatMessage(value)));
    for (const text of ['press 1', 'press 1', '500 0.4', 'press 0', 'press 0']) control.inputs.value.receive(parseMessage(text));
    expect([sent, control.pressed, pairs.length]).toEqual([['1', '0'], false, 1]);
    expect(control.exportOptions()).toEqual({module: 'synth', x: 'cutoff', y: 'reso'});
  });

  it('writes both as one, sends the pair once, and shows a write made anywhere else', () => {
    const {context, value, param} = scope();
    const control = pad(context), sent = lists(control.outputs.value);
    let changes = 0;
    control.capabilities.get(MODULE_CONTROL)!.subscribe(() => { changes++; });
    control.inputs.value.receive(parseMessage('400 0.5'));
    expect([value('cutoff'), value('reso'), sent]).toEqual([400, 0.5, [[400, 0.5]]]);
    // One direction by its name; out of range is moved in; set is silent.
    control.inputs.value.receive(parseMessage('y 5'));
    control.inputs.value.receive(parseMessage('set x 1000'));
    expect([value('cutoff'), value('reso'), sent.length]).toEqual([1000, 0.97, 2]);
    control.inputs.value.receive(parseMessage('bang'));
    expect(sent[2]).toEqual([1000, 0.97]);
    // A dial of the same parameter, a preset, a cord: shown and sent on.
    const before = changes;
    param('cutoff').setBaseValue(250);
    expect([(control.snapshot() as {x: {value: number}}).x.value, sent.at(-1), changes > before]).toEqual([250, [250, 0.97], true]);
    expect(control.set({x: Number.NaN})).toBe(false);
  });

  it('says which filter response it shows: the one it is given, or the one a third parameter chooses', () => {
    const {context, param} = scope();
    const fixed = pad(context, {response: 'highpass'});
    expect([(fixed.snapshot() as {response?: string}).response, fixed.exportOptions()]).toEqual(['highpass', {module: 'synth', x: 'cutoff', y: 'reso', response: 'highpass'}]);
    const chosen = pad(context, {type: 'type'});
    expect([chosen.shown, (chosen.snapshot() as {target: unknown}).target]).toEqual(['lowpass', {module: 'synth', x: 'cutoff', y: 'reso', type: 'type'}]);
    let changes = 0;
    chosen.capabilities.get(MODULE_CONTROL)!.subscribe(() => { changes++; });
    param('type').setBaseValue(2);
    expect([chosen.shown, changes]).toEqual(['highpass', 1]);
    expect(pad(context, {type: 'type', responses: ['notch', 'lowpass']}).shown).toBe('lowpass');
    expect(chosen.exportOptions()).toEqual({module: 'synth', x: 'cutoff', y: 'reso', type: 'type', responses: ['lowpass', 'bandpass', 'highpass']});
    expect(() => pad(context, {response: 'peak' as never})).toThrow('response is one of');
    expect(() => pad(context, {responses: []})).toThrow('responses are a list');
  });

  it('is disabled while a parameter is not there, and binds when it comes', () => {
    const {context} = scope();
    const control = pad(context, {y: 'missing'});
    expect(control.snapshot()).toMatchObject({disabled: true, x: {value: 0, min: 0, max: 1}});
    expect([control.value, control.set({x: 500}), control.live()]).toEqual([undefined, false, undefined]);
    const later = new ParamHandle({id: 'q', unit: 'ratio', range: {min: 0, max: 1}, defaultValue: 0.5});
    const other = pad(context, {module: 'late', x: 'q', y: 'q'});
    expect((other.snapshot() as {disabled: boolean}).disabled).toBe(true);
    const lease = context.registry.register({id: 'late', params: new ParamSurface([later])});
    disposables.push({dispose: () => { lease.release(); later.dispose(); }});
    expect(other.value).toEqual({x: 0.5, y: 0.5});
  });

  it('passes module conformance', async () => {
    const report = await checkModuleConformance(() => {
      const context = new ModuleContext({id: 'root', audio: audio()});
      const module = new ParameterPad({id: 'm', module: 'synth', x: 'a', y: 'b', context});
      return {module, dispose: () => module.dispose()};
    }, {expectedId: 'm'});
    expect(report.failures).toEqual([]);
  });
});

describe('ParameterWavetable (DEC-105)', () => {
  const SINE = [0, 1, 0, -1], SQUARE = [1, 1, -1, -1], SAW = [-1, -0.5, 0.5, 1];
  const wave = (context: ModuleContext, options: ConstructorParameters<typeof ParameterWavetable>[0] = {}) => {
    const control = new ParameterWavetable({module: 'synth', parameter: 'pos', context, ...options});
    disposables.push(control);
    return control;
  };

  it('mixes the two frames beside a position', () => {
    expect(wavetableAt([SINE, SQUARE], 0)).toEqual(SINE);
    expect(wavetableAt([SINE, SQUARE], 1)).toEqual(SQUARE);
    expect(wavetableAt([SINE, SQUARE], 0.5)).toEqual([0.5, 1, -0.5, -1]);
    expect(wavetableAt([SINE, SQUARE, SAW], 0.75)).toEqual([0, 0.25, -0.25, 0]);
    expect([wavetableAt([SINE], 0.4), wavetableAt([], 0.4), wavetableAt([SINE, SQUARE], 9)]).toEqual([SINE, [], SQUARE]);
  });

  it('takes another table as a message, in place of one or after the last, and keeps it (DEC-109)', () => {
    const {context} = scope();
    const control = wave(context, {frames: [SINE, SQUARE]});
    const changed = vi.fn();
    control.capabilities.get(MODULE_CONTROL)!.subscribe(changed);
    // A table, how many frames, then the samples of each frame one after another.
    control.inputs.value.receive(parseMessage('frames 0 2 -1 -0.5 0.5 1 1 1 -1 -1'));
    expect([control.tables, changed.mock.calls.length > 0]).toEqual([[[SAW, SQUARE]], true]);
    expect(control.exportOptions()).toMatchObject({frames: [SAW, SQUARE]});
    // One more table after the last makes it a control of several.
    control.setTable(1, [SINE]);
    expect([control.tables.length, control.exportOptions()]).toEqual([2, {module: 'synth', parameter: 'pos', tables: [[SAW, SQUARE], [SINE]]}]);
    // What is no table changes nothing.
    const faults: unknown[] = [];
    const strict = new ParameterWavetable({module: 'synth', parameter: 'pos', context, frames: [SINE], onError: error => faults.push(error)});
    disposables.push(strict);
    strict.inputs.value.receive(parseMessage('frames 0 2 1 0 1'));
    strict.inputs.value.receive(parseMessage('frames 3 1 0 1'));
    strict.inputs.value.receive(parseMessage('frames 0 1 0'));
    expect([strict.tables, faults.length]).toEqual([[[SINE]], 3]);
  });

  it('shows the position of a module beside it over the table it was given, and sets it', () => {
    const {context, value, param} = scope();
    const control = wave(context, {frames: [SINE, SQUARE]});
    expect([ParameterWavetable.type, control.kind, control.ofParameter]).toEqual(['webmusic.parameter-wavetable', 'wavetable', true]);
    expect(control.snapshot()).toEqual({value: 0.25, min: 0, max: 1, scale: 'linear', label: 'Position', frames: [SINE, SQUARE], table: 0, disabled: false, target: {module: 'synth', parameter: 'pos'}});
    const sent = lists(control.outputs.value);
    control.inputs.value.receive(parseMessage('0.75'));
    control.inputs.value.receive(parseMessage('set 2'));
    expect([value('pos'), sent]).toEqual([1, [[0.75]]]);
    param('pos').setBaseValue(0.1);
    expect(sent.at(-1)).toEqual([0.1]);
    expect(control.exportOptions()).toEqual({module: 'synth', parameter: 'pos', frames: [SINE, SQUARE]});
    expect(control.live()).toBeUndefined();
  });

  it('shows the table a second parameter chooses', () => {
    const {context, param} = scope();
    const control = wave(context, {table: 'table', tables: [[SINE, SQUARE], [SAW]]});
    expect([control.shown, (control.snapshot() as {frames: number[][]}).frames]).toEqual([0, [SINE, SQUARE]]);
    let changes = 0;
    control.capabilities.get(MODULE_CONTROL)!.subscribe(() => { changes++; });
    param('table').setBaseValue(1);
    expect([control.shown, (control.snapshot() as {frames: number[][]; table: number}).frames, changes]).toEqual([1, [SAW], 1]);
    expect(control.exportOptions()).toEqual({module: 'synth', parameter: 'pos', table: 'table', tables: [[SINE, SQUARE], [SAW]]});
  });

  it('shows a flat line with no table, keeps samples inside −1…1 and refuses a table that is none', () => {
    const {context} = scope();
    expect((wave(context).snapshot() as {frames: number[][]}).frames).toEqual([[0, 0]]);
    expect(wave(context).exportOptions()).toEqual({module: 'synth', parameter: 'pos'});
    expect((wave(context, {frames: [[3, -3]]}).snapshot() as {frames: number[][]}).frames).toEqual([[1, -1]]);
    expect(() => wave(context, {frames: []})).toThrow('1 to 64 frames');
    expect(() => wave(context, {frames: [[0, 1], [0, 1, 0]]})).toThrow('of one length');
    expect(() => wave(context, {frames: [[0]]})).toThrow('2 to 512 numbers');
    expect(() => wave(context, {tables: []})).toThrow('1 to 16 tables');
    expect(wave(context, {parameter: 'missing', frames: [SINE]}).snapshot()).toMatchObject({disabled: true, frames: [SINE]});
  });

  it('passes module conformance', async () => {
    const report = await checkModuleConformance(() => {
      const context = new ModuleContext({id: 'root', audio: audio()});
      const module = new ParameterWavetable({id: 'm', module: 'synth', parameter: 'pos', context});
      return {module, dispose: () => module.dispose()};
    }, {expectedId: 'm'});
    expect(report.failures).toEqual([]);
  });
});
