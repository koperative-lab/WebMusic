// One rendering per style contract (DEC-101): each presenter mounted in the
// states that between them show every part it has. The contract tests hold a
// contract to what these render; a presenter that gains a node gains it here.

import {vi} from 'vitest';
import {mountButton, mountCanvasStage, mountChipStrip, mountCurve, mountDial, mountDocumentField, mountEnvelope, mountEq, mountFlowLane, mountFretboard, mountKeyboard, mountCanvas, mountHistory, mountLevel, mountList, mountMappingOverlay, mountMatrix, mountMenu, mountMessage, mountModulationMatrix, mountMultislider, mountNameplate, mountNodes, mountNumber, mountPad, mountPlot, mountPresetGrid, mountRangeSlider, mountSlider, mountSpectroscope, mountStaff, mountStage, mountStatus, mountStatusOver, mountSteps, mountTabs, mountText, mountTimeline, mountToggle, mountTrace, mountWavetable, mountWheel} from '../src';
import {createFader, faderStyle} from '../src/fader';
import {createKnob, knobStyle} from '../src/knob';
import {createLayeredSkin} from '../src/skin';
import {mountTooltips, tooltipStyle} from '../src/tooltip';

/** What a contract is held to: the nodes it renders and the stylesheets that paint them. */
export interface Rendered { readonly roots: readonly Element[]; readonly css: string; destroy(): void }

const hosts: HTMLElement[] = [];
/** A host in the document, removed by {@link clearRenders}. */
export const renderHost = (): HTMLElement => {
  const element = document.createElement('div');
  document.body.append(element);
  hosts.push(element);
  return element;
};
/** Remove every host a rendering made, and the stylesheets it left in the head. */
export const clearRenders = (): void => {
  for (const element of hosts.splice(0)) element.remove();
  for (const style of document.head.querySelectorAll('style[data-webmusic-ui]')) style.remove();
};

/** A 2D context that accepts every call: jsdom has no canvas. */
export const stubCanvas = (): void => {
  const context = new Proxy({}, {
    get: (_target, key) => key === 'canvas' ? document.createElement('canvas')
      : key === 'measureText' ? () => ({width: 10})
        : key === 'createLinearGradient' ? () => ({addColorStop: () => {}})
          : () => {},
    set: () => true,
  });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context as never);
};

type Mount = (host: HTMLElement) => {destroy(): void};
const noop = (): void => {};

/** Several mounts as one rendering: the roots are what each host holds, the stylesheet what each installed. */
function render(...mounts: Mount[]): Rendered {
  const made = mounts.map((mount) => { const host = renderHost(); return {host, handle: mount(host)}; });
  const roots = made.flatMap(({host}) => [...host.children].filter((child) => child.localName !== 'style'));
  const sheets = [...made.flatMap(({host}) => [...host.querySelectorAll('style')]), ...document.head.querySelectorAll('style[data-webmusic-ui]')];
  const css = [...new Set(sheets.map((style) => style.textContent ?? ''))].join('\n');
  return {roots, css, destroy: () => { for (const {handle} of made) handle.destroy(); }};
}

const range = {snapshot: () => ({value: 40, min: 0, max: 127}), setValue: noop};
const choice = {snapshot: () => ({items: ['sine', 'saw', 'square'], index: 1}), select: noop};
const BANDS = [
  {id: 'a', start: 0, end: 4, track: 0, primary: 'Am7', secondary: 'vi', trailing: '7', glyph: '•', tone: 9, role: 'root' as const, severity: 'warning' as const,
    readout: {primary: 'Am7', secondary: 'A C E G', fields: [{id: 'f', label: 'Function', value: 'Tonic'}]}, points: [{at: 0, y: .2}, {at: 4, y: .8}]},
  {id: 'b', start: 4, end: 8, track: 1, primary: 'Dm', tone: 2},
];

const ROLES = ['root', 'third', 'fifth', 'seventh', 'extension', 'bass', 'other', 'ghost'] as const;

/** A skin with one layer of each kind, for the renderings and tests that need one. */
export const SKIN = {
  width: 64, height: 64,
  layers: [
    {kind: 'image', name: 'plate', asset: 'plate'},
    {kind: 'strip', name: 'film', asset: 'strip', frames: 5},
    {kind: 'fill', name: 'level', color: 'teal', direction: 'up', x: 4, y: 4, width: 8, height: 56},
    {kind: 'rotate', name: 'cap', asset: 'cap', from: -135, to: 135, x: 16, y: 16, width: 32, height: 32},
    {kind: 'slide', name: 'thumb', path: 'M0 0h8v4h-8z', from: [28, 56], to: [28, 4], fill: 'white'},
    {kind: 'arc', name: 'ring', radius: 28, from: -135, to: 135, stroke: 'teal', strokeWidth: 3},
    {kind: 'shape', name: 'lamp', path: 'M0 0h4v4h-4z', x: 56, y: 4, show: 'on', fill: 'red'},
    {kind: 'text', name: 'value', x: 0, y: 52, width: 64, height: 12},
  ],
} as const;

/** One rendering per contract, in the states that show every part it has. */
export const RENDER: Readonly<Record<string, () => Rendered>> = {
  knob: () => ({...render((host) => { const knob = createKnob(document, {label: 'Level', value: .4}); host.append(knob.element); return knob; }), css: knobStyle}),
  fader: () => ({...render(
    (host) => { const fader = createFader(document, {label: 'Level', value: .4}); host.append(fader.element); return fader; },
    (host) => { const fader = createFader(document, {label: 'Level', value: .4, orientation: 'horizontal'}); host.append(fader.element); return fader; },
  ), css: faderStyle}),
  button: () => render((host) => mountButton(host, {snapshot: () => ({}), press: noop}, {glyph: 'download', text: 'WAV'})),
  toggle: () => render((host) => mountToggle(host, {snapshot: () => ({on: true}), setOn: noop}, {glyph: 'cross', text: 'M'})),
  number: () => render((host) => mountNumber(host, {snapshot: () => ({value: 3}), setValue: noop})),
  slider: () => render((host) => mountSlider(host, range, {orientation: 'vertical'})),
  dial: () => render((host) => mountDial(host, range, {caption: 'Cutoff'})),
  message: () => render((host) => mountMessage(host, {snapshot: () => ({text: 'bang'}), press: noop})),
  menu: () => {
    const cardHost = renderHost();
    const rendered = render((host) => {
      const handle = mountMenu(host, choice, {cardHost});
      handle.element.querySelector('button')!.click();
      return handle;
    }, (host) => {
      const handle = mountMenu(host, choice, {cardHost, glyphs: ['note-half', 'note-quarter', 'note-eighth']});
      handle.element.querySelector('button')!.click();
      return handle;
    });
    return {...rendered, roots: [...rendered.roots, ...cardHost.children]};
  },
  tabs: () => render((host) => mountTabs(host, choice)),
  text: () => render(
    (host) => mountText(host, {snapshot: () => ({value: 'Arabesque No. 1', placeholder: 'Title'}), setValue: () => undefined}),
    (host) => mountText(host, {snapshot: () => ({value: '', disabled: true}), setValue: () => undefined}),
  ),
  steps: () => render(
    (host) => mountSteps(host, {read: () => ({count: 4, current: 1, accents: [0]})}, {animate: false}),
  ),
  level: () => render(
    (host) => mountLevel(host, {read: () => ({channels: [{level: .5, peak: .8}, {level: .25}]})}, {animate: false}),
    (host) => mountLevel(host, {read: () => ({channels: [{level: .5, peak: .7}]})}, {animate: false, orientation: 'horizontal'}),
  ),
  // A trace and a spectroscope to look at, and one whose cursor is set (DEC-119).
  trace: () => render(
    (host) => mountTrace(host, {read: () => ({samples: [0, 1, 0, -1]})}, {animate: false}),
    (host) => mountTrace(host, {read: () => ({samples: [0, 1, 0, -1], cursor: .5}), setCursor: noop}, {animate: false}),
  ),
  spectroscope: () => render(
    (host) => mountSpectroscope(host, {read: () => ({magnitudes: [0, .5, .25], sampleRate: 48000})}, {animate: false}),
    (host) => mountSpectroscope(host, {read: () => ({magnitudes: [0, .5, .25], sampleRate: 48000, cursor: 1000}), setCursor: noop}, {animate: false}),
  ),
  history: () => render((host) => mountHistory(host, {read: () => ({values: [.2, .8], threshold: .5})}, {animate: false})),
  list: () => render(
    (host) => mountList(host, choice),
    // A numbered list whose rows carry a detail and the two marks (DEC-118).
    (host) => mountList(host, {
      snapshot: () => ({items: [{label: 'One', detail: '1:00'}, {label: 'Two', mark: 'loading'}, {label: 'Three', mark: 'error'}], index: 0}),
      select: () => undefined,
    }, {numbered: true, followFocus: false}),
    // One that takes its host's whole size.
    (host) => mountList(host, choice, {fill: true}),
  ),
  multislider: () => render((host) => mountMultislider(host, {snapshot: () => ({values: [.2, .8], min: 0, max: 1, float: true}), setValues: noop})),
  document: () => render((host) => mountDocumentField(host, {snapshot: () => ({text: 'time,value\n0,1', offer: {name: 'tune.mid', bytes: [77, 84]}}), setText() {}})),
  plot: () => render((host) => mountPlot(host, {snapshot: () => ({values: [.2, .8, .5], mode: 'bars', min: 0, max: 1})})),
  canvas: () => render((host) => mountCanvas(host, {snapshot: () => ({label: 'Drawing'}), surface: () => ({attach: () => () => {}, frame: () => {}, resize: () => {}})})),
  matrix: () => render((host) => mountMatrix(host, {snapshot: () => ({columns: 2, rows: 2, cells: [1, 0, 0, 1]}), setCell: noop})),
  preset: () => render((host) => mountPresetGrid(host, {snapshot: () => ({count: 4, stored: [1], current: 1}), recall: noop, store: noop})),
  curve: () => render((host) => mountCurve(host, {snapshot: () => ({points: [{x: 0, y: 0}, {x: .5, y: 1, bend: .5}, {x: 1, y: 0}]}), setPoints: noop, phase: () => .25})),
  pad: () => render((host) => mountPad(host, {
    snapshot: () => ({x: {value: .5, min: 0, max: 1, modulation: {min: .25, max: .75}}, y: {value: .5, min: 0, max: 1}, trace: [{x: 0, y: .5}, {x: 1, y: 0}]}), setValue: noop, live: () => ({x: .6}),
  })),
  wavetable: () => render((host) => mountWavetable(host, {
    snapshot: () => ({frames: [[0, 1, 0, -1], [1, 1, -1, -1]], value: .5, min: 0, max: 1, modulation: {min: .25, max: .75}}), setValue: noop, live: () => .6,
  })),
  range: () => render((host) => mountRangeSlider(host, {snapshot: () => ({low: 36, high: 72, min: 0, max: 127}), setSpan: noop})),
  modmatrix: () => render((host) => mountModulationMatrix(host, {
    snapshot: () => ({rows: [{label: 'LFO 1'}, {label: 'LFO 2', disabled: true}], columns: [{label: 'Cutoff'}, {label: 'Pitch'}], depths: [[.5, -.25], [0, 0]]}), setDepth: noop,
  })),
  nodes: () => render((host) => mountNodes(host, {
    snapshot: () => ({nodes: [{x: .2, y: .2, radius: .3}], cursor: {x: .5, y: .5}, weights: [1]}), setCursor: noop, moveNode: noop,
  })),
  mapping: () => render((host) => {
    const target = (id: string, label: string, mapped?: string) => ({id, label, element: renderHost().appendChild(document.createElement('div')), ...(mapped ? {mapped} : {})});
    const targets = [target('a', 'Cutoff'), target('b', 'Level', 'CC 74'), target('c', 'Depth')];
    return mountMappingOverlay(host, {snapshot: () => ({active: true, targets, learning: 'c'}), learn: noop, unmap: noop});
  }),

  envelope: () => render((host) => mountEnvelope(host, {
    snapshot: () => ({envelope: {attack: .1, decay: .1, sustain: .5, release: .2, curve: {attack: -.5, decay: .5, release: .5}}, ranges: {attackMax: 2, decayMax: 2, releaseMax: 2}}), setEnvelope: noop,
  })),
  eq: () => render(
    (host) => mountEq(host, {
      snapshot: () => ({bands: [{frequency: 200, gain: 3, q: 1}, {frequency: 2000, gain: -3, q: 1}], response: [{x: 0, gain: 0}, {x: 1, gain: 0}], ready: true}),
      setBand: noop,
    }),
    (host) => mountEq(host, {snapshot: () => ({bands: []}), setBand: noop}),
  ),
  keyboard: () => render(
    // Every role a mark can have, each in its own colour.
    (host) => mountKeyboard(host, {snapshot: () => ({low: 60, high: 72, marks: ROLES.map((role, step) => ({midi: 60 + step, role}))})}),
    (host) => mountKeyboard(host, {snapshot: () => ({low: 48, high: 72, marks: [{midi: 60, role: 'root', label: 'C'}], ghostPitchClasses: [4], labels: 'all', octaveLabels: new Map([[60, 'C4']])})}),
    (host) => mountKeyboard(host, {snapshot: () => ({marks: [{midi: 60, role: 'root', label: 'C'}], octaveLabels: new Map([[60, 'C4']])})}, {orientation: 'vertical'} as never),
    // A played keyboard (DEC-114): one key held and one focused.
    (host) => {
      const handle = mountKeyboard(host, {snapshot: () => ({low: 60, high: 64, marks: []}), setNote: noop});
      handle.element.dispatchEvent(new FocusEvent('focus'));
      handle.element.dispatchEvent(new KeyboardEvent('keydown', {key: ' ', bubbles: true}));
      return handle;
    },
  ),
  staff: () => render(
    (host) => mountStaff(host, {snapshot: () => ({
      marks: [{midi: 61, diatonic: 28, role: 'root', accidental: 'sharp', column: 0}, {midi: 84, diatonic: 42, column: 1}],
      clefs: {upper: 'treble', lower: 'bass'}, keySignature: [{diatonic: 38, accidental: 'sharp'}], columns: 2, activeColumn: 0,
    })} as never),
    (host) => mountStaff(host, {snapshot: () => ({marks: [], emptyLabel: 'No notes'})}),
    // Written values (DEC-139): a dotted eighth's stem, flag and dot, fitted to its content.
    (host) => mountStaff(host, {snapshot: () => ({
      marks: [{midi: 64, diatonic: 30, value: 'eighth', dots: 1}, {midi: 67, diatonic: 32, value: 'eighth', dots: 1}],
      clefs: {upper: 'treble'}, system: 'treble',
    })}, {fit: 'content'}),
  ),
  fretboard: () => render(
    (host) => mountFretboard(host, {snapshot: () => ({
      marks: [{stringIndex: 1, fret: 3, role: 'root', label: 'C'}, {stringIndex: 0, fret: 0}], muted: [5], stringLabels: ['E', 'B', 'G', 'D', 'A', 'E'],
      inlays: [3, 5], barre: [{fret: 1, fromString: 0, toString: 5}], firstFret: 1,
    })} as never),
    (host) => mountFretboard(host, {snapshot: () => ({marks: [], emptyLabel: 'No notes'})}),
  ),
  // A stage that crops its drawing, and one that scrolls it.
  stage: () => render((host) => mountStage(host, {render: noop}), (host) => mountStage(host, {render: noop}, {overflow: 'auto'})),
  'canvas-stage': () => render((host) => mountCanvasStage(host, {draw: noop, status: () => ({kind: 'loading', message: 'Loading'})})),
  status: () => render(
    (host) => mountStatus(host, {snapshot: () => ({kind: 'error', message: 'No source'})}),
    (host) => mountStatus(host, {snapshot: () => ({kind: 'loading', message: 'Loading'})}),
    (host) => mountStatus(host, {snapshot: () => ({kind: 'waiting', message: 'Waiting'})}),
    (host) => mountStatusOver(host, {snapshot: () => ({kind: 'waiting', message: 'Waiting'})}),
  ),
  timeline: () => render((host) => mountTimeline(host, {
    snapshot: () => ({
      duration: 10, playhead: 2, ticks: [{id: 't0', position: 0, label: '0', level: 'major'}, {id: 't5', position: 5, label: '5', level: 'minor'}, {id: 't8', position: 8, label: '8', level: 'major'}], selection: {start: 1, end: 2}, loop: {start: 3, end: 4},
      regions: [{id: 'r', start: 1, end: 3, label: 'A', selected: true}, {id: 'm', start: 5, label: 'M'}],
    }),
    seek: noop, selectRegion: noop,
  } as never)),
  'flow-lane': () => render(
    (host) => mountFlowLane(host, {snapshot: () => ({
      bands: BANDS, tracks: [{id: 't1', label: 'Upper', sublabel: 'RH'}, {id: 't2', label: 'Lower', muted: true}], now: 1,
      flags: [{id: 'f', at: 2, track: 0, severity: 'warning', label: 'Parallel fifths'}, {id: 'g', at: 3}],
      brackets: [{id: 'k', start: 1, end: 3, from: 0, to: 1, severity: 'error', label: 'Crossing'}],
      ruler: [{at: 0, label: '1', major: true}, {at: 4, label: '2'}], future: true, pinned: BANDS[0]!.readout,
    }), seek: noop}, {animate: false} as never),
    (host) => mountFlowLane(host, {snapshot: () => ({bands: [], now: 0, emptyLabel: 'No chords'})}, {animate: false} as never),
  ),
  nameplate: () => render(
    (host) => mountNameplate(host, {snapshot: () => ({
      primary: {symbol: 'Am7', full: 'A minor seventh'}, next: {symbol: 'Dm'}, alternates: [{symbol: 'C6', full: 'C sixth'}],
      voicing: [{midi: 57, label: 'A', role: 'root'}, {midi: 60, label: 'C'}], caption: 'Sounding now', history: ['F', 'Am7'], confidence: .8,
    })} as never),
    // Another reading is text until a binding takes a choice; then it is a button, with a control's height and corners, lower in the layout that keeps its height.
    (host) => mountNameplate(host, {snapshot: () => ({primary: {symbol: 'Am7'}, alternates: [{symbol: 'C6'}]}), selectAlternate: () => {}} as never),
    (host) => mountNameplate(host, {snapshot: () => ({primary: {symbol: 'Am7'}, alternates: [{symbol: 'C6'}]}), selectAlternate: () => {}} as never, {stableLayout: true}),
    (host) => mountNameplate(host, {snapshot: () => ({emptyLabel: 'Waiting'})}),
  ),
  'chip-strip': () => render(
    (host) => mountChipStrip(host, {snapshot: () => ({items: [
      {id: 'a', start: 0, end: 4, primary: 'C major', secondary: 'I', roman: 'I', trailing: '80%', meter: .5, meterGhost: .7, occurrences: [0, 8], tone: 0, severity: 'warning'},
      // Each other tone and severity, in its own colour.
      ...Array.from({length: 11}, (_, index) => ({id: `t${index + 1}`, start: 4, end: 8, primary: 'D', tone: index + 1, severity: index % 2 ? 'info' as const : 'error' as const})),
    ]})}),
    (host) => mountChipStrip(host, {snapshot: () => ({items: [], emptyLabel: 'Nothing found'})}),
    // In one row, which scrolls.
    (host) => mountChipStrip(host, {snapshot: () => ({layout: 'ribbon', items: [{id: 'a', start: 0, end: 4, primary: 'C', meter: .5}, {id: 'b', start: 4, end: 8, primary: 'G'}]})}),
  ),
  wheel: () => render(
    (host) => mountWheel(host, {snapshot: () => ({
      outer: [{id: 'c', label: 'C', weight: 1, active: true}, {id: 'g', label: 'G'}], inner: [{id: 'a', label: 'Am'}],
      needle: {at: 'c', spread: .2, label: 'C major'}, trail: [{at: 'g', weight: .5}],
    })}),
    (host) => mountWheel(host, {snapshot: () => ({outer: [], emptyLabel: 'No key'})}),
  ),
  skin: () => render((host) => {
    const view = createLayeredSkin(SKIN, {plate: 'plate.png', strip: 'strip.png', cap: 'cap.png'}).mount(host);
    view.paint({value: .5, on: true, disabled: false, text: '64'});
    return view;
  }),
  tooltip: () => {
    const tooltips = mountTooltips(document, {help: true});
    return {roots: [document.querySelector('[data-wm-tooltip]')!], css: tooltipStyle, destroy: () => tooltips.dispose()};
  },
};
