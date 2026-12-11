import {
  mountCurve, mountModulationMatrix, mountNodes, mountPad, mountWavetable,
  type ControlHandle, type CurvePointState,
} from '@webmusic/ui/controls';
import {mountEnvelope, type EnvelopeState} from '@webmusic/ui/envelope';
import {mountEq, type EqBandState, type EqResponsePoint} from '@webmusic/ui/eq';
import {uiObjectFamily} from '../../../shared/ui-presenter-catalog';
import {createDemoStore, objectCards, type UiObjectDemoHandle} from './types';

/** A table of two frames for the wavetable: one cycle of a sine, and of a square. */
const TABLE: readonly (readonly number[])[] = [
  Array.from({length: 32}, (_, index) => Math.sin(2 * Math.PI * index / 32)),
  Array.from({length: 32}, (_, index) => index < 16 ? 1 : -1),
];

const clamp = (value: number, low: number, high: number): number => Math.min(high, Math.max(low, value));

/**
 * The caller computes an EQ's response; the object only draws it. A bell per
 * band on a log-frequency axis is enough for the picture to follow a drag.
 */
function eqResponse(bands: readonly EqBandState[]): EqResponsePoint[] {
  const low = 30;
  const ratio = 18000 / low;
  return Array.from({length: 65}, (_, index) => {
    const x = index / 64;
    const frequency = low * ratio ** x;
    const gain = bands.reduce((sum, band) => {
      const distance = Math.log2(frequency / clamp(band.frequency, low, 18000));
      const width = 1.2 / Math.max(0.2, band.q ?? 1);
      return sum + (band.gain ?? 0) * Math.exp(-0.5 * (distance / width) ** 2);
    }, 0);
    return {x, gain: clamp(gain, -18, 18)};
  });
}

/** Every drawn control over one store, with its defaults. */
export function mountDrawnFamily(host: HTMLElement): UiObjectDemoHandle {
  const store = createDemoStore({
    points: [{x: 0, y: 0}, {x: 0.25, y: 1, bend: 0.5}, {x: 1, y: 0}] as readonly CurvePointState[],
    cutoff: 1200, resonance: 0.3,
    cursor: {x: 0.5, y: 0.5},
    position: 0.25,
    depths: [[0.5, -0.25, 0], [0, 0.75, 0]] as readonly (readonly number[])[],
    // Bent as an instrument's envelope often is: a quick rise, then falls that slow as they go.
    envelope: {attack: 0.5, decay: 0.9, sustain: 0.55, release: 2.4, curve: {attack: -0.3, decay: 0.5, release: 0.5}} as EnvelopeState,
    bands: [
      {frequency: 120, gain: 3.5, q: 0.75},
      {frequency: 1200, gain: -2.5, q: 1.1},
      {frequency: 7200, gain: 4, q: 0.9},
    ] as readonly EqBandState[],
  });
  const {subscribe} = store;
  const nodes = [{x: 0.25, y: 0.3, radius: 0.25}, {x: 0.75, y: 0.3, radius: 0.25}, {x: 0.5, y: 0.72, radius: 0.25}];
  const weights = (): number[] => {
    const {cursor} = store.get();
    const raw = nodes.map((node) => Math.max(0, 1 - Math.hypot(cursor.x - node.x, cursor.y - node.y) / node.radius));
    const total = raw.reduce((sum, weight) => sum + weight, 0);
    return raw.map((weight) => total ? weight / total : 0);
  };
  const {grid, body} = objectCards(host, uiObjectFamily('drawn'));
  // A drawing takes its card's whole body.
  const fill = {fill: true};
  const controls: ControlHandle[] = [
    mountCurve(body('curve'), {snapshot: () => ({points: store.get().points}), setPoints: (points) => store.set({points}), subscribe}, fill),
    mountPad(body('pad'), {
      snapshot: () => ({
        x: {value: store.get().cutoff, min: 20, max: 20000, scale: 'logarithmic' as const, label: 'Cutoff', unit: 'Hz'},
        y: {value: store.get().resonance, min: 0, max: 1, label: 'Resonance'},
      }),
      setValue: (cutoff, resonance) => store.set({cutoff, resonance}),
      subscribe,
    }, fill),
    mountNodes(body('nodes'), {snapshot: () => ({nodes, cursor: store.get().cursor, weights: weights()}), setCursor: (x, y) => store.set({cursor: {x, y}}), subscribe}, fill),
    mountWavetable(body('wavetable'), {snapshot: () => ({frames: TABLE, value: store.get().position, min: 0, max: 1}), setValue: (position) => store.set({position}), subscribe}, fill),
    mountModulationMatrix(body('modmatrix'), {
      snapshot: () => ({rows: [{label: 'LFO 1'}, {label: 'LFO 2'}], columns: [{label: 'Cutoff'}, {label: 'Pitch'}, {label: 'Level'}], depths: store.get().depths}),
      setDepth: (column, row, depth) => store.set({
        depths: store.get().depths.map((line, at) => at === row ? line.map((value, index) => index === column ? depth : value) : line),
      }),
      subscribe,
    }, fill),
  ];
  const envelope = mountEnvelope(body('envelope'), {
    snapshot: () => ({envelope: store.get().envelope, ranges: {attackMax: 2, decayMax: 2, releaseMax: 4}}),
    setEnvelope: (next) => store.set({envelope: {...next, ...(next.curve ? {curve: {...next.curve}} : {})}}),
    subscribe,
  }, fill);
  const eq = mountEq(body('eq'), {
    snapshot: () => ({bands: [...store.get().bands], response: eqResponse(store.get().bands), ready: true}),
    setBand: (index, band) => store.set({bands: store.get().bands.map((entry, at) => at === index ? {...entry, ...band} : entry)}),
    // Bands come and go; they stay in order of frequency.
    addBand: (band) => store.set({bands: [...store.get().bands, band].sort((a, b) => a.frequency - b.frequency)}),
    removeBand: (index) => store.set({bands: store.get().bands.filter((_, at) => at !== index)}),
    subscribe,
  }, fill);
  let destroyed = false;
  return {
    destroy() {
      if (destroyed) return;
      destroyed = true;
      for (const control of controls) control.destroy();
      envelope.destroy();
      eq.destroy();
      store.clear();
      grid.remove();
    },
  };
}
