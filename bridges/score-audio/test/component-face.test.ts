// @vitest-environment jsdom
// A component's face (DEC-147): what a graph-authored component publishes,
// read the same from its own file and from the same component placed as a
// box; and what an app chooses between two components (DEC-141), held by
// project data alone so a mounted page does what the editor did.
import {afterEach, describe, expect, it} from 'vitest';
import {InletModule, ModuleAudioEnvironment, NestedComponent, OutletModule, PublishedParameter, parseMessage, parseModuleProject,
  type Message} from '@webmusic/kernel/module';
import {componentPorts, findComponentManifest, projectManifest} from '../src/component';
import {mountComponent, type ComponentHandle} from '../src/component/element';
import {FakeAudioContext} from '../../../test-support/web-audio';
import {moduleRecord} from '../../../test-support/module-text';

const handles: ComponentHandle[] = [];
afterEach(() => { for (const handle of handles.splice(0)) handle.destroy(); document.body.replaceChildren(); });
const environment = () => new ModuleAudioEnvironment({context: new FakeAudioContext() as unknown as BaseAudioContext});

const edge = (id: string, side: 'in' | 'out', config: Record<string, unknown>, contextId = 'root') =>
  ({id, contextId, plugin: {id: side === 'in' ? InletModule.type : OutletModule.type, version: '1.0.0'}, config});

/** A judging component's file: a reset in, a result out, and a published score. */
const judgeFile = () => parseModuleProject({schema: 'webmusic.module-project', version: 1, id: 'judge', contexts: [{id: 'root'}],
  modules: [
    edge('reset', 'in', {kind: 'message', index: 0, name: 'reset', description: 'Start counting again', words: ['reset']}),
    edge('expected', 'in', {kind: 'note', index: 1, name: 'expected'}),
    edge('result', 'out', {kind: 'message', index: 0, name: 'result', words: ['hit <lane> <ms>', 'miss <lane>']}),
    {id: 'score', contextId: 'root', plugin: {id: PublishedParameter.type, version: '1.0.0'}, config: {name: 'score', min: 0, max: 1000, type: 'integer'}},
  ]});

describe('a component\'s face, by name (DEC-147, COMP-A2, COMP-A3)', () => {
  it('reads the same names from the component\'s file and from the component placed as a box', () => {
    const face = projectManifest(judgeFile());
    expect(face.ports).toEqual([
      {id: 'in0', family: 'message', direction: 'input', name: 'reset', description: 'Start counting again', words: ['reset']},
      {id: 'in1', family: 'note', direction: 'input', name: 'expected'},
      {id: 'out0', family: 'message', direction: 'output', name: 'result', words: ['hit <lane> <ms>', 'miss <lane>']},
    ]);
    expect(face.parameters.map(parameter => parameter.name)).toEqual(['score']);
    // Placed, the shell lists the same channels, as a host keeps them in step with the edge modules inside.
    const placed = {plugin: {id: NestedComponent.type}, config: {
      inlets: [{kind: 'message', name: 'reset', description: 'Start counting again', words: ['reset']}, {kind: 'note', name: 'expected'}],
      outlets: [{kind: 'message', name: 'result', words: ['hit <lane> <ms>', 'miss <lane>']}],
    }};
    expect(componentPorts(placed)).toEqual(face.ports);
  });

  it('keeps every port ID when a channel is renamed or given no name, and leaves out a channel that does not read', () => {
    const ids = (inlets: unknown[]) => componentPorts({plugin: {id: NestedComponent.type}, config: {inlets, outlets: ['message']}})!.map(port => `${port.id}:${port.name ?? '-'}`);
    expect(ids([{kind: 'message', name: 'reset'}, 'audio'])).toEqual(['in0:reset', 'in1:-', 'out0:-']);
    expect(ids([{kind: 'message', name: 'restart'}, 'audio'])).toEqual(['in0:restart', 'in1:-', 'out0:-']);
    expect(ids(['message', {kind: 'audio', name: 'input'}])).toEqual(['in0:-', 'in1:input', 'out0:-']);
    expect(ids([{kind: 'message', name: '!'}, 'audio'])).toEqual(['in1:-', 'out0:-']);
  });

  it('lists a moved channel where its order puts it, with the port it had, from the box and from the file (CE-3)', () => {
    const ids = (inlets: unknown[]) => componentPorts({plugin: {id: NestedComponent.type}, config: {inlets, outlets: ['message']}})!.map(port => `${port.id}:${port.name ?? '-'}`);
    expect(ids([{kind: 'message', name: 'reset', order: 1}, {kind: 'note', name: 'played', order: 0}])).toEqual(['in1:played', 'in0:reset', 'out0:-']);
    const file = parseModuleProject({schema: 'webmusic.module-project', version: 1, id: 'f', contexts: [{id: 'root'}], modules: [
      {id: 'a', contextId: 'root', plugin: {id: InletModule.type, version: '1.0.0'}, config: {index: 0, kind: 'message', name: 'reset', order: 1}},
      {id: 'b', contextId: 'root', plugin: {id: InletModule.type, version: '1.0.0'}, config: {index: 1, kind: 'note', name: 'played', order: 0}},
    ], connections: []});
    expect(projectManifest(file).ports.map(port => `${port.id}:${port.name}`)).toEqual(['in1:played', 'in0:reset']);
    // However far down its side a channel is listed, the inputs still come before the outputs.
    const far = parseModuleProject({schema: 'webmusic.module-project', version: 1, id: 'f', contexts: [{id: 'root'}], modules: [
      {id: 'a', contextId: 'root', plugin: {id: InletModule.type, version: '1.0.0'}, config: {index: 0, kind: 'message', name: 'reset', order: 1023}},
      {id: 'b', contextId: 'root', plugin: {id: InletModule.type, version: '1.0.0'}, config: {index: 1, kind: 'note', name: 'played', order: 0}},
      {id: 'c', contextId: 'root', plugin: {id: OutletModule.type, version: '1.0.0'}, config: {index: 0, kind: 'message', name: 'result'}},
    ], connections: []});
    expect(projectManifest(far).ports.map(port => `${port.id}:${port.name}`)).toEqual(['in1:played', 'in0:reset', 'out0:result']);
  });
});

describe('a player gives out its score\'s notes (DEC-143)', () => {
  it('lists a scored note outlet beside its sound and its source', () => {
    const player = findComponentManifest('player')!;
    expect(componentPorts({plugin: {id: player.plugin}, config: {}})!.map(port => `${port.direction} ${port.family} ${port.id}`)).toContain('output note scored');
  });
});

describe('what an app chooses between two components (DEC-141, APPS-A1)', () => {
  it('drives another component\'s inlet and a value from one component\'s event with no cord drawn by hand, and saves both', async () => {
    const shell = (id: string, inlets: unknown[], outlets: unknown[], parameters?: unknown[]) =>
      ({id, contextId: 'root', plugin: {id: NestedComponent.type, version: '1.0.0'}, config: {inlets, outlets, ...(parameters ? {parameters} : {})}});
    const input = parseModuleProject({schema: 'webmusic.module-project', version: 1, id: 'app',
      contexts: [{id: 'root'}, {id: 'a-in', parentId: 'root', ownerModuleId: 'counter'}, {id: 'b-in', parentId: 'root', ownerModuleId: 'board'}],
      modules: [
        // The counter: what arrives at `count` doubles and leaves as `result`.
        shell('counter', [{kind: 'message', name: 'count'}], [{kind: 'message', name: 'result'}]),
        edge('a-in', 'in', {kind: 'message', index: 0, name: 'count'}, 'a-in'),
        moduleRecord('a-double', 'expr $i1 * 2', undefined, {}, 'a-in'),
        edge('a-out', 'out', {kind: 'message', index: 0, name: 'result'}, 'a-in'),
        // The board: what arrives at `show` is printed, and it publishes a `score`.
        shell('board', [{kind: 'message', name: 'show'}], [], [{name: 'score', min: 0, max: 100}]),
        edge('b-in', 'in', {kind: 'message', index: 0, name: 'show'}, 'b-in'),
        moduleRecord('b-print', 'print board', undefined, {}, 'b-in'),
      ],
      connections: [
        {id: 'c1', kind: 'message', from: {moduleId: 'a-in', port: 'output'}, to: {moduleId: 'a-double', port: 'in0'}},
        {id: 'c2', kind: 'message', from: {moduleId: 'a-double', port: 'result'}, to: {moduleId: 'a-out', port: 'input'}},
        {id: 'c3', kind: 'message', from: {moduleId: 'b-in', port: 'output'}, to: {moduleId: 'b-print', port: 'value'}},
        // The app's two choices: when the counter sends a result, the board shows it, and its score follows it.
        {id: 'when', kind: 'message', from: {moduleId: 'counter', port: 'out0'}, to: {moduleId: 'board', port: 'in0'}},
      ],
      bindings: [{id: 'follows', source: {kind: 'message', moduleId: 'counter', port: 'out0'}, target: {moduleId: 'board', param: 'score'}}],
    });
    const host = document.createElement('div');
    document.body.append(host);
    const handle = mountComponent(host, input, {audio: environment()});
    handles.push(handle);
    await handle.ready;
    expect(handle.runtime.snapshot().unresolved).toEqual([]);
    // What reaches the board's `show`, seen from inside it.
    const shown: string[] = [];
    (handle.runtime.getModule('b-in')!.ports!().find(port => port.id === 'output') as unknown as {subscribe(listener: (value: Message) => void): () => void})
      .subscribe(value => shown.push(`${value.selector} ${value.atoms.map(atom => String(atom.value)).join(' ')}`));
    const count = handle.runtime.getModule('counter')!.ports!().find(port => port.id === 'in0') as unknown as {receive(value: Message): void};
    count.receive(parseMessage('21'));
    expect(shown).toEqual(['int 42']);
    expect(handle.runtime.getModule('board')!.params!.get('score')!.snapshot.baseValue).toBe(42);
    const saved = await handle.save();
    expect(saved.connections.map(connection => connection.id)).toContain('when');
    expect(saved.bindings?.map(binding => binding.id)).toEqual(['follows']);
    expect(saved.modules.find(module => module.id === 'counter')!.config.outlets).toEqual([{kind: 'message', name: 'result'}]);
  });
});
