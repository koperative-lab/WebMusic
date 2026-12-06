import {describe, expect, it, vi} from 'vitest';
import {FakeAudioContext} from '../../../test-support/web-audio';
import {InsertChain, compressorEffect, gainEffect} from '../src/effect';
import {ParamHandle, ParamSurface, formatPanelValue, panelParameterOf, parameterGroupsOf, watchParameterGroups, type ModuleHandle, type ParamDescriptor, type ParamSnapshot} from '../src/module';

const LEVEL: ParamDescriptor = {id: 'level', label: 'Level', unit: 'gain', range: {min: 0, max: 2}, displayRange: {min: 0, max: 1}, defaultValue: 0.5, step: 0.01};
const WAVE: ParamDescriptor = {id: 'wave', unit: 'native', range: {min: 0, max: 3}, defaultValue: 0, type: 'enum', choices: ['sine', 'triangle', 'sawtooth', 'square']};
const HIT: ParamDescriptor = {id: 'hit', unit: 'native', range: {min: 0, max: 1}, defaultValue: 0, type: 'trigger'};

/** A module with its own parameters and an insert chain of a gain and a compressor. */
function track() {
  const context = new FakeAudioContext();
  const inserts = new InsertChain(context.native);
  inserts.setSlot({id: 'a', recipe: gainEffect(1.5)});
  inserts.setSlot({id: 'b', recipe: compressorEffect()});
  const module: ModuleHandle & {label?: string} = {id: 'track', params: new ParamSurface([new ParamHandle(LEVEL), new ParamHandle(HIT)]), inserts};
  return {module, inserts};
}

describe('the groups and dials a panel shows (DEC-152)', () => {
  it('groups a module\'s own parameters first, then each insert in chain order, leaving triggers out', () => {
    const {module, inserts} = track();
    const groups = parameterGroupsOf(module);
    expect(groups.map((group) => [group.label, group.handles.map((handle) => handle.descriptor.id)])).toEqual([
      ['Track', ['level']],
      ['Gain', ['gain']],
      ['Compressor', ['threshold', 'knee', 'ratio', 'attack', 'release']],
    ]);
    expect(groups.map((group) => group.key)).toEqual(['track', ...inserts.instances.map((instance) => instance.id)]);
    expect(parameterGroupsOf({...module, label: 'Bass'}, 'Effect')[0]!.label).toBe('Bass');
    expect(parameterGroupsOf(undefined)).toEqual([]);
    inserts.dispose();
  });

  it('tells a watcher to regroup when the chain changes and to repaint when a value moves, and releases once', () => {
    const {module, inserts} = track();
    const changed = vi.fn();
    const release = watchParameterGroups(module, changed);
    module.params!.handles[0]!.setBaseValue(0.75);
    expect(changed).toHaveBeenLastCalledWith(false);
    inserts.removeSlot('b');
    expect(changed).toHaveBeenLastCalledWith(true);
    release();
    release();
    changed.mockClear();
    module.params!.handles[0]!.setBaseValue(0.25);
    expect(changed).not.toHaveBeenCalled();
    inserts.dispose();
  });

  it('reads a parameter as its control shows it: the sweep widened to hold the value, no native unit, choices and modulation', () => {
    expect(panelParameterOf(new ParamHandle(LEVEL, {baseValue: 1.5}))).toEqual({
      id: 'level', label: 'Level', value: 1.5, min: 0, max: 1.5, step: 0.01, unit: 'gain', disabled: false,
    });
    expect(panelParameterOf(new ParamHandle(WAVE))).toEqual({
      id: 'wave', label: 'wave', value: 0, min: 0, max: 3, options: ['sine', 'triangle', 'sawtooth', 'square'], disabled: false,
    });
    const disposed = new ParamHandle(LEVEL);
    disposed.dispose();
    expect(panelParameterOf(disposed).disabled).toBe(true);
    const snapshot: ParamSnapshot = {...new ParamHandle(LEVEL).snapshot, modulationRange: {min: 0.2, max: 0.8}};
    expect(panelParameterOf({descriptor: LEVEL, snapshot} as unknown as ParamHandle).modulationRange).toEqual({min: 0.2, max: 0.8});
  });

  it('formats a value as both families\' panels speak it: a choice\'s name, fixed places and the unit a reader needs', () => {
    expect(formatPanelValue({unit: 's', step: 0.001, min: 0, max: 1}, 0.003)).toBe('0.003 s');
    expect(formatPanelValue({unit: 'linear-gain', step: 0.01, min: 0, max: 1}, 0.3)).toBe('0.30');
    expect(formatPanelValue({unit: 'dB', step: 0.1, min: -60, max: 0}, -24)).toBe('-24.0 dB');
    expect(formatPanelValue({unit: 'Hz', step: 1, min: 20, max: 12000}, 1000)).toBe('1000 Hz');
    expect(formatPanelValue({unit: 'dB', step: 0.1, min: -24, max: 24}, -0.01)).toBe('0.0 dB');
    expect(formatPanelValue({options: ['sine', 'square'], min: 0, max: 1}, 0.9)).toBe('square');
  });
});

