/**
 * The UI Kit's entries and the objects it shows (DEC-110).
 *
 * `UI_PRESENTER_CATALOG` lists every published `@webmusic/ui/<entry>`: an
 * `object` entry exports objects a family page documents; a `component` entry
 * draws a component's interface, is deprecated and has no page — the
 * `@webmusic/ui` reference lists it with what replaces it.
 *
 * `UI_OBJECT_FAMILIES` groups the objects by what they are, whichever entry
 * exports them. Each family is one page and one canvas. The architecture check
 * reconciles both lists with the published entries and their exports.
 */

export type UiPresenterName =
  | 'analysis'
  | 'controls'
  | 'envelope'
  | 'eq'
  | 'harmony'
  | 'level-analyzer'
  | 'lfo'
  | 'macro'
  | 'meter'
  | 'minimap'
  | 'mixer'
  | 'note'
  | 'oscilloscope'
  | 'panel'
  | 'parameter'
  | 'pitch'
  | 'playlist'
  | 'recorder'
  | 'signal'
  | 'spectrum-analyzer'
  | 'stage'
  | 'status'
  | 'timeline'
  | 'track-list'
  | 'transient-analyzer'
  | 'transport'
  | 'workbench';

/** An object a family page shows; what every object and component builds on — the status part, the stage (DEC-126, DEC-127); or a deprecated component-level entry. */
export type UiPresenterLevel = 'object' | 'shared' | 'component';

export interface UiPresenterEntry {
  presenter: UiPresenterName;
  level: UiPresenterLevel;
  label: string;
  summary: string;
  /** Element tags in `UI_COMPOSITION_CATALOG` that mount this entry today. */
  consumerTags: readonly string[];
  /** For a component entry: the objects, or the author's own code, that replace it. */
  replacement?: string;
}

export type UiObjectFamilySlug = 'values' | 'drawn' | 'readouts' | 'signals';

export interface UiObject {
  /** The object's style contract name in `STYLE_CONTRACTS`. */
  name: string;
  label: string;
  /** The object entry that exports its mount. */
  entry: UiPresenterName;
  mount: string;
}

export interface UiObjectFamily {
  slug: UiObjectFamilySlug;
  label: string;
  summary: string;
  objects: readonly UiObject[];
}

/** The three families, in navigation order. */
export const UI_OBJECT_FAMILIES: readonly UiObjectFamily[] = [
  {
    slug: 'values',
    label: 'Values',
    summary: 'One value per object: a bang, an on/off, a number, a line of text, a level, a span, a choice, a list of values, a grid of cells or a stored slot.',
    objects: [
      {name: 'button', label: 'Button', entry: 'controls', mount: 'mountButton'},
      {name: 'toggle', label: 'Toggle', entry: 'controls', mount: 'mountToggle'},
      {name: 'number', label: 'Number', entry: 'controls', mount: 'mountNumber'},
      {name: 'text', label: 'Text', entry: 'controls', mount: 'mountText'},
      {name: 'slider', label: 'Slider', entry: 'controls', mount: 'mountSlider'},
      {name: 'range', label: 'Range', entry: 'controls', mount: 'mountRangeSlider'},
      {name: 'dial', label: 'Dial', entry: 'controls', mount: 'mountDial'},
      {name: 'message', label: 'Message', entry: 'controls', mount: 'mountMessage'},
      {name: 'menu', label: 'Menu', entry: 'controls', mount: 'mountMenu'},
      {name: 'tabs', label: 'Tabs', entry: 'controls', mount: 'mountTabs'},
      {name: 'list', label: 'List', entry: 'controls', mount: 'mountList'},
      {name: 'multislider', label: 'Multislider', entry: 'controls', mount: 'mountMultislider'},
      {name: 'matrix', label: 'Matrix', entry: 'controls', mount: 'mountMatrix'},
      {name: 'preset', label: 'Preset grid', entry: 'controls', mount: 'mountPresetGrid'},
    ],
  },
  {
    slug: 'drawn',
    label: 'Drawn controls',
    summary: 'Controls that are drawn and dragged: a curve of points, two values as a point on a pad, weights over nodes, a table position as its wave, modulation depths, an envelope and an equalizer.',
    objects: [
      {name: 'curve', label: 'Curve', entry: 'controls', mount: 'mountCurve'},
      {name: 'pad', label: 'Pad', entry: 'controls', mount: 'mountPad'},
      {name: 'nodes', label: 'Nodes', entry: 'controls', mount: 'mountNodes'},
      {name: 'wavetable', label: 'Wavetable', entry: 'controls', mount: 'mountWavetable'},
      {name: 'modmatrix', label: 'Modulation matrix', entry: 'controls', mount: 'mountModulationMatrix'},
      {name: 'envelope', label: 'Envelope', entry: 'envelope', mount: 'mountEnvelope'},
      {name: 'eq', label: 'EQ', entry: 'eq', mount: 'mountEq'},
    ],
  },
  {
    slug: 'readouts',
    label: 'Readouts',
    summary: 'Read-outs of what is sounding and where: a timeline, the steps of a cycle, a keyboard that can also be played, a staff and a fretboard, and four read-outs of an analysis as it happens.',
    objects: [
      {name: 'timeline', label: 'Timeline', entry: 'timeline', mount: 'mountTimeline'},
      {name: 'steps', label: 'Steps', entry: 'signal', mount: 'mountSteps'},
      {name: 'keyboard', label: 'Keyboard', entry: 'pitch', mount: 'mountKeyboard'},
      {name: 'staff', label: 'Staff', entry: 'pitch', mount: 'mountStaff'},
      {name: 'fretboard', label: 'Fretboard', entry: 'pitch', mount: 'mountFretboard'},
      {name: 'flow-lane', label: 'Flow lane', entry: 'harmony', mount: 'mountFlowLane'},
      {name: 'nameplate', label: 'Nameplate', entry: 'harmony', mount: 'mountNameplate'},
      {name: 'chip-strip', label: 'Chip strip', entry: 'harmony', mount: 'mountChipStrip'},
      {name: 'wheel', label: 'Wheel', entry: 'harmony', mount: 'mountWheel'},
    ],
  },
  {
    slug: 'signals',
    label: 'Signals',
    summary: 'Read-outs of an audio signal: the level of each channel, the wave, its spectrum and a history of recent values.',
    objects: [
      {name: 'level', label: 'Level', entry: 'signal', mount: 'mountLevel'},
      {name: 'trace', label: 'Trace', entry: 'signal', mount: 'mountTrace'},
      {name: 'spectroscope', label: 'Spectroscope', entry: 'signal', mount: 'mountSpectroscope'},
      {name: 'history', label: 'History', entry: 'signal', mount: 'mountHistory'},
    ],
  },
] as const;

/** Every published presenter entry, alphabetically. */
export const UI_PRESENTER_CATALOG: readonly UiPresenterEntry[] = [
  {
    presenter: 'analysis',
    level: 'component',
    label: 'Analysis',
    summary: 'One-shot cards, timelines, summaries and a reusable analysis playhead controller.',
    consumerTags: [],
    replacement: "Not an object: report rendering moves to its domain's Analyze views. Score's Analyze tools draw on a canvas (DEC-113), and the Score API page draws the data a report returns itself (DEC-123).",
  },
  {
    presenter: 'controls',
    level: 'object',
    label: 'Controls',
    summary: 'The value and drawn controls: button, toggle, number, slider, range, dial, message, menu, tabs, list, multislider, matrix, preset grid, curve, pad, nodes, wavetable and modulation matrix, with a mapping overlay and page tooltips.',
    consumerTags: ['score-player', 'score-rack-control', 'score-recorder', 'score-synth-panel', 'audio-player', 'audio-playlist', 'audio-mixer', 'audio-recorder', 'audio-level-analyzer', 'audio-oscilloscope', 'audio-spectrum-analyzer', 'audio-transient-analyzer', 'score-metronome', 'audio-microphone', 'audio-panel', 'audio-clip-view', 'score-grid'],
  },
  {
    presenter: 'envelope',
    level: 'object',
    label: 'Envelope',
    summary: 'An ADSR curve dragged by its handles, with equivalent range inputs.',
    consumerTags: ['score-synth-panel'],
  },
  {
    presenter: 'eq',
    level: 'object',
    label: 'EQ',
    summary: 'An equalizer response curve whose bands are dragged.',
    consumerTags: ['score-synth-panel'],
  },
  {
    presenter: 'harmony',
    level: 'object',
    label: 'Harmony read-outs',
    summary: 'A flow lane, a nameplate, a chip strip and a wheel that show an analysis happening.',
    consumerTags: [],
  },
  {
    presenter: 'level-analyzer',
    level: 'component',
    label: 'Level analyzer',
    summary: 'Live dBFS RMS and sample-peak history with hold, threshold and freeze controls.',
    consumerTags: [],
    replacement: 'A history from `/signal` with its `peaks` and `threshold`, a toggle to freeze, a button to reset and a slider with a `keyStep` for the threshold — as `<audio-level-analyzer>` draws it (DEC-119).',
  },
  {
    presenter: 'lfo',
    level: 'component',
    label: 'LFO',
    summary: 'Oscillator run, shape, rate and depth controls with a live phase waveform.',
    consumerTags: [],
    replacement: 'Tabs for the shape, a toggle to run, dials with a `valueText` for rate and depth, and a trace of one cycle with its phase as the cursor — as `<score-synth-panel>` draws it (DEC-121).',
  },
  {
    presenter: 'macro',
    level: 'component',
    label: 'Macro controls',
    summary: 'A macro control or compound macro rack with read-only destination values.',
    consumerTags: [],
    replacement: 'A dial, and the value it gives each target as text — as `<score-synth-panel>` draws it (DEC-121).',
  },
  {
    presenter: 'meter',
    level: 'component',
    label: 'Meter',
    summary: 'A self-driven level or spectrum meter that pulls per-frame data from its binding.',
    consumerTags: [],
    replacement: 'A level from `/signal`: one channel across for a level with its held peak, or a channel for each band, side by side, for a spectrum — as `<audio-view type="meter">` draws it (DEC-120).',
  },
  {
    presenter: 'minimap',
    level: 'component',
    label: 'Minimap',
    summary: 'A DPR-aware overview canvas with a draggable and keyboard-accessible range brush.',
    consumerTags: [],
    replacement: 'A range over the caller\'s own drawing.',
  },
  {
    presenter: 'mixer',
    level: 'component',
    label: 'Mixer',
    summary: 'Master and channel faders with optional mute, solo and transport commands.',
    consumerTags: [],
    replacement: 'An upright slider and two toggles with `text` `M` and `S` for each strip, and buttons for the transport — as the desks draw it (DEC-117).',
  },
  {
    presenter: 'note',
    level: 'component',
    label: 'Note surface',
    summary: 'Piano, grid and chord layouts with reusable pointer, chord and QWERTY interaction.',
    consumerTags: [],
    replacement: 'The keyboard of `/pitch` played through `setNote`, with `held` and `keyLabels` for typed notes, and a held button — one with `release()` — for each pad and chord — as `<score-note-input>` draws it (DEC-122).',
  },
  {
    presenter: 'oscilloscope',
    level: 'component',
    label: 'Oscilloscope',
    summary: 'Trigger-aligned waveform window with timebase, freeze and time-amplitude probe controls.',
    consumerTags: [],
    replacement: 'A trace from `/signal` with `divisions`, a `level` and a cursor its binding sets, a toggle to freeze, sliders for the timebase and the trigger level and tabs for the edge — as `<audio-oscilloscope>` draws it (DEC-119).',
  },
  {
    presenter: 'panel',
    level: 'component',
    label: 'Section panel',
    summary: 'A compound section-and-slot skeleton for composing specialized presenters.',
    consumerTags: [],
    replacement: "Not an object: layout is the component author's, as `<score-synth-panel>` lays out its own sections (DEC-121).",
  },
  {
    presenter: 'parameter',
    level: 'component',
    label: 'Parameter rack',
    summary: 'An accessible rotary-control rack with stable per-item input and node accessors.',
    consumerTags: [],
    replacement: 'A dial for each parameter, with a `caption`, a `valueText` for its unit or choice and a `keyStep` — as `<score-synth-panel>` and `<audio-panel>` draw it (DEC-121, DEC-124).',
  },
  {
    presenter: 'pitch',
    level: 'object',
    label: 'Pitch read-outs',
    summary: 'A keyboard, a staff and a fretboard that press, spell and slide with the pitches they are given; the keyboard is also played when its binding has setNote.',
    consumerTags: ['score-pitch'],
  },
  {
    presenter: 'playlist',
    level: 'component',
    label: 'Playlist',
    summary: 'Playlist transport, track selection and per-entry loading or error state.',
    consumerTags: [],
    replacement: "A list with `numbered`, `followFocus: false` and a `detail` or a `mark` on each row; buttons with the glyphs `previous` and `next`; a toggle with `glyph: 'play'`; and a slider with `commit: 'release'` to seek — as the playlist draws it (DEC-118).",
  },
  {
    presenter: 'recorder',
    level: 'component',
    label: 'Recorder',
    summary: 'Record, playback and export controls with live input level and take status.',
    consumerTags: [],
    replacement: 'Toggles with the glyph pairs record and stop, play and stop; the time as text; buttons with the download glyph and the format after it; and a level from `/signal` — as the recorders draw it (DEC-116).',
  },
  {
    presenter: 'signal',
    level: 'object',
    label: 'Signal read-outs',
    summary: 'A level meter, a waveform trace, a spectroscope and a history, each drawn from what its binding reads, and the steps of a cycle.',
    consumerTags: ['score-recorder', 'score-synth-panel', 'score-metronome', 'audio-recorder', 'audio-microphone', 'audio-level-analyzer', 'audio-oscilloscope', 'audio-spectrum-analyzer', 'audio-transient-analyzer', 'audio-view'],
  },
  {
    presenter: 'spectrum-analyzer',
    level: 'component',
    label: 'Spectrum analyzer',
    summary: 'Log-frequency spectrum with keyboard and pointer probing, freeze and peak hold.',
    consumerTags: [],
    replacement: 'A spectroscope from `/signal` with its `held` peaks and a cursor its binding sets, toggles to freeze and to hold peaks and a button to reset them — as `<audio-spectrum-analyzer>` draws it (DEC-119).',
  },
  {
    presenter: 'stage',
    level: 'shared',
    label: 'Stage',
    summary: 'Generic DOM and canvas stages with DPR, resize, animation and surface-slider lifecycles.',
    consumerTags: ['score-player', 'audio-player', 'score-view', 'score-sheet', 'audio-view', 'audio-live-view', 'audio-meter', 'score-chord', 'score-interval', 'score-scale', 'score-rhythm', 'audio-level-analyzer', 'audio-spectrum-analyzer', 'audio-oscilloscope', 'audio-transient-analyzer'],
  },
  {
    presenter: 'status',
    level: 'shared',
    label: 'Status',
    summary: 'Square loading and waiting animations, empty and error feedback, with live-region semantics.',
    consumerTags: ['score-player', 'score-rack-control', 'score-recorder', 'score-synth-panel', 'score-view', 'score-grid', 'score-pitch', 'score-sheet', 'score-chord', 'score-interval', 'score-scale', 'score-rhythm', 'audio-player', 'audio-playlist', 'audio-mixer', 'audio-recorder', 'audio-view', 'audio-clip-view', 'audio-live-view', 'audio-meter', 'audio-level-analyzer', 'audio-oscilloscope', 'audio-spectrum-analyzer', 'audio-transient-analyzer', 'audio-microphone'],
  },
  {
    presenter: 'timeline',
    level: 'object',
    label: 'Timeline',
    summary: 'A ruler with regions, loop, selection, playhead and optional seeking.',
    consumerTags: ['score-view'],
  },
  {
    presenter: 'track-list',
    level: 'component',
    label: 'Track list',
    summary: 'An accessible index of named, keyboard-operable rows with one current item.',
    consumerTags: [],
    replacement: 'A list.',
  },
  {
    presenter: 'transient-analyzer',
    level: 'component',
    label: 'Transient analyzer',
    summary: 'Recent attack-strength and hit history with sensitivity, freeze and clear actions.',
    consumerTags: [],
    replacement: 'A history from `/signal` with `marks` for the hits and a `threshold`, a toggle to freeze, a button to clear and a slider for the sensitivity — as `<audio-transient-analyzer>` draws it (DEC-119).',
  },
  {
    presenter: 'transport',
    level: 'component',
    label: 'Transport',
    summary: 'Play/pause, seek and elapsed-time controls backed by caller-owned state.',
    consumerTags: [],
    replacement: "A toggle with `glyph: 'play'`, a slider with `commit: 'release'` to seek, the time as text and a slider or dial for the volume — as the players draw it (DEC-115); `createControlGlyph` draws the play or pause glyph alone (DEC-125).",
  },
  {
    presenter: 'workbench',
    level: 'component',
    label: 'Analysis workbench',
    summary: 'The shell an analysis view sits in: tabs, a stage, docks, a status bar and one clock.',
    consumerTags: [],
    replacement: "Not an object: layout is the component author's. Score's Analyze tools no longer sit in it (DEC-113, DEC-123).",
  },
] as const;

export function uiPresenterEntry(presenter: string): UiPresenterEntry {
  const entry = UI_PRESENTER_CATALOG.find((candidate) => candidate.presenter === presenter);
  if (!entry) throw new Error(`Unknown UI presenter entry: ${presenter}`);
  return entry;
}

export function uiObjectFamily(slug: string): UiObjectFamily {
  const family = UI_OBJECT_FAMILIES.find((candidate) => candidate.slug === slug);
  if (!family) throw new Error(`Unknown UI object family: ${slug}`);
  return family;
}

/** The page that documents a family. */
export function uiObjectFamilyHref(family: Pick<UiObjectFamily, 'slug'>): string {
  return `/uikit/${family.slug}/`;
}
