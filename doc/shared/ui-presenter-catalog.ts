/**
 * The UI Kit's entries and the objects it shows (DEC-110).
 *
 * `UI_PRESENTER_CATALOG` lists every published `@webmusic/ui/<entry>`: an
 * `object` entry exports objects a family page documents; a `shared` entry is
 * what every object and component builds on, documented on the
 * `@webmusic/ui` page. The component-level entries were removed in 0.5.0
 * (DEC-176).
 *
 * `UI_OBJECT_FAMILIES` groups the objects by what they are, whichever entry
 * exports them. Each family is one page and one canvas. The architecture check
 * reconciles both lists with the published entries and their exports.
 */

export type UiPresenterName =
  | 'controls'
  | 'envelope'
  | 'eq'
  | 'fretboard'
  | 'harmony'
  | 'keyboard'
  | 'pitch'
  | 'signal'
  | 'stage'
  | 'status'
  | 'timeline'
  | 'workbench';

/** An object a family page shows, or what every object and component builds on — the status part, the stage (DEC-126, DEC-127). */
export type UiPresenterLevel = 'object' | 'shared';

export interface UiPresenterEntry {
  presenter: UiPresenterName;
  level: UiPresenterLevel;
  label: string;
  summary: string;
  /** Element tags in `UI_COMPOSITION_CATALOG` that mount this entry today. */
  consumerTags: readonly string[];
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
      {name: 'keyboard', label: 'Keyboard', entry: 'keyboard', mount: 'mountKeyboard'},
      {name: 'staff', label: 'Staff', entry: 'pitch', mount: 'mountStaff'},
      {name: 'fretboard', label: 'Fretboard', entry: 'fretboard', mount: 'mountFretboard'},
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
    presenter: 'controls',
    level: 'object',
    label: 'Controls',
    summary: 'The value and drawn controls: button, toggle, number, slider, range, dial, message, menu, tabs, list, multislider, matrix, preset grid, curve, pad, nodes, wavetable and modulation matrix, with a mapping overlay and page tooltips.',
    consumerTags: ['score-player', 'score-rack-control', 'score-recorder', 'score-synth-panel', 'audio-player', 'audio-playlist', 'audio-mixer', 'audio-recorder', 'score-metronome', 'audio-microphone', 'audio-panel', 'audio-clip', 'score-grid'],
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
    presenter: 'fretboard',
    level: 'object',
    label: 'Fretboard',
    summary: 'A fretboard that stops strings for the pitches it is given, in a window that slides to follow the hand.',
    consumerTags: [],
  },
  {
    presenter: 'harmony',
    level: 'object',
    label: 'Harmony read-outs',
    summary: 'A flow lane, a nameplate, a chip strip and a wheel that show an analysis happening.',
    consumerTags: [],
  },
  {
    presenter: 'keyboard',
    level: 'object',
    label: 'Keyboard',
    summary: 'A keyboard that presses and releases with the pitches it is given, and is played when its binding has setNote.',
    consumerTags: ['score-note-input', 'score-grid'],
  },
  {
    presenter: 'pitch',
    level: 'object',
    label: 'Pitch read-outs',
    summary: 'An engraved staff that spells and slides with the pitches it is given, exported with the keyboard and the fretboard.',
    consumerTags: ['score-pitch'],
  },
  {
    presenter: 'signal',
    level: 'object',
    label: 'Signal read-outs',
    summary: 'A level meter, a waveform trace, a spectroscope and a history, each drawn from what its binding reads, and the steps of a cycle.',
    consumerTags: ['score-recorder', 'score-synth-panel', 'score-metronome', 'audio-recorder', 'audio-microphone', 'audio-view'],
  },
  {
    presenter: 'stage',
    level: 'shared',
    label: 'Stage',
    summary: 'Generic DOM and canvas stages with DPR, resize, animation and surface-slider lifecycles.',
    consumerTags: ['score-player', 'audio-player', 'score-view', 'score-sheet', 'score-live', 'audio-view', 'audio-live', 'audio-meter', 'score-chord', 'score-interval', 'score-scale', 'score-rhythm', 'audio-level', 'audio-spectrum', 'audio-oscilloscope', 'audio-transient'],
  },
  {
    presenter: 'status',
    level: 'shared',
    label: 'Status',
    summary: 'Square loading and waiting animations, empty and error feedback, with live-region semantics.',
    consumerTags: ['score-player', 'score-rack-control', 'score-recorder', 'score-synth-panel', 'score-view', 'score-grid', 'score-pitch', 'score-sheet', 'score-live', 'score-chord', 'score-interval', 'score-scale', 'score-rhythm', 'audio-player', 'audio-playlist', 'audio-mixer', 'audio-recorder', 'audio-view', 'audio-clip', 'audio-live', 'audio-meter', 'audio-level', 'audio-oscilloscope', 'audio-spectrum', 'audio-transient', 'audio-microphone'],
  },
  {
    presenter: 'timeline',
    level: 'object',
    label: 'Timeline',
    summary: 'A ruler with regions, loop, selection, playhead and optional seeking.',
    consumerTags: ['score-view'],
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
