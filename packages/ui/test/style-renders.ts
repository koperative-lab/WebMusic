// One rendering per style contract (DEC-101): each presenter mounted in the
// states that between them show every part it has. The contract tests hold a
// contract to what these render; a presenter that gains a node gains it here.

import {vi} from 'vitest';
import {
  mountButton, mountCanvasStage, mountChipStrip, mountCurve, mountDial, mountEnvelope, mountEq, mountFlowLane, mountFretboard, mountKeyboard,
  mountCanvas, mountHistory, mountLevel, mountLevelAnalyzer, mountLfo, mountList, mountMacro, mountMacroRack, mountMappingOverlay, mountMatrix, mountMenu,
  mountMessage, mountMeter, mountMinimap, mountMixer, mountModulationMatrix, mountMultislider, mountNameplate, mountNodes, mountNoteSurface, mountNumber,
  mountOscilloscope, mountPad, mountParameterRack, mountPlaylist, mountPlot, mountPresetGrid, mountRangeSlider, mountRecorder, mountSectionPanel, mountSlider,
  mountSpectroscope, mountSpectrumAnalyzer, mountStaff, mountStage, mountStatus, mountStatusOver, mountSteps, mountTabs, mountText, mountTimeline, mountToggle,
  mountTrace, mountTrackList, mountTransientAnalyzer, mountTransport, mountWavetable, mountWheel,
  mountWorkbench, pianoKeyLayout,
} from '../src';
import {createFader, faderStyle} from '../src/fader';
import {createKnob, knobStyle} from '../src/knob';
import {analysisControlStyle, createAnalysisFader} from '../src/internal/analysis-controls';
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
  const css = [...made.flatMap(({host}) => [...host.querySelectorAll('style')]), ...document.head.querySelectorAll('style[data-webmusic-ui]')]
    .map((style) => style.textContent ?? '').join('\n');
  return {roots, css, destroy: () => { for (const {handle} of made) handle.destroy(); }};
}

const range = {snapshot: () => ({value: 40, min: 0, max: 127}), setValue: noop};
const choice = {snapshot: () => ({items: ['sine', 'saw', 'square'], index: 1}), select: noop};
const macro = (targets: {label: string; value: number; unit?: string}[]) => ({snapshot: () => ({label: 'MORPH', value: .25, targets}), setValue: noop});
const transport = (playing: boolean) => ({
  snapshot: () => ({playing, progress: .3, seconds: 3, duration: 10, volume: .8}),
  play: noop, pause: noop, seekFraction: noop, setVolume: noop, subscribe: () => noop,
});
const playlist = (items: {id: string; label: string; duration?: string; active?: boolean; status?: 'loading' | 'error'}[]) => ({
  snapshot: () => ({playing: true, progress: .3, items, status: {kind: 'loading' as const, message: 'Loading'}}),
  toggle: noop, previous: noop, next: noop, seek: noop, select: noop,
});
const BANDS = [
  {id: 'a', start: 0, end: 4, track: 0, primary: 'Am7', secondary: 'vi', trailing: '7', glyph: '•', tone: 9, role: 'root' as const, severity: 'warning' as const,
    readout: {primary: 'Am7', secondary: 'A C E G', fields: [{id: 'f', label: 'Function', value: 'Tonic'}]}, points: [{at: 0, y: .2}, {at: 4, y: .8}]},
  {id: 'b', start: 4, end: 8, track: 1, primary: 'Dm', tone: 2},
];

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
  trace: () => render((host) => mountTrace(host, {read: () => ({samples: [0, 1, 0, -1]})}, {animate: false})),
  spectroscope: () => render((host) => mountSpectroscope(host, {read: () => ({magnitudes: [0, .5, .25], sampleRate: 48000})}, {animate: false})),
  history: () => render((host) => mountHistory(host, {read: () => ({values: [.2, .8], threshold: .5})}, {animate: false})),
  list: () => render(
    (host) => mountList(host, choice),
    // A numbered list whose rows carry a detail and the two marks (DEC-118).
    (host) => mountList(host, {
      snapshot: () => ({items: [{label: 'One', detail: '1:00'}, {label: 'Two', mark: 'loading'}, {label: 'Three', mark: 'error'}], index: 0}),
      select: () => undefined,
    }, {numbered: true, followFocus: false}),
  ),
  multislider: () => render((host) => mountMultislider(host, {snapshot: () => ({values: [.2, .8], min: 0, max: 1, float: true}), setValues: noop})),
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
    const target = document.createElement('div');
    renderHost().append(target);
    return mountMappingOverlay(host, {snapshot: () => ({active: true, targets: [{id: 'a', label: 'Cutoff', element: target}]}), learn: noop, unmap: noop});
  }),

  envelope: () => render((host) => mountEnvelope(host, {
    snapshot: () => ({envelope: {attack: .1, decay: .1, sustain: .5, release: .2}, ranges: {attackMax: 2, decayMax: 2, releaseMax: 2}}), setEnvelope: noop,
  })),
  eq: () => render(
    (host) => mountEq(host, {
      snapshot: () => ({bands: [{frequency: 200, gain: 3, q: 1}, {frequency: 2000, gain: -3, q: 1}], response: [{x: 0, gain: 0}, {x: 1, gain: 0}], ready: true}),
      setBand: noop,
    }),
    (host) => mountEq(host, {snapshot: () => ({bands: []}), setBand: noop}),
  ),
  lfo: () => render((host) => mountLfo(host, {
    snapshot: () => ({shape: 'sine', rate: 2, depth: .5, phase: .2, running: true}), setRunning: noop, setShape: noop, setRate: noop, setDepth: noop,
  })),
  macro: () => render(
    (host) => mountMacro(host, macro([{label: 'cutoff', value: 500, unit: 'Hz'}])),
    (host) => mountMacro(host, macro([])),
  ),
  'macro-rack': () => render((host) => mountMacroRack(host, [macro([])])),
  meter: () => render(
    (host) => mountMeter(host, {readLevel: () => ({level: .5, peak: .7}), readSpectrum: () => [.5, .2]}, {animate: false}),
    (host) => mountMeter(host, {readLevel: () => ({level: .5}), readSpectrum: () => [.5, .2], readStatus: () => ({kind: 'waiting', message: 'Waiting'})}, {mode: 'spectrum', bars: 2, animate: false}),
  ),
  'level-analyzer': () => render((host) => {
    const handle = mountLevelAnalyzer(host, {onThresholdChange: noop, onFreezeChange: noop, onResetHold: noop});
    handle.update({sample: {rmsDbfs: -20, peakDbfs: -10}, heldPeakDbfs: -8, history: [{rmsDbfs: -20, peakDbfs: -10}], thresholdDbfs: -12, frozen: false, status: 'Analyser unavailable', waiting: true});
    return handle;
  }),
  'transient-analyzer': () => render((host) => {
    const handle = mountTransientAnalyzer(host, {onSensitivityChange: noop, onFreezeChange: noop, onClear: noop});
    handle.update({sample: {strength: .5, hit: true}, history: [{strength: .5, hit: true}], sensitivity: .5, threshold: .4, frozen: false, hitCount: 2, lastIntervalMs: 500, status: 'Analyser unavailable', waiting: true});
    return handle;
  }),
  'analysis-fader': () => ({...render((host) => {
    const fader = createAnalysisFader(document, {label: 'Timebase', part: 'timebase', min: 1, max: 100, step: 1, value: 10, formatValue: String, onInput: noop});
    host.append(fader.element);
    return fader;
  }), css: analysisControlStyle}),
  mixer: () => render((host) => mountMixer(host, {
    snapshot: () => ({master: 1, channels: [{id: 'a', label: 'Piano', value: .8, muted: true, solo: false}], status: {kind: 'loading', message: 'Loading'}}),
    setMaster: noop, setChannel: noop, setMuted: noop, setSolo: noop, play: noop, pause: noop, stop: noop,
  })),
  minimap: () => render((host) => mountMinimap(host, {snapshot: () => ({minimum: 0, maximum: 100, start: 20, end: 40}), draw: noop, setRange: noop, seek: noop})),
  'note-surface': () => render(
    (host) => mountNoteSurface(host, {
      snapshot: () => ({layout: 'piano', piano: pianoKeyLayout(60, 64).map((key) => ({...key, label: 'C'})), activeMidis: [60], keyboard: true, octaveLabel: 'C4'}),
      interaction: {setNote: noop, canShiftOctave: () => true, requestOctaveShift: noop},
    }),
    (host) => mountNoteSurface(host, {
      snapshot: () => ({layout: 'grid', grid: [{midi: 60, code: 'KeyA', ref: 'A', label: 'KIK 1'}, {}], gridColumns: 4, activeMidis: [60], keyboard: true}), interaction: {setNote: noop},
    }),
    (host) => mountNoteSurface(host, {snapshot: () => ({layout: 'chords', chords: [{label: 'C', index: 0, midis: [60, 64, 67]}], activeMidis: [60]}), interaction: {setNote: noop}}),
  ),
  oscilloscope: () => render((host) => mountOscilloscope(host, {
    snapshot: () => ({availableTimeMs: 40, timebaseMs: 20, triggerLevel: 0, triggerEdge: 'rising', frozen: false, status: 'unavailable'}),
    setFrozen: noop, setTimebaseMs: noop, setTriggerLevel: noop, setTriggerEdge: noop,
  })),
  'spectrum-analyzer': () => render((host) => mountSpectrumAnalyzer(host, {
    snapshot: () => ({sourceRevision: 0, frozen: false, peakHold: true, minFrequency: 20, maxFrequency: 20000, status: 'unavailable'}), setFrozen: noop, setPeakHold: noop,
  })),
  'section-panel': () => render((host) => {
    const handle = mountSectionPanel(host, [{id: 'a', label: 'A'}]);
    handle.describe('a', 'The first section.');
    return handle;
  }),
  'parameter-rack': () => render(
    (host) => mountParameterRack(host, {
      snapshot: () => ({parameters: [
        {id: 'a', label: 'Cutoff', value: 500, min: 20, max: 2000, unit: 'Hz', group: 'Filter', modulationRange: {min: 100, max: 900}},
        {id: 'b', label: 'Shape', value: 1, min: 0, max: 2, options: ['sine', 'saw', 'square'], group: 'Oscillator'},
      ]}),
      setValue: noop,
    }, {layout: 'grouped'}),
    (host) => mountParameterRack(host, {snapshot: () => ({parameters: []}), setValue: noop}),
  ),
  keyboard: () => render(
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
  playlist: () => render(
    (host) => mountPlaylist(host, playlist([{id: 'a', label: 'One', duration: '1:00', active: true}, {id: 'b', label: 'Two', status: 'loading'}])),
    (host) => mountPlaylist(host, playlist([])),
  ),
  recorder: () => render((host) => mountRecorder(host, {
    snapshot: () => ({recording: true, playing: false, level: .4, recordedCount: 3, takeCount: 1, status: 'Recording', elapsed: '0:03', canPlay: true, canExport: true}),
    toggleRecording: noop, togglePlayback: noop, export: noop,
  }, {exportFormats: [{id: 'midi', label: 'MIDI'}]} as never)),
  stage: () => render((host) => mountStage(host, {render: noop})),
  'canvas-stage': () => render((host) => mountCanvasStage(host, {draw: noop, status: () => ({kind: 'loading', message: 'Loading'})})),
  status: () => render(
    (host) => mountStatus(host, {snapshot: () => ({kind: 'error', message: 'No source'})}),
    (host) => mountStatus(host, {snapshot: () => ({kind: 'loading', message: 'Loading'})}),
    (host) => mountStatus(host, {snapshot: () => ({kind: 'waiting', message: 'Waiting'})}),
    (host) => mountStatusOver(host, {snapshot: () => ({kind: 'waiting', message: 'Waiting'})}),
  ),
  timeline: () => render((host) => mountTimeline(host, {
    snapshot: () => ({
      duration: 10, playhead: 2, ticks: [{id: 't0', position: 0, label: '0', level: 'major'}, {id: 't5', position: 5, label: '5', level: 'minor'}], selection: {start: 1, end: 2}, loop: {start: 3, end: 4},
      regions: [{id: 'r', start: 1, end: 3, label: 'A', selected: true}, {id: 'm', start: 5, end: 5, label: 'M'}],
    }),
    seek: noop, selectRegion: noop,
  } as never)),
  'track-list': () => render(
    (host) => mountTrackList(host, {snapshot: () => ({items: [{id: 'a', label: 'Piano', detail: '12 notes', color: 'red', active: true}]}), select: noop}),
    (host) => mountTrackList(host, {snapshot: () => ({items: []}), select: noop}),
  ),
  transport: () => render(
    (host) => mountTransport(host, transport(false), {showVolume: 'fader', showTime: true}),
    (host) => mountTransport(host, transport(true), {showVolume: 'knob', seekControl: 'surface'}),
  ),
  workbench: () => render((host) => mountWorkbench(host, {
    snapshot: () => ({
      views: [{id: 'a', label: 'A', description: 'The first view'}, {id: 'b', label: 'B'}], activeViewId: 'a',
      docks: [{id: 'd', label: 'Dock', toggleable: true}, {id: 's', label: 'Strip', placement: 'strip'}], dockVisibility: {d: true, s: true},
      title: 'Workbench', subtitle: 'Arabesque No. 1', status: {message: 'Ready', detail: 'Idle'}, phase: 'empty',
    }),
  } as never)),
  'flow-lane': () => render(
    (host) => mountFlowLane(host, {snapshot: () => ({
      bands: BANDS, tracks: [{id: 't1', label: 'Upper', sublabel: 'RH'}, {id: 't2', label: 'Lower', muted: true}], now: 1,
      flags: [{id: 'f', at: 2, track: 0, severity: 'warning', label: 'Parallel fifths'}, {id: 'g', at: 3}],
      brackets: [{id: 'k', start: 1, end: 3, from: 0, to: 1, severity: 'error', label: 'Crossing'}],
      ruler: [{at: 0, label: '1', major: true}, {at: 4, label: '2'}], future: true, pinned: BANDS[0]!.readout,
    })}, {animate: false} as never),
    (host) => mountFlowLane(host, {snapshot: () => ({bands: [], now: 0, emptyLabel: 'No chords'})}, {animate: false} as never),
  ),
  nameplate: () => render(
    (host) => mountNameplate(host, {snapshot: () => ({
      primary: {symbol: 'Am7', full: 'A minor seventh'}, next: {symbol: 'Dm'}, alternates: [{symbol: 'C6', full: 'C sixth'}],
      voicing: [{midi: 57, label: 'A', role: 'root'}, {midi: 60, label: 'C'}], caption: 'Sounding now', history: ['F', 'G'], confidence: .8,
    })} as never),
    (host) => mountNameplate(host, {snapshot: () => ({emptyLabel: 'Waiting'})}),
  ),
  'chip-strip': () => render(
    (host) => mountChipStrip(host, {snapshot: () => ({items: [
      {id: 'a', start: 0, end: 4, primary: 'C major', secondary: 'I', roman: 'I', trailing: '80%', meter: .5, meterGhost: .7, occurrences: [0, 8], tone: 0, severity: 'warning'},
    ]})}),
    (host) => mountChipStrip(host, {snapshot: () => ({items: [], emptyLabel: 'Nothing found'})}),
  ),
  wheel: () => render(
    (host) => mountWheel(host, {snapshot: () => ({
      outer: [{id: 'c', label: 'C', weight: 1, active: true}, {id: 'g', label: 'G'}], inner: [{id: 'a', label: 'Am'}], centre: {primary: 'C', secondary: 'major'},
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
