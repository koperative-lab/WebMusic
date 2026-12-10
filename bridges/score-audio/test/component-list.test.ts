// @vitest-environment jsdom
// A choice shown as a list of rows in a component (DEC-114): a control kind of
// its own, sized by its items, mounted with the UI Kit list over the module.
import {afterEach, describe, expect, it} from 'vitest';
import type {Message, ModuleControl} from '@webmusic/kernel/module';
import {CONTROL_KINDS} from '../src/component';
import {controlStyleContract, mountModuleControl} from '../src/component/element';

afterEach(() => { document.body.replaceChildren(); });

describe('the list as a control kind (DEC-114)', () => {
  it('is a kind of its own with the list\'s parts', () => {
    expect(CONTROL_KINDS).toContain('list');
    // A row's number, label, detail and mark are parts of their own (DEC-118).
    expect(controlStyleContract('list')!.parts.map(part => part.name)).toEqual(['list-root', 'list-cell', 'list-number', 'list-label', 'list-detail', 'list-mark', 'list-mark-square']);
  });

  it('shows the module\'s items as rows, the current one selected, and sends the index a row is chosen by', () => {
    const host = document.body.appendChild(document.createElement('div'));
    const sent: Message[] = [], listeners = new Set<() => void>();
    let state: Record<string, unknown> = {items: ['intro', 'theme', 'coda'], index: 1};
    const control: ModuleControl = {kind: 'list', snapshot: () => state as never, subscribe: listener => { listeners.add(listener); return () => { listeners.delete(listener); }; },
      interact: message => { sent.push(message); }};
    const view = mountModuleControl(host, 'list', {label: 'Section'});
    const root = host.querySelector<HTMLElement>('[part~="list-root"]')!;
    expect([root.getAttribute('role'), root.getAttribute('aria-label'), root.dataset.fill]).toEqual(['listbox', 'Section', 'true']);
    view.refresh(control);
    const rows = () => [...host.querySelectorAll<HTMLButtonElement>('[part~="list-cell"]')];
    expect(rows().map(row => [row.textContent, row.getAttribute('aria-selected')])).toEqual([['intro', 'false'], ['theme', 'true'], ['coda', 'false']]);
    rows()[2]!.click();
    expect([sent[0]!.selector, sent[0]!.atoms.map(atom => atom.value)]).toEqual(['int', [2]]);
    state = {items: ['intro', 'theme', 'coda'], index: 2};
    for (const listener of listeners) listener();
    expect(rows()[2]!.getAttribute('aria-selected')).toBe('true');
    view.destroy();
    expect(host.querySelector('[part~="list-root"]')).toBeNull();
  });
});
