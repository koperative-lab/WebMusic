// @vitest-environment jsdom
// The depths of several sources on several parameters as one grid in a
// component (DEC-106): a control kind of its own, and a drag in an empty cell
// that makes one more modulation of the project.
import {afterEach, describe, expect, it} from 'vitest';
import {ModuleAudioEnvironment, ModulationMatrix, parseModuleProject, type Message, type ModuleControl} from '@webmusic/kernel/module';
import {CONTROL_KINDS, controlKindOf, controlSize} from '../src/component';
import {controlStyleContract, mountComponent, mountModuleControl, type ComponentHandle} from '../src/component/element';
import {FakeAudioContext} from '../../../test-support/web-audio';

const handles: ComponentHandle[] = [];
afterEach(() => { for (const handle of handles.splice(0)) handle.destroy(); document.body.replaceChildren(); });

const box = (element: Element, width = 48, height = 32) => {
  element.getBoundingClientRect = () => ({left: 0, top: 0, right: width, bottom: height, width, height, x: 0, y: 0, toJSON: () => ({})}) as DOMRect;
};
const pointer = (target: Element, type: string, x: number, y: number) => {
  const event = new MouseEvent(type, {clientX: x, clientY: y, button: 0, bubbles: true, cancelable: true});
  Object.defineProperty(event, 'pointerId', {value: 1});
  target.dispatchEvent(event);
};
const drag = (cell: Element, by: number) => { pointer(cell, 'pointerdown', 10, 10); pointer(cell, 'pointermove', 10 + by, 10); pointer(cell, 'pointerup', 10 + by, 10); };
const numbers = (message: Message) => message.atoms.map(atom => atom.value as number);
const LABELS = ['Slow to frequency', 'Slow to Q', 'Fast to frequency', 'Fast to Q'];

describe('the modulation matrix as a control kind (DEC-106)', () => {
  it('is a kind of its own, sized by its rows and columns, with its presenter\'s parts', () => {
    expect(CONTROL_KINDS).toContain('modmatrix');
    expect(controlKindOf({plugin: {id: ModulationMatrix.type}, config: {}})).toBe('modmatrix');
    // A cell for each source on each parameter, with the names over and before them.
    expect([controlSize('modmatrix'), controlSize('modmatrix', {sources: ['a', 'b'], targets: [{}, {}, {}, {}, {}]})]).toEqual([{width: 104, height: 48}, {width: 296, height: 80}]);
    expect(controlStyleContract('modmatrix')!.parts.map(part => part.name)).toEqual(['modmatrix-root', 'modmatrix-column', 'modmatrix-row', 'modmatrix-cell', 'modmatrix-fill', 'modmatrix-value']);
  });

  it('draws each depth as its part of what its column can be set to, reads it out in its unit, and writes it back in that unit', () => {
    const host = document.body.appendChild(document.createElement('div'));
    const sent: Message[] = [], listeners = new Set<() => void>();
    let state: Record<string, unknown> = {
      rows: [{label: 'LFO 1', module: 'lfo1', disabled: false}, {label: 'LFO 2', module: 'lfo2', disabled: true}],
      columns: [{label: 'Cutoff', module: 'synth', parameter: 'cutoff', unit: 'hertz', span: 4000, disabled: false}, {label: 'Pos', module: 'synth', parameter: 'pos', unit: '', span: 0.5, disabled: false}],
      depths: [[1000, -0.5], [0, 0]], disabled: false};
    const control: ModuleControl = {kind: 'modmatrix', snapshot: () => state as never, subscribe: listener => { listeners.add(listener); return () => { listeners.delete(listener); }; },
      interact: message => { sent.push(message); }};
    const view = mountModuleControl(host, 'modmatrix', {label: 'Modulation'});
    const root = host.querySelector<HTMLElement>('[part~="modmatrix-root"]')!;
    // With no module yet there is nothing to draw, and it says it is disabled.
    expect([root.getAttribute('aria-label'), root.dataset.fill, root.dataset.disabled, host.querySelectorAll('[part~="modmatrix-cell"]').length]).toEqual(['Modulation', 'true', 'true', 0]);
    view.refresh(control);
    const cells = [...host.querySelectorAll<HTMLElement>('[part~="modmatrix-cell"]')], fills = [...host.querySelectorAll<HTMLElement>('[part~="modmatrix-fill"]')];
    expect([...host.querySelectorAll('[part~="modmatrix-row"]')].map(node => node.textContent)).toEqual(['LFO 1', 'LFO 2']);
    expect([...host.querySelectorAll('[part~="modmatrix-column"]')].map(node => node.textContent)).toEqual(['Cutoff', 'Pos']);
    expect(fills.map(fill => [fill.dataset.side, fill.style.width])).toEqual([['above', '12.5%'], ['below', '50%'], ['above', '0%'], ['above', '0%']]);
    expect(cells.map(cell => [cell.getAttribute('aria-valuetext'), cell.getAttribute('aria-disabled')])).toEqual([['1000 hertz', 'false'], ['-0.5', 'false'], ['0 hertz', 'true'], ['0', 'true']]);
    // Forty-eight pixels of travel are half the span: two thousand hertz more.
    for (const cell of cells) box(cell);
    drag(cells[0]!, 48);
    expect([sent[0]!.selector, numbers(sent[0]!)]).toEqual(['list', [0, 0, 3000]]);
    cells[1]!.dispatchEvent(new MouseEvent('dblclick', {bubbles: true}));
    expect(numbers(sent[1]!)).toEqual([1, 0, 0]);
    // A row whose source is not there takes nothing.
    drag(cells[2]!, 48);
    expect(sent).toHaveLength(2);
    state = {...state, depths: [[3000, 0], [0, 0]]};
    for (const listener of [...listeners]) listener();
    expect(fills[0]!.style.width).toBe('37.5%');
    view.destroy();
    expect(host.querySelector('[part~="modmatrix-root"]')).toBeNull();
  });
});

describe('a modulation matrix in a mounted component (DEC-106)', () => {
  const project = () => parseModuleProject({schema: 'webmusic.module-project', version: 1, id: 'arabesque-matrix', contexts: [{id: 'root'}],
    modules: [
      {id: 'filter', contextId: 'root', plugin: {id: 'webmusic.effect', version: '1.0.0'}, config: {type: 'filter', options: {frequency: 1200, Q: 2}}},
      {id: 'slow', contextId: 'root', plugin: {id: 'webmusic.lfo', version: '1.0.0'}, config: {frequency: 0.5, run: 'free'}},
      {id: 'fast', contextId: 'root', plugin: {id: 'webmusic.lfo', version: '1.0.0'}, config: {frequency: 6, run: 'free'}},
      {id: 'grid', contextId: 'root', label: 'modmatrix', plugin: {id: ModulationMatrix.type, version: '1.0.0'},
        config: {sources: [{module: 'slow', label: 'Slow'}, {module: 'fast', label: 'Fast'}], targets: [{module: 'filter', parameter: 'frequency', span: 2000}, {module: 'filter', parameter: 'Q'}]}},
    ],
    modulations: [{id: 'm1', source: {moduleId: 'slow', port: 'output'}, target: {moduleId: 'filter', param: 'frequency'}, depth: 500}],
    layout: {modules: [], presentation: [{moduleId: 'grid', x: 0, y: 0}]}});

  it('shows the modulations the project has, and a drag in an empty cell makes one more that the project keeps', async () => {
    const host = document.body.appendChild(document.createElement('div'));
    const errors: unknown[] = [];
    const handle = mountComponent(host, project(), {audio: new ModuleAudioEnvironment({context: new FakeAudioContext() as unknown as BaseAudioContext}), onError: error => errors.push(error)});
    handles.push(handle);
    await handle.ready;
    expect(errors).toEqual([]);
    expect(handle.runtime.snapshot().unresolved).toEqual([]);
    // Two sources on two parameters: 56 + 2 × 48 wide, 16 + 2 × 32 high.
    expect([...host.querySelectorAll<HTMLElement>('.wmc__item')].map(item => [item.style.width, item.style.height])).toEqual([['152px', '80px']]);
    const cells = [...host.querySelectorAll<HTMLElement>('[part~="modmatrix-cell"]')], fills = [...host.querySelectorAll<HTMLElement>('[part~="modmatrix-fill"]')];
    expect(cells.map(cell => cell.getAttribute('aria-label'))).toEqual(LABELS);
    expect(fills.map(fill => fill.style.width)).toEqual(['12.5%', '0%', '0%', '0%']);
    for (const cell of cells) box(cell);
    // The fast one onto the cutoff, turned over: a quarter of the span below zero.
    drag(cells[2]!, -24);
    const modulations = () => handle.runtime.exportProject().modulations.map(record => [record.id, record.source.moduleId, record.target.param, record.depth]);
    expect(modulations()).toEqual([['m1', 'slow', 'frequency', 500], ['m2', 'fast', 'frequency', -500]]);
    expect([fills[2]!.dataset.side, fills[2]!.style.width]).toEqual(['below', '12.5%']);
    const frequency = handle.runtime.getModule('filter')!.params!.get('frequency')!;
    expect(frequency.modulations.map(mapping => [mapping.id, mapping.depth])).toEqual([['m1', 500], ['m2', -500]]);
    // The cell that was there is set where it is: nothing more is connected.
    drag(cells[0]!, 48);
    expect(modulations()).toEqual([['m1', 'slow', 'frequency', 1500], ['m2', 'fast', 'frequency', -500]]);
    expect(errors).toEqual([]);
  });
});
