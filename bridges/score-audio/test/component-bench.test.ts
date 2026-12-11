// @vitest-environment jsdom
// A bench (DEC-147, COMP-A6): a host that tries a component feeds its own
// inlets and reads its own outlets — messages, notes and audio — through the
// boundary it lends, with nothing added to the component.
import {afterEach, describe, expect, it} from 'vitest';
import {InletModule, ModuleAudioEnvironment, OutletModule, parseMessage, parseModuleProject} from '@webmusic/kernel/module';
import {createComponentBench, projectChannelKinds, type BenchOutput} from '../src/component';
import {mountComponent, type ComponentHandle} from '../src/component/element';
import {FakeAudioContext} from '../../../test-support/web-audio';
import {moduleRecord} from '../../../test-support/module-text';

const handles: ComponentHandle[] = [];
afterEach(() => { for (const handle of handles.splice(0)) handle.destroy(); document.body.replaceChildren(); });

const edge = (id: string, side: 'in' | 'out', config: Record<string, unknown>) =>
  ({id, contextId: 'root', plugin: {id: side === 'in' ? InletModule.type : OutletModule.type, version: '1.0.0'}, config});

/** A component's own file: a number in doubles and leaves; notes pass through; sound passes through. */
const file = () => parseModuleProject({schema: 'webmusic.module-project', version: 1, id: 'doubler', contexts: [{id: 'root'}],
  modules: [
    edge('count', 'in', {kind: 'message', index: 0, name: 'count'}),
    moduleRecord('double', 'expr $i1 * 2'),
    edge('result', 'out', {kind: 'message', index: 0, name: 'result'}),
    edge('notes-in', 'in', {kind: 'note', index: 1}),
    edge('notes-out', 'out', {kind: 'note', index: 1}),
    edge('sound-in', 'in', {kind: 'audio', index: 2}),
    edge('sound-out', 'out', {kind: 'audio', index: 2}),
  ],
  connections: [
    {id: 'c1', kind: 'message', from: {moduleId: 'count', port: 'output'}, to: {moduleId: 'double', port: 'in0'}},
    {id: 'c2', kind: 'message', from: {moduleId: 'double', port: 'result'}, to: {moduleId: 'result', port: 'input'}},
    {id: 'c3', kind: 'note', from: {moduleId: 'notes-in', port: 'output'}, to: {moduleId: 'notes-out', port: 'input'}},
    {id: 'c4', kind: 'audio', from: {moduleId: 'sound-in', port: 'output'}, to: {moduleId: 'sound-out', port: 'input'}},
  ]});

describe('a bench for a component under trial (DEC-147, COMP-A6)', () => {
  it('feeds the component\'s own inlets and reads its own outlets through the boundary it lends', async () => {
    const context = new FakeAudioContext() as unknown as BaseAudioContext;
    const project = file();
    const bench = createComponentBench({kindOf: projectChannelKinds(project), audio: () => context});
    const host = document.createElement('div');
    document.body.append(host);
    const handle = mountComponent(host, project, {audio: new ModuleAudioEnvironment({context}), boundary: bench.boundary});
    handles.push(handle);
    await handle.ready;

    const heard: BenchOutput[] = [];
    bench.listen(0, output => heard.push(output));
    bench.listen(1, output => heard.push(output));
    expect(bench.send(0, parseMessage('21'))).toBe(true);
    expect(heard.map(output => output.kind === 'message' ? output.message.atoms[0] : undefined)).toEqual([{type: 'int', value: 42}]);
    expect(bench.note(1, {occurrenceId: 'n1', sourceId: 'bench', pitch: {midi: 60}, velocity: 0.8, gate: 'on', axis: 'context', time: 0, epoch: 0})).toBe(true);
    expect(heard.at(-1)).toMatchObject({kind: 'note', note: {pitch: {midi: 60}, gate: 'on'}});

    // The kinds are the component's: a message is not played into a note inlet, and no channel is made where it has none.
    expect(bench.send(1, parseMessage('1'))).toBe(false);
    expect(bench.send(5, parseMessage('1'))).toBe(false);
    expect(bench.audioInput(2)).toBeDefined();
    expect(bench.analyser(2)).toBeDefined();

    bench.dispose();
    bench.dispose();
    expect(bench.send(0, parseMessage('1'))).toBe(false);
  });

  it('keeps a channel while its kind stays, and makes it again when the component changes it', () => {
    const context = new FakeAudioContext() as unknown as BaseAudioContext;
    let kind: 'message' | 'note' = 'message';
    const bench = createComponentBench({kindOf: (side, index) => side === 'inlet' && index === 0 ? kind : undefined, audio: () => context});
    const first = bench.boundary.inlet(0);
    expect(bench.boundary.inlet(0)).toBe(first);
    kind = 'note';
    const second = bench.boundary.inlet(0);
    expect(second).not.toBe(first);
    expect(second?.kind).toBe('note');
    expect(first?.messages?.disposed).toBe(true);
    bench.dispose();
  });
});
