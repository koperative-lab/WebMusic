import {
  mountButton, mountCurve, mountDial, mountMatrix, mountMenu, mountMessage, mountModulationMatrix, mountMultislider, mountNumber, mountPad, mountRangeSlider, mountSlider, mountTabs, mountToggle, mountWavetable,
  type ButtonHandle, type ControlHandle, type ControlOptions, type CurvePointState,
} from '@webmusic/ui/controls';
import type {UiPresenterDemoHandle} from './types';

/** A table of two frames for the wavetable control: one cycle of a sine, and of a square. */
const TABLE: readonly (readonly number[])[] = [
  Array.from({length: 32}, (_, index) => Math.sin(2 * Math.PI * index / 32)),
  Array.from({length: 32}, (_, index) => index < 16 ? 1 : -1),
];

/**
 * This reference page shows the ten controls, the three drawn ones, a slider
 * with two handles, one that fills from zero and the matrix of modulation
 * depths over one caller-owned store, the way a component's objects drive them: the
 * button and message box flash the toggle, and every value the controls set
 * is read back from the store.
 */
export function mountControlsDemo(host: HTMLElement): UiPresenterDemoHandle {
  const initial = () => ({
    on: false, number: 64, slider: 64, dial: 0.5, text: '0.5', index: 1,
    values: [0.2, 0.6, 0.4, 0.9, 0.3, 0.7, 0.5, 0.1], cells: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
    points: [{x: 0, y: 0}, {x: 0.25, y: 1, bend: 0.5}, {x: 1, y: 0}] as CurvePointState[], cutoff: 1200, resonance: 0.3, position: 0.25,
    depths: [[0.5, -0.25, 0], [0, 0.75, 0]], low: 36, high: 84, pan: -0.25,
  });
  let state = initial();
  let options: ControlOptions = {};
  let destroyed = false;
  const listeners = new Set<() => void>();
  const notify = () => { for (const listener of [...listeners]) listener(); };
  const subscribe = (listener: () => void) => { listeners.add(listener); return () => listeners.delete(listener); };
  const set = (patch: Partial<typeof state>) => { state = {...state, ...patch}; notify(); };
  const grid = document.createElement('div');
  grid.style.cssText = 'display:grid;grid-template-columns:repeat(auto-fill,minmax(9rem,1fr));gap:.5rem;align-items:start;position:relative';
  host.append(grid);
  let handles: ControlHandle[] = [];
  const slot = () => { const element = document.createElement('div'); grid.append(element); return element; };
  const mount = () => {
    for (const handle of handles) handle.destroy();
    grid.replaceChildren();
    const button: ButtonHandle = mountButton(slot(), {snapshot: () => ({}), press: () => set({on: !state.on})}, options);
    handles = [
      button,
      mountToggle(slot(), {snapshot: () => ({on: state.on}), setOn: on => set({on}), subscribe}, options),
      mountNumber(slot(), {snapshot: () => ({value: state.number, min: 0, max: 127}), setValue: number => set({number}), subscribe}, options),
      mountSlider(slot(), {snapshot: () => ({value: state.slider, min: 0, max: 127}), setValue: slider => set({slider}), subscribe}, options),
      mountDial(slot(), {snapshot: () => ({value: state.dial, min: 0, max: 1, float: true}), setValue: dial => set({dial, text: dial.toFixed(2)}), subscribe}, options),
      mountMessage(slot(), {snapshot: () => ({text: state.text}), press: () => button.flash(), subscribe}, options),
      mountMenu(slot(), {snapshot: () => ({items: ['sine', 'square', 'sawtooth', 'triangle'], index: state.index}), select: index => set({index}), subscribe},
        {...options, cardHost: grid}),
      mountTabs(slot(), {snapshot: () => ({items: ['1', '2', '3', '4'], index: state.index}), select: index => set({index}), subscribe}, options),
      mountMultislider(slot(), {snapshot: () => ({values: state.values, min: 0, max: 1, float: true}), setValues: values => set({values: [...values]}), subscribe}, options),
      mountMatrix(slot(), {snapshot: () => ({columns: 4, rows: 4, cells: state.cells}), subscribe,
        setCell: (column, row, on) => { const cells = [...state.cells]; cells[row * 4 + column] = on ? 1 : 0; set({cells}); }}, options),
      mountCurve(slot(), {snapshot: () => ({points: state.points}), setPoints: points => set({points}), subscribe}, options),
      mountPad(slot(), {snapshot: () => ({
        x: {value: state.cutoff, min: 20, max: 20000, scale: 'logarithmic' as const, label: 'Cutoff', unit: 'Hz'}, y: {value: state.resonance, min: 0, max: 1, label: 'Resonance'},
      }), setValue: (cutoff, resonance) => set({cutoff, resonance}), subscribe}, options),
      mountWavetable(slot(), {snapshot: () => ({frames: TABLE, value: state.position, min: 0, max: 1}), setValue: position => set({position}), subscribe}, options),
      mountRangeSlider(slot(), {snapshot: () => ({low: state.low, high: state.high, min: 0, max: 127}), setSpan: (low, high) => set({low, high}), subscribe}, options),
      mountSlider(slot(), {snapshot: () => ({value: state.pan, min: -1, max: 1, float: true, origin: 0}), setValue: pan => set({pan}), subscribe}, options),
      mountModulationMatrix(slot(), {snapshot: () => ({rows: [{label: 'LFO 1'}, {label: 'LFO 2'}], columns: [{label: 'Cutoff'}, {label: 'Pitch'}, {label: 'Level'}], depths: state.depths}), subscribe,
        setDepth: (column, row, depth) => set({depths: state.depths.map((line, at) => at === row ? line.map((value, index) => index === column ? depth : value) : line)})}, options),
    ];
  };
  mount();
  return {
    setOption(name, value) {
      if (destroyed) return;
      if (name === 'label') options = {...options, label: typeof value === 'string' && value ? value : undefined};
      else if (name === 'stylesheet') options = {...options, stylesheet: typeof value === 'boolean' ? value : undefined};
      else return;
      mount();
    },
    reset() {
      if (destroyed) return;
      options = {}; state = initial(); mount(); notify();
    },
    snapshot: () => ({on: state.on, number: state.number, slider: state.slider, index: state.index}),
    subscribe,
    destroy() {
      if (destroyed) return;
      destroyed = true;
      for (const handle of handles) handle.destroy();
      grid.remove();
      listeners.clear();
    },
  };
}
