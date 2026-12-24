// @vitest-environment jsdom
import {afterEach, expect, it} from 'vitest';
import {mountParameterDials, type ParameterRackItem} from '../../src/play/element/internal/synth-ui';

afterEach(() => { document.body.replaceChildren(); });

it('tells a screen reader when a section has nothing to set', () => {
  const host = document.body.appendChild(document.createElement('div'));
  let parameters: readonly ParameterRackItem[] = [{id: 'gain', label: 'gain', value: 0.2, min: 0, max: 1}];
  const dials = mountParameterDials(host, {snapshot: () => ({parameters}), setValue() {}}, {emptyLabel: 'No effect parameters available'});
  expect(host.querySelector('[role="status"]')).toBeNull();
  parameters = [];
  dials.update();
  expect(host.querySelector('[role="status"]')?.textContent).toBe('No effect parameters available');
  dials.destroy();
});
