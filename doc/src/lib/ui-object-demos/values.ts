import {
  mountButton, mountDial, mountList, mountMatrix, mountMenu, mountMessage, mountMultislider, mountNumber,
  mountPresetGrid, mountRangeSlider, mountSlider, mountTabs, mountText, mountToggle,
  type ControlHandle,
} from '@webmusic/ui/controls';
import {uiObjectFamily} from '../../../shared/ui-presenter-catalog';
import {createDemoStore, objectCards, type UiObjectDemoHandle} from './types';

/**
 * Every value object with its defaults, each with a value of its own in one
 * caller-owned store: working one changes no other. The button and the
 * message box flash when pressed and set nothing.
 */
export function mountValuesFamily(host: HTMLElement): UiObjectDemoHandle {
  const store = createDemoStore({
    on: false, number: 64, text: 'Arabesque No. 1', slider: 64, low: 36, high: 84, dial: 0.5,
    wave: 1, tab: 0, row: 2,
    values: [0.2, 0.6, 0.4, 0.9, 0.3, 0.7, 0.5, 0.1] as readonly number[],
    cells: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] as readonly number[],
    stored: [1, 3] as readonly number[], current: 1,
  });
  const {subscribe} = store;
  const {grid, body} = objectCards(host, uiObjectFamily('values'));
  const press = () => {};
  const handles: ControlHandle[] = [
    mountButton(body('button'), {snapshot: () => ({}), press}),
    mountToggle(body('toggle'), {snapshot: () => ({on: store.get().on}), setOn: (on) => store.set({on}), subscribe}),
    mountNumber(body('number'), {snapshot: () => ({value: store.get().number, min: 0, max: 127}), setValue: (number) => store.set({number}), subscribe}),
    mountText(body('text'), {snapshot: () => ({value: store.get().text, placeholder: 'Title'}), setValue: (text) => store.set({text}), subscribe}),
    mountSlider(body('slider'), {snapshot: () => ({value: store.get().slider, min: 0, max: 127}), setValue: (slider) => store.set({slider}), subscribe}),
    mountRangeSlider(body('range'), {snapshot: () => ({low: store.get().low, high: store.get().high, min: 0, max: 127}), setSpan: (low, high) => store.set({low, high}), subscribe}),
    mountDial(body('dial'), {snapshot: () => ({value: store.get().dial, min: 0, max: 1, float: true}), setValue: (dial) => store.set({dial}), subscribe}),
    mountMessage(body('message'), {snapshot: () => ({text: 'play'}), press}),
    // The choice card covers the menu's own card, as it would a component's window.
    mountMenu(body('menu'), {snapshot: () => ({items: ['sine', 'square', 'sawtooth', 'triangle'], index: store.get().wave}), select: (wave) => store.set({wave}), subscribe}, {cardHost: body('menu')}),
    mountTabs(body('tabs'), {snapshot: () => ({items: ['1', '2', '3', '4'], index: store.get().tab}), select: (tab) => store.set({tab}), subscribe}),
    mountList(body('list'), {snapshot: () => ({items: ['sine', 'square', 'sawtooth', 'triangle'], index: store.get().row}), select: (row) => store.set({row}), subscribe}),
    mountMultislider(body('multislider'), {snapshot: () => ({values: store.get().values, min: 0, max: 1, float: true}), setValues: (values) => store.set({values: [...values]}), subscribe}),
    mountMatrix(body('matrix'), {
      snapshot: () => ({columns: 4, rows: 4, cells: store.get().cells}),
      setCell: (column, row, on) => {
        const cells = [...store.get().cells];
        cells[row * 4 + column] = on ? 1 : 0;
        store.set({cells});
      },
      subscribe,
    }),
    mountPresetGrid(body('preset'), {
      snapshot: () => ({count: 8, stored: store.get().stored, current: store.get().current}),
      recall: (current) => store.set({current}),
      store: (current) => store.set({current, stored: [...new Set([...store.get().stored, current])]}),
      clear: (slot) => store.set({stored: store.get().stored.filter((stored) => stored !== slot)}),
      subscribe,
    }),
  ];
  let destroyed = false;
  return {
    destroy() {
      if (destroyed) return;
      destroyed = true;
      for (const handle of handles) handle.destroy();
      store.clear();
      grid.remove();
    },
  };
}
