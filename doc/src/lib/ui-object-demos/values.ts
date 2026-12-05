import {
  mountButton, mountDial, mountList, mountMatrix, mountMenu, mountMessage, mountMultislider, mountNumber,
  mountPresetGrid, mountRangeSlider, mountSlider, mountTabs, mountText, mountToggle,
  type ButtonHandle, type ControlHandle,
} from '@webmusic/ui/controls';
import {uiObjectFamily} from '../../../shared/ui-presenter-catalog';
import {createDemoStore, objectCards, type UiObjectDemoHandle} from './types';

/**
 * Every value object over one store, with its defaults: the button and the
 * message box flash the toggle's state on, and every value the objects set is
 * read back from the store, the way a component's objects share one owner.
 */
export function mountValuesFamily(host: HTMLElement): UiObjectDemoHandle {
  const store = createDemoStore({
    on: false, number: 64, text: 'Arabesque No. 1', slider: 64, low: 36, high: 84, dial: 0.5, index: 1,
    values: [0.2, 0.6, 0.4, 0.9, 0.3, 0.7, 0.5, 0.1] as readonly number[],
    cells: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] as readonly number[],
    stored: [1, 3] as readonly number[], current: 1,
  });
  const {subscribe} = store;
  const {grid, body} = objectCards(host, uiObjectFamily('values'));
  const button: ButtonHandle = mountButton(body('button'), {snapshot: () => ({}), press: () => store.set({on: !store.get().on})});
  const handles: ControlHandle[] = [
    button,
    mountToggle(body('toggle'), {snapshot: () => ({on: store.get().on}), setOn: (on) => store.set({on}), subscribe}),
    mountNumber(body('number'), {snapshot: () => ({value: store.get().number, min: 0, max: 127}), setValue: (number) => store.set({number}), subscribe}),
    mountText(body('text'), {snapshot: () => ({value: store.get().text, placeholder: 'Title'}), setValue: (text) => store.set({text}), subscribe}),
    mountSlider(body('slider'), {snapshot: () => ({value: store.get().slider, min: 0, max: 127}), setValue: (slider) => store.set({slider}), subscribe}),
    mountRangeSlider(body('range'), {snapshot: () => ({low: store.get().low, high: store.get().high, min: 0, max: 127}), setSpan: (low, high) => store.set({low, high}), subscribe}),
    mountDial(body('dial'), {snapshot: () => ({value: store.get().dial, min: 0, max: 1, float: true}), setValue: (dial) => store.set({dial}), subscribe}),
    mountMessage(body('message'), {snapshot: () => ({text: store.get().dial.toFixed(2)}), press: () => button.flash(), subscribe}),
    // The choice card covers the menu's own card, as it would a component's window.
    mountMenu(body('menu'), {snapshot: () => ({items: ['sine', 'square', 'sawtooth', 'triangle'], index: store.get().index}), select: (index) => store.set({index}), subscribe}, {cardHost: body('menu')}),
    mountTabs(body('tabs'), {snapshot: () => ({items: ['1', '2', '3', '4'], index: store.get().index}), select: (index) => store.set({index}), subscribe}),
    // The menu, the tabs and the list are three views of one choice, so they move together.
    mountList(body('list'), {snapshot: () => ({items: ['sine', 'square', 'sawtooth', 'triangle'], index: store.get().index}), select: (index) => store.set({index}), subscribe}),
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
